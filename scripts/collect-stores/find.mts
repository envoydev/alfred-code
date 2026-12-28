// The roots a store may sit under, and the ledger, JSONL and JSON reads the rows share.
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { eachLine, exists, listDir, requireQuiet } from './io.mts';
import { realOrSelf } from './paths.mts';
import type { Ctx, Item, JsonObject, KeptRows, StateEntries } from './types.mts';
import { toPosix } from '../core/paths.mts';

// A file or folder the hooks keep under the data root, copied to the same path under the bundle's data/.
export const dataItem = (ctx: Ctx, file: string): Item => ({ to: `data/${toPosix(path.relative(ctx.dataRoot, file))}`, from: file, root: ctx.dataRoot });

// One listing of a state folder per run and root.
export function stateEntries(ctx: Ctx, kind: string, root: string = ctx.project): StateEntries
{
    const key = `state:${kind}:${root}`;
    const states = (ctx.cache.states ??= new Map<string, StateEntries>());
    let entries = states.get(key);
    if (!entries)
    {
        const dir = layout.statePath(root, kind, '', ctx.env);
        entries = { dir, names: listDir(ctx.fs, dir) };
        states.set(key, entries);
    }
    return entries;
}

// The roots a store's writer may have used, the project's own first, deduped by real path. handoff: layout.projectRootOf;
// preferences: every checkout hook-prelude.mts checkoutsOf names (preferences-session.js contextOf).
export function rootsFor(ctx: Ctx, kind: string): string[]
{
    const cached = ctx.cache.roots?.get(kind);
    if (cached) return cached;
    const roots = [ctx.project];
    try
    {
        if (kind === 'handoff') roots.push(layout.projectRootOf(ctx.project).project);
        else if (kind === 'preferences') roots.push(...(requireQuiet('../../stack/hooks/hook-prelude.mts') as typeof import('../../stack/hooks/hook-prelude.mts')).checkoutsOf(realOrSelf(ctx.fs, ctx.project)));
    }
    catch { /* the project alone */ }
    const seen = new Set<string>();
    const unique = roots.filter(Boolean).filter((r) =>
    {
        const real = realOrSelf(ctx.fs, r);
        if (seen.has(real)) return false;
        seen.add(real);
        return true;
    });
    (ctx.cache.roots ??= new Map<string, string[]>()).set(kind, unique);
    return unique;
}
// The `root` a receipt row names: the real path of the root that held the store, when it is not the project.
export const otherRoot = (ctx: Ctx, root: string): string | undefined => (realOrSelf(ctx.fs, root) === realOrSelf(ctx.fs, ctx.project) ? undefined : realOrSelf(ctx.fs, root));
export const holdsSid = (ctx: Ctx, name: string): boolean => name.includes(ctx.sid);

// The ledgers: the session's file in statistics/<dir>/, else its pre-2.8.0 home under the docs root (layout.findStats).
export function ledger(ctx: Ctx, dir: string, name: string): { item: Item; legacy: boolean } | null
{
    const fresh = layout.statsPath(ctx.project, [dir, name], ctx.env);
    const file = layout.findStats(ctx.project, [dir, name], ctx.env);
    if (!exists(ctx.fs, file)) return null;
    return { item: { to: `data/statistics/${dir}/${name}`, from: file }, legacy: file !== fresh };
}

// A redirected tools-usage ledger (ALFRED_CODE_INSTRUMENT_LOG in the project's files): one file for every session, so
// only this session's rows are kept (instrument-tool-usage.js writes `session` on each row).
export function redirectOf(ctx: Ctx): string | null
{
    const value = layout.settingFrom({ env: ctx.stripped, projectDir: ctx.project, suffix: 'INSTRUMENT_LOG' });
    return value ? path.resolve(ctx.project, value) : null;
}
// The lines of a JSONL store `keep` takes, streamed; a line that does not parse is counted torn.
export function rowsOf(ctx: Ctx, file: string, keep: (o: JsonObject) => unknown): KeptRows
{
    const kept: string[] = [];
    const objs: JsonObject[] = [];
    let torn = 0;
    eachLine(file, ctx.fs, (text) =>
    {
        if (!text.trim()) return;
        let o: JsonObject;
        try { o = JSON.parse(text); }
        catch { torn += 1; return; }
        if (keep(o)) { kept.push(text); objs.push(o); }
    });
    return { kept, objs, torn };
}
/** The session's rows of statistics/docs-log.jsonl, read once a run; null where the project has no such file. */
export function docsLogRows(ctx: Ctx): KeptRows | null
{
    if (ctx.cache.docsLog !== undefined) return ctx.cache.docsLog;
    const file = layout.findStats(ctx.project, ['docs-log.jsonl'], ctx.env);
    ctx.cache.docsLog = exists(ctx.fs, file) ? rowsOf(ctx, file, (o) => o && o.session === ctx.sid) : null;
    return ctx.cache.docsLog;
}
// A shared JSON document the hooks rewrite whole (compact-points, models.json): parsed whole, at most 40 entries.
export function readJson(ctx: Ctx, file: string): { value?: unknown; error?: string }
{
    try { return { value: JSON.parse(ctx.fs.readFileSync(file, 'utf8')) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}
