// scorecard-rounds.mts - the rounds of an attempt read from their score files, the best of them, and how long a loop has made no progress.
import path from 'node:path';
import type { GradedRound, GradeLine, Grading, OkGrade, Round, RoundsLog } from './scorecard-types.mts';
import { MIN_BEST } from './scorecard-constants.mts';
import { present, unique } from './scorecard-values.mts';
import { failed, grade } from './scorecard-grade.mts';
import { draftOf, gradesOf } from './scorecard-log.mts';

const mean = (values: number[]): number => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

// The valid grades of a round, each with its id and whether it is a SELF one; one with no score file, or one `grade`
// refuses with exit 2 or 3, is skipped (R9).
function validGrades(grades: GradeLine[], { rubric, level, scoreText }: Grading): { id: string; self: boolean; result: OkGrade }[]
{
    return grades.flatMap(({ id }) =>
    {
        const text = scoreText(id);
        if (text === null) return [];
        const self = /^self:/.test(text);
        const result = grade({ scoreText: text, rubric, level, self });
        return failed(result) ? [] : [{ id, self, result }];
    });
}

function roundOf(log: RoundsLog, attempt: number, round: number, grades: GradeLine[], grading: Grading): Round
{
    const valid = validGrades(grades, grading);
    const independent = valid.filter((g) => !g.self);
    // the grades that decide the round: the independent ones when there are any, else the SELF grades alone
    const deciding = independent.length ? independent : valid;
    const counted = deciding.map((g) => g.result);
    const { id } = present(grades[0]);
    // the round's findings, unique by title: the first valid grade's copy, then later grades' new titles (PF1 D2)
    const titles = new Set<string>();
    const findings = counted.flatMap((r) => r.findings).filter((f) => !titles.has(f.title) && titles.add(f.title));
    return {
        // firstCounted: the grade file the round's value comes from, which sets the history time
        round, id, attempt, firstCounted: deciding[0]?.id ?? null, findings, grades, valid: valid.map((g) => g.result), self: valid.length > 0 && !independent.length,
        draft: path.join(grading.folder, `${draftOf(log, id)}.draft.md`),
        value: counted.length ? mean(counted.map((r) => r.total)) : null,
        ceiling: counted.length ? mean(counted.map((r) => r.ceiling)) : null,
        needs: unique(counted.flatMap((r) => r.needs)),
        blocker: counted.some((r) => r.blockers > 0),
        blocked: unique(counted.flatMap((r) => r.blocked)),
        open: unique(counted.flatMap((r) => r.open)),
        fixable: unique(counted.flatMap((r) => r.fixable)),
        discarded: unique(counted.flatMap((r) => r.discarded.map((d) => `${d.id} ${d.severity} (no ${d.missing.join(', ')})`))),
        selfHeld: counted.some((r) => r.selfHeld),
    };
}

// The rounds of one attempt, in round order. A round is named by its first grade's id; its value is the rounded mean of
// its valid grades. A round that holds an independent grade is judged by the independent grades alone: a SELF grade never
// passes (the user, 2026-12-09), so beside one it adds nothing to the value, the ceiling or the findings.
export function roundsIn(log: RoundsLog, attempt: number, grading: Grading): Round[]
{
    const lines = gradesOf(log, attempt);
    return unique(lines.map((g) => g.round)).sort((a, b) => a - b).map((round) => roundOf(log, attempt, round, lines.filter((g) => g.round === round), grading));
}

// The best of the rounds by value, a tie taking the later round.
export const bestOf = (rounds: GradedRound[]): GradedRound | null => rounds.reduce<GradedRound | null>((best, r) => (best === null || r.value >= best.value ? r : best), null);
// A round with at least one valid grade, so its value and ceiling are numbers.
export const hasGrade = (r: Round | null): r is GradedRound => r !== null && r.valid.length > 0;

// The `Fix before release:` line (R1, R4): the findings of a round with the given severities, as '<severity> <title>', joined
// by '; ' (BLOCKERs first, then MATERIALs, then MINORs, each in file order) - none when the round has none, so no line is printed.
export function fixBeforeRelease(r: Round, severities: string[]): string[] {
  const items = severities.flatMap((severity) => r.findings.filter((f) => f.disposition !== 'discarded' && f.severity === severity).map((f) => `${f.severity} ${f.title}`));
  return items.length ? [`Fix before release: ${items.join('; ')}`] : [];
}
// `level` mode's stall (R3, W5.1): the length of the trailing run of graded rounds that made no progress. The first graded
// round is progress. A later one is progress when it holds fewer open MATERIALs or fewer BLOCKERs than the fewest any earlier
// round held, or - only while the best value before it is under the level - beats that best by MIN_BEST or more. Once the best
// value reaches the level, a higher score alone is no progress (the user, 2026-12-17). A round with no BLOCKER and no MATERIAL
// open, under the level, whose ceiling is under the level too cannot get better, so it never counts as progress.
export function flatRun(graded: GradedRound[], level: number): number {
  let run = 0;
  graded.forEach((r, i) => {
    const before = graded.slice(0, i);
    const unreachable = !r.blocker && r.open.length === 0 && r.value < level && r.ceiling < level;
    const best = Math.max(...before.map((e) => e.value));
    const progress = !unreachable && (i === 0
      || (best < level && r.value - best >= MIN_BEST)
      || r.open.length < Math.min(...before.map((e) => e.open.length))
      || r.blocked.length < Math.min(...before.map((e) => e.blocked.length)));
    run = progress ? 0 : run + 1;
  });
  return run;
}
