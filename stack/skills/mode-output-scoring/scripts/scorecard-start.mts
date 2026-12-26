// scorecard-start.mts - where a new grade of a slug goes: its attempt, its round and its draft, or the refusal of a run the loop does not owe.
import type { RoundsLog, StartCall, StartedGrade } from './scorecard-types.mts';
import { LOG_LINE } from './scorecard-constants.mts';
import { fail } from './scorecard-values.mts';
import { draftOf, gradesOf, newestAttempt, runsOf } from './scorecard-log.mts';

// A slug grades one output, and none once it is released or final.
export function refuseTakenSlug(slug: string, output: string, log: RoundsLog): void
{
    if (log.output && log.output !== output) fail(2, `slug ${slug} grades ${log.output} - take a new slug for ${output}`);
    if (log.released || log.final) fail(2, `slug ${slug} is closed (${log.released ? `released ${log.released}` : `final ${log.final}`}) - take a new slug`);
}

function placeOf({ log, of, hasAnswers }: StartCall): StartedGrade
{
    const newest = log ? newestAttempt(log) : 1;
    if (of !== null)
    {
        const line = log ? gradesOf(log, newest).find((g) => g.id === of) : undefined;
        if (!log || !line) return fail(2, `${of} is no grade of the newest attempt`);
        return { attempt: newest, round: line.round, draftId: draftOf(log, of) };
    }
    const attempt = newest === 1 && log?.grades.length && hasAnswers ? 2 : newest;
    const rounds = log ? gradesOf(log, attempt).map((g) => g.round) : [];
    return { attempt, round: rounds.length ? Math.max(...rounds) + 1 : 0, draftId: null };
}

// In `level` mode the cap refusal is off, so a stop the user has not answered holds the next run instead: the newest line is
// the `asked` mark of an ask-continue or a withhold-final, and only `decide` (which writes another line) or an answers.md
// that opens attempt 2 lets `start` go on.
function refuseUnanswered({ slug, log, of, hasAnswers, runCap }: StartCall, attempt: number): void
{
    if (!log || of !== null || runCap !== null || (newestAttempt(log) === 1 && hasAnswers)) return;
    const stop = LOG_LINE.stopAsked.exec(log.newest);
    if (stop) fail(2, `slug ${slug} has an unanswered ${stop[2]} in attempt ${attempt} - run next and put its ask; a new run starts only after decide, or answers.md opens attempt 2`);
}

// The run cap next holds (sc-6; spec 5.5: every grade line is one run, a regrade included), plus the attempt's bought runs.
// A retry of an incomplete grade is next's own order, and so is a revision next owes - the newest line a `bought`, or the
// fix-on-pass revision not yet graded - so those start past it.
function refusePastCap({ slug, log, retry, runCap }: StartCall, attempt: number): void
{
    if (!log || retry || runCap === null) return;
    const isOwed = LOG_LINE.bought.test(log.newest) || log.fixing?.at === log.grades.length;
    const { used, bought } = runsOf(log, attempt);
    const cap = runCap + bought;
    if (!isOwed && used >= cap) fail(2, `slug ${slug} has used its run cap of ${cap} in attempt ${attempt} - run next and put its ask; a run past the cap starts only after decide --choice revise`);
}

export function startedGrade(call: StartCall): StartedGrade
{
    const place = placeOf(call);
    refuseUnanswered(call, place.attempt);
    refusePastCap(call, place.attempt);
    return place;
}
