// What init's plan says of the claude-hud item, and the block a run writes.
import { ITEM, LINE } from './constants.mts';
import { setupRoute } from './versions.mts';
import type { CachedVersion, HudPlan, JsonObject, PlanItem, PlannedTarget } from './types.mts';

/** The statusLine block as the run writes it: the command set, every other key the user had kept. */
export function lineAfter(settings: JsonObject | null | undefined, command: string): JsonObject
{
    const prior = settings?.statusLine;
    return { ...(prior && typeof prior === 'object' && !Array.isArray(prior) ? prior : {}), type: 'command', command };
}

const missingKeys = (target: PlannedTarget): string[] => (target.skipped ? [] : target.rows.filter((row) => row.status === 'missing').map((row) => row.key));

/** How many writes the plan holds: the line, the launcher and each key the catalog's row adds. */
export const changesOf = (plan: HudPlan): number =>
    Number(plan.writesLine) + Number(plan.writesLauncher) + plan.targets.flatMap(missingKeys).length;

// What the row adds: 'adds 13 claude-hud keys: lineLayout, display (8), ...'.
function addsNote(targets: PlannedTarget[]): string
{
    const keys = targets.flatMap(missingKeys);
    if (!keys.length) return '';
    const groups = new Map<string, string[]>();
    for (const key of keys)
    {
        const [head = ''] = key.split('.');
        groups.set(head, [...(groups.get(head) ?? []), key]);
    }
    const names = [...groups].map(([head, group]) => (group.length > 1 ? `${head} (${group.length})` : group[0]));
    return `adds ${keys.length} claude-hud key${keys.length === 1 ? '' : 's'}: ${names.join(', ')}`;
}

/**
 * The item init's plan prints for a plan that is neither skipped nor blocked.
 * @param plan - The plan, its `changes` counted.
 * @param newest - The cached version whose setup route the item names.
 */
export function itemOf(plan: HudPlan, newest: CachedVersion): PlanItem
{
    if (plan.changes)
    {
        const replaces = plan.statusLine.state === LINE.stale || (plan.refreshesLauncher && !plan.writesLine);
        return { state: replaces ? ITEM.refresh : ITEM.missing, detail: null, note: [addsNote(plan.targets), plan.runtimeMiss?.note].filter(Boolean).join('; ') };
    }
    if (plan.statusLine.state !== LINE.foreign) return { state: ITEM.present, detail: '' };
    return { state: ITEM.skip, detail: `the ${plan.where} statusLine is not claude-hud's (source: ${plan.statusLine.label}) - kept; ${setupRoute(newest)} replaces it` };
}
