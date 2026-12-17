// docs-session-constants.mts - the named values docs-session-command.mts and two or more of its parts share: caps, windows, patterns and closed sets.
// A part of docs-session-command.mts: values only, no state and no call, so every part imports it first.
export const ASK_SECTIONS = 3;
export const READ = 'node .claude/hooks/docs.js';
export const HOOK_BUDGET_MS = 6000;
export const SWEEP_MS = 7 * 24 * 3600 * 1000;
export const MAIN_ACTOR = 'main.session';
export const LEGACY_DOCS_ROOT = '.claude/docs';
export const UNKNOWN_SOURCE_WRITE = '<unknown source write>';
export const UNKNOWN_INTERPRETER_WRITE = '<unknown interpreter write>';
export const INLINE_FLAG = /^-(?:e|c|p|-eval|-print)$/;
// The spans of this session's own write-capable shell runs (recordRun): how many are kept, and what ends one. A run's
// span closes at its call's timeout (the harness default when none is given, its cap past that) plus the slack.
export const RUNS_KEPT = 50;
export const RUN_TIMEOUT_DEFAULT_MS = 120000;
export const RUN_TIMEOUT_MAX_MS = 600000;
export const RUN_SLACK_MS = 2000;
// A run that outlives its call: a PowerShell job, a command sent to the background with an `&`, nohup, setsid.
export const BACKGROUND_COMMAND = /\bStart-Job\b|-AsJob\b|(?:^|[^&>|\s])\s*&(?![&>])|\b(?:nohup|setsid)\b/i;
// The system folders a read verb is run from by its full path (`/usr/bin/grep`): the folder is dropped before the read test.
export const SYSTEM_BIN = /^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?s?bin\//;
// Claude Code's own limits for a shell call: the default and the cap come from these variables when they are set.
export const RUN_TIMEOUT_ENV = { default: 'BASH_DEFAULT_TIMEOUT_MS', max: 'BASH_MAX_TIMEOUT_MS' } as const;
// A read verb that still writes where it is told to (`sort -o out in`), or checks work out (`gh pr checkout`): no read.
export const SORT_OUTPUT = /\s-[a-zA-Z]*o\b|\s--output\b/;
