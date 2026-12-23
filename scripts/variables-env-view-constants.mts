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
    'auto-run': 'on|off', 'auto-compact': 'on|off', scoring: 'on|off [level] [level [stall] | stall <n> | rounds <n> | <n>]', 'guard-level': 'high|medium|low',
};
export const MODE_COMMAND = /^\/alfred-code:mode:([a-z-]+)$/;
export const MODE_DETAIL = /; mode (\S+)$/;
export const MODE_WRITE_NOTE = 'alone on its line; nothing is written';

// Configure's offers.
export const ASKABLE_STATES = ['ok', 'invalid', 'introduced', 'probed', 'workspace', 'group-off', 'renamed-from'] as const;
export const PROBE_FAILURE = /^probe (failed|timed out)/;
export const PROBE_DETAIL_SPLIT = ' - ';
export const OFFER_HEADER = ['#', 'call', 'ask', 'now', 'answers'] as const;
export const REPORT_HEADER = ['variable', 'note'] as const;
export const ANSWER = {
    keep: 'keep (recommended); change - the new value via Other',
    keepDefault: 'keep the default (recommended); change - the new value via Other',
    keepOff: 'keep it off (recommended); turn it back on - Other: one number per key, in this order:',
    keepThem: 'keep them (recommended); set your own - Other: one number per key, in this order:',
    keepGroup: 'keep (recommended); change - Other: one value per key, in this order:',
    useHead: "use '",
    useTail: "' (recommended); change - the new value via Other",
    noFeature: '; do not use the feature - writes',
} as const;
/** The note after a value in an ask's `now` cell, by state. */
export const NOW_NOTE = {
    invalid: 'invalid: ', introduced: 'not set - catalog default', workspace: 'from ', off: 'off', probed: 'probed: ',
    oldNameHead: 'old name ', oldNameTail: ' - accepting moves the value',
} as const;
/** The text of a row that is reported with no question. */
export const REPORT_TEXT = {
    mode: 'mode ', type: ' - type ', oldNameHead: 'old name ', oldNameMode: ' - the installer moves it on its next run; type ', probeTail: ' - nothing offered', notServed: ' - no question asked',
} as const;
export const SECRET_LINE = 'secret: ';
export const SECRET_JOIN = ' - ';
/** What a mode key's empty value reads as. */
export const UNSET = 'unset';
/** The characters of a cell that would split a row of the pasted table. */
export const LINE_BREAKS = /[\t\r\n]+/g;

/** The words of the view lines and cells, kept apart from the logic. */
export const TEXT = {
    notSet: 'not set - ', probedHead: "not set - probed '", probedMid: "': ", move: 'move ', moveArrow: ' -> ', foldAdd: 'add ', foldTo: ' to ', foldThen: ', then drop', drop: 'drop',
    thenType: '; then type ', modeLine: 'mode: ', modeEquals: ' = ', modeJoin: ' - ', setTo: ' to ', counts: 'counts: ', toWrite: 'to write: ', total: 'total: ', totalZero: 'total: 0 environment', totalTail: ' environment - ',
    noQuestion: 'no question:', asks: 'asks: ', asksIn: ' in ', asksCalls: ' calls of at most ',
} as const;
