// The pure part of `apply-plan.js check --grouped`: the closed selection, one line per category, each closure add marked with its reason.
import type { Closure } from '../stack-select-command.mts';
import { GROUPED_CATEGORIES, GROUPED_LINE_PREFIX, GROUPED_NAME_SEPARATOR } from './grouped-constants.mts';

/** `selection <category> (<n>): <name>, <name> (added: <reason>)` for each category that holds an item. A name the closure reasons name was added by it; a pick or an always-on item is bare. */
export function groupedLines(closure: Closure): string[]
{
    return GROUPED_CATEGORIES.flatMap((category) =>
    {
        const names = closure[category];
        if (names.length === 0) return [];
        const marked = names.map((name) => (closure.reasons[name] === undefined ? name : `${name} (added: ${closure.reasons[name]})`));
        return [`${GROUPED_LINE_PREFIX} ${category} (${names.length}): ${marked.join(GROUPED_NAME_SEPARATOR)}`];
    });
}
