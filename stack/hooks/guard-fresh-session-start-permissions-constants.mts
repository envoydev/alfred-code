// The texts of the auto-run start contract's permissions line (guard-fresh-session-start-permissions.mts).
const AWAY_ANSWERS = "While you are away, the stack answers build calls and parks the rest; Shift+Tab to auto before you leave lets Claude Code's classifier answer instead.";
export const AWAY_NOTE = `${AWAY_ANSWERS} A prompt in the first 10 minutes after your last message or answer still waits: answer it before you leave.`;
export const AUTO_NOTE = "Claude Code's classifier answers; list each call it blocks under Left for you. After repeated blocks the stack answers build calls and parks the rest.";
export const PLAN_NOTE = 'leave plan mode (Shift+Tab) before you leave: a build cannot run in it.';
// The line by a typed word: under `away` no prompt waits for anyone, under `present` each one waits for the user. A mode with no
// entry keeps the clock's text above.
export const NOTES_BY_WHO = Object.freeze({
    present: {
        prompts: 'You are present, so each prompt waits for you and nothing is parked.',
        auto: "Claude Code's classifier answers. A call it blocks that the run still needs is put to you through the question tool.",
        plan: 'leave plan mode (Shift+Tab): a build cannot run in it.',
    },
    away: { prompts: AWAY_ANSWERS, auto: AUTO_NOTE, plan: PLAN_NOTE },
    clock: { prompts: AWAY_NOTE, auto: AUTO_NOTE, plan: PLAN_NOTE },
});
// A permission mode is a short word of letters; anything else (a newline, a long text) is not one and reads as absent.
export const MODE_WORD = /^[A-Za-z]{1,32}$/;
