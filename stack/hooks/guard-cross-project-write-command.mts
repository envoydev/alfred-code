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
// path the user typed open nothing; `AllowWriteOutside` in an untracked variables.json, or `ALFRED_CODE_ALLOW_WRITE_OUTSIDE`
// in settings.local.json, is the lever for a tree the project owns.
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
// variable) and `xargs rm` fed a listing - the rm guard judges what it destroys. A `find`'s own `-delete`, the `{}` of its
// exec actions (past a wrapper such as `sudo`) and the writes of a `sh -c` script they run on a `{}` or a variable are
// judged under each start point (shell-writes-find.mts). A link of the project's that leads outside takes a write with it.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossRead, fold, hasReadHits, layout, real, resolveTarget } from './guard-cross-project-write-base.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { Prelude } from './guard-cross-project-write-types.mts';
import { HOME, INTERPRETER_VALUE_OPTIONS, expandTilde, nearestRepoRoot, recordKind, sqliteTarget, writesContent } from './guard-cross-project-write-helpers.mts';
import { allowed, judgeRemoval, memoryBlock, otherProjectName, pluginBlock, pluginTree, recordAt, recordBlock, seatRefusal, staleLocalBlock } from './guard-cross-project-write-plugin.mts';
import { INTERPRETER_PATH_WHAT, INTERPRETER_VERB, SQLITE_VERB, SQLITE_WRITE_WHAT, argvOf, askRead, blockCall, denyRoots, denyScope, interpreterDenyWords, interpreterFamily, interpreterPaths, readAsked, readHalfOff, readHitsOf, shellReadHits, toolOwnedPath, workspaceRoots } from './guard-cross-project-write-reads.mts';
import { envAllow, lazyAllowances, pluginFacts } from './guard-cross-project-write-allow.mts';
import { inside, memberMemory, memoryOf, realish, workspaceTop } from './guard-cross-project-write-roots.mts';
const ENTRY_FILE = fileURLToPath(new URL('./guard-cross-project-write.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;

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

// What the shell command reads past the boundary (THE READ HALF, below), kept until the call's own verdict: a block of the
// write half takes it into its prompt (`blockCall`), and a call nothing else blocked asks for it when it exits. Declared
// here, above the exit wrapper, which runs on every exit - the ones before the shell section too.
guardCrossProjectWriteState.readHits = null;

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

const cwd0 = guardCrossProjectWriteState.payload.cwd || process.cwd();
// The root is layout.sessionRoot's. The config guard keeps `CLAUDE_PROJECT_DIR || cwd` as its own root and also watches this root's files in settingsAt,
// so the guard that opens the allow list and the guard that watches it never name different files.
const root = (() => {
  try { if (layout) return layout.sessionRoot(cwd0); } catch { /* the fallback below */ }
  return process.env.CLAUDE_PROJECT_DIR || nearestRepoRoot(cwd0) || cwd0;
})();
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
// Memoised for the run: allowed() resolves a target, then inside() resolves it again against the root and every
// allowance - about ten climbs of existsSync plus a native realpath per write, and a 245KB chain of cd steps cost 8s
// of CPU on Windows, where each of those calls is slow (2.1.7, the windows-2025 job). Nothing on disk changes while
// the hook judges a command that has not run.
guardCrossProjectWriteState.realishSeen = new Map();
guardCrossProjectWriteState.linkHere = new Map(); // a link-only target's own place, for that target's judgement alone
guardCrossProjectWriteState.realExisting = new Map(); // a folder -> its real path, or null when it does not exist
guardCrossProjectWriteState.ROOT = real(root);
// THE INSTALLED PLUGINS' OWN CODE (the ~/.claude gap; the user's design of 2026-11-03): the account dir is an allowance
// because memory lands there - and so did `<account>/plugins/`, whose cache holds the very guards that judge this session,
// beside the install and marketplace registries; an Edit of `.../stack/hooks/guard-catastrophic-rm.js` switched that guard
// off unjudged. So `plugins/` under `~/.claude`, `CLAUDE_CONFIG_DIR` and every `~/.claude-<name>` - minus `plugins/data/`,
// where a plugin keeps its own state (`${CLAUDE_PLUGIN_DATA}`) - and the running plugin's own root (`CLAUDE_PLUGIN_ROOT`,
// wherever a `--plugin-dir` puts it) count as outside: a write there, or a removal of a folder holding one, is asked
// (`pluginBlock`) - in EVERY project, under every stand-down (PLUGIN_ONLY, at the top), since every project runs the one
// installed copy, and minus a plugin's own folder (`pluginsOwnFolder`, below). The project's own files pass first, so a
// plugin developed in this project is untouched. What opens it:
// an ALFRED_CODE_ALLOW_WRITE_OUTSIDE entry naming the tree or a folder in it - never a broader one (the whole account dir is
// the allowance this carve-out narrows). Set here, before the allowances below: the AllowWriteOutside key's refusal rule
// (guard-cross-project-write-allow.mts) reads both, and the key's entries never open a tree held here.
({ trees: guardCrossProjectWriteState.PLUGIN_TREES, root: guardCrossProjectWriteState.PLUGIN_ROOT } = pluginFacts());

// Anything under one of these may be written even though it is outside the project: the
// session's own scratch, the account-level Claude config (memory writes land here - blocking
// them breaks the memory system), the hook log dir, and device files. This list holds only those built-in roots.
// The user's own folders are not here: ALFRED_CODE_ALLOW_WRITE_OUTSIDE (colon-separated, semicolon on Windows; a
// leading ~ expands) and the AllowWriteOutside key join them lazily, merged by guard-cross-project-write-allow.mts
// into effectiveAllow and OWN_ALLOW (below), for the rare project that really does own a second tree (a
// generated-output dir, a deploy checkout). Each entry resolves with realish, not real: an allowance for a tree not
// created yet resolves through its existing ancestor exactly as a target does - real() kept a missing path as written,
// so an 8.3 short name or a link never met its target (measured on windows-latest).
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
].filter(Boolean) as string[]).map(expandTilde).map(realish);

// An allowance that CONTAINS the project root would swallow the whole gate - every sibling
// repo would sit inside it too. On macOS os.tmpdir() is under /var/folders, so a project
// worked on from a temp dir is exactly that case (it is how this hook's own tests run).
// The user's own folders (ALLOW_WRITE_OUTSIDE, then the AllowWriteOutside key of variables.json) join this list on its first read - the first target
// outside the project - through lazyAllowances; a call that stays in the project reads no variables.json and asks git nothing.
const builtInAllow = allowRoots.filter((d) => !inside(guardCrossProjectWriteState.ROOT, d));
const ENV_ALLOW = envAllow(envOf(process.env, 'ALLOW_WRITE_OUTSIDE')).filter((d) => !inside(guardCrossProjectWriteState.ROOT, d));
lazyAllowances(builtInAllow, envOf(process.env, 'ALLOW_WRITE_OUTSIDE'));
// F14 (the 2026-10-28 workspace run): a project kept under the harness's scratch root drops that whole root by the rule
// above, and with it this session's own scratchpad. Only <scratch root>/<one segment>/<session id> comes back - never
// another session's folder, and never a folder that holds the project itself.
guardCrossProjectWriteState.SESSION_ID = typeof guardCrossProjectWriteState.payload.session_id === 'string' && /^[\w-]+$/.test(guardCrossProjectWriteState.payload.session_id) ? guardCrossProjectWriteState.payload.session_id : null;
guardCrossProjectWriteState.droppedScratch = UID == null ? [] : [`/tmp/claude-${UID}`, `/private/tmp/claude-${UID}`].map(realish)
  .filter((s) => ![...builtInAllow, ...ENV_ALLOW].some((d) => fold(d) === fold(s)));
// `AllowWriteOutside` in an untracked variables.json, or `ALFRED_CODE_ALLOW_WRITE_OUTSIDE` in settings.local.json, is the permanent
// lever for a tree the project owns. A block asks the user through the permission prompt each time it fires (hook-prelude.mts
// askOrBlock); nothing the user typed or answered opens it.
// ~/.claude-<name> account dirs (a second account's CLAUDE_CONFIG_DIR) are siblings of ~/.claude, matched by prefix.
// The prefix is dropped only when the project itself sits under such a dir (the containment rule above) -
// checking whether the project sat under HOME instead disabled it for every real project, and a
// second account's memory writes were blocked (reproduced).
guardCrossProjectWriteState.spacePrefix = HOME ? real(HOME) + path.sep + '.claude-' : null;
guardCrossProjectWriteState.spaceOk = guardCrossProjectWriteState.spacePrefix && !fold(guardCrossProjectWriteState.ROOT).startsWith(fold(guardCrossProjectWriteState.spacePrefix));
guardCrossProjectWriteState.rootCommon = undefined;
// R8 (release 3): a linked workspace member's memory folder is read-only from here (D3) - every member's, past 200
// characters the one `-<hash>` folder Claude Code names for it (R068; on Windows every `<first 200>-*` match) - so it is
// judged before the account-dir allowance that holds it. A folder that is also one of this
// project's own (a shared account-level value) is its own memory, and so is one of its own nested inside a member's.
guardCrossProjectWriteState.memoryDirs = undefined;
// The session's boundary past its own project: the top member of its workspace chain, or null in no workspace (the
// switch off, a parent that does not point back, a record that cannot be read, a top member that holds the home folder -
// each leaves the project as the boundary).
guardCrossProjectWriteState.boundary = undefined;
// A dispatched agent: refused past the boundary, with no ask and nothing the session was allowed.
guardCrossProjectWriteState.SEAT = Boolean(guardCrossProjectWriteState.payload.agent_id);
// The memory folder the user's own settings name (real path), asked once: the write half's ownMemory and the read half's
// trustedReadMemory both read it, and each ask can start git.
guardCrossProjectWriteState.memoryFolder = undefined;
// A PLUGIN'S OWN FOLDER passes (the user's ruling of 2026-11-03, 'Let a plugin's own folder pass'): a folder right under
// `plugins/` named after a plugin that account's installed_plugins.json lists - claude-hud keeps its config in
// `plugins/claude-hud/`, and its setup and /claude-hud:configure asked once per session. Never the core's own name, never
// a name Claude Code keeps there itself (`CLAUDE_OWNED`), and with no readable registry no folder passes - so the cache,
// the marketplaces, the store, the registries and any name Claude Code adds later still ask.
guardCrossProjectWriteState.CORE_NAME = (() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).CORE_PLUGIN; } catch { return 'alfred-code'; } })();
guardCrossProjectWriteState.installedNames = new Map();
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
const RECORDS_NEAR_ROOT = !!((guardCrossProjectWriteState.TRANSCRIPT && inside(guardCrossProjectWriteState.TRANSCRIPT, guardCrossProjectWriteState.ROOT)) || (guardCrossProjectWriteState.PROJECTS_DIR && (inside(guardCrossProjectWriteState.PROJECTS_DIR, guardCrossProjectWriteState.ROOT) || inside(guardCrossProjectWriteState.ROOT, guardCrossProjectWriteState.PROJECTS_DIR))));
// Resolve the way the session sees it: the hook subprocess's cwd is not the Bash tool's persisted cwd, which the payload
// carries as `cwd` - so a shell path is anchored there (SHELL_CWD, the anchor the rm and config guards use), and a
// file-tool path, which the tools take absolute, at the project root. From `proj/sub`, `echo hi > ../x.txt` lands in
// the project and was blocked; from a sibling checkout `echo hi > x.txt` lands outside and passed (audit 2026-10-08
// row 23). A cwd that is missing, relative or gone is the project root, as before.
guardCrossProjectWriteState.SHELL_CWD = (() => {
  const c = typeof guardCrossProjectWriteState.payload.cwd === 'string' && guardCrossProjectWriteState.payload.cwd ? guardCrossProjectWriteState.nativePath(guardCrossProjectWriteState.payload.cwd) : '';
  return c && path.isAbsolute(c) && fs.existsSync(c) ? real(c) : guardCrossProjectWriteState.ROOT;
})();

const docsRoot = docsRootEnv();
// Name the other PROJECT, not the file: its repo root when one is findable (the nearest
// ancestor holding a .git), else the first path segment that diverges from this project.
guardCrossProjectWriteState.gitAt = new Map(); // a folder -> whether it holds a .git, for the run
// A module that is missing or broken passes nothing.
function goesOnAlone(abs: string): boolean {
  try {
    return (require('./run-made.mts') as typeof import('./run-made.mts')).runMadeWrite(guardCrossProjectWriteState.payload, abs);
  } catch { return false; }
}
function block(what: string, shown: string, abs: string = shown, verb?: string) {
  staleLocalBlock(what, shown, abs);
  const hit = memberMemory(realish(abs));
  if (hit) memoryBlock(what, shown, hit, verb);
  const tree = pluginTree(realish(abs));
  if (tree) pluginBlock(what, shown, tree);
  // Under auto-run a create or an edit goes on alone where the run made the folder or the user's prompt asked for it.
  if (writesContent(what, verb) && goesOnAlone(abs)) return;
  const other = otherProjectName(abs);
  // The main block names its branch like the unread one below (audit 2026-10-20, the hooks track's minor list: every
  // other row of this guard carried none, so the ledger could not split a file-tool write from a shell one).
  global.BLOCK_DETAIL = { branch: /^(?:Write|Edit|MultiEdit|NotebookEdit) of a file$/.test(what) ? 'file-tool'
    : /^(?:write_file|edit_file|move_file|create_directory|append_file|copy_file) /.test(what) ? 'mcp-file-write' : /git write/.test(what) ? 'git-write' : 'shell-write' };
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
    `Reading ${other} may ask the user first (a read in the home folder's project area does). A tree this project owns belongs in AllowWriteOutside in an untracked variables.json, or ALFRED_CODE_ALLOW_WRITE_OUTSIDE in settings.local.json; permissions.additionalDirectories there lifts Claude Code's own prompt; \`/add-dir\` does not open this guard.`,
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
// `AllowWriteOutside` in an untracked variables.json or ALFRED_CODE_ALLOW_WRITE_OUTSIDE in settings.local.json, all the user's.
// `guard-cross-project-write:read` in ALFRED_CODE_HOOKS_OFF turns this half off alone; every stand-down of the guard turns it off too.
// The pure parts - the named values, the glob prefix, the first-segment test and the prompt text - are `cross-read.mts`
// (HOOK_MODULES); a copy without it reads nothing past the boundary, as an older copy route did.
// HOME as a real path; a filesystem root (HOME=/) is no home, since every system path would be in the zone.
guardCrossProjectWriteState.HOME_REAL = (() => {
  const real = HOME ? realish(HOME) : '';
  return real === path.parse(real).root ? '' : real;
})();
// The account dirs the zone treats apart: ~/.claude and CLAUDE_CONFIG_DIR. They stay open to read except for another
// project's folder under `projects/`.
guardCrossProjectWriteState.CONFIG_DIRS = [...new Set([HOME ? path.join(HOME, '.claude') : '', process.env.CLAUDE_CONFIG_DIR || ''].filter(Boolean).map(expandTilde).map(realish))];

// The roots of the session's workspace tree - this project, the chain above it and every member those records list -
// bounded, and this project alone while the workspace is off.
guardCrossProjectWriteState.workspaceRootList = undefined;
// The memory-folder keys that are this project's or a workspace member's: the folder directly under `projects/`.
guardCrossProjectWriteState.memoryKeyList = undefined;
// The directories the user granted Claude Code, read once: from the account settings file only. One that holds the home
// folder opens nothing, as a plugin root that holds it does not, and neither does one that holds an account dir's `projects/`
// (the account folder itself): other projects' transcripts and memory stay behind their own ask.
guardCrossProjectWriteState.grantedDirList = undefined;
// The `Edit(...)` deny rules and the granted folders of the project's settings files, read once and only for a write past the project (denyAsk).
guardCrossProjectWriteState.denyRead = undefined;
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
// route): `write_file`, `edit_file`, `create_directory` and `append_file` take `path`, `move_file` and `copy_file` take
// `source` and `destination` - the reference server's schemas (@modelcontextprotocol/server-filesystem,
// src/filesystem/server.ts in github.com/modelcontextprotocol/servers, read 2026-11-03). Matched by the tool's name under
// any registration, since the stack ships no server. The server expands a leading `~` (lib.ts validatePath); a relative
// path is read at the project root, the file tools' anchor. A move takes its source OUT of where it stood, so both ends
// are judged, as `mv` is - its destination is the new path itself (the server refuses one that exists), a plain write. A
// copy only READS its source, so it judges the destination alone and records no end for the source, as `cp` does; an
// append writes `path`, a plain write. A field missing or not a string names no target.
const FS_WRITE_TOOL = /^mcp__.+__(?:write_file|edit_file|move_file|create_directory|append_file|copy_file)$/;
if (FS_WRITE_TOOL.test(String(guardCrossProjectWriteState.tool || ''))) {
  const verb = String(guardCrossProjectWriteState.tool).replace(/^mcp__.+__/, '');
  const ends: [unknown, string, string | null][] = verb === 'move_file'
    ? [[guardCrossProjectWriteState.input.source, `${verb} of a source`, 'remove'], [guardCrossProjectWriteState.input.destination, `${verb} to a destination`, null]]
    : verb === 'copy_file' ? [[guardCrossProjectWriteState.input.destination, `${verb} to a destination`, null]]
      : [[guardCrossProjectWriteState.input.path, `${verb} of a ${verb === 'create_directory' ? 'folder' : 'file'}`, null]];
  for (const [p, what, kind] of ends) {
    if (typeof p !== 'string' || !p.trim()) continue;
    const abs = resolveTarget(expandTilde(p));
    if (!guardCrossProjectWriteState.PLUGIN_ONLY && recordAt(abs, kind)) recordBlock(what, p);
    if (kind === 'remove') judgeRemoval(abs, what, p);
    denyAsk(abs, what);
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
guardCrossProjectWriteState.scan = guardCrossProjectWriteState.shell.scanShell(rawCommand, { cwd: guardCrossProjectWriteState.SHELL_CWD, aliases: true, finds: true });
const command = guardCrossProjectWriteState.scan.command;
if (!command.trim()) process.exit(0);

guardCrossProjectWriteState.isVar = guardCrossProjectWriteState.shell.isVar;
// One normaliser per run: shell.anchorAt caches its compiled anchor by this function, so a fresh closure per write recompiled it each time.
guardCrossProjectWriteState.anchorNorm = (t: string): string => guardCrossProjectWriteState.nativePath(expandTilde(guardCrossProjectWriteState.shell.unquote(t)));
guardCrossProjectWriteState.anchorAt = (index: number) => guardCrossProjectWriteState.shell.anchorAt(guardCrossProjectWriteState.scan.cds, index, guardCrossProjectWriteState.SHELL_CWD, guardCrossProjectWriteState.anchorNorm);
if (!readHalfOff()) {
  try { const found = shellReadHits(); if (found.length) guardCrossProjectWriteState.readHits = found; } catch { /* the read half fails open */ }
}
// The deny-rule match folds case on darwin too: its default volume folds case, and realish fixes the case only of a folder that exists, so a rule's
// absent folder spelled in another case would pass. Used for this ask alone - more asks, never fewer; the allow checks keep base.mts's win32-only fold.
// Function declarations: the filesystem-server route above calls denyAsk while this module loads.
function foldedForAsk(p: string): string { return process.platform === 'win32' || process.platform === 'darwin' ? String(p).toLowerCase() : String(p); }
function insideFolded(target: string, dir: string): boolean {
  const t = foldedForAsk(realish(target));
  const d = foldedForAsk(dir);
  return t === d || t.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
}
// ITEM 9: a shell or filesystem-server write into a folder an `Edit(...)` deny rule names ASKS. The rule stops only Claude's edit
// tools, and under acceptEdits a shell `cp` or `mv` runs unasked; the guard lets a joined child write in the workspace by design.
// The Write / Edit tools' route has no call here: the spec (item 9) leaves it to Claude Code's own deny rule, which refuses those tools.
// An ask through blockCall, never a block: the user may mean the write. The target is judged by its real path, so a link or a
// junction on the way lands in the store it points at; a write whose real path is in the project reads no file; a member's memory
// is the guard's own refusal (block -> memoryBlock). A git path target `covers` its subtree: one at or above a rule's folder asks too. A settings file that cannot be parsed asks only for a write into a workspace
// member's folder or a granted folder (denyScope), never under an allow root; a missing, empty or whitespace-only one asks nothing.
function denyAsk(abs: string, what: string, covers = false): void {
  if (guardCrossProjectWriteState.PLUGIN_ONLY) return;
  const t = realish(abs);
  if (inside(t, guardCrossProjectWriteState.ROOT) || memberMemory(t)) return;
  guardCrossProjectWriteState.denyRead ??= denyRoots(guardCrossProjectWriteState.ROOT, CONFIG_DIR);
  const { roots, granted, unreadable } = guardCrossProjectWriteState.denyRead;
  // `covers`: a git path (`restore .`) writes everything under it, so a folder it holds that a rule names is written too
  const hit = roots.find((r) => insideFolded(t, r.dir) || (covers && insideFolded(r.dir, t)));
  if (hit) {
    global.BLOCK_DETAIL = { branch: 'deny-rule' };
    blockCall(guardCrossProjectWriteState.payload, 'critical',
      `Asking: ${what} writes into ${hit.dir}, which ${hit.rule} in ${hit.file} keeps from Claude's edit tools; a shell copy or move is not stopped by that rule - approve only if you meant this write.`);
  }
  if (unreadable !== null && denyScope(t, granted)) {
    global.BLOCK_DETAIL = { branch: 'deny-unreadable' };
    blockCall(guardCrossProjectWriteState.payload, 'critical',
      `Asking: ${what} writes into ${t}, and ${unreadable} could not be read or parsed, so its Edit deny rules are unchecked - fix the file, or approve only if you meant this write.`);
  }
}
// Judge one path token found at `index` in the command: only a token that can land out of tree
// is resolved at all - an explicitly out-of-tree spelling (absolute, ~-rooted, reaching up with
// `..`), or any relative path once a `cd` has moved the anchor. A bare relative path with the
// anchor still at the project root is this project's own file - the case that must never block.
// A command that only REMOVES or REPLACES a link (rm, unlink, `ln -n`/`-h`/`-T` onto a link, which replaces the link itself) touches
// the link, never what it points at. A plain `ln` onto a link writes through it, so it keeps the target's real path.
const TRAILING_SLASH = /[\\/]\.?$/;
const LN_NO_DEREFERENCE = /^(?:-[A-Za-z]*[nhT][A-Za-z]*|--no-dereference|--no-target-directory)$/;
const linkOnly = (verb: string | undefined, argv: string[] | undefined): boolean => verb === 'rm' || verb === 'unlink' || (verb === 'ln' && (argv ?? []).some((word) => LN_NO_DEREFERENCE.test(word)));
// The link is judged where it LIVES: its folder resolved, its own name kept. The place goes to `linkHere`, which realish reads first and
// `judge` empties after each target - never into the shared cache, so a later write through the same link in the command is judged by
// its real path (`ln -sfn <store> lnk && cp x lnk/`, `false && rm lnk; cp x lnk/`).
function seedLinkAt(abs: string): void {
  let link = false;
  try { link = fs.lstatSync(abs).isSymbolicLink(); } catch { link = false; }
  if (!link) return;
  // Fill the run-wide values first: each is cached for the whole command and reads paths through realish, so one read while the place is seeded
  // would keep this link's own place (a rule naming the link by its path would then mean the link, and miss a later write into the folder it leads to).
  if (!guardCrossProjectWriteState.PLUGIN_ONLY) {
    guardCrossProjectWriteState.denyRead ??= denyRoots(guardCrossProjectWriteState.ROOT, CONFIG_DIR);
    workspaceRoots(); memoryOf(); workspaceTop();
  }
  const at = path.join(realish(path.dirname(abs)), path.basename(abs));
  guardCrossProjectWriteState.linkHere.set(abs, at);
  guardCrossProjectWriteState.linkHere.set(at, at);
}
// A link to nothing yet has no real path, and a write through it creates the file it names: seeded as `abs`'s real path.
function seedDangling(abs: string): void {
  if (fs.existsSync(abs)) return;
  try { guardCrossProjectWriteState.linkHere.set(abs, realish(path.resolve(path.dirname(abs), fs.readlinkSync(abs)))); } catch { /* no link: the path as it stands */ }
}
// What acts on a link itself: a removal; the source of a move; a git path, which git replaces; a link or a move put over a
// link to anything but a folder; and `rm lnk && ln -s build lnk`, whose `ln` runs only once the link is gone.
const removedAt = new Map<string, number>();
function isFolder(abs: string): boolean {
  // only a path that is not there is no folder: any other error keeps the doubt
  try { return fs.statSync(abs).isDirectory(); } catch (e) { return (e as { code?: string }).code !== 'ENOENT'; }
}
function replacesLink(abs: string, index: number, what: string, verb?: string, argv?: string[], covers = false): boolean {
  if (linkOnly(verb, argv)) { if (verb !== 'ln') removedAt.set(abs, index); return true; }
  if (verb === 'git') return covers;
  // `rm lnk && ln -s build lnk`, `mv lnk old && mkdir lnk`: what runs only once the link is gone makes its own
  const gone = removedAt.get(abs);
  const freed = gone !== undefined && /^[^;&|\n]*&&[ \t]*$/.test(guardCrossProjectWriteState.scan.command.slice(gone, index));
  if (verb === 'mkdir') return freed;
  if (verb !== 'mv' && verb !== 'ln') return false;
  if (what !== 'a copy/move destination') { if (verb === 'mv') removedAt.set(abs, index); return verb === 'mv'; }
  if (verb === 'ln' && freed) return true;
  return !isFolder(abs);
}
function judge(rawIn: string, index: number, what: string, verb?: string, argv?: string[], covers = false) {
  try { judgeTarget(rawIn, index, what, verb, argv, covers); } finally { guardCrossProjectWriteState.linkHere.clear(); }
}
function judgeTarget(rawIn: string, index: number, what: string, verb?: string, argv?: string[], covers = false) {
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
  // A link of the project's that leads out of it takes the write with it. What replaces the link itself (`replacesLink`)
  // counts its folder alone (`rm lnk`, `rm lnk/a.txt`); a trailing slash, or any other write, follows it.
  const onLink = (abs: string): boolean => !TRAILING_SLASH.test(raw) && replacesLink(abs, index, what, verb, argv, covers);
  const leavesByLink = (): boolean => {
    const target = resolveTarget(guardCrossProjectWriteState.nativePath(raw), guardCrossProjectWriteState.ROOT);
    if (target === guardCrossProjectWriteState.ROOT) return false;
    const itself = onLink(target);
    if (!itself) seedDangling(target);
    const lands = realish(itself ? path.dirname(target) : target);
    return !inside(lands, realish(guardCrossProjectWriteState.ROOT));
  };
  if (!explicit && base === guardCrossProjectWriteState.ROOT && !leavesByLink()) {
    // this project's own file - unless a transcript sits in the project, or the project in the config dir's records
    if (!guardCrossProjectWriteState.PLUGIN_ONLY && RECORDS_NEAR_ROOT && recordAt(resolveTarget(guardCrossProjectWriteState.nativePath(raw), guardCrossProjectWriteState.ROOT), recordKind(what, verb))) recordBlock(what, raw);
    // ...but a link of the project's own can lead into a member's store or memory: judged by its real path (a plain file in the project reads no file).
    const target = resolveTarget(guardCrossProjectWriteState.nativePath(raw), guardCrossProjectWriteState.ROOT);
    if (onLink(target)) seedLinkAt(target);
    denyAsk(target, what, covers);
    if (!guardCrossProjectWriteState.PLUGIN_ONLY && memberMemory(realish(target))) block(what, raw, target, verb);
    return;
  }
  const expanded = guardCrossProjectWriteState.nativePath(expandTilde(raw));
  if (!path.isAbsolute(expanded) && base === null) return; // relative from an unknown anchor
  const abs = resolveTarget(expanded, base);
  // A removal unlinks a symbolic link itself, never what it points at (audit 2026-10-10 C31, session 5e550019: `rm -f`
  // of the session's own scratch link to a sibling repo was blocked as a write into that repo, and the denial offered to
  // open the sibling). The link is judged where it LIVES - its folder resolved, its own name kept - unless a trailing
  // slash makes the shell follow it. Seeded into realish's cache, so the verdict and a denial's names read the same path.
  if (onLink(abs)) seedLinkAt(abs);
  else seedDangling(abs);
  // A target whose own leading segment is a GLOB names no project, and the denial then built its
  // remedy out of the fabricated name - 'finish YOUR side against the current behaviour of `*`'.
  // Nothing can be handed off to a repo that cannot be named, so this passes rather than blocks. Asked only of a write
  // that is not allowed: the name climbs to the filesystem root for a .git, and asked of every write it cost a 245KB
  // chain of cd steps most of its time on Windows (2.1.7).
  if (!guardCrossProjectWriteState.PLUGIN_ONLY && recordAt(abs, recordKind(what, verb))) recordBlock(what, explicit ? raw : abs);
  if (recordKind(what, verb) === 'remove') judgeRemoval(abs, what, explicit ? raw : abs);
  denyAsk(abs, what, covers);
  if (allowed(abs)) return;
  // ...unless the glob can reach a member's memory (R072), which block() names.
  if (/[*?\[]/.test(otherProjectName(abs)) && !memberMemory(realish(abs))) return;
  // name the token the session wrote unless a cd moved it - then the resolved path says where it lands
  block(what, explicit ? raw : abs, abs, verb);
}
// A tool's own folder is no project: a system folder, and a dot-folder or toolchain folder under the home folder (the read
// half's zone test says which folders under HOME hold projects).
const HOOKS_DIR = realish(import.meta.dirname);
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
      const valueOptions = INTERPRETER_VALUE_OPTIONS[interpreterFamily(cand.name)];
      const paths = base ? interpreterPaths(argv, base, valueOptions) : Object.assign([] as string[], { script: undefined as string | undefined });
      // The deny-rule ask also judges every word whether or not its path exists (a script creates its output); the loop below keeps the existing ones. With no anchor
      // (`cd "$UNSET"`) only an absolute or ~-rooted word is judged, as a `cp` there is. The first word is the script: the plugin's own runner skips the ask, as below.
      // after `-m <module>` the word is an argument of the module, never the script
      const scriptWord = interpreterPaths(argv, base || guardCrossProjectWriteState.ROOT, valueOptions, () => false).script;
      // (python's `-m<name>` too; perl's and ruby's attached -m loads a module and the script still follows)
      const attachedModule = interpreterFamily(cand.name) === 'python';
      const moduleAt = argv.findIndex((a) => a === '-m' || (attachedModule && /^-m\w/.test(a)));
      const script = scriptWord !== undefined && moduleAt >= 0 && moduleAt < argv.indexOf(scriptWord) ? undefined : scriptWord;
      for (const word of interpreterDenyWords(argv, valueOptions)) {
        const tilded = expandTilde(word);
        if (paths.includes(word) || (!base && !path.isAbsolute(tilded))) continue;
        const abs = resolveTarget(guardCrossProjectWriteState.nativePath(tilded), base || guardCrossProjectWriteState.ROOT);
        // the plugin's own runner is an EXISTING file of the guards' folder: a new file there is no runner, whatever its place in the call
        if (word === script && inside(realish(abs), HOOKS_DIR) && fs.existsSync(abs)) continue;
        denyAsk(abs, `a ${cand.name} ${INTERPRETER_PATH_WHAT}`);
      }
      if (!base) continue;
      for (const word of paths) {
        const abs = resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), base);
        // the script the interpreter runs from the guards' own folder (the sensitive-data runner) runs plugin code and writes
        // nothing, wherever the plugin lives; a hook file passed as an ARGUMENT is still judged
        const ownScript = word === script && inside(realish(abs), HOOKS_DIR);
        const what = `a ${cand.name} ${INTERPRETER_PATH_WHAT}`;
        // The own script skips the deny-rule ask on purpose: it is the plugin's runner, it writes nothing, and a project that denies Edit on its installed
        // hooks folder would otherwise be asked for every run of it (CI Windows leg, 2026-11-28, asked for the same call). A path ARGUMENT into that folder,
        // and a script of any other denied folder, still ask - pinned in guard-cross-write-deny-rules.test.mts.
        // a path in a folder an `Edit(...)` deny rule names asks first, before the allowed-path skip, as a `cp` there does (the rule stops only Claude's edit tools)
        if (!ownScript) denyAsk(abs, what);
        if (allowed(abs) || toolOwnedPath(abs) || readAsked(word, index)) continue;
        if (ownScript) continue;
        judge(word, index, what, cand.name);
      }
    }
  }
}
// Only WRITE-shaped commands are considered, and only the paths they actually write to. A path
// that resolves inside the project - the overwhelming majority, relative paths included - never
// reaches the check, so the false-positive surface is limited to commands genuinely writing out
// of tree. The interpreter-script writes come last, as a literal path only.
for (const t of guardCrossProjectWriteState.scan.targets) judge(t.raw, t.index, t.what, t.verb, t.argv, t.covers);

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
// plugin-only mode asks nothing of a script it cannot read: that ask covers every write, which the stand-down switched off.
// Targets past the cap are the exception: they were read and left unjudged, a write into the plugins' code among them.
if (guardCrossProjectWriteState.PLUGIN_ONLY && !guardCrossProjectWriteState.scan.unread.some((u) => u.why === guardCrossProjectWriteState.shell.TOO_MANY_TARGETS)) process.exit(0);
const unread = guardCrossProjectWriteState.scan.unread.slice();
if (guardCrossProjectWriteState.scan.aliasUnreadAt >= 0) unread.push({ at: guardCrossProjectWriteState.scan.aliasUnreadAt, why: 'a git alias it could not read', path: null });
for (const u of unread) {
  const shown = u.path || 'this command';
  // A `find` that follows links and writes was read whole: where it walks is what nothing here can list, so it is asked.
  if (u.why === guardCrossProjectWriteState.shell.FOLLOWS_AND_WRITES) {
    global.BLOCK_DETAIL = { branch: 'find-follows' };
    blockCall(guardCrossProjectWriteState.payload, 'critical',
      `Asking: ${u.why}, past this workspace too - approve only if you meant what it can reach, or drop -L / -follow.`);
  }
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
