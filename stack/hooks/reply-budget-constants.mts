// The fixed values of reply-budget.mts: the budget, the shapes of a reply's lines and the words of a transcript's entry.
export const REPLY_MAX_PROSE_CHARS = 900;
export const REPLY_MAX_LEAD_SENTENCES = 3;
export const MIN_SENTENCE_WORDS = 3;
// The lift words of the budget line itself (BUDGET_TEXT in communication-reminder-command.mts), so the note never contradicts it.
export const LIFT_PATTERN = /\b(?:in detail|step by step|teach me|walk me through|eli5|write a plan)\b/i;
// The field lines the communication rule and the skills require in a close. One closed set: a line that starts with one
// of these labels is outside the budget, with its wrapped lines. The label shape is a copy of guard-stop-contract-command.mts's
// LABEL_HEAD and LABEL_TAIL (list marker, bold or underscore marks, any case); hooks are separate files, so it is copied.
const FIELD_LABELS = Object.freeze(['Result', 'Progress', 'Leftovers', 'Deferred by you', 'Checks', 'Cleanup']);
const CLOSE_LABEL = 'Checks';
const LABEL_HEAD = String.raw`^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+|\|[ \t]*)?(?:\*\*|__)?`;
const LABEL_TAIL = String.raw`(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*`;
const labelPattern = (labels: readonly string[], flags: string, end = ''): RegExp => new RegExp(`${LABEL_HEAD}(?:${labels.join('|')})${LABEL_TAIL}${end}`, flags);
export const FIELD_LINE_PATTERN = labelPattern(FIELD_LABELS, 'i');
export const BARE_FIELD_LINE_PATTERN = labelPattern(FIELD_LABELS, 'i', '$');
export const CLOSE_LINE_PATTERN = labelPattern([CLOSE_LABEL], 'im');
// A fenced block: three or more marks at the line's start, closed by a line of as many of the same mark, else open to the end. A pair on one line is code too.
export const CODE_BLOCK_PATTERN = /^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?(`{3,}(?=[^`\n]*$)|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))|(?![\s\S]))|```[^\n]*?```/gm;
export const INLINE_CODE_PATTERN = /`[^`]*`/g;
export const INLINE_CODE_STAND_IN = 'X';
export const TABLE_ROW_START = '|';
export const HEADING_START = '#';
export const BULLET_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+/;
export const CONTINUATION_PATTERN = /^[ \t]+\S/;
// A small letter behind the mark goes on with the sentence ('e.g. the first').
export const SENTENCE_BREAK = /(?<=[.!?])\s+(?!\p{Ll})/u;
export const WORD_GAP = /\s+/;
export const NEWLINE = '\n';
// A turn nobody typed opens with one of these where its transcript entry records no origin.
export const NOT_TYPED_OPENINGS = Object.freeze(['<task-notification', '<cross-session-message', 'Another Claude session sent', '[SYSTEM NOTIFICATION', 'This session is being continued']);
export const TYPED_ORIGIN = 'human';
export const ENTRY_TYPE = Object.freeze({ user: 'user', assistant: 'assistant', attachment: 'attachment' });
export const QUEUED_COMMAND = 'queued_command';
export const TEXT_PART = 'text';
export const TURN_RUNNING_PARTS = Object.freeze(['tool_use', 'tool_result']);
export const TRANSCRIPT_TAIL_STEPS = Object.freeze([512 * 1024, 2 * 1024 * 1024, 8 * 1024 * 1024, 32 * 1024 * 1024]);
