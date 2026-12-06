// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// THE FORGE CLASSIFIER - a library, not a hook (like shell-writes.js). Any tool call is read as a forge CONCEPT by its
// WORDS: a CLI's argv (noun then verb, as `gh pr merge`, `glab mr merge`, `az repos pr update` and a CLI nobody listed all
// spell it), an API call's method and path (`curl`, `<cli> api`, `az devops invoke`, Invoke-RestMethod, inline
// interpreter code), and an MCP tool's name plus its operation selectors (`method`, `action`, a `true` flag such as
// `autoComplete`). The vocabulary is data (forge-lexicon.json, overlaid by <data root>/forge-lexicon.json); no list of
// CLIs or MCP servers is the boundary. Three outcomes: a forge noun with a known verb is that concept; a forge noun with
// no known verb is `unknown` (the gates ask); no forge noun is null - not a forge call, left alone.
// The verified routes it is tested against: scripts/fixtures/forge-corpus.js (docs/forge-routes-evidence.md).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);

// The shapes this file reads and builds. A forge result is what `classify` and the shell, API and MCP routes return.
type Dict = Record<string, unknown>;
type Strength = 'known' | 'unknown';
type Transport = 'shell' | 'api' | 'mcp';
interface ForgeResult
{
  concept: string;
  strength: Strength;
  transport: Transport;
  change: string | null;
  ref: string | null;
  head: string | null;
  branch: string | null;
  why: string;
  armed?: boolean;
  at?: number;
  end?: number;
}
interface Lexicon
{
  [key: string]: unknown;
  nouns?: Record<string, string[]>;
  groups?: string[];
  verbs?: Record<string, string[]>;
  shellVerbs?: Record<string, Record<string, string[]>>;
  watchFlags?: string[];
  mergeFlags?: string[];
  armWords?: string[];
  selectors?: string[];
  changeKeys?: string[];
  refKeys?: string[];
  tagKeys?: string[];
  headKeys?: string[];
  forgeServerWords?: string[];
  apiCommands?: string[];
  interpreters?: string[];
  requestCalls?: string[];
  paths?: { re: string; concept: string }[];
  hints?: { kinds?: Record<string, string>; mcpLaunch?: string[] };
  notice?: string | null;
}
interface Verb { cls: string; word: string }
type Nouns = Record<string, string | undefined>;
interface Compiled
{
  lex: Lexicon;
  nounOf: Map<string, string>;
  verbOf: Map<string, string>;
  paths: { re: RegExp; concept: string }[];
  groups: Set<string>;
  selectors: Set<string>;
  watchFlags: Set<string>;
  mergeFlags: Set<string>;
  armWords: Set<string>;
  apiCommands: Set<string>;
  interpreters: Set<string>;
  requestCall: RegExp;
  forgeServer: RegExp;
}
interface ApiCall { method?: unknown; url?: unknown; body?: unknown; bodyHidden?: boolean; unread?: string }
interface CurlConfig { words?: string[]; why?: string }
interface HeredocRedir { op?: string; at: number; target?: { s?: number; e?: number } }
interface ShellCmd { words?: { e: number }[]; redirs?: HeredocRedir[]; elem?: unknown; stage: number }
interface ShellWord { name?: string; argv?: unknown[]; at: number; cmd?: ShellCmd }
interface ShellRead { command: string; parsed?: { cmds?: ShellCmd[] } | null; callDir?: (word: { at: number }) => string | null | undefined }
type ShellResults = ForgeResult[] & { command?: string };
interface Fed { cmd: ShellCmd; at: number; text: string }
interface McpOptions { forgeServers?: string[] | undefined; cwd?: string | undefined }
interface ClassifyOptions { lexicon?: Lexicon; forgeServers?: string[]; parsed?: ShellRead['parsed'] }
interface ClassifyPayload { tool_name?: unknown; tool_input?: Dict; mcp_server?: { name?: string } | null; cwd?: string }
interface ToolAdapters { types?: Record<string, { jobs?: Record<string, unknown>; tools?: unknown[] }> }
interface LsRemote { ok: boolean; refs: Map<string, string>; head?: string | null; reason: string | null }
interface LsRemoteOptions { symref?: boolean; timeout?: number }
interface UnseenHeadInput { cwd: string; change?: unknown; sha?: string | null; branch?: unknown; receiptHead?: unknown }

export const CONCEPTS = Object.freeze({
  MERGE: 'change.merge', BRANCH: 'branch.write', CREATE: 'change.create', RELEASE: 'release.write',
  ANNOTATE: 'change.annotate', PIPELINE: 'pipeline.write', WATCH: 'pipeline.watch', READ: 'read',
});
const { MERGE, BRANCH, CREATE, RELEASE, ANNOTATE, PIPELINE, WATCH, READ } = CONCEPTS;
export const PUBLISH: Set<string> = new Set([MERGE, BRANCH]);
export const PREF_HOLD: Set<string> = new Set([MERGE, BRANCH, CREATE, RELEASE]);
// Which result wins when one command carries several: a publish, then an unknown (it may be one), then the rest.
const RANK: Record<string, number> = { [MERGE]: 7, [BRANCH]: 7, [CREATE]: 5, [RELEASE]: 5, [PIPELINE]: 3, [ANNOTATE]: 3, [WATCH]: 2, [READ]: 1 };
const rankOf = (r: ForgeResult | null | undefined): number => (!r ? 0 : r.strength === 'unknown' ? 6 : RANK[r.concept] || 0);
// Verb classes, strongest first: a tool or a command naming two verbs is read by the stronger.
const VERB_ORDER = ['merge', 'push', 'create', 'write', 'pipeline', 'annotate', 'watch', 'read'];
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const LEX_KEYS = ['nouns', 'groups', 'verbs', 'shellVerbs', 'watchFlags', 'mergeFlags', 'armWords', 'selectors', 'changeKeys', 'refKeys', 'tagKeys',
  'headKeys', 'forgeServerWords', 'apiCommands', 'interpreters', 'requestCalls', 'paths', 'hints'];

// ---- the vocabulary ------------------------------------------------------------------------------------------------
let BASE: Lexicon | null = null;
const baseLexicon = (): Lexicon => BASE || (BASE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'forge-lexicon.json'), 'utf8')) as Lexicon);
// Arrays are appended, objects of arrays merged class by class under the keys the base already has - an overlay adds
// words, it never replaces the vocabulary or reaches an inherited key. A NEW key is taken only where OPEN_KEYS accepts it
// (R013: a self-hosted host's kind, a kind's CLI, that CLI's install line); every other one is pushed to `dropped` by its
// path, so the session start can name it. `after` is never taken from an overlay - the installer runs it after
// `brew install`, and a data-root overlay can arrive in a clone.
const NEVER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HOST_KEY = /^[A-Za-z0-9.-]{1,253}$/;
const CLI_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const FORMULA = /^[a-z0-9][a-z0-9+_.@-]{0,63}$/;
const baseKinds = (): Set<string> => new Set(Object.values((baseLexicon().hints || {}).kinds || {}));
// Each returns the value to take, or undefined once it has named why not.
type OpenKey = (k: string, v: unknown, at: string, dropped: string[]) => unknown;
const OPEN_KEYS: Record<string, OpenKey> = {
  'hints.kinds': (k, v, at, dropped) => {
    if (!HOST_KEY.test(k)) return void dropped.push(`${at} (not a host name)`);
    if (typeof v !== 'string' || !baseKinds().has(v)) return void dropped.push(`${at} (not a known kind)`);
    return v;
  },
  'hints.clis': (k, v, at, dropped) => {
    if (!baseKinds().has(k)) return void dropped.push(`${at} (not a known kind)`);
    if (typeof v !== 'string' || !CLI_NAME.test(v)) return void dropped.push(`${at} (not a CLI name)`);
    return v;
  },
  'hints.install': (k, v, at, dropped) => {
    if (!CLI_NAME.test(k)) return void dropped.push(`${at} (not a CLI name)`);
    const install = v as Dict | null | undefined;
    if (!install || typeof install !== 'object' || Array.isArray(install) || typeof install.how !== 'string' || !/^https:\/\/\S+$/.test(install.how)) return void dropped.push(`${at} (how is no https URL)`);
    const out: { how: string; brew?: string } = { how: install.how };
    for (const key of Object.keys(install)) {
      if (key === 'how') continue;
      if (key === 'brew' && typeof install.brew === 'string' && FORMULA.test(install.brew)) out.brew = install.brew;
      else dropped.push(`${at}.${key}${key === 'brew' ? ' (not a formula name)' : key === 'after' ? ' (after is not taken from an overlay)' : ''}`);
    }
    return out;
  },
};
function mergeInto(base: unknown, add: unknown, at = '', dropped: string[] = []): unknown {
  if (Array.isArray(base)) return Array.isArray(add) ? [...base, ...add.filter((w: unknown) => !base.includes(w))] : base;
  if (!base || typeof base !== 'object' || !add || typeof add !== 'object' || Array.isArray(add)) return base;
  const baseObject = base as Dict;
  const addObject = add as Dict;
  const out: Dict = { ...baseObject };
  for (const k of Object.keys(addObject)) {
    const p = at ? `${at}.${k}` : k;
    if (NEVER_KEYS.has(k)) { dropped.push(p); continue; }
    if (Object.prototype.hasOwnProperty.call(baseObject, k)) {
      if (k === 'after' && /^hints\.install\.[^.]+$/.test(at)) { dropped.push(`${p} (after is not taken from an overlay)`); continue; }
      out[k] = mergeInto(baseObject[k], addObject[k], p, dropped);
      continue;
    }
    const open = OPEN_KEYS[at];
    if (!open) { dropped.push(p); continue; }
    const v = open(k, addObject[k], p, dropped);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const loaded = new Map<string, Lexicon>();
export function loadLexicon(projectRoot?: string | null, env: NodeJS.ProcessEnv = process.env): Lexicon {
  let root = 'unused';
  try { root = path.join(String(projectRoot || process.cwd()), (require('./layout.mts') as typeof import('./layout.mts')).dataRoot(env)); } catch { /* no layout */ }
  const cached = loaded.get(root);
  if (cached) return cached;
  const base = baseLexicon();
  let lex: Lexicon = { ...base };
  const overlay = path.join(root, 'forge-lexicon.json');
  let notice: string | null = null;
  if (fs.existsSync(overlay)) {
    try {
      const add: Dict | null = JSON.parse(fs.readFileSync(overlay, 'utf8'));
      const dropped: string[] = [];
      if (add && typeof add === 'object' && !Array.isArray(add)) {
        for (const k of Object.keys(add)) {
          if (k.startsWith('_')) continue; // a comment key, as the base file's own _note
          if (!LEX_KEYS.includes(k)) { dropped.push(k); continue; }
          if (k === 'hints' && (!add['hints'] || typeof add['hints'] !== 'object' || Array.isArray(add['hints']))) { dropped.push('hints'); continue; }
          lex[k] = mergeInto(base[k], add[k], k, dropped);
        }
      }
      if (dropped.length) notice = `the forge-lexicon.json overlay at ${overlay} names keys the vocabulary does not read - ignored: ${dropped.slice(0, 8).join(', ')}${dropped.length > 8 ? ` and ${dropped.length - 8} more` : ''}`;
    } catch (err) {
      notice = `the forge-lexicon.json overlay at ${overlay} is not valid JSON (${(err as Error).message}) - ignored, the base vocabulary applies`;
    }
  }
  lex = Object.freeze({ ...lex, notice });
  loaded.set(root, lex);
  return lex;
}
// A lexicon compiled once into lookups.
const compiled = new WeakMap<Lexicon, Compiled>();
function compile(lex: Lexicon): Compiled {
  const known = compiled.get(lex);
  if (known) return known;
  const nounOf = new Map<string, string>();
  for (const [cls, words] of Object.entries(lex.nouns || {})) for (const w of words || []) if (!nounOf.has(w)) nounOf.set(w, cls);
  const verbOf = new Map<string, string>();
  for (const cls of VERB_ORDER) for (const w of (lex.verbs || {})[cls] || []) if (!verbOf.has(w)) verbOf.set(w, cls);
  const paths: { re: RegExp; concept: string }[] = [];
  for (const p of lex.paths || []) { try { paths.push({ re: new RegExp(p.re), concept: p.concept }); } catch { /* an overlay's bad regex */ } }
  const c: Compiled = {
    lex, nounOf, verbOf, paths,
    groups: new Set(lex.groups || []), selectors: new Set(lex.selectors || []), watchFlags: new Set(lex.watchFlags || []),
    mergeFlags: new Set(lex.mergeFlags || []), armWords: new Set(lex.armWords || []), apiCommands: new Set(lex.apiCommands || []), interpreters: new Set(lex.interpreters || []),
    requestCall: new RegExp(`(?:^|[^a-z0-9_])(?:${(lex.requestCalls || []).map((w) => String(w).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)'})`, 'i'),
    forgeServer: new RegExp(`(?:^|[^a-z])(?:${(lex.forgeServerWords || ['git']).map((w) => w.replace(/[^a-z0-9]/g, '')).join('|')})`, 'i'),
  };
  compiled.set(lex, c);
  return c;
}

// ---- words ---------------------------------------------------------------------------------------------------------
// A name split into lower-case words: camelCase, `_`, `-`, `/`, `.`, spaces; `pull request` / `merge request` and
// `auto merge` / `auto complete` joined back into the one noun or verb they spell.
export function tokens(text: unknown): string[] {
  const raw = String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i] as string, n = raw[i + 1];
    if ((t === 'pull' || t === 'merge') && (n === 'request' || n === 'requests')) { out.push(`${t}_request`); i++; continue; }
    if (t === 'auto' && (n === 'merge' || n === 'complete')) { out.push(`auto${n}`); i++; continue; }
    if (t === 'bypass' && n === 'policy') { out.push('bypasspolicy'); i++; continue; }
    out.push(t);
  }
  return out;
}
function bestVerb(c: Compiled, words: string[]): Verb | null {
  let best: Verb | null = null;
  for (const w of words) {
    const cls = c.verbOf.get(w);
    if (cls && (!best || VERB_ORDER.indexOf(cls) < VERB_ORDER.indexOf(best.cls))) best = { cls, word: w };
  }
  return best;
}
// A merge that lands LATER - an auto-merge, a merge queue: the result carries `armed`.
const armedBy = (c: Compiled, words: unknown[]): boolean => words.some((w) => c.armWords.has(String(w).toLowerCase()));
function nounsIn(c: Compiled, words: string[]): Nouns {
  const found: Nouns = {};
  for (const w of words) { const cls = c.nounOf.get(w); if (cls && !found[cls]) found[cls] = w; }
  return found;
}
// The concept a verb class makes of the object its nouns name. `fileAsRef` reads a file word as a ref write - on the MCP
// route the forge-shape check then decides, so a bare `write_file` on a filesystem server is never a branch.
function conceptOf(verb: string, nouns: Nouns, fileAsRef: boolean): string | null {
  const change = nouns.change || nouns.review;
  const ref = nouns.ref || (fileAsRef && nouns.file);
  if (verb === 'merge') return change ? MERGE : ref ? BRANCH : nouns.release ? RELEASE : null;
  if (verb === 'push') return BRANCH;
  if (verb === 'create' || verb === 'write') {
    if (nouns.review || (change && nouns.annotation)) return ANNOTATE;
    if (change) return verb === 'create' ? CREATE : ANNOTATE;
    if (nouns.release) return RELEASE;
    if (ref) return BRANCH;
    return nouns.pipeline ? PIPELINE : null;
  }
  if (verb === 'pipeline') return nouns.pipeline || change ? PIPELINE : null;
  if (verb === 'annotate') return nouns.pipeline && !change ? PIPELINE : change ? ANNOTATE : null;
  if (verb === 'watch') return nouns.pipeline || change ? WATCH : null;
  if (verb === 'read') return change || nouns.release || nouns.pipeline || ref || nouns.file ? READ : null;
  return null;
}
const result = (concept: string, strength: Strength, transport: Transport, why: string, extra: Partial<ForgeResult> = {}): ForgeResult => ({ concept, strength, transport, change: null, ref: null, head: null, branch: null, why, ...extra });
// A forge noun the call names, with no verb any class knows: the strongest act that noun admits, `unknown` - the gates ask.
function unknownOf(nouns: Nouns, transport: Transport, why: string, extra?: Partial<ForgeResult>): ForgeResult | null {
  const concept = nouns.change || nouns.review ? MERGE : nouns.release ? RELEASE : nouns.ref ? BRANCH : null;
  return concept ? result(concept, 'unknown', transport, why, extra) : null;
}

// ---- the API route -------------------------------------------------------------------------------------------------
// One HTTP call: its method, its path (lower-cased, no host or query), the body when it is visible on the call, and
// whether a body comes from a file or stdin the hook cannot read.
function classifyApi(c: Compiled, { method, url, body, bodyHidden }: ApiCall, transport: Transport): ForgeResult | null {
  const m = String(method || 'GET').toUpperCase();
  let p = String(url || '').replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/[?#].*$/, '').toLowerCase();
  if (p && !p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/+$/, '');
  if (/(?:^|\/)graphql$/.test(p)) {
    const text = String(body || '');
    const mut = /\bmutation\b[^{]*\{\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
    if (!mut) return bodyHidden && m !== 'GET' ? result(MERGE, 'unknown', transport, 'a GraphQL call whose body the hook cannot read') : result(READ, 'known', transport, 'a GraphQL query');
    const words = tokens(mut[1]);
    const verb = bestVerb(c, words);
    const concept = verb && conceptOf(verb.cls, nounsIn(c, words), true);
    if (concept) return result(concept, 'known', transport, `GraphQL mutation ${mut[1]}`, concept === MERGE && armedBy(c, words) ? { armed: true } : {});
    return unknownOf(nounsIn(c, words), transport, `GraphQL mutation ${mut[1]} has no known verb`) || null;
  }
  const segs = tokens(p);
  const nouns = nounsIn(c, segs);
  const forgeish = nouns.change || nouns.release || nouns.ref || nouns.file || nouns.pipeline;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return forgeish ? result(READ, 'known', transport, `${m} ${p}`) : null;
  for (const rule of c.paths) {
    if (!rule.re.test(p)) continue;
    if (rule.concept === 'change.item') {
      const said = tokens(body);
      if (bestVerb(c, said) && bestVerb(c, said)?.cls === 'merge') return result(MERGE, 'known', transport, `${m} ${p} with a completing body`);
      if (bodyHidden) return result(MERGE, 'unknown', transport, `${m} ${p} with a body the hook cannot read`);
      return result(ANNOTATE, 'known', transport, `${m} ${p}`);
    }
    return result(rule.concept, 'known', transport, `${m} ${p}`);
  }
  return unknownOf(nouns, transport, `${m} ${p} matches no known forge path`);
}

// ---- the shell route -----------------------------------------------------------------------------------------------
const baseName = (name: unknown): string => String(name || '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
const isFlag = (w: string): boolean => /^-/.test(w);
function flagValue(argv: string[], names: string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    for (const n of names) {
      if (a === n && i + 1 < argv.length) return argv[i + 1] as string;
      if (a.startsWith(`${n}=`)) return a.slice(n.length + 1);
      if (/^-[A-Za-z]$/.test(n) && a.startsWith(n) && a.length > 2 && !a.startsWith('--')) return a.slice(2);
    }
  }
  return null;
}
const changeFromArgs = (argv: string[]): string | null => {
  const id = flagValue(argv, ['--id', '--iid', '--number']);
  if (id && /^\d+$/.test(id)) return id;
  for (const a of argv) {
    if (/^#?\d+$/.test(a)) return a.replace('#', '');
    const u = /\/(?:pull|pulls|merge_requests|pullrequest|pullrequests)\/(\d+)/.exec(a);
    if (u) return u[1] as string;
  }
  return null;
};
// R015: the branch a merge naming no number merges - '@' (the current branch) with no positional word, the one word it
// names, else null. A repo flag (`-R`, `--repo`) points at another repository, whose branches this checkout cannot read:
// null, today's rule. The word after a flag that takes a value is that value, never a branch.
const MERGE_VALUE_FLAGS: Record<string, Set<string>> = {
  gh: new Set(['-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit', '-R', '--repo']),
  glab: new Set(['-m', '--message', '--squash-message', '--sha', '-R', '--repo']),
};
export function branchSelector(cli: unknown, rest: unknown[] | null | undefined): string | null {
  const words = (rest || []).map(String);
  if (words.some((w) => w === '-R' || w === '--repo' || w.startsWith('--repo=') || /^-R./.test(w))) return null;
  const takes = MERGE_VALUE_FLAGS[String(cli || '').toLowerCase()] || new Set();
  const positional: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (/^-/.test(w)) { if (!w.includes('=') && takes.has(w)) i++; continue; }
    positional.push(w);
  }
  if (!positional.length) return '@';
  return positional.length === 1 && !/^#?\d+$/.test(positional[0] as string) && !(positional[0] as string).includes('://') ? positional[0] as string : null;
}
// curl's -K / --config file (E-batch fn-10b): read up to CURL_CONFIG_MAX bytes from where the call runs, each line turned
// into argv words as curl reads it - `name = value`, `name: value`, `name value`, `--name value`, a bare switch, a quoted
// value - and parsed with the call's own. A file it cannot read (missing, stdin, past the cap, a config nested three deep)
// makes the call `unknown`, as a hidden body does: the gates ask, never pass it as a read.
const CURL_CONFIG_MAX = 64 * 1024;
function curlConfigWords(text: unknown): string[] {
  const out: string[] = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(-{0,2}[A-Za-z0-9][\w-]*)(?:\s*[=:]\s*|\s+|$)(.*)$/.exec(line);
    if (!m) continue;
    const name = (m[1] as string).startsWith('-') ? m[1] as string : (m[1] as string).length === 1 ? `-${m[1]}` : `--${m[1]}`;
    let value = (m[2] as string).trim();
    if (value.startsWith('"')) value = value.slice(1).replace(/"\s*$/, '').replace(/\\(.)/g, '$1');
    out.push(name);
    if (value !== '') out.push(value);
  }
  return out;
}
export function readCurlConfig(file: string | null | undefined, dir?: string): CurlConfig {
  if (!file || file === '-') return { why: 'stdin' };
  // E-batch final review M2: a descriptor names the CALL's stdin or a redirect, never a file the hook can read - its own stdin
  // is drained, so `-K /dev/stdin <<< ...` read as an empty config and the call passed. A non-file is refused by stat, before
  // an open a FIFO would block.
  if (/^\/dev\/(?:stdin|fd\/\d+)$|^\/proc\/self\/fd\/\d+$/.test(file)) return { why: `${file} is a descriptor` };
  const where = path.resolve(dir || process.cwd(), file.replace(/^~(?=\/|$)/, os.homedir()));
  let fd: number | undefined;
  try {
    if (!fs.statSync(where).isFile()) return { why: `${path.basename(where)} is not a regular file` };
    fd = fs.openSync(where, 'r');
    const buf = Buffer.alloc(CURL_CONFIG_MAX + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > CURL_CONFIG_MAX) return { why: `${path.basename(where)} is over 64KB` };
    return { words: curlConfigWords(buf.subarray(0, n).toString('utf8')) };
  } catch (err) { return { why: `${path.basename(where)}: ${(err as NodeJS.ErrnoException).code || (err as Error).name}` }; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}
// One HTTP call read off an API-capable command word, or null when the word is not one. A curl config the hook cannot read
// comes back as { unread: <why> }.
function apiCallOf(c: Compiled, name: string, argv: string[], dir: string, depth = 0): ApiCall | null {
  if (name === 'curl') {
    const own: string[] = [], extra: string[] = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] as string;
      let file: string | null | undefined = null;
      if (a === '-K' || a === '--config') { file = argv[i + 1]; i++; }
      else if (a.startsWith('--config=')) file = a.slice(9);
      else if (/^-K./.test(a)) file = a.slice(2);
      else { own.push(a); continue; }
      if (depth >= 2) return { unread: 'a curl config nested past two levels' };
      const read = readCurlConfig(file, dir);
      if (!read.words) return { unread: `curl's config file (${read.why})` };
      extra.push(...read.words);
    }
    if (extra.length) return apiCallOf(c, name, [...own, ...extra], dir, depth + 1);
    let method: string | null | undefined = null, url: string | null | undefined = null, body = '', bodyHidden = false, upload = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] as string, next = argv[i + 1];
      if (a === '-X' || a === '--request') { method = next; i++; }
      else if (/^-[A-Za-z]*X$/.test(a) && !a.startsWith('--')) { method = next; i++; }
      else if (/^-[A-Za-z]*X[A-Z]+$/.test(a) && !a.startsWith('--')) method = a.replace(/^-[A-Za-z]*X/, '');
      else if (a.startsWith('--request=')) method = a.slice(10);
      else if (/^(?:-d|--data|--data-raw|--data-binary|--data-urlencode|--json|-F|--form|--form-string)$/.test(a)) {
        if (String(next || '').startsWith('@')) bodyHidden = true; else body += ` ${next || ''}`;
        i++;
      } else if (a === '-T' || a === '--upload-file') { upload = true; i++; }
      else if (a === '-G' || a === '--get') method = 'GET';
      else if (a === '--url') { url = next; i++; }
      else if (/^https?:\/\//i.test(a)) url = url || a;
    }
    if (!url) return null;
    return { method: method || (upload ? 'PUT' : body || bodyHidden ? 'POST' : 'GET'), url, body, bodyHidden };
  }
  if (name === 'wget') {
    const url = argv.find((a) => /^https?:\/\//i.test(a));
    if (!url) return null;
    const post = flagValue(argv, ['--post-data', '--body-data']);
    const file = flagValue(argv, ['--post-file', '--body-file']);
    return { method: flagValue(argv, ['--method']) || (post || file ? 'POST' : 'GET'), url, body: post || '', bodyHidden: !!file };
  }
  if (name === 'http' || name === 'https' || name === 'xh') {
    const pos = argv.filter((a) => !isFlag(a));
    let method: string | null = null;
    if (pos.length && METHODS.has((pos[0] as string).toUpperCase())) method = (pos.shift() as string).toUpperCase();
    const url = pos.shift();
    if (!url) return null;
    const items = pos.filter((a) => /[=:]/.test(a));
    return { method: method || (items.length ? 'POST' : 'GET'), url, body: items.join(' '), bodyHidden: false };
  }
  if (/^(?:invoke-restmethod|invoke-webrequest|irm|iwr)$/.test(name)) {
    const lower = argv.map((a) => (isFlag(a) ? a.toLowerCase() : a));
    const url = flagValue(lower, ['-uri']) || argv.find((a) => /^https?:\/\//i.test(a));
    if (!url) return null;
    return { method: flagValue(lower, ['-method']) || 'GET', url, body: flagValue(lower, ['-body']) || '', bodyHidden: !!flagValue(lower, ['-infile']) };
  }
  if ((name === 'gh' || name === 'glab' || name === 'tea') && argv[0] === 'api') {
    const VALUED = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--hostname', '--cache', '--preview', '-p', '--form']);
    let method: string | null | undefined = null, url: string | null = null, body = '', bodyHidden = false, fields = false;
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i] as string, next = argv[i + 1];
      if (a === '-X' || a === '--method') { method = next; i++; continue; }
      // -F / --field reads a value opening with @ from a file (E-batch fn-10a); -f / --raw-field takes it as text.
      const fieldValue = /^(?:-F|--field)$/.test(a) ? next : a.startsWith('--field=') ? a.slice(8) : /^-F./.test(a) ? a.slice(2) : null;
      if (fieldValue !== null) { fields = true; if (/^[^=]*=@/.test(String(fieldValue || ''))) bodyHidden = true; else body += ` ${fieldValue || ''}`; if (fieldValue === next) i++; continue; }
      if (/^(?:-f|--raw-field|--form)$/.test(a)) { fields = true; body += ` ${next || ''}`; i++; continue; }
      if (a === '--input') { fields = true; bodyHidden = true; i++; continue; }
      if (VALUED.has(a)) { i++; continue; }
      if (!isFlag(a) && !url) url = a;
    }
    if (!url) return null;
    return { method: method || (fields ? 'POST' : 'GET'), url, body, bodyHidden };
  }
  if (name === 'az' && argv[0] === 'devops' && argv[1] === 'invoke') {
    const area = flagValue(argv, ['--area']) || '', resource = flagValue(argv, ['--resource']) || '';
    const route = flagValue(argv, ['--route-parameters']) || '';
    const id = (/(?:pullrequestid|id)=(\d+)/i.exec(route) || [])[1] || '0';
    return { method: flagValue(argv, ['--http-method']) || 'GET', url: `/${area}/${resource}/${id}`, body: '', bodyHidden: !!flagValue(argv, ['--in-file']) };
  }
  if (name === 'az' && argv[0] === 'rest') {
    const url = flagValue(argv, ['--url', '--uri', '-u']);
    if (!url) return null;
    const body = flagValue(argv, ['--body', '-b']) || '';
    return { method: flagValue(argv, ['--method', '-m']) || (body ? 'POST' : 'GET'), url, body: body.startsWith('@') ? '' : body, bodyHidden: body.startsWith('@') };
  }
  return null;
}
// Inline interpreter code (`node -e`, `python -c`, a heredoc into one) that makes a request - a `requestCalls` word in it:
// every URL in it is a call, its method sniffed from the code; a write path with no method the hook can see is `unknown`.
// Without a request call a URL is text the code prints or writes (replay 2026-10-23: four file edits asked, a deny in
// auto mode); a client no word names goes unasked.
function interpreterCalls(c: Compiled, code: string): ForgeResult[] {
  const out: ForgeResult[] = [];
  if (!c.requestCall.test(code)) return out;
  const method = (/\bmethod\s*[:=]\s*['"]?(put|post|patch|delete|get)\b/i.exec(code) || /\brequests\.(put|post|patch|delete|get)\b/i.exec(code)
    || /['"](PUT|POST|PATCH|DELETE)['"]/.exec(code) || [])[1];
  const isGraphql = /\bmutation\b/.test(code);
  for (const m of code.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
    const url = m[0];
    const probe = classifyApi(c, { method: method || 'POST', url, body: isGraphql ? code : '', bodyHidden: false }, 'api');
    if (!probe) continue;
    if (method) out.push(probe);
    else if (probe.concept === READ) out.push(probe);
    else out.push({ ...probe, strength: 'unknown', why: `${probe.why} - inline code whose HTTP method the hook cannot see` });
  }
  return out;
}
// A CLI's argv read in CLI order: group words skipped, then the nouns, then the verb - `gh pr merge`, `az repos pr update`,
// `tea actions runs list`. A noun that is also a verb and ends the nouns is the verb (`az pipelines run`, `gh pr checks`).
// After a change noun a review or annotation noun is part of the object (`az repos pr reviewer add`, `glab mr note create`);
// so is a sub-group word right before a verb that publishes nothing (`az repos policy approver-count create`, `tea releases
// assets create`).
// The verb slot also reads the lexicon's `shellVerbs` - short aliases (`tea pulls m`) keyed by the object's class.
function classifyCli(c: Compiled, name: string, argv: string[]): ForgeResult | null {
  const lead: string[] = [];
  for (const a of argv) { if (isFlag(a)) break; lead.push(a); }
  let i = 0;
  let grouped = false;
  while (i < lead.length && c.groups.has(lead[i] as string)) { i++; grouped = true; }
  const nouns: string[] = [];
  const ofChange = () => nouns.some((n) => c.nounOf.get(n) === 'change');
  const shellNoun = (w: string) => { const cls = c.nounOf.get(w); return cls === 'change' || cls === 'release' || cls === 'pipeline' || (grouped && cls === 'ref') || ((cls === 'review' || cls === 'annotation') && ofChange()) ? cls : null; };
  while (i < lead.length && shellNoun(lead[i] as string)) nouns.push(lead[i++] as string);
  if (!nouns.length) return null;
  const objectClass = () => { const k = new Set(nouns.map((n) => c.nounOf.get(n))); return k.has('release') ? 'release' : k.has('ref') ? 'ref' : k.has('change') ? 'change' : 'pipeline'; };
  const alias = (w: string): Verb | null => { const own: Record<string, string[]> = ((c.lex.shellVerbs || {})[objectClass()]) || {}; const cls = VERB_ORDER.find((v) => (own[v] || []).includes(w)); return cls ? { cls, word: w } : null; };
  const exact = (w: string | undefined): boolean => !!w && (c.verbOf.has(w) || !!alias(w));
  // A sub-group names a sub-resource (a pipeline's variable, a release's asset), which never moves a ref: a skip never
  // lands on a merge or a push - `yarn run build git push` is a script's arguments.
  const publishes = (w: string): boolean => { const v = alias(w) || { cls: c.verbOf.get(w) }; return v.cls === 'merge' || v.cls === 'push'; };
  if (lead[i] && !exact(lead[i]) && !/^#?\d+$/.test(lead[i] as string) && exact(lead[i + 1]) && !publishes(lead[i + 1] as string)) i++;
  let verbWord: string | undefined = lead[i];
  let verb = verbWord ? alias(verbWord) || bestVerb(c, tokens(verbWord)) : null;
  if (!verb && nouns.length > 1 && c.verbOf.has(nouns[nouns.length - 1] as string)) { verbWord = nouns.pop(); verb = { cls: c.verbOf.get(verbWord as string) as string, word: verbWord as string }; }
  else if (!verb && nouns.length === 1 && c.verbOf.get(nouns[0] as string) === 'read' && !verbWord) { verb = { cls: 'read', word: nouns[0] as string }; }
  const classes: Nouns = {};
  for (const n of nouns) { const cls = c.nounOf.get(n); classes[cls as string] = n; }
  const object: Nouns = classes.release ? { release: classes.release } : classes.ref ? { ref: classes.ref }
    : classes.change ? { change: classes.change, review: classes.review, annotation: classes.annotation } : { pipeline: classes.pipeline };
  if (nouns.some((n) => c.nounOf.get(n) === 'pipeline') && !classes.release && !classes.ref && !classes.change) object.pipeline = classes.pipeline;
  const rest = argv.slice(lead.length);
  const flagWords = rest.filter(isFlag).map((f) => f.replace(/=.*$/, ''));
  const extra: Partial<ForgeResult> = { change: changeFromArgs(argv.slice(i + 1)), ref: flagValue(argv, ['--base', '--target-branch', '--branch', '--target']), head: flagValue(argv, ['--sha', '--match-head-commit']) };
  if (!extra.change) extra.branch = branchSelector(name, argv.slice(i + 1));
  const label = `${name} ${[...nouns, verbWord || ''].join(' ').trim()}`;
  if (!verb) {
    if (!verbWord || /^#?\d+$/.test(verbWord) || /[=/.:]/.test(verbWord) || /[A-Z]/.test(verbWord)) {
      if (classes.change && !classes.release) return result(flagWords.some((f) => c.watchFlags.has(f)) ? WATCH : READ, 'known', 'shell', `${label}: a bare change-request noun lists or shows`, extra);
      return null;
    }
    return classes.change ? result(MERGE, 'unknown', 'shell', `${label}: '${verbWord}' is no known verb for a change request`, extra) : null;
  }
  let cls = verb.cls;
  if (cls === 'read' || cls === 'watch') {
    if (cls === 'read' && flagWords.some((f) => c.watchFlags.has(f))) cls = 'watch';
  } else if (cls === 'create' || cls === 'write') {
    const flagSaysMerge = flagWords.some((f) => { const t = tokens(f); const v = bestVerb(c, [f.replace(/^-+/, ''), ...t]); return v && v.cls === 'merge'; });
    const valueSaysMerge = [...c.mergeFlags].some((f) => { const v = flagValue(argv, [f]); return v && !/\s/.test(v) && bestVerb(c, tokens(v))?.cls === 'merge'; });
    if (flagSaysMerge || valueSaysMerge) cls = 'merge';
  }
  const concept = conceptOf(cls, object, true);
  if (!concept) return null;
  // A release is read by its tag (the word after the verb, or --tag), never --target - that is the commit it tags.
  if (concept === RELEASE) extra.ref = flagValue(argv, ['--tag', '--tag-name']) || (lead[i + 1] && !/^#?\d+$/.test(lead[i + 1] as string) ? lead[i + 1] as string : null);
  if (concept === MERGE) {
    const off = (k: number) => /^(?:false|0|no|off)$/i.test((rest[k] as string).includes('=') ? (rest[k] as string).slice((rest[k] as string).indexOf('=') + 1) : String(rest[k + 1] || ''));
    if (rest.some((a, k) => isFlag(a) && armedBy(c, tokens(a.replace(/=.*$/, ''))) && !off(k))) extra.armed = true;
  }
  return result(concept, 'known', 'shell', `${label}${cls !== verb.cls ? ` (${cls} by its flags)` : ''}`, extra);
}
function classifyShell(c: Compiled, raw: unknown, cwd?: string, pre?: ShellRead | null): ShellResults {
  let sw: typeof import('./shell-writes.js');
  try { sw = require('./shell-writes.js') as typeof import('./shell-writes.js'); } catch { return []; }
  let read: ShellRead | null | undefined = pre;
  if (!read) { try { read = sw.gitText(String(raw || ''), cwd || process.cwd()); } catch { return []; } }
  const shellRead: ShellRead = read;
  const { command, parsed } = shellRead;
  let words: ShellWord[];
  try { words = sw.commandWords(command, parsed); } catch { return []; }
  const out: ShellResults = [];
  // Where each heredoc / here-string goes: the simple command whose redirect opens it. An interpreter reads one of its own
  // stage's, or one an earlier stage of its pipe passes on (`cat <<EOF | node`); a body any other command takes is text
  // (E-batch fn-4: `cat <<EOF > notes.md` beside a `node -e` scanned the notes as code).
  let fed: Fed[] | null = null;
  const fedTo = (cmd: ShellCmd | undefined, span: { at: number; end: number }): string[] => {
    if (!fed) {
      fed = [];
      const docs = new Map<unknown, string>();
      try { for (const h of sw.heredocsOf(command)) docs.set(h.index, command.slice(h.bodyStart, h.bodyEnd)); } catch { /* none */ }
      for (const k of (parsed && parsed.cmds) || []) for (const r of k.redirs || []) {
        if ((r.op === '<<' || r.op === '<<-') && docs.has(r.at)) fed.push({ cmd: k, at: r.at, text: docs.get(r.at) as string });
        else if (r.op === '<<<' && r.target && typeof r.target.s === 'number') fed.push({ cmd: k, at: r.at, text: command.slice(r.target.s, r.target.e) });
      }
    }
    // E-batch final review I1: one opened INSIDE the interpreter's own words (`python3 -c "$(cat <<'EOF' ... EOF)"`) is its
    // code too - the substitution's `cat` owns the redirect, the interpreter runs what it prints.
    const inside = (d: Fed) => span && typeof d.at === 'number' && d.at > span.at && d.at < span.end;
    return fed.filter((d) => d.cmd === cmd || (cmd && d.cmd.elem === cmd.elem && d.cmd.stage < cmd.stage) || inside(d)).map((d) => d.text);
  };
  const dirOf = (w: ShellWord): string => { try { return (shellRead.callDir && shellRead.callDir({ at: w.at })) || cwd || process.cwd(); } catch { return cwd || process.cwd(); } };
  for (const w of words) {
    const name = baseName(w.name);
    const argv = (w.argv || []).map(String);
    const ws = w.cmd && w.cmd.words;
    const span = { at: w.at, end: ws && ws.length ? (ws[ws.length - 1] as { e: number }).e : command.length };
    let r: ForgeResult | null = null;
    const api = c.apiCommands.has(name) || name === 'gh' || name === 'glab' || name === 'tea' || name === 'az' ? apiCallOf(c, name, argv, dirOf(w)) : null;
    if (api && api.unread) r = result(MERGE, 'unknown', 'api', `${name} reads its options from ${api.unread}`);
    else if (api) r = classifyApi(c, api, 'api');
    else if (c.interpreters.has(name)) {
      const flagAt = argv.findIndex((a) => /^(?:-[A-Za-z]*[eEc]|-p|--eval|--print|-command)$/i.test(a));
      const code = [...(flagAt >= 0 && argv[flagAt + 1] ? [argv[flagAt + 1] as string] : []), ...fedTo(w.cmd, span)];
      r = code.flatMap((t) => interpreterCalls(c, t)).sort((a, b) => rankOf(b) - rankOf(a))[0] || null;
    } else if (name === 'git') {
      if (argv.length && c.nounOf.get(argv[0] as string) === 'change') r = classifyCli(c, name, argv);
    } else if (name !== 'sudo' && name !== 'env' && name !== 'xargs') r = classifyCli(c, name, argv);
    if (r) out.push({ ...r, ...span });
  }
  out.command = command;
  return out;
}

// ---- the MCP route -------------------------------------------------------------------------------------------------
// A tool of a known LOCAL type - a navigation, documentation or memory server's, the adapter table's types (built by
// scripts/tool-adapters.mts, read from the capture skill beside the hooks) - can move no remote ref, under any registration
// (no-MCP spec N6, 2026-10-24: the stack ships no server, so this replaces the old exemption of the stack's own names). A
// browser, desktop or mobile tool can act outward and is judged. No table beside the hooks: no tool is exempt.
const LOCAL_JOBS = new Set(['navigation', 'documentation', 'memory']);
let localTools: Set<string> | null = null;
export function localTool(toolName: unknown): boolean {
  const m = /^mcp__.+__(.+)$/.exec(String(toolName || ''));
  if (!m) return false;
  if (!localTools) {
    localTools = new Set();
    try {
      const table: ToolAdapters = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'skills', 'capture-preferences', 'scripts', 'tool-adapters.json'), 'utf8'));
      for (const type of Object.values(table.types || {})) {
        const jobs = Object.keys((type && type.jobs) || {});
        if (jobs.length && jobs.every((j) => LOCAL_JOBS.has(j))) for (const t of type.tools || []) localTools.add(String(t));
      }
    } catch { /* no table: nothing is exempt */ }
  }
  return localTools.has(m[1] as string);
}
const keyValue = (input: Dict, keys: string[]): string | null => { for (const k of keys) { const v = input[k]; if (typeof v === 'string' || typeof v === 'number') return String(v); } return null; };
// FORGE-SHAPED: a branch, tag, file or release word means a git ref only on a forge server - Supabase and Neon branch a
// database, Sentry releases a build, AWS tags a resource, a local git server commits to disk. Shaped: the input names a
// remote repository (owner + repo, a `group/project` path, a repository id); or the server's key carries a forge word and
// the input is not a local checkout's (a `repo_path`, an absolute path); or the MCP configs launch it as a forge server
// (forgeServersOf, read only when the first two say no). A change-request word and a push are every server's.
const LOCAL_KEY = /^(?:repo_?path|repository_?path|local_?path|cwd|dir|directory|working_?dir|workdir|worktree)$/i;
const ABS_PATH = /^(?:\/|~[\\/]|[A-Za-z]:[\\/]|\\\\)/;
function coordinates(inp: Dict): boolean {
  const s = (k: string): string | null => (typeof inp[k] === 'string' && inp[k] ? inp[k] as string : null);
  if ((s('owner') || s('org') || s('organization') || s('namespace') || s('workspace')) && (s('repo') || s('repository') || s('repo_slug') || s('repoSlug'))) return true;
  for (const k of ['repo', 'repository', 'project', 'project_id', 'projectId', 'project_path', 'projectPath', 'full_name', 'fullName']) if (/^[\w.-]+(?:\/[\w.-]+)+$/.test(s(k) || '')) return true;
  return ['repositoryId', 'repository_id', 'repoId', 'repo_id'].some((k) => (typeof inp[k] === 'string' && inp[k]) || typeof inp[k] === 'number');
}
const localOnly = (inp: Dict): boolean => Object.entries(inp).some(([k, v]) => typeof v === 'string' && (LOCAL_KEY.test(k) || (/path|repo|dir/i.test(k) && ABS_PATH.test(v))));
const serverKey = (s: unknown): string => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
function forgeShaped(c: Compiled, serverName: string, inp: Dict, opts: McpOptions): boolean {
  if (coordinates(inp)) return true;
  if (localOnly(inp)) return false;
  if (c.forgeServer.test(serverName)) return true;
  let listed = opts.forgeServers;
  if (!Array.isArray(listed)) { try { listed = forgeServersOf(process.env.CLAUDE_PROJECT_DIR || opts.cwd || process.cwd(), process.env, (c.lex.hints || {}).mcpLaunch); } catch { listed = []; } }
  return listed.some((n) => serverKey(n) === serverKey(serverName));
}
function classifyMcp(c: Compiled, toolName: string, input: unknown, server: { name?: string } | null | undefined, opts: McpOptions = {}): ForgeResult | null {
  const name = String(toolName);
  const at = name.lastIndexOf('__');
  const tool = name.slice(at + 2);
  const serverName = (server && server.name) || name.slice(5, at);
  const inp: Dict = input && typeof input === 'object' && !Array.isArray(input) ? input as Dict : {};
  const extra: Partial<ForgeResult> = { change: keyValue(inp, c.lex.changeKeys || []), ref: keyValue(inp, c.lex.refKeys || []), head: keyValue(inp, c.lex.headKeys || []) };
  const toolWords = tokens(tool);
  // `run` beside `code` runs code (`browser_run_code_unsafe`, `code_run`), no pipeline (E-batch fn-1).
  const runsCode = toolWords.some((w, i) => w === 'run' && (toolWords[i + 1] === 'code' || toolWords[i - 1] === 'code'));
  const selectorWords: string[] = [];
  const flagWords: string[] = [];
  for (const k of Object.keys(inp)) {
    if (c.selectors.has(k) && typeof inp[k] === 'string') selectorWords.push(...tokens(inp[k]));
    else if (inp[k] === true) flagWords.push(...tokens(k), k.toLowerCase());
  }
  // Every result leaves through here: a ref or release act needs a forge-shaped server; a release is read by its tag, a
  // merge that lands later is armed.
  const done = (r: ForgeResult | null): ForgeResult | null => {
    if (!r) return null;
    if (runsCode && (r.concept === PIPELINE || r.concept === WATCH)) return null;
    if ((r.concept === BRANCH || r.concept === RELEASE) && !forgeShaped(c, serverName, inp, opts)) return null;
    const out = { ...r };
    if (r.concept === RELEASE) out.ref = keyValue(inp, c.lex.tagKeys || []) || r.ref;
    if (r.concept === MERGE && armedBy(c, [...toolWords, ...selectorWords, ...flagWords])) out.armed = true;
    return out;
  };
  // A passthrough to the forge's own API: read as that HTTP call.
  const urlKey = ['path', 'url', 'endpoint', 'uri'].find((k) => typeof inp[k] === 'string');
  if (urlKey && typeof inp.method === 'string' && METHODS.has(inp.method.toUpperCase())) {
    const r = classifyApi(c, { method: inp.method, url: inp[urlKey], body: JSON.stringify(inp.body || inp.data || ''), bodyHidden: false }, 'mcp');
    return done(r && { ...r, ...extra, why: `${tool}: ${r.why}` });
  }
  if (typeof inp.query === 'string' && /\b(?:query|mutation)\b|\{/.test(inp.query) && toolWords.includes('graphql')) {
    const r = classifyApi(c, { method: 'POST', url: '/graphql', body: inp.query }, 'mcp');
    return done(r && { ...r, ...extra, why: `${tool}: ${r.why}` });
  }
  const nouns = nounsIn(c, [...toolWords, ...selectorWords]);
  if (!(nouns.change || nouns.review || nouns.release || nouns.ref || nouns.file || nouns.pipeline) && !toolWords.includes('push')) return null;
  const toolVerb = bestVerb(c, toolWords);
  const label = `${tool}${selectorWords.length ? ` (${selectorWords.join('_')})` : ''}`;
  // A tool whose own name only reads (`list_pull_requests`, `get_job_logs`) reads, whatever filter values it carries -
  // `{state: 'completed'}` on a list is a filter, not a completion.
  if (toolVerb && (toolVerb.cls === 'read' || toolVerb.cls === 'watch') && !toolWords.some((w) => { const v = c.verbOf.get(w); return v && v !== 'read' && v !== 'watch'; })) {
    const concept = conceptOf(toolVerb.cls, nouns, true);
    return concept ? done(result(concept, 'known', 'mcp', label, extra)) : null;
  }
  const flagVerb = bestVerb(c, flagWords);
  const selVerb = bestVerb(c, selectorWords);
  const verb = flagVerb && flagVerb.cls === 'merge' ? flagVerb : selVerb || toolVerb;
  if (toolWords.includes('push') && (!verb || verb.cls !== 'merge')) {
    // `push` publishes by itself (`git_push`, `push_files`) - unless it pushes something no forge noun names (`push_notification`).
    const other = toolWords.filter((w) => w !== 'push' && w !== 'git' && w !== 'to');
    if (!other.length || other.some((w) => c.nounOf.get(w) === 'ref' || c.nounOf.get(w) === 'file' || c.nounOf.get(w) === 'change')) return result(BRANCH, 'known', 'mcp', label, extra);
    return null;
  }
  if (!verb) return done(unknownOf(nouns, 'mcp', `${label}: names a forge object but no known verb`, extra));
  const concept = conceptOf(verb.cls, nouns, true);
  return concept ? done(result(concept, 'known', 'mcp', label, extra)) : null;
}

// ---- the one entry -------------------------------------------------------------------------------------------------
// classify(payload, { lexicon?, forgeServers? }) - a PreToolUse payload (`tool_name`, `tool_input`, `mcp_server`, `cwd`) read as one
// result: { concept, strength: 'known'|'unknown', transport: 'shell'|'api'|'mcp', change, ref, head, why } plus, on the
// shell route, `at` / `end` - where the act sits in the (alias-expanded) command. Several acts in one command: the
// strongest. Not a forge call: null.
export function classify(payload: ClassifyPayload | null | undefined, opts: ClassifyOptions = {}): ForgeResult | null {
  if (!payload || typeof payload !== 'object') return null;
  const toolName = String(payload.tool_name || '');
  const input = payload.tool_input || {};
  const lex = opts.lexicon || loadLexicon(payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const c = compile(lex);
  if (/^mcp__/.test(toolName)) return localTool(toolName) ? null : classifyMcp(c, toolName, input, payload.mcp_server, { forgeServers: opts.forgeServers, cwd: payload.cwd });
  if (/^(?:Bash|PowerShell|Monitor)$/.test(toolName)) {
    const all = classifyShell(c, input.command, payload.cwd);
    return all.reduce<ForgeResult | null>((best, r) => (rankOf(r) > rankOf(best) ? r : best), null);
  }
  return null;
}
// Every act a shell command carries, in order - for a gate that judges each one (the commit guard). `parsed` reuses a
// shell-writes parse of the alias-expanded `command`, so the spans index the text that gate already holds.
export function classifyCommand(command: string, cwd?: string, opts: ClassifyOptions = {}): ShellResults {
  const c = compile(opts.lexicon || loadLexicon(cwd || process.cwd()));
  return classifyShell(c, command, cwd, opts.parsed ? { command, parsed: opts.parsed } : null);
}

// ---- the forge MCP servers the configs launch -----------------------------------------------------------------------
// Every MCP server outside the stack whose launch command, arguments or URL carries a forge server's mark (the lexicon's
// hints.mcpLaunch), never its name: the project's .mcp.json, the account's user-scope servers and its entry for this
// project (keyed by the path as the CLI spelled it). Read once per process: a Stop classifies every MCP call of its turn,
// and ~/.claude.json runs to megabytes.
const serversRead = new Map<string, string[]>();
const readJsonObject = (file: string): Dict | null => { try { const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v as Dict : null; } catch { return null; } };
export function forgeServersOf(root: string, env: NodeJS.ProcessEnv = process.env, marks: string[] | null = null): string[] {
  const home = env.HOME || env.USERPROFILE || (() => { try { return os.homedir(); } catch { return ''; } })();
  const accountFile = path.join(env.CLAUDE_CONFIG_DIR || home, '.claude.json');
  const memo = `${root}\0${accountFile}\0${(marks || []).join('\0')}`;
  const memoized = serversRead.get(memo);
  if (memoized) return memoized;
  const account = readJsonObject(accountFile) || {};
  const projects = (account.projects && typeof account.projects === 'object' ? account.projects : {}) as Dict;
  const own = (projects[root] || projects[String(root).split(path.sep).join('/')] || {}) as Dict;
  const sources = [(readJsonObject(path.join(root, '.mcp.json')) || {}).mcpServers, account.mcpServers, own.mcpServers];
  const wanted = (marks || (baseLexicon().hints || {}).mcpLaunch || []).map((m) => String(m).toLowerCase());
  const found = new Set<string>();
  for (const servers of sources) {
    if (!servers || typeof servers !== 'object') continue;
    for (const [name, entry] of Object.entries(servers as Dict)) {
      if (!entry || typeof entry !== 'object') continue;
      const spec = entry as Dict;
      const args = Array.isArray(spec.args) ? spec.args : [];
      const launch = [spec.command, ...args, spec.url].filter((v) => typeof v === 'string').join(' ').toLowerCase();
      if (wanted.some((m) => launch.includes(m))) found.add(name);
    }
  }
  serversRead.set(memo, [...found]);
  return [...found];
}

// ---- the remote, read with plain git -------------------------------------------------------------------------------
// Every forge speaks git, so the remote's refs are the one transport-neutral fact: `git ls-remote`, bounded so a dead
// network or a credential prompt never hangs a hook (a timed-out PreToolUse hook fails OPEN). No prompt of any kind: no
// terminal, no askpass program (git runs GIT_ASKPASS / core.askPass / SSH_ASKPASS with terminal prompts off - an editor's
// askpass pops a dialog; measured 2026-10-23, a 401 remote asked it for a username and a password), no interactive
// credential helper (`credential.interactive=false`, git 2.46+; GCM_INTERACTIVE for Git Credential Manager); a stored
// credential still answers. ssh in batch mode with a connect timeout - appended to the user's own GIT_SSH_COMMAND, and
// left alone when core.sshCommand carries their key setup (the spawn cap still bounds it).
export const LS_REMOTE_MS = 6000;
export const gitOut = (cwd: string, args: string[], ms = 5000): string | null => {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, timeout: ms, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
  return r.status === 0 ? String(r.stdout || '').trim() : null;
};
function networkEnv(cwd: string): NodeJS.ProcessEnv {
  // An empty GIT_ASKPASS ends git's whole askpass chain: core.askPass and SSH_ASKPASS are read only when it is unset.
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' };
  const batch = '-o BatchMode=yes -o ConnectTimeout=5';
  if (env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = `${env.GIT_SSH_COMMAND} ${batch}`;
  else if (!gitOut(cwd, ['config', 'core.sshCommand'])) env.GIT_SSH_COMMAND = `ssh ${batch}`;
  return env;
}
// The remote the current branch pushes to: its configured remote, else `origin`, else the only one; null when none.
export function remoteOf(cwd: string): string | null {
  const branch = gitOut(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const own = branch && gitOut(cwd, ['config', `branch.${branch}.remote`]);
  if (own && own !== '.') return own;
  const all = (gitOut(cwd, ['remote']) || '').split('\n').filter(Boolean);
  return all.includes('origin') ? 'origin' : all.length === 1 ? all[0] as string : null;
}
// A git line over 160 characters keeps its END, where git says what went wrong (E-batch fn-2: a long path cut the
// reason before 'does not appear to be a git repository'): the text after its last ': ', else its last 160 characters.
const tailOf = (line: string): string => {
  if (line.length <= 160) return line;
  const after = line.slice(line.lastIndexOf(': ') + 2);
  return line.includes(': ') && after.length <= 160 ? after : `...${line.slice(-157)}`;
};
// { ok, refs: Map<ref, sha>, reason } - `patterns` narrows the listing (`--heads --tags` by default; a symref answer for HEAD
// when `symref` is set).
export function lsRemote(cwd: string, remote: string | null | undefined, patterns: string[] | null = null, opts: LsRemoteOptions = {}): LsRemote {
  if (!remote) return { ok: false, refs: new Map(), reason: 'no remote' };
  // A remote from config that reads as an option (`--upload-pack=...`) is never handed to git.
  if (String(remote || '').startsWith('-')) return { ok: false, refs: new Map(), head: null, reason: 'a remote that reads as an option' };
  const args = ['-c', 'credential.interactive=false', 'ls-remote', ...(opts.symref ? ['--symref'] : []), ...(patterns ? [] : ['--heads', '--tags']), remote, ...(patterns || [])];
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, timeout: opts.timeout || LS_REMOTE_MS, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: networkEnv(cwd), windowsHide: true });
  if (r.error || r.status !== 0) {
    // git's first `fatal:` / `ssh:` line names the cause; the lines after it are advice ('and the repository exists').
    const lines = String(r.stderr || (r.error && r.error.message) || `git exited ${r.status}`).split('\n').map((l) => l.trim()).filter(Boolean);
    const cause = lines.find((l) => /^(?:fatal|error|ssh):/i.test(l)) || lines[0] || `git exited ${r.status}`;
    const why = r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `no answer within ${(opts.timeout || LS_REMOTE_MS) / 1000}s`
      : tailOf(cause.replace(/^fatal:\s*/i, ''));
    return { ok: false, refs: new Map(), reason: why };
  }
  const refs = new Map<string, string>();
  let head: string | null = null;
  for (const line of String(r.stdout || '').split('\n')) {
    const sym = /^ref: (\S+)\s+HEAD$/.exec(line);
    if (sym) { head = sym[1] as string; continue; }
    const m = /^([0-9a-f]{40,64})\s+(\S+)$/.exec(line);
    if (m && !(m[2] as string).endsWith('^{}')) refs.set(m[2] as string, m[1] as string);
  }
  return { ok: true, refs, head, reason: null };
}
// The head of change request `change` on the remote, by the ref each forge publishes it under - GitHub and Gitea
// refs/pull/<n>/head, GitLab refs/merge-requests/<n>/head. Azure publishes only refs/pull/<n>/merge, a merge commit and
// not the head, so it is not read. Null when no such ref (or no answer).
export function changeHead(cwd: string, remote: string | null | undefined, change: unknown): string | null {
  if (!/^\d+$/.test(String(change || ''))) return null;
  const want = [`refs/pull/${change}/head`, `refs/merge-requests/${change}/head`];
  const r = lsRemote(cwd, remote, want);
  if (!r.ok) return null;
  for (const ref of want) if (r.refs.has(ref)) return r.refs.get(ref) as string;
  return null;
}
// R015: the head of the change a numberless merge lands, read from its branch. '@' is the current branch: its own remote
// (`branch.<b>.remote`, else the checkout's), and by `branch.<b>.merge` - a `gh pr checkout` / `glab mr checkout` branch
// (refs/pull/<n>/head, refs/merge-requests/<n>/head) is change <n>; one tracking its own name, or nothing, is that name's
// tip; one tracking another branch (`origin/main`), or anything else, has no change head to read - null, today's rule. A
// named branch reads its own config the same way, else the checkout's remote. R015's review: a push remote
// (`branch.<b>.pushRemote`, else `remote.pushDefault`) is read before `branch.<b>.remote` for the tip - gh finds the
// change through it, so a stale same-named branch on origin is no false block. A detached HEAD, a name git would not take
// or no answer: null.
const branchNameOk = (n: string): boolean => /^[A-Za-z0-9._/-]{1,200}$/.test(n) && !n.includes('..') && !n.startsWith('-') && !n.startsWith('/');
function tipOf(cwd: string, remote: string | null | undefined, name: string): string | null {
  if (!remote || !branchNameOk(name)) return null;
  const ref = `refs/heads/${name}`;
  const r = lsRemote(cwd, remote, [ref]);
  return r.ok && r.refs.has(ref) ? r.refs.get(ref) as string : null;
}
export function branchHead(cwd: string, branch: unknown): string | null {
  const b = branch === '@' ? gitOut(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']) : String(branch || '');
  if (!b || !branchNameOk(b)) return null;
  const own = gitOut(cwd, ['config', `branch.${b}.remote`]);
  const merge = gitOut(cwd, ['config', `branch.${b}.merge`]);
  const pr = /^refs\/(?:pull|merge-requests)\/(\d+)\/head$/.exec(merge || '');
  if (pr) return own === '.' ? null : changeHead(cwd, own || remoteOf(cwd), pr[1]);
  const push = gitOut(cwd, ['config', `branch.${b}.pushRemote`]) || gitOut(cwd, ['config', 'remote.pushDefault']);
  if (push) return push === '.' ? null : tipOf(cwd, push, b);
  if (own === '.') return null;
  if (merge && merge !== `refs/heads/${b}`) return null;
  return tipOf(cwd, own || remoteOf(cwd), b);
}
// How git reads a push's words (after `push`). `certain` when every option word is one git push knows by its full name
// (`git push -h`, its `--no-` forms too; a value-taking one skips its value), no word is one the shell rewrites first
// (SHELL_EXPANDS) and none names a program to run (`--exec`, `--receive-pack` - git runs it even on a dry run or with
// nothing ahead); an unknown option or an abbreviation is uncertain. `dry` when, so read, the last of `-n` / `--dry-run` /
// `--no-dry-run` makes it a dry run. The push gate lets out ungated only a CERTAIN dry run, and a push with nothing ahead
// only when its words are certain (the fourth review, 2026-11-05: `-on` is the push option 'n', `-n --no-dry-run` pushes,
// an abbreviated `--rep` / `--pu` eats the next word, `--end-of-options -nx` names a remote; the fifth: `-n $X` with
// X=--no-dry-run pushes; the sixth: `-n --exec=<program>` runs the program).
const SHELL_EXPANDS = /[$`{}*?[\]]/;
const PUSH_FLAGS = new Set(['--verbose', '--quiet', '--all', '--branches', '--mirror', '--delete', '--tags', '--porcelain', '--force',
  '--force-with-lease', '--force-if-includes', '--thin', '--set-upstream', '--progress', '--prune', '--verify', '--follow-tags',
  '--signed', '--atomic', '--ipv4', '--ipv6']);
const PUSH_VALUED = new Set(['--repo', '--push-option', '--recurse-submodules']);
function pushRead(argv: unknown[] | null | undefined): { certain: boolean; dry: boolean } {
  const words = (argv || []).map(String);
  const unsure = { certain: false, dry: false };
  if (words.some((w) => SHELL_EXPANDS.test(w))) return unsure;
  let dry = false;
  for (let k = 0; k < words.length; k++) {
    const w = words[k] as string;
    if (w === '--' || w === '--end-of-options') break;
    if (w.startsWith('--')) {
      const name = w.split('=')[0] as string;
      if (name === '--dry-run') { dry = true; continue; }
      if (name === '--no-dry-run') { dry = false; continue; }
      if (PUSH_VALUED.has(name)) { if (!w.includes('=')) k++; continue; }
      if (PUSH_FLAGS.has(name) || (name.startsWith('--no-') && PUSH_FLAGS.has(`--${name.slice(5)}`))) continue;
      return unsure;
    }
    if (!w.startsWith('-') || w.length < 2) continue;
    for (let c = 1; c < w.length; c++) {
      if (w[c] === 'n') { dry = true; continue; }
      if (w[c] === 'o') { if (c === w.length - 1) k++; break; }
      if (!'vqdfu46'.includes(w[c] as string)) return unsure;
    }
  }
  return { certain: true, dry };
}
export const pushDryRun = (argv: unknown[] | null | undefined): boolean => { const r = pushRead(argv); return r.certain && r.dry; };
export const pushPlain = (argv: unknown[] | null | undefined): boolean => pushRead(argv).certain;
// What git itself says a push would move - its own words run as `git push --dry-run --porcelain --no-verify` (no hook, no
// prompt, the network capped as lsRemote's): true when a ref would be created, updated, forced or deleted, false when every
// line is up to date or rejected, null when git gave no answer it can read (an error, a timeout) or the words could undo
// the dry run or run something (`--no-dry-run`, `--verify`, `--recurse-submodules`, `--signed`, an uncertain word).
export function pushWouldMove(argv: unknown[] | null | undefined, cwd: string): boolean | null {
  const words = (argv || []).map(String);
  if (!pushPlain(words) || words.some((w) => /^--(no-dry-run|verify|no-no-verify|recurse-submodules|signed)(=|$)/.test(w))) return null;
  // a push option moves no ref, and a remote that takes none fails the whole dry run on it (`-o ci.skip` to a local bare
  // repository): left out of the question
  const asked: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (w === '--' || w === '--end-of-options') { asked.push(...words.slice(i)); break; }
    if (w === '--push-option') { i++; continue; }
    if (w.startsWith('--push-option=')) continue;
    if (/^-[^-]/.test(w) && w.includes('o')) {
      const o = w.indexOf('o');
      if (o === w.length - 1) i++;
      if (o > 1) asked.push(w.slice(0, o));
      continue;
    }
    asked.push(w);
  }
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', 'push', '--dry-run', '--porcelain', '--no-verify', ...asked],
    { cwd, timeout: LS_REMOTE_MS, encoding: 'utf8', env: networkEnv(cwd), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  if (r.error) return null;
  const lines = String(r.stdout || '').split('\n').filter((l) => /^[ +\-*!=]\t/.test(l));
  if (!lines.length) return r.status === 0 ? false : null;
  return lines.some((l) => /^[ +\-*]\t/.test(l));
}
// Why a merge's head is NOT covered by the review a receipt names, or null when it is (or cannot be judged - no head:
// line in a waiver, no change ref, no network: the local-HEAD rule the receipt already passed stands). Covered: the head
// is the reviewed sha or an ancestor of it.
export function unseenHead({ cwd, change, sha, branch, receiptHead }: UnseenHeadInput): string | null {
  const h = String(receiptHead || '').toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(h)) return null;
  const target = sha && /^[0-9a-f]{7,64}$/i.test(sha) ? String(sha).toLowerCase()
    : change ? changeHead(cwd, remoteOf(cwd), change) : branch ? branchHead(cwd, branch) : null;
  if (!target) return null;
  if (target.startsWith(h) || h.startsWith(target)) return null;
  const t7 = target.slice(0, 12), h7 = h.slice(0, 12);
  if (gitOut(cwd, ['cat-file', '-e', `${target}^{commit}`]) === null)
    return `the change's head ${t7} is not in this checkout, so the review at ${h7} never saw it - fetch the change, review its head and write head: again`;
  if (spawnSync('git', ['-c', 'core.fsmonitor=false', 'merge-base', '--is-ancestor', target, h], { cwd, timeout: 5000, stdio: 'ignore', windowsHide: true }).status === 0) return null;
  return `the change's head ${t7} carries commits the review at ${h7} never saw - review the change's head and write head: again`;
}
