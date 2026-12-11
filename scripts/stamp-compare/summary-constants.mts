// The named values of the stamp-compare summary (scripts/stamp-compare/summary.mts).

// The categories in print order; a path whose first folder (after an optional `stack/`) is none of them is `other`.
export const CATEGORIES = ['skills', 'agents', 'rules', 'hooks', 'commands', 'scripts'] as const;
export const OTHER = 'other';

export const SUMMARY_FLAG = '--summary';
export const STACK_PREFIX = 'stack/';
export const NAME_SEPARATOR = ', ';
