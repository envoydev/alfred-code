// PreToolUse gate (Read, and the shell tools Bash, PowerShell and Monitor): enforce alfred-navigation.md's hard rule - "Read
// is for code you've ALREADY located, never to find a symbol." Blocks a whole-file Read of a
// large source file so navigation goes through the navigation tools (LSP documentSymbol -> goToDefinition, or the server the tool order names)
// first; on a shell tool it blocks the same dump routed around the Read tool (a bare `cat file.ts` -
// measured: one session cat-ed the exact file the Read matcher had blocked, unblocked, and a
// 47-file grep loop dumped ~19.8k tokens the guard never saw). It also caps CUMULATIVE ranged
// reads per file per session: 2-3 half-splits that reconstruct the whole file satisfied the
// per-call check in 7 files across one run with zero counter-examples, so past ~60% coverage
// the remainder goes through the navigation tools. A cat whose output is redirected into a file is a copy,
// not a dump, and passes. A block goes through blockCall: the prelude's ask or deny on stdout with exit 0 (a Cursor deny or
// park exits 2), or, with no prelude, the reason on stderr and exit 2. Exit 0 with no output allows the call.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import pathMod from 'node:path';
import { ENTRY_FILE, docsRootEnv } from './guard-read-whole-file-base.mts';
import { JUDGE_MAX_WORK } from './guard-read-whole-file-constants.mts';
import { judgeRead } from './guard-read-whole-file-read.mts';
import { docsRootRel, escapeRe } from './guard-read-whole-file-rules.mts';
import { judgeShell } from './guard-read-whole-file-shell.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import type { Payload } from './guard-read-whole-file-types.mts';

const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

declare global
{
  // The judging budget and its test-preload ceiling (JUDGE_MAX_WORK, guard-read-whole-file-constants.mts). BLOCK_VERDICT and BLOCK_DETAIL: hook-prelude.mts.
  var JUDGE_WORK: { used: number, max: number } | undefined;
  var JUDGE_WORK_MAX: unknown;
}
guardReadWholeFileState.JUDGE_WORK = global.JUDGE_WORK = { used: 0, max: Number(global.JUDGE_WORK_MAX) || JUDGE_MAX_WORK };

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
guardReadWholeFileState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    guardReadWholeFileState.envOf = prelude.envOf;
    off = prelude.standDown('guard-read-whole-file');
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}
let payload: Payload | null = null;
try {
  payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // unparseable stdin - don't block
}
if (!payload || typeof payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
guardReadWholeFileState.payload = payload;
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorStandDown(guardReadWholeFileState.payload, ENTRY_FILE); } catch { /* no prelude: run */ }
if (cursorOff) process.exit(0);

// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: unknown, ...rest: unknown[]) => boolean;
  process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
  const exit: typeof process.exit = process.exit.bind(process);
  process.exit = ((code?: number | string | null) => {
    if (code === 2 || global.BLOCK_VERDICT) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || guardReadWholeFileState.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(guardReadWholeFileState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: guardReadWholeFileState.payload.hook_event_name || guardReadWholeFileState.payload.tool_name || '',
          tool: guardReadWholeFileState.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: guardReadWholeFileState.payload.agent_id || null,
          tool_use_id: guardReadWholeFileState.payload.tool_use_id || null,
          reason: ((global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0] as string).slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  }) as typeof process.exit;
})();
// Resolve a possibly-relative path the way the session sees it. The hook subprocess's own
// cwd is NOT the Bash tool's persisted cwd (a prior `cd` in another call moves it), so a bare
// relative path must be anchored - same anchor the sibling hooks use (measured: 10 relative
// `cat -n` dumps after a `cd` all resolved ENOENT -> lineCount 0 -> the guard silently passed
// ~20k tokens of whole-file dumps; reproduced: the same payload blocks from the project root).
guardReadWholeFileState.anchorDirs = [process.env.CLAUDE_PROJECT_DIR, guardReadWholeFileState.payload.cwd, process.cwd()].filter((d): d is string => typeof d === 'string' && d !== '');
// Git Bash / MSYS spell a Windows path in POSIX MOUNT form (`/c/Users/...`, `/cygdrive/c/...`),
// which node on win32 resolves against the CURRENT drive instead - the same falsehood that made
// the cross-project guard block a session's own temp cleanup. Translate before resolving; off
// Windows the spelling is a real POSIX path and is never touched.
// The translation is shell-writes.mts's one home (2.1.5 M8); without the module a path is taken as written.
guardReadWholeFileState.nativePath = (p) => String(p);
try { ({ nativePath: guardReadWholeFileState.nativePath } = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* an install without it */ }
// A git object a command prints whole (`git show HEAD:src/a.ts`, `:src/a.ts`), read once and sized as the file it is
// (audit 2026-10-30 HK-19): its spelling is the key the size and line checks below look up before the disk.
guardReadWholeFileState.VIRTUAL = new Map();
// The folder the shell stands in where a name is judged: the call's own until a `cd` of the command moves it, null where
// the guard cannot follow one.
guardReadWholeFileState.here = guardReadWholeFileState.payload.cwd || null;
// Set by the shell matcher when the command cd's somewhere it cannot follow (a variable, `-`): a relative target that
// resolves nowhere may then sit under that unknown directory.
guardReadWholeFileState.unfollowedCd = false;
// The heredoc readers of shell-writes.mts: a body is blanked as the data it is, each heredoc's first line kept, since
// `cat <<'EOF'; cat big.ts` runs its dump on that line (2.1.6 K1).
guardReadWholeFileState.blankHeredocs = (c) => c; // a copy that runs before shell-writes.mts lands blanks nothing and judges every body as code
guardReadWholeFileState.heredocsOf = () => [];
guardReadWholeFileState.heredocBody = () => '';
guardReadWholeFileState.heredocVerbatim = () => false;
guardReadWholeFileState.heredocSubstitutions = () => [];
guardReadWholeFileState.commandIndex = () => 0;
guardReadWholeFileState.groupsAsCuts = (t) => t;
try { ({ blankHeredocs: guardReadWholeFileState.blankHeredocs, heredocsOf: guardReadWholeFileState.heredocsOf, heredocBody: guardReadWholeFileState.heredocBody, heredocVerbatim: guardReadWholeFileState.heredocVerbatim, heredocSubstitutions: guardReadWholeFileState.heredocSubstitutions, commandIndex: guardReadWholeFileState.commandIndex, groupsAsCuts: guardReadWholeFileState.groupsAsCuts } = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* an install without it */ }
guardReadWholeFileState.actorKey = String(guardReadWholeFileState.payload.agent_id || 'main');
// Stage 4c: where a rule store exists the loader's view decides - a store rule (a root's in a joined child too) is named
// by its path, a native one by .claude/rules. Read only once a write matched a rule (`ruleAt`, in
// guard-read-whole-file-rules.mts); without the loader its `ruleInstalled` decides.
guardReadWholeFileState.loaded = undefined;
// A `.md` target under the docs root or `.claude/` is governed by no rule (announceRules).
guardReadWholeFileState.UNGOVERNED_MD = new RegExp(
  `(?:^|[\\s"'=])(?:\\./)?(?:\\.claude|${escapeRe(docsRootRel())})/`);
// The last read loop judged (readLoopEchoes, guard-read-whole-file-verbs.mts): one pass over the command's loop words, its
// answer kept for the command's every `done` stage.
guardReadWholeFileState.loopMemo = { command: null, echoes: false };
// SHELL ROUTE: which tools carry a shell command (Bash, PowerShell, Monitor) is shell-writes.mts's one list, shipped beside
// this hook on both routes. A copy that runs before it lands judges by the payload's shape - a string `command` - and
// blanks no quoted span in the loop test.
guardReadWholeFileState.shellWrites = null;
try { guardReadWholeFileState.shellWrites = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts'); } catch { guardReadWholeFileState.shellWrites = null; }

const input = guardReadWholeFileState.payload.tool_input || {};
if (guardReadWholeFileState.shellWrites ? guardReadWholeFileState.shellWrites.isShellTool(guardReadWholeFileState.payload.tool_name) : typeof input.command === 'string') judgeShell(input);
else judgeRead(input);
process.exit(0);
