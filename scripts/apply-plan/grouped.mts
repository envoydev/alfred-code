// The pure part of `apply-plan.js check --grouped`: the closed selection, one line per category, each closure add marked with its reason.
import type { Closure } from '../stack-select-command.mts';
import { GROUPED_CATEGORIES, GROUPED_LINE_PREFIX, GROUPED_NAME_SEPARATOR } from './grouped-constants.mts';

const picksOf = (picks: Readonly<Record<string, unknown>>, category: string): ReadonlySet<unknown> => new Set(Array.isArray(picks[category]) ? picks[category] : []);

/**
 * `selection <category> (<n>): <name>, <name> (added: <reason>)` for each category that holds an item. The closure keys its reasons by bare
 * name, so an item is an add only where its reason exists AND the category's own picks lack it: a rule and a skill of one name stay apart.
 */
export function groupedLines(closure: Closure, picks: Readonly<Record<string, unknown>>): string[]
{
    return GROUPED_CATEGORIES.flatMap((category) =>
    {
        const names = closure[category];
        if (names.length === 0) return [];
        const picked = picksOf(picks, category);
        const marked = names.map((name) => (closure.reasons[name] === undefined || picked.has(name) ? name : `${name} (added: ${closure.reasons[name]})`));
        return [`${GROUPED_LINE_PREFIX} ${category} (${names.length}): ${marked.join(GROUPED_NAME_SEPARATOR)}`];
    });
}
