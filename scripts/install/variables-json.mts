// THE VARIABLES WRITER'S JSON HALF: the pure apply and order of a `variables.json` object (no file access). The writer in
// variables.mts reads the file, calls these, and renders the result in the file's own shape; the update step reuses them.
// An env-named update maps through the frozen key table; a list key stores `splitList(value)`, any other value its text.
import { VARIABLE_JSON_NAMES, VARIABLE_KEYS, LIST_KEYS, splitList } from '../../stack/hooks/layout.mts';
import { rightKeyOf } from '../../stack/hooks/layout-variables-json.mts';
import type { Updates } from './variables-types.mts';

// Entries, never a keyed assignment: a hand-written `__proto__` key would set a prototype instead of a property.
const jsonKeyOf = (envName: string): string => (Object.hasOwn(VARIABLE_JSON_NAMES, envName) ? (VARIABLE_JSON_NAMES[envName] as string) : envName);

// `data` after `updates` ({ ENV_NAME: value | null }): a key's entry takes the value in place, null drops it, a key with no entry
// is appended. An env spelling or a case-only spelling ("agents") of an updated key is dropped, so the PascalCase key stands alone.
export function applyJson(data: Record<string, unknown>, updates: Updates): Record<string, unknown>
{
    let entries = Object.entries(data);
    for (const [envName, value] of Object.entries(updates))
    {
        const key = jsonKeyOf(envName);
        entries = entries.filter(([k]) => k === key || (k !== envName && rightKeyOf(k) !== key));
        const at = entries.findIndex(([k]) => k === key);
        if (value === null)
        {
            if (at >= 0) entries.splice(at, 1);
            continue;
        }
        const stored: unknown = LIST_KEYS.includes(envName) ? splitList(value) : String(value);
        if (at >= 0) entries[at] = [key, stored]; else entries.push([key, stored]);
    }
    return Object.fromEntries(entries);
}

// The catalog's keys in catalog order (`order`, the env names), then every other key in read order.
export function orderJson(data: Record<string, unknown>, order: readonly string[] = VARIABLE_KEYS): Record<string, unknown>
{
    const entries = Object.entries(data);
    const first = order.map(jsonKeyOf).flatMap((key) => entries.filter(([k]) => k === key));
    const known = new Set(first.map(([k]) => k));
    return Object.fromEntries([...first, ...entries.filter(([k]) => !known.has(k))]);
}
