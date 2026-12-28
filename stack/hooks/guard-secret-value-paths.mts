// guard-secret-value-paths.mts - resolving a path the way the shell would - variables, `~`, braces, globs and the working directory a `cd` moved.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include resolveFile and shellFiles.
import fs from 'node:fs';
import pathMod from 'node:path';
import { guardSecretValueState } from './guard-secret-value-state.mts';
export const accountDir = () => process.env.CLAUDE_CONFIG_DIR || pathMod.join(guardSecretValueState.HOME, '.claude');
// The variables a credential path is spelled with: `~`, $HOME, $USERPROFILE (the Windows spelling of the same
// directory - without it the account file on a Windows install was never judged), $CLAUDE_PROJECT_DIR and
// $CLAUDE_CONFIG_DIR, also in the `${VAR:-default}` form, and `$PWD`: where the shell stands, the payload's cwd
// moved by a `cd` this guard followed (HK-04). Any other `$` is an unexpanded variable this guard cannot judge - the
// word is skipped rather than guessed at. A function: the lets it reads are set by the time the shell branch runs.
const KNOWN_VARS = (): { HOME: string, USERPROFILE: string, CLAUDE_PROJECT_DIR: string, CLAUDE_CONFIG_DIR: string, PWD: string, [name: string]: string | undefined } => ({ HOME: guardSecretValueState.HOME, USERPROFILE: process.env.USERPROFILE || guardSecretValueState.HOME, CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR || '',
  CLAUDE_CONFIG_DIR: accountDir(), PWD: guardSecretValueState.cwdAnchor || (guardSecretValueState.payload && typeof guardSecretValueState.payload.cwd === 'string' && guardSecretValueState.payload.cwd) || process.cwd() });
// The shell's quote removal over one word: `"$PWD"/.env` is the word `$PWD/.env` (HK-04). A quote left open keeps the
// word as written. Backslashes stay - a Windows path is spelled with them.
function unquoteWord(word: unknown): string {
  let out = '';
  let q = null;
  for (const c of String(word)) {
    if (q) { if (c === q) q = null; else out += c; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    out += c;
  }
  return q ? String(word) : out;
}
// `$(pwd)` / a backtick `pwd` is where the shell stands, and `$(git rev-parse --show-toplevel)` the work tree holding it
// (final review 2026-10-25: `cat "$(pwd)/.env"` printed the file - no `$(...)` resolved). Any other substitution keeps its
// `$` and the token is skipped, as before. The work tree is found by walking up to a `.git` - no git spawned per call.
const PWD_SUBST = /\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`/g;
const GIT_TOP_SUBST = /\$\(\s*git\s+rev-parse\s+--show-toplevel(?:\s+2>\s*\/dev\/null)?\s*\)/g;
function gitTop(dir: unknown): string | null {
  for (let d = pathMod.resolve(String(dir)); ; d = pathMod.dirname(d)) {
    try { fs.statSync(pathMod.join(d, '.git')); return d; } catch { /* up one */ }
    if (pathMod.dirname(d) === d) return null;
  }
}
// shellVars' input for one word: no command around it, so no assignment of its own and no cd - cwdAnchor carries that.
const NO_COMMAND = { command: '', assignEvents: [], cds: [] };
function expandPath(token: unknown): string | null {
  const known = KNOWN_VARS(); // PWD included: where the shell stands
  // the substitutions first: a backtick `pwd` opening the word is no stray quote to strip
  let p = unquoteWord(token).replace(PWD_SUBST, () => known.PWD).replace(GIT_TOP_SUBST, (m) => gitTop(known.PWD) || m);
  p = p.replace(/^["'`]|["'`]$/g, '').replace(/^~(?=\/|$)/, guardSecretValueState.HOME);
  p = p.replace(/\$\{(\w+)(?::-[^}]*)?\}|\$(\w+)/g, (m, a, b) => (known[a || b] != null ? (known[a || b] as string) : m));
  // what is left goes through the one shared reader (`${PWD:?}`, `${HOME:=x}`, `$env:USERPROFILE`)
  if (/\$/.test(p) && guardSecretValueState.shellWrites && guardSecretValueState.shellWrites.shellVars) {
    try { p = guardSecretValueState.shellWrites.shellVars(NO_COMMAND, { cwd: known.PWD, home: guardSecretValueState.HOME, project: process.env.CLAUDE_PROJECT_DIR || null }).expand(p, 0); } catch { /* left as written */ }
  }
  // `my\ dir/settings.json` is one token the shell hands over with the space intact.
  return /\$/.test(p) ? null : guardSecretValueState.nativePath(p.replace(/\\ /g, ' '));
}
// The anchors a relative path is tried against. A payload field is attacker-shaped input, not a
// promise: a non-string `cwd` reached pathMod.join and threw ERR_INVALID_ARG_TYPE, and a hook that
// exits 1 fails OPEN - the dump it was judging ran (review finding, reproduced with `"cwd": 5`).
export const anchorDirs = () => [...new Set([guardSecretValueState.cwdAnchor, process.env.CLAUDE_PROJECT_DIR, guardSecretValueState.payload && guardSecretValueState.payload.cwd, process.cwd()]
  .filter((d) => typeof d === 'string' && d) as string[])]; // deduped - the project dir and the cwd are usually one directory, listed once

// Brace alternatives (`{settings,x}.json`) - one group per pass, no whitespace or quotes inside,
// which keeps a JSON literal out of the expansion. The cap binds the WORKLIST, not just the result:
// the recursive form capped what it pushed but not what it visited, and 26 groups cost 23s against
// the hook's 10s timeout, which fails open (re-review). A pass costs at most 20 strings, and the
// alternatives past the cap are dropped - a 20-way brace is noise, not a path a model types.
const BRACE_GROUP = /\{([^{}\s"']*,[^{}\s"']*)\}/;
export function expandBraces(p: string): string[] {
  let out = [p];
  for (;;) {
    const next = [];
    let expanded = false;
    for (const s of out) {
      const m = s.match(BRACE_GROUP);
      if (!m) { next.push(s); continue; }
      expanded = true;
      for (const alt of (m[1] as string).split(',')) {
        if (next.length < 20) next.push(s.slice(0, m.index) + alt + s.slice((m.index as number) + m[0].length));
      }
    }
    out = next;
    if (!expanded) return out;
  }
}
const GLOB_CHARS = /[*?[]/;
const globPart = (part: string) => part.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\?/g, '[^/]');
// Each star but the last is settled at its part's first match and never revisited (a lookahead read back by its number),
// so a word with many stars costs one pass over a name: with plain `[^/]*` it cost the masker minutes (G2-16). Every part
// is of one fixed width, so the first match is as good as any. A star inside `[...]` keeps the plain spelling.
export const globToRe = (pat: string) => {
  if (/\[[^\]]*\*/.test(pat)) return new RegExp('^' + globPart(pat).replace(/\*/g, '[^/]*') + '$');
  const [head, ...rest] = pat.split(/\*+/).map(globPart) as [string, ...string[]];
  const tail = rest.pop();
  return new RegExp(`^${head}${rest.map((part, i) => `(?=([^/]*?${part}))\\${i + 1}`).join('')}${tail === undefined ? '' : `[^/]*${tail}`}$`);
};
// `cat .env*` and `cat .claude/*.json` name the file as surely as spelling it out. ONE directory
// listing per glob token - the first anchor that has a match wins, and only the LAST path component
// may glob (a glob in a directory component would need a walk, and this hook runs on every Bash call).
function globPaths(p: string): string[] {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  // `/**` globs the filesystem root, never the project (audit 2026-10-10: it matched a project's credential file)
  const dirPart = idx > 0 ? p.slice(0, idx) : idx === 0 ? p.slice(0, 1) : '';
  const pat = idx >= 0 ? p.slice(idx + 1) : p;
  if (!GLOB_CHARS.test(pat) || GLOB_CHARS.test(dirPart)) return [];
  let re;
  try { re = globToRe(pat); } catch { return []; }
  const dirs = dirPart === '' ? anchorDirs()
    : pathMod.isAbsolute(dirPart) ? [dirPart] : anchorDirs().map((d) => pathMod.join(d, dirPart));
  for (const d of dirs) {
    let names;
    try { names = fs.readdirSync(d); } catch { continue; }
    const hits = names.slice(0, 200).filter((n) => re.test(n)).map((n) => pathMod.join(d, n));
    if (hits.length) return hits;
  }
  return [];
}
// One token -> every path it can name: its brace alternatives and glob matches.
export function candidatePaths(token: unknown): string[] {
  const p = expandPath(token);
  return p ? expandBraces(p).flatMap((b) => (GLOB_CHARS.test(b) ? globPaths(b) : b ? [b] : [])) : [];
}
function statFile(p: string): string | null {
  const cands = pathMod.isAbsolute(p) ? [p] : anchorDirs().map((d) => pathMod.join(d, p));
  for (const c of cands) { try { if (fs.statSync(c).isFile()) return c; } catch { /* next anchor */ } }
  return null;
}
// The token as written first: a file tool's path (Read's absolute `file_path`, a Grep's or a filesystem server's `path`)
// is read by no shell, so a `[`, `{a,b}`, `$` or quote in a folder name is part of it - under `Work [acme]/` every Read
// of a credential file passed (hooks audit 2026-11-29 B8-RG1). The shell reading stays the fallback (`~`, `$HOME`, a glob).
export function resolveFile(token: unknown): string | null {
  const literal = statFile(guardSecretValueState.nativePath(String(token)));
  if (literal) return literal;
  for (const p of candidatePaths(token)) { const f = statFile(p); if (f) return f; }
  return null;
}
// A shell word names what the shell expands it to, and - a path under a folder named with `[` or `$` - the word as
// written: both are judged, so a file named `x{1,2}.json` beside x1.json stands in for neither (hooks audit 2026-11-29 B8-RG2).
export function shellFiles(token: unknown): string[] {
  let expanded = null;
  for (const p of candidatePaths(token)) { expanded = statFile(p); if (expanded) break; }
  return [...new Set([expanded, statFile(guardSecretValueState.nativePath(String(token)))].filter(Boolean) as string[])];
}

// The native realpath first, as secret-chain.mts and layout.mts take it (a Windows 8.3 short name in one spelling and the
// long name in the other matched no store); `realStrict` throws where the path does not exist.
export const realStrict = (p: string) => { try { return fs.realpathSync.native(p); } catch { return fs.realpathSync(p); } };
export const realOf = (p: string) => { try { return realStrict(p); } catch { return pathMod.resolve(p); } };
