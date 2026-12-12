// Dotted-path reads and drops over a parsed settings object, and the member-row names.
import { valueHash } from './stamp-command.mts';
import * as settingsKeys from './settings-keys.mts';

export const compactAt = (id: string): string => `modelSettings.${id}.autoCompactWindow`;
// A seeded setting's dotted path (`attribution.commit`, `modelSettings.<id>.autoCompactWindow`): the object holding its last
// key, or null when a step on the way is missing or not an object.
export function settingAt(data: Record<string, unknown>, at: string): { holder: Record<string, unknown>, key: string } | null
{
    const parts = at.split('.');
    let holder: Record<string, unknown> | null = data;
    for (const part of parts.slice(0, -1)) { const next: unknown = holder ? holder[part] : null; holder = plain(next) ? next : null; }
    return holder ? { holder, key: parts[parts.length - 1] ?? '' } : null;
}
// Drops a seeded setting, then every object it leaves empty on the way up.
export function dropSetting(data: Record<string, unknown>, at: string): void
{
    const keys = at.split('.');
    const lastKey = keys.pop() ?? '';
    const steps: { parent: Record<string, unknown>, key: string }[] = [];
    let holder = data;
    for (const key of keys) { steps.push({ parent: holder, key }); holder = holder[key] as Record<string, unknown>; }
    delete holder[lastKey];
    for (const { parent, key } of steps.reverse())
    {
        if (Object.keys(parent[key] as Record<string, unknown>).length) break;
        delete parent[key];
    }
}

// Workspace layering (spec 2.3): the stack's rows in a settings ARRAY - `claudeMdExcludes`, and in later releases
// `permissions.additionalDirectories` and `disabledMcpjsonServers` - one ledger row per MEMBER, keyed by the member's
// own hash, so each is taken back alone and a member the user put there (no row) is never claimed or removed.
export const KEY_PATH = settingsKeys.KEY_PATH;
export const MEMBER_PATH = /^(claudeMdExcludes|permissions\.additionalDirectories|permissions\.deny|disabledMcpjsonServers)\[([0-9a-f]{64})\]$/;
export const memberRow = (arrayPath: string, value: unknown): string => `${arrayPath}[${valueHash(value)}]`;
export const plain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// The array at a dotted path, the object holding it, and its last key; the holder is null when a step on the way
// is not an object.
export function arrayAt(data: Record<string, unknown>, arrayPath: string, { make = false }: { make?: boolean } = {}): { holder: null, key?: undefined, list?: undefined } | { holder: Record<string, unknown>, key: string, list: unknown[] | null }
{
    const parts = arrayPath.split('.');
    let holder = data;
    for (const part of parts.slice(0, -1))
    {
        const next = holder[part];
        if (plain(next)) { holder = next; continue; }
        if (!make || Object.hasOwn(holder, part)) return { holder: null };
        const made: Record<string, unknown> = {};
        holder[part] = made;
        holder = made;
    }
    const key = parts[parts.length - 1] ?? '';
    return { holder, key, list: Array.isArray(holder[key]) ? holder[key] : null };
}

export function dropEmptyArray(data: Record<string, unknown>, arrayPath: string): void
{
    const parts = arrayPath.split('.');
    const at = arrayAt(data, arrayPath);
    if (!at.holder || !at.list || at.list.length) return;
    delete at.holder[at.key];
    const first = parts[0] ?? '';
    const top = data[first];
    if (parts.length === 2 && plain(top) && !Object.keys(top).length) delete data[first];
}
