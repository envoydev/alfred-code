// typed-request-constants.mts - the values typed-request.mts reads a transcript entry by. Part of the history engine
// (HOOK_ENGINES), shared with the last-reply check (reply-budget.mts).

// A turn nobody typed opens with one of these where its transcript entry records no origin.
export const NOT_TYPED_OPENINGS = Object.freeze(['<task-notification', '<cross-session-message', 'Another Claude session sent', '[SYSTEM NOTIFICATION', 'This session is being continued']);
export const TYPED_ORIGIN = 'human';
export const ENTRY_TYPE = Object.freeze({ user: 'user', assistant: 'assistant', attachment: 'attachment' });
export const QUEUED_COMMAND = 'queued_command';
export const TEXT_PART = 'text';
export const NEWLINE = '\n';
