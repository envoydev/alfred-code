// The whole-file rows and the body of context.json.
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { OWN_LAYERS } from './constants.mts';
import { exists } from './io.mts';
import { realOrSelf } from './paths.mts';
import type { Ctx, StoreRow, PluginEntry, Variables } from './types.mts';

// A store read whole at collect time: the install's state, never the session's own.
// `name` is the file under <data root>/state/ a whole row reads, for the drift test's name scan.
export const wholeRow = (id: string, source: (ctx: Ctx) => string, to: string, inData: boolean = true, name: string | undefined = undefined): StoreRow => ({
    id, cls: 'meta', match: 'whole', inData, ...(name ? { kind: 'state', name } : {}),
    find: (ctx) =>
    {
        const file = source(ctx);
        return exists(ctx.fs, file) ? { items: [{ to, from: file }], why: 'read at collect time' } : { items: [] };
    },
    held: () => [to],
});
const realProject = (ctx: Ctx): string => realOrSelf(ctx.fs, ctx.project);
// context.json: the catalog variables the project's own files set and where each came from (layout.variablesOf, files
// only), plus each key those leave unanswered that a workspace member's variables.json answers (`from` the member's
// rel - the loader's own walk, so an ignored key, a never-member key and the switch off add nothing), the
// instrumentation switch they resolve, and the plugins installed for this session - user scope or naming this
// project - from the session's own account. No other key of any settings file is read.
export function contextBody(ctx: Ctx): string
{
    const v = variables(ctx);
    const vars: Record<string, { value: string | undefined; from: string }> = {};
    for (const key of Object.keys(v.values).sort())
    {
        // An experience text is the person's own words and the bundle leaves the machine: only that it is set, and how long it is.
        const value = v.values[key];
        vars[key] = { value: layout.EXPERIENCE_KEYS.includes(key) ? layout.experienceShown(String(value)) : value, from: v.from[key] || '' };
    }
    const plugins: { id: string; version: unknown; scope: unknown; projectPath?: string }[] = [];
    try
    {
        const doc = JSON.parse(ctx.fs.readFileSync(path.join(ctx.configDir, 'plugins', 'installed_plugins.json'), 'utf8'));
        const project = realProject(ctx);
        for (const id of Object.keys((doc && doc.plugins) || {}).sort())
        {
            for (const e of ([] as PluginEntry[]).concat(doc.plugins[id] || []))
            {
                if (!e || typeof e !== 'object') continue;
                const mine = e.projectPath && realOrSelf(ctx.fs, String(e.projectPath)) === project;
                if (e.scope !== 'user' && !mine) continue;
                plugins.push({ id, version: e.version || null, scope: e.scope || null, ...(e.projectPath ? { projectPath: String(e.projectPath) } : {}) });
            }
        }
    }
    catch { /* no registry, or not JSON: no plugins named */ }
    const instrument = v.values.ALFRED_CODE_INSTRUMENT ?? null;
    return JSON.stringify({ variables: vars, instrument, plugins }, null, 2) + '\n';
}
export const variables = (ctx: Ctx): Variables =>
{
    if (ctx.cache.variables) return ctx.cache.variables;
    const read = (layers: string): Variables => layout.variablesOf(ctx.project, { env: ctx.stripped, layers, dataRoot: ctx.dataRootRel });
    const v = read('files');
    const all = read('all');
    for (const [key, value] of Object.entries(all.values))
        if (v.values[key] === undefined && !OWN_LAYERS.has(all.from[key])) { v.values[key] = value; v.from[key] = all.from[key]; }
    ctx.cache.variables = v;
    return v;
};
