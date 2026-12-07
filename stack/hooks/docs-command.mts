// docs-command.mts - the docs engine the docs.js entry loads, over every DOMAIN under the docs root (a top-level
// folder holding a watch.json, plus the grandfathered architecture/). Sections are addressed by id, found from code
// paths, versioned per branch, merged back when a branch lands, flagged when their code moved, and linted. Every
// command is deterministic: the model pays only for the text a command prints.
//   where <path...>                 sections covering these paths, the narrowest declared covers first, the last
//                                   slot kept for the section written about the whole area
//   toc <file>                      a doc file's sections (id, heading, size)
//   show <file>#<id>... [--conflict [branch]]
//   files                           the doc files
//   set <file>#<id> [textfile] [--expect <hash>]
//                                   write one section (stdin without a file): in place on mainline, under git
//                                   versioning or without git; into this branch's overlay otherwise. --expect is
//                                   the hash of the text the writer was shown - a mismatch refuses the write and
//                                   hands the current text over, so two agents cannot drop each other's rewrite
//   hash <file>#<id>                that section's current hash, for the --expect above
//   status                          mode, branch, overrides, conflicts, orphans, outgrown count, deleted unmerged branches,
//                                   and any disagreement between the declared mode and the repo
//   stale                           sections whose covered code changed since they were written, and a provisional
//                                   orientation block (the first-look scan's), which is stale by definition
//   promote <branch> | --merged     fold a branch's overrides into mainline, section by section, three ways
//   prune [branch]                  drop one branch's overlay, or overlays of branches gone for 30 days
//   lint [domain]                   metadata and budget problems (exit 1 when any); a domain limits the rows to it
//   lint <domain> --map | --no-map  awareness/ split by part: the map's files, ORIENTATION and 'architecture: ' entries, or the rest
//   seed-ids                        give every section a stable id (idempotent); one `ids added: <file> (+n)` line
//                                   per file rewritten, then the total
//   watch <path...> [--dir <dir...>]  which watch.json entries these changed paths (and new folders) hit
//   watch-merge <domain> [--seed '<JSON object>'] [--own <key>...] [--kinds <prefix>...] [--kind <exact>...] [--doc <DOC>] < entries.json
//                                   replace only the scoped entries of <domain>/watch.json with stdin's array, atomically;
//                                   one `watch-merge <domain>: kept <k>, replaced <r> with <n>` line
//   adr new '<title>' | adr index   allocate the next decision record under decisions/ and rewrite the DECISIONS.md
//                                   index table from the records (index alone: the table only)
// Two modes, DECLARED at install time by the docs-versioning env key (VERSIONING_KEYS below): 'git' means the docs
// are committed and git versions them per branch, so writes land in place, nothing is ever written under .branches/
// and the promote / prune machinery stands down; 'local' means each feature branch's sections live under
// <docs root>/.branches/<branch>/ until it merges. Absent, the mode is 'local' only when the docs are kept OUT of
// git - no domain is tracked and either a domain exists or git ignores the docs root - and 'git' otherwise, a fresh
// project included (keptOutOfGit below; the installers and stamp-docs-root.js seed by the same rule).
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./docs.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Section = {
  id: string;
  file: string;
  from: string;
  heading: string;
  level: number;
  start: number;
  end: number;
  ownEnd: number;
  text: string;
  chars: number;
  ownChars: number;
  covers: string[];
  declared: boolean;
  declaredId: string;
  history: boolean;
  stamp: string;
  stampWith: Record<string, string>;
  overlaid: boolean;
  overrideOf?: string;
  conflict?: boolean;
  orphan?: boolean;
  added?: boolean;
};
type WatchEntry = { kind: string, globs: string[], sections: string[], domain: string };
type NewModuleEntry = { globs: string[], sections: string[], domain: string };
type DomainWatch = { sourceRoots: string[], watch: WatchEntry[], newModule: NewModuleEntry | null, notOwned: string[], recomputed: boolean, problems: string[], missing?: boolean };
type Meta = { branch: string | null, base: string | null, head: string | null, files: Record<string, string>, updated: string };
type StaleRow = { s: Section, files: string[], reason: string };
type SetResult = { error?: string, wrote?: string, inPlace?: boolean, added?: boolean, resolved?: string[], base?: string, into?: string };
type PromoteRow = { id: string, result: string, why?: string | undefined };
type PromoteResult = PromoteOk | { error: string, results?: undefined, removed?: undefined, changed?: undefined, locked?: undefined };
type CeilingRow = { i: number, line: string, why: string, stale: string };
type CeilingsResult = { error: string, closed?: undefined } | CeilingsOk;
type Snapshot = { head: string | null, at: number, dirty: Record<string, string>, dirs: string[] };
type AdrRecord = { n: number, num: string, file: string, title: string, status: string };
type AdrIndexResult = { file: string, error: string, rows?: undefined } | { file: string, rows: number, error?: undefined };
type AdrNewResult = { error: string, file?: undefined } | AdrNewOk;
type MergeResult = { error: string, text?: undefined, conflicts?: undefined } | { error?: undefined, text: string, conflicts: number };
type OverrideRange = { start: number, end: number, id: string, path?: string | undefined, conflict?: boolean, orphan?: boolean, added?: boolean };
type NamingHit = { id: string, domain: string, files: string[], chars: number };
type Heading = { level: number, heading: string, line: number };
type PromoteOk = { error?: undefined, results: PromoteRow[], removed: boolean, changed: boolean, locked?: boolean };
type AdrNewOk = { error?: undefined, file: string, num: string, seeded: string | null, index: AdrIndexResult };
type CeilingsOk = { error?: undefined, closed: CeilingRow[], stale: CeilingRow[], total: number, chars?: number, moved?: number, wrote?: string | undefined, history?: string | undefined };

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset. This engine ships alone (copied beside
// docs-session.js, without hook-prelude.mts), so its own copy of envOf is inline rather than required -
// pinned with the hooks' copy as env-reader (meta/shared-rules.json).
function envOf(env: Record<string, string | undefined>, suffix: string): string | undefined
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
}

// The stack's variables (D4) set on the process env before the first read (layout.mts, copied beside this engine); an
// older copy route has no loader.
try { const loader = require('./layout.mts') as typeof import('./layout.mts'); loader.applyVariables(process.env.CLAUDE_PROJECT_DIR || loader.projectRootOf(process.cwd()).checkout); }
catch { /* the process env as it stands */ }
const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env: Record<string, string | undefined> = process.env): string => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
export const DOCS_ROOT = path.resolve(ROOT, docsRootEnv());
// The architecture map's home (the capture-awareness merge, 2026-10-29): awareness/ARCHITECTURE-AWARENESS.md and its
// ARCHITECTURE-ORIENTATION-AWARENESS.md, or - in an install /alfred-code:update has not moved yet, a first-look one
// included - architecture/ARCHITECTURE.md and ORIENTATION.md, the legacy home. Both spellings stay readable for the skew window: the core
// updates itself before the update moves a project's docs.
const MAP_DOMAINS = ['awareness', 'architecture'];
const MAP_KEYS = ['ARCHITECTURE', 'ARCHITECTURE-AWARENESS'];
const BLOCK_KEYS = ['ORIENTATION', 'ARCHITECTURE-ORIENTATION-AWARENESS'];
export const mapNames = (domain: string): { map: string, block: string } => (domain === 'architecture'
  ? { map: 'ARCHITECTURE.md', block: 'ORIENTATION.md' } // the legacy home
  : { map: 'ARCHITECTURE-AWARENESS.md', block: 'ARCHITECTURE-ORIENTATION-AWARENESS.md' });
export function mapDomain(docsRoot: string = DOCS_ROOT) {
  const holds = (d: string) => { const n = mapNames(d); return fs.existsSync(path.join(docsRoot, d, n.map)) || fs.existsSync(path.join(docsRoot, d, n.block)); };
  return holds('architecture') && !holds('awareness') ? 'architecture' : 'awareness';
}
const DOCS = path.join(DOCS_ROOT, mapDomain());
export const BLOCK_FILE = path.join(DOCS, mapNames(mapDomain()).block);
const BRANCHES = path.join(DOCS_ROOT, '.branches');
// A domain is a top-level folder under the docs root holding a watch.json. Convention, not a registry:
// adding one needs no engine change. A dotted folder is never a domain - .branches is state, not docs.
// 'references' and 'history' are reserved and never a domain either: every domain owns a subfolder by
// each name, so a domain sharing that name would make a bare ref's leading segment ambiguous between
// the two.
// Cached like the git-state probes below: parseRef calls this on every bare reference, and the docs root
// does not gain a domain mid-process. resetDomains() below is the escape hatch a fixture needs when it
// adds a domain after the module was already required.
// 'memory' is Claude Code's own memory under docs mode (memory P3).
export const RESERVED_DOMAIN_NAMES = new Set(['references', 'history', 'memory']);
let DOMAINS_CACHE: string[] | undefined;
export const domains = (): string[] => {
  if (DOMAINS_CACHE) return DOMAINS_CACHE;
  try {
    const found = fs.readdirSync(DOCS_ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !RESERVED_DOMAIN_NAMES.has(e.name))
      .map((e) => e.name)
      .filter((n) => fs.existsSync(path.join(DOCS_ROOT, n, 'watch.json')));
    // 'architecture' counts even without a watch.json of its own: it was the one docs folder before domains existed,
    // so every doc written before them lives there, and docFiles, findFile and parseRef all read it from this ONE
    // place. It stays: the installer's migration writes an empty watch.json into preferences/ only (and the awareness
    // move writes awareness/'s with its notOwned entry), never into architecture/, so a pre-domains install still has
    // an architecture/ with none, and its docs are reachable only through this line.
    if (!found.includes('architecture') && fs.existsSync(path.join(DOCS_ROOT, 'architecture'))) found.push('architecture');
    return (DOMAINS_CACHE = found.sort());
  } catch { return []; }
};
export const domainDir = (name: string) => path.join(DOCS_ROOT, name);
// watchOf below reads and parses one domain's watch.json; domainFiles calls it (through notOwnedOf) on
// every file it lists, so an uncached watchOf is one read per domain per domainFiles call - 5 domains
// measured at 5 reads per parseRef call, 65 for one lint run. Cached the same way as DOMAINS_CACHE, for
// the same reason (a process runs one CLI command or one hook event; the docs root does not change
// underfoot) and cleared by the same resetDomains(), which a fixture that rewrites watch.json after
// require() must call again to see the new content.
let WATCH_CACHE: Map<string, DomainWatch> | undefined;
export const resetDomains = () => { DOMAINS_CACHE = undefined; WATCH_CACHE = undefined; };
const MAINLINE = ['develop', 'main', 'master', 'trunk'];
const MAX_SECTION_CHARS = 6000;
// The architecture map's register of deliberate shortcuts, and the stamp line every doc the architecture capture writes
// opens with (capture-awareness references/architecture-doc-shapes.md) - both read by lint below.
const KNOWN_CEILINGS = 'known-ceilings';
const CAPTURE_STAMP = /^[\s>*_`]*Captured:\s*\S+@[0-9a-f]{4,}/m;
// A domain whose sections cover no files by design: the user's preferences (/capture-preferences) do not drift with
// the code, so no section owes a `covers` line and none is ever outgrown.
const COVERLESS_DOMAINS = new Set(['preferences']);
// One capture's write pass: a file written within this span of the map itself (its map file, which every capture
// rewrites) was written by the same run.
const WRITE_PASS_MS = 2 * 3600 * 1000;
const SHOW_CHARS = 14000;
const BLOCK_BYTES = 4096;
const ID = /<!--\s*id:\s*([\w.-]+)\s*-->/i;
const STAMP = /<!--\s*captured:\s*([0-9a-f]{7,40})(?:\s+with:\s*([^>]*?))?\s*-->/i;
const COVERS = /<!--\s*covers:\s*([^>]*?)\s*-->/i;
const HISTORY = /<!--\s*orient:\s*history\s*-->/i;
// The first-look scan (scan-evidence.js --orientation) writes the orientation block with this marker before any capture
// exists. It describes the tree from manifests only, so every reader treats it as stale by definition: status and
// stale say so, and the session hook pushes it with that warning, until the architecture capture replaces the file.
const PROVISIONAL = /provisional - replaced by the architecture capture/i;
// The lines docs-session.js wraps around the block on every push. A copy pasted INTO the block file reached every
// session twice (deep hooks review 2026-10-16), so the hook drops such a line and lint names it.
export const HOOK_FOOTER = /^\s*(?:How this project is documented - read this before|The docs live under `|`[^`]*\bwhere <path>` names the sections covering a file|For a specific symbol the CODE wins)/;
const COMMENT = /^\s*<!--.*-->\s*$/;
const STOP = new Set(['test', 'tests', 'common', 'features', 'endpoints', 'endpoint', 'src', 'file', 'class', 'async', 'http', 'json', 'with', 'from', 'this', 'that', 'into', 'over', 'core', 'main', 'code']);
const norm = (t: unknown) => String(t).replace(/\r\n/g, '\n').replace(/\n+$/, '');
// The message of a caught value: every caller here catches an Error, but `catch` binds unknown.
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// The bounds the readers below keep. Each value is the one the code used inline before it was named.
const META_LINES_MAX = 8; // comment lines read as a section's meta under its heading
const NARROW_CAP_MIN_FILES = 40; // a glob spanning more files than this, or than the share below, is about an area
const NARROW_CAP_SHARE = 0.03;
const PROMOTED_TAIL = 100; // rows of promoted.jsonl read: nobody prunes that ledger, so only its tail can be recent
const CAPTURE_FILES_MAX = 40; // changed files a capture stamp hashes
const HEAD_SNIFF_CHARS = 600; // the head of a doc read for the history and capture-stamp markers
const BRANCH_FILES_MAX = 200; // committed files a branch's landing evidence records
const DAY_MS = 86400000;
const ORPHAN_OVERLAY_DAYS = 30; // an overlay no live or merged branch names is swept once it is this old
const SNAPSHOT_DIRS_MAX = 20000; // folders a session snapshot records
const SHOWN_COMMITS_MAX = 500; // commits one `git show --name-only` reads
const CEILING_ROW_CHARS = 160; // characters of a ceilings row the CLI prints

// THE TIME BUDGET (card items 1, 2 and 9, the 2026-11-22/23 sessions): a hook caller sets an absolute deadline, and every
// git call after it is skipped while each one before it is cut to the time left - a cold, large checkout cancelled the
// session hook at Claude Code's 10s timeout on every start, compaction and Stop, and a cancelled hook sends nothing.
// OUT_OF_TIME says a call was skipped or cut, so the caller drops what git would have decided. No deadline (the CLI, a
// skill's call) changes nothing.
const GIT_TIMEOUT_MS = 5000;
const MIN_GIT_MS = 100;
let DEADLINE: number | null = null;
let OUT_OF_TIME = false;
export const setDeadline = (at: number | null) => { DEADLINE = Number.isFinite(at) ? at : null; OUT_OF_TIME = false; };
export const outOfTime = () => OUT_OF_TIME;
// The timeout a git call gets: its own, cut to the time left; 0 when the budget is spent and the call must not run.
const budgetMs = (own: number = GIT_TIMEOUT_MS): number => {
  if (DEADLINE === null) return own;
  const left = DEADLINE - Date.now();
  if (left < MIN_GIT_MS) { OUT_OF_TIME = true; return 0; }
  return Math.min(own, left);
};
const timedOut = (e: unknown): boolean => e instanceof Error && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));

export const git = (args: string[], { raw = false, ...opts }: { raw?: boolean, timeout?: number, env?: NodeJS.ProcessEnv, input?: string, stdio?: import('child_process').StdioOptions } = {}): string | null => {
  const timeoutMs = budgetMs(opts.timeout || GIT_TIMEOUT_MS);
  if (!timeoutMs) return null;
  try {
    // quotePath off: a non-ASCII path arrives as written, not octal-escaped; maxBuffer: ls-files on a big tree passes the 1MB default
    const out = execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, ...opts, timeout: timeoutMs, env: { ...((opts && opts.env) || process.env), GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    return raw ? out : out.trim(); // porcelain rows start with a status column that may be a space
  } catch (e) { if (timedOut(e) && DEADLINE !== null) OUT_OF_TIME = true; return null; }
};

const safe = (b: unknown) => String(b).replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '') || 'detached';
// Six git-state probes - branch, hasGit, tracked, isShallow, mainlineRefs, isMainline - are re-derived by every
// caller (autoPromote, refreshBaseMeta, status, lint and loadWatch each ask again). A process runs one CLI command
// or one hook event and nothing here changes underfoot, so the first answer is cached for the rest of the process.
let BRANCH_CACHE: string | null | undefined;
// A repo with no commit yet has no HEAD to resolve, but HEAD still names its branch: without the symbolic-ref read a
// first `set` there went to `.branches/null`, an overlay no reader serves (found by the C27 temp-project matrix, 2026-10-20).
export function branch(): string | null {
  if (BRANCH_CACHE === undefined) {
    const b = git(['rev-parse', '--abbrev-ref', 'HEAD']) || git(['symbolic-ref', '--short', '-q', 'HEAD']);
    BRANCH_CACHE = !b || b === 'HEAD' ? null : b;
  }
  return BRANCH_CACHE;
}

const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

const globList = (s: unknown) => String(s).split(/[,\s]+/).map((g) => g.trim()).filter(Boolean);
// glob -> regex: '**' spans directories, '*' stops at one.
const globRe = (g: string) => new RegExp(`^${g.split('**').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('.*')}$`);
export const matches = (globs: string[], p: string) => globs.some((g) => globRe(g).test(p));

// The comment lines directly under a heading carry its id, covers and stamp.
function metaUnder(lines: string[], at: number) {
  const out = [];
  for (let j = at + 1; j < lines.length && j <= at + META_LINES_MAX && COMMENT.test(lines[j] as string); j++) out.push(lines[j]);
  return out.join('\n');
}
const parseWith = (s: string | undefined) => Object.fromEntries(String(s || '').split(/,\s*/).filter((x) => x.includes('='))
  .map((x) => [x.slice(0, x.lastIndexOf('=')).trim(), x.slice(x.lastIndexOf('=') + 1).trim()]));

const sectionId = (s: { id: string }) => s.id.slice(s.id.indexOf('#') + 1);
const trailingBlanks = (lines: string[]) => { let k = 0; while (k < lines.length && lines[lines.length - 1 - k] === '') k++; return k; };

// A section text always starts with its heading and carries its id, so the override can be found again whatever the
// writer left out; the file name of the override is the authority on the id.
function ensureHeadingAndId(text: unknown, id: string, fallbackHeading: string): string[] {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  while (lines.length && !(lines[0] as string).trim()) lines.shift();
  if (!/^#{2,4}\s+\S/.test(lines[0] || '')) lines.unshift(fallbackHeading);
  let j = 1;
  const meta: string[] = [];
  while (j < lines.length && COMMENT.test(lines[j] as string)) meta.push(lines[j++] as string);
  return [(lines[0] as string), `<!-- id: ${id} -->`, ...meta.filter((m) => !ID.test(m)), ...lines.slice(j)];
}

function tokens(p: unknown) {
  return [...new Set(String(p).replace(/\.[A-Za-z]+$/, '').split(/[^A-Za-z0-9]+/)
    .flatMap((w) => w.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' '))
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 4 && !STOP.has(w))
    .map((w) => (w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)))];
}

// The project's files, for measuring how much a glob covers: git's view when there is a repo (tracked plus untracked,
// ignored excluded), a walk otherwise.
let FILES: string[] | null = null;
function repoFiles(): string[] {
  if (FILES) return FILES;
  const listed = git(['ls-files', '-co', '--exclude-standard']);
  FILES = listed !== null && listed !== '' ? listed.split('\n').filter(Boolean) : allFiles();
  return FILES;
}
const WIDTH: Map<string, number> = new Map();
const globWidth = (g: string) => {
  if (!WIDTH.has(g)) { const re = globRe(g); WIDTH.set(g, repoFiles().filter((f) => re.test(f)).length); }
  return (WIDTH.get(g) as number);
};
// How narrowly a section describes these paths: the file count of its narrowest glob that matches one of them.
const coverWidth = (covers: string[], paths: string[]) => Math.max(1, Math.min(...covers.filter((g) => paths.some((p) => matches([g], p))).map(globWidth)));
// A glob spanning more than this is about an area, not about the file in hand.
const narrowCap = () => Math.max(NARROW_CAP_MIN_FILES, Math.round(repoFiles().length * NARROW_CAP_SHARE));
// ONE order for every list where() builds: the narrowest declared cover, then the section that declares its own
// covers, then the shorter text. A second list ordered any other way (by the order the doc files happen to be
// scanned in, say) would decide the expensive inline slot by accident.
const narrowestFirst = (a: { width: number, declared: boolean, chars: number }, b: { width: number, declared: boolean, chars: number }) => a.width - b.width || Number(b.declared) - Number(a.declared) || a.chars - b.chars;

// What a merge folded into mainline and nobody has caught up with: the ids promoteLocked wrote into its own ledger
// (promoted.jsonl, beside the overlays) within the last FRESH_FOLD_MS. This is an ENGINE fact rather than a session
// one on purpose - the gate and the `where` command must give the same answer, or a model that checks the docs
// before it edits gets a worse answer than one that does not, which is exactly backwards. The window is this
// stack's own receipt window: a working day later the fold is simply what the docs say. A missing or unreadable
// ledger means nothing is fresh, which is the plain ranking.
const FRESH_FOLD_MS = 8 * 3600 * 1000;
function freshlyPromoted(now: number = Date.now()): string[] {
  let rows;
  try { rows = fs.readFileSync(path.join(BRANCHES, 'promoted.jsonl'), 'utf8').split('\n').filter(Boolean); } catch { return []; }
  const out = [];
  for (const line of rows.slice(-PROMOTED_TAIL)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const at = Date.parse(row && row.at);
    if (!Number.isFinite(at) || now - at > FRESH_FOLD_MS) continue;
    for (const x of Array.isArray(row.results) ? row.results : []) {
      if (x && typeof x.id === 'string' && x.result !== 'conflict') out.push(x.id);
    }
  }
  return [...new Set(out)];
}

// The narrowest declared cover answers first: a section written about src/Features/Notifications/** says more about a
// notifications handler than a smaller one written about src/Features/**. Word matches come next, weighted by how rare
// each word is across the docs, and the broad globs fill what is left. Review history is never offered.
// A section a merge just folded in is NEWS, and news outranks narrowness: the reader has not read it, and it changed
// what mainline says. It answers only where it covers the path, and never takes the last slot.
// A recomputed domain's sections (the architecture assessment) only fill the slots the durable ones leave: a narrow
// weakness note would otherwise outrank the decision written about its whole area.
export function where(paths: string[], limit: number = 3): Section[] {
  const news = freshlyPromoted();
  const current = allSections().filter((s) => !s.history);
  const isRecomputed = (s: Section) => recomputed(fileDomain(s.file));
  const durable = whereAmong(current.filter((s) => !isRecomputed(s)), paths, limit, news);
  const left = limit - durable.length;
  const rest = left > 0 ? current.filter(isRecomputed) : [];
  return rest.length ? [...durable, ...whereAmong(rest, paths, left, news)] : durable;
}
function whereAmong(current: Section[], paths: string[], limit: number, news: string[]): Section[] {
  const want = [...new Set(paths.flatMap(tokens))];
  const cap = narrowCap();
  const covering = (s: Section) => s.covers.length && paths.some((p) => matches(s.covers, p));
  const ranked = (list: Section[]) => list.map((s) => ({ ...s, width: coverWidth(s.covers, paths) })).sort(narrowestFirst);
  const fresh = ranked(news.length ? current.filter((s) => news.includes(s.id) && covering(s)) : []).slice(0, Math.max(limit - 1, 0));
  const declared = ranked(current.filter((s) => covering(s) && !fresh.some((f) => f.id === s.id)));
  const narrow = declared.filter((s) => s.width <= cap);
  const broad = declared.filter((s) => s.width > cap);
  const room = limit - fresh.length;
  // A narrow section says what this file IS; a broad one says what every change in its area must satisfy. Narrow
  // neighbours would otherwise fill the answer on their own and no area-wide section could ever be offered - which
  // is how a decision written about a whole feature area went unread. The narrowest still answers first, and the
  // gate still hands THAT one over inline; only the last slot is kept for the best broad section.
  if (narrow.length >= room) {
    const kept = narrow.slice(0, room - 1);
    const pick = room > 1 ? broad.find((b) => kept.filter((k) => k.file === b.file).length < 2) : null;
    return [...fresh, ...(pick ? [...kept, pick] : narrow.slice(0, room))];
  }
  const out: Section[] = [...fresh, ...narrow];
  const seenFile = new Map();
  for (const s of out) seenFile.set(s.file, (seenFile.get(s.file) || 0) + 1);
  const take = (s: Section) => {
    const n = seenFile.get(s.file) || 0;
    if (n >= 2 || out.some((x) => x.id === s.id)) return; // never send the reader three sections of one file
    seenFile.set(s.file, n + 1);
    out.push(s);
  };
  if (want.length) {
    // A section that declares its code has said what it is about: it may win on words only when that code shares a
    // path word with these paths. Otherwise a new file named after the task ('BulkRestore...') lands on any section
    // whose prose happens to use the word ('a subscription restore').
    const pathWords = new Set(want);
    const eligible = (s: Section) => !s.covers.length || s.covers.some((g) => tokens(g.replace(/\*+/g, '')).some((t) => pathWords.has(t)));
    const lower = current.map((s) => ({ head: ` ${s.heading.toLowerCase()} ${key(s.file)} `, body: s.text.toLowerCase() }));
    const weight: Record<string, number> = {};
    for (const t of want) {
      const df = lower.filter((s) => s.body.includes(t)).length;
      weight[t] = df ? Math.log(current.length / df) : 0;
    }
    const scored = current.map((s, i) => {
      let score = 0;
      let hits = 0;
      for (const t of want) {
        if (!weight[t]) continue;
        const n = (lower[i] as { head: string, body: string }).body.split(t).length - 1;
        hits += n;
        // Density, not count: a 60k-char review log mentioning a word twelve times is not about it.
        score += (weight[t] * n * 1000) / Math.max(s.chars, 600);
        if ((lower[i] as { head: string, body: string }).head.includes(t)) score += 5 * weight[t];
      }
      return { ...s, score, hits };
    }).filter((s) => s.hits >= 2 && eligible(s)).sort((a, b) => b.score - a.score || a.chars - b.chars);
    for (const s of scored) { if (out.length >= limit) break; take(s); }
  }
  for (const s of broad) { if (out.length >= limit) break; take(s); }
  return out;
}

// The sections whose OWN text (subsections aside) names one of these repo paths verbatim - the surest sign a section
// states a fact about that file, a count or a shape (audit 2026-10-10 C23, session f6c591fa: the watch entry's three
// sections stated no count for the changed contract, and the two naming it with a count were never offered). History
// is never offered; the most paths named first, then the shorter text. `keep({ id, domain })` drops a section before
// the cap, so a caller leaving a domain out still gets its full count of the rest.
export function namingSections(files: string[], limit: number = 3, keep: (hit: NamingHit) => boolean = () => true): NamingHit[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const want = [...new Set(files)].filter((f) => typeof f === 'string' && f.length > 3 && !f.endsWith('/'))
    .map((f) => ({ f, re: new RegExp(`(?<![\\w./-])${esc(f)}(?![\\w/-]|\\.\\w)`) }));
  if (!want.length) return [];
  const out = [];
  for (const s of allSections()) {
    if (s.history) continue;
    const own = s.text.slice(0, s.ownChars);
    const named = want.filter((w) => own.includes(w.f) && w.re.test(own)).map((w) => w.f);
    const hit = { id: s.id, domain: fileDomain(s.file), files: named, chars: s.chars };
    if (named.length && keep(hit)) out.push(hit);
  }
  return out.sort((a, b) => b.files.length - a.files.length || a.chars - b.chars).slice(0, limit);
}

// The block is paid for by every session, so every claim in it that CAN be checked against the repo is checked:
// the sections it points at, the paths it names, and any count it states about a file it names.
function verifyBlock(): string[] {
  const problems = [];
  if (!fs.existsSync(BLOCK_FILE)) return [`no ${path.basename(BLOCK_FILE)}: sessions start with no map`];
  const block = fs.readFileSync(BLOCK_FILE, 'utf8');
  const ids = new Set(allSections().map((s) => s.id));
  for (const ref of [...new Set(block.match(/[\w.-]+#[\w-]+/g) || [])]) {
    if (!ids.has(ref)) problems.push(`points at a section that does not exist: ${ref}`);
  }
  // A path the block names must exist. '<Area>' style placeholders and globs stand for any one segment. Matched from
  // a path's FIRST segment only: inside `web/src/main.ts` the tail `src/main.ts` is not a path the block names.
  for (const raw of [...new Set(block.match(/(?<![\w./-])(?:src|tests|contracts|docs|scripts)\/[\w./<>*-]*/g) || [])]) {
    const p = raw.replace(/[.,;:]$/, '');
    const hasHole = /[<*]/.test(p);
    if (!hasHole) {
      if (!fs.existsSync(path.join(ROOT, p))) problems.push(`names a path that does not exist: ${p}`);
      continue;
    }
    const re = globRe(p.replace(/<[^>]*>/g, '*').replace(/\/$/, '/**'));
    const found = allFiles().some((f) => re.test(f) || re.test(`${f.split('/').slice(0, -1).join('/')}/`));
    if (!found) problems.push(`names a path pattern nothing matches: ${p}`);
  }
  // 'N things in <file>' - count the entries of the largest array in that JSON and compare.
  for (const m of block.matchAll(/(\d+)\s+[\w-]+(?:\s+[\w-]+){0,3}\s+in\s+`?([\w./-]+\.json)`?/gi)) {
    const [, claimed = '', file = ''] = m;
    let json;
    try { json = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')); } catch { problems.push(`counts entries in a file that cannot be read: ${file}`); continue; }
    // Only the file's own top-level lists count: a doc counts codes, not the parameters inside each code.
    const lists = (Array.isArray(json) ? [json] : Object.values(json)).filter(Array.isArray);
    const arrays = lists.map((l) => l.length);
    const uniques = lists.flatMap((l) => {
    const byKey: Record<string, Set<string>> = {};
      for (const row of l.filter((x) => x && typeof x === 'object')) for (const [k, v] of Object.entries(row)) if (typeof v === 'string') (byKey[k] ||= new Set()).add(v);
      return Object.values(byKey).map((set) => set.size);
    });
    // A count is honest if it matches one list, the lists together, or the distinct values of one - the block does
    // not say which shape it counted, and a false alarm here would train the reader to ignore this check.
    const totals = [...new Set([...arrays, ...uniques, arrays.reduce((a, b) => a + b, 0)])];
    if (!totals.includes(Number(claimed))) problems.push(`claims ${claimed} entries in ${file}, which holds ${totals.sort((a, b) => b - a).join(' / ')}`);
  }
  return problems;
}

function allFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string = '') => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (/^(node_modules|bin|obj|\.git|dist|\.claude)$/.test(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else out.push(r);
    }
  };
  walk(ROOT);
  return out;
}

// Which covered files moved since the section was captured. Works in both modes: a feature branch outruns its docs
// whether they are committed or not. A file the section was written together with is excused while its content is
// still what the section saw.
const DIFFS: Map<string, string | null> = new Map(); // one diff per stamp: most sections of a file share it
function outgrownFiles(section: Section) {
  if (!section.stamp || !section.covers.length) return [];
  if (!DIFFS.has(section.stamp)) DIFFS.set(section.stamp, git(['diff', '--name-only', `${section.stamp}...HEAD`]));
  const changed = (DIFFS.get(section.stamp) as string | null);
  if (changed === null) return [];
  const seen = section.stampWith || {};
  return changed.split('\n').filter(Boolean).filter((f) => matches(section.covers, f)).filter((f) => {
    if (!seen[f]) return true;
    if (seen[f] === '-') return fs.existsSync(path.join(ROOT, f));
    const now = fs.existsSync(path.join(ROOT, f)) ? git(['hash-object', f]) : null;
    return !now || !now.startsWith(seen[f]);
  });
}

// The stamp for a section written now: HEAD, plus the covered files that are changed but not committed yet.
function captureStamp(covers: string[]) {
  const head = git(['rev-parse', '--short', 'HEAD']);
  if (!head) return '';
  const withList = porcelainPaths().filter((f) => covers.length && matches(covers, f)).slice(0, CAPTURE_FILES_MAX)
    .map((f) => `${f}=${fs.existsSync(path.join(ROOT, f)) ? (git(['hash-object', f]) || '').slice(0, 12) : '-'}`);
  return `<!-- captured: ${head}${withList.length ? ` with: ${withList.join(', ')}` : ''} -->`;
}

// U36 (usage audit 2026-11-03): a section with no covers line, in a domain whose sections cover code, was never outgrown
// - a capture written before a module existed read as current for good. Once a commit since its stamp ADDS a file outside
// the data root, it is listed (reason no-covers-new-files). One rev-list call orders the stamps newest first and drops an
// unknown sha; only the newest COVERLESS_SHAS are diffed (`--diff-filter=A <sha> HEAD`). E-batch M8: an added file counts
// only when its TOP-LEVEL folder is missing from the stamp's tree (`ls-tree <sha>`) - U36's claim is folders arriving, and
// any added file listed every coverless section in an active repo for good. 1s for the order, 1.2s per diff and 0.5s per
// tree, so the added work stays under 5s of the docs hook's 10s; a failed call lists nothing, today's reading.
const COVERLESS_SHAS = 2;
const ADDED: Map<string, string[]> = new Map();
function addedSince(sha: string) {
  if (!ADDED.has(sha)) {
    const own = [DOCS_ROOT, path.dirname(DOCS_ROOT)].map((d) => path.relative(ROOT, d).split(path.sep).join('/')).filter((d) => d && !d.startsWith('..'));
    const out = git(['diff', '--name-only', '--diff-filter=A', sha, 'HEAD'], { timeout: 1200 });
    const tree = out === null ? null : git(['ls-tree', '--name-only', sha], { timeout: 500 });
    const had = new Set(tree === null ? [] : tree.split('\n').filter(Boolean));
    ADDED.set(sha, tree === null ? [] : (out as string).split('\n').filter(Boolean)
      .filter((f) => !own.some((d) => f === d || f.startsWith(`${d}/`)) && f.includes('/') && !had.has((f.split('/')[0] as string))));
  }
  return (ADDED.get(sha) as string[]);
}
function coverlessOutgrown(secs: Section[]): StaleRow[] {
  const cand = secs.filter((s) => s.stamp && !s.covers.length && !COVERLESS_DOMAINS.has(fileDomain(s.file)));
  const shas = [...new Set(cand.map((s) => s.stamp))];
  if (!shas.length) return [];
  const order = git(['rev-list', '--no-walk', '--ignore-missing', ...shas], { timeout: 1000 });
  if (order === null) return [];
  const newest = order.split('\n').filter(Boolean).slice(0, COVERLESS_SHAS);
  const full = (sha: string) => newest.find((h) => h.startsWith(sha));
  return cand.filter((s) => full(s.stamp)).map((s) => ({ s, files: addedSince((full(s.stamp) as string)), reason: 'no-covers-new-files' })).filter((x) => x.files.length);
}
// A recomputed domain is never outgrown: its capture rewrites it from the code, and the session close asks for it.
let STALE_ROWS: StaleRow[] | undefined;
const STALE = () => STALE_ROWS || (STALE_ROWS = stale());
function stale(): StaleRow[] {
  const secs = allSections().filter((s) => !s.history && !recomputed(fileDomain(s.file)));
  return [...secs.map((s) => ({ s, files: outgrownFiles(s), reason: 'covered-files-changed' })).filter((x) => x.files.length), ...coverlessOutgrown(secs)];
}
export const orientationState = () => (!fs.existsSync(BLOCK_FILE) ? 'none' : PROVISIONAL.test(safeRead(BLOCK_FILE)) ? 'provisional' : 'captured');

const walkFiles = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
  .flatMap((e) => (e.isDirectory() ? walkFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  .filter((f) => f.endsWith('.md'));

// Splice a section's new text over [start, end) of a file's lines, keeping the blank lines that separated it.
function spliceSection(lines: string[], s: { start: number, end: number }, text: unknown) {
  const body = String(text).replace(/\n+$/, '').split('\n');
  return [...lines.slice(0, s.start), ...body, ...Array(trailingBlanks(lines.slice(s.start, s.end))).fill(''), ...lines.slice(s.end)];
}

// Three-way merge of three texts through git merge-file; conflicts come back as marked text.
function merge3(ours: string, base: string, theirs: string, name: string): MergeResult {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-merge-'));
  try {
    const trim = (t: unknown) => `${String(t).replace(/\n+$/, '')}\n`;
    const [a, o, b] = (['mainline', 'base', 'branch'].map((n, i) => { const p = path.join(tmp, n); fs.writeFileSync(p, trim([ours, base, theirs][i])); return p; }) as [string, string, string]);
    const r = spawnSync('git', ['-c', 'core.fsmonitor=false', 'merge-file', '-p', '-L', 'mainline', '-L', 'base', '-L', name, a, o, b], { encoding: 'utf8', timeout: budgetMs() || 1, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    if (r.status === null || r.status > 127) return { error: (r.stderr || 'git merge-file failed').trim() };
    return { text: r.stdout, conflicts: r.status };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// The RAW git fact: are the doc files committed? Only two callers want it - the mode fallback below, and the
// mismatch report, which exists precisely to say that this fact and the declared mode disagree. Everything that
// DECIDES behaviour asks gitVersioned() instead.
// Every DOMAIN is probed, never one folder: a watch.json is what makes a domain and nothing requires
// architecture/ to be one of them, so a project documented in preferences/, awareness/ or decisions/
// alone is an ordinary shape. Probing architecture/ alone answered 'not committed' for exactly that project -
// which then wrote per-branch OVERLAYS into a docs root git is versioning, and had `status` call committed
// docs ignored. ANY tracked domain is enough: the doc text is committed where it matters, and a domain added
// today but not committed yet must not flip a committed install onto the overlay. No durable domain at all - a fresh
// project, or a docs root holding only a recomputed quality/ - reads as not tracked, exactly as an absent
// architecture/ did: a recomputed domain casts no vote, here or in keptOutOfGit below.
let TRACKED_CACHE: boolean | undefined;
function tracked() {
  if (TRACKED_CACHE === undefined) TRACKED_CACHE = durableDomains().some((d) => git(['ls-files', '--error-unmatch', domainDir(d)]) !== null);
  return TRACKED_CACHE;
}
// The env keys that can declare the mode, in precedence order. ONE list, and every message below names the key that
// ACTUALLY answered rather than spelling one - a twin reading a different spelling then diverges on this line alone
// instead of on the header, the two status lines and the two mismatch sentences.
export const VERSIONING_KEYS = ['ALFRED_CODE_DOCS_VERSIONING'];
// How the docs are versioned is an install-time DECISION, not a guess: 'git' = committed docs, git versions them per
// branch (no overlay, ever); 'local' = the overlay model. An absent or unrecognised value falls back to
// keptOutOfGit() below.
const declaredVersioning = () => {
  for (const key of VERSIONING_KEYS) {
    const v = String(process.env[key] || '').trim().toLowerCase();
    if (v === 'git' || v === 'local') return { mode: v, key };
  }
  return null;
};
// Does git ignore the docs root? Asked of `<root>/` with the trailing slash: git answers check-ignore for a path that
// does not exist yet (a fresh project), but a directory-only pattern ('.alfred/docs/') matches the bare name only
// once the folder exists - the slash makes it match before. Relative to the project root, so a symlinked absolute
// spelling can never read as 'outside the repository'.
let IGNORED_CACHE: boolean | undefined;
function rootIgnored() {
  if (IGNORED_CACHE === undefined) { const rel = docsRel(); IGNORED_CACHE = Boolean(rel) && git(['check-ignore', '-q', '--', `${rel}/`]) !== null; }
  return IGNORED_CACHE;
}
// The ONE rule for an ABSENT declaration, shared with both installer seeds and stamp-docs-root.js (a table-driven test
// runs all four over the same repos): the docs are kept out of git - 'local' - only when no domain is tracked AND
// either (a) a domain exists, or (b) git ignores the docs root. Everything else is 'git', a fresh project whose docs
// root is not ignored included: its docs will be committed with the code unless someone says otherwise. A tracked
// domain wins over an ignored root - a doc force-added under an ignore pattern is committed all the same.
const keptOutOfGit = () => !tracked() && (durableDomains().length > 0 || rootIgnored());
// ONE resolver, cached with the other git-state probes: a process runs one CLI command or one hook event, and
// neither the environment nor the index changes underfoot. Without a repo nothing is versioned at all (status reports
// 'none') and the fallback stays the 'local' it always was, so no path that reads the mode changes there.
let MODE_CACHE: string | undefined;
export const docsMode = () => (MODE_CACHE || (MODE_CACHE = (declaredVersioning() || {}).mode || (!hasGit() || keptOutOfGit() ? 'local' : 'git')));
const gitVersioned = () => docsMode() === 'git';
// The declaration and the repo can disagree: docs committed under a 'local' install, or ignored under a 'git' one.
// The SETTING wins - a doc write must never be silently untracked or silently local - so the disagreement is
// REPORTED in these words, by `status` and by the session-start block alike, instead of being resolved the other
// way behind the user. Without a repo, or before the docs exist, there is no fact to disagree with.
export function versioningMismatch() {
  const declared = declaredVersioning();
  // 'Are there docs at all', not 'does architecture/ exist': the disagreement is about the docs this engine
  // actually reads, which are every domain's files. A docs root holding no domain governs nothing, so there is
  // still no fact to disagree with - and the one line whose job is to report the disagreement used to stay
  // silent for every project documented outside architecture/, the case it exists for.
  if (!declared || !hasGit() || !domains().length) return null;
  // The docs ROOT, since tracked() now answers for every domain under it rather than one folder.
  const where = docsRel();
  if (declared.mode === 'git' && !tracked()) {
    // Not committed YET is no disagreement (audit 2026-11-03 SYS-04): the installer seeds GIT-PREFERENCES.md under a
    // 'git' declaration and nobody has committed it, and every fresh install read 'mismatch' at each start and compaction.
    // The docs disagree with 'git' only once git ignores their root, or history holds a commit of them the index no
    // longer does (one `git log` on this path alone).
    if (where && !rootIgnored() && !git(['log', '-1', '--format=%H', '--', where])) return null;
    return `Versioning mismatch: ${declared.key} declares 'git', but ${where} is not tracked by git - the setting wins, so doc sections are written in place and nothing versions them until the docs are committed. Switch it to local in /alfred-code:configure's Environment area when these docs are never meant to be committed.`;
  }
  if (declared.mode === 'local' && tracked()) {
    return `Versioning mismatch: ${declared.key} declares 'local', but ${where} is tracked by git - the setting wins, so this branch's sections stay in the overlay under ${shown(BRANCHES)}/ until a promote folds them into the committed text.`;
  }
  return null;
}
let HAS_GIT_CACHE: boolean | undefined;
const hasGit = () => (HAS_GIT_CACHE === undefined ? (HAS_GIT_CACHE = git(['rev-parse', '--git-dir']) !== null) : HAS_GIT_CACHE);
const MAINLINE_CACHE: Map<string, boolean> = new Map();
export function isMainline(b: string | null) {
  if (!b) return false;
  if (MAINLINE_CACHE.has(b)) return MAINLINE_CACHE.get(b);
  const names = MAINLINE.slice();
  const originHead = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead) names.push((originHead.split('/').pop() as string));
  const result = names.includes(b);
  MAINLINE_CACHE.set(b, result);
  return result;
}
// safe() folds 'feature/login' and 'feature-login' onto ONE directory name, so two branches can land on one
// overlay: the second would read the first's decisions as its own, overwrite them, and have them promoted under
// its name. BASE.json records the branch the overlay was written for, and that record decides who owns it - a
// branch that is not the owner reads mainline and is refused every write here.
const overlayOwner = (dir: string) => { const m = readMetaAt(dir); return m && typeof m.branch === 'string' && m.branch ? m.branch : null; };
const overlayClash = (dir: string, b: string | null) => { const owner = overlayOwner(dir); return Boolean(owner && owner !== b); };
const overlayDir = () => {
  const b = branch();
  if (!b || !hasGit() || gitVersioned() || isMainline(b)) return null;
  const dir = path.join(BRANCHES, safe(b));
  return overlayClash(dir, b) ? null : dir;
};

// One domain's own files - root, references/, history/ - the shape every domain is read from. A file
// the domain's own watch.json (or the map's orientation block, a default folded in below) lists
// under notOwned never counts as one of them: never sectioned, never overlaid, never a lint target.
function domainFiles(d: string) {
  const out: string[] = [];
  const skip = notOwnedOf(d);
  const add = (dir: string, prefix: string) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md') || f === 'BRANCH-DELTA.md') continue;
      if (skip.length && matches(skip, prefix ? `${prefix}/${f}` : f)) continue;
      out.push(path.join(dir, f));
    }
  };
  const dir = domainDir(d);
  add(dir, '');
  add(path.join(dir, 'references'), 'references');
  add(path.join(dir, 'history'), 'history');
  return out;
}
// Every domain's own files - domains() already grandfathers 'architecture' in, so this needs no
// special case of its own.
export function docFiles() {
  const out = [];
  for (const d of domains()) out.push(...domainFiles(d));
  return out.sort();
}
// The domain a file belongs to - its own name, so relKey measures from the right base and a collision
// can name every domain that holds it. The 'architecture' fallback is defensive and no caller reaches it:
// every one passes a file that came from docFiles/domainFiles, from findFile, or composed under
// domainDir, so it is already inside a domain. Kept rather than deleted because the alternative for a
// file from somewhere else is relKey measuring from undefined - a wrong path instead of a legacy one.
const fileDomain = (file: string) => domains().find((d) => !path.relative(domainDir(d), file).startsWith('..')) || mapDomain();
const fileDomainDir = (file: string) => domainDir(fileDomain(file));
const relKey = (file: string) => path.relative(fileDomainDir(file), file).replace(/\.md$/, '').split(path.sep).join('/');
// The map's own files, at either home: the map, its ORIENTATION, the legacy BRANCH-DELTA and its references/ and history/.
// The run book, the related doc and the inventory share awareness/ and are never map files.
export const isMapFile = (file: string) => {
  if (!MAP_DOMAINS.includes(fileDomain(file))) return false;
  const k = relKey(file);
  return MAP_KEYS.includes(k) || BLOCK_KEYS.includes(k) || k === 'BRANCH-DELTA' || /^(references|history)\//.test(k);
};
export const key = (file: string) => path.basename(file, '.md');
// A file's key, qualified by its own domain - what a 'Known:' hint prints, so two domains holding the
// same basename read as two distinguishable names rather than one repeated twice.
const knownKey = (f: string) => `${fileDomain(f)}/${relKey(f)}`;
// A collision refuses rather than picks: docFiles() now spans every domain, and two domains can hold a
// same-relKey file (every domain owns a references/ subfolder, and a shared topic name there is
// ordinary) - a silent first-match would write a section into the wrong domain, the same failure
// parseRef exists to prevent. Delegating to parseRef - rather than a second, independently-tiered search
// - is what makes a <domain>/<file> prefix resolve here too, and keeps a bare key resolving exactly the
// same way under show/toc/conflictView as it already does under set: findFile's own tiering used to let
// an exact relKey match in one domain win outright, silently skipping a basename-only match in another,
// where parseRef's per-domain search counts both and refuses. One algorithm now, not two.
export const findFile = (fileKey: unknown) => {
  const parsed = parseRef(fileKey);
  if (!parsed.domain) return undefined;
  const file = path.join(domainDir(parsed.domain), parsed.file);
  return domainFiles(parsed.domain).includes(file) ? file : undefined;
};
// A trailing '.md' is one of the three spellings docs-session.js documents to users as equivalent
// ('patterns#orders', 'references/patterns#orders', 'patterns.md#orders') - stripped once, here, so every
// caller that peels a '.md' off a file key agrees on what counts rather than each carrying its own idea
// (a '.md' peeled in one place and not another has already shipped a regression the whole suite missed).
const stripMd = (s: unknown) => String(s).replace(/\.md$/, '');
// A ref is <domain>/<file>#<id>. A leading segment names a domain only when domains() actually has it -
// so a domain's own references/ or history/ subfolder (and a typo of a real domain name) is never
// mistaken for one. Everything else is the BARE <file>#<id> - subfolder path and all - which keeps
// working while exactly one domain holds a file matching it, wherever that domain keeps it (root,
// references/ or history/): every doc, logged row and message written before domains existed uses this
// spelling. Ambiguity is an error naming every candidate; a slash that resolves to no domain at all is an
// error too - a silent pick, or a silent null, would write a section into the wrong domain (or into one
// that was never named).
// A filesystem path to a doc (`.alfred/docs/awareness/references/patterns.md`, absolute or project-relative) is the
// same ref with the docs root in front: the root is stripped first, so the domain segment it leaves resolves as usual
// (audit 2026-10-20 C27, ce3fd60a / add5a91e: 5 of 6 seats' first call was refused, the hint repeating the wrong form).
function stripDocsRoot(ref: unknown) {
  const s = path.sep === '\\' ? String(ref).replace(/\\/g, '/') : String(ref);
  const abs = DOCS_ROOT.split(path.sep).join('/');
  const rel = path.relative(ROOT, DOCS_ROOT).split(path.sep).join('/');
  for (const prefix of [`${abs}/`, ...(rel && !rel.startsWith('..') ? [`${rel}/`, `./${rel}/`] : [])]) {
    if (s.startsWith(prefix)) return s.slice(prefix.length);
  }
  return String(ref);
}
export function parseRef(ref: unknown): { domain: string | null, file: string, id: string } {
  const s = stripDocsRoot(ref);
  const slash = s.indexOf('/');
  const first = slash < 0 ? null : s.slice(0, slash);
  const isDomain = Boolean(first) && domains().includes(first as string);
  const bare = isDomain ? s.slice(slash + 1) : s;
  // relKey and key are both already extension-stripped, so the lookup strips it here too, once, rather
  // than a second explicit tier the way findFile used to carry on its own.
  const fileKey = stripMd(bare.split('#')[0]);
  if (!fileKey) throw new Error(`not a section ref: ${JSON.stringify(ref)} - want <file>#<id> or <domain>/<file>#<id>`);
  const findIn = (d: string) => domainFiles(d).find((f) => relKey(f) === fileKey || key(f) === fileKey);
  if (isDomain) {
    const found = findIn(first as string);
    return { domain: first, file: found ? `${relKey(found)}.md` : `${fileKey}.md`, id: bare };
  }
  const matches = domains().map((d) => ({ d, f: findIn(d) })).filter((m) => m.f);
  if (matches.length > 1) throw new Error(`${bare} is in ${matches.map((m) => m.d).join(' and ')} - name one, as <domain>/${bare}`);
  if (!matches.length && first) throw new Error(`no domain or subfolder resolves ${bare} - name a file \`docs.js files\` lists, as <file>#<id> or <domain>/<file>#<id> (domains: ${domains().join(', ') || 'none'})`);
  const [hit] = matches;
  return { domain: hit ? hit.d : null, file: hit ? `${relKey(hit.f as string)}.md` : `${fileKey}.md`, id: bare };
}
const safeRead = (file: string) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const isHistory = (file: string) => relKey(file).startsWith('history/') || HISTORY.test(safeRead(file).slice(0, HEAD_SNIFF_CHARS));

// CommonMark fences: a ~~~ fence and a longer-than-three backtick fence are fences too, and only a closer of the same
// character and at least the opener's length ends one. The returned test says whether a line ends up inside a fence.
function fencer(): (line: string) => boolean {
  let open = '';
  return (line) => {
    const m = (/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) as [string, string, string] | null);
    if (!open) { if (m && !(m[1][0] === '`' && m[2].includes('`'))) open = m[1]; }
    else if (m && m[1][0] === open[0] && m[1].length >= open.length && !m[2].trim()) open = '';
    return open !== '';
  };
}

// Sections run from one heading (## to ####) to the next heading at the same or a higher level; a section's OWN text
// stops at its first child heading, trailing blank lines dropped, and that is what the size budget measures.
export function parse(file: string, raw: string): Section[] {
  const lines = raw.split('\n');
  const heads: Heading[] = [];
  const inFence = fencer();
  lines.forEach((line, i) => {
    if (inFence(line)) return;
    const m = (/^(#{1,4})\s+(.+?)\s*$/.exec(line) as [string, string, string] | null);
    if (m && m[1].length >= 2) heads.push({ level: m[1].length, heading: m[2].replace(/[`*]/g, ''), line: i });
  });
  const preamble = lines.slice(0, heads.length ? (heads[0] as Heading).line : lines.length).join('\n');
  const fileCovers = globList((COVERS.exec(preamble) || [])[1] || '');
  const history = relKey(file).startsWith('history/') || HISTORY.test(raw.slice(0, HEAD_SNIFF_CHARS));
  const fileStamp = STAMP.exec(preamble) || [];
  return heads.map((h, i) => {
    let end = lines.length;
    for (let j = i + 1; j < heads.length; j++) if ((heads[j] as Heading).level <= h.level) { end = (heads[j] as Heading).line; break; }
    const ownEnd = i + 1 < heads.length ? Math.min((heads[i + 1] as Heading).line, end) : end;
    const text = lines.slice(h.line, end).join('\n');
    const meta = metaUnder(lines, h.line);
    const own = globList((COVERS.exec(meta) || [])[1] || '');
    const declaredId = (ID.exec(meta) || [])[1];
    const stamp = STAMP.exec(meta) || fileStamp;
    return {
      id: `${key(file)}#${declaredId || slug(h.heading)}`, file, from: file, heading: h.heading, level: h.level,
      start: h.line, end, ownEnd, text, chars: text.length, ownChars: lines.slice(h.line, ownEnd).join('\n').replace(/\s+$/, '').length,
      covers: own.length ? own : fileCovers, declared: own.length > 0, declaredId: declaredId || '', history,
      stamp: stamp[1] || '', stampWith: parseWith(stamp[2]), overlaid: false,
    };
  });
}

const stripStamp = (t: unknown) => norm(t).split('\n').filter((l) => !STAMP.test(l)).join('\n');
// What a section SAYS, with the capture stamp left out: the stamp line is regenerated on every write, so hashing it
// would report a lost update whenever a section was re-saved with the same words. Twelve hex characters - this is a
// concurrency check between two agents of one session, not a signature.
const sectionHash = (text: unknown) => crypto.createHash('sha1').update(stripStamp(text)).digest('hex').slice(0, 12);
// The section's FIRST SENTENCE, capped at QUOTE_CHARS: the finish ask quotes it so there is something concrete to
// compare a change against, and a section that grew to 6000 chars must not grow the ask with it.
const QUOTE_CHARS = 200;
// B17: a line holding only a list marker ('1.', '-', '*') has no text to quote: the excerpt takes the first line that does.
const LIST_MARKER_ONLY = /^\s*(?:[-*+]|\d+[.)])\s*$/;
// ... and a marker that leads text is no part of the sentence: '1. Refunds are processed.' quotes 'Refunds are processed.', not '1.'.
const LIST_MARKER_LEAD = /^(?:[-*+]|\d+[.)])\s+/;
const excerptLine = (lines: string[]) => lines.find((l) => l.trim() && !COMMENT.test(l) && !LIST_MARKER_ONLY.test(l)) || '';
function firstSentence(text: unknown) {
  const body = excerptLine(norm(text).split('\n').slice(1));
  const line = body.trim().replace(LIST_MARKER_LEAD, '');
  const m = /^(.*?[.!?])(\s|$)/.exec(line);
  const one = (m ? (m[1] as string) : line).trim();
  return one.length > QUOTE_CHARS ? `${one.slice(0, QUOTE_CHARS - 3)}...` : one;
}
const stampLineOf = (t: unknown) => norm(t).split('\n').find((l) => STAMP.test(l)) || '';
// A merged text carries no stamp (both sides were stripped): the given one goes back after the heading's comments.
function withStamp(text: unknown, stamp: string) {
  const lines = stripStamp(text).split('\n');
  let j = 1;
  while (j < lines.length && COMMENT.test(lines[j] as string)) j++;
  return [...lines.slice(0, j), ...(stamp ? [stamp] : []), ...lines.slice(j)].join('\n');
}

function sectionOverrides(file: string, dir: string | null): Map<string, string> {
  if (!dir) return new Map();
  const sdir = path.join(dir, fileDomain(file), ...relKey(file).split('/'));
  if (!fs.existsSync(sdir)) return new Map();
  return new Map(fs.readdirSync(sdir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => [e.name.slice(0, -3), path.join(sdir, e.name)]));
}
const baseText = (dir: string, file: string, id: string) => safeRead(path.join(dir, '.base', ...overlayParts(file, id)));

// What a branch reads for a section it overrides: its own text while mainline still holds the base it started from;
// a three-way merge (stamps aside) once mainline moved; its own text, flagged, when both sides changed the same lines.
function servedText(dir: string, file: string, id: string, mainlineText: string, overridePath: string) {
  const mine = fs.readFileSync(overridePath, 'utf8');
  const base = baseText(dir, file, id);
  if (!norm(base) || stripStamp(base) === stripStamp(mainlineText)) return { text: mine, conflict: false };
  const m = merge3(stripStamp(mainlineText), stripStamp(base), stripStamp(mine), 'branch');
  if (m.error || m.conflicts) return { text: mine, conflict: true };
  return { text: withStamp(m.text, stampLineOf(mine)), conflict: false };
}

function withSectionOverrides(file: string, raw: string, dir: string | null): { raw: string, ranges: OverrideRange[] } {
  const over = sectionOverrides(file, dir);
  if (!over.size) return { raw, ranges: [] };
  const secs = parse(file, raw);
  const lines = raw.split('\n');
  const chosen: { s: Section, id: string }[] = [];
  const seen = new Set();
  for (const s of secs) {
    const id = sectionId(s);
    if (!over.has(id)) continue;
    seen.add(id);
    if (chosen.some((c) => s.start >= c.s.start && s.end <= c.s.end)) continue;
    chosen.push({ s, id });
  }
  const out: string[] = [];
  const ranges: OverrideRange[] = [];
  let at = 0;
  for (const { s, id } of chosen) {
    out.push(...lines.slice(at, s.start));
    const served = servedText((dir as string), file, id, s.text, (over.get(id) as string));
    const body = ensureHeadingAndId(served.text, id, (lines[s.start] as string));
    ranges.push({ start: out.length, end: out.length + body.length, id, path: over.get(id), conflict: served.conflict });
    out.push(...body, ...Array(trailingBlanks(lines.slice(s.start, s.end))).fill(''));
    at = s.end;
  }
  out.push(...lines.slice(at));
  for (const [id, p] of over) {
    if (seen.has(id)) continue;
    const orphan = Boolean(norm(baseText((dir as string), file, id)));
    const body = ensureHeadingAndId(fs.readFileSync(p, 'utf8'), id, `## ${id}`);
    if (out.length && out[out.length - 1] !== '') out.push('');
    ranges.push({ start: out.length, end: out.length + body.length, id, path: p, orphan, added: !orphan });
    out.push(...body);
  }
  return { raw: out.join('\n'), ranges };
}

export function sections(file: string): Section[] {
  const dir = overlayDir();
  const { raw, ranges } = withSectionOverrides(file, fs.readFileSync(file, 'utf8'), dir);
  const secs = parse(file, raw);
  for (const s of secs) {
    const r = ranges.find((x) => s.start >= x.start && s.start < x.end);
    if (r) Object.assign(s, { from: r.path, overlaid: true, overrideOf: r.id, conflict: Boolean(r.conflict), orphan: Boolean(r.orphan), added: Boolean(r.added) });
  }
  return secs;
}

// Both sides of a conflicting section, with git's markers, for reconciling by hand. On a feature branch the overlay is
// the branch's own; on mainline, name the branch whose promote conflicted.
function conflictView(ref: unknown, branchName?: string): string {
  const [fileKey, id] = String(ref).split('#');
  let file;
  try { file = findFile(fileKey); } catch (e) { return messageOf(e); }
  if (!file || !id) return `name a section: show <file>#<id> --conflict [branch]`;
  const dir = branchName ? path.join(BRANCHES, safe(branchName)) : overlayDir();
  const label = branchName || branch() || 'branch';
  if (!dir) return 'no branch overlay here: on mainline, name the branch - show <file>#<id> --conflict <branch>';
  const over = path.join(dir, ...overlayParts(file, id));
  if (!fs.existsSync(over)) return `${label} has no version of ${key(file)}#${id}`;
  const main = parse(file, fs.readFileSync(file, 'utf8')).find((s) => s.id === `${key(file)}#${id}`);
  const m = merge3(stripStamp(main ? main.text : ''), stripStamp(baseText(dir, file, id)), stripStamp(fs.readFileSync(over, 'utf8')), label);
  if (m.error) return `cannot merge: ${m.error}`;
  return `${key(file)}#${id} - mainline against ${label}${m.conflicts ? '' : ' (no conflict left)'}\nSave the reconciled section with: node .claude/hooks/docs.js set ${key(file)}#${id}\n\n${m.text}`;
}

// A rename row ('R  old -> new') carries both sides: the old path is otherwise never seen again, so a caller
// watching it would miss its disappearance. Every other row still yields its one path.
// Past PORCELAIN_CAP paths the ones a watch entry or a source root names are kept first: the cap took the first 2,000 in
// git's order, so 2,000 untracked paths sorting ahead of a new `src/New/Program.cs` cost it its ask (audit 2026-10-08).
const PORCELAIN_CAP = 2000;
const porcelainPaths = (): string[] => {
  const all = (git(['status', '--porcelain', '--untracked-files=all'], { raw: true }) || '')
    .split('\n').filter(Boolean).flatMap((l) => {
      const rest = l.slice(3);
      return (rest.includes(' -> ') ? rest.split(' -> ') : [rest]).map((p) => p.replace(/^"|"$/g, ''));
    });
  if (all.length <= PORCELAIN_CAP) return all;
  let w = null;
  try { w = loadWatch(); } catch { w = null; }
  const globs = w ? w.watch.flatMap((e) => e.globs || []) : [];
  const roots = w ? w.sourceRoots.map((r) => `${String(r).replace(/^\.\//, '').replace(/\/+$/, '')}/`) : [];
  const watched = (p: string) => roots.some((r) => p.startsWith(r)) || (globs.length > 0 && matches(globs, p));
  const first: string[] = [];
  const rest: string[] = [];
  for (const p of all) (watched(p) ? first : rest).push(p);
  return [...first, ...rest].slice(0, PORCELAIN_CAP);
};
export const blobOf = (f: string) => (fs.existsSync(path.join(ROOT, f)) ? (git(['hash-object', f]) || '').slice(0, 12) : '-');
// One `git hash-object` per file is one PROCESS per file - 800 dirty files measured 4.5s for the snapshot alone,
// and Stop pays changedSince at the END of every turn until a watch entry hits, so past roughly a thousand dirty
// files the wired 10s timeout kills the hook and the end-of-session ask silently never fires. `--stdin-paths`
// hashes the whole list in one process (the same 800 measured at 24ms). A path that is gone never reaches git:
// ONE missing path fails the whole batch.
export function blobsOf(files: Iterable<string>): Map<string, string> {
  const out = new Map();
  const live = [];
  for (const f of files) {
    if (out.has(f)) continue;
    const there = fs.existsSync(path.join(ROOT, f));
    out.set(f, there ? '' : '-');
    if (there) live.push(f);
  }
  if (!live.length) return out;
  // `--stdin-paths` reads one path per LINE, so a name holding a newline cannot be batched at all.
  // `stdio` is spelled out: the helper's own 'ignore' on stdin would hand git an immediate EOF and it would hash
  // nothing, silently falling back to one call per file (measured SLOWER than no batching at all).
  const hashed = live.some((f) => /[\n\r]/.test(f)) ? null
    : git(['hash-object', '--stdin-paths'], { raw: true, input: `${live.join('\n')}\n`, stdio: ['pipe', 'pipe', 'ignore'] });
  const rows = hashed === null ? [] : hashed.split('\n').filter(Boolean);
  if (rows.length === live.length) { live.forEach((f, i) => out.set(f, (rows[i] as string).slice(0, 12))); return out; }
  // git refuses the WHOLE batch over one path it cannot hash (a directory, an unreadable file). One call per file
  // then: a hiccup costs time rather than reporting every file in the tree as changed.
  // A batch git gave up on for time is no refusal: one process per file then cost the start 31s (a large checkout,
  // 2026-11-23). Past the budget each file keeps '' - unknown - and the caller, reading outOfTime(), uses none of it.
  for (const f of live) { if (outOfTime()) break; out.set(f, blobOf(f)); }
  return out;
}
// Every path this engine PRINTS is project-relative and '/'-separated on every platform - the form the covers globs,
// the watch roots and git itself use, so an answer read on Windows can be pasted back into a ref or a glob. Only the
// platform's OWN separator is translated: on posix a backslash is a legal character in a file name.
export const shownFrom = (root: string, p: string, P: typeof path = path) => P.relative(root, p).split(P.sep).join('/');
const shown = (p: string) => shownFrom(ROOT, p);
const docsRel = () => shown(DOCS_ROOT);

// Every mainline ref that actually exists here: the local branches, their origin/<name> remote-tracking twins,
// and origin/HEAD's target. A git-flow repo (work on develop, origin/HEAD -> main) has several of these, and
// they can be commits apart - a stale local mainline must never be the nearest candidate just because it is
// local, so a branch cut from the remote-tracking ref is measured against that ref too.
let MAINLINE_REFS_CACHE: string[] | undefined;
function mainlineRefs(): string[] {
  if (MAINLINE_REFS_CACHE) return MAINLINE_REFS_CACHE;
  const refs = MAINLINE.filter((n) => git(['rev-parse', '--verify', '--quiet', `refs/heads/${n}`]) !== null);
  const originHead = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead) refs.push(originHead);
  for (const n of MAINLINE) {
    if (git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${n}`]) !== null) refs.push(`origin/${n}`);
  }
  return (MAINLINE_REFS_CACHE = [...new Set(refs)]);
}

// The files this branch COMMITTED since it left mainline, by their blob at that tip: the evidence that lets a later
// mainline session tell the branch landed even when it was squashed or rebased. Uncommitted and untracked files stay
// out - a log or scratch file never reaches mainline, and recording one would make the branch look unmerged forever.
const blobAt = (ref: string, f: string) => (git(['rev-parse', `${ref}:${f}`]) || '-').slice(0, 12);
function branchFiles(base: string | null, ref: string = 'HEAD'): Record<string, string> {
  const changed = base ? (git(['diff', '--name-only', `${base}..${ref}`]) || '').split('\n').filter(Boolean) : [];
  const out: Record<string, string> = {};
  for (const f of changed.filter((x) => !x.startsWith(`${docsRel()}/`)).slice(0, BRANCH_FILES_MAX)) out[f] = blobAt(ref, f);
  return out;
}

// Ancestry cannot change under a single command or hook event, and the same pair is asked about by autoPromote,
// status and prune in turn, so each answer is paid for once.
const ANCESTRY: Map<string, boolean> = new Map();
const isAncestor = (sha: string, ref: string) => {
  const k = `${sha}..${ref}`;
  if (!ANCESTRY.has(k)) ANCESTRY.set(k, spawnSync('git', ['-c', 'core.fsmonitor=false', 'merge-base', '--is-ancestor', sha, ref], { cwd: ROOT, timeout: budgetMs() || 1, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).status === 0);
  return ANCESTRY.get(k);
};
// Is this a commit the repo actually has? A recorded fork point can name one it does not - pruned, re-cloned,
// hand-edited - and then `head !== base` is true by accident and every measurement from it is fiction.
const COMMITS: Map<string, boolean> = new Map();
const isCommit = (sha: string | null | undefined) => {
  if (!sha) return false;
  if (!COMMITS.has(sha)) COMMITS.set(sha, git(['rev-parse', '--verify', `${sha}^{commit}`]) !== null);
  return COMMITS.get(sha);
};
// Has this commit already reached mainline? Measured against every mainline ref that exists, so the answer does not
// depend on which branch the session happens to sit on.
const inMainline = (sha: string) => mainlineRefs().some((ref) => isAncestor(sha, ref));
// Every local branch and its tip, in one call: an overlay is looked up here once per process rather than costing a
// rev-parse each, and the live branch set below reads the same answer.
let TIPS_CACHE: Map<string, string> | undefined;
const branchTips = (): Map<string, string> => (TIPS_CACHE || (TIPS_CACHE = new Map((git(['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads']) || '')
  .split('\n').filter(Boolean).map((row) => [row.slice(0, row.lastIndexOf(' ')), row.slice(row.lastIndexOf(' ') + 1)]))));
const liveBranches = () => new Set([...branchTips().keys()].map(safe));
// The branch's ref while it still exists. BASE.json is a snapshot, the ref is the branch itself: a snapshot taken
// before the branch's first commit says head === base forever, and only the ref can correct it.
const branchTip = (meta: Meta | null | undefined) => (meta && meta.branch ? branchTips().get(meta.branch) || null : null);

// What a branch holds, measured from one ref: its fork point (the nearest mainline merge-base), its tip, and the
// files it committed since. Sound only while the branch has NOT reached mainline - once it has, the merge-base
// collapses onto the tip and the fork point is no longer measurable, which is why the snapshot is kept at all.
function metaFor(b: string | null, ref: string, head: string | null = git(['rev-parse', ref])): Meta {
  const merged = mainlineRefs().map((r) => git(['merge-base', ref, r])).filter(Boolean)
    .map((mb) => ({ mb, count: Number(git(['rev-list', '--count', `${mb}..${ref}`]) || 0) }));
  const base = merged.length ? merged.reduce((best, x) => (x.count < best.count ? x : best)).mb : head;
  return { branch: b, base, head, files: branchFiles(base, ref), updated: new Date().toISOString() };
}
// ONE rule decides every write: a snapshot is only ever taken while the branch is still short of mainline. Once its
// tip has reached mainline nothing here is measurable any more - the merge-base has collapsed onto the tip, so a
// rewrite would say 'no commits of its own' about a branch that landed (stranding its sections forever) and 'own
// commits' about one that only caught up (promoting sections still being written). The existing snapshot, taken
// while both were still knowable, is kept whole: base, head and files.
function writeBaseMeta(dir: string, b: string | null, ref: string = 'HEAD') {
  const head = git(['rev-parse', ref]);
  if (head && inMainline(head) && readMetaAt(dir)) return;
  fs.writeFileSync(path.join(dir, 'BASE.json'), `${JSON.stringify(metaFor(b, ref, head), null, 2)}\n`);
}
// Every live overlay is refreshed here, not just this branch's: a branch is only checked out again when someone works
// on it, so a branch that committed after its sections were written would otherwise carry a snapshot from before
// those commits until it is deleted.
export function refreshBaseMeta() {
  const dir = overlayDir();
  if (dir && fs.existsSync(dir)) writeBaseMeta(dir, branch());
  if (!hasGit() || gitVersioned()) return;
  const current = safe(branch() || '');
  for (const name of overlayNames()) {
    if (name === current) continue;
    const meta = readMeta(name);
    const tip = branchTip(meta);
    if (!meta || !tip || tip === meta.head || inMainline(tip)) continue;
    writeBaseMeta(path.join(BRANCHES, name), meta.branch, tip);
  }
}
function readMetaAt(dir: string): Meta | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'BASE.json'), 'utf8')); } catch { return null; }
}
const readMeta = (name: string) => readMetaAt(path.join(BRANCHES, name));

// The domain goes first: two domains can hold the same relKey (every domain owns a references/ folder, and a
// shared topic name there is ordinary), so without it their overrides, bases and conflict markers would land on
// the same path and the second write would silently erase the first.
const overlayParts = (file: string, id: string) => [fileDomain(file), ...relKey(file).split('/'), `${id}.md`];

// `expect` is the hash of the text the writer was SHOWN (the finish ask hands it over). Two agents that both rewrite
// one section used to race: the second `set` won silently and the first's text was gone. A mismatch refuses the write
// and hands the current text back, so the second re-applies on top instead of overwriting what it never read. A `set`
// with no hash is unchanged - nothing that exists today has to pass one.
export function set(ref: unknown, newText: unknown, expect?: string): SetResult {
  const [fileKey, sec] = String(ref).split('#');
  if (!sec) return { error: 'name one section: set <file>#<id> - whole-file writes are not supported' };
  // Resolved separately from findFile below: a notOwned file is excluded from domainFiles (never
  // sectioned), so findFile alone cannot tell 'unowned' apart from 'no such file'. parseRef names the
  // domain when the ref itself is domain-qualified (<domain>/<file>#<id>), whatever domainFiles says -
  // but a BARE ref cannot fall back the same way: parseRef's own domain search runs over domainFiles,
  // which has already excluded the file, so a bare ref to one resolves no domain at all. notOwnedMatch
  // covers that spelling too, over every domain's notOwnedOf, so the refusal is not qualified-spelling-only.
  let parsed;
  try { parsed = parseRef(fileKey); } catch (e) { return { error: messageOf(e) }; }
  if (parsed.domain && matches(notOwnedOf(parsed.domain), parsed.file)) {
    return { error: `${parsed.file} is maintained by another skill - this engine does not write it` };
  }
  if (!parsed.domain) {
    const bare = notOwnedMatch(fileKey);
    if (bare) return { error: `${bare.file} is maintained by another skill - this engine does not write it` };
  }
  let file;
  try { file = findFile(fileKey); } catch (e) { return { error: messageOf(e) }; }
  if (!file) return { error: `no such doc file: ${fileKey}` };
  if (!/^[\w.-]+$/.test(sec)) return { error: `not a valid section id: ${sec}` };
  if (!String(newText).trim()) return { error: 'empty section text: nothing written' };
  const gitRepo = hasGit();
  const b = branch();
  if (gitRepo && !b && git(['rev-parse', 'HEAD']) !== null) return { error: 'detached HEAD: check out a branch before writing docs' };
  const hit = sections(file).find((s) => s.id === `${key(file)}#${sec}`);
  if (expect && (!hit || sectionHash(hit.text) !== expect)) {
    const now = hit ? hit.text : '';
    const body = now.length > MAX_SECTION_CHARS ? `${now.slice(0, MAX_SECTION_CHARS)}\n... (${now.length - MAX_SECTION_CHARS} more chars: 'docs.js show ${fileKey}#${sec}')` : now;
    return {
      error: [
        `${fileKey}#${sec} changed while you were working - nothing was written. Here it is now:`,
        '', ...(hit ? [body] : ['(it is gone from the docs)']), '',
        hit
          ? `Re-apply only what your change made untrue on top of THAT text, then: docs.js set ${fileKey}#${sec} --expect ${sectionHash(hit.text)}`
          : `Someone removed it while you worked. Write it back with: docs.js set ${fileKey}#${sec}`,
      ].join('\n'),
    };
  }
  const lines = ensureHeadingAndId(newText, sec, `${'#'.repeat(hit ? hit.level : 2)} ${hit ? hit.heading : sec.replace(/-/g, ' ')}`);
  let j = 2;
  const meta: string[] = [];
  while (j < lines.length && COMMENT.test(lines[j] as string)) meta.push(lines[j++] as string);
  const kept = meta.filter((m) => !STAMP.test(m));
  if (hit && hit.declared && !kept.some((m) => COVERS.test(m))) kept.unshift(`<!-- covers: ${hit.covers.join(', ')} -->`);
  const own = globList((COVERS.exec(kept.join('\n')) || [])[1] || '');
  const stampLine = gitRepo ? captureStamp(own.length ? own : (hit ? hit.covers : [])) : '';
  const text = [lines[0], lines[1], ...kept, ...(stampLine ? [stampLine] : []), ...lines.slice(j)].join('\n');
  // A recomputed domain is written in place on every branch: the next capture rewrites it from the code, so an
  // overlay would only keep a branch's copy of text that is about to be replaced.
  if (!gitRepo || gitVersioned() || isMainline(b) || recomputed(fileDomain(file))) return writeInPlace(file, sec, text);
  return writeOverride(file, sec, text, b);
}

// A promote conflict can otherwise only be resolved by adopting the branch's lines. Writing this section on
// mainline - by any text, including mainline's own unchanged one - is the human's deliberate call: it clears
// every branch's pending conflict marker for this id, discarding that branch's override rather than blending
// it again.
function writeInPlace(file: string, sec: string, text: string): SetResult {
  const raw = fs.readFileSync(file, 'utf8');
  const own = parse(file, raw).find((s) => s.id === `${key(file)}#${sec}`);
  const next = own ? spliceSection(raw.split('\n'), own, text).join('\n') : `${norm(raw)}\n\n${norm(text)}\n`;
  fs.writeFileSync(file, next);
  const resolved = [];
  if (hasGit() && !gitVersioned() && isMainline(branch())) {
    const parts = overlayParts(file, sec);
    for (const name of overlayNames()) {
      const bdir = path.join(BRANCHES, name);
      const marker = path.join(bdir, '.conflict', ...parts);
      if (!fs.existsSync(marker)) continue;
      fs.rmSync(path.join(bdir, ...parts), { force: true });
      fs.rmSync(path.join(bdir, '.base', ...parts), { force: true });
      fs.rmSync(marker, { force: true });
      if (overrideFiles(bdir).length === 0) fs.rmSync(bdir, { recursive: true, force: true });
      resolved.push(name);
    }
  }
  return { wrote: shown(file), inPlace: true, added: !own, resolved };
}

// Parent and child overrides never coexist: a section already served from an ancestor's override lands inside
// that ancestor's file instead of a file of its own, and setting a parent absorbs (and drops) any override of
// its own descendants - one override file per nested block, so every reader sees exactly one.
function writeOverride(file: string, sec: string, text: string, b: string | null): SetResult {
  const dir = path.join(BRANCHES, safe(b));
  const owner = overlayOwner(dir);
  if (owner && owner !== b) return { error: `${shown(dir)} holds ${owner}'s doc versions, not ${b}'s (both names fold onto one directory) - rename one branch, or promote/prune ${owner} first` };
  const current = sections(file);
  const hit = current.find((s) => s.id === `${key(file)}#${sec}`);
  if (hit && hit.overrideOf && hit.overrideOf !== sec) {
    const ancestor = (current.find((s) => sectionId(s) === hit.overrideOf) as Section);
    const spliced = spliceSection(ancestor.text.split('\n'), { start: hit.start - ancestor.start, end: hit.end - ancestor.start }, text);
    const target = path.join(dir, ...overlayParts(file, hit.overrideOf));
    const base = path.join(dir, '.base', ...overlayParts(file, hit.overrideOf));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${norm(spliced.join('\n'))}\n`);
    writeBaseMeta(dir, b);
    return { wrote: shown(target), base: shown(base), into: hit.overrideOf };
  }
  const mainlineForDrop = parse(file, fs.readFileSync(file, 'utf8'));
  const dropParent = mainlineForDrop.find((s) => s.id === `${key(file)}#${sec}`);
  if (dropParent) {
    for (const [id, opath] of sectionOverrides(file, dir)) {
      if (id === sec) continue;
      const descMain = mainlineForDrop.find((s) => sectionId(s) === id);
      if (descMain && descMain.start > dropParent.start && descMain.end <= dropParent.end) {
        fs.rmSync(opath, { force: true });
        fs.rmSync(path.join(dir, '.base', ...overlayParts(file, id)), { force: true });
      }
    }
  }
  const target = path.join(dir, ...overlayParts(file, sec));
  const base = path.join(dir, '.base', ...overlayParts(file, sec));
  if (!fs.existsSync(base)) {
    const mainline = parse(file, fs.readFileSync(file, 'utf8')).find((s) => s.id === `${key(file)}#${sec}`);
    fs.mkdirSync(path.dirname(base), { recursive: true });
    fs.writeFileSync(base, mainline ? mainline.text : '');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${norm(text)}\n`);
  writeBaseMeta(dir, b);
  return { wrote: shown(target), base: shown(base) };
}

function allSections(): Section[] {
  return docFiles().flatMap((f) => sections(f));
}

// One section as the finish ask needs it: the heading a person would say it by, where it lives, its first sentence,
// and the hash a later `set --expect` refuses a stale rewrite against. Takes a ref (bare or <domain>/<file>#<id>),
// not a bare section id directly - a section's own id never carries a domain, so a domain-qualified ref must be
// routed through findFile like every other reader before it can be matched against one.
// The Known ceilings register only grows: the build closes append rows and the capture carries them row for row, so the
// section passed its size cap and stayed there (audit 2026-10-20 C27, ce3fd60a: 10,171 chars). A row is CLOSED when its
// revisit cell opens on lifted / closed / resolved / done (the build that lifted it marks it so). `ceilings` lists them;
// `--prune` moves them to history/known-ceilings-closed.md (history, never read at orientation) and rewrites the section
// without them. A row whose where path (one holding a '/') is gone is only named STALE, never moved: a rename or a move
// in a refactor leaves the shortcut in the code, so the row is re-anchored or marked by whoever knows.
// At the map's home (mapDomain): awareness/ARCHITECTURE-AWARENESS.md, or architecture/ARCHITECTURE.md, the legacy home, before the move.
const CEILINGS_REF = `${mapDomain()}/${mapNames(mapDomain()).map}#${KNOWN_CEILINGS}`;
const CEILINGS_HISTORY = 'known-ceilings-closed.md';
const CLOSED_CELL_RE = /^\s*\**(?:lifted|closed|resolved|done)\b/i;
const tableCells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
function ceilingRows(): { s: Section, lines: string[], header: string, rows: CeilingRow[] } | null {
  const file = path.join(DOCS, mapNames(mapDomain()).map);
  const s = allSections().find((x) => x.file === file && x.id === `${key(file)}#${KNOWN_CEILINGS}`);
  if (!s) return null;
  const lines = norm(s.text).split('\n');
  const rows: CeilingRow[] = [];
  let header = -1;
  lines.forEach((line, i) => {
    if (!/^\s*\|/.test(line)) return;
    if (header < 0) { header = i; return; }
    if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) return;
    const cells = tableCells(line);
    let why = '';
    let stale = '';
    if (CLOSED_CELL_RE.test(cells[cells.length - 1] || '')) why = `marked ${((cells[cells.length - 1] as string).replace(/\*/g, '').split(/\s+/)[0] as string).toLowerCase()}`;
    else {
      const named = (((/`([^`]+)`/.exec(cells[0] || '') || [])[1] || cells[0] || '').split(/[:#\s]/)[0] as string);
      if (named.includes('/') && !/[*?{[]/.test(named) && !fs.existsSync(path.join(ROOT, named))) stale = `${named} is gone`;
    }
    rows.push({ i, line, why, stale });
  });
  return { s, lines, header: header < 0 ? '' : (lines[header] as string), rows };
}
function ceilings(pruneRows?: boolean): CeilingsResult {
  const r = ceilingRows();
  if (!r) return { error: `no ${CEILINGS_REF} section - nothing to read` };
  const closed = r.rows.filter((x) => x.why);
  const stale = r.rows.filter((x) => x.stale);
  if (!pruneRows || !closed.length) return { closed, stale, total: r.rows.length, chars: r.s.ownChars };
  const drop = new Set(closed.map((x) => x.i));
  const res = set(CEILINGS_REF, r.lines.filter((_, i) => !drop.has(i)).join('\n'), sectionHash(r.s.text));
  if (res.error) return { error: res.error };
  // The history rows go through set() as well, so on a branch of a `local` install both halves land in that branch's
  // version and fold into mainline together; the file itself, an empty table, is made on mainline the first time.
  const hist = path.join(DOCS, 'history', CEILINGS_HISTORY);
  const day = new Date().toISOString().slice(0, 10);
  const rowsOut = closed.map((x) => `${x.line.trim().replace(/\s*\|?\s*$/, '')} | pruned ${day}: ${x.why} |`);
  if (!fs.existsSync(hist)) {
    const cols = tableCells(r.header).length + 1;
    fs.mkdirSync(path.dirname(hist), { recursive: true });
    fs.writeFileSync(hist, `# Known ceilings - closed rows\n\nRows \`docs.js ceilings --prune\` moved out of ${mapNames(mapDomain()).map}#${KNOWN_CEILINGS}, oldest first.\n\n## Closed rows\n<!-- id: closed-rows -->\n\n${r.header.trim().replace(/\s*\|?\s*$/, '')} | pruned |\n|${' --- |'.repeat(cols)}\n`);
  }
  const histRef = `${mapDomain()}/history/${CEILINGS_HISTORY}#closed-rows`;
  const cur = askRef(histRef);
  const curText = cur && allSections().find((x) => x.file === hist && x.id === `${key(hist)}#closed-rows`);
  if (!curText) return { error: `${shown(hist)} has no closed-rows section - the section was pruned but its rows are not filed: ${rowsOut.join(' ')}` };
  const h = set(histRef, `${norm(curText.text)}\n${rowsOut.join('\n')}`, cur.hash);
  if (h.error) return { error: `${h.error} - the section was pruned but its rows are not filed: ${rowsOut.join(' ')}` };
  return { closed, stale, total: r.rows.length, moved: closed.length, wrote: res.wrote, history: h.wrote };
}

export function askRef(ref: unknown) {
  const [fileKey, sec] = String(ref).split('#');
  if (!sec) return null;
  let file;
  try { file = findFile(fileKey); } catch { return null; }
  if (!file) return null;
  // Matched by x.file, not x.id alone: an id is basename-scoped (`patterns#users`), and every domain owns
  // a references/ folder, so two domains can hold a same-basename file with the same id - matching id
  // alone would let a watch.json entry resolve into the WRONG domain's section. x.file (set once by
  // parse(), never reassigned by sections()' overlay merge) is always the MAINLINE file findFile just
  // resolved, whatever domain owns it and whether this section is served from a branch override or not -
  // unlike x.from, which IS the overlay path for an overridden section and would wrongly refuse a section
  // this branch is actively serving.
  const s = allSections().find((x) => x.file === file && x.id === `${key(file)}#${sec}`);
  if (!s) return null;
  // A section that is a heading and nothing else has no sentence to quote, and a bare '""' in the ask reads like a
  // bug rather than like an empty section.
  return { id: String(ref), heading: s.heading, file: shown(s.from), first: firstSentence(s.text) || '(no text yet - this section is a heading only)', hash: sectionHash(s.text) };
}

// A section in a file the DOMAIN declares notOwned - askRef's opposite number: that file carries no
// parsed sections at all (notOwnedOf excludes it from domainFiles, which is the one mechanism that
// makes the write refusal hold at every path - see set() above), so there is nothing for allSections()
// to have found. This reads the file directly, off mainline only, for QUOTING alone: nothing here is a
// write path, and a protected file is never served from a branch overlay (nothing here is allowed to
// write one - an overlay predating the notOwned declaration is the separate, already-handled orphan
// case lint and promote report on their own).
// Scoped to ONE domain, on purpose, not searched across every domain the way a bare ref otherwise is:
// the caller (docs-session-command.mts's sectionRefs) checks a watch hit's OWN domain here BEFORE any bare or
// cross-domain resolution runs, which is what keeps a hit from ever being answered by a different
// domain's same-named file once its own copy was made invisible by notOwned.
export function protectedRef(domain: string, ref: unknown) {
  if (!domains().includes(domain)) return null;
  const s = String(ref);
  const slash = s.indexOf('/');
  const first = slash < 0 ? null : s.slice(0, slash);
  // A ref qualified for a DIFFERENT domain never names this domain's protected file - only a bare ref
  // or one qualified for THIS domain does, the two spellings a watch entry's own domain uses for its
  // own section.
  if (first && domains().includes(first) && first !== domain) return null;
  const bare = first && domains().includes(first) ? s.slice(slash + 1) : s;
  const [fileKeyRaw, sec] = bare.split('#');
  if (!sec) return null;
  const fileKey = stripMd(fileKeyRaw);
  const candidates = fileKey.includes('/') ? [fileKey] : [fileKey, `references/${fileKey}`, `history/${fileKey}`];
  const rel = candidates.find((c) => matches(notOwnedOf(domain), `${c}.md`));
  if (!rel) return null;
  const file = path.join(domainDir(domain), `${rel}.md`);
  if (!fs.existsSync(file)) return null;
  const hit = parse(file, fs.readFileSync(file, 'utf8')).find((x) => x.id === `${key(file)}#${sec}`);
  if (!hit) return null;
  return {
    id: `${domain}/${rel}#${sec}`,
    heading: hit.heading,
    file: shown(file),
    first: firstSentence(hit.text) || '(no text yet - this section is a heading only)',
  };
}

function toc(fileKey: unknown): string {
  let file;
  try { file = findFile(fileKey); } catch (e) { return messageOf(e); }
  if (!file) return `no such doc file: ${fileKey}. Known: ${docFiles().map(knownKey).join(', ')}`;
  const secs = sections(file);
  if (!secs.length) return `${key(file)} has no headings (${fs.statSync(file).size} chars)`;
  return secs.map((s) => `${s.id}  ${'  '.repeat(s.level - 2)}${s.heading} (${s.chars} chars)${s.overrideOf ? (s.conflict ? ' [this branch, CONFLICT]' : ' [this branch]') : ''}`).join('\n');
}

export function show(ref: unknown): string {
  const [fileKey, sec] = String(ref).split('#');
  let file;
  try { file = findFile(fileKey); } catch (e) { return messageOf(e); }
  if (!file) return `no such doc file: ${fileKey}. Known: ${docFiles().map(knownKey).join(', ')}`;
  if (!sec) return toc(fileKey);
  const secs = sections(file);
  const hit = secs.find((s) => s.id === `${key(file)}#${sec}`) || secs.find((s) => slug(s.heading).startsWith(sec));
  if (!hit) return `no section ${sec} in ${fileKey}.\n${toc(fileKey)}`;
  const body = hit.chars > SHOW_CHARS ? `${hit.text.slice(0, SHOW_CHARS)}\n... (${hit.chars - SHOW_CHARS} more chars; open ${shown(hit.from)} for the rest)` : hit.text;
  const where = hit.overrideOf
    ? `${shown(hit.from)} (this branch's version of ${key(file)}#${hit.overrideOf}${hit.conflict ? ' - CONFLICT: mainline changed the same lines; `docs.js show ' + key(file) + '#' + hit.overrideOf + ' --conflict` shows both' : ''}${hit.orphan ? ' - mainline removed this section' : ''})`
    : `${shown(hit.from)} line ${hit.start + 1}`;
  const outgrown = outgrownFiles(hit);
  const warn = outgrown.length ? `\nOUTGROWN: ${outgrown.length} file(s) it covers changed since it was written (${outgrown.slice(0, 3).join(', ')}) - the code wins.` : '';
  return `${where}${warn}\n\n${body}`;
}

const overlayNames = (): string[] => (fs.existsSync(BRANCHES) ? fs.readdirSync(BRANCHES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []);
let SHALLOW_CACHE: boolean | undefined;
const isShallow = () => (SHALLOW_CACHE === undefined ? (SHALLOW_CACHE = git(['rev-parse', '--is-shallow-repository']) === 'true') : SHALLOW_CACHE);
const overrideFiles = (dir: string) => walkFiles(dir).filter((f) => {
  const parts = path.relative(dir, f).split(path.sep);
  return !parts.includes('.base') && !parts.includes('.conflict');
});

// Direct proof that a branch was merged: a commit in mainline's history names the branch's tip as a parent other
// than its first, so a merge commit brought it in.
const mergedInto = (tip: string) => (git(['rev-list', '--parents', '--ancestry-path', '--merges', `${tip}..HEAD`]) || '')
  .split('\n').filter(Boolean).some((row) => row.split(' ').slice(2).includes(tip));
// The proof above is not enough on its own. A branch that only caught UP with mainline sits on a mainline commit,
// and that commit becomes somebody's SECOND parent the moment another mainline ref merges the branch it sits on
// (develop released into main, the shape this repo itself uses) - so the merge commit would name a branch that
// committed nothing. A commit on a mainline ref's own first-parent chain is mainline's work, never a branch's.
// Memoised: each walk is O(commits since the fork point), and mergedBranches runs twice in one session start
// (autoPromote, then status), asking about the same few tips each time.
const FIRST_PARENT: Map<string, boolean> = new Map();
const onMainlineFirstParent = (sha: string, base: string) => {
  const k = `${sha}|${base}`;
  if (!FIRST_PARENT.has(k)) {
    FIRST_PARENT.set(k, mainlineRefs()
      .some((ref) => (git(['rev-list', '--first-parent', `${base}..${ref}`]) || '').split('\n').includes(sha)));
  }
  return FIRST_PARENT.get(k);
};

// A branch landed when its last recorded commit is part of HEAD - provided it had commits of its own - or when every
// file it changed now holds, at HEAD, the content the branch gave it (a squash or a rebase leaves no ancestor), or
// when a merge commit here names its tip.
function mergedBranches(): { name: string, branch: string, how: string }[] {
  if (!hasGit() || gitVersioned() || isShallow()) return [];
  const here = branch() || '';
  const current = safe(here);
  const out = [];
  for (const name of overlayNames()) {
    // Skip the overlay of the branch checked out here - by OWNER, not by directory name: 'feature/login' and
    // 'feature-login' share a directory, and skipping by name alone would hide the owner's landed work from
    // every session that happens to sit on the other branch.
    if (name === current && !overlayClash(path.join(BRANCHES, name), here)) continue;
    const stored = readMeta(name);
    if (!stored || !stored.head) continue;
    const tip = branchTip(stored);
    // A live branch still short of mainline can be re-measured from its ref, which replaces a snapshot taken before
    // its first commit. Once its tip IS in mainline only the snapshot can still say what the branch's own work was,
    // so there the stored numbers stand and the merge commit carries the proof instead.
    const meta = tip && tip !== stored.head && !inMainline(tip) ? metaFor(stored.branch || name, tip) : stored;
    // Both routes below that reason from the fork point stand down when it is not a commit this repo has: with a
    // base nothing can be measured against, `head !== base` means nothing and the first-parent guard cannot tell
    // mainline's own commits apart. The blob route carries its own evidence and is left alone.
    const baseOk = isCommit(meta.base);
    const ownCommits = baseOk && meta.head !== meta.base;
    const ancestor = ownCommits && meta.head !== null && isAncestor(meta.head, 'HEAD');
    const files = Object.entries(meta.files || {});
    const landed = !ancestor && files.length > 0 && files.every(([f, blob]) => (blob === '-'
      ? git(['cat-file', '-e', `HEAD:${f}`]) === null
      : (git(['rev-parse', `HEAD:${f}`]) || '').startsWith(blob)));
    // Only a snapshot the ref has outgrown needs this route: when the two agree, the ancestor check above already
    // asked about that same commit. Everything else here keeps a branch that committed nothing of its own out of
    // it: the tip must have left the RECORDED fork point, and it must not be a commit mainline itself made.
    const byMerge = !ancestor && !landed && baseOk && tip !== null && meta.base !== null && tip !== stored.head && tip !== meta.base
      && isAncestor(tip, 'HEAD') && !onMainlineFirstParent(tip, meta.base) && mergedInto(tip);
    if (ancestor || landed || byMerge) out.push({ name, branch: meta.branch || name, how: ancestor ? 'ancestor' : landed ? 'blobs' : 'merge' });
  }
  return out;
}

// promote is a read-modify-write of the mainline doc file per section, and it deletes the overlay afterwards. Two
// sessions starting on mainline at the same moment (a session start auto-promotes) can each read the file before
// either writes: one promoted section is lost AND both overlays are removed, so that branch's text is gone for
// good. One lock file per docs root, taken with O_EXCL - the loser does nothing and says so rather than racing.
// Only a lock older than LOCK_STALE_MS is broken: a promote of every override of one branch is milliseconds, so a
// minute can only mean a killed process.
const LOCK_STALE_MS = 60000;
function takeLock(): (() => void) | null {
  const file = path.join(BRANCHES, '.promote.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`, { flag: 'wx' });
      return () => { try { fs.rmSync(file, { force: true }); } catch {} };
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) return null;
      let ageMs = LOCK_STALE_MS + 1;
      try { ageMs = Date.now() - fs.statSync(file).mtimeMs; } catch {}
      if (ageMs < LOCK_STALE_MS) return null;
      try { fs.rmSync(file, { force: true }); } catch { return null; }
    }
  }
  return null;
}

function promote(name: string): PromoteResult {
  const dir = path.join(BRANCHES, safe(name));
  if (!fs.existsSync(dir)) return { error: `no doc overrides for ${name}` };
  // Both names fold onto one directory. Promoting by a name that is a live branch of its own, while the overlay
  // records a DIFFERENT branch, would fold one branch's decisions into mainline under the other's name.
  const owner = overlayOwner(dir);
  if (owner && owner !== name && branchTips().has(name)) {
    return { error: `${shown(dir)} holds ${owner}'s doc versions, not ${name}'s (both names fold onto one directory) - promote ${owner} instead` };
  }
  const release = takeLock();
  if (!release) return { results: [], removed: false, changed: false, locked: true };
  try { return promoteLocked(name, dir); } finally { release(); }
}

function promoteLocked(name: string, dir: string): PromoteResult {
  const results: (PromoteRow & { path: string })[] = [];
  let freshConflict = false;
  for (let over of overrideFiles(dir)) {
    let rel = path.relative(dir, over).split(path.sep);
    const id = path.basename((rel.pop() as string), '.md');
    // rel's own leading segment is the domain overlayParts wrote (kept in rel for the .base/.conflict
    // paths below, which mirror overlayParts' own shape); only the mainline file lives outside it.
    const [domain, ...relParts] = rel;
    let mainline = domain ? `${path.join(domainDir(domain), ...relParts)}.md` : '';
    // The segment on disk is trusted only once it names a real domain and - where the composed path already exists -
    // only once that file is one of the domain's own. A composed path that does not exist is the ordinary 'mainline
    // dropped this file' conflict below. An EXISTING file another domain owns is the dangerous case: an overlay written
    // before domains, or one whose file has since moved to another domain, would fold into that unrelated file and the
    // overlay holding the only other copy would then be deleted. One case is fixed automatically: NO domain segment at
    // all, since 'architecture' was the only domain the engine wrote before domains existed, so the whole rel IS the
    // old relKey. Anything else is reported, never guessed.
    let stranded = !domain || !mainline || !domains().includes(domain)
      || (fs.existsSync(mainline) && !domainFiles(domain).includes(mainline));
    // the map's home that holds the file - its own home first: architecture/ until the awareness move, awareness/ after it
    const legacyOf = (d: string) => `${path.join(domainDir(d), ...rel)}.md`;
    const home = stranded && [mapDomain(), ...MAP_DOMAINS].find((d) => domains().includes(d) && domainFiles(d).includes(legacyOf(d)));
    if (home) {
      const legacy = legacyOf(home);
      // The rescue moves the FILES onto the domain-qualified shape, not just the `mainline` pointer: a
      // marker later written under the legacy rel would sit where writeInPlace never looks (it always
      // builds a marker path from overlayParts, domain-qualified), so a migrated overlay's own
      // conflict could never be resolved the documented way. Moving the override, its .base twin and
      // any .conflict twin already on disk onto `<home>/` first means every line below - base
      // read, marker path, post-fold cleanup - runs over one spelling, the same as an overlay this
      // version wrote itself.
      const migrate = (root: string) => {
        const from = path.join(root, ...rel, `${id}.md`);
        const to = path.join(root, home, ...rel, `${id}.md`);
        if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
        return to;
      };
      over = migrate(dir);
      migrate(path.join(dir, '.base'));
      migrate(path.join(dir, '.conflict'));
      rel = [home, ...rel];
      mainline = legacy;
      stranded = false;
    }
    const label = stranded ? [...rel, id].join('/') : `${path.basename(mainline, '.md')}#${id}`;
    const marker = path.join(dir, '.conflict', ...rel, `${id}.md`);
    // A standing conflict is flagged with a marker holding mainline's text at THIS moment - not to compare
    // against later (any set of the section on mainline resolves it, whatever it says), just for reference.
    // Only a marker that did not already exist counts toward whether this run changed anything.
    const flagConflict = (why: string, mainlineText: string) => {
      if (!fs.existsSync(marker)) freshConflict = true;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, `${stripStamp(mainlineText || '')}\n`);
      results.push({ id: label, result: 'conflict', why, path: over });
    };
    if (stranded) {
      // A fourth, distinguishable cause: the domain and the file both still exist, but the domain has
      // since declared the file notOwned - none of the other three causes' shared advice ('move the text
      // under the right domain by hand, then promote again') can ever apply, because promoting again
      // hits this same check forever. Reported on its own, with advice that can actually be followed.
      const orphan = notOwnedOverride(dir, over);
      flagConflict(orphan
        ? `${orphan.target} is declared notOwned by ${orphan.domain}/watch.json - this override will never be folded automatically, however many times promote runs; recover its text by hand from ${shown(over)} and hand it to whatever now owns ${orphan.target}, then 'docs.js prune ${name}' once you no longer need this branch's copy`
        : 'its overlay path does not resolve to a file any domain in this install owns - an overlay from before domains existed with no matching architecture file, one whose domain moved, or one nested deeper than a domain keeps its own files; nothing was folded or removed - move the text under the right domain by hand, then promote again', '');
      continue;
    }
    // No marker here: a missing doc file is a conflict `set` can never match (there is no file to write the
    // section into), so a marker for it could only ever be cleared by prune - which drops the whole branch,
    // including any of its other, perfectly fine overrides. It stays a plain, always-reported conflict.
    if (!fs.existsSync(mainline)) { results.push({ id: label, result: 'conflict', why: 'mainline has no such doc file', path: over }); continue; }
    const raw = fs.readFileSync(mainline, 'utf8');
    const hit = parse(mainline, raw).find((s) => s.id === label);
    const base = safeRead(path.join(dir, '.base', ...rel, `${id}.md`));
    const mine = fs.readFileSync(over, 'utf8');
    const covers = (t: unknown) => globList((COVERS.exec(norm(t).split('\n').slice(0, 10).join('\n')) || [])[1] || '');
    const restamp = (t: unknown) => withStamp(t, captureStamp(covers(t)));
    if (!hit) {
      if (norm(base)) { flagConflict('mainline removed this section', ''); continue; }
      fs.writeFileSync(mainline, `${norm(raw)}\n\n${norm(restamp(mine))}\n`);
      results.push({ id: label, result: 'added', path: over });
      continue;
    }
    // An empty base with mainline HOLDING the id means some other branch's own promote already added it (this
    // override's base was captured before that landed) - the same text is a no-op merge, different text is a
    // second, independent decision for the same id and is never silently taken as the winner.
    if (!norm(base)) {
      if (stripStamp(hit.text) !== stripStamp(mine)) { flagConflict('both added this section', hit.text); continue; }
      fs.writeFileSync(mainline, spliceSection(raw.split('\n'), hit, norm(restamp(mine))).join('\n'));
      results.push({ id: label, result: 'merged', path: over });
      continue;
    }
    const m = merge3(stripStamp(hit.text), stripStamp(base), stripStamp(mine), name);
    if (m.error || m.conflicts) { flagConflict(m.error || 'both sides changed the same lines', hit.text); continue; }
    fs.writeFileSync(mainline, spliceSection(raw.split('\n'), hit, norm(restamp(m.text))).join('\n'));
    results.push({ id: label, result: 'merged', path: over });
  }
  for (const r of results.filter((x) => x.result !== 'conflict')) {
    fs.rmSync(r.path, { force: true });
    fs.rmSync(path.join(dir, '.base', path.relative(dir, r.path)), { force: true });
    fs.rmSync(path.join(dir, '.conflict', path.relative(dir, r.path)), { force: true });
  }
  const removed = overrideFiles(dir).length === 0;
  if (removed) fs.rmSync(dir, { recursive: true, force: true });
  const changed = results.some((x) => x.result !== 'conflict') || freshConflict;
  if (changed) {
    try { fs.appendFileSync(path.join(BRANCHES, 'promoted.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), branch: safe(name), results: results.map(({ id, result }) => ({ id, result })) })}\n`); } catch {}
  }
  return { results: results.map(({ id, result, why }) => ({ id, result, why })), removed, changed };
}

export function autoPromote(): ({ branch: string, how: string } & PromoteOk)[] {
  const b = branch();
  if (!b || !isMainline(b) || gitVersioned()) return [];
  // By the branch the overlay records, never by its directory name: the two differ whenever the name was folded
  // (any slash), and only the recorded one passes promote's own owner check. An overlay a promote refuses -
  // removed since mergedBranches listed it (another session's start promoted it), or kept under a folder its recorded
  // branch no longer names - folds nothing here and yields no row.
  return mergedBranches().flatMap((m) => {
    const p = promote(m.branch);
    return p.error === undefined ? [{ branch: m.branch, how: m.how, ...p }] : [];
  });
}

// The overlays no promote will ever pick up by itself, in one pass over the branches (mergedBranches is the
// expensive part and is asked once):
//   deleted   - the branch is gone and nothing proved it merged; only the user knows which it was.
//   onMainline - the branch is alive and its tip already sits in mainline with no proof it landed. A branch that
//     merely caught up looks exactly like one whose sections were written before its first commit and was then
//     fast-forwarded in, so the engine cannot choose - but saying nothing leaves the second kind stranded in
//     silence. A branch still sitting ON its own fork point is not either of those: it has committed nothing, so
//     nothing of it can have landed, and inviting a promote there would publish an unfinished decision.
function unpromotable(): { deleted: string[], onMainline: string[] } {
  if (!hasGit() || gitVersioned()) return { deleted: [], onMainline: [] };
  const live = liveBranches();
  const current = safe(branch() || '');
  const merged = new Set(mergedBranches().map((m) => m.name));
  const rest = overlayNames().filter((n) => n !== current && !merged.has(n));
  // Only a session ON mainline can act on the second list, and only there is HEAD the ref to ask - which is also
  // the question mergedBranches just asked about most of these tips, so the answer is usually already paid for.
  const here = !isMainline(branch()) ? [] : rest.filter((n) => live.has(n))
    .filter((n) => { const m = readMeta(n); const t = branchTip(m); return Boolean(t) && t !== (m as Meta).base && isAncestor((t as string), 'HEAD'); });
  return { deleted: rest.filter((n) => !live.has(n)), onMainline: here };
}
export const deletedUnmerged = () => unpromotable().deleted;

// The newest mtime of any file under a directory - a fallback clock for an overlay whose BASE.json cannot
// say when it was last touched (missing, unreadable, or written before 'updated' existed).
function newestFileMs(dir: string) {
  let max = fs.statSync(dir).mtimeMs;
  const walk = (d: string) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else max = Math.max(max, fs.statSync(p).mtimeMs);
    }
  };
  walk(dir);
  return max;
}

function prune(name?: string): string[] {
  if (name) {
    const dir = path.join(BRANCHES, safe(name));
    if (!fs.existsSync(dir)) return [];
    fs.rmSync(dir, { recursive: true, force: true });
    return [safe(name)];
  }
  // The sweep keeps an overlay while mergedBranches() still names it, which is what stops it dropping a decision a
  // promote could still fold in. Under git versioning that list is empty by design, so the guard would be half
  // gone and a merged, never-promoted overlay would be deleted with its text: the whole machinery stands down
  // here too, and `prune <branch>` above stays the way to drop one by name.
  if (!hasGit() || gitVersioned()) return [];
  const live = liveBranches();
  const merged = new Set(mergedBranches().map((m) => m.name));
  const dropped = [];
  for (const n of overlayNames()) {
    if (live.has(n) || merged.has(n)) continue;
    const dir = path.join(BRANCHES, n);
    const meta = readMeta(n);
    const updatedMs = meta && meta.updated ? Date.parse(meta.updated) : NaN;
    const ageMs = Date.now() - (Number.isFinite(updatedMs) ? updatedMs : newestFileMs(dir));
    if (ageMs < ORPHAN_OVERLAY_DAYS * DAY_MS) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    dropped.push(n);
  }
  return dropped;
}

export function status() {
  const b = branch();
  const gitRepo = hasGit();
  const view = overlayDir() ? docFiles().flatMap((f) => sections(f).filter((s) => s.overrideOf)) : [];
  const stuck = unpromotable();
  // Overlays that nothing can reach any more: the install moved to git versioning - the setting was answered, or a
  // previously ignored docs root was committed - and every branch version under .branches/ became unreadable and
  // unpromotable at once.
  const stranded = gitRepo && gitVersioned() ? overlayNames() : [];
  // Which branch the directory this one would use actually belongs to, when it is not this branch (safe() folds
  // 'feature/login' and 'feature-login' together). Non-null means this session reads mainline and writes nothing.
  const clash = b && gitRepo && !gitVersioned() && !isMainline(b) && overlayClash(path.join(BRANCHES, safe(b)), b)
    ? overlayOwner(path.join(BRANCHES, safe(b))) : null;
  const declared = declaredVersioning();
  // The mode NAMES its source: 'declared by <the key that answered>' is a decision someone made at install time,
  // the bare form is this engine reading git because nobody has been asked yet. The two leading words are the
  // contract other readers key on. The bare forms state keptOutOfGit()'s answer, not 'committed': a fresh project
  // with no docs yet reads 'git' too, and calling its absent docs committed would be false.
  const gitLine = declared ? `git (declared by ${declared.key} - git versions the docs per branch; no branch overlay)`
    : 'git (docs are not kept out of git - git versions them per branch)';
  const overlayLine = declared ? `overlay (declared by ${declared.key} - branch versions live in .branches/)`
    : 'overlay (docs are kept out of git - branch versions live in .branches/)';
  return {
    // The third pillar - the end-of-session watch check - compares the tree against a git snapshot, so without a
    // repo it can never fire, and only this line can say so.
    mode: !gitRepo ? 'no git (docs written in place; the end-of-session check cannot see what changed)' : gitVersioned() ? gitLine : overlayLine,
    versioning: gitRepo ? docsMode() : 'none',
    declared: declared ? declared.mode : null,
    declaredBy: declared ? declared.key : null,
    docsTracked: gitRepo && tracked(),
    mismatch: versioningMismatch(),
    branch: b || (gitRepo && git(['rev-parse', 'HEAD']) ? 'detached HEAD' : 'no branch'),
    detached: Boolean(gitRepo && !b && git(['rev-parse', 'HEAD'])),
    mainline: isMainline(b),
    overrides: view.map((s) => s.id),
    conflicts: view.filter((s) => s.conflict).map((s) => s.id),
    orphans: view.filter((s) => s.orphan).map((s) => s.id),
    outgrown: STALE().filter((r) => r.reason === 'covered-files-changed').length,
    addedSince: STALE().filter((r) => r.reason === 'no-covers-new-files').map((r) => r.s.id),
    orientation: orientationState(),
    deletedUnmerged: stuck.deleted,
    liveOnMainline: stuck.onMainline,
    shallow: gitRepo && isShallow(),
    legacyDelta: MAP_DOMAINS.some((d) => fs.existsSync(path.join(DOCS_ROOT, d, 'BRANCH-DELTA.md'))),
    stranded,
    clash,
  };
}

// The two breakages that make a doc untrustworthy to read - merge conflict markers and a duplicate id - and nothing else:
// lint's own wording for each, one read and one parse per file. The SessionStart block reads this, never the whole lint,
// which re-parsed every doc per watch id (audit 2026-10-08).
export function integrity(): string[] {
  const problems = [];
  for (const f of docFiles()) {
    let raw;
    try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (/^(<{7}|>{7})( |$)/m.test(raw)) problems.push(`merge conflict markers in ${relKey(f)} - resolve them before any reader trusts this file`);
    const seen = new Map();
    for (const s of parse(f, raw)) {
      if (!s.declaredId) continue;
      if (seen.has(s.declaredId)) problems.push(`duplicate id ${key(f)}#${s.declaredId} (lines ${seen.get(s.declaredId) + 1} and ${s.start + 1})`);
      else seen.set(s.declaredId, s.start);
    }
  }
  return problems;
}

// A domain (a top-level folder under the docs root) limits every row to that domain: a capture told to fix its PROBLEM
// lines before its report could never meet that while another domain's row printed on every run. No domain keeps the
// whole-root answer. `part` splits the domain the map shares with the run book for the same reason: 'map' keeps the map's
// files (isMapFile), the ORIENTATION rows and the watch rows of 'architecture: ' entries - and the map's domain's newModule,
// which only the architecture part writes - 'no-map' every other row; a watch row naming no entry (a file that is not
// JSON, a top-level key) prints under both.
export function lint(domain?: string | undefined, { part = null }: { part?: string | null } = {}): { problems: string[], notes: string[] } {
  const problems: string[] = [];
  const notes: string[] = [];
  if (domain && !domains().includes(domain)) return { problems: [`no domain '${domain}' under the docs root (domains: ${domains().join(', ') || 'none'})`], notes };
  const inScope = (d: string) => !domain || d === domain;
  const side = (isMap: boolean) => !part || (part === 'map') === isMap;
  const mtime = (p: string) => { try { return fs.statSync(p).mtimeMs; } catch { return NaN; } };
  const mapAt = mtime(path.join(DOCS, mapNames(mapDomain()).map));
  const sameWritePass = (f: string) => Math.abs(mtime(f) - mapAt) <= WRITE_PASS_MS;
  for (const f of docFiles()) {
    if (!inScope(fileDomain(f)) || !side(isMapFile(f))) continue;
    const raw = fs.readFileSync(f, 'utf8');
    if (/^(<{7}|>{7})( |$)/m.test(raw)) problems.push(`merge conflict markers in ${relKey(f)} - resolve them before any reader trusts this file`);
    const hist = isHistory(f);
    const seen = new Map();
    const secs = parse(f, raw);
    for (const s of secs) {
      if (!s.declaredId) problems.push(`section without an id: ${relKey(f)} '${s.heading}' - run docs.js seed-ids`);
      else if (seen.has(s.declaredId)) problems.push(`duplicate id ${key(f)}#${s.declaredId} (lines ${seen.get(s.declaredId) + 1} and ${s.start + 1})`);
      else seen.set(s.declaredId, s.start);
      if (!hist && s.ownChars > MAX_SECTION_CHARS) {
        // The map's Known ceilings is a register the build closes append rows to and the capture carries row for row
        // (doc-shapes.md): no run may split it, so the cap would be a PROBLEM row nothing can close (audit 2026-10-20
        // C27, add5a91e / ce3fd60a: 7,858 then 10,171 chars, red on every capture). Its size stays visible as a note.
        if (s.declaredId === KNOWN_CEILINGS && isMapFile(f) && MAP_KEYS.includes(relKey(f))) notes.push(`${key(f)}#${KNOWN_CEILINGS} is ${s.ownChars} chars (a row register: carried row for row, exempt from the ${MAX_SECTION_CHARS} cap; 'docs.js ceilings --prune' moves its closed rows to history)`);
        else problems.push(`oversized section (${s.ownChars} chars, cap ${MAX_SECTION_CHARS}): ${key(f)}#${s.declaredId || slug(s.heading)} - split it`);
      }
    }
    // A file the architecture capture wrote in its latest pass (its `Captured:` stamp, written within WRITE_PASS_MS of the
    // map) owes `covers` lines by its shape, so a rewrite that dropped them is a PROBLEM that run can fix; a file it did
    // not touch, a human-authored one or another domain's keeps the note, since the capture may not rewrite it (audit
    // 2026-10-20 C27, 29e4002f: five rewritten reference files closed on the note alone).
    if (!hist && secs.length && !COVERLESS_DOMAINS.has(fileDomain(f)) && !secs.some((s) => s.covers.length)) {
      if (isMapFile(f) && CAPTURE_STAMP.test(raw.slice(0, HEAD_SNIFF_CHARS)) && sameWritePass(f)) problems.push(`no section declares covers: ${relKey(f)} - the capture's shape gives every section a <!-- covers: --> line`);
      else notes.push(`no section declares covers: ${relKey(f)}`);
    }
  }
  // The ORIENTATION block is the map's own file (BLOCK_FILE, at the map's home), so another domain's scope never reads it.
  if (inScope(mapDomain()) && side(true)) {
    const name = path.basename(BLOCK_FILE);
    if (fs.existsSync(BLOCK_FILE)) {
      const bytes = fs.statSync(BLOCK_FILE).size;
      if (bytes > BLOCK_BYTES) problems.push(`${name} is ${bytes} bytes, cap ${BLOCK_BYTES} - every session pays for it`);
      for (const p of verifyBlock()) problems.push(`${name} ${p}`);
      const footer = fs.readFileSync(BLOCK_FILE, 'utf8').split('\n').filter((l) => HOOK_FOOTER.test(l)).length;
      if (footer) notes.push(`${name} repeats ${footer} line(s) of the session hook's own footer - delete them, the hook adds them`);
      if (orientationState() === 'provisional') notes.push(`${name} is provisional - a first-look scan the architecture capture replaces`);
    } else notes.push(`no ${name}: sessions start with no map`);
  }
  const w = loadWatch();
  // a bad entry is named by its index (watch[i]); its own kind says whose it is
  const rawEntries = (() => {
    if (domain === undefined) return [];
    try { const j = JSON.parse(fs.readFileSync(path.join(domainDir(domain), 'watch.json'), 'utf8')); return Array.isArray(j && j.watch) ? j.watch : []; }
    catch { return []; }
  })();
  const archKind = (k: unknown) => typeof k === 'string' && k.startsWith('architecture: ');
  const entryRow = (p: string) => { const m = /watch\[(\d+)\]/.exec(p); return !m || !part || side(archKind((rawEntries[Number(m[1])] || {}).kind)); };
  problems.push(...(domain ? watchOf(domain).problems.filter(entryRow) : w.problems));
  // Resolved through ALL THREE attempts the session hook makes (docs-session-command.mts resolveHit), in its order,
  // because lint is the arbiter three shipped skills tell an agent to obey: a PROBLEM line here gets a
  // watch entry edited or deleted, so an entry the hook resolves and lint calls missing instructs the repair
  // of correct configuration and silently ends the finish ask for that section.
  //   protectedRef(e.domain, id) - askRef can never see a section of a file the entry's OWN domain declares
  //     notOwned (that file is excluded from domainFiles, which is what makes the write refusal hold), so a
  //     watch entry naming one - the intended shape for a decisions domain - resolves only here.
  //   askRef(id) - the bare spelling, resolved the same way every reader does, through parseRef, rather
  //     than a bare-id Set membership check that would false-flag a qualified entry as missing.
  //   askRef(`${e.domain}/${id}`) - the domain-qualified fallback. A bare 'patterns#orders' is what every
  //     watch.json written before domains existed holds, and it turns AMBIGUOUS (parseRef throws, askRef
  //     catches and returns null) the moment a second domain owns a references/patterns.md of its own -
  //     which is ordinary, since every domain owns a references/ folder. The entry's own domain is what
  //     disambiguates it, exactly as it does at the hook.
  for (const e of [...w.watch, ...w.newModule.map((nm) => ({ kind: 'newModule', sections: nm.sections, domain: nm.domain }))]) {
    if (!inScope(e.domain) || !side(e.kind === 'newModule' ? e.domain === mapDomain() : archKind(e.kind))) continue;
    for (const id of e.sections) {
      if (protectedRef(e.domain, id) || askRef(id) || askRef(`${e.domain}/${id}`)) continue;
      problems.push(`${e.domain}/watch.json '${e.kind}' names a section that does not exist: ${id}`);
    }
  }
  const dir = overlayDir();
  if (dir) {
    // Declaring a file notOwned while this branch already overrides a section of it orphans that override
    // silently otherwise: the file drops out of domainFiles, so show/status/lint all go quiet about it and
    // nothing on this branch says the text left the corpus. A note, not a problem - nothing is broken or
    // lost, promote's own refusal (with working advice) is what actually stops the fold.
    for (const over of overrideFiles(dir)) {
      const orphan = notOwnedOverride(dir, over);
      if (orphan && inScope(orphan.domain)) notes.push(`this branch overrides a section of ${orphan.target}, which ${orphan.domain}/watch.json now declares notOwned - it will never fold; recover it by hand from ${shown(over)}`);
    }
    // Scoped, the overlay view is read from that domain's files only - the view status() builds over all of them.
    const view = domain ? domainFiles(domain).filter((f) => side(isMapFile(f))).flatMap((f) => sections(f).filter((s) => s.overrideOf)) : null;
    const st = view ? { conflicts: view.filter((s) => s.conflict).map((s) => s.id), orphans: view.filter((s) => s.orphan).map((s) => s.id) } : status();
    for (const id of st.conflicts) problems.push(`this branch's version of ${id} conflicts with mainline's newer text - docs.js show ${id} --conflict`);
    for (const id of st.orphans) problems.push(`this branch overrides ${id}, which mainline removed`);
  }
  return { problems, notes };
}

// `onFile(file, n)` hears each file it rewrote (audit 2026-10-11, session d9035363: the CLI printed only a total, so
// the usage analyzer could not name the 13 ids it wrote into two files).
function seedIds(onFile: (file: string, count: number) => void = () => {}): number {
  let added = 0;
  for (const f of docFiles()) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    const used = new Set(parse(f, lines.join('\n')).map((s) => s.declaredId).filter(Boolean));
    const out = [];
    const inFence = fencer();
    let here = 0;
    for (let i = 0; i < lines.length; i++) {
      out.push(lines[i]);
      if (inFence(lines[i] as string)) continue;
      const m = (/^(#{2,4})\s+(.+?)\s*$/.exec(lines[i] as string) as [string, string, string] | null);
      if (!m || ID.test(metaUnder(lines, i))) continue;
      const baseId = slug(m[2].replace(/[`*]/g, '')) || 'section';
      let id = baseId;
      for (let n = 2; used.has(id); n++) id = `${baseId}-${n}`;
      used.add(id);
      out.push(`<!-- id: ${id} -->`);
      here++;
    }
    if (here) { fs.writeFileSync(f, out.join('\n')); onFile(f, here); }
    added += here;
  }
  return added;
}

const WATCH_ROOTS = ['src', 'tests'];
// One domain's own watch.json - sourceRoots, watch[] of {kind, globs, sections}, newModule and notOwned,
// exactly the shape every shipped watch.json already uses. A sections entry may be bare or
// domain-qualified; both are resolved by the reader (askRef, via parseRef) rather than here, so nothing
// about this shape changes for an existing file.
// watchOf is exported, and so is unowned (one of its own arrays) - loadWatch is exported too, and while it
// builds a fresh outer object, the watch/newModule entries inside it are the very same nested objects this
// cache holds. Whatever any of them hand back IS the cached value, not a view of it, so a caller that
// sorts, pushes or splices into it would corrupt every later read of this domain for the rest of the
// process - including the notOwned refusal above. Frozen once here, at cache-write time rather than once
// per read, so a mutation attempt throws instead of landing, without paying an allocation on every
// domainFiles/notOwnedOf call the way a copy-per-read would - the cache above exists precisely to keep
// that call cheap. Generic over the shape rather than naming sourceRoots/watch/newModule/notOwned one by
// one, so it keeps covering every field without needing a matching edit here when one is added.
const deepFreeze = <T,>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.values(v).forEach(deepFreeze);
  }
  return v;
};
export function watchOf(domain: string): DomainWatch {
  if (!WATCH_CACHE) WATCH_CACHE = new Map();
  if (WATCH_CACHE.has(domain)) return (WATCH_CACHE.get(domain) as DomainWatch);
  const result = deepFreeze(watchOfUncached(domain));
  WATCH_CACHE.set(domain, result);
  return result;
}
function watchOfUncached(domain: string): DomainWatch {
  // sourceRoots empty, not WATCH_ROOTS: a domain that declares none contributes none. The default belongs to
  // the UNION in loadWatch (nothing declared anywhere -> WATCH_ROOTS), and having it here as well made a
  // domain's silence widen every other domain's declaration - the shipped `{}` watch.json, documented as
  // declaring nothing, turned a project whose source root is 'app' into 'app,src,tests', so the first-change
  // gate held changes under src/ and tests/ that no domain documents and `where` had nothing to hand over.
  // A single-domain install is unchanged: its empty union still falls back to WATCH_ROOTS.
  const empty: Omit<DomainWatch, 'problems' | 'missing'> = { sourceRoots: [], watch: [], newModule: null, notOwned: [], recomputed: false };
  const file = path.join(domainDir(domain), 'watch.json');
  if (!fs.existsSync(file)) return { ...empty, problems: [], missing: true };
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { ...empty, problems: [`${domain}/watch.json is not valid JSON: ${messageOf(e)}`] }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ...empty, problems: [`${domain}/watch.json must be an object with sourceRoots, watch, newModule and notOwned`] };
  const problems = [];
  const strings = (v: unknown, what: string, required?: boolean): string[] | null => {
    if (v === undefined) { if (required) problems.push(`${domain}/watch.json ${what} is missing`); return null; }
    if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !x)) { problems.push(`${domain}/watch.json ${what} must be a non-empty list of strings`); return null; }
    return v;
  };
  const sourceRoots = (strings(j.sourceRoots, 'sourceRoots') || []).map((r) => r.replace(/\/+$/, ''));
  const watch: WatchEntry[] = [];
  if (j.watch !== undefined && !Array.isArray(j.watch)) problems.push(`${domain}/watch.json watch must be a list`);
  for (const [i, e] of (Array.isArray(j.watch) ? j.watch : []).entries()) {
    const globs = strings(e && e.globs, `watch[${i}].globs`, true);
    const secs = strings(e && e.sections, `watch[${i}].sections`, true);
    if (globs && secs) watch.push({ kind: typeof e.kind === 'string' && e.kind ? e.kind : `watch[${i}]`, globs, sections: secs, domain });
  }
  let newModule: NewModuleEntry | null = null;
  if (j.newModule !== undefined) {
    const globs = strings(j.newModule && j.newModule.globs, 'newModule.globs', true);
    const secs = strings(j.newModule && j.newModule.sections, 'newModule.sections', true);
    if (globs && secs) newModule = { globs: globs.map((g) => (g.endsWith('/') ? g : `${g}/`)), sections: secs, domain };
  }
  let notOwned: string[] = [];
  if (j.notOwned !== undefined) {
    if (!Array.isArray(j.notOwned) || j.notOwned.some((x: unknown) => typeof x !== 'string' || !x)) problems.push(`${domain}/watch.json notOwned must be a list of strings`);
    else notOwned = j.notOwned;
  }
  // A RECOMPUTED domain (quality/: a capture rewrites it whole from the code) is watched like any other, but its text
  // is never a branch's to keep apart, never a vote on how the docs are versioned and never a durable section's rival
  // (the docs-watch-every-domain spec of 2026-10-27, D1). Anything but a boolean reads as false - today's behaviour.
  if (j.recomputed !== undefined && typeof j.recomputed !== 'boolean') problems.push(`${domain}/watch.json recomputed must be true or false`);
  return { sourceRoots, watch, newModule, notOwned, recomputed: j.recomputed === true, problems };
}
export const recomputed = (domain: string | null | undefined) => Boolean(domain) && watchOf(domain as string).recomputed === true;
// The domains whose text is written to last: every domain but a recomputed one.
export const durableDomains = () => domains().filter((d) => !recomputed(d));
// Whether a section ref names a recomputed domain's file; a ref nothing resolves is not one.
export const refRecomputed = (ref: unknown) => { try { return recomputed(parseRef(ref).domain); } catch { return false; } };

// The ONE writer of model-written watch entries (D2): a part of a capture replaces only the entries in its SCOPE - the
// union of `kinds` (a kind prefix), `kind` (an exact kind) and `doc` (every section ref in that doc) - so a second
// writer's entries and a hand-added one keep their place. Every stdin entry must fall in the scope by its own kind.
// `seed` adds each top-level key the file lacks and never changes one it holds - but a key `own` names, which the
// caller owns (the architecture part's sourceRoots and newModule in the domain it shares), is replaced by the seed's.
// Returns { error } and writes nothing, or { kept, replaced, added, file }.
export function watchMerge(domain: string | undefined, input: string, { kinds = [], kind = [], doc = [], seed = null, own = [] }: { kinds?: string[], kind?: string[], doc?: string[], seed?: string | null, own?: string[] } = {}): { error?: string, kept?: number, replaced?: number, added?: number, file?: string } {
  if (domain === undefined || !/^[A-Za-z0-9][\w-]*$/.test(domain) || RESERVED_DOMAIN_NAMES.has(domain)) return { error: `not a domain name: ${JSON.stringify(domain)}` };
  if (!kinds.length && !kind.length && !doc.length) return { error: 'name the scope: --kinds <prefix>..., --kind <exact>... or --doc <DOC>' };
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
  if (own.some((k) => k === 'watch' || UNSAFE.has(k))) return { error: '--own may not name watch: the entries come on stdin' };
  let seeded = null;
  if (seed !== null) {
    try { seeded = JSON.parse(seed); } catch (e) { return { error: `--seed is not valid JSON: ${messageOf(e)}` }; }
    if (!seeded || typeof seeded !== 'object' || Array.isArray(seeded)) return { error: '--seed must be a JSON object' };
    if (Object.keys(seeded).some((k) => k === 'watch' || UNSAFE.has(k))) return { error: '--seed may not name watch: the entries come on stdin' };
  }
  let entries;
  try { entries = JSON.parse(input); } catch (e) { return { error: `stdin is not valid JSON: ${messageOf(e)}` }; }
  if (!Array.isArray(entries)) return { error: 'stdin must be a JSON array of watch entries' };
  const strings = (v: unknown) => Array.isArray(v) && v.length && v.every((x) => typeof x === 'string' && x);
  const byKind = (e: { kind: string }) => typeof e.kind === 'string' && (kinds.some((p) => e.kind.startsWith(p)) || kind.includes(e.kind));
  const docOf = (ref: unknown) => (String(ref).split('#')[0] as string).replace(/\.md$/, '');
  // A --doc merge takes in an older capture's free-text entries for that doc ONCE: the doc goes into `docAdopted`, and a
  // later merge leaves every entry outside its kinds alone, a hand-added one included (R082).
  let adopting = doc;
  const byDoc = (e: { sections: string[] }) => adopting.length > 0 && strings(e.sections) && e.sections.every((r) => adopting.some((d) => docOf(r) === d || docOf(r) === `${domain}/${d}`));
  for (const [i, e] of entries.entries()) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || !strings(e.globs) || !strings(e.sections)) return { error: `stdin entry ${i} needs a kind, a non-empty globs list and a non-empty sections list` };
    if (!byKind(e)) return { error: `stdin entry ${i} (${JSON.stringify(e.kind)}) is outside the scope this merge names - nothing written` };
  }
  const file = path.join(domainDir(domain), 'watch.json');
  let j: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { error: `${domain}/watch.json is not valid JSON (${messageOf(e)}) - fix it by hand; nothing written` }; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { error: `${domain}/watch.json is not an object - fix it by hand; nothing written` };
    if (j.watch !== undefined && !Array.isArray(j.watch)) return { error: `${domain}/watch.json watch is not a list - fix it by hand; nothing written` };
  }
  // No prototype: a file's own `__proto__` key stays a key it holds, never a setter call.
  const out = Object.create(null);
  for (const [k, v] of Object.entries(seeded || {})) if (!Object.prototype.hasOwnProperty.call(j, k)) out[k] = v;
  for (const [k, v] of Object.entries(j)) out[k] = v;
  for (const k of own) if (seeded && Object.prototype.hasOwnProperty.call(seeded, k)) out[k] = seeded[k];
  const adopted = Array.isArray(j.docAdopted) ? j.docAdopted.filter((d) => typeof d === 'string') : [];
  adopting = doc.filter((d) => !adopted.includes(d));
  if (doc.length) out.docAdopted = [...new Set([...adopted, ...doc])];
  const list = Array.isArray(j.watch) ? j.watch : [];
  const merged = [];
  let replaced = 0;
  for (const e of list) {
    if (e && typeof e === 'object' && (byKind(e) || byDoc(e))) {
      if (!replaced++) merged.push(...entries);
      continue;
    }
    merged.push(e);
  }
  if (!replaced) merged.push(...entries);
  out.watch = merged;
  const text = `${JSON.stringify(out, null, 2)}\n`;
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
    const tmp = `${file}.tmp-${process.pid}`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      return { error: `cannot write ${domain}/watch.json: ${messageOf(e)}` };
    }
    resetDomains();
  } else {
    // The same entries still mark a capture that ran: the close skips a recomputed hit the capture saw by this file's
    // time (docs-session-command.mts captureSaw), and a recompute that changed nothing saw the change all the same (final review I1).
    try { const now = new Date(); fs.utimesSync(file, now, now); } catch {}
  }
  return { kept: list.length - replaced, replaced, added: entries.length, file };
}
// The declared notOwned list, exactly as that domain's own watch.json states it - no default folded
// in, so a caller that wants the whole effective list (domainFiles, set) goes through notOwnedOf below.
export const unowned = (domain: string) => watchOf(domain).notOwned;
// The orientation block is the map's own generated, byte-capped file (see BLOCK_FILE/BLOCK_BYTES in
// lint) - unowned by the write path whatever that domain's watch.json says, so no existing watch.json
// needs a notOwned entry added for it. Folded into the SAME glob-matching mechanism a domain's own
// declared list extends, rather than a second hardcoded filename check beside it.
// Narrower than the pre-domain skip this replaces: that one excluded any file literally named
// ORIENTATION.md (the legacy name), in every domain and in references/ or history/ too. A bare glob only matches at a
// domain's own root (see the glob semantics above findFile), so this now shields architecture's real
// BLOCK_FILE alone. Since the awareness move (2026-10-29) the block sits in awareness/ under its own name, beside two
// files the stack writes once and never sections - the agents inventory and the user's own USER-AWARENESS.md; the
// architecture default stays for an install not yet moved.
const NOT_OWNED_DEFAULTS: Record<string, string[]> = { architecture: ['ORIENTATION.md'] /* the legacy home */, awareness: ['AGENTS-AWARENESS.md', 'ARCHITECTURE-ORIENTATION-AWARENESS.md', 'USER-AWARENESS.md'] };
export const notOwnedOf = (domain: string) => (NOT_OWNED_DEFAULTS[domain] ? [...new Set([...NOT_OWNED_DEFAULTS[domain], ...unowned(domain)])] : unowned(domain));
// A bare ref (no <domain>/ prefix) to a notOwned file resolves no domain at all: parseRef's own domain
// search runs over domainFiles, which has already excluded the file, so 'no such doc file' is what a bare
// spelling gets today even though the domain-qualified spelling of the SAME file gets the true refusal.
// Checked across every domain's notOwnedOf, in the layouts domainFiles itself reads a file under (root,
// references/, history/) when fileKey names no subfolder of its own. fileKey arrives exactly as set()
// split it off the ref - '.md' and all when the caller typed it - so it is stripped with the same stripMd
// parseRef uses before a '.md' is appended back on below; without that, 'NOTES.md' built the candidate
// 'NOTES.md.md', which never matches the declared 'NOTES.md'.
// The file must also EXIST - the same check protectedRef makes, for the same reason. A notOwned list
// is a GLOB list, and a domain is free to declare a catch-all: `decisions/watch.json` ships
// `notOwned: ["**.md"]`, because ADR filenames are unbounded and a name-by-name list goes stale. A
// glob that broad matches any name at all, so without this check every bare ref that resolved no
// domain - a typo of a real doc, a file that was never written - came back 'is maintained by another
// skill' instead of 'no such doc file', from the FIRST domain whose glob happened to match. Measured
// on a temp project: with a decisions domain present, `set ARCHITECTUR#modules` (one letter short of a
// real doc) reported the doc protected while `show` on the same name reported it missing - two answers
// to one question, and the wrong one tells an agent to stop rather than retry the spelling. The
// domain-QUALIFIED spelling deliberately keeps claiming a file that does not exist (set's first
// branch): there the caller named the protected domain itself, so 'this engine does not write it' is
// the true answer to 'create an ADR here', not a diagnosis of a missing file.
function notOwnedMatch(fileKey: unknown) {
  const stripped = stripMd(fileKey);
  const candidates = stripped.includes('/') ? [stripped] : [stripped, `references/${stripped}`, `history/${stripped}`];
  for (const d of domains()) {
    for (const c of candidates) {
      const target = `${c}.md`;
      if (matches(notOwnedOf(d), target) && fs.existsSync(path.join(domainDir(d), target))) return { domain: d, file: target };
    }
  }
  return null;
}
// An override file whose section belongs to a file its own domain has since declared notOwned. The
// domain and the file both still exist - this is not 'stranded' for any of promoteLocked's other
// reasons (no matching file, a moved domain, nesting too deep) - so promote can never fold it and
// 'move the text under the right domain by hand, then promote again' cannot work either: the domain has
// said it will never own this file again, however many times promote runs. Read once per override
// file, not cached - both callers (promoteLocked, lint) run it over a handful of overlay files at most,
// never the domainFiles/parseRef hot path watchOf's own cache exists for.
function notOwnedOverride(dir: string, over: string) {
  const rel = path.relative(dir, over).split(path.sep);
  rel.pop();
  const [domain, ...relParts] = rel;
  if (!domain || !domains().includes(domain) || !relParts.length) return null;
  const target = `${relParts.join('/')}.md`;
  const mainline = `${path.join(domainDir(domain), ...relParts)}.md`;
  return fs.existsSync(mainline) && matches(notOwnedOf(domain), target) ? { domain, target } : null;
}

// Every domain's own watch.json, read on its own and merged: a malformed or missing one never blinds
// another domain's watch. sourceRoots union (the 'first change under a source root' gate reads every
// domain's own roots at once); watch and newModule concatenate, each entry still carrying which domain
// it came from so a hit can be attributed and the section resolved without guessing.
// WATCH_ROOTS is the fallback HERE and nowhere else: a union of DECLARED roots, defaulted once when no
// domain declared any (a pre-watch.json install, or one whose only watch.json is empty). Per-domain
// defaulting would let one domain's silence widen another's declaration.
export function loadWatch() {
  const per = domains().map((d) => ({ d, w: watchOf(d) }));
  const present = per.filter((p) => !p.w.missing);
  const sourceRoots = [...new Set(present.flatMap((p) => p.w.sourceRoots))];
  return {
    sourceRoots: sourceRoots.length ? sourceRoots : WATCH_ROOTS,
    watch: present.flatMap((p) => p.w.watch),
    newModule: present.flatMap((p) => (p.w.newModule ? [p.w.newModule] : [])),
    problems: per.flatMap((p) => p.w.problems),
    missing: present.length === 0,
  };
}

// Whether any section can answer the first-change gate's line 'read the section covering the file' (audit 2026-11-03
// SYS-04: a fresh install's preferences seed alone printed it, pointing at no section): a durable section declaring a
// cover, or a watch / newModule entry, whose glob can reach a source root. Coverless domains (preferences/, handed over
// by preferences-session.js) and recomputed ones are no answer, as the hold reads them. A glob reaches a root when its
// literal head - the text before its first wildcard - and `<root>/` share a prefix either way.
export function watchesSourceRoot() {
  const w = loadWatch();
  const roots = w.sourceRoots.map((r) => `${String(r).replace(/^\.\//, '').replace(/\/+$/, '')}/`);
  const reaches = (g: unknown) => { const head = (String(g).replace(/^\.\//, '').split(/[*?[{]/)[0] as string); return roots.some((r) => head.startsWith(r) || r.startsWith(head)); };
  const answers = (d: string) => !COVERLESS_DOMAINS.has(d) && !recomputed(d);
  if ([...w.watch, ...w.newModule].some((e) => answers(e.domain) && e.globs.some(reaches))) return true;
  for (const d of durableDomains().filter(answers)) {
    for (const f of domainFiles(d)) {
      let secs: Section[] = [];
      try { secs = sections(f); } catch { secs = []; }
      if (secs.some((s) => !s.history && s.covers.some(reaches))) return true;
    }
  }
  return false;
}

export function watchHits(files: string[], dirs: string[] = []) {
  const w = loadWatch();
  const hits: { kind: string, files: string[], sections: string[], domain: string }[] = [];
  for (const e of w.watch) {
    const hit = files.filter((f) => matches(e.globs, f));
    if (hit.length) hits.push({ kind: e.kind, files: hit, sections: e.sections, domain: e.domain });
  }
  for (const nm of w.newModule) {
    const hit = dirs.map((d) => `${d.replace(/\/+$/, '')}/`).filter((d) => matches(nm.globs, d));
    if (hit.length) hits.push({ kind: 'new module', files: hit, sections: nm.sections, domain: nm.domain });
  }
  return hits;
}

// The tree as a session found it: HEAD, the blob of every file already dirty or untracked, and every folder that held
// a file. changedSince() compares against it, so a change a script made counts as much as a tool write.
export function snapshot(): Snapshot | null {
  const dirty = Object.fromEntries(blobsOf(porcelainPaths()));
  const dirs = new Set<string>();
  for (const f of (git(['ls-files', '-co', '--exclude-standard']) || '').split('\n').filter(Boolean)) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const head = git(['rev-parse', 'HEAD']);
  // A snapshot cut short by the time budget would read every unhashed file as changed at Stop: none is better.
  if (outOfTime()) return null;
  return { head, at: Math.floor(Date.now() / 1000), dirty, dirs: [...dirs].slice(0, SNAPSHOT_DIRS_MAX) };
}

// Of the files the tree diff since the snapshot's HEAD names, only those a commit made SINCE the snapshot touched (audit
// 2026-10-10 C23, session 349e4825: a checkout brought staging's own commit in, and the Stop ask said 'you changed' a
// file the session never touched). A commit a checkout, pull or merge brought in was made before the snapshot, and a
// merge commit's diff is what it brought, so neither counts; the tree diff stays the outer bound, so a change made and
// reverted stays out. A snapshot taken before this (no `at`), or a range git cannot list, keeps the whole diff.
// The committer clock alone cannot tell a replay (audit 2026-10-11 SD09, sessions cc87fa6c / e7c8cbb6: a `rebase` and a
// `pull` brought commits whose committer time is after the snapshot, and the Stop ask said 'you changed' files the
// session never edited). HEAD's reflog since the snapshot says how each commit arrived: a `commit` entry (plain, amend,
// initial) is the session's own; a rebase / pull --rebase / cherry-pick pick is a replay, its own only when the commit
// was AUTHORED after the snapshot (the session's own work moved onto a new base); a pull, merge, checkout or reset brings
// commits no entry names. With no reflog entry since the snapshot (logging off, a ref moved by a tool) the clock decides.
function reflogSince(at: number): { own: Set<string>, replay: Set<string> } | null {
  const out = git(['reflog', 'show', '--date=unix', '--format=%H%x09%gd%x09%gs', 'HEAD']);
  if (out === null) return null;
  const own = new Set<string>();
  const replay = new Set<string>();
  let any = false;
  for (const line of out.split('\n')) {
    const [sha, gd, gs] = line.split('\t');
    const t = Number((/@\{(\d+)\}$/.exec(gd || '') || [])[1]);
    if (!sha || !Number.isFinite(t)) continue;
    if (t < at) break; // newest first
    any = true;
    if (/^commit\b/.test(gs || '')) own.add(sha);
    else if (/^(?:rebase|pull --rebase)\b[^:]*\(pick\)|^cherry-pick\b/.test(gs || '')) replay.add(sha);
  }
  return any ? { own, replay } : null;
}
function ownCommitFiles(snap: Snapshot, range: string[]): string[] {
  if (!range.length || !Number.isFinite(snap.at)) return range;
  const listed = git(['rev-list', '--no-merges', '--format=%ct %at', `${snap.head}..HEAD`]);
  if (listed === null) return range;
  const log = reflogSince(snap.at);
  const shas = [];
  const lines = listed.split('\n');
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const sha = (/^commit ([0-9a-f]{7,64})$/.exec(lines[i] as string) || [])[1];
    const [ct, at] = (String(lines[i + 1] || '').split(' ').map(Number) as [number, number]);
    if (!sha) continue;
    if (log ? log.own.has(sha) || (log.replay.has(sha) && at >= snap.at) : ct >= snap.at) shas.push(sha);
  }
  if (!shas.length) return [];
  const touched = new Set((git(['show', '--name-only', '--format=', ...shas.slice(0, SHOWN_COMMITS_MAX)]) || '').split('\n').filter(Boolean));
  return range.filter((f) => touched.has(f));
}

export function changedSince(snap: Snapshot | null | undefined) {
  const out = new Set<string>();
  if (!snap) return { files: [], dirs: [] };
  if (snap.head) for (const f of ownCommitFiles(snap, (git(['diff', '--name-only', `${snap.head}..HEAD`]) || '').split('\n').filter(Boolean))) out.add(f);
  const before = snap.dirty || {};
  const listed = new Set(porcelainPaths());
  // Every path is hashed ONCE: what is dirty now, plus what was dirty at snapshot time and is not listed any more
  // (committed, reverted or deleted) - those still need their blob to say whether the content moved.
  for (const [f, blob] of blobsOf([...listed, ...Object.keys(before).filter((f) => !listed.has(f))])) {
    if (before[f] !== blob) out.add(f);
  }
  const known = new Set(snap.dirs || []);
  const created = new Set<string>();
  for (const f of out) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      if (!known.has(d) && fs.existsSync(path.join(ROOT, d))) created.add(d);
    }
  }
  // Cut short by the time budget, the list is a guess: an unhashed file reads as changed. Nothing is asked on a guess.
  if (outOfTime()) return { files: [], dirs: [] };
  const docs = `${docsRel()}/`;
  return { files: [...out].filter((f) => !f.startsWith(docs)), dirs: [...created].filter((d) => !`${d}/`.startsWith(docs)) };
}

// The decision log: records at the decisions domain's root as NNNN-<slug>.md, and DECISIONS.md's index table. A
// number picked by hand collides or skips, and a hand-kept index drifts from the records, so both are computed: the
// number is one past the highest record (a gap is never refilled - a record is never deleted, so a gap is someone's
// own numbering), and the table is regenerated from the record files, which are the source. This path CREATES a
// record and rewrites the index; it never rewrites a record - `set` still refuses the whole domain (notOwned **.md).
const ADR_DIR = () => path.join(DOCS_ROOT, 'decisions');
const ADR_FILE = /^(\d+)-[^/\\]+\.md$/;
const ADR_INDEX = 'DECISIONS.md';
const INDEX_HEAD = /^\|\s*ADR\s*\|\s*Title\s*\|\s*Status\s*\|\s*$/i;
const INDEX_RULE = /^\|(\s*:?-{3,}:?\s*\|){3}\s*$/;
const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const cellText = (s: unknown) => String(s).replace(/\|/g, '\\|');

function adrRecords(dir: string = ADR_DIR()): AdrRecord[] {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => ADR_FILE.test(n)); } catch { return []; }
  return names.map((file) => {
    const lines = norm(safeRead(path.join(dir, file))).split('\n');
    const h1 = lines.find((l) => /^#\s+\S/.test(l)) || '';
    const title = h1.replace(/^#\s+/, '').replace(/^ADR[-\s]?\d+\s*[:.-]\s*/i, '').trim() || file.replace(/^\d+-|\.md$/g, '').replace(/-/g, ' ');
    // Nygard keeps the status under its own heading; MADR in front matter.
    const fm = lines[0] === '---' ? lines.slice(1, lines.indexOf('---', 1)).find((l) => /^status:/i.test(l)) : '';
    const at = lines.findIndex((l) => /^##\s+Status\s*$/i.test(l));
    const under = at >= 0 ? lines.slice(at + 1).find((l) => l.trim()) || '' : '';
    const status = (fm ? fm.replace(/^status:\s*/i, '') : /^#/.test(under) ? '' : under).trim().replace(/^[*_]+|[*_]+$/g, '');
    const num = ((ADR_FILE.exec(file) as RegExpExecArray)[1] as string);
    return { n: Number(num), num, file, title, status: status || '-' };
  }).sort((a, b) => a.n - b.n || a.file.localeCompare(b.file));
}

const indexTable = (recs: AdrRecord[]) => ['| ADR | Title | Status |', '|---|---|---|', ...recs.map((r) => `| [${r.num}](${r.file}) | ${cellText(r.title)} | ${cellText(r.status)} |`)];

// Rewrites only the table: every line outside it is kept byte for byte. A table the engine cannot map back to the
// record files is left untouched and reported - a rewrite that silently dropped a row it did not write would lose
// what a person put there.
function adrIndex(): AdrIndexResult {
  const dir = ADR_DIR();
  const file = path.join(dir, ADR_INDEX);
  const recs = adrRecords(dir);
  const table = indexTable(recs);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, ['# Decisions', '', 'The decision log, one row per record. The table is rewritten from the record files by `docs.js adr new` and `docs.js adr index` - change a record, never the table.', '', ...table, ''].join('\n'));
    return { file, rows: recs.length };
  }
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const heads = lines.map((l, i) => (INDEX_HEAD.test(l) ? i : -1)).filter((i) => i >= 0);
  if (heads.length > 1) return { file, error: `${heads.length} index tables (header rows at lines ${heads.map((i) => i + 1).join(', ')})` };
  let out;
  if (!heads.length) {
    // No table yet: it goes above the first section, never inside one.
    let at = lines.length;
    const inFence = fencer();
    for (let i = 0; i < lines.length; i++) {
      if (!inFence(lines[i] as string) && /^##\s/.test(lines[i] as string)) { at = i; break; }
    }
    const before = lines.slice(0, at);
    while (before.length && before[before.length - 1] === '') before.pop();
    const after = lines.slice(at);
    out = [...before, ...(before.length ? [''] : []), ...table, ...(after.length ? [''] : []), ...after];
    if (!after.length) out.push('');
  } else {
    const h = (heads[0] as number);
    if (!INDEX_RULE.test(lines[h + 1] || '')) return { file, error: `line ${h + 2}: the row under the index header is not a |---|---|---| rule` };
    const known = new Set(recs.map((r) => r.file));
    let end = h + 2;
    for (; end < lines.length && /^\s*\|/.test(lines[end] as string); end++) {
      const c = cells(lines[end] as string);
      if (c.length !== 3) return { file, error: `line ${end + 1}: ${c.length} cells, the index has 3` };
      const link = /^\[\d+\]\((?:\.\/)?([^)]+)\)$/.exec(c[0] as string);
      if (!link) return { file, error: `line ${end + 1}: the first cell is not an [NNNN](file) link` };
      if (!known.has(link[1] as string)) return { file, error: `line ${end + 1}: names ${link[1]}, which is not a record in ${shown(dir)} - the rewrite would drop that row` };
    }
    out = [...lines.slice(0, h), ...table, ...lines.slice(end)];
  }
  fs.writeFileSync(file, out.join(eol));
  return { file, rows: recs.length };
}

function adrNew(title: unknown): AdrNewResult {
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!t) return { error: "adr new needs a title: docs.js adr new '<title>'" };
  const dir = ADR_DIR();
  fs.mkdirSync(dir, { recursive: true });
  // Without a watch.json the folder is no domain, and without the catch-all a record's sections would be linted and
  // writable through `set` - the shape the decisions domain is documented to carry.
  const watch = path.join(dir, 'watch.json');
  const seeded = !fs.existsSync(watch);
  if (seeded) fs.writeFileSync(watch, `${JSON.stringify({ notOwned: ['**.md'] }, null, 2)}\n`);
  const recs = adrRecords(dir);
  const num = String(recs.reduce((m, r) => Math.max(m, r.n), 0) + 1).padStart(Math.max(4, ...recs.map((r) => r.num.length)), '0');
  const file = path.join(dir, `${num}-${slug(t).replace(/-+$/, '') || 'decision'}.md`);
  const body = [
    `# ADR-${num}: ${t}`, '',
    '## Status', 'Proposed', '',
    '## Context', '<the forces - technical, business, constraints - neutral and factual>', '',
    '## Decision', 'We will <the decision, in full sentences>.', '',
    '## Consequences', 'Positive: <...>', 'Negative: <...>', 'Neutral: <...>', '',
  ].join('\n');
  try { fs.writeFileSync(file, body, { flag: 'wx' }); } catch (e) { return { error: `${shown(file)} already exists - nothing written (${(e instanceof Error && 'code' in e && e.code) || messageOf(e)})` }; }
  return { file, num, seeded: seeded ? watch : null, index: adrIndex() };
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because this engine ships without the prelude beside it on one route (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams: (NodeJS.WriteStream & { _handle?: { setBlocking?: (blocking: boolean) => void } })[] = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}
function main(): void {
  blockingStdio();

  const cmd = process.argv[2];
  const args = process.argv.slice(3);
  // Beside hook-blocks/ and tools-usage/ in the data root's statistics/ (2.8.0, layout.mts copied beside this engine) - every
  // ledger in this stack lives there, never committed; an older copy route without layout.mts keeps the docs root.
  // A row names the session that ran the command (CLAUDE_CODE_SESSION_ID, set in every Bash call of a session) - the usage
  // collector keeps a session's rows by it, and a doc set from Bash reached no bundle without it (O3, burn-down 2026-11-04).
  const docsLog = (row: Record<string, unknown>) => {
    try {
      let file = path.join(DOCS_ROOT, 'docs-log.jsonl');
      try { const layout = require('./layout.mts') as typeof import('./layout.mts'); file = layout.statsPath(ROOT, ['docs-log.jsonl']); } catch { /* an older copy route */ }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const session = process.env.CLAUDE_CODE_SESSION_ID;
      fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...(session ? { session } : {}), ...row })}\n`);
    } catch {}
  };
  const commands: Record<string, () => void> = {
    toc: () => console.log(toc(args[0])),
    show: () => {
      const at = args.indexOf('--conflict');
      if (at >= 0) { console.log(conflictView(args[0], args[at + 1])); return; }
      console.log(args.filter((a) => !a.startsWith('--')).map((a) => show(a)).join('\n\n'));
    },
    where: () => {
      const hits = where(args);
      console.log(hits.length ? hits.map((s) => `${s.id} - ${s.heading} (${s.chars} chars)`).join('\n') : 'no section matches those paths');
    },
    files: () => console.log(docFiles().map((f) => `${key(f)}  ${shown(f)} (${fs.statSync(f).size} chars, ${sections(f).length} sections${isHistory(f) ? ', history' : ''})`).join('\n')),
    stale: () => {
      const rows = stale();
      if (orientationState() === 'provisional') console.log(`${path.relative(DOCS_ROOT, BLOCK_FILE).split(path.sep).join('/')} - provisional: stale by definition until the architecture capture replaces it`);
      console.log(rows.length ? rows.map((r) => (r.reason === 'no-covers-new-files'
        ? `${r.s.id} - no covers line, ${r.files.length} file(s) added since ${r.s.stamp}: ${r.files.slice(0, 3).join(', ')} (no-covers-new-files)`
        : `${r.s.id} - ${r.files.length} covered file(s) changed since ${r.s.stamp}: ${r.files.slice(0, 3).join(', ')}`)).join('\n') : 'no section has been outgrown');
    },
    hash: () => {
      const r = askRef(args[0]);
      if (!r) { console.log(`no such section: ${args[0]}`); process.exit(1); }
      console.log(r.hash);
    },
    set: () => {
      const at = args.indexOf('--expect');
      // A flag that silently does nothing is worse than no flag: this is the one path where a stale write lands while
      // the writer believes it is guarded, so a lost hash refuses rather than degrading to an unguarded write.
      if (at >= 0 && !args[at + 1]) { console.log(`--expect needs a hash: 'docs.js hash ${args[0] || '<file>#<id>'}' prints the current one`); process.exit(1); }
      const expect = at >= 0 ? args[at + 1] : '';
      const [ref, from] = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
      let text = '';
      try { text = from ? fs.readFileSync(from, 'utf8') : fs.readFileSync(0, 'utf8'); } catch (e) { console.log(`cannot read the new text: ${messageOf(e)}`); process.exit(1); }
      const r = set(ref, text, expect);
      if (r.error) { console.log(r.error); process.exit(1); }
      docsLog({ event: 'doc-set', ref, wrote: r.wrote, inPlace: Boolean(r.inPlace) });
      console.log(r.inPlace ? `wrote ${ref} into ${r.wrote}` : `wrote ${r.wrote} (base kept at ${r.base}) - this branch only`);
      if (r.resolved && r.resolved.length) console.log(`resolved the pending doc conflict with: ${r.resolved.join(', ')}`);
    },
    promote: () => {
      if (args[0] === '--merged') {
        // Not 'nothing merged', which would claim a look that never happened: in git mode the branch's doc changes
        // arrive with its code, and .branches/ is not read at all.
        if (hasGit() && gitVersioned()) { console.log('git versioning: git carries the docs with the branch, so there is nothing to promote'); return; }
        if (isShallow()) { console.log('shallow clone: merged branches cannot be detected - nothing promoted'); return; }
        const rows = autoPromote();
        if (!rows.length) { console.log('nothing merged'); return; }
        if (rows.every((p) => p.locked)) { console.log('another promote is running: nothing promoted'); return; }
        for (const p of rows) {
          if (p.changed) docsLog({ event: 'promote', branch: p.branch, how: p.how, results: p.results });
          for (const x of p.results) console.log(`${p.branch} (${p.how}) ${x.id}: ${x.result}${x.why ? ` (${x.why})` : ''}`);
        }
        return;
      }
      const p = promote(String(args[0]));
      if (p.error !== undefined) { console.log(p.error); process.exit(1); }
      if (p.locked) { console.log('another promote is running: nothing promoted'); return; }
      if (p.changed) docsLog({ event: 'promote', branch: args[0], how: 'manual', results: p.results });
      for (const x of p.results) console.log(`${x.id}: ${x.result}${x.why ? ` (${x.why})` : ''}`);
      process.exit(p.results.some((x) => x.result === 'conflict') ? 1 : 0);
    },
    prune: () => {
      if (!args[0] && hasGit() && gitVersioned()) { console.log("git versioning: git carries the docs with the branch, so nothing is swept - 'prune <branch>' still drops one overlay by name"); return; }
      const d = prune(args[0]);
      console.log(d.length ? `pruned: ${d.join(', ')}` : 'nothing to prune');
    },
    status: () => {
      const s = status();
      console.log([
        `mode: ${s.mode}`,
        ...(s.mismatch ? [s.mismatch] : []),
        `branch: ${s.branch}${s.mainline ? ' (mainline)' : ''}`,
        `overrides: ${s.overrides.length ? s.overrides.join(', ') : 'none'}`,
        ...(s.conflicts.length ? [`conflicts: ${s.conflicts.join(', ')}`] : []),
        ...(s.orphans.length ? [`orphaned (mainline removed the section): ${s.orphans.join(', ')}`] : []),
        `outgrown sections: ${s.outgrown}`,
        `orientation: ${s.orientation === 'provisional' ? 'provisional - a first-look scan, stale by definition until the architecture capture replaces it' : s.orientation}`,
        ...(s.deletedUnmerged.length ? [`deleted branches never detected as merged: ${s.deletedUnmerged.join(', ')}`] : []),
        ...(s.liveOnMainline && s.liveOnMainline.length ? [`branches sitting on mainline with no proof they merged: ${s.liveOnMainline.join(', ')} - if one landed, 'promote <branch>' folds it in; one that only caught up needs nothing`] : []),
        ...(s.shallow ? ['shallow clone: merged branches cannot be detected'] : []),
        ...(s.stranded.length ? [`stranded branch versions: ${s.stranded.join(', ')} - this install versions the docs with git, so nothing reads or promotes .branches/ any more; re-apply what is still wanted with 'set', then 'prune <branch>'`] : []),
        ...(s.clash ? [`.branches/${safe(s.branch)} belongs to ${s.clash}, whose name folds onto the same directory - this branch reads mainline and cannot write a branch version; rename one branch, or promote/prune ${s.clash} first`] : []),
        ...(s.legacyDelta ? ['BRANCH-DELTA.md from an older capture: nothing reads it any more - a capture on that branch folds its decisions into sections; it is never deleted for you'] : []),
      ].join('\n'));
    },
    lint: () => {
      const part = args.includes('--map') ? 'map' : args.includes('--no-map') ? 'no-map' : null;
      const domain = args.find((a) => !a.startsWith('--'));
      if (part && !domain) { console.log(`lint: --${part} splits one domain - usage: docs.js lint <domain> [--map | --no-map]`); process.exit(1); }
      const { problems, notes } = lint(domain, { part });
      for (const p of problems) console.log(`PROBLEM ${p}`);
      for (const n of notes) console.log(`note    ${n}`);
      console.log(`${problems.length} problems, ${notes.length} notes`);
      process.exit(problems.length ? 1 : 0);
    },
    ceilings: () => {
      const r = ceilings(args.includes('--prune'));
      if (r.error !== undefined) { console.log(r.error); process.exit(1); }
      for (const x of r.closed) console.log(`closed: ${x.why} - ${x.line.trim().slice(0, CEILING_ROW_CHARS)}`);
      for (const x of r.stale) console.log(`stale:  ${x.stale} - kept; re-anchor the where cell, or mark the revisit cell lifted if the shortcut went with it - ${x.line.trim().slice(0, CEILING_ROW_CHARS)}`);
      if (r.moved) {
        docsLog({ event: 'ceilings-prune', moved: r.moved, wrote: r.wrote });
        console.log(`moved ${r.moved} of ${r.total} rows to ${r.history}; ${CEILINGS_REF} rewritten in ${r.wrote}`);
      } else console.log(`${r.closed.length} of ${r.total} rows closed${r.closed.length ? " - 'docs.js ceilings --prune' moves them to history" : ''} (section ${r.chars} chars, cap ${MAX_SECTION_CHARS})`);
    },
    // one `ids added: <file> (+n)` line per file rewritten, then the total - the line analyze-usage.js reads
    'seed-ids': () => console.log(`${seedIds((f, n) => console.log(`ids added: ${shown(f)} (+${n})`))} ids added`),
    watch: () => {
      const w = loadWatch();
      if (w.missing) { console.log('no watch.json in any domain - run a docs capture to write one'); return; }
      const at = args.indexOf('--dir');
      const dirs = at >= 0 ? args.slice(at + 1) : [];
      const files = at >= 0 ? args.slice(0, at) : args;
      const hits = watchHits(files, dirs);
      console.log(hits.length ? hits.map((h) => `${h.kind}: ${h.files.join(', ')} -> ${h.sections.join(', ')}`).join('\n') : 'nothing hit');
    },
    'watch-merge': () => {
      const [domain, ...rest] = args;
      const opts: { kinds: string[], kind: string[], doc: string[], seed: string | null, own: string[] } = { kinds: [], kind: [], doc: [], seed: null, own: [] };
      let flag: string | null = null;
      for (const a of rest) {
        if (['--kinds', '--kind', '--doc', '--seed', '--own'].includes(a)) { flag = a.slice(2); continue; }
        if (!flag || a.startsWith('--')) { console.log(`watch-merge: unexpected ${JSON.stringify(a)} - usage: docs.js watch-merge <domain> [--seed '<JSON object>'] [--own <key>...] [--kinds <prefix>...] [--kind <exact>...] [--doc <DOC>] < entries.json`); process.exit(1); }
        if (flag === 'seed') { opts.seed = a; flag = null; } else (opts[(flag as 'kinds' | 'kind' | 'doc' | 'own')] as string[]).push(a);
      }
      if (flag === 'seed') { console.log('watch-merge: --seed needs a JSON object'); process.exit(1); }
      let input = '';
      try { input = fs.readFileSync(0, 'utf8'); } catch (e) { console.log(`watch-merge: cannot read stdin: ${messageOf(e)}`); process.exit(1); }
      const r = watchMerge(domain, input, opts);
      if (r.error) { console.log(`watch-merge: ${r.error}`); process.exit(1); }
      docsLog({ event: 'watch-merge', domain, kept: r.kept, replaced: r.replaced, added: r.added });
      console.log(`watch-merge ${domain}: kept ${r.kept}, replaced ${r.replaced} with ${r.added}`);
    },
    adr: () => {
      const indexLine = (ix: AdrIndexResult) => {
        if (!ix.error) { console.log(`index rewritten: ${shown(ix.file)} (${ix.rows} record${ix.rows === 1 ? '' : 's'})`); return true; }
        console.log(`index NOT rewritten - ${shown(ix.file)} ${ix.error}. Fix that table by hand, then run 'docs.js adr index'.`);
        return false;
      };
      if (args[0] === 'index') process.exit(indexLine(adrIndex()) ? 0 : 1);
      if (args[0] !== 'new') { console.log("usage: docs.js adr new '<title>' | adr index"); process.exit(1); }
      const r = adrNew(args.slice(1).join(' '));
      if (r.error !== undefined) { console.log(r.error); process.exit(1); }
      docsLog({ event: 'adr-new', file: shown(r.file) });
      console.log(`created ${shown(r.file)} - ADR-${r.num}, status Proposed: write its Context, Decision and Consequences`);
      if (r.seeded) console.log(`seeded ${shown(r.seeded)} (notOwned **.md - docs.js set never rewrites a record)`);
      process.exit(indexLine(r.index) ? 0 : 1);
    },
  };
  const command = cmd !== undefined && Object.hasOwn(commands, cmd) ? commands[cmd] : undefined;
  if (command) command();
  else {
    console.log('usage: docs.js where <path...> | toc <file> | show <file>#<id>... [--conflict [branch]] | files | set <file>#<id> [textfile] [--expect <hash>] | hash <file>#<id> | status | stale | promote <branch>|--merged | prune [branch] | lint [domain [--map | --no-map]] | ceilings [--prune] | seed-ids | watch <path...> [--dir <dir...>] | watch-merge <domain> [--seed \'<JSON object>\'] [--own <key>...] [--kinds <prefix>...] [--kind <exact>...] [--doc <DOC>] < entries.json | adr new \'<title>\' | adr index');
    process.exit(cmd ? 1 : 0);
  }
}
if (IS_MAIN) Promise.resolve().then(main).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
