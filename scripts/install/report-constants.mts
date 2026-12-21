// The named values of the run report (install/report.mts): the two closing lines of a project run.

export const EVENT = Object.freeze({ added: 'added', updated: 'updated', removed: 'removed', kept: 'kept' });
// Names listed in a report line before it ends in `, ...`.
export const NAME_CAP = 8;
export const NAME_JOIN = ', ';
export const NAME_OVERFLOW = '...';
export const TOP_REL = '.';
// The seat deny rows of a run are ONE item in a report, so a list of dozens never hides the files behind `, ...`.
export const DENY_KIND = 'deny';
export const DENY_ITEM = (count: number): string => `deny rows (${count})`;
export const REPORT_PREFIX = 'report:';
export const NEW_SESSION_LINE = 'new session needed: rule files and agents load when a session starts - start one (or /clear) to pick them up';
// The item kinds a session loads at its start: a run that changed one tells the user to start a new session.
export const SESSION_KINDS = Object.freeze(['rule', 'agent', 'cursor-rule']);
// A line a project's own run printed (`==> report: .: ...`), read by the cascade to relabel it with the child's path.
export const REPORT_LINE_AT_TOP = /^==> report: \.: (.+)$/m;
