// What a parent's plan holds and what a child makes of it, as `<category> <name>` lines. Pure.
import { PLAN_KEYS } from './workspace-constants.mts';
import type { Ignore, PlanOut } from './workspace-types.mts';

export const uniqSorted = (xs: string[]): string[] => [...new Set(xs)].sort();

export function planLines(plan: PlanOut | null | undefined): string[]
{
    const lines = [];
    for (const [key, line] of Object.entries(PLAN_KEYS))
        for (const name of (plan && Array.isArray(plan[key]) ? plan[key] : [])) lines.push(`${line} ${name}`);
    for (const p of (plan && Array.isArray(plan.plugins) ? plan.plugins : [])) if (p && p.name) lines.push(`plugin ${p.name}`);
    return uniqSorted(lines);
}

// A child's set is its parent's minus what it ignores plus its own picks, as `<category> <name>` lines - the
// spelling `--add` / `--drop` take, so a delta feeds the installer's own add and drop flow unchanged.
export function effectiveLists({ parentLines, ignores = [], own = [] }: { parentLines: string[], ignores?: Ignore[], own?: string[] }): string[]
{
    const ignored = new Set(ignores.map((i) => `${i.category} ${i.name}`));
    return uniqSorted([...parentLines.filter((l) => !ignored.has(l)), ...own]);
}

export function delta({ effective, installed }: { effective: string[], installed: string[] }): { add: string[], drop: string[] }
{
    const want = new Set(effective);
    const have = new Set(installed);
    return { add: uniqSorted(effective.filter((l) => !have.has(l))), drop: uniqSorted(installed.filter((l) => !want.has(l))) };
}

// The picks that are this child's own after a run - the stamp's `own-picks:` line, which tells an inherited item from
// one the child chose. `null` means no line. A blind read-back (the plugin listing could not be read) sees only part
// of the set, so the prior line is carried as it was.
export function ownPicksAfter({ prior, final, parentLines, added = [], blind = false }: { prior: string[] | null | undefined, final: string[], parentLines?: string[] | null | undefined, added?: string[], blind?: boolean }): string[] | null | undefined
{
    if (blind) return prior;
    const kept = new Set(final);
    const parent = new Set(parentLines || []);
    if (prior === null || prior === undefined) return uniqSorted(parentLines ? final.filter((l) => !parent.has(l)) : final);
    const grown = parentLines ? final.filter((l) => !parent.has(l)) : added;
    return uniqSorted([...prior, ...grown].filter((l) => kept.has(l)));
}

// Why a parent's plan cannot be inherited from - its run reported failures, could not read a file, or could not read its
// plugin listing - or null when it can. stack-select's --inherited reads the same three (R066).
export function planDoubt(plan: PlanOut): string | null
{
    if (Number(plan.failures) > 0) return `the plan's run reported ${plan.failures} failure(s)`;
    if (Array.isArray(plan.unreadable) && plan.unreadable.length) return `the plan's run could not read ${plan.unreadable.join(' and ')}`;
    if (plan.blind) return 'the plan is blind - its plugin listing could not be read';
    return null;
}
