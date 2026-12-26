// shell-guards-runner-constants.mts - the named values of the guard runner: which guards it treats apart, its compile cache, and the sensitive runner's line.
// A part of the dispatcher shell-guards-command.mts: named values only.

// The guards whose exit 2 ends the run where it stands (2.1.5 M2) - hook-prelude.mts PROTECTIVE's shell members,
// spelled here so a dispatcher running without the prelude keeps the rule.
export const PROTECTIVE = new Set(['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value', 'guard-web-command']);
// A guard whose command runs as it loads and ends there: a load that comes back judged nothing, and its thin entry asks.
export const ENDS_AT_LOAD = new Set(['guard-cross-project-write']);

// ---- the compile cache ----
export const CACHE_PREFIX = 'alfred-v8-';
export const GUARD_PARAMS = ['exports', 'require', 'module', '__filename', '__dirname'];
export const CACHE_FILE_MODE = 0o600;
export const WRITABLE_BY_OTHERS = 0o022;
// 'wx' creates the file or fails: a link or a file already at the save's tmp name is never written through (B11-C3).
export const CREATE_ONLY = 'wx';

// ---- a nested run ----
// Set while the dispatcher runs a guard as a step of its own.
export const GUARD_NESTED_ENV = 'ALFRED_CODE_GUARD_NESTED';

// ---- the sensitive runner's line ----
// The guards that keep a reader of their own, so each runner line is judged by them again.
export const OWN_READERS: readonly string[] = ['guard-secret-value', 'guard-read-whole-file'];
export const RUNNER_LINES_MAX = 4;
export const RUNNER_CAP_ROUTE = `run at most ${RUNNER_LINES_MAX} runner calls per command, each at the top level or inside one shell`;
export const RUNNER_LINE_ROUTE = "run the line's safe form instead, outside the runner or inside it";
export const CHILD_CLASSES: readonly string[] = ['route', 'critical', 'routine'];
