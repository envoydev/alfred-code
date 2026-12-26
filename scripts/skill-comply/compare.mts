// The A/B ship rule over the grades of two arms. Pure.
import type { ArmGrades, CompareRow, Comparison, RepGrade, RepRow } from './types.mts';

// The A/B ship rule over two arms' grades, keyed '<skill>/<level>' (null = no usable transcript).
// `stepIds` names each skill's steps, so a level NEITHER arm ran still reports every step NOT RUN.
export function compareArms(before: ArmGrades, after: ArmGrades, stepIds: Record<string, string[]> = {}): Comparison
{
    const rows: CompareRow[] = [];
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])])
    {
        const [skill = '', level = ''] = key.split('/');
        const b = before[key] || null;
        const a = after[key] || null;
        const arm = a || b;
        const ids = arm ? arm.steps.map((s) => s.id) : (stepIds[skill] || []);
        for (const step of ids)
        {
            const vb = b ? b.steps.find((s) => s.id === step)?.verdict ?? '-' : '-';
            const va = a ? a.steps.find((s) => s.id === step)?.verdict ?? '-' : '-';
            let outcome: string;
            if (!b || !a || vb === '-' || va === '-') outcome = 'NOT RUN';
            else if (vb === 'SKIP' || va === 'SKIP') outcome = 'NOT GRADED';
            else if (vb === 'PASS' && va === 'FAIL') outcome = 'WORSE';
            else if (vb === 'FAIL' && va === 'PASS') outcome = 'better';
            else if (vb === 'FAIL') outcome = 'INCONCLUSIVE';
            else outcome = 'same';
            rows.push({ skill, level, step, before: vb, after: va, outcome });
        }
    }
    const count = (o: string): number => rows.filter((r) => r.outcome === o).length;
    const worse = count('WORSE');
    const inconclusive = count('INCONCLUSIVE');
    const notRun = count('NOT RUN');
    const notGraded = count('NOT GRADED');
    const verdict = worse ? 'NOT MET' : inconclusive || notRun || notGraded || !rows.length ? 'NOT PROVEN' : 'HOLDS';
    return { rows, worse, inconclusive, notRun, notGraded, verdict };
}

// The ship rule over REPS: each arm a list of grades (one per run, null for a run with no transcript), pooled
// per step id as '<passes>/<graded>' (SKIP left out of graded). FAILURES decide, never passes, so an arm short
// of a run (an infra NOT RUN, a cut, a stop) cannot make a gap by itself. WORSE when the after arm fails `gap`
// or more runs than the before arm; a gap of 1 is noise. `planned` (the runs each arm should have) marks a
// step SHORT - NOT PROVEN - when an arm graded fewer than `planned - 1`.
export function compareReps(before: readonly (RepGrade | null)[] | undefined, after: readonly (RepGrade | null)[] | undefined, { gap = 2, planned }: { gap?: number; planned?: number } = {}): { rows: RepRow[]; verdict: string }
{
    const sides = [before, after].map((grades) => (Array.isArray(grades) ? grades : []).filter((g): g is RepGrade => Boolean(g)));
    const ids = [...new Set(sides.flatMap((grades) => grades.flatMap((g) => (g.steps || []).map((s) => s.id))))];
    const pool = (grades: RepGrade[], id: string): { runs: number; n: number; passes: number; failures: number } =>
    {
        const verdicts = grades.map((g) => (g.steps || []).find((s) => s.id === id)).filter((s): s is { id: string; verdict: string } => Boolean(s)).map((s) => s.verdict);
        const graded = verdicts.filter((v) => v === 'PASS' || v === 'FAIL');
        const passes = graded.filter((v) => v === 'PASS').length;
        return { runs: verdicts.length, n: graded.length, passes, failures: graded.length - passes };
    };
    const shown = (p: { runs: number; passes: number; n: number }): string => (p.runs ? `${p.passes}/${p.n}` : '-');
    const rows = ids.map((step): RepRow =>
    {
        const b = pool(sides[0] ?? [], step);
        const a = pool(sides[1] ?? [], step);
        let outcome: string;
        if (!b.runs || !a.runs) outcome = 'NOT RUN';
        else if (!b.n || !a.n) outcome = 'NOT GRADED';
        else if (!b.passes && !a.passes) outcome = 'INCONCLUSIVE';
        else if (a.failures - b.failures >= gap) outcome = 'WORSE';
        else if (planned !== undefined && (b.n < planned - 1 || a.n < planned - 1)) outcome = 'SHORT';
        else if (b.failures - a.failures >= gap) outcome = 'better';
        else outcome = 'same';
        return { step, before: shown(b), after: shown(a), outcome };
    });
    const has = (o: string): boolean => rows.some((r) => r.outcome === o);
    const verdict = has('WORSE') ? 'NOT MET'
        : !rows.length || ['INCONCLUSIVE', 'NOT RUN', 'NOT GRADED', 'SHORT'].some(has) ? 'NOT PROVEN' : 'HOLDS';
    return { rows, verdict };
}
