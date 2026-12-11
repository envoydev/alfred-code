// The pure part of `stamp-compare.js --summary`: the changed paths the compare printed, counted by category.
import { CATEGORIES, NAME_SEPARATOR, OTHER, STACK_PREFIX } from './summary-constants.mts';

export interface Change { filename: string }

const isCategory = (word: string | undefined): word is (typeof CATEGORIES)[number] => (CATEGORIES as readonly string[]).includes(word ?? '');

/** The category of a path by its prefix and the item it names: the folder under the category, or the file's name without its last extension. `other` keeps the whole path. */
export function itemOf(filename: string): { category: string; name: string }
{
    const path = filename.startsWith(STACK_PREFIX) ? filename.slice(STACK_PREFIX.length) : filename;
    const [first, second, ...below] = path.split('/');
    if (!isCategory(first) || second === undefined) return { category: OTHER, name: path };
    return { category: first, name: below.length > 0 ? second : second.replace(/\.[^./]+$/, '') };
}

/** One `<category>: <n> - <names>` line per category that has an item, items counted once, names in the order the compare listed them. */
export function summaryLines(changes: readonly Change[]): string[]
{
    const byCategory = new Map<string, Set<string>>();
    for (const change of changes)
    {
        const { category, name } = itemOf(change.filename);
        byCategory.set(category, (byCategory.get(category) ?? new Set<string>()).add(name));
    }
    return [...CATEGORIES, OTHER].flatMap((category) =>
    {
        const names = [...(byCategory.get(category) ?? [])];
        return names.length > 0 ? [`${category}: ${names.length} - ${names.join(NAME_SEPARATOR)}`] : [];
    });
}
