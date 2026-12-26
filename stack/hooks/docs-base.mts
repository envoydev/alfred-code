// docs-base.mts - the engine's shapes and constants and the helpers that read no state: the glob matcher, the slug and safe-name helpers, the map names.  Part of the docs engine, copied beside docs-command.mts (HOOK_ENGINES); docs-command.mts re-exports only the names its callers read.
import fs from 'node:fs';
import path from 'node:path';

export type Section = {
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
export type WatchEntry = { kind: string, globs: string[], sections: string[], domain: string };
export type NewModuleEntry = { globs: string[], sections: string[], domain: string };
export type DomainWatch = { sourceRoots: string[], watch: WatchEntry[], newModule: NewModuleEntry | null, notOwned: string[], recomputed: boolean, problems: string[], missing?: boolean };
export type Meta = { branch: string | null, base: string | null, head: string | null, files: Record<string, string>, updated: string };
export type StaleRow = { s: Section, files: string[], reason: string };
export type SetResult = { error?: string, wrote?: string, inPlace?: boolean, added?: boolean, resolved?: string[], base?: string, into?: string };
export type PromoteRow = { id: string, result: string, why?: string | undefined };
export type PromoteResult = PromoteOk | { error: string, results?: undefined, removed?: undefined, changed?: undefined, locked?: undefined };
export type CeilingRow = { i: number, line: string, why: string, stale: string };
export type CeilingsResult = { error: string, closed?: undefined } | CeilingsOk;
export type Snapshot = { head: string | null, at: number, dirty: Record<string, string>, dirs: string[] };
export type AdrRecord = { n: number, num: string, file: string, title: string, status: string };
export type AdrIndexResult = { file: string, error: string, rows?: undefined } | { file: string, rows: number, error?: undefined };
export type AdrNewResult = { error: string, file?: undefined } | AdrNewOk;
export type MergeResult = { error: string, text?: undefined, conflicts?: undefined } | { error?: undefined, text: string, conflicts: number };
export type OverrideRange = { start: number, end: number, id: string, path?: string | undefined, conflict?: boolean, orphan?: boolean, added?: boolean };
export type NamingHit = { id: string, domain: string, files: string[], chars: number };
export type Heading = { level: number, heading: string, line: number };
export type PromoteOk = { error?: undefined, results: PromoteRow[], removed: boolean, changed: boolean, locked?: boolean };
type AdrNewOk = { error?: undefined, file: string, num: string, seeded: string | null, index: AdrIndexResult };
type CeilingsOk = { error?: undefined, closed: CeilingRow[], stale: CeilingRow[], total: number, chars?: number, moved?: number, wrote?: string | undefined, history?: string | undefined };
// The architecture map's home (the capture-awareness merge, 2026-10-29): awareness/ARCHITECTURE-AWARENESS.md and its
// ARCHITECTURE-ORIENTATION-AWARENESS.md, or - in an install /alfred-code:update has not moved yet, a first-look one
// included - architecture/ARCHITECTURE.md and ORIENTATION.md, the legacy home. Both spellings stay readable for the skew window: the core
// updates itself before the update moves a project's docs.
export const MAP_DOMAINS = ['awareness', 'architecture'];
export const MAP_KEYS = ['ARCHITECTURE', 'ARCHITECTURE-AWARENESS'];
export const BLOCK_KEYS = ['ORIENTATION', 'ARCHITECTURE-ORIENTATION-AWARENESS'];
export const mapNames = (domain: string): { map: string, block: string } => (domain === 'architecture'
  ? { map: 'ARCHITECTURE.md', block: 'ORIENTATION.md' } // the legacy home
  : { map: 'ARCHITECTURE-AWARENESS.md', block: 'ARCHITECTURE-ORIENTATION-AWARENESS.md' });
// A domain is a top-level folder under the docs root holding a watch.json. Convention, not a registry:
// adding one needs no engine change. A dotted folder is never a domain - .branches is state, not docs.
// 'references' and 'history' are reserved and never a domain either: every domain owns a subfolder by
// each name, so a domain sharing that name would make a bare ref's leading segment ambiguous between
// the two.
// Cached like the git-state probes in docs-repo.mts: parseRef calls this on every bare reference, and the docs root
// does not gain a domain mid-process. resetDomains() (docs-repo.mts) is the escape hatch a fixture needs when it
// adds a domain after the module was already required.
// 'memory' is Claude Code's own memory under docs mode (memory P3).
export const RESERVED_DOMAIN_NAMES = new Set(['references', 'history', 'memory']);
export const MAINLINE = ['develop', 'main', 'master', 'trunk'];
export const MAX_SECTION_CHARS = 6000;
// The architecture map's register of deliberate shortcuts, and the stamp line every doc the architecture capture writes
// opens with (capture-awareness references/architecture-doc-shapes.md) - both read by lint.
export const KNOWN_CEILINGS = 'known-ceilings';
export const CAPTURE_STAMP = /^[\s>*_`]*Captured:\s*\S+@[0-9a-f]{4,}/m;
// A domain whose sections cover no files by design: the user's preferences (/capture-preferences) do not drift with
// the code, so no section owes a `covers` line and none is ever outgrown.
export const COVERLESS_DOMAINS = new Set(['preferences']);
// One capture's write pass: a file written within this span of the map itself (its map file, which every capture
// rewrites) was written by the same run.
export const WRITE_PASS_MS = 2 * 3600 * 1000;
export const SHOW_CHARS = 14000;
export const BLOCK_BYTES = 4096;
export const ID = /<!--\s*id:\s*([\w.-]+)\s*-->/i;
export const STAMP = /<!--\s*captured:\s*([0-9a-f]{7,64})(?:\s+with:\s*([^>]*?))?\s*-->/i;
export const COVERS = /<!--\s*covers:\s*([^>]*?)\s*-->/i;
export const HISTORY = /<!--\s*orient:\s*history\s*-->/i;
// The first-look scan (scan-evidence.js --orientation) writes the orientation block with this marker before any capture
// exists. It describes the tree from manifests only, so every reader treats it as stale by definition: status and
// stale say so, and the session hook pushes it with that warning, until the architecture capture replaces the file.
export const PROVISIONAL = /provisional - replaced by the architecture capture/i;
// The lines docs-session.js wraps around the block on every push. A copy pasted INTO the block file reached every
// session twice (deep hooks review 2026-10-16), so the hook drops such a line and lint names it.
export const HOOK_FOOTER = /^\s*(?:How this project is documented - read this before|The docs live under `|`[^`]*\bwhere <path>` names the sections covering a file|For a specific symbol the CODE wins)/;
export const COMMENT = /^\s*<!--.*-->\s*$/;
export const STOP = new Set(['test', 'tests', 'common', 'features', 'endpoints', 'endpoint', 'src', 'file', 'class', 'async', 'http', 'json', 'with', 'from', 'this', 'that', 'into', 'over', 'core', 'main', 'code']);
export const norm = (t: unknown) => String(t).replace(/\r\n/g, '\n').replace(/\n+$/, '');
// A doc checked out on Windows ends its lines in CRLF. Its lines are read without the '\r', which hid a fence and a blank
// line from every reader below, and a rewrite keeps the line end the file's first line has.
export const docLines = (raw: string): string[] => raw.split(/\r?\n/);
export const keepEol = (raw: string, text: string): string => (/^[^\n]*\r\n/.test(raw) ? text.replace(/\r?\n/g, '\r\n') : text);
// JSON a Windows tool wrote can open with a byte order mark, which JSON.parse refuses.
export const parseJson = (text: string) => JSON.parse(text.replace(/^\uFEFF/, ''));
// The message of a caught value: every caller here catches an Error, but `catch` binds unknown.
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// The bounds the readers below keep. Each value is the one the code used inline before it was named.
export const META_LINES_MAX = 8; // comment lines read as a section's meta under its heading
export const NARROW_CAP_MIN_FILES = 40; // a glob spanning more files than this, or than the share below, is about an area
export const NARROW_CAP_SHARE = 0.03;
export const PROMOTED_TAIL = 100; // rows of promoted.jsonl read: nobody prunes that ledger, so only its tail can be recent
export const CAPTURE_FILES_MAX = 40; // changed files a capture stamp hashes
export const HEAD_SNIFF_CHARS = 600; // the head of a doc read for the history and capture-stamp markers
export const BRANCH_FILES_MAX = 200; // committed files a branch's landing evidence records
export const DAY_MS = 86400000;
export const ORPHAN_OVERLAY_DAYS = 30; // an overlay no live or merged branch names is swept once it is this old
export const SNAPSHOT_DIRS_MAX = 20000; // folders a session snapshot records
export const SHOWN_COMMITS_MAX = 500; // commits one `git show --name-only` reads
export const CEILING_ROW_CHARS = 160; // characters of a ceilings row the CLI prints

// THE TIME BUDGET (card items 1, 2 and 9, the 2026-11-22/23 sessions): a hook caller sets an absolute deadline, and every
// git call after it is skipped while each one before it is cut to the time left - a cold, large checkout cancelled the
// session hook at Claude Code's 10s timeout on every start, compaction and Stop, and a cancelled hook sends nothing.
// OUT_OF_TIME says a call was skipped or cut, so the caller drops what git would have decided. With no deadline (the CLI, a
// skill's call) no call is skipped, and one its own timeout cuts still sets it.
export const GIT_TIMEOUT_MS = 5000;
export const MIN_GIT_MS = 100;
export const timedOut = (e: unknown): boolean => e instanceof Error && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));

export const safe = (b: unknown) => String(b).replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '') || 'detached';
// '.' and '..' name the overlay folder itself and the docs root above it, never a branch: git allows neither name.
export const dotName = (b: unknown) => /^\.\.?$/.test(safe(b));

export const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// A covers list is parted by commas and spaces. A space after a word that ends no glob - it has a '/', and no '*', '/' or file extension
// at its end - may belong to a folder's name, so the joined name counts beside its words: 'src/My App/**', 'bin/run bin/build'.
export const globList = (s: unknown): string[] => String(s).split(',').flatMap((list) => {
  const globs: string[] = [];
  let open: string[] = [];
  const close = () => { if (open.length > 1) globs.push(open.join(' ')); open = []; };
  for (const word of list.split(/\s+/).filter(Boolean)) {
    globs.push(word);
    open.push(word);
    if (!open.some((w) => w.includes('/')) || /(?:[*/]|\.\w+)$/.test(word)) close();
  }
  close();
  return globs;
});
// glob -> regex: '**' spans directories, '*' stops at one. A run of `**/` or of stars is one:
// each part of its own would backtrack through every split of the path.
export const globRe = (g: string) => new RegExp(`^${g.replace(/\*{3,}/g, '**').replace(/(?:\*\*\/)+(?=\*\*)/g, '').split('**').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('.*')}$`);
export const matches = (globs: string[], p: string) => globs.some((g) => globRe(g).test(p));

// What a merge folded into mainline and nobody has caught up with: the ids promoteLocked wrote into its own ledger
// (promoted.jsonl, beside the overlays) within the last FRESH_FOLD_MS. This is an ENGINE fact rather than a session
// one on purpose - the gate and the `where` command must give the same answer, or a model that checks the docs
// before it edits gets a worse answer than one that does not, which is exactly backwards. The window is this
// stack's own receipt window: a working day later the fold is simply what the docs say. A missing or unreadable
// ledger means nothing is fresh, which is the plain ranking.
export const FRESH_FOLD_MS = 8 * 3600 * 1000;

// U36 (usage audit 2026-11-03): a section with no covers line, in a domain whose sections cover code, was never outgrown
// - a capture written before a module existed read as current for good. Once a commit since its stamp ADDS a file outside
// the data root, it is listed (reason no-covers-new-files). One rev-list call orders the stamps newest first and drops an
// unknown sha; only the newest COVERLESS_SHAS are diffed (`--diff-filter=A <sha> HEAD`). E-batch M8: an added file counts
// only when its TOP-LEVEL folder is missing from the stamp's tree (`ls-tree <sha>`) - U36's claim is folders arriving, and
// any added file listed every coverless section in an active repo for good. 1s for the order, 1.2s per diff and 0.5s per
// tree, so the added work stays under 5s of the docs hook's 10s; a failed call lists nothing, today's reading.
export const COVERLESS_SHAS = 2;

const walkFiles = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
  .flatMap((e) => (e.isDirectory() ? walkFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  .filter((f) => f.endsWith('.md'));
// The env keys that can declare the mode, in precedence order. ONE list, and every message about the mode names the key that
// ACTUALLY answered rather than spelling one - a twin reading a different spelling then diverges on this line alone
// instead of on the header, the two status lines and the two mismatch sentences.
export const VERSIONING_KEYS = ['ALFRED_CODE_DOCS_VERSIONING'];
// How the docs are versioned is an install-time DECISION, not a guess: 'git' = committed docs, git versions them per
// branch (no overlay, ever); 'local' = the overlay model. An absent or unrecognised value falls back to
// keptOutOfGit() (docs-repo.mts).
export const declaredVersioning = () => {
  for (const key of VERSIONING_KEYS) {
    const v = String(process.env[key] || '').trim().toLowerCase();
    if (v === 'git' || v === 'local') return { mode: v, key };
  }
  return null;
};
// safe() folds 'feature/login' and 'feature-login' onto ONE directory name, so two branches can land on one
// overlay: the second would read the first's decisions as its own, overwrite them, and have them promoted under
// its name. BASE.json records the branch the overlay was written for, and that record decides who owns it - a
// branch that is not the owner reads mainline and is refused every write here.
export const overlayOwner = (dir: string) => { const m = readMetaAt(dir); return m && typeof m.branch === 'string' && m.branch ? m.branch : null; };
export const overlayClash = (dir: string, b: string | null) => { const owner = overlayOwner(dir); return Boolean(owner && owner !== b); };
export const key = (file: string) => path.basename(file, '.md');
// A trailing '.md' is one of the three spellings docs-session.js documents to users as equivalent
// ('patterns#orders', 'references/patterns#orders', 'patterns.md#orders') - stripped once, here, so every
// caller that peels a '.md' off a file key agrees on what counts rather than each carrying its own idea
// (a '.md' peeled in one place and not another has already shipped a regression the whole suite missed).
export const stripMd = (s: unknown) => String(s).replace(/\.md$/, '');
export const safeRead = (file: string) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// Past PORCELAIN_CAP paths the ones a watch entry or a source root names are kept first: the cap took the first 2,000 in
// git's order, so 2,000 untracked paths sorting ahead of a new `src/New/Program.cs` cost it its ask (audit 2026-10-08).
export const PORCELAIN_CAP = 2000;
// Every path this engine PRINTS is project-relative and '/'-separated on every platform - the form the covers globs,
// the watch roots and git itself use, so an answer read on Windows can be pasted back into a ref or a glob. Only the
// platform's OWN separator is translated: on posix a backslash is a legal character in a file name.
export const shownFrom = (root: string, p: string, P: typeof path = path) => P.relative(root, p).split(P.sep).join('/');
export function readMetaAt(dir: string): Meta | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'BASE.json'), 'utf8')); } catch { return null; }
}
export const CEILINGS_HISTORY = 'known-ceilings-closed.md';
export const CLOSED_CELL_RE = /^\s*\**(?:lifted|closed|resolved|done)\b/i;
export const tableCells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
export const overrideFiles = (dir: string) => walkFiles(dir).filter((f) => {
  const parts = path.relative(dir, f).split(path.sep);
  return !parts.includes('.base') && !parts.includes('.conflict');
});

// promote is a read-modify-write of the mainline doc file per section, and it deletes the overlay afterwards. Two
// sessions starting on mainline at the same moment (a session start auto-promotes) can each read the file before
// either writes: one promoted section is lost AND both overlays are removed, so that branch's text is gone for
// good. One lock file per docs root, taken with O_EXCL - the loser does nothing and says so rather than racing.
// Only a lock older than LOCK_STALE_MS is broken: a promote of every override of one branch is milliseconds, so a
// minute can only mean a killed process.
export const LOCK_STALE_MS = 60000;

// The newest mtime of any file under a directory - a fallback clock for an overlay whose BASE.json cannot
// say when it was last touched (missing, unreadable, or written before 'updated' existed).
export function newestFileMs(dir: string) {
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

export const WATCH_ROOTS = ['src', 'tests'];
// One domain's own watch.json - sourceRoots, watch[] of {kind, globs, sections}, newModule and notOwned,
// exactly the shape every shipped watch.json already uses. A sections entry may be bare or
// domain-qualified; both are resolved by the reader (askRef, via parseRef) rather than here, so nothing
// about this shape changes for an existing file.
// watchOf is exported, and so is unowned (one of its own arrays) - loadWatch is exported too, and while it
// builds a fresh outer object, the watch/newModule entries inside it are the very same nested objects this
// cache holds. Whatever any of them hand back IS the cached value, not a view of it, so a caller that
// sorts, pushes or splices into it would corrupt every later read of this domain for the rest of the
// process - including the notOwned refusal (docs-watch.mts notOwnedOf). Frozen once here, at cache-write time rather than once
// per read, so a mutation attempt throws instead of landing, without paying an allocation on every
// domainFiles/notOwnedOf call the way a copy-per-read would - the cache (docs-watch.mts watchOf) exists precisely to keep
// that call cheap. Generic over the shape rather than naming sourceRoots/watch/newModule/notOwned one by
// one, so it keeps covering every field without needing a matching edit here when one is added.
export const deepFreeze = <T,>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.values(v).forEach(deepFreeze);
  }
  return v;
};
// The orientation block is the map's own generated, byte-capped file (see BLOCK_FILE/BLOCK_BYTES in
// lint) - unowned by the write path whatever that domain's watch.json says, so no existing watch.json
// needs a notOwned entry added for it. Folded into the SAME glob-matching mechanism a domain's own
// declared list extends, rather than a second hardcoded filename check beside it.
// Narrower than the pre-domain skip this replaces: that one excluded any file literally named
// ORIENTATION.md (the legacy name), in every domain and in references/ or history/ too. A bare glob only matches at a
// domain's own root (see globRe in this file), so this now shields architecture's real
// BLOCK_FILE alone. Since the awareness move (2026-10-29) the block sits in awareness/ under its own name, beside two
// files the stack writes once and never sections - the agents inventory and the user's own USER-AWARENESS.md; the
// architecture default stays for an install not yet moved.
export const NOT_OWNED_DEFAULTS: Record<string, string[]> = { architecture: ['ORIENTATION.md'] /* the legacy home */, awareness: ['AGENTS-AWARENESS.md', 'ARCHITECTURE-ORIENTATION-AWARENESS.md', 'USER-AWARENESS.md'] };
export const ADR_FILE = /^(\d+)-[^/\\]+\.md$/;
export const ADR_INDEX = 'DECISIONS.md';
export const INDEX_HEAD = /^\|\s*ADR\s*\|\s*Title\s*\|\s*Status\s*\|\s*$/i;
export const INDEX_RULE = /^\|(\s*:?-{3,}:?\s*\|){3}\s*$/;
