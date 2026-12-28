// mode-words-constants.mts - the one home of auto-run's words: the four typed forms and what each does, the `[mode]` lines a
// switch says, and what a hook tells the model by who is there. The command file, the skill and the run contract are held to this table.
import type { Presence } from './hook-prelude-presence.mts';

// The four typed forms of auto-run and what each does.
export const AUTO_COLUMNS = Object.freeze({
    present: { typed: 'auto-run on present', questions: 'shown to you', acts: 'shown to you', parked: 'none' },
    away: { typed: 'auto-run on away', questions: 'the (Recommended) option is taken and logged', acts: 'judged by harm: done, done another way, or left', parked: 'only what is never done alone' },
    clock: { typed: 'auto-run on', questions: 'the (Recommended) option is taken and logged', acts: 'in the first 10 minutes after your last message, a routine guard act is parked and asked when you write again and a critical one is asked; after that as away', parked: 'as that column' },
    off: { typed: 'auto-run off', questions: 'shown to you', acts: 'shown to you', parked: 'none' },
});
export const AUTO_ON_PRESENT = '[mode] auto-run is ON with you present until /alfred-code:mode:auto-run off, new sessions included: each question about the project and each guard prompt comes to you, and nothing is parked. auto-compact is ON with it';
export const AUTO_ON_AWAY = '[mode] auto-run is ON while you are away until /alfred-code:mode:auto-run off, new sessions included: each question takes its (Recommended) option and is logged, a harmless act and a local commit are done and listed at the close, the rest waits for you: nothing leaves this machine. auto-compact is ON with it';
// The lines of the newest open plan that this session holds no approval of (away-acts-plan.mts closedLines).
export const closedText = (lines: ReadonlyArray<{ line: string }>): string =>
    `Show the user these rows as they stand:\nClosed in this session:\n${lines.map((one) => one.line).join('\n')}\nReply 'open these lines' to open them${lines.some((one) => one.line.startsWith('Outside: write ')) ? ' (a write line opens its folder, deletes inside it included)' : ''}`;
export const AUTO_ON_HINT = ' - type auto-run on present to be asked, or auto-run on away for a run that finishes without you';

// ---- what a hook says during a run, by who is there ------------------------------------------------------------------------
export const ASK_FIRST_LINE = 'The user asked to be asked before you choose: put the next choice to them through the question tool, a pick about how the run works included, and log no pick of your own until their next request.';
// A message that OPENS by saying the user turned auto-run on: words switch nothing, so the hook says it is off. The
// sentence ends there, so 'auto run in <project>' or 'yesterday' is talk about something else.
export const AUTO_SAID_RE = /^\s*I(?:['\u2019]ve| have)? (?:enabled|turned on|switched on) (?:the )?auto[- ]?run(?: (?:for you|for this session|now)\b)*(?=[ \t]*(?:$|[.,!\r\n])| so(?:,| (?:you|please|go|continue|keep)\b)| and I\b| - )/i;
export const AUTO_SAID_LINE = 'auto-run is OFF: a message turns nothing on - say in one line that /alfred-code:mode:auto-run on typed on its own line turns it on, or /mode-auto-run <request> for one request.';
export const PRESENT_ASKS = 'The user is present and wants to be asked. Ask through the question tool, with one option marked (Recommended): what the product does or shows, a design choice with more than one honest answer, a plan approval, a commit, a push, access only they have. Put all open product choices in ONE ask before the first task. A pick about how the run works - order, seats, where to build - takes its (Recommended) option with no ask and is logged as auto:. A guard asks them with a prompt, and nothing is parked. If a question closes by its idle timeout, it is not answered: do the work that does not need it and ask again after their next message.';
export const PRESENT_RUN_ON = "The user is present. Put a question about the project to them now through the question tool, with one option marked (Recommended). A pick about how the run works takes its (Recommended) option and is logged as auto:. An act that needs their OK is asked, not listed: run it where a guard asks with a prompt, else put it through the question tool. If a question closed by its idle timeout, do the work that does not need it; where none is left, end the turn on one line that says which answer the run waits for. Under 'Left for you' goes only what they declined or left unanswered.";
export const PRESENT_OUTWARD = '(3) Commit through the usual gates. A commit, a push, a merge, a deploy or anything sent out goes to the user first through the question tool; their pick is the go for exactly that act, or for each act of a listed series. Under Left for you goes only what they declined or left unanswered. ';

// The run contract's last item, for every form, and what `away` adds to it.
const OTHER_WAY = '(9) When an act does not run, look for another honest way to finish the task before the step is left - a new folder name instead of a delete, the docs page instead of the code query, a local copy instead of the outside file. A way never reaches the blocked effect by another route. ';
export const OTHER_WAY_ITEM = `${OTHER_WAY}Only then list the act under Left for you.`;
export const OTHER_WAY_ASK = `${OTHER_WAY}Only then ask the user.`;
export const OWN_LIMIT_LINE = 'A limit you wrote yourself is no rule of the user\'s: call something their rule only where they typed or saved it. An item goes under Left for you only where it needs their money, account, device, a person or a decision.';

// The line each prompt carries while auto-run is on. The clock's two forms are what every install without a saved word reads.
export const AUTO_LINE = 'auto-run: on - each ask takes its (Recommended) option or is parked; only /alfred-code:mode:auto-run off ends it';
export const inheritedAutoLine = (from: string | undefined): string => `auto-run: on, inherited from ${from} - each ask takes its (Recommended) option or is parked; /alfred-code:mode:auto-run off here stops it for this folder`;
const WHO_LINE = Object.freeze({
    present: 'the user is present - each project question and each guard prompt goes to them',
    away: 'the user is away - each ask takes its (Recommended) option, a harmless act and a local commit are done, the rest is parked',
});
export function autoLineFor(who: Presence, from?: string): string
{
    if (who === 'clock') return from ? inheritedAutoLine(from) : AUTO_LINE;
    return from
        ? `auto-run: on, inherited from ${from}, ${WHO_LINE[who]}; /alfred-code:mode:auto-run off here stops it for this folder`
        : `auto-run: on, ${WHO_LINE[who]}; only /alfred-code:mode:auto-run off ends it`;
}

// The line after a switch's `[mode]` line where something waits (mode-go-on.mts).
export const GO_PLAN = (what: string): string => `Go on: ${what} - approve it as auto-run does, and start its build`;
export const GO_PLAN_ASK = (what: string): string => `Go on: ${what} - ask the user to approve it through the question tool`;
export const GO_QUESTION = 'Go on: the open question - take its (Recommended) option, log it as auto:, and work on';
export const GO_QUESTION_ASK = 'Go on: the open question - ask it again through the question tool';
export const GO_FLOW = (command: string): string => `Go on: ${command} - carry the run on from its next step`;
export const GO_WORK = (request: string): string => `Go on: ${request}`;
export const GO_OFF = 'Finish the current step, then leave the next choice to the user.';

// Said for `auto-run` with a word it does not take; the other modes keep their own line.
export const AUTO_EXTRA = '[mode] type the command alone on its line, then on, on present, on away or off';
