// guard-stop-contract-flow-constants.mts - the fields and labels a solve-task stop prints.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// The three fields a solve-task stop names, in order.
export const STOP_FIELDS = ['Result', 'Progress', 'Leftovers'];
export const FRESH_OPTION_RE = /\b(?:fresh session|new session|fresh chat)\b/i;
export const APPROVE_OPTION_RE = /^\s*Approve\b/i;
export const SIZE_FIELD_RE = /\bSize\**\s*:\s*\**\s*(?:trivial|small|standard|cross)\b/i;
export const SMALL_SIZE_RE = /\bSize\**\s*:\s*\**\s*small\b/i;
export const MECHANICS_READ_RE = /\bmechanics\**\s*:\s*\**\s*read\b/i;
export const PASSES_FIELD_RE = /\bPasses\**\s*:/;
// The cross close report's lines. `[^\S\n]` after a line's start: `\s` there reads a run of blank lines once per line.
export const FINAL_GATE_FIELD_RE = /(?:^|\n)[^\S\n]*\**final gate\**\s*:/i;
export const LANES_FIELD_RE = /(?:^|\n)[^\S\n]*\**lanes\**\s*:/i;
export const CEILINGS_FIELD_RE = /(?:^|\n)[^\S\n]*\**ceilings\**\s*:/i;
// `notes purged:` since the handoff bus (2026-10-24); an older skill copy's `memories purged:` still closes
export const PURGED_FIELD_RE = /\b(?:notes|memories) purged\**\s*:/i;
export const RESULT_FIELD_RE = /(?:^|\n|[.;!?)]\s+|\s[-|]\s+)[^\S\n]*(?:[-*+]\s*)?\**Result\**\s*:([^\n]*)/gi;
// the field that ends a `Result:` written on one line with the others
export const AFTER_RESULT_RE = /\**(?:Progress|Leftovers)\**\s*:/i;
export const REVIEW_FIELD_RE = /\breview\**\s*:/i;
export const REPRO_FIELD_RE = /\bRepro\**\s*:/i;
// the files a session edits before habits-execution-strategy is owed
export const STRATEGY_FILES_MIN = 2;
