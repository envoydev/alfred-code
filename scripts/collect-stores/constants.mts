// The named values of the store table (scripts/collect-stores.mts): the hooks' own limits a missing store is explained by, the names it reads, and the read budgets.
import type { StoreClass } from './types.mts';

/** history-command.mts prune: the 200 newest records, 180 days. */
export const HISTORY_KEEP = 200;
export const HISTORY_DAYS_MS = 15552000000;
/** fresh-session-window.mts: the newest 40 rows of compact-points.json and models.json, 30 days. */
export const WINDOW_KEEP = 40;
export const WINDOW_DAYS_MS = 2592000000;

/** One row per name prefix under state/sessions/, in the receipt's order. */
export const SESSION_PREFIXES: [string, StoreClass][] = [
    ['AUTO-RUN-', 'meta'], ['AUTO-APPROVED-', 'meta'], ['AUTO-TAKEN-', 'meta'], ['AUTO-SAID-', 'meta'], ['AUTO-COMPACT-', 'meta'], ['COMPACT-STATE-', 'meta'], ['twins-', 'meta'],
    ['review-snapshot-', 'meta'], ['trivial-', 'meta'], ['untracked-', 'meta'], ['turn-check-', 'text'],
    ['AGENT-CAP-', 'meta'], ['PARKED-', 'text'], ['AWAY-DONE-', 'text'], ['AWAY-WAYS-', 'text'], ['AWAY-ACT-', 'meta'], ['MODE-QUEUED-', 'meta'],
    ['SCORING-', 'text'], ['preferences-', 'text'], ['rules-', 'meta'], ['task-start-', 'meta'], ['wip-branches-', 'meta'],
];
/** The prefixes every hook temp file starts with: the one list the tmp row and the drift test's sweep check read. */
export const TMP_PREFIXES = ['alfred-', 'guard-', 'docs-session-'];
/** The temp files never collected: the V8 compile cache and the machine-wide stop-contract log. */
export const TMP_NEVER = [/^alfred-v8-.*\.bin$/, /^guard-stop-contract\.log$/];
/** The layers layout.variablesOf reads that are no workspace member's file. */
export const OWN_LAYERS: ReadonlySet<string | undefined> = new Set(['settings.local.json', 'own', 'env']);

/** A proof receipt is a few lines: a larger file under approvals/ is none. */
export const APPROVAL_MAX_BYTES = 65536;
/** One read of a store streamed line by line. */
export const CHUNK_BYTES = 1048576;
/** A transcript's first and last timestamp are looked for in steps of 64 KB, up to 8 MB from each end. */
export const EDGE_STEP = 65536;
export const EDGE_MAX = 8388608;
export const NEWLINE = 10;
