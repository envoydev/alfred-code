export const HOOKS_OFF_KEY = 'ALFRED_CODE_HOOKS_OFF';
export const BY_STACK_KEY = 'ALFRED_CODE_HOOKS_OFF_BY_STACK';

export const LEDGER_KINDS = ['none', 'stamp', 'missing'] as const;

export const RESET_LINE = 'ALFRED_CODE_HOOKS_OFF reset - no install record says the user typed it';
export const KEPT_NO_STAMP_LINE = 'ALFRED_CODE_HOOKS_OFF kept - no stamp, so the stack wrote none of it';
export const REMOVED_LINE = 'ALFRED_CODE_HOOKS_OFF removed - the value typed in settings.json applies';

export const guardBackLine = (guard: string): string =>
    `ALFRED_CODE_HOOKS_OFF: ${guard} back on - a protective guard is never kept off without an install record`;
export const sharedOffLine = (name: string): string =>
    `hook ${name} stays off - .claude/settings.json names it; remove it there to turn it on`;
