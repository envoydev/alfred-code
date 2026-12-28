// communication-reminder-constants.mts - the texts communication-reminder-command.mts adds to a turn: the note on a timed-out ask, the re-ask and the format ask.
// Values only: it imports nothing.
// An ask the idle timeout closed is no answer: the run may go on on its own judgment but holds no approval.
export const ASK_TIMEOUT_NOTE = 'The question above timed out - nobody answered it (Claude Code closed the idle dialog). '
  + 'It is no answer: no approval, no consent, no pick. Go on only with steps that need no decision; never write an '
  + 'APPROVAL or AUTO stamp, commit or dispatch on it - re-ask when the user is back.';
export const REASK_NOTE = ' VERBATIM RE-ASK: this prompt is identical to ' +
  'the previous one. The last answer missed - do not re-answer it longer or from a different angle. ' +
  'Ask ONE AskUserQuestion about the goal, with the readings you are choosing between as options ' +
  '(measured: three identical turns, /model and /effort escalated between them, before the run asked).';
// The words before and after the count of short turns.
export const FORMAT_ASK_LEAD = ' FORMAT ASK: ';
export const FORMAT_ASK_REST = ' consecutive short turns, each after a long answer. If these are ' +
  'corrections of the SAME deliverable, the house rule (alfred-interaction) says the next act is ONE ' +
  'AskUserQuestion on the format - shape, length, language, what to keep - not another redraft ' +
  '(measured: nine corrections and nine redrafts of one report with no ask, 1.64M cache-read).';
