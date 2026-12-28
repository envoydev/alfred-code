// The named values of the run report (install/report.mts): its events, the cap of a listed line and the closing lines of a project run.

import { REPORT_KIND } from './cursor-rules/constants.mts';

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
export const NEW_CURSOR_SESSION_LINE = 'new session needed: Cursor loads rule files when a chat starts - start a new Cursor chat to pick them up';
export const NEW_SESSION_LINE = 'new session needed: rule files and agents load when a session starts - start one (or /clear) to pick them up';
// The item kinds a session loads at its start: a run that changed one tells the user to start a new session.
export const SESSION_KINDS = Object.freeze(['rule', 'agent', REPORT_KIND]);
// A line a project's own run printed (`==> report: .: ...`), read by the cascade to relabel it with the child's path.
export const REPORT_LINE_AT_TOP = /^==> report: \.: (.+)$/m;
/** A run's lines on its instruction file - Cursor does not read it, or git shows a local one: a workspace cascade passes a child's on. */
export const INSTRUCTIONS_LINES = /^(?:==>)?\s*instructions: ((?:Cursor|git shows) .+)$/gm;
