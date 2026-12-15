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
