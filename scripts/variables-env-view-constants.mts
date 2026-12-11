// Constants of the two env views (`variables.js env --for validate|configure`): the closed sets and texts the bodies of validate step 8 and
// configure step 8 stated, kept here so the view logic holds none.
export const VIEWS = ['validate', 'configure'] as const;
export type View = (typeof VIEWS)[number];

/** Asks one AskUserQuestion call takes. */
export const ASKS_PER_CALL = 4;
export const TRUNCATION_NOTE = 'if fewer rows are visible above, the render was truncated: re-paste it verbatim';
export const NOTHING_TO_RECONCILE = 'environment: nothing to reconcile';

// Validate's table.
export const VALIDATE_HEADER = ['#', 'variable', 'state', 'now', 'accept', 'reason'] as const;
export const NONE = '-';
export const LABEL = { missing: 'MISSING', oldName: 'OLD NAME', retired: 'RETIRED', invalid: 'INVALID', leftover: 'LEFTOVER' } as const;
export const LABEL_ORDER = [LABEL.missing, LABEL.oldName, LABEL.retired, LABEL.invalid, LABEL.leftover] as const;
export const REASON_INTRODUCED = 'not set - introduced after this install';
export const REASON_NO_VALUE = 'no value offered';
export const REASON_OLD_NAME = 'is the old name - accepting moves the value, nothing is reset';
export const FOLD_DETAIL = /; fold (\S+)=(.+)$/;
/** The reason a leftover path key gives: it names the update command that moves the folder and removes the key. */
export const LEFTOVER_REASON: Record<string, string> = {
    ALFRED_CODE_DOCS_PATH: "retired in 2.8.0 - run /alfred-code:update, which moves the stack's docs from the root it names and then removes it",
    ALFRED_CODE_DATA_PATH: 'retired in 3.11.0 - run /alfred-code:update, which moves the folder it names into .alfred and removes it',
};
export const LEFTOVER_FALLBACK = 'run /alfred-code:update';

// A mode row's command, from the `mode <command>` detail the env rows carry, and the usage the user types.
export const MODE_USAGE: Record<string, string> = {
    'auto-run': 'on|off', 'auto-compact': 'on|off', scoring: 'on|off [level] [rounds]', 'guard-level': 'high|medium|low',
};
export const MODE_COMMAND = /^\/alfred-code:mode:([a-z-]+)$/;
export const MODE_DETAIL = /; mode (\S+)$/;
export const MODE_WRITE_NOTE = 'alone on its line; nothing is written';

// Configure's offers.
export const OFFER_HEADER = ['#', 'call', 'ask', 'now', 'answers'] as const;
export const REPORT_HEADER = ['variable', 'note'] as const;
export const ANSWER = {
    keep: 'keep (recommended); change - the new value via Other',
    keepDefault: 'keep the default (recommended); change - the new value via Other',
    keepOff: 'keep it off (recommended); turn it back on - Other: one number per key, in this order:',
} as const;
