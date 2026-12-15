// guard-secret-value-stores.mts - the project's sensitive data - where its store is, the chain of stores, the values it holds - and the masker's length floors.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include sensitiveFile, sensitiveChain, denyStores and sensitiveValues.
import fs from 'node:fs';
import pathMod from 'node:path';
import { createRequire } from 'node:module';
import { guardSecretValueState } from './guard-secret-value-state.mts';
import type { DenyStore, SecretChain, SensitiveChain } from './guard-secret-value-types.mts';
import { dataRoot } from './guard-secret-value-base.mts';
import { realOf, realStrict } from './guard-secret-value-paths.mts';
import { readText } from './guard-secret-value-text.mts';
import { COMMENT_LINE, DOTENV_LINE, LINES, SECRETS_FILE, SECRET_FILES, baseOf, unquote } from './guard-secret-value-words.mts';
const require = createRequire(import.meta.url);
// ---- the project's sensitive data: where it is, and the run that uses it -------------------------
// `<data root>/.secrets`, else `.sensitive-data` (the data root is .alfred) in the checkout the command runs in, else in the
// main worktree beside it - a gitignored file a new worktree does not have. Its values are kept out of the chat by accident:
// a Read is blocked and a shell dump is masked (the 'sensitive' kind above), and a command that needs them runs through
// --with-sensitive, which puts them in that command's environment and masks each one's EXACT text in its output - an
// encoded, split or reversed print is not caught, so this is leak protection, never a wall against a deliberate read.
// The data root as the settings name it: relative and `..`-free, else `.alfred`.
export function dataRootRel() { return dataRoot(); }
// A `.secrets` is the store when it sits directly in a folder whose path ends in the data root (`.alfred/.secrets`, a
// custom root's `var/data/.secrets`) - by the path as written, a diff header's or a walk's line included, or by its real
// path. A project's own `.secrets` beside its sources is not. In any letter case (final review 2026-10-25 C2): a
// case-insensitive disk - macOS, Windows - opens the store as `.alfred/.SECRETS` or `.ALFRED/.secrets` too.
// A workspace ancestor's `.secrets` at its own data root is the store too (release 2), by real path - only a file of that
// name reads the chain.
export function isDataRootSecrets(file: string): boolean {
  const tail = `${dataRootRel()}/${SECRETS_FILE}`.toLowerCase();
  const ends = (p: unknown) => { const s = String(p).replace(/\\/g, '/').toLowerCase(); return s === tail || s.endsWith(`/${tail}`); };
  if (ends(file)) return true;
  let real;
  try { real = realStrict(file); } catch { return false; }
  if (ends(real)) return true;
  if (baseOf(real).toLowerCase() !== SECRETS_FILE) return false;
  const at = real.toLowerCase();
  return sensitiveStores().some((s) => s.toLowerCase() === at);
}
export function sensitiveFile(start: string = process.cwd()): string {
  const root = dataRootRel();
  let places = [start];
  try {
    const { projectRootOf } = require(pathMod.join(import.meta.dirname, 'layout.mts')) as typeof import('./layout.mts');
    const r = projectRootOf(start);
    places = [...new Set([r.checkout, r.project])];
  } catch { /* no layout.mts beside the hook: the start directory alone */ }
  // the checkout's own store before its main worktree's, `.secrets` before `.sensitive-data` in each
  const at = places.flatMap((p) => SECRET_FILES.map((name) => pathMod.join(p, ...root.split('/'), name)));
  return at.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || (at[0] as string);
}
export function secretChain(): SecretChain | null {
  if (guardSecretValueState.chainModule === undefined) {
    try { guardSecretValueState.chainModule = require(pathMod.join(import.meta.dirname, 'secret-chain.mts')) as typeof import('./secret-chain.mts'); } catch { guardSecretValueState.chainModule = null; }
  }
  return guardSecretValueState.chainModule;
}
const isStoreFile = (f: string) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
// The values a run in `start` gets: { values, from: { KEY: rel }, files: { rel: file } } - '.' is the project's own store,
// '..' and up an ancestor's; the nearest value of a key wins.
export function sensitiveChain(start: string = process.cwd()): SensitiveChain {
  const mod = secretChain();
  if (mod) {
    try {
      const c = mod.chainOf(start, { env: process.env });
      return { values: c.values, from: c.from, files: Object.fromEntries(c.stores.map((s) => [s.rel, s.file])) };
    } catch { /* the project's own store below */ }
  }
  const file = sensitiveFile(start);
  if (!isStoreFile(file)) return { values: {}, from: {}, files: {} };
  let values: Record<string, string> = {};
  try { values = sensitiveValues(file); } catch { /* unreadable: no values */ }
  return { values, from: Object.fromEntries(Object.keys(values).map((k) => [k, '.'])), files: { '.': file } };
}
export function denyStores(): DenyStore[] {
  if (guardSecretValueState.denyStoreList) return guardSecretValueState.denyStoreList;
  let start = process.cwd();
  try { if (guardSecretValueState.payload && typeof guardSecretValueState.payload.cwd === 'string' && guardSecretValueState.payload.cwd) start = guardSecretValueState.payload.cwd; } catch { /* a CLI mode */ }
  let list: DenyStore[] | null = null;
  const mod = secretChain();
  if (mod) { try { list = mod.storesOf(start, { env: process.env, forDeny: true }); } catch { list = null; } }
  if (!list) {
    const f = sensitiveFile(start);
    list = isStoreFile(f) ? [{ file: f, root: null, real: realOf(f) }] : [];
  }
  return (guardSecretValueState.denyStoreList = list);
}
// Those stores as real paths - what a tree-taking verb on a folder above one, or a find reaching one, carries.
export function sensitiveStores() {
  return [...new Set(denyStores().map((s) => s.real))];
}
// The data roots those stores sit under, relative to their own project ('.alfred', 'var/data') - the mention pass's words.
export function sensitiveRoots(): string[] {
  const out: Set<string> = new Set();
  for (const s of denyStores()) {
    if (!s.root) continue;
    const rel = pathMod.relative(s.root, pathMod.dirname(s.file)).split(pathMod.sep).join('/');
    if (rel && !rel.startsWith('..') && !pathMod.isAbsolute(rel)) out.add(rel);
  }
  return [...out];
}
function sensitiveValues(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readText(file).split(LINES)) {
    const m = line.match(DOTENV_LINE);
    if (m && !COMMENT_LINE.test(line)) out[(m[1] as string)] = unquote(m[2] as string);
  }
  return out;
}
// The shortest value masked in a run's output: a value under 4 characters (PORT=80, DEBUG=1) would mask every match of
// it in the output and say nothing a guess would not.
export const MASK_MIN = 4;
// The output masker's floor (card item 4, 2026-11-23): a value under 6 characters matches ordinary words, so it is left
// unmasked - except a store value under a credential-named key (A3), which keeps 2 characters or more; the --with-sensitive run keeps MASK_MIN.
export const OUTPUT_MASK_MIN = 6;
// A character that continues a word: a value is masked only where none touches it on a side that is itself a word character.
export const WORD_CHAR = /[A-Za-z0-9_]/;
