// docs-command.mts - the docs engine the docs.js entry loads, over every DOMAIN under the docs root (a top-level
// folder holding a watch.json, plus the grandfathered architecture/). Sections are addressed by id, found from code
// paths, versioned per branch, merged back when a branch lands, flagged when their code moved, and linted. Every
// command is deterministic: the model pays only for the text a command prints.
//   where <path...>                 sections covering these paths, the narrowest declared covers first, the last
//                                   slot kept for the section written about the whole area
//   toc <file>                      a doc file's sections (id, heading, size)
//   show <file>#<id>... [--conflict [branch]]
//   files [--members]               the doc files; --members adds each joined member's, under a `<member rel>/` prefix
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
//   ceilings [--prune]              the closed and stale rows of the map's Known ceilings register; --prune moves the closed
//                                   ones to history/
//   seed-ids                        give every section a stable id (idempotent); one `ids added: <file> (+n)` line
//                                   per file rewritten, then the total
//   watch <path...> [--dir <dir...>]  which watch.json entries these changed paths (and new folders) hit
//   watch-merge <domain> [--seed '<JSON object>'] [--own <key>...] [--kinds <prefix>...] [--kind <exact>...] [--doc <DOC>] < entries.json
//                                   replace only the scoped entries of <domain>/watch.json with stdin's array, atomically;
//                                   one `watch-merge <domain>: kept <k>, replaced <r> with <n>` line
//   adr new '<title>' | adr index   allocate the next decision record under decisions/ and rewrite the DECISIONS.md
//                                   index table from the records (index alone: the table only)
// Two modes, DECLARED at install time by the docs-versioning env key (VERSIONING_KEYS in docs-base.mts): 'git' means the docs
// are committed and git versions them per branch, so writes land in place, nothing is ever written under .branches/
// and the promote / prune machinery stands down; 'local' means each feature branch's sections live under
// <docs root>/.branches/<branch>/ until it merges. Absent, the mode is 'local' only when the docs are kept OUT of
// git - no domain is tracked and either a domain exists or git ignores the docs root - and 'git' otherwise, a fresh
// project included (keptOutOfGit in docs-repo.mts; the installers and stamp-docs-root.js seed by the same rule).
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_BYTES, CAPTURE_STAMP, CEILING_ROW_CHARS, COVERLESS_DOMAINS, HEAD_SNIFF_CHARS, HOOK_FOOTER, KNOWN_CEILINGS, MAP_DOMAINS, MAP_KEYS, MAX_SECTION_CHARS, WRITE_PASS_MS, declaredVersioning, key, mapNames, messageOf, overlayClash, overlayOwner, overrideFiles, safe, slug } from './docs-base.mts';
import type { AdrIndexResult } from './docs-base.mts';
import { bindDocs } from './docs-bind.mts';
import { memberRoots } from './docs-files.mts';
import type { DocsCtx } from './docs-ctx.mts';
// The code sits in the sibling parts docs-repo, docs-files, docs-versioning, docs-read, docs-write, docs-refs, docs-promote, docs-watch and docs-scan
// beside docs-base and docs-sections (copied with this file as engines; the 350-line cap). Each load of this file builds its OWN state object (ctx,
// typed in docs-ctx.mts) - docs-session.js loads the engine once per workspace root (a ?root= query) and once plain - and the parts take it as their first
// parameter, bound once by docs-bind.mts. A part holds no state of its own. This file keeps the load-time wiring, status, lint and the command block,
// and exports the names its callers read.

export { mapNames, RESERVED_DOMAIN_NAMES, HOOK_FOOTER, matches, VERSIONING_KEYS, key, shownFrom } from './docs-base.mts';

const ctx = {} as DocsCtx;
const bound = bindDocs(ctx);
export const { askRef, autoPromote, blobOf, blobsOf, branch, changedSince, deletedUnmerged, docFiles, docsMode, domainDir, domains, durableDomains, findFile, git, integrity, isMainline, isMapFile, loadWatch, mapDomain, namingSections, notOwnedOf, orientationState, outOfTime, parse, parseRef, protectedRef, recomputed, refRecomputed, refreshBaseMeta, resetDomains, sections, set, setDeadline, show, snapshot, unowned, versioningMismatch, watchHits, watchMerge, watchOf, watchesSourceRoot, where } = bound;
const { STALE, adrIndex, adrNew, ceilings, conflictView, domainFiles, fileDomain, gitVersioned, hasGit, isHistory, isShallow, notOwnedOverride, overlayDir, overlayNames, promote, prune, relKey, seedIds, shown, stale, toc, tracked, unpromotable, verifyBlock } = bound;

const ENTRY_FILE = fileURLToPath(new URL('./docs.js', import.meta.url));
// A query-suffixed load (a session's member load, `files --members`) is never the entry, so it runs no command.
const IS_MAIN = !import.meta.url.includes('?') && process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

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
ctx.DOCS_ROOT = DOCS_ROOT;
const DOCS = path.join(DOCS_ROOT, mapDomain());
export const BLOCK_FILE = path.join(DOCS, mapNames(mapDomain()).block);
const BRANCHES = path.join(DOCS_ROOT, '.branches');

// The Known ceilings register (ceilings in docs-refs.mts) at the map's home (mapDomain): awareness/ARCHITECTURE-AWARENESS.md, or architecture/ARCHITECTURE.md, the legacy home, before the move.
const CEILINGS_REF = `${mapDomain()}/${mapNames(mapDomain()).map}#${KNOWN_CEILINGS}`;
Object.assign(ctx, { ROOT, DOCS, BLOCK_FILE, BRANCHES, CEILINGS_REF, DEADLINE: null, OUT_OF_TIME: false, FILES: null,
    WIDTH: new Map(), DIFFS: new Map(), ADDED: new Map(), MAINLINE_CACHE: new Map(), ANCESTRY: new Map(), COMMITS: new Map(), FIRST_PARENT: new Map() });

const CUT = 'a git call ran out of time, so some sections were left as they were - run it again';

// The sections of one branch's overlay that a promote could not fold in, by the markers it left.
const conflictsOf = (dir: string): string[] => overrideFiles(path.join(dir, '.conflict')).map((f) => `${path.basename(path.dirname(f))}#${path.basename(f, '.md')}`);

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
    ownConflicts: b && gitRepo && !gitVersioned() && isMainline(b) ? conflictsOf(path.join(BRANCHES, safe(b))) : [],
    legacyDelta: MAP_DOMAINS.some((d) => fs.existsSync(path.join(DOCS_ROOT, d, 'BRANCH-DELTA.md'))),
    stranded,
    clash,
  };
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
        // (capture-awareness references/architecture-doc-shapes.md): no run may split it, so the cap would be a PROBLEM row nothing can close (audit 2026-10-20
        // C27, 5e550027 / 5e550093: 7,858 then 10,171 chars, red on every capture). Its size stays visible as a note.
        if (s.declaredId === KNOWN_CEILINGS && isMapFile(f) && MAP_KEYS.includes(relKey(f))) notes.push(`${key(f)}#${KNOWN_CEILINGS} is ${s.ownChars} chars (a row register: carried row for row, exempt from the ${MAX_SECTION_CHARS} cap; 'docs.js ceilings --prune' moves its closed rows to history)`);
        else problems.push(`oversized section (${s.ownChars} chars, cap ${MAX_SECTION_CHARS}): ${key(f)}#${s.declaredId || slug(s.heading)} - split it`);
      }
    }
    // A file the architecture capture wrote in its latest pass (its `Captured:` stamp, written within WRITE_PASS_MS of the
    // map) owes `covers` lines by its shape, so a rewrite that dropped them is a PROBLEM that run can fix; a file it did
    // not touch, a human-authored one or another domain's keeps the note, since the capture may not rewrite it (audit
    // 2026-10-20 C27, 5e550091: five rewritten reference files closed on the note alone).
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
  // Resolved through ALL THREE attempts the session hook makes (docs-session-ledger.mts resolveHit), in its order,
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
// A path as the globs spell it, however it was typed: './src/a.cs', an absolute path or a Windows one becomes 'src/a.cs'.
// A trailing '/' stays, and a path outside the project is left as typed.
function projectPath(typed: string): string
{
    const rel = shown(path.resolve(ROOT, typed));
    if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return typed;
    return /[\\/]$/.test(typed) ? `${rel}/` : rel;
}
// One line per doc file of this load's docs root: its key, where it sits and its size.
export const fileLines = (): string[] => docFiles().map((f) => `${key(f)}  ${shown(f)} (${fs.readFileSync(f, 'utf8').length} chars, ${sections(f).length} sections${isHistory(f) ? ', history' : ''})`);
// W4.1: each joined member's doc files under a `<member rel>/` prefix. The member's own engine load reads its docs root
// (the same step docs-session takes for a call in a member), and the env it changed is put back.
async function membersLines(): Promise<string[]> {
  const out: string[] = [];
  let lay: typeof import('./layout.mts');
  try { lay = require('./layout.mts') as typeof import('./layout.mts'); } catch { return out; }
  let n = 0;
  for (const m of await memberRoots(ROOT)) {
    const was = process.env.CLAUDE_PROJECT_DIR;
    const undo = lay.enterMember(m.root);
    try {
      process.env.CLAUDE_PROJECT_DIR = m.root;
      const engine = await import(import.meta.url + '?member=' + (++n)) as { fileLines: () => string[] };
      out.push(...engine.fileLines().map((l) => l.replace(/^(\S+ {2})/, `$1${m.rel}/`)));
    } catch { /* a member whose docs cannot be read is left out */ }
    finally { undo(); if (was === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = was; }
  }
  return out;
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
      const hits = where(args.map(projectPath));
      console.log(hits.length ? hits.map((s) => `${s.id} - ${s.heading} (${s.chars} chars)`).join('\n') : 'no section matches those paths');
    },
    files: () => {
      console.log(fileLines().join('\n'));
      if (args.includes('--members')) void membersLines().then((lines) => { if (lines.length) console.log(lines.join('\n')); });
    },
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
        if (!rows.length && !outOfTime()) { console.log('nothing merged'); return; }
        if (rows.length && rows.every((p) => p.locked)) { console.log('another promote is running: nothing promoted'); return; }
        for (const p of rows) {
          if (p.changed) docsLog({ event: 'promote', branch: p.branch, how: p.how, results: p.results });
          for (const x of p.results) console.log(`${p.branch} (${p.how}) ${x.id}: ${x.result}${x.why ? ` (${x.why})` : ''}`);
        }
        if (outOfTime()) { console.log(CUT); process.exit(1); }
        return;
      }
      const p = promote(String(args[0]));
      if (p.error !== undefined) { console.log(p.error); process.exit(1); }
      if (p.locked) { console.log('another promote is running: nothing promoted'); return; }
      if (p.changed) docsLog({ event: 'promote', branch: args[0], how: 'manual', results: p.results });
      for (const x of p.results) console.log(`${x.id}: ${x.result}${x.why ? ` (${x.why})` : ''}`);
      if (outOfTime() && !p.removed) { console.log(CUT); process.exit(1); }
      process.exit(p.results.some((x) => x.result === 'conflict') ? 1 : 0);
    },
    prune: () => {
      if (!args[0] && hasGit() && gitVersioned()) { console.log("git versioning: git carries the docs with the branch, so nothing is swept - 'prune <branch>' still drops one overlay by name"); return; }
      const d = prune(args[0]);
      if (d === null) { console.log('git gave no answer on the branches, so nothing was pruned - run it again'); process.exit(1); }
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
        ...(s.ownConflicts.length ? [`conflicts of this branch's own older version: ${s.ownConflicts.join(', ')} - 'show <file>#<id> --conflict ${s.branch}' prints both sides, and 'set' settles it`] : []),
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
      const hits = watchHits(files.map(projectPath), dirs.map(projectPath));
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
    console.log('usage: docs.js where <path...> | toc <file> | show <file>#<id>... [--conflict [branch]] | files [--members] | set <file>#<id> [textfile] [--expect <hash>] | hash <file>#<id> | status | stale | promote <branch>|--merged | prune [branch] | lint [domain [--map | --no-map]] | ceilings [--prune] | seed-ids | watch <path...> [--dir <dir...>] | watch-merge <domain> [--seed \'<JSON object>\'] [--own <key>...] [--kinds <prefix>...] [--kind <exact>...] [--doc <DOC>] < entries.json | adr new \'<title>\' | adr index');
    process.exit(cmd ? 1 : 0);
  }
}
if (IS_MAIN) Promise.resolve().then(main).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });