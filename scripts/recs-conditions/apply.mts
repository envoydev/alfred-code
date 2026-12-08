import { CONDITION_KEY, CONDITION_LAYER, LEFT_OUT_REASON } from './constants.mts';
import type { LeftOut, RecsWithConditions } from './types.mts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const leftOutWhy = (by: string): string => `${by} is enabled and ${LEFT_OUT_REASON}`;

// The always-recommended plugins that the data leaves out because a named plugin (any marketplace) is enabled.
// `enabledKeys` are `name@marketplace` keys; a malformed condition leaves nothing out.
export function leftOutPlugins(recs: RecsWithConditions | null | undefined, enabledKeys: readonly string[]): LeftOut[]
{
    const conditions = recs?.[CONDITION_KEY];
    const recommended = recs?.always?.[CONDITION_LAYER];
    if (!isRecord(conditions) || !Array.isArray(recommended)) return [];
    const out: LeftOut[] = [];
    for (const [name, blockers] of Object.entries(conditions))
    {
        if (!recommended.includes(name) || !Array.isArray(blockers)) continue;
        const by = blockers.find((blocker): blocker is string => typeof blocker === 'string' && enabledKeys.some((key) => key.startsWith(`${blocker}@`)));
        if (by !== undefined) out.push({ name, by, why: leftOutWhy(by), line: `${name}: not recommended - ${leftOutWhy(by)}` });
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
