// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-summary-constants.mts - every named value of rules-summary.mts: the heads of its lines, the tools an edit goes through and
// the names of its records.

export const SUMMARY_HEAD = 'Native rules, full text in context - follow them: ';
// THE EDIT-TIME REMINDER: the key lines of the path rules that match a file about to change, sent once per session, actor and file.
export const EDIT_HEAD = (relative: string): string => `Rules for ${relative} (key lines - the full text is in context):`;
export const EDIT_TOOLS = Object.freeze(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
export const AWARENESS_RULE = 'alfred-awareness.md';
export const EDIT_PREFIX = 'rules-edit-';
export const TOUCH_PREFIX = 'rules-touched-';
export const SETTINGS_FILES = ['settings.local.json', 'settings.json'];
