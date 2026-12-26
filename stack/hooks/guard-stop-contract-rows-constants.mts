// guard-stop-contract-rows-constants.mts - the patterns and sizes the transcript readers of the stop contract share.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// Did the user JUST answer an AskUserQuestion, or decline one with 'clarify'? Three separate
// measured defects share this one blind spot, and all three are this hook demanding a tool-shaped
// ask for a decision the tool had already settled:
//   1. the acknowledgement of an answer given 3.9 SECONDS earlier was blocked; the user went
//      silent for 1h32m and quit with the work still refused;
//   2. a close restating a choice the user made 21 seconds earlier was blocked, and the forced
//      re-ask REVERSED that choice;
//   3. after an ask is declined with 'clarify' the harness itself instructs prose - and this hook
//      blocked it, deadlocking the turn (0 steps executed, 532.0k wasted, a manual redo 2h26m later).
// Deliberately fail-OPEN: for a gate with a measured false-positive problem, missing one real block is far cheaper
// than manufacturing another. 'Just' is counted in CALLS, never bytes (audit 2026-10-10, session 5e550059: one Bash
// call between the answer and the close pushed the answer ~10.6KB back, past the 8KB tail this read, and a close
// restating a decision answered 4.4s earlier was blocked): rows are walked back from the newest, an answer with at
// most JUST_ANSWERED_CALLS tool calls after it counts, and the turn's typed prompt ends the walk. Both answer
// wordings count - a picked option ('Your questions have been answered:') and a free-text one ('The user answered:',
// 7 of 12 answers in session 5e550041, whose acknowledgement was blocked 4s after it).
export const JUST_ANSWERED_CALLS = 3;
export const ANSWER_RESULT_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
// A MESSAGE the user typed (typedMessage) - a turn boundary is not always one: a harness row (a task
// notice, a command's output, a seat's hand-back - hook-prelude.mts harnessPrompt), an interrupt marker, and a built-in
// local command (/exit, /model, /reload-plugins), whose row the command's own output row follows, reach the model as no
// request (hooks review 2026-10-16: 42 'more than one message' notes in two weeks, none over two typed messages; 25
// still fired after the live-branch fix).
export const INTERRUPT_ROW_RE = /^\s*\[Request interrupted by user/;
// the tool result a stopped task leaves in place of a call it never ran
export const SKIPPED_CALL_RE = /^\s*\[Tool call skipped: your task was stopped/;
// a `!` line's rows and a local command's output - the same test as hook-prelude-transcript-constants.mts LOCAL_ONLY_RE (this hook loads without the prelude)
export const LOCAL_ONLY_ROW_RE = /^\s*<(?:bash-input|bash-stdout|bash-stderr|local-command-stdout|local-command-stderr|local-command-caveat)>/;
export const LOCAL_OUTPUT_RE = /^\s*<local-command-(?:stdout|stderr)>/;
// AN ASK AFTER A CLASSIFIER DENIAL WAITS (B3, R4 session 5e550095 rows 211-222): Claude Code's auto-mode classifier refused a Bash call
// - a user row whose tool_result has is_error true and 'denied by the Claude Code auto mode classifier' in its text, the row carrying
// toolDenialKind 'automode-blocked' - and the next ask, 'Apply this plan?', was auto-answered 'Apply (Recommended)': the user's check
// was taken as the run's go-ahead. The text counts only when the result OPENS with the classifier's message: a failing test or grep that
// quotes the phrase mid-output is no denial. The scan runs back from the newest row and stops at the turn's typed prompt, or at the first ask sent
// since the denial, answered or not (the user saw it, so it settled the matter), so one early denial holds the next ask only.
// The call being judged may already be in the transcript: its own id is no earlier ask.
export const CLASSIFIER_DENIAL_RE = /^\s*(?:Error:\s*)?Permission for this action was denied by the Claude Code auto mode classifier/i;
export const CLASSIFIER_DENIAL_KIND = 'automode-blocked';
export const CLASSIFIER_TAIL_BYTES = 1024 * 1024;
export const REJECTED_SAID_RE = /\btool use was rejected\b[\s\S]*?the user said:[ \t]*\n([\s\S]*)$/i;
// the harness's own words in the said-slot carry no question of the user's: the 'clarify' button, a bare deny
export const HARNESS_SAID_RE = /^\s*(?:Denied by user\b|The user wants to clarify these questions\b)/i;
// the longest span workSinceTyped reads
export const WORK_SPAN_MAX = 64 * 1024 * 1024;
// a Stop hook's own feedback row is the harness speaking, not the user's next turn
export const STOP_FEEDBACK_RE = /^\s*Stop hook feedback:/;
// The same row for the pick readers alone (pickedThisTurn), with no blank before it: one that opens on a blank ends their search.
// No such row is known, so the two patterns stay apart: one for both would move a verdict that nothing asks to move.
export const PICK_FEEDBACK_RE = /^Stop hook feedback:/;
// a notice or a local command's output in a user row: no prompt of the turn
export const HARNESS_NOTE_RE = /^\s*<(?:task-notification|local-command-stdout|local-command-caveat)>/;
export const ASK_TOOL = 'AskUserQuestion';
// the user turned the ask down: the rejected call, or the harness's own words for it
export const ASK_DECLINED_RE = /\btool use was rejected\b|^\s*The user (?:declined|chose not) to answer/i;
// The tails a transcript is read in: walkBack's first and its widened one, the turn's prompt, and the background launches.
export const WALK_TAIL_BYTES = [256 * 1024, 8 * 1024 * 1024];
export const PROMPT_TAIL_BYTES = 1024 * 1024;
export const LAUNCH_TAIL_BYTES = 8 * 1024 * 1024;
