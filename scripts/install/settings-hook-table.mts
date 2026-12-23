// The hook timeout, async and failure tables, and the folded dispatcher rows.
import * as shellGuards from '../../stack/hooks/shell-guards-command.mts';
import * as fileGuards from '../../stack/hooks/file-guards-command.mts';
import * as historySession from '../../stack/hooks/history-session-command.mts';
import type { HookSpecRow, HookCommand } from './settings-types.mts';

// Both dispatchers fold their guards' rows into one row each (R11 for the shell tools, 2.1.5 M3 for the file tools).
// The turn check's Stop row rides history-session's Stop process too (the user's ruling of 2026-10-16).
export const foldDispatchers = (rows: HookSpecRow[], opts?: { listGuards?: boolean }): HookSpecRow[] => historySession.wiringRows(fileGuards.wiringRows(shellGuards.wiringRows(rows, opts), opts));

// A hook's run is mostly its node spawn (audit 2026-10-14, cold p50 of 10 runs: a bare `node -e 0` 23.8ms, a single hook
// 26-52ms, the stop contract's Stop 181.8ms on a 19MB transcript, the shell dispatcher 58.7-209.9ms with a commit's git
// reads), but a `command` hook with no timeout takes Claude Code's 600s default - so one stalled subprocess
// freezes the session for ten minutes. 10s is ~50x the slowest single hook measured and still fails fast.
// The start, prompt and Stop events get 30s (EVENT_TIMEOUTS below): three compactions lost 11-12 of 12 start hooks at
// 10s when the machine was loaded - the nodes were killed before they ran - and 30s still ends a real hang.
export const HOOK_TIMEOUT = 10;
// The event-wide budget of the hooks that only add context or watch a turn. A row that fails closed (onFailureFor 'block')
// is left out: its own bound is the one it already has, so a stalled gate never holds a call for longer. A per-file row
// of HOOK_TIMEOUTS wins over this table.
export const EVENT_TIMEOUTS: Readonly<Record<string, number>> = { SessionStart: 30, SubagentStart: 30, UserPromptSubmit: 30, Stop: 30 };
// The ONE declared exception: check-turn-build.js runs a scoped tsc / dotnet build at Stop, which is
// seconds of real work, not a 25ms spawn - and it keeps its checks inside 50s of this. Keyed by EVENT:
// the same file's PostToolUse half only appends a path, and a stall there must die at 10s like any
// other hook. The plugin entry's generator reads the same table (build-marketplace.mts).
// The shell-guard dispatcher runs every shell guard in one process, so its budget is theirs summed:
// each guard keeps the 10s it had as its own hook.
// history-session's Stop carries the turn check (history-session-command.mts wiringRows), so it takes the check's 60s.
// guard-stop-contract.js's PreToolUse rows (AskUserQuestion, SubagentHandback) take 20 s: a would-be blind-approval denial waits up to 4 s
// (ASK_ROW_WAIT_MS) for the ask's message to reach the transcript, and a load that makes a start take 20-27 s would time out the 10 s row. Its Stop row stays on the event's 30 s.
// The commit gate's own `^mcp__.*` row fails closed (BLOCK_ON_FAILURE), so a cold start that outlasts 10 s would refuse an MCP call
// the gate never judged: it takes 30 s, and its own 8 s refusal inside it is unchanged. The write guard's and the config
// guard's `^mcp__.*` rows fail closed too, and take the same 30 s for the same reason.
export const HOOK_TIMEOUTS = { 'check-turn-build.js': { Stop: 60 }, 'history-session.js': { Stop: 60 }, 'guard-stop-contract.js': { PreToolUse: 20 }, 'guard-ungated-commit.js': { PreToolUse: 30 },
    'guard-cross-project-write.js': { PreToolUse: 30 }, 'guard-config-protection.js': { PreToolUse: 30 }, 'guard-data-class.js': { PreToolUse: 30 }, 'guard-unapproved-dispatch.js': { PreToolUse: 30 }, [`${shellGuards.SELF}.js`]: { PreToolUse: HOOK_TIMEOUT * shellGuards.GUARDS.length },
    [`${fileGuards.SELF}.js`]: { PreToolUse: HOOK_TIMEOUT * fileGuards.GUARDS.length } };
export const timeoutFor = (file: string, event: string): number => ((HOOK_TIMEOUTS as Record<string, Record<string, number> | undefined>)[file] || {})[event]
    || (onFailureFor(file, event) !== 'block' && EVENT_TIMEOUTS[event]) || HOOK_TIMEOUT;
// A hook whose only work is a side effect runs with `async: true`: the call never waits on its node spawn, and an async
// hook can neither block nor decide ('Async hooks can't block or control Claude's behavior', code.claude.com/docs/en/hooks,
// 'Run hooks in the background'). Keyed by file and EVENT, `*` for every event: the tool-usage log (23.9ms on every tool
// call, audit 2026-10-08 row 28). The stop contract's PostToolUse / PostToolUseFailure probe rode here until the deep
// hooks review 2026-10-16 dropped it (27,380 runs for 250 rows nobody read). The plugin entry's generator reads the same
// table.
const ASYNC_HOOKS: Record<string, string | string[]> = { 'instrument-tool-usage.js': '*' };
export const asyncFor = (file: string, event: string): boolean => { const on = ASYNC_HOOKS[file]; return on === '*' || (Array.isArray(on) && on.includes(event)); };
// A hook that FAILS - cannot start, times out, exits other than 0 / 2, prints invalid output - lets the call through by
// default; `onFailure: "block"` blocks it instead, as an exit 2 would (code.claude.com/docs/en/hooks, 'Block the action
// when a hook fails', Claude Code 2.1.295+). The two dispatchers carry it: the shell one (audit 2026-10-14 HK07, the user's
// ruling) for its rm, force-push and secret guards, and the file one (audit 2026-10-30 HK-21, the plan's ruling) for the
// secret guard on Read and Grep - each a protective guard a crashed or stalled dispatcher would silently pass. The price: a
// broken install blocks every shell and file-tool call until fixed; the rollback is dropping the row here (an update then
// takes the key off the copy route's entry) or `claude plugin disable` on the plugin route. An older Claude Code drops the
// key: its hook entry is a non-strict zod object (2.1.100 and 2.1.294 bundles read 2026-10-14), so nothing is rejected.
// The secret guard's own PreToolUse row - a filesystem server's read of a file (audit 2026-10-30 HK-26) - is the same
// read the file dispatcher refuses on failure, so it fails closed too (hooks audit 2026-11-19 B6-S3), and so does its `ReadMcpResourceTool`
// row (T4b: a `file:` resource template reads any file) - the cost there is that every server's resource read blocks on a broken install, not
// only a file's. So does the commit
// gate's own `^mcp__.*` row (the user's pick, 2026-12-09): a forge server's merge or push that the gate could not judge
// would pass otherwise; its shell half already rides the dispatcher. So does the web-command guard's PreToolUse screen row: a
// crash or a timeout would let a terminal paste through (its shell row rides the dispatcher; its record row is PostToolUse and
// stays fail-open, since a crash there loses one record). So do the write guard's and the config guard's `^mcp__.*` file-tool
// rows: a filesystem server's write that could not be judged would land (their shell and file-tool calls ride the dispatchers).
// So do the data-class guard and the dispatch guard: nothing else matches a WebSearch, a WebFetch or a Task call, so a crash
// or a Node under the floor let it through. Both take 30 s, so a cold start does not refuse a call the guard never judged.
// The plugin entry's two setup gates (run-dir-gate and
// guard-layer-table, on their Bash rows only) set the key in `build-marketplace.mts`: they are no copy-route hooks.
const BLOCK_ON_FAILURE: Record<string, string[]> = { [`${shellGuards.SELF}.js`]: ['PreToolUse'], [`${fileGuards.SELF}.js`]: ['PreToolUse'], 'guard-secret-value.js': ['PreToolUse'], 'guard-ungated-commit.js': ['PreToolUse'], 'guard-web-command.js': ['PreToolUse'],
    'guard-cross-project-write.js': ['PreToolUse'], 'guard-config-protection.js': ['PreToolUse'], 'guard-data-class.js': ['PreToolUse'], 'guard-unapproved-dispatch.js': ['PreToolUse'] };
export const onFailureFor = (file: string, event: string): 'block' | undefined => ((BLOCK_ON_FAILURE[file] || []).includes(event) ? 'block' : undefined);
export const hookEntry = (command: string, timeout: number, file: string, event: string): HookCommand => ({ type: 'command', command, timeout, ...(asyncFor(file, event) ? { async: true } : {}),
    ...(onFailureFor(file, event) ? { onFailure: onFailureFor(file, event) } : {}) });
// The `attribution` keys the seed writes when absent (code.claude.com settings reference).
export const ATTRIBUTION_OFF: [string, string | boolean][] = [['commit', ''], ['pr', ''], ['sessionUrl', false]];
