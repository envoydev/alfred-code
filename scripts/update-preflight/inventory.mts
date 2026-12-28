// `--inventory`, configure step 1's table from the installer's own read-back. Pure - the parsed read-back in, lines out.
import { INVENTORY_CATEGORIES, INVENTORY_HEAD } from './constants.mts';
import type { Inventory } from './types.mts';

// A read-back list's names: a plain name, or a plugin row's `<name> [<scope>]`.
const namesOf = (list: unknown): string[] => (Array.isArray(list) ? list : []).map((item: unknown) =>
{
    if (!item || typeof item !== 'object') return String(item);
    const { name, scope } = item as { name?: unknown; scope?: unknown };
    return `${String(name)}${scope ? ` [${String(scope)}]` : ''}`;
});

export function inventoryLines(inventory: Inventory): string[]
{
    const rows = INVENTORY_CATEGORIES.map((category) => ({ category, items: namesOf(inventory[category]) }));
    const total = rows.reduce((sum, { items }) => sum + items.length, 0);
    const off = namesOf(inventory.left_out).length;
    const parked = namesOf(inventory.plugins_disabled).length;
    return [
        ...INVENTORY_HEAD,
        ...rows.map(({ category, items }) => `| ${category} | ${items.length} | ${items.join(', ') || '-'} |`),
        `total: ${total} installed${off ? `, ${off} switched off` : ''}${parked ? `, ${parked} plugin(s) parked` : ''}`,
    ];
}
