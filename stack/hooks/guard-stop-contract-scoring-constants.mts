// guard-stop-contract-scoring-constants.mts - the lines of a scoring rounds.log.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

export const ROUNDS_LOG = 'rounds.log';
export const LOG_TARGET_RE = /^target:\s*(.+)$/m;
export const LOG_RELEASED_RE = /^released\b/m;
export const LOG_ROOT_CAUSE_RE = /^output: root-cause$/m;
export const LOG_SETTLED_RE = /^(?:released|final)\b/m;
// `asked` is next's own line too: a withheld output waiting on the continue ask printed its Scored line (final review 3)
export const LOG_BACKED_RE = /^(?:released|final|asked)\b/m;
// how far before the cycle's opening a log's mtime may read, for a file system with coarse times
export const LOG_TIME_SLACK_MS = 2000;
