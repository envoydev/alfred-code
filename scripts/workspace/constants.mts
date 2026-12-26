// The named values of the workspace verbs. Their exit codes are workspace-include's EXIT: a usage error and a record another
// run holds locked exit apart from every other failure, so a caller can tell them.

// How long each spawned run may take: a read-back of the plan, the preflight's asks, a whole update.
export const PLAN_TIMEOUT_MS = 120000;
export const PREFLIGHT_TIMEOUT_MS = 60000;
export const UPDATE_TIMEOUT_MS = 600000;

/** The moments the role ask is put, as `--when` names them. */
export const WHEN = ['init', 'update', 'configure'];
/** The one job of an `account-instructions` call. */
export const ACCOUNT_MODES = ['--check', '--apply', '--decline', '--remove'] as const;
export const SHA256_RE = /^[0-9a-f]{64}$/;

// ---- status ----
/** The off-list entry that turns off the guard which applies the model file. */
export const MODEL_GUARD_RE = /(^|,)\s*guard-unapproved-dispatch(\.js)?\s*(,|$)/i;
/** The hook profile that carries no such guard. */
export const MINIMAL_PROFILE = 'minimal';
/** The last load check, below the folder of the workspace file. */
export const LOAD_CHECK = ['state', 'workspace-check.json'] as const;

// ---- the answers file ----
/** Each ask line plan prints, and the installer flag that answers it. */
export const ANSWER_FLAGS = ['--docs-root-move', '--docs-root-leave', '--instructions-file', '--instructions-at', '--add'];
/** The one flag of them that may be given more than once. */
export const REPEATED_FLAG = '--add';
/** `--hold` is the user's 'No, only this project', kept as the top project's entry: written at the ask, so the cascade call
 *  after this project's own run is one line on either answer. */
export const HOLD = 'hold';
export const TOP = '.';

// ---- the plan and the cascade ----
/** The preflight's lines that are asks, as `--asks` prints them for one project. */
export const ASK_LINES = [/^docs-move: offer /, /^instructions-file: .*\bupdate=ask/, /^instructions-both: ask$/, /^workspace: role-ask /, /^policy-rev: stale /];
export const TABLE_HEAD = ['project', 'scope', 'version', 'adds', 'drops', 'asks'];
export const FAILED_LINE_RE = /^(?:==>)?\s*\d+ step\(s\) reported a failure above/m;
/** How many of a failed run's reasons are printed. */
export const REASONS_SHOWN = 5;

// ---- ignore-child's closing lines (W3 Task 7) ----
export const IGNORED_RELEASED = (rel: string) => `workspace: ${rel} ignored - nothing of this workspace reaches it`;
export const IGNORED_STAMPED = (rel: string) => `workspace: ${rel} ignored - its exclude rows are written at this root's next update, its disabled-server rows at its own`;
export const IGNORED_SWITCH_OFF = (rel: string) => `workspace: ${rel} ignored - its ALFRED_CODE_WORKSPACE is 0, so its update released nothing: it keeps its parent line, and Claude Code still loads this workspace's instruction files there until the switch is on and an update runs there`;
export const IGNORED_BELOW_FAILED = (rel: string) => `!! workspace: ${rel} ignored and its own update finished, but a project below it did not (the cascade lines above) - run /alfred-code:update in that project`;
// A cascade's summary line: a failed or skipped project below is a cascade that did not finish (the cascade exits 0); a nested one is not.
export const CASCADE_SHORT = /^cascade: done \d+ updated, (\d+) failed, (\d+) skipped/m;
export const IGNORED_NO_INSTALL = (rel: string) => `workspace: ${rel} ignored - no install there: the stack sends it nothing; Claude Code still loads this workspace's instruction files, .claude/rules and .mcp.json servers into it until an install there writes the exclude and disabled-server rows`;
