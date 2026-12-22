// The texts of the auto-run start contract's permissions line (guard-fresh-session-start-permissions.mts).
export const AWAY_NOTE = "While you are away, the stack answers build calls and parks the rest; Shift+Tab to auto before you leave lets Claude Code's classifier answer instead. A prompt in the first 10 minutes after your last message or answer still waits: answer it before you leave.";
export const AUTO_NOTE = "Claude Code's classifier answers; list each call it blocks under Left for you. After repeated blocks the stack answers build calls and parks the rest.";
export const PLAN_NOTE = 'leave plan mode (Shift+Tab) before you leave: a build cannot run in it.';
// A permission mode is a short word of letters; anything else (a newline, a long text) is not one and reads as absent.
export const MODE_WORD = /^[A-Za-z]{1,32}$/;
