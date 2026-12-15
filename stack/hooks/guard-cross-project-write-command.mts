// PreToolUse gate (matchers: Write + Edit + NotebookEdit + Bash + Read + Grep + Glob, and a filesystem server's four write
// tools under any registration name - SYS-02, below): a session belongs to ONE
// project. Work in project A that turns out to need a change in project B - a sibling repo, a
// consumed package, a related service - is HANDED OFF, never applied: the session writes a task
// card for B and stops there. Reading B asks the user first, through the read half (THE READ HALF, below): deciding
// what B must do requires reading B, so a Yes opens that one call, and a No keeps the work inside the workspace.
//
// Why a hook and not prose: a cross-repo edit is a discrete event with a decidable test (does
// the write target resolve inside this project's root?), and the cost of getting it wrong is
// the expensive kind - a change landing in a repo whose tests, conventions, review and release
// this session never ran, invisible to the project that owns it.
//
// THE WORKSPACE IS THE BOUNDARY (the owner, 2026-11-11: 'child can go out of child project to parent, but not out of
// workspace, agent must ask me about it in current session and does not allow for subagents to go out of workspace').
// A project joined to a workspace writes anywhere under the workspace's top member - the root, a sibling, a project
// below - with no ask; a project in no workspace keeps its own root as the boundary. Past the boundary the stop goes through
// the helper (hook-prelude.mts askOrBlock): a prompt where a person can answer - a seat's too - and a plain deny where nobody can.
// Nothing the session was allowed opens anything for a SUBAGENT: a Yes at its prompt opens that one call, and where no prompt
// can show it reports the change and the main session hands it off; a
// command the guard could not read is stopped for it the same way, since it may write past the boundary. A
// member's memory folder stays read-only inside the workspace (R8, below).
//
// Writes inside the project root pass. Writes to the session's own scratch (the OS
// temp dir), to the Claude account dirs (~/.claude and the ~/.claude-<name> siblings - settings,
// memory; never their plugins/ code, THE INSTALLED PLUGINS' OWN CODE below), and to /dev pass.
// Everything else is asked about, through Claude Code's own permission prompt (hook-prelude.mts askOrBlock): a yes
// runs that one call, a no refuses it and the model writes the task card here or drops the change. Where nobody can
// answer (dontAsk, bypassPermissions, a print run, Cursor) the block is a deny with the same reason. A chat yes and a
// path the user typed open nothing; ALFRED_CODE_ALLOW_WRITE_OUTSIDE is the lever for a tree the project owns.
// On Bash the write-shaped verbs are judged where they actually land: a `cd`/`pushd` earlier in
// the same command moves the anchor for every relative path and every bare `git <mutating>` after
// it (`cd ../other && git commit` is the same write as `git -C ../other commit` - reproduced
// passing before this existed), while a `>` or a verb INSIDE a quoted string is prose, not a
// write (a commit message reading 'pipe > /other/f' blocked the commit - reproduced).
// A block is one JSON verdict (ask or deny) on stdout, exit 0 - exit 2 only on a Cursor deny; no output = allow. Fail-open on anything unparseable, on a root
// that cannot be resolved, and on a target that cannot be judged (an unexpanded variable, a
// relative path after `cd -` or `cd $DIR`).
// The command is read through shell-writes.mts `scanShell`: a wrapper, `bash -c '...'`, `eval`, a heredoc into a shell, a
// script FILE a shell runs and a git alias are read as what they run, and what the reader cannot read is asked, never
// passed (below). A target word is expanded by the module's one expander first (audit 2026-10-30 HK-13): `$HOME`,
// `${HOME}`, `~`, `$USERPROFILE` / `$env:USERPROFILE`, `$PWD` after a followed cd, `$CLAUDE_PROJECT_DIR`, a name the
// command assigned and `$(echo ...)`; and the write verbs include `curl -o`, `wget -O` / `-P`, `tar -C` / `tar cf`,
// `unzip -d`, `dd of=`, `patch`, `git init` / `clone` / `apply --directory` and .NET's `[IO.File]::` writes (HK-14).
// Out of model (audit 2026-10-20 refreshed this list): a path the shell COMPUTES (`$(...)`, a loop
// variable), `xargs rm` fed a listing and `find ... -delete` - the rm guard judges the last two for what they destroy.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossRead, layout } from './guard-cross-project-write-base.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { CrossRead, MemberMemory, MemoryDirs, Payload, ReadHit } from './guard-cross-project-write-types.mts';
import { HOME, INTERPRETER_SHELL_FAMILY, INTERPRETER_VALUE_OPTIONS, expandTilde, nearestRepoRoot, recordKind, sqliteTarget, untrackedLocal } from './guard-cross-project-write-helpers.mts';

const ENTRY_FILE = fileURLToPath(new URL('./guard-cross-project-write.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
type Prelude = typeof import('./hook-prelude.mts');
type ReadHitList = [ReadHit, ...ReadHit[]];
type ShellCmd = import('./shell-writes.mts').Cmd;
type TargetedCmd = ShellCmd & { redirs: Array<ShellCmd['redirs'][number] & { target: NonNullable<ShellCmd['redirs'][number]['target']> }> };

// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;


// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
let envOf: (env: Env, suffix: string) => string | undefined = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
// The stand-downs are read here and applied as PLUGIN-ONLY mode (THE INSTALLED PLUGINS' OWN CODE, below): every project
// runs one installed copy of the guards, so a write into it is judged under every stand-down - a repo never set up, the
// opt-out, `minimal`, a Cursor host - as the config guard's switch-off half is (the user's ruling of 2026-11-03, a side
// agent's note: 'Run it in every project'). Only the plugin copy standing down beside a copied twin leaves at once - the
// twin judges the same write. R86: a repo never set up gets no block row.
let off = false;
guardCrossProjectWriteState.unsetRepo = false;
if (IS_MAIN) {
  let twin = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    envOf = prelude.envOf;
    off = prelude.standDown('guard-cross-project-write');
    twin = off && prelude.yieldToCopiedTwin('guard-cross-project-write');
    guardCrossProjectWriteState.unsetRepo = off && prelude.neverSetUp();
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (twin) process.exit(0);
}
guardCrossProjectWriteState.payload = undefined!;
try {
  guardCrossProjectWriteState.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // unparseable stdin - don't block
}
if (!guardCrossProjectWriteState.payload || typeof guardCrossProjectWriteState.payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorStandDown(guardCrossProjectWriteState.payload, ENTRY_FILE); } catch { /* no prelude: run */ }
// Stood down by any gate: only a write into the installed plugins' code is judged (above).
guardCrossProjectWriteState.PLUGIN_ONLY = off || cursorOff;

// B6 (session audit fixes): a `sqlite3` database and an interpreter's path argument past the workspace ask like a write.
const SQLITE_VERB = /^sqlite3?$/;
const INTERPRETER_VERB = /^(?:python[\d.]*|node|ruby|perl|bash|sh)$/;
const INTERPRETER_FAMILY = Object.freeze({ python: /^python/, node: /^node$/, ruby: /^ruby$/, perl: /^perl$/ });
const SYSTEM_TOOL_ROOTS = Object.freeze(['/usr', '/bin', '/sbin', '/opt', '/etc', '/dev', '/System', '/Library', '/Applications', '/private/etc']);
// The Windows system folders, named by the environment (L1-16): the compare folds case on win32, where a path's case is free.
const WINDOWS_SYSTEM_ROOT_ENV = Object.freeze(['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'SystemRoot', 'windir']);
const SQLITE_WRITE_WHAT = 'a sqlite3 database';
const INTERPRETER_PATH_WHAT = 'call on a path';

// What the shell command reads past the boundary (THE READ HALF, below), kept until the call's own verdict: a block of the
// write half takes it into its prompt (`blockCall`), and a call nothing else blocked asks for it when it exits. Declared
// here, above the exit wrapper, which runs on every exit - the ones before the shell section too.
guardCrossProjectWriteState.readHits = null;
const hasReadHits = (hits: ReadHit[] | null): hits is ReadHitList => hits !== null && hits.length > 0;

// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
  const exit: typeof process.exit = process.exit.bind(process);
  process.exit = (code) => {
    if (code === 0 && !global.BLOCK_VERDICT && hasReadHits(guardCrossProjectWriteState.readHits)) {
      const hits = guardCrossProjectWriteState.readHits;
      guardCrossProjectWriteState.readHits = null;
      askRead(hits); // exits: the wrapper runs again with the verdict set
    }
    if ((code === 2 || global.BLOCK_VERDICT) && !guardCrossProjectWriteState.unsetRepo) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || guardCrossProjectWriteState.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(guardCrossProjectWriteState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: guardCrossProjectWriteState.payload.hook_event_name || guardCrossProjectWriteState.payload.tool_name || '',
          tool: guardCrossProjectWriteState.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: guardCrossProjectWriteState.payload.agent_id || null,
          tool_use_id: guardCrossProjectWriteState.payload.tool_use_id || null,
          reason: (global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0]?.slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as Prelude).verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  };
})();

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: string) {
  if (hasReadHits(guardCrossProjectWriteState.readHits)) { text = crossReader().joinRead(text, readPrompt(guardCrossProjectWriteState.readHits)); guardCrossProjectWriteState.readHits = null; }
  let code = 2;
  try { const p = (require('./hook-prelude.mts') as Prelude); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-cross-project-write', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
const cwd0 = guardCrossProjectWriteState.payload.cwd || process.cwd();
const root = process.env.CLAUDE_PROJECT_DIR || nearestRepoRoot(cwd0) || cwd0;
if (!root || !fs.existsSync(root)) process.exit(0); // no resolvable root - nothing to compare against
// Compare REAL paths on both sides or the gate misfires: on macOS /tmp is a symlink to
// /private/tmp and os.tmpdir() reports the /var/folders form of an already-/private path, so a
// raw string comparison calls the project's own file 'outside' and an allowed temp dir 'unknown'
// (both reproduced by this hook's tests before this existed). A target that does not exist yet
// has no realpath, so resolve the deepest ancestor that does and re-attach the remainder.
// Git Bash / MSYS spell a Windows path in POSIX MOUNT form - `/c/Users/...`, or `/cygdrive/c/...`.
// node on win32 does not know that spelling: path.resolve turns `/c/Users/u/AppData/Local/Temp/x`
// into a path on the CURRENT drive (`\c\Users\...`), which is neither the project nor the temp
// allowance, so a session cleaning up its own scratch was blocked (reported from a Windows session;
// the mis-resolve is pinned in this hook's tests through path.win32). Translate the mount form to
// the drive form before ANY resolution. Off Windows that same spelling is a real POSIX path and is
// never touched.
// The translation is shell-writes.mts's one home (2.1.5 M8); without the module a path is taken as written.
guardCrossProjectWriteState.nativePath = (p) => String(p);
guardCrossProjectWriteState.resolveOn = null;
try { ({ resolveOn: guardCrossProjectWriteState.resolveOn, nativePath: guardCrossProjectWriteState.nativePath } = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* an install without it */ }
// The NATIVE realpath returns the on-disk letter case (and a Windows 8.3 short name in full); the JS one keeps
// the case it is given, so `c:\...\proj\x.ts` against a root spelled `C:\...` read as outside (2.1.5 M9). A path
// that does not exist yet has no on-disk case, so on win32 the compare below folds case as well.
const real = (p: string): string => { try { return (fs.realpathSync.native || fs.realpathSync)(p); } catch { return path.resolve(p); } };
const fold = (p: unknown): string => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));
// Memoised for the run: allowed() resolves a target, then inside() resolves it again against the root and every
// allowance - about ten climbs of existsSync plus a native realpath per write, and a 245KB chain of cd steps cost 8s
// of CPU on Windows, where each of those calls is slow (2.1.7, the windows-2025 job). Nothing on disk changes while
// the hook judges a command that has not run.
guardCrossProjectWriteState.realishSeen = new Map();
guardCrossProjectWriteState.realExisting = new Map(); // a folder -> its real path, or null when it does not exist
// The climb reads the cache first and touches the disk top-down from the deepest folder it already knows: a folder
// that does not exist has no children, so `cd pkg9 && cp a b9` costs one existsSync, never one per level.
function realish(p: string): string {
  const key = String(p);
  if (guardCrossProjectWriteState.realishSeen.has(key)) return (guardCrossProjectWriteState.realishSeen.get(key) as string);
  // `/` from a C: project is C:\, whatever drive this hook process started on (shell-writes.mts resolveOn)
  const abs = guardCrossProjectWriteState.resolveOn ? guardCrossProjectWriteState.resolveOn(p, guardCrossProjectWriteState.ROOT) : path.resolve(guardCrossProjectWriteState.nativePath(p));
  const chain = [abs]; // abs, its parent, ... up to the deepest folder the cache knows EXISTS, or the filesystem root
  const knownReal = (d: string) => guardCrossProjectWriteState.realExisting.has(d) && guardCrossProjectWriteState.realExisting.get(d) !== null;
  for (let i = 0; i < 64 && !knownReal((chain[chain.length - 1] as string)); i++) {
    const up = path.dirname((chain[chain.length - 1] as string));
    if (up === chain[chain.length - 1]) break;
    chain.push(up);
  }
  let out = null;
  let known = -1; // the index in `chain` of the deepest folder found to exist
  for (let i = chain.length - 1; i >= 0; i--) {
    const dir = (chain[i] as string);
    if (!guardCrossProjectWriteState.realExisting.has(dir)) guardCrossProjectWriteState.realExisting.set(dir, fs.existsSync(dir) ? real(dir) : null);
    if (guardCrossProjectWriteState.realExisting.get(dir) === null) {
      for (let j = i - 1; j >= 0; j--) guardCrossProjectWriteState.realExisting.set((chain[j] as string), null); // below a missing folder nothing exists
      break;
    }
    known = i;
  }
  if (known >= 0) out = path.join((guardCrossProjectWriteState.realExisting.get((chain[known] as string)) as string), ...chain.slice(0, known).reverse().map((d) => path.basename(d)));
  if (out === null) out = abs;
  guardCrossProjectWriteState.realishSeen.set(key, out);
  return out;
}
guardCrossProjectWriteState.ROOT = real(root);

// Anything under one of these may be written even though it is outside the project: the
// session's own scratch, the account-level Claude config (memory writes land here - blocking
// them breaks the memory system), the hook log dir, and device files. ALFRED_CODE_ALLOW_WRITE_OUTSIDE
// is the deliberate escape hatch: a list of extra roots (colon-separated, semicolon on Windows; a
// leading ~ expands) for the rare project that really does own a second tree (a generated-output
// dir, a deploy checkout). Each resolves with realish, not real: an allowance for a tree not created yet
// resolves through its existing ancestor exactly as a target does - real() kept a missing path as written, so an
// 8.3 short name or a link never met its target (measured on windows-latest).
// A relocated account dir (CLAUDE_CONFIG_DIR outside ~/.claude*) holds the same memory writes, and the harness's own
// scratch root (/tmp/claude-<uid>) is listed on its own so a project kept under /tmp, which drops /tmp itself by the
// containment rule below, can still write it (audit 2026-10-08 row 37).
const UID = typeof process.getuid === 'function' ? process.getuid() : null;
const allowRoots = ([
  os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/dev',
  ...(UID != null ? [`/tmp/claude-${UID}`, `/private/tmp/claude-${UID}`] : []),
  envOf(process.env, 'HOOK_LOG_DIR'),
  ...(HOME ? [path.join(HOME, '.claude')] : []),
  process.env.CLAUDE_CONFIG_DIR || '',
  ...(envOf(process.env, 'ALLOW_WRITE_OUTSIDE') || '').split(path.delimiter).map((s) => s.trim()),
].filter(Boolean) as string[]).map(expandTilde).map(realish);

function inside(target: string, dir: string): boolean {
  const t = fold(realish(target));
  const d = fold(dir);
  return t === d || t.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
}
// An allowance that CONTAINS the project root would swallow the whole gate - every sibling
// repo would sit inside it too. On macOS os.tmpdir() is under /var/folders, so a project
// worked on from a temp dir is exactly that case (it is how this hook's own tests run).
guardCrossProjectWriteState.effectiveAllow = allowRoots.filter((d) => !inside(guardCrossProjectWriteState.ROOT, d));
// F14 (the 2026-10-28 workspace run): a project kept under the harness's scratch root drops that whole root by the rule
// above, and with it this session's own scratchpad. Only <scratch root>/<one segment>/<session id> comes back - never
// another session's folder, and never a folder that holds the project itself.
guardCrossProjectWriteState.SESSION_ID = typeof guardCrossProjectWriteState.payload.session_id === 'string' && /^[\w-]+$/.test(guardCrossProjectWriteState.payload.session_id) ? guardCrossProjectWriteState.payload.session_id : null;
guardCrossProjectWriteState.droppedScratch = UID == null ? [] : [`/tmp/claude-${UID}`, `/private/tmp/claude-${UID}`].map(realish)
  .filter((s) => !guardCrossProjectWriteState.effectiveAllow.some((d) => fold(d) === fold(s)));
function sessionScratchAllowed(target: string): boolean {
  if (!guardCrossProjectWriteState.SESSION_ID) return false;
  const t = realish(target);
  return guardCrossProjectWriteState.droppedScratch.some((s) => {
    if (!inside(t, s)) return false;
    const [segment, sid] = path.relative(s, t).split(path.sep);
    if (!segment || sid === undefined || fold(sid) !== fold(guardCrossProjectWriteState.SESSION_ID)) return false;
    return !inside(guardCrossProjectWriteState.ROOT, path.join(s, segment, sid));
  });
}
// ALFRED_CODE_ALLOW_WRITE_OUTSIDE is the permanent lever for a tree the project owns. A block asks the user through the
// permission prompt each time it fires (hook-prelude.mts askOrBlock); nothing the user typed or answered opens it.
// A call reached without layout.mts fails as a call on null always did: the TypeError is caught where the old code caught it.
function layoutReader(): typeof import('./layout.mts')
{
  if (!layout) throw new TypeError('layout.mts did not load');
  return layout;
}
// ~/.claude-<name> account dirs (a second account's CLAUDE_CONFIG_DIR) are siblings of ~/.claude, matched by prefix.
// The prefix is dropped only when the project itself sits under such a dir (the containment rule above) -
// checking whether the project sat under HOME instead disabled it for every real project, and a
// second account's memory writes were blocked (reproduced).
guardCrossProjectWriteState.spacePrefix = HOME ? real(HOME) + path.sep + '.claude-' : null;
guardCrossProjectWriteState.spaceOk = guardCrossProjectWriteState.spacePrefix && !fold(guardCrossProjectWriteState.ROOT).startsWith(fold(guardCrossProjectWriteState.spacePrefix));
// A LINKED WORKTREE of this project's own repository is the project (audit 2026-10-11 SD16, session 5e550020: two Edits
// in a `git worktree add` sibling the session had just made were blocked as another project, and the ask that followed
// ended in the worktree's removal - 569.1k). Judged from the files git itself writes, no git call: the nearest folder
// holding `.git` above the target, its `.git` FILE's `gitdir:` line, and that gitdir's `commondir` - the common git dir
// must be this ROOT's own.
function commonGitDir(dir: string): string | null {
  try {
    const dotGit = path.join(dir, '.git');
    const st = fs.statSync(dotGit);
    if (st.isDirectory()) return fold(real(dotGit));
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    if (!m) return null;
    const gitdir = path.resolve(dir, guardCrossProjectWriteState.nativePath(m[1]));
    let common = gitdir;
    try { common = path.resolve(gitdir, guardCrossProjectWriteState.nativePath(fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim())); } catch { /* a gitdir with no commondir is its own */ }
    return fold(real(common));
  } catch { return null; }
}
function gitTopOf(p: string): string | null {
  let dir = p;
  for (let i = 0; i < 64; i++) {
    if (holdsGit(dir)) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}
guardCrossProjectWriteState.rootCommon = undefined;
function sameRepoWorktree(t: string): boolean {
  if (guardCrossProjectWriteState.rootCommon === undefined) { const top = gitTopOf(guardCrossProjectWriteState.ROOT); guardCrossProjectWriteState.rootCommon = top ? commonGitDir(top) : null; }
  if (!guardCrossProjectWriteState.rootCommon) return false;
  const top = gitTopOf(t);
  return !!top && commonGitDir(top) === guardCrossProjectWriteState.rootCommon;
}
// R8 (release 3): a linked workspace member's memory folder is read-only from here (D3) - every member's, past 200
// characters the one `-<hash>` folder Claude Code names for it (R068; on Windows every `<first 200>-*` match) - so it is
// judged before the account-dir allowance that holds it. A folder that is also one of this
// project's own (a shared account-level value) is its own memory, and so is one of its own nested inside a member's.
guardCrossProjectWriteState.memoryDirs = undefined;
function memoryOf(): MemoryDirs {
  if (guardCrossProjectWriteState.memoryDirs !== undefined) return guardCrossProjectWriteState.memoryDirs;
  guardCrossProjectWriteState.memoryDirs = { members: [], own: [] };
  try {
    if (!layout || typeof layout.memoryDirsOf !== 'function' || !layout.workspaceOn({ env: process.env, projectRoot: guardCrossProjectWriteState.ROOT })) return guardCrossProjectWriteState.memoryDirs;
    const own = layout.memoryDirsOf(guardCrossProjectWriteState.ROOT).map(realish);
    const ownKeys = new Set(own.map(fold));
    const members: MemberMemory[] = [];
    for (const m of layout.workspaceChain(layout.chainProjectOf(guardCrossProjectWriteState.ROOT)).members) {
      for (const d of layout.memoryDirsOf(m.root)) {
        const dir = realish(d);
        // A folder holding this project is no member memory to it (a deny there would bar its own files).
        if (!ownKeys.has(fold(dir)) && !inside(guardCrossProjectWriteState.ROOT, dir)) members.push({ dir, root: m.root });
      }
    }
    guardCrossProjectWriteState.memoryDirs = { members, own };
  } catch { /* fail open: no member memory to guard */ }
  return guardCrossProjectWriteState.memoryDirs;
}
// The session's boundary past its own project: the top member of its workspace chain, or null in no workspace (the
// switch off, a parent that does not point back, a record that cannot be read, a top member that holds the home folder -
// each leaves the project as the boundary).
guardCrossProjectWriteState.boundary = undefined;
function workspaceTop(): string | null {
  if (guardCrossProjectWriteState.boundary !== undefined) return guardCrossProjectWriteState.boundary;
  guardCrossProjectWriteState.boundary = null;
  try {
    if (!layout || typeof layout.workspaceChain !== 'function' || !layout.workspaceOn({ env: process.env, projectRoot: guardCrossProjectWriteState.ROOT })) return guardCrossProjectWriteState.boundary;
    const { members } = layout.workspaceChain(layout.chainProjectOf(guardCrossProjectWriteState.ROOT));
    const top = members.length ? realish((members[members.length - 1] as { root: string }).root) : null;
    if (top && !(HOME && inside(HOME, top))) guardCrossProjectWriteState.boundary = top; // a top holding the home folder opens nothing
  } catch { guardCrossProjectWriteState.boundary = null; }
  return guardCrossProjectWriteState.boundary;
}
// A dispatched agent: refused past the boundary, with no ask and nothing the session was allowed.
guardCrossProjectWriteState.SEAT = Boolean(guardCrossProjectWriteState.payload.agent_id);
// Member memory is compared case-folded on darwin too (R071): realish fixes the case only of a folder that exists, and
// APFS opens either spelling, so `-ROOT/memory` reached a member's folder not made yet. Only this deny side folds there -
// an allowance folded on a case-sensitive volume would open a sibling.
const memFold = (p: unknown): string => (process.platform === 'win32' || process.platform === 'darwin' ? String(p).toLowerCase() : String(p));
const memInside = (target: string, dir: string): boolean => {
  const t = memFold(realish(target));
  const d = memFold(dir);
  return t === d || t.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
};
// A target holding a glob (R072) is a member's memory when it CAN expand into one: its segments match the folder's in
// order (`*` and `?` within a segment, a `[...]` class) until the folder's run out, the rest anything - and a `**`
// segment (bash globstar) matches any number of folders, none included (final review m5: it counted as one).
const GLOB_CHAR = /[*?[]/;
const segGlob = (seg: string): RegExp => new RegExp(`^${seg.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^')}$`, 's');
function globReaches(target: string, dir: string): boolean {
  const t = memFold(realish(target)).split(path.sep);
  const d = memFold(dir).split(path.sep);
  const seen: Map<number, boolean> = new Map();
  const segMatch = (pat: string, seg: string): boolean => {
    if (!GLOB_CHAR.test(pat)) return pat === seg;
    try { return segGlob(pat).test(seg); } catch { return true; }
  };
  const reach = (i: number, j: number): boolean => {
    if (j === d.length) return true;
    if (i === t.length) return false;
    const key = i * (d.length + 1) + j;
    if (seen.has(key)) return (seen.get(key) as boolean);
    const ok = t[i] === '**' ? reach(i + 1, j) || reach(i, j + 1) : segMatch((t[i] as string), (d[j] as string)) && reach(i + 1, j + 1);
    seen.set(key, ok);
    return ok;
  };
  return reach(0, 0);
}
function memberMemory(t: string): MemberMemory | null {
  const { members, own } = memoryOf();
  const hit = members.find((m) => memInside(t, m.dir)) || (GLOB_CHAR.test(String(t)) && members.find((m) => globReaches(t, m.dir)));
  return hit && !own.some((o) => memInside(o, hit.dir) && memInside(t, o)) ? hit : null;
}
// The memory folder the user's own settings name (real path), asked once: the write half's ownMemory and the read half's
// trustedReadMemory both read it, and each ask can start git.
guardCrossProjectWriteState.memoryFolder = undefined;
function trustedMemoryFolder(): string | null {
  if (guardCrossProjectWriteState.memoryFolder === undefined) {
    guardCrossProjectWriteState.memoryFolder = null;
    try {
      const dir = layout && typeof layout.trustedMemoryDir === 'function' ? layout.trustedMemoryDir(guardCrossProjectWriteState.ROOT, { untracked: untrackedLocal }) : null;
      if (dir) guardCrossProjectWriteState.memoryFolder = realish(dir);
    } catch { /* fail closed: no allowance */ }
  }
  return guardCrossProjectWriteState.memoryFolder;
}
function ownMemory(t: string): boolean {
  const dir = trustedMemoryFolder();
  return dir !== null && !inside(guardCrossProjectWriteState.ROOT, dir) && !(HOME && inside(HOME, dir)) && inside(t, dir);
}
function memoryBlock(what: string, shown: string, hit: MemberMemory) {
  global.BLOCK_DETAIL = { branch: 'ancestor-memory' };
  const { own } = memoryOf();
  const mine = own.length === 1 ? `This project's own memory is ${own[0]}.`
    : own.length ? `This project's own memory: ${own.join(', ')}.` : 'This project has no memory folder of its own yet.';
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', the memory of ${hit.root} - a workspace member's memory is read-only from a\n` +
    `project below it. ${mine} A note that member should keep is written from its own session.`,
  );
}
// THE INSTALLED PLUGINS' OWN CODE (the ~/.claude gap; the user's design of 2026-11-03): the account dir is an allowance
// because memory lands there - and so did `<account>/plugins/`, whose cache holds the very guards that judge this session,
// beside the install and marketplace registries; an Edit of `.../stack/hooks/guard-catastrophic-rm.js` switched that guard
// off unjudged. So `plugins/` under `~/.claude`, `CLAUDE_CONFIG_DIR` and every `~/.claude-<name>` - minus `plugins/data/`,
// where a plugin keeps its own state (`${CLAUDE_PLUGIN_DATA}`) - and the running plugin's own root (`CLAUDE_PLUGIN_ROOT`,
// wherever a `--plugin-dir` puts it) count as outside: a write there, or a removal of a folder holding one, is asked
// (`pluginBlock`) - in EVERY project, under every stand-down (PLUGIN_ONLY, at the top), since every project runs the one
// installed copy, and minus a plugin's own folder (`pluginsOwnFolder`, below). The project's own files pass first, so a
// plugin developed in this project is untouched. What opens it:
// an ALLOW_WRITE_OUTSIDE entry naming the tree or a folder in it - never a broader one (the whole account dir is the allowance this carve-out narrows).
guardCrossProjectWriteState.PLUGIN_TREES = [...new Set([HOME ? path.join(HOME, '.claude') : '', process.env.CLAUDE_CONFIG_DIR || '']
  .filter(Boolean).map((d) => realish(path.join(expandTilde(d), 'plugins'))))];
guardCrossProjectWriteState.PLUGIN_ROOT = process.env.CLAUDE_PLUGIN_ROOT ? realish(guardCrossProjectWriteState.nativePath(expandTilde(process.env.CLAUDE_PLUGIN_ROOT))) : null;
guardCrossProjectWriteState.OWN_ALLOW = (envOf(process.env, 'ALLOW_WRITE_OUTSIDE') || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean)
  .map(expandTilde).map(realish).filter((d) => !inside(guardCrossProjectWriteState.ROOT, d));
const PLUGIN_STATE = 'data';
// A PLUGIN'S OWN FOLDER passes (the user's ruling of 2026-11-03, 'Let a plugin's own folder pass'): a folder right under
// `plugins/` named after a plugin that account's installed_plugins.json lists - claude-hud keeps its config in
// `plugins/claude-hud/`, and its setup and /claude-hud:configure asked once per session. Never the core's own name, never
// a name Claude Code keeps there itself (`CLAUDE_OWNED`), and with no readable registry no folder passes - so the cache,
// the marketplaces, the store, the registries and any name Claude Code adds later still ask.
guardCrossProjectWriteState.CORE_NAME = (() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).CORE_PLUGIN; } catch { return 'alfred-code'; } })();
const CLAUDE_OWNED = new Set(['cache', 'marketplaces', 'data', 'store', 'synced', 'repos', '.trash'].map(fold));
guardCrossProjectWriteState.installedNames = new Map();
function pluginsOwnFolder(tree: string, t: string): boolean {
  if (!inside(t, tree) || fold(t) === fold(tree)) return false;
  const first = t.slice(tree.length).split(path.sep).filter(Boolean)[0] || '';
  const name = fold(first);
  if (!name || CLAUDE_OWNED.has(name) || name === fold(guardCrossProjectWriteState.CORE_NAME)) return false;
  if (!guardCrossProjectWriteState.installedNames.has(tree)) {
    const names = new Set<string>();
    try {
      const reg = JSON.parse(fs.readFileSync(path.join(tree, 'installed_plugins.json'), 'utf8'));
      const plugins = reg && reg.plugins && typeof reg.plugins === 'object' && !Array.isArray(reg.plugins) ? reg.plugins : {};
      for (const id of Object.keys(plugins)) if (id.includes('@')) names.add(fold(id.slice(0, id.indexOf('@'))));
    } catch { /* no readable registry: no plugin's folder passes */ }
    guardCrossProjectWriteState.installedNames.set(tree, names);
  }
  return (guardCrossProjectWriteState.installedNames.get(tree) as Set<string>).has(name);
}
// The carved tree `t` (realish) lies in, or null.
function pluginTree(t: string): string | null {
  for (const p of guardCrossProjectWriteState.PLUGIN_TREES) if (inside(t, p) && !inside(t, path.join(p, PLUGIN_STATE))) return pluginsOwnFolder(p, t) ? null : p;
  if (guardCrossProjectWriteState.spacePrefix && fold(t).startsWith(fold(guardCrossProjectWriteState.spacePrefix))) {
    const [name, seg, sub] = t.slice(guardCrossProjectWriteState.spacePrefix.length).split(path.sep);
    const tree = guardCrossProjectWriteState.spacePrefix + name + path.sep + seg;
    if (name && seg && fold(seg) === fold('plugins') && !(sub && fold(sub) === fold(PLUGIN_STATE))) return pluginsOwnFolder(tree, t) ? null : tree;
  }
  if (guardCrossProjectWriteState.PLUGIN_ROOT && inside(t, guardCrossProjectWriteState.PLUGIN_ROOT)) return guardCrossProjectWriteState.PLUGIN_ROOT;
  return null;
}
// The carved tree a REMOVAL of `t` takes with it: `t` holds one (`rm -rf ~/.claude`, `rm -rf ~/.claude-work`, a folder
// above every `~/.claude-<name>`), or lies in one.
function pluginTreeRemoved(t: string): string | null {
  // only a tree that exists: a home with no plugins folder holds no plugin code to lose
  const held = [...guardCrossProjectWriteState.PLUGIN_TREES, ...(guardCrossProjectWriteState.PLUGIN_ROOT ? [guardCrossProjectWriteState.PLUGIN_ROOT] : [])].find((p) => inside(p, t) && fs.existsSync(p));
  if (held) return held;
  if (guardCrossProjectWriteState.spacePrefix) {
    const ft = fold(t);
    const fp = fold(guardCrossProjectWriteState.spacePrefix);
    // `t` is a `~/.claude-<name>` folder itself, or a folder holding them all
    const name = ft.startsWith(fp) ? t.slice(guardCrossProjectWriteState.spacePrefix.length) : null;
    if (name && !name.includes(path.sep) && fs.existsSync(path.join(t, 'plugins'))) return guardCrossProjectWriteState.spacePrefix + name + path.sep + 'plugins';
    if (fp.startsWith(fold(t.endsWith(path.sep) ? t : t + path.sep))) {
      // a folder above them all: the first `~/.claude-<name>/plugins` that exists
      let names: string[] = [];
      try { names = fs.readdirSync(path.dirname(guardCrossProjectWriteState.spacePrefix)); } catch { names = []; }
      const base = path.basename(guardCrossProjectWriteState.spacePrefix);
      const hit = names.find((n) => n.startsWith(base) && n.length > base.length && fs.existsSync(path.join(path.dirname(guardCrossProjectWriteState.spacePrefix as string), n, 'plugins')));
      if (hit) return path.join(path.dirname(guardCrossProjectWriteState.spacePrefix), hit, 'plugins');
    }
  }
  return pluginTree(t);
}
// Whether the user's own allowances open `t` inside a carved tree.
const pluginOpened = (t: string, tree: string): boolean => guardCrossProjectWriteState.OWN_ALLOW.some((d) => inside(t, d) && inside(d, tree));
function allowed(target: string): boolean {
  const t = realish(target);
  if (inside(t, guardCrossProjectWriteState.ROOT)) return true;
  if (guardCrossProjectWriteState.PLUGIN_ONLY) { const carved = pluginTree(t); return !carved || pluginOpened(t, carved); }
  if (memberMemory(t)) return false;
  const tree = pluginTree(t);
  if (tree) return pluginOpened(t, tree);
  if (ownMemory(t)) return true;
  const top = workspaceTop();
  if (top && inside(t, top)) return true; // anywhere in the session's workspace
  if (guardCrossProjectWriteState.effectiveAllow.some((d) => inside(t, d)) || sessionScratchAllowed(t)) return true;
  if (guardCrossProjectWriteState.spaceOk && fold(t).startsWith(fold(guardCrossProjectWriteState.spacePrefix))) return true;
  if (sameRepoWorktree(t)) return true;
  return false;
}
// THE TRANSCRIPT IS THE RECORD (final review 2026-10-30, FC): every receipt and hook reads the session's transcript for
// the user's own answers, and the config dir is a write allowance (memory lands there) - so a Write, an Edit or a shell
// append could forge an answer row. Inside the config dir (`CLAUDE_CONFIG_DIR`, else `~/.claude`) a write to or removal
// of a `*.jsonl` under `projects/` - and of the payload's own `transcript_path`, wherever it lives - is denied, and so is
// removing a folder that holds one or copying into a folder that holds one directly. No receipt or allowance opens it:
// the record is what every receipt reads. Reading another project's transcript asks the user first; this session's own stays open.
const CONFIG_DIR = (() => {
  const d = process.env.CLAUDE_CONFIG_DIR || (HOME ? path.join(HOME, '.claude') : '');
  return d ? realish(expandTilde(d)) : null;
})();
guardCrossProjectWriteState.PROJECTS_DIR = CONFIG_DIR ? realish(path.join(CONFIG_DIR, 'projects')) : null;
guardCrossProjectWriteState.TRANSCRIPT = typeof guardCrossProjectWriteState.payload.transcript_path === 'string' && guardCrossProjectWriteState.payload.transcript_path ? realish(expandTilde(guardCrossProjectWriteState.payload.transcript_path)) : null;
const RECORD_FILE = /\.jsonl$/i;
const RECORDS_NEAR_ROOT = !!((guardCrossProjectWriteState.TRANSCRIPT && inside(guardCrossProjectWriteState.TRANSCRIPT, guardCrossProjectWriteState.ROOT)) || (guardCrossProjectWriteState.PROJECTS_DIR && (inside(guardCrossProjectWriteState.PROJECTS_DIR, guardCrossProjectWriteState.ROOT) || inside(guardCrossProjectWriteState.ROOT, guardCrossProjectWriteState.PROJECTS_DIR))));
// Whether removing a folder removes a record: the payload's own transcript under it, or a `.jsonl` under projects/ - a
// bounded walk (5,000 entries), past which it is taken to hold one.
function holdsRecord(dir: string): boolean {
  if (guardCrossProjectWriteState.TRANSCRIPT && inside(guardCrossProjectWriteState.TRANSCRIPT, dir)) return true;
  if (!guardCrossProjectWriteState.PROJECTS_DIR) return false;
  const start = inside(dir, guardCrossProjectWriteState.PROJECTS_DIR) ? dir : inside(guardCrossProjectWriteState.PROJECTS_DIR, dir) ? guardCrossProjectWriteState.PROJECTS_DIR : null;
  if (!start) return false;
  const stack = [start];
  let seen = 0;
  while (stack.length) {
    const d = (stack.pop() as string);
    let entries: import('fs').Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (++seen > 5000) return true;
      if (e.isDirectory()) stack.push(path.join(d, e.name));
      else if (RECORD_FILE.test(e.name)) return true;
    }
  }
  return false;
}
// A copy or move INTO a folder lands on `<folder>/<name>`: a record when the folder holds one directly.
function intoRecords(dir: string): boolean {
  if (guardCrossProjectWriteState.TRANSCRIPT && fold(path.dirname(guardCrossProjectWriteState.TRANSCRIPT)) === fold(dir)) return true;
  if (!guardCrossProjectWriteState.PROJECTS_DIR || !inside(dir, guardCrossProjectWriteState.PROJECTS_DIR)) return false;
  try { return fs.readdirSync(dir).some((n) => RECORD_FILE.test(n)); } catch { return false; }
}
function recordAt(target: string, kind: string | null): string | null {
  const t = realish(target);
  if (guardCrossProjectWriteState.TRANSCRIPT && fold(t) === fold(guardCrossProjectWriteState.TRANSCRIPT)) return t;
  if (guardCrossProjectWriteState.PROJECTS_DIR && RECORD_FILE.test(t) && inside(t, guardCrossProjectWriteState.PROJECTS_DIR)) return t;
  if (kind === 'remove' && holdsRecord(t)) return t;
  if (kind === 'into' && intoRecords(t)) return t;
  return null;
}
function recordBlock(what: string, shown: string) {
  global.BLOCK_DETAIL = { branch: 'transcript' };
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', which is or holds a session transcript - the record every receipt and hook\n` +
    `reads for the user's own answers. Nothing in a session writes, edits or removes one, and no receipt or allowance\n` +
    `opens it. Reading another project's transcript asks the user first; this session's own stays open. Drop this step; a note to keep goes in the project's memory folder.\n`,
  );
}
// Resolve the way the session sees it: the hook subprocess's cwd is not the Bash tool's persisted cwd, which the payload
// carries as `cwd` - so a shell path is anchored there (SHELL_CWD, the anchor the rm and config guards use), and a
// file-tool path, which the tools take absolute, at the project root. From `proj/sub`, `echo hi > ../x.txt` lands in
// the project and was blocked; from a sibling checkout `echo hi > x.txt` lands outside and passed (audit 2026-10-08
// row 23). A cwd that is missing, relative or gone is the project root, as before.
guardCrossProjectWriteState.SHELL_CWD = (() => {
  const c = typeof guardCrossProjectWriteState.payload.cwd === 'string' && guardCrossProjectWriteState.payload.cwd ? guardCrossProjectWriteState.nativePath(guardCrossProjectWriteState.payload.cwd) : '';
  return c && path.isAbsolute(c) && fs.existsSync(c) ? real(c) : guardCrossProjectWriteState.ROOT;
})();
function resolveTarget(p: string, base?: string | null | undefined): string {
  const n = guardCrossProjectWriteState.nativePath(p);
  if (path.isAbsolute(n)) return n;

  return path.resolve(base || guardCrossProjectWriteState.ROOT, n);
}

const docsRoot = docsRootEnv();
// Name the other PROJECT, not the file: its repo root when one is findable (the nearest
// ancestor holding a .git), else the first path segment that diverges from this project.
guardCrossProjectWriteState.gitAt = new Map(); // a folder -> whether it holds a .git, for the run
const holdsGit = (dir: string): boolean => { if (!guardCrossProjectWriteState.gitAt.has(dir)) guardCrossProjectWriteState.gitAt.set(dir, fs.existsSync(path.join(dir, '.git'))); return (guardCrossProjectWriteState.gitAt.get(dir) as boolean); };
function otherProjectName(target: string): string {
  let dir = path.dirname(realish(target));
  for (let i = 0; i < 64; i++) {
    if (holdsGit(dir)) return path.basename(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const parts = realish(target).split(path.sep);
  const rootParts = guardCrossProjectWriteState.ROOT.split(path.sep);
  let i = 0;
  while (i < parts.length && i < rootParts.length && parts[i] === rootParts[i]) i++;
  // On win32 the DRIVE LETTER is the root segment - the analogue of the empty string POSIX
  // absolute paths start with - so a target on another drive diverges at index 0 and 'D:' was
  // reported as the other project's name. That also hid the glob bail-out below from a target
  // like `/run*.log`, which resolves onto the cwd's drive: the divergence was the drive, not the
  // glob, so a session cleaning its own scratch was blocked and told to hand off to 'D:'.
  if (parts[i] === '' || /^[A-Za-z]:$/.test(parts[i] || '')) i++;

  return parts[i] || path.basename(path.dirname(realish(target)));
}
// `shown` is the token the session wrote (or the resolved path after a cd); `abs` is where it lands.
// The plugins-tree denial: no hand-off card (the tree is no project), dropping the change recommended.
// What a subagent is told past the boundary: a refusal that names what to report; the prompt asks the user where one can answer, and nothing the session was allowed opens it.
function seatRefusal(what: string, shown: string, where: string, report: string) {
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', ${where}. A subagent never writes outside its session's\n` +
    `boundary, and nothing the session was allowed opens it here. Do not retry or route around it: stop this change and\n` +
    `say in your result ${report} - the main session hands it off or asks the user.`,
  );
}
function pluginBlock(what: string, shown: string, tree: string) {
  global.BLOCK_DETAIL = { branch: 'plugin-code' };
  if (guardCrossProjectWriteState.SEAT) seatRefusal(what, shown, `inside ${tree} - the installed plugins' own code and registries`, 'what you meant to change and where its source lives');
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', inside ${tree} - the installed plugins' own code and registries, where the\n` +
    `guards judging this session live; a change there can switch one off. A plugin's fix lands in its source repo.\n` +
    `Drop the change: say what you meant to change and where its source lives.\n` +
    `Plugin state (plugins/${PLUGIN_STATE}/), memory, plans and settings stay open.`,
  );
}
// A removal outside the project that takes a carved tree with it (`rm -rf ~/.claude`, a move of a folder holding the cache).
function judgeRemoval(abs: string, what: string, shown: string) {
  const t = realish(abs);
  if (inside(t, guardCrossProjectWriteState.ROOT)) return;
  const tree = pluginTreeRemoved(t);
  if (tree && !pluginOpened(t, tree)) pluginBlock(what, shown, tree);
}
// R171: the memory folder an old start-folder settings.local.json names (Claude Code 2.1.211+ keeps the file at the
// repository root): the guard trusts only the root file, so the denial names the move instead of the cross-project ask -
// never for a file the repository supplies (untrackedLocal says no), and a removal where the root file sets its own key.
function staleLocalBlock(what: string, shown: string, abs: string) {
  let stale = null;
  try { stale = layout && typeof layout.staleLocalMemory === 'function' ? layout.staleLocalMemory(guardCrossProjectWriteState.ROOT, { tracked: (f) => !untrackedLocal(f) }) : null; } catch { stale = null; }
  if (!stale || !inside(realish(abs), realish(stale.dir))) return;
  global.BLOCK_DETAIL = { branch: 'stale-local-memory' };
  blockCall(guardCrossProjectWriteState.payload, 'route', stale.rootSets
    ? `Blocked: ${what} targets '${shown}', in the memory folder ${stale.dir} that ${stale.file} names.\n` +
      `Claude Code 2.1.211 and later keep settings.local.json at ${stale.rootFile}, which sets its own autoMemoryDirectory, so Claude Code ignores this one.\n` +
      `Remove the autoMemoryDirectory key from ${stale.file}; this folder is not this project's memory.`
    : `Blocked: ${what} targets '${shown}', in the memory folder ${stale.dir} that ${stale.file} names.\n` +
      `Claude Code 2.1.211 and later keep settings.local.json at ${stale.rootFile}; it still reads the older file, but this guard trusts only ${stale.rootFile}.\n` +
      `Move the autoMemoryDirectory key into ${stale.rootFile}, remove it from ${stale.file}, then retry.`,
    stale.rootSets ? `remove the autoMemoryDirectory key from ${stale.file}`
      : `move the autoMemoryDirectory key into ${stale.rootFile}, remove it from ${stale.file}, then retry`,
  );
}
function block(what: string, shown: string, abs: string = shown) {
  staleLocalBlock(what, shown, abs);
  const hit = memberMemory(realish(abs));
  if (hit) memoryBlock(what, shown, hit);
  const tree = pluginTree(realish(abs));
  if (tree) pluginBlock(what, shown, tree);
  const other = otherProjectName(abs);
  // The main block names its branch like the unread one below (audit 2026-10-20, the hooks track's minor list: every
  // other row of this guard carried none, so the ledger could not split a file-tool write from a shell one).
  global.BLOCK_DETAIL = { branch: /^(?:Write|Edit|MultiEdit|NotebookEdit) of a file$/.test(what) ? 'file-tool'
    : /^(?:write_file|edit_file|move_file|create_directory) /.test(what) ? 'mcp-file-write' : /git write/.test(what) ? 'git-write' : 'shell-write' };
  const top = workspaceTop();
  const scope = top ? `workspace (${top})` : `project (${guardCrossProjectWriteState.ROOT})`;
  if (guardCrossProjectWriteState.SEAT) seatRefusal(what, shown, `outside this session's ${scope}`, `what must change in ${other}, where (file + symbol) and why`);
  // Absolute, the sibling named: the user pastes the hand-off into that repo's session, which finds the card by this path.
  const card = path.resolve(guardCrossProjectWriteState.ROOT, docsRoot, 'work', 'cross-project-tasks', `${other}.md`);
  // Cut to the ask and its advice (deep hooks review 2026-10-16: 1,553 chars per denial); the why is repo-hooks.md's.
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', outside this session's ${scope}. A change another\n` +
    `repo needs is handed off, not applied here.\n` +
    `Write the task card at ${card} instead: per task what changes where (file + symbol), why, the shared contract,\n` +
    `how ${other} verifies it; then finish your side, or say what is blocked until it lands.\n` +
    `Reading ${other} may ask the user first (a read in the home folder's project area does). A tree this project owns belongs in ALFRED_CODE_ALLOW_WRITE_OUTSIDE.`,
  );
}

guardCrossProjectWriteState.input = guardCrossProjectWriteState.payload.tool_input || {};
guardCrossProjectWriteState.tool = guardCrossProjectWriteState.payload.tool_name;

// THE READ HALF (plan outside-workspace-reads, 2026-11-26): a Read, Grep or Glob whose target is past the boundary
// (`workspaceTop() || ROOT`) and in the PROJECT ZONE asks the user, through the same blockCall as a write. The zone is
// what a project's work holds and a stray read would take: a folder under HOME that is not a dot-folder, not
// `Library` / `AppData` and not a toolchain folder, or another project's Claude Code memory folder under the account
// dir's `projects/`. A search root that is HOME or an ancestor of it (`/Users`, `/`) reaches every project at once, so
// it asks too. No project file opens a read - a sibling is inside only through a workspace join or
// ALFRED_CODE_ALLOW_WRITE_OUTSIDE, both the user's. `guard-cross-project-write:read` in ALFRED_CODE_HOOKS_OFF turns
// this half off alone; every stand-down of the guard turns it off too.
// The pure parts - the named values, the glob prefix, the first-segment test and the prompt text - are `cross-read.mts`
// (HOOK_MODULES); a copy without it reads nothing past the boundary, as an older copy route did.
// crossRead is null only without cross-read.mts, and the read half is off then (readHalfOff): every caller of this runs with it loaded.
function crossReader(): CrossRead
{
  if (!crossRead) throw new TypeError('cross-read.mts did not load');
  return crossRead;
}
// HOME as a real path; a filesystem root (HOME=/) is no home, since every system path would be in the zone.
guardCrossProjectWriteState.HOME_REAL = (() => {
  const real = HOME ? realish(HOME) : '';
  return real === path.parse(real).root ? '' : real;
})();
// The account dirs the zone treats apart: ~/.claude and CLAUDE_CONFIG_DIR. They stay open to read except for another
// project's folder under `projects/`.
guardCrossProjectWriteState.CONFIG_DIRS = [...new Set([HOME ? path.join(HOME, '.claude') : '', process.env.CLAUDE_CONFIG_DIR || ''].filter(Boolean).map(expandTilde).map(realish))];

function readHalfOff() {
  if (!crossRead || guardCrossProjectWriteState.PLUGIN_ONLY || guardCrossProjectWriteState.unsetRepo) return true;
  try { return Boolean((require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).partOff('guard-cross-project-write', 'read')); } catch { return false; }
}
const readBoundary = () => workspaceTop() || guardCrossProjectWriteState.ROOT;
// A path is the project's when it, or any folder on its way, resolves inside the boundary: judged AS WRITTEN first, so a
// `node_modules/<dep>` linked to a sibling stays the project's, then by its real path.
function reachesBoundary(abs: string, boundary: string): boolean {
  if (inside(abs, boundary)) return true;
  const { root: top } = path.parse(abs);
  let prefix = top;
  for (const part of abs.slice(top.length).split(path.sep).filter(Boolean)) {
    prefix = path.join(prefix, part);
    if (inside(prefix, boundary)) return true;
  }
  return false;
}
// The roots of the session's workspace tree - this project, the chain above it and every member those records list -
// bounded, and this project alone while the workspace is off.
guardCrossProjectWriteState.workspaceRootList = undefined;
function workspaceRoots(): string[] {
  if (guardCrossProjectWriteState.workspaceRootList) return guardCrossProjectWriteState.workspaceRootList;
  guardCrossProjectWriteState.workspaceRootList = [guardCrossProjectWriteState.ROOT];
  try {
    if (!layout || !layout.workspaceOn({ env: process.env, projectRoot: guardCrossProjectWriteState.ROOT })) return guardCrossProjectWriteState.workspaceRootList;
    const files = require('./workspace-file.mts') as typeof import('./workspace-file.mts');
    const queue = [guardCrossProjectWriteState.ROOT, ...layout.workspaceChain(layout.chainProjectOf(guardCrossProjectWriteState.ROOT)).members.map((m) => m.root)];
    const seen = new Set(queue.map((r) => fold(realish(r))));
    for (let i = 0; i < queue.length && queue.length < 64; i++) {
      const read = files.readRecord(path.join((queue[i] as string), ...layout.dataRootOf((queue[i] as string)).split('/')));
      if (read.state !== 'ok') continue;
      for (const child of files.viewOf(read.record).children) {
        const dir = realish(path.join((queue[i] as string), ...child.split('/')));
        if (!seen.has(fold(dir))) { seen.add(fold(dir)); queue.push(dir); }
      }
    }
    guardCrossProjectWriteState.workspaceRootList = [...new Set([guardCrossProjectWriteState.ROOT, ...queue])];
  } catch { /* the project alone */ }
  return guardCrossProjectWriteState.workspaceRootList;
}
// The session's own folder under an account's `projects/`, named by the payload's transcript: a session launched in a linked
// worktree or a subfolder keeps its transcript and tool-results under the launch folder's key, not the project's. Only a
// transcript that sits directly in `<account dir>/projects/<key>/` names one.
function transcriptProjectKey() {
  if (!guardCrossProjectWriteState.TRANSCRIPT) return null;
  const folder = path.dirname(guardCrossProjectWriteState.TRANSCRIPT);
  const parent = path.dirname(folder);
  return guardCrossProjectWriteState.CONFIG_DIRS.some((account) => fold(path.join(account, 'projects')) === fold(parent)) ? path.basename(folder) : null;
}
// The memory-folder keys that are this project's or a workspace member's: the folder directly under `projects/`.
guardCrossProjectWriteState.memoryKeyList = undefined;
function ownMemoryKeys(): Set<string> {
  if (guardCrossProjectWriteState.memoryKeyList) return guardCrossProjectWriteState.memoryKeyList;
  guardCrossProjectWriteState.memoryKeyList = new Set();
  const named = process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
  if (named) guardCrossProjectWriteState.memoryKeyList.add(memFold(named));
  const launchKey = transcriptProjectKey();
  if (launchKey) guardCrossProjectWriteState.memoryKeyList.add(memFold(launchKey));
  try {
    for (const root of workspaceRoots())
      for (const dir of [...layoutReader().memoryDirsOf(root), ...layoutReader().defaultMemoryDirs(root)]) guardCrossProjectWriteState.memoryKeyList.add(memFold(path.basename(path.dirname(dir))));
  } catch { /* no layout reader: the keys read so far */ }
  return guardCrossProjectWriteState.memoryKeyList;
}
// The memory folder the user's own settings name under HOME (the write half's ownMemory refuses only a folder that holds the project or is HOME or above): the read half
// opens it when it is not HOME and holds neither this project nor a member.
function trustedReadMemory(t: string): boolean {
  const dir = trustedMemoryFolder();
  if (dir === null || !inside(dir, guardCrossProjectWriteState.HOME_REAL) || fold(dir) === fold(guardCrossProjectWriteState.HOME_REAL)) return false;
  try { return !workspaceRoots().some((r) => inside(r, dir)) && inside(t, dir); } catch { return false; }
}
// The directories the user granted Claude Code, read once: from the account settings file only. One that holds the home
// folder opens nothing, as a plugin root that holds it does not, and neither does one that holds an account dir's `projects/`
// (the account folder itself): other projects' transcripts and memory stay behind their own ask.
guardCrossProjectWriteState.grantedDirList = undefined;
function grantedDirs(): string[] {
  if (guardCrossProjectWriteState.grantedDirList) return guardCrossProjectWriteState.grantedDirList;
  guardCrossProjectWriteState.grantedDirList = [];
  try {
    if (layout && typeof layout.trustedAdditionalDirs === 'function')
      guardCrossProjectWriteState.grantedDirList = layout.trustedAdditionalDirs(guardCrossProjectWriteState.ROOT).map(realish).filter((d) => !inside(guardCrossProjectWriteState.HOME_REAL, d) && !guardCrossProjectWriteState.CONFIG_DIRS.some((c) => inside(path.join(c, 'projects'), d)));
  } catch { /* fail closed: nothing opened */ }
  return guardCrossProjectWriteState.grantedDirList;
}
function foreignProjectFolder(t: string, account: string): boolean {
  const [first, key] = path.relative(account, t).split(path.sep);
  return memFold(first) === 'projects' && (!key || !ownMemoryKeys().has(memFold(key)));
}
function inReadZone(absAsWritten: string): boolean {
  if (!guardCrossProjectWriteState.HOME_REAL) return false;
  const abs = resolveTarget(String(absAsWritten), guardCrossProjectWriteState.ROOT);
  const t = realish(abs);
  if (!inside(t, guardCrossProjectWriteState.HOME_REAL) || fold(t) === fold(guardCrossProjectWriteState.HOME_REAL)) return false;
  if (reachesBoundary(abs, readBoundary())) return false;
  const opened = guardCrossProjectWriteState.effectiveAllow.filter((d) => !guardCrossProjectWriteState.CONFIG_DIRS.some((c) => fold(c) === fold(d)));
  if (opened.some((d) => inside(t, d)) || sessionScratchAllowed(t)) return false;
  // The running plugin's own folder (CLAUDE_PLUGIN_ROOT, a `--plugin-dir` under HOME included) is read-only open, unless it holds the home folder.
  if (guardCrossProjectWriteState.PLUGIN_ROOT && !inside(guardCrossProjectWriteState.HOME_REAL, guardCrossProjectWriteState.PLUGIN_ROOT) && inside(t, guardCrossProjectWriteState.PLUGIN_ROOT)) return false;
  // The tests that need no git and no settings file first; the worktree and memory checks only for a path still in the zone.
  const account = guardCrossProjectWriteState.CONFIG_DIRS.find((d) => inside(t, d));
  if (account ? !foreignProjectFolder(t, account) : crossReader().firstSegmentApart(path.relative(guardCrossProjectWriteState.HOME_REAL, t).split(path.sep), process.platform)) return false;
  return !(sameRepoWorktree(t) || ownMemory(t) || trustedReadMemory(t) || (!account && grantedDirs().some((d) => inside(t, d))));
}
// HOME or any folder above it, or a folder that holds an account dir's `projects/` (the account dir itself, or a folder
// above it under HOME): a search from there reaches every other project's memory.
function searchRootInZone(abs: string): boolean {
  if (!guardCrossProjectWriteState.HOME_REAL) return false;
  const resolved = resolveTarget(String(abs), guardCrossProjectWriteState.ROOT);
  const real = realish(resolved);
  const reachesProjects = (account: string) => inside(path.join(account, 'projects'), real) && (fold(real) === fold(account) || inside(real, guardCrossProjectWriteState.HOME_REAL));
  return (inside(guardCrossProjectWriteState.HOME_REAL, real) || guardCrossProjectWriteState.CONFIG_DIRS.some(reachesProjects)) && !reachesBoundary(resolved, readBoundary());
}
const readWord = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
// What a Read, Grep or Glob reaches: [{ tool, path, search }] for each root past the boundary. Grep and Glob search from
// `path`, else the working directory; a Glob pattern that leads with a path adds its fixed prefix.
function readHitsOf(): ReadHit[] {
  const roots: string[] = [];
  if (guardCrossProjectWriteState.tool === 'Read') {
    const file = readWord(guardCrossProjectWriteState.input.file_path);
    if (file) roots.push(resolveTarget(expandTilde(file), guardCrossProjectWriteState.ROOT));
  } else {
    const dir = readWord(guardCrossProjectWriteState.input.path);
    roots.push(resolveTarget(dir ? expandTilde(dir) : guardCrossProjectWriteState.SHELL_CWD, guardCrossProjectWriteState.SHELL_CWD));
    const pattern = guardCrossProjectWriteState.tool === 'Glob' ? readWord(guardCrossProjectWriteState.input.pattern) : null;
    const prefix = pattern ? crossReader().globPrefix(pattern) : '';
    if (prefix) roots.push(resolveTarget(expandTilde(prefix), roots[0]));
  }
  const hits: ReadHit[] = [];
  for (const abs of new Set(roots)) {
    const search = guardCrossProjectWriteState.tool !== 'Read' && searchRootInZone(abs);
    if (search || inReadZone(abs)) hits.push({ tool: guardCrossProjectWriteState.tool, path: abs, search });
  }
  return hits;
}
// The prompt for what was read: the verdict of the read half, for the user and the model.
const readPrompt = (hits: ReadHitList): string => crossReader().readText(hits, { boundary: readBoundary(), homes: [HOME, guardCrossProjectWriteState.HOME_REAL], seat: guardCrossProjectWriteState.SEAT, platform: process.platform });
// One ask for the hits: the block row names the branch and the basenames, never a content.
function askRead(hits: ReadHitList) {
  const { READ_BRANCH, READ_PATHS_SHOWN } = crossReader();
  global.BLOCK_DETAIL = { branch: hits.some((h) => h.search) ? READ_BRANCH.search : READ_BRANCH.read, names: hits.slice(0, READ_PATHS_SHOWN).map((h) => path.basename(h.path)) };
  blockCall(guardCrossProjectWriteState.payload, 'routine', readPrompt(hits));
}
if (crossRead && guardCrossProjectWriteState.tool !== undefined && crossRead.READ_TOOLS.has(guardCrossProjectWriteState.tool)) {
  if (readHalfOff()) process.exit(0);
  const hits = readHitsOf();
  if (!hasReadHits(hits)) process.exit(0);
  askRead(hits);
}

if (guardCrossProjectWriteState.tool === 'Write' || guardCrossProjectWriteState.tool === 'Edit' || guardCrossProjectWriteState.tool === 'MultiEdit' || guardCrossProjectWriteState.tool === 'NotebookEdit') {
  const target = guardCrossProjectWriteState.input.file_path || guardCrossProjectWriteState.input.notebook_path;
  if (!target) process.exit(0);
  const abs = resolveTarget(String(target));
  if (!guardCrossProjectWriteState.PLUGIN_ONLY && recordAt(abs, null)) recordBlock(`${guardCrossProjectWriteState.tool} of a file`, String(target));
  if (!allowed(abs)) block(`${guardCrossProjectWriteState.tool} of a file`, String(target), abs);
  process.exit(0);
}

// A filesystem server the user registers writes too (audit 2026-11-03 SYS-02; HK-26 gave the secret guard its read
// route): `write_file`, `edit_file` and `create_directory` take `path`, `move_file` takes `source` and `destination` - the
// reference server's schemas (@modelcontextprotocol/server-filesystem, src/filesystem/server.ts in
// github.com/modelcontextprotocol/servers, read 2026-11-03). Matched by the tool's name under any registration, since the
// stack ships no server. The server expands a leading `~` (lib.ts validatePath); a relative path is read at the project
// root, the file tools' anchor. A move takes its source OUT of where it stood, so both ends are judged, as `mv` is - its
// destination is the new path itself (the server refuses one that exists), a plain write; a field missing or not a
// string names no target.
const FS_WRITE_TOOL = /^mcp__.+__(?:write_file|edit_file|move_file|create_directory)$/;
if (FS_WRITE_TOOL.test(String(guardCrossProjectWriteState.tool || ''))) {
  const verb = String(guardCrossProjectWriteState.tool).replace(/^mcp__.+__/, '');
  const ends: [unknown, string, string | null][] = verb === 'move_file'
    ? [[guardCrossProjectWriteState.input.source, `${verb} of a source`, 'remove'], [guardCrossProjectWriteState.input.destination, `${verb} to a destination`, null]]
    : [[guardCrossProjectWriteState.input.path, `${verb} of a ${verb === 'create_directory' ? 'folder' : 'file'}`, null]];
  for (const [p, what, kind] of ends) {
    if (typeof p !== 'string' || !p.trim()) continue;
    const abs = resolveTarget(expandTilde(p));
    if (!guardCrossProjectWriteState.PLUGIN_ONLY && recordAt(abs, kind)) recordBlock(what, p);
    if (kind === 'remove') judgeRemoval(abs, what, p);
    if (!allowed(abs)) block(what, p, abs);
  }
  process.exit(0);
}

// What the command WRITES is parsed in shell-writes.mts beside this hook - the heredoc blanking, the
// quoted spans, the write-shaped verbs and the interpreter scripts - shared with the done gate in
// guard-stop-contract.js, which counts the same targets as source edits. It ships with this hook on
// both routes; a copy that runs before it lands judges no shell command rather than crash.
// SHELL ROUTE: which tools carry a shell command (Bash, PowerShell, Monitor) is that module's one list.
guardCrossProjectWriteState.shell = undefined!;
try { guardCrossProjectWriteState.shell = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts'); } catch { process.exit(0); }
if (!guardCrossProjectWriteState.shell.isShellTool(guardCrossProjectWriteState.tool)) process.exit(0);
// PowerShell's path separator is the backslash and its escape the backtick (audit 2026-10-20, the hooks track's minor list:
// `..\sib\x` named no parent on a POSIX host and passed) - read as `/`, as the config guard reads it.
const rawCommand = /^PowerShell$/i.test(String(guardCrossProjectWriteState.tool || '')) ? String(guardCrossProjectWriteState.input.command || '').replace(/\\/g, '/') : String(guardCrossProjectWriteState.input.command || '');
// A script FILE a shell runs is read from disk against the shell's cwd, and a git alias is expanded to what it runs
// (2.1.6 re-verify 2 R2-M5, R2-m1); an alias that cannot be read is not judged, like an unexpanded variable.
guardCrossProjectWriteState.scan = guardCrossProjectWriteState.shell.scanShell(rawCommand, { cwd: guardCrossProjectWriteState.SHELL_CWD, aliases: true });
const command = guardCrossProjectWriteState.scan.command;
if (!command.trim()) process.exit(0);

guardCrossProjectWriteState.isVar = guardCrossProjectWriteState.shell.isVar;
// One normaliser per run: shell.anchorAt caches its compiled anchor by this function, so a fresh closure per write recompiled it each time.
guardCrossProjectWriteState.anchorNorm = (t: string): string => guardCrossProjectWriteState.nativePath(expandTilde(guardCrossProjectWriteState.shell.unquote(t)));
guardCrossProjectWriteState.anchorAt = (index: number) => guardCrossProjectWriteState.shell.anchorAt(guardCrossProjectWriteState.scan.cds, index, guardCrossProjectWriteState.SHELL_CWD, guardCrossProjectWriteState.anchorNorm);
// THE READ HALF on the shell route (the judging is cross-read.mts `shellReadHits`): the units are the command itself and each
// script it carries - a heredoc or here-string into a shell, a `-c` string, a piped-in script, a script file - down to the
// depth the shared reader scans (`SCAN_LIMITS.depth`, cross-read.mts `scriptUnits`: at most eight scripts, each once) - and the
// bodies a runtime is handed. All come from the one scan above (shell-writes.mts `scanShell`: `cmds`, `carried` with the
// `carried` and `runtimes` of each, `runtimes`), so no script file is read, parsed or charged to the scan budget a second time.
function shellReadHits() {
  const max = crossReader().SHELL_SCRIPTS_MAX;
  // shell-writes.mts types a redirect's target as null while it builds one and pushes the redirect only once the target is set; cross-read.mts reads every target.
  const targeted = (cmds: ShellCmd[]): cmds is TargetedCmd[] => cmds.every((cmd) => cmd.redirs.every((redir) => redir.target !== null));
  const readable = (cmds: ShellCmd[]): TargetedCmd[] => { if (!targeted(cmds)) throw new TypeError('a redirect with no target'); return cmds; };
  const textsOf = (runtimes: { body?: unknown, index: number }[] | null | undefined) => (runtimes || []).slice(0, max).map((s) => ({ text: String(s.body), index: s.index }));
  const top = { cmds: readable(guardCrossProjectWriteState.scan.cmds || []), expandVars: guardCrossProjectWriteState.scan.expandVars, anchorAt: (index: number) => guardCrossProjectWriteState.anchorAt(index) ?? undefined, texts: textsOf(guardCrossProjectWriteState.scan.runtimes), carried: guardCrossProjectWriteState.scan.carried };
  const childOf = (parent: typeof top, entry: NonNullable<typeof guardCrossProjectWriteState.scan.carried>[number]) => {
    const start = parent.anchorAt(Math.floor(entry.at)) || guardCrossProjectWriteState.SHELL_CWD;
    return {
      cmds: readable(entry.cmds), expandVars: entry.expandVars, anchorAt: (index: number) => guardCrossProjectWriteState.shell.anchorAt(entry.cds, index, start, guardCrossProjectWriteState.anchorNorm) ?? undefined,
      texts: textsOf(entry.runtimes), carried: entry.carried, key: entry.path ? `${entry.path}\0${start}` : null,
    };
  };
  const units = crossReader().scriptUnits(top, childOf);
  return crossReader().shellReadHits(units, {
    dequote: guardCrossProjectWriteState.shell.dequote, isVar: guardCrossProjectWriteState.isVar, platform: process.platform, tool: guardCrossProjectWriteState.tool, root: guardCrossProjectWriteState.ROOT, cwd: guardCrossProjectWriteState.SHELL_CWD,
    resolve: (word, base) => resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), base), exists: fs.existsSync, key: fold,
    inZone: inReadZone, searchZone: searchRootInZone,
  });
}
if (!readHalfOff()) {
  try { const found = shellReadHits(); if (found.length) guardCrossProjectWriteState.readHits = found; } catch { /* the read half fails open */ }
}
// Judge one path token found at `index` in the command: only a token that can land out of tree
// is resolved at all - an explicitly out-of-tree spelling (absolute, ~-rooted, reaching up with
// `..`), or any relative path once a `cd` has moved the anchor. A bare relative path with the
// anchor still at the project root is this project's own file - the case that must never block.
function judge(rawIn: string, index: number, what: string, verb?: string) {
  const raw = guardCrossProjectWriteState.scan.expandVars(rawIn, index);
  if (guardCrossProjectWriteState.isVar(raw)) return; // an unexpanded variable - cannot judge, don't guess
  const base = guardCrossProjectWriteState.anchorAt(index);
  // `C:\\other\\f.txt` and `\\\\server\\share\\f.txt` are as explicit as a leading `/`, but neither
  // matches the POSIX spellings - so on Windows EVERY shell write to an absolute path fell
  // through this early return unjudged, while the same reach through Write/Edit was blocked
  // (measured on windows-latest: 5 of the guard's own shell cases passed the write through).
  const WIN_ABS = /^(?:[A-Za-z]:[\\/]|\\\\)/;
  const explicit = /^([~/]|\.\.[/\\])/.test(raw) || (process.platform === 'win32' && WIN_ABS.test(raw))
    || raw.includes('/../') || raw === '..';
  if (!explicit && base === guardCrossProjectWriteState.ROOT) {
    // this project's own file - unless a transcript sits in the project, or the project in the config dir's records
    if (!guardCrossProjectWriteState.PLUGIN_ONLY && RECORDS_NEAR_ROOT && recordAt(resolveTarget(guardCrossProjectWriteState.nativePath(raw), guardCrossProjectWriteState.ROOT), recordKind(what, verb))) recordBlock(what, raw);
    return;
  }
  const expanded = guardCrossProjectWriteState.nativePath(expandTilde(raw));
  if (!path.isAbsolute(expanded) && base === null) return; // relative from an unknown anchor
  const abs = resolveTarget(expanded, base);
  // A removal unlinks a symbolic link itself, never what it points at (audit 2026-10-10 C31, session 5e550019: `rm -f`
  // of the session's own scratch link to a sibling repo was blocked as a write into that repo, and the denial offered to
  // open the sibling). The link is judged where it LIVES - its folder resolved, its own name kept - unless a trailing
  // slash makes the shell follow it. Seeded into realish's cache, so the verdict and a denial's names read the same path.
  if (verb === 'rm' && !/[\\/]\.?$/.test(raw)) {
    let link = false;
    try { link = fs.lstatSync(abs).isSymbolicLink(); } catch { link = false; }
    if (link) {
      const at = path.join(realish(path.dirname(abs)), path.basename(abs));
      guardCrossProjectWriteState.realishSeen.set(abs, at);
      guardCrossProjectWriteState.realishSeen.set(at, at);
    }
  }
  // A target whose own leading segment is a GLOB names no project, and the denial then built its
  // remedy out of the fabricated name - 'finish YOUR side against the current behaviour of `*`'.
  // Nothing can be handed off to a repo that cannot be named, so this passes rather than blocks. Asked only of a write
  // that is not allowed: the name climbs to the filesystem root for a .git, and asked of every write it cost a 245KB
  // chain of cd steps most of its time on Windows (2.1.7).
  if (!guardCrossProjectWriteState.PLUGIN_ONLY && recordAt(abs, recordKind(what, verb))) recordBlock(what, explicit ? raw : abs);
  if (recordKind(what, verb) === 'remove') judgeRemoval(abs, what, explicit ? raw : abs);
  if (allowed(abs)) return;
  // ...unless the glob can reach a member's memory (R072), which block() names.
  if (/[*?\[]/.test(otherProjectName(abs)) && !memberMemory(realish(abs))) return;
  // name the token the session wrote unless a cd moved it - then the resolved path says where it lands
  block(what, explicit ? raw : abs, abs);
}
// The words of an interpreter call that name an existing path, read from `cwd` where a word is relative. An option is no
// path and a value option of that interpreter (`-c`, `-e`: code) takes the next word; no script body is read. `exists` is
// injected so the decision stays a pure function.
function interpreterPaths(argv: string[], cwd: string, valueOptions: Set<string> = new Set(), exists: (path: string) => boolean = fs.existsSync): string[] & { script?: string } {
  const paths = ([] as string[] & { script?: string });
  // L1-15 (r1): the filesystem root alone is no project path as the value of a flag (`--base=/`, `--base /`).
  const isRootValue = (word: string) => { const abs = resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), cwd); return path.parse(abs).root === abs; };
  for (let at = 0; at < argv.length; at++) {
    const word = (argv[at] as string);
    if (word.startsWith('-')) {
      // L1-15: `--db=<path>` names the path as `--db <path>` does; a value option of the interpreter (`--eval=code`) stays code.
      const split = word.match(/^(--[^=\s]+)=(.+)$/s);
      if (split && !valueOptions.has((split[1] as string)) && !isRootValue((split[2] as string)) && exists(resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde((split[2] as string))), cwd))) paths.push((split[2] as string));
      else if (valueOptions.has(word)) at++;
      continue;
    }
    if (at > 0 && (argv[at - 1] as string).startsWith('-') && word && isRootValue(word)) continue;
    if (word && paths.script === undefined) paths.script = word;
    if (word && exists(resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), cwd))) paths.push(word);
  }
  return paths;
}
const interpreterFamily = (name: string) => (Object.keys(INTERPRETER_FAMILY) as (keyof typeof INTERPRETER_FAMILY)[]).find((family) => INTERPRETER_FAMILY[family].test(name)) || INTERPRETER_SHELL_FAMILY;
// A tool's own folder is no project: a system folder, and a dot-folder or toolchain folder under the home folder (the read
// half's zone test says which folders under HOME hold projects).
const HOOKS_DIR = realish(import.meta.dirname);
function toolOwnedPath(abs: string): boolean {
  const t = realish(abs);
  if (process.platform !== 'win32' && SYSTEM_TOOL_ROOTS.some((root) => inside(t, root))) return true;
  // the folder as the disk spells it: an environment value may name it through a link or a Windows 8.3 short name (RUNNER~1)
  if (WINDOWS_SYSTEM_ROOT_ENV.some((name) => path.isAbsolute(process.env[name] || '') && inside(t, realish((process.env[name] as string))))) return true;
  return Boolean(crossRead && guardCrossProjectWriteState.HOME_REAL && inside(t, guardCrossProjectWriteState.HOME_REAL) && fold(t) !== fold(guardCrossProjectWriteState.HOME_REAL) && !inReadZone(t));
}
// The arguments a command word's own words carry, dequoted and expanded the way `judge` expands them.
type ScanCommand = NonNullable<typeof guardCrossProjectWriteState.scan.cmds>[number];
type ScanCandidate = ScanCommand['cands'][number];
function argvOf(cmd: ScanCommand, cand: ScanCandidate, next: ScanCandidate | undefined): string[] {
  const own = cmd.words.slice(cand.at + 1, next ? next.at : cmd.words.length);
  return own.map((word: { raw: string, s: number }) => guardCrossProjectWriteState.scan.expandVars(guardCrossProjectWriteState.shell.dequote(word.raw), word.s));
}
// Whether the read half already asks about this path (a project-zone database or file): its prompt covers the call, so the
// write ask adds none.
function readAsked(word: string, index: number): boolean {
  const base = guardCrossProjectWriteState.anchorAt(index);
  if (!base || !guardCrossProjectWriteState.readHits || !guardCrossProjectWriteState.readHits.length) return false;
  const abs = resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), base);
  return guardCrossProjectWriteState.readHits.some((hit) => fold(realish(hit.path)) === fold(realish(abs)));
}
// The sqlite3 and interpreter calls of the command, judged as a write to the path they name (the existing ask).
function judgeDatabaseAndInterpreterCalls() {
  for (const cmd of guardCrossProjectWriteState.scan.cmds || []) {
    for (let k = 0; k < cmd.cands.length; k++) {
      const cand = (cmd.cands[k] as (typeof cmd.cands)[number]);
      const next = cmd.cands[k + 1];
      const isSqlite = SQLITE_VERB.test(cand.name);
      if (!isSqlite && !INTERPRETER_VERB.test(cand.name)) continue;
      if (next && next.chain.includes(cand.name)) continue;
      const index = (cmd.words[cand.at] as { s: number }).s;
      const argv = argvOf(cmd, cand, next).filter((word) => !guardCrossProjectWriteState.isVar(word));
      if (isSqlite) {
        const target = sqliteTarget(argv);
        if (target && !target.readOnly && !readAsked(target.path, index)) judge(target.path, index, SQLITE_WRITE_WHAT, cand.name);
        continue;
      }
      const base = guardCrossProjectWriteState.anchorAt(index);
      if (!base) continue;
      const paths = interpreterPaths(argv, base, INTERPRETER_VALUE_OPTIONS[interpreterFamily(cand.name)]);
      for (const word of paths) {
        const abs = resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), base);
        if (allowed(abs) || toolOwnedPath(abs) || readAsked(word, index)) continue;
        // the script the interpreter runs from the guards' own folder (the sensitive-data runner) runs plugin code and writes
        // nothing, wherever the plugin lives; a hook file passed as an ARGUMENT is still judged
        if (word === paths.script && inside(realish(abs), HOOKS_DIR)) continue;
        judge(word, index, `a ${cand.name} ${INTERPRETER_PATH_WHAT}`, cand.name);
      }
    }
  }
}
// Only WRITE-shaped commands are considered, and only the paths they actually write to. A path
// that resolves inside the project - the overwhelming majority, relative paths included - never
// reaches the check, so the false-positive surface is limited to commands genuinely writing out
// of tree. The interpreter-script writes come last, as a literal path only.
for (const t of guardCrossProjectWriteState.scan.targets) judge(t.raw, t.index, t.what, t.verb);

// A bare `git <mutating>` after a `cd` out of tree writes THAT checkout - the same event as
// `git -C <dir>`, spelled the way a session actually spells it (reproduced: passed).
for (const index of guardCrossProjectWriteState.scan.gitWrites) {
  const base = guardCrossProjectWriteState.anchorAt(index);
  if (base && base !== guardCrossProjectWriteState.ROOT && !allowed(base)) block('a git write in another checkout', base);
}

// What the reader left UNREAD - a script past the scan budget (hook-prelude.mts), a script nested past its depth, a git
// alias it could not read - may write anywhere, so it is asked about, never allowed: the verdict
// flipped to allowed on size alone (a 1.1MB script writing outside passed, the same text at 0.99MB was denied - 2.1.6
// re-verify 3 R3-m4).
// plugin-only mode asks nothing of a script it cannot read: that ask covers every write, which the stand-down switched off
if (guardCrossProjectWriteState.PLUGIN_ONLY) process.exit(0);
const unread = guardCrossProjectWriteState.scan.unread.slice();
if (guardCrossProjectWriteState.scan.aliasUnreadAt >= 0) unread.push({ at: guardCrossProjectWriteState.scan.aliasUnreadAt, why: 'a git alias it could not read', path: null });
for (const u of unread) {
  const shown = u.path || 'this command';
  global.BLOCK_DETAIL = { branch: 'unread', why: u.why };
  // a subagent: refused whatever the session was allowed - an unread script may write past the boundary
  if (guardCrossProjectWriteState.SEAT) {
    blockCall(guardCrossProjectWriteState.payload, 'route',
      `Blocked: this guard could not read ${shown} (${u.why}), so it cannot say where it writes.\n` +
      `A subagent never runs a command this guard could not read, and nothing the session was allowed opens it here.\n` +
      `Do not retry or route around it: run a smaller piece the guard can read, or stop and say in your result what the\n` +
      `command was for - the main session runs it or asks the user.`,
      'run a smaller piece of the command that the guard can read',
    );
  }
  blockCall(guardCrossProjectWriteState.payload, 'route',
    `Blocked: this guard could not read ${shown} (${u.why}), so it cannot say where it writes -\n` +
    `and a script it cannot read is never let through, since the same text a little shorter is judged.\n` +
    `Run a smaller piece the guard can read instead.\n`,
    'run a smaller piece of the command that the guard can read',
  );
}

// sqlite3 and interpreter calls (B6) come after the unread check: a script the guard could not read is told so first.
judgeDatabaseAndInterpreterCalls();

process.exit(0);
