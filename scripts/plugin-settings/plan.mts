// What a catalog row asks of one target file: the dotted-path helpers and the plan of a target against the document on disk.
// Pure: effects.mts reads the file.
import { STATUS } from './constants.mts';
import type { CatalogTarget, DocRead, JsonObject, PlannedTarget, PlanRow } from './types.mts';
import { isPlainObject } from '../core/values.mts';

const isSame = (first: unknown, second: unknown): boolean => JSON.stringify(first) === JSON.stringify(second);

/** The value at a dotted path, or undefined where any part of it is missing. */
export function atPath(root: unknown, dotted: string): unknown
{
    let current = root;
    for (const segment of dotted.split('.'))
    {
        if (!current || typeof current !== 'object' || !(segment in current)) return undefined;
        current = (current as JsonObject)[segment];
    }
    return current;
}

/** The nested settings as dotted leaf keys, so a report line names exactly what changes ('display.showCost'); an array is one leaf. */
export function leaves(settings: unknown, prefix = ''): [string, unknown][]
{
    return Object.entries((settings || {}) as JsonObject).flatMap(([name, value]): [string, unknown][] =>
    {
        const key = prefix ? `${prefix}.${name}` : name;
        return isPlainObject(value) ? leaves(value, key) : [[key, value]];
    });
}

/** Sets the value at a dotted path in place, making each missing object on the way. */
export function setLeaf(root: JsonObject, dotted: string, value: unknown): void
{
    const segments = dotted.split('.');
    const last = segments.pop() as string;
    let current = root;
    for (const segment of segments)
    {
        if (!isPlainObject(current[segment])) current[segment] = {};
        current = current[segment] as JsonObject;
    }
    current[last] = value;
}

// A target's settings as they apply on `platform`: its `on_platform[<platform>]` leaves (a Node `process.platform` name) merged
// over `settings`, both left as they are. claude-hud 0.15.0 asks for a refresh interval of 30 s or more on Windows Git Bash,
// where a short one fails with several sessions open.
function settingsFor(target: CatalogTarget, platform: string): JsonObject | undefined
{
    const over = isPlainObject(target.on_platform) ? target.on_platform[platform] : undefined;
    if (!isPlainObject(over)) return target.settings;
    const merged = structuredClone(target.settings || {});
    for (const [key, value] of leaves(over)) setLeaf(merged, key, value);
    return merged;
}

function planRow(key: string, want: unknown, target: CatalogTarget, current: JsonObject | null | undefined): PlanRow
{
    const have = current ? atPath(current, key) : undefined;
    // `chosen_by`: another path whose presence means the user already chose this key (claude-hud's legacy `layout`), so the key
    // is reported as theirs, never added.
    const via = target.chosen_by?.[key];
    const chosen = have === undefined && via && current ? atPath(current, via) : undefined;
    if (chosen !== undefined) return { key, want, have: chosen, via, status: STATUS.differs };
    if (have === undefined) return { key, want, have, status: STATUS.missing };
    return { key, want, have, status: isSame(have, want) ? STATUS.match : STATUS.differs };
}

// Why a target is left alone, or null: a file that is no JSON object, or one without the block the plugin's own setup owns.
function skipReason(target: CatalogTarget, { doc, bad }: DocRead): string | null
{
    if (bad) return `${target.file} is not valid JSON - left as it is`;
    if (target.requires_path && (!doc || atPath(doc, target.requires_path) === undefined))
        return `no \`${target.requires_path}\` in ${target.file} - the plugin's own setup owns that block`;
    return null;
}

/**
 * One target's plan: every catalog leaf classified against the document.
 * @param absolute - the target's path under the account's config dir.
 * @param found - the document there, as read or as a caller is about to write it.
 * @param platform - picks the target's `on_platform` row.
 */
export function planTarget(target: CatalogTarget, absolute: string, found: DocRead, platform: string): PlannedTarget
{
    const skipped = skipReason(target, found);
    const rows = skipped === null ? leaves(settingsFor(target, platform)).map(([key, want]) => planRow(key, want, target, found.doc)) : [];
    return { file: target.file, absolute, exists: found.exists, why: target.why || {}, rows, skipped };
}
