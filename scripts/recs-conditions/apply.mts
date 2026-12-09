import { CONDITION_KEY, CONDITION_LAYER, NOT_RECOMMENDED, WHY_KEY } from './constants.mts';
import type { LeftOut, RecsWithConditions } from './types.mts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// `<by> is enabled`, then the data's own reason for the plugin where it gives one.
export const leftOutWhy = (by: string, reason?: unknown): string => (typeof reason === 'string' && reason.trim() ? `${by} is enabled and ${reason.trim()}` : `${by} is enabled`);

// The always-recommended plugins that the data leaves out because a named plugin (any marketplace) is enabled.
// `enabledKeys` are `name@marketplace` keys; a malformed condition leaves nothing out.
export function leftOutPlugins(recs: RecsWithConditions | null | undefined, enabledKeys: readonly string[]): LeftOut[]
{
    const conditions = recs?.[CONDITION_KEY];
    const recommended = recs?.always?.[CONDITION_LAYER];
    const reasons = isRecord(recs?.[WHY_KEY]) ? recs[WHY_KEY] as Record<string, unknown> : {};
    if (!isRecord(conditions) || !Array.isArray(recommended)) return [];
    const out: LeftOut[] = [];
    for (const [name, blockers] of Object.entries(conditions))
    {
        if (!recommended.includes(name) || !Array.isArray(blockers)) continue;
        const by = blockers.find((blocker): blocker is string => typeof blocker === 'string' && enabledKeys.some((key) => key.startsWith(`${blocker}@`)));
        if (by === undefined) continue;
        const why = leftOutWhy(by, reasons[name]);
        const cell = `${NOT_RECOMMENDED} - ${why}`;
        out.push({ name, by, why, cell, line: `${name}: ${cell}` });
    }
    return out;
}

// The recommendations as this machine sees them: the left-out plugins are not in `always.plugins`. One place, so the
// table, validate's reconcile and the closures agree.
export function applyConditions<Recs extends RecsWithConditions>(recs: Recs, enabledKeys: readonly string[]): { recs: Recs; leftOut: LeftOut[] }
{
    const leftOut = leftOutPlugins(recs, enabledKeys);
    if (!leftOut.length) return { recs, leftOut };
    const gone = new Set(leftOut.map((row) => row.name));
    const always = { ...recs.always, [CONDITION_LAYER]: (recs.always?.[CONDITION_LAYER] ?? []).filter((name) => !gone.has(name)) };
    return { recs: { ...recs, always }, leftOut };
}

// The left-out plugins this project has installed: each is redundant here, named with the plugin that replaces it and why.
export function redundantLeftOut(leftOut: readonly LeftOut[], installedPlugins: readonly string[] | undefined): { category: 'plugin'; name: string; ownedBy: string; why: string }[]
{
    const installed = new Set(installedPlugins ?? []);
    return leftOut.filter((row) => installed.has(row.name)).map((row) => ({ category: 'plugin', name: row.name, ownedBy: row.by, why: row.why }));
}
