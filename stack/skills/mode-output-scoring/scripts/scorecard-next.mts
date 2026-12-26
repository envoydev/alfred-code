// scorecard-next.mts - the one move of `next`, worked out from rounds.log and the score files: the lines it prints and the mark it leaves in the log.
import path from 'node:path';
import type { FixOutcome, GradedRound, Move, NextCall, Round, StopAction } from './scorecard-types.mts';
import { LOG_LINE, MIN_RISE, SELF_HELD } from './scorecard-constants.mts';
import { present } from './scorecard-values.mts';
import { attemptOf, newestAttempt, runsOf } from './scorecard-log.mts';
import { bestOf, fixBeforeRelease, flatRun, hasGrade, roundsIn } from './scorecard-rounds.mts';

const roundNamed = ({ log, grading }: NextCall, id: string): Round | null => roundsIn(log, attemptOf(log, id), grading).find((r) => r.id === id) ?? null;
// the grader's spend (W3.7), shown on each Scored line when the call passes it as a whole number of tokens
const spentOf = ({ spend }: NextCall): string => (spend === null ? '' : ` - grader ${spend} tokens`);

function releasedLines(call: NextCall, r: Round): string[]
{
    const { log, grading: { level } } = call;
    const mark = log.accepted ? 'accepted below the level - ' : '';
    return [`Scored: ${r.value}/100 (level ${level}) - ${mark}${log.grades.length} run(s) - ${r.self ? 'SELF' : 'independent'} - ${log.output}${spentOf(call)}`, ...(r.open.length ? [`Open: ${r.open.join('; ')}`] : [])];
}

// A ceiling above the score with no decision capping it says why the loop stopped - the run cap (sc-7), a stall, a ceiling
// under the level or too few points closable - never 'nothing closable left' (E-batch minor: a stall said it). In `level`
// mode the stall is the only way the loop stops, so it is said whatever the ceiling.
function ceilingReason({ levelMode }: NextCall, r: GradedRound, stopped: string): string
{
    if (r.selfHeld) return [SELF_HELD, ...r.needs].join('; ');
    if (r.needs.length) return r.needs.join('; ');
    return stopped && (levelMode || r.ceiling > r.value) ? stopped : 'nothing closable left';
}

function withheldLines(call: NextCall, r: GradedRound, stopped = ''): string[]
{
    const { log, grading: { level } } = call;
    return [
        `Ceiling: ${r.ceiling}/100 (level ${level}) - ${ceilingReason(call, r, stopped)}`,
        `Findings: ${r.blocked.length} BLOCKER, ${r.open.length} MATERIAL`,
        `Scored: ${r.value}/100 (level ${level}) - NOT PASSED after ${log.grades.length} run(s) - withheld at ${r.draft}${spentOf(call)}`,
    ];
}

// After a `fixing` mark (the user's ruling, 2026-10-25): the revision goes out only when it passes with fewer MATERIAL
// findings than the draft it revised, else that draft does - so a fix never ships a worse output. Null until the
// revision has a grade line; `incomplete` while none of its grades is valid.
function fixOutcome(call: NextCall, fixing: { id: string; at: number }): FixOutcome | null
{
    const { log, grading } = call;
    const orig = roundNamed(call, fixing.id);
    const first = log.grades[fixing.at];
    if (!orig || !first) return null;
    const rev = present(roundsIn(log, first.attempt, grading).find((r) => r.grades.some((g) => g.id === first.id)));
    if (!hasGrade(rev)) return { incomplete: rev.id };
    const left = `${rev.open.length} of ${orig.open.length} MATERIAL`;
    let why: string | null = null;
    if (rev.blocker) why = 'the revision carries a BLOCKER';
    else if (rev.value < grading.level) why = `the revision scored ${rev.value}, under the level`;
    else if (rev.open.length >= orig.open.length) why = `the revision left ${left} open`;
    const round = why ? orig : rev;
    return { round, line: `Fix: ${why ? `not kept - ${why}` : `kept - ${left} left`} - release the draft at ${round.draft}` };
}

function finalMove(call: NextCall, id: string): Move
{
    const named = roundNamed(call, id);
    return { lines: [`final ${id}`, ...(hasGrade(named) ? withheldLines(call, named) : [])], named, mark: null };
}

function releasedMove(call: NextCall, id: string): Move
{
    const { log } = call;
    const named = roundNamed(call, id);
    // a pass names what the ungraded fix pass covers again on a repeat call, unless the user accepted below the level or answered an old offer
    const isPass = !log.accepted && !log.fixing && !log.offered.includes(id);
    const graded = hasGrade(named) ? [...releasedLines(call, named), ...(isPass ? fixBeforeRelease(named, ['MATERIAL', 'MINOR']) : [])] : [];
    const fix = log.fixing && fixOutcome(call, log.fixing);
    return { lines: [`release ${id}`, ...graded, ...(fix?.line === undefined ? [] : [fix.line])], named, mark: null };
}

function fixingMove(call: NextCall, fixing: { id: string; at: number }): Move
{
    const fix = fixOutcome(call, fixing);
    if (!fix)
    {
        const named = roundNamed(call, fixing.id);
        return { lines: [`fix ${fixing.id}`, `Fixable: ${named ? named.fixable.join('; ') : 'none'}`], named, mark: null };
    }
    if (fix.incomplete !== undefined) return { lines: [`incomplete ${fix.incomplete}`], named: null, mark: null };
    return { lines: [`release ${fix.round.id}`, ...releasedLines(call, fix.round), fix.line], named: fix.round, mark: `released ${fix.round.id}` };
}

// The floor (W3.2) never recommends accept below the level: revise while the ceiling reaches it and the scores still move, then keep.
const isFloorKept = ({ floor, stallAt, grading: { level } }: NextCall, action: StopAction, best: GradedRound, graded: GradedRound[]): boolean =>
    floor && !(action === 'ask-continue' && best.ceiling >= level && flatRun(graded, level) < stallAt);

// The recommendation is the script's, never the model's (R19); under --auto the user is away, so it is always accept (R4):
// the skill applies one ungraded fix pass over every finding, then releases marked.
function recommended({ floor, auto }: NextCall, action: StopAction, best: GradedRound, { keep, bought }: { keep: boolean; bought: number }): string
{
    if (floor) return keep ? 'keep' : 'revise';
    if (auto) return 'accept';
    if (action === 'withhold-final') return best.blocker ? 'keep' : 'accept';
    if (best.needs.length && !best.selfHeld) return 'answer';
    if (!best.blocker) return 'accept';
    return bought ? 'keep' : 'revise';
}

function askMove(call: NextCall, attempt: number, graded: GradedRound[], stopped: string): Move
{
    const { log, floor, auto, grading: { level } } = call;
    const best = present(bestOf(graded));
    const action = attempt === 1 ? 'ask-continue' : 'withhold-final';
    const keep = isFloorKept(call, action, best, graded);
    const mark = `asked ${best.id} ${action}`;
    const lines = [
        `${action} ${best.id} recommend ${recommended(call, action, best, { keep, bought: runsOf(log, attempt).bought })}`,
        ...withheldLines(call, best, stopped),
        ...(keep ? [`Floor: ${best.value}/100 is under the floor of ${level} - keep: the output is withheld, failed work`] : []),
        ...(auto && !floor ? fixBeforeRelease(best, ['BLOCKER', 'MATERIAL', 'MINOR']) : []),
    ];
    return { lines, named: best, mark: log.newest === mark ? null : mark };
}

// Why no further revision is made, or null while the loop goes on.
function stopReason(call: NextCall, attempt: number, graded: GradedRound[], last: GradedRound): string | null
{
    const { log, levelMode, stallAt, runCap, grading: { level } } = call;
    if (levelMode) return flatRun(graded, level) >= stallAt ? `made no progress for ${stallAt} rounds` : null;
    const { used, bought } = runsOf(log, attempt);
    if (used >= runCap + bought) return 'the run cap is reached';
    const before = graded.filter((r) => r.round < last.round).pop();
    if (before && last.value - before.value < MIN_RISE) return `the last revision rose by under ${MIN_RISE}`;
    if (last.ceiling < level) return 'the ceiling is under the level';
    return last.ceiling < last.value + MIN_RISE ? `under ${MIN_RISE} points closable` : null;
}

function openMove(call: NextCall): Move
{
    const { log, levelMode, grading } = call;
    const attempt = newestAttempt(log);
    const rounds = roundsIn(log, attempt, grading);
    const graded = rounds.filter(hasGrade);
    // `level` mode releases only a full pass: the level or more with no BLOCKER and no MATERIAL open (R3)
    const passing = bestOf(graded.filter((r) => r.value >= grading.level && !r.blocker && (!levelMode || r.open.length === 0)));
    // A pass goes out after one ungraded fix pass over what is still open - MATERIAL and MINOR, whatever the score (R1).
    if (passing) return { lines: [`release ${passing.id}`, ...releasedLines(call, passing), ...fixBeforeRelease(passing, ['MATERIAL', 'MINOR'])], named: passing, mark: `released ${passing.id}` };
    const last = present(rounds.at(-1));
    if (!hasGrade(last)) return { lines: [`incomplete ${last.id}`], named: null, mark: null };
    const stopped = LOG_LINE.bought.test(log.newest) ? null : stopReason(call, attempt, graded, last);
    if (stopped !== null) return askMove(call, attempt, graded, stopped);
    // A revision starts from the best graded draft, not a lower last one (the user, 2026-10-27: a revision can score lower).
    const top = present(bestOf(graded));
    const from = top.id === last.id ? [] : [`From: ${top.draft} - round ${top.round}, the best so far; its findings: ${path.join(grading.folder, `${top.id}.score.md`)}`];
    return { lines: ['revise', ...from], named: last, mark: null };
}

export function nextMove(call: NextCall): Move
{
    const { final, released, fixing } = call.log;
    if (final) return finalMove(call, final);
    if (released) return releasedMove(call, released);
    return fixing ? fixingMove(call, fixing) : openMove(call);
}
