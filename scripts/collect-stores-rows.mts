// The row builders for the name-prefixed state stores and the temp files.
import path from 'node:path';
import type { StoreClass, Item, Ctx, StoreRow } from './collect-stores-types.mts';
import { rootsFor, stateEntries, holdsSid, otherRoot } from './collect-stores-find.mts';
import { exists, listDir, relUnder, realOrSelf } from './collect-stores-io.mts';

export const HISTORY_KEEP = 200;
export const HISTORY_DAYS_MS = 15552000000;

// One row per name prefix under state/sessions/, in the spec's order (4.3). The forge store (ACTS-, REFS-, NOTE-, PAUSE-)
// left with the ref watch (complexity stage 1 B9).
export const SESSION_PREFIXES: [string, StoreClass][] = [
    ['AUTO-RUN-', 'meta'], ['AUTO-APPROVED-', 'meta'], ['AUTO-TAKEN-', 'meta'], ['AUTO-SAID-', 'meta'], ['AUTO-COMPACT-', 'meta'], ['COMPACT-STATE-', 'meta'], ['twins-', 'meta'],
    ['review-snapshot-', 'meta'], ['trivial-', 'meta'], ['untracked-', 'meta'], ['turn-check-', 'text'],
    ['AGENT-CAP-', 'meta'], ['PARKED-', 'text'], ['SCORING-', 'text'], ['preferences-', 'text'], ['rules-', 'meta'], ['task-start-', 'meta'], ['wip-branches-', 'meta'],
];
// `dir` is <data root>/state/<kind> of the root that held it, so that data root is the item's source root.
const stateItem = (kind: string, dir: string, name: string): Item => ({ to: `data/state/${kind}/${name}`, from: path.join(dir, name), root: path.dirname(path.dirname(dir)) });
// The roots a name row searches: the preferences records under the first checkout that holds one (each root's data root,
// in checkoutsOf's order).
function nameRoots(ctx: Ctx, kind: string, prefix: string): string[]
{
    if (kind === 'sessions' && prefix === 'preferences-')
    {
        const roots = rootsFor(ctx, 'preferences');
        const first = roots.find((r) => stateEntries(ctx, 'sessions', r).names.some((n) => n.startsWith(`preferences-${ctx.sid}-`)));
        return [first || ctx.project];
    }
    return [ctx.project];
}
export const prefixRow = (kind: string, prefix: string, cls: StoreClass): StoreRow => ({
    id: `${kind}:${prefix}`, cls, match: 'name', kind, prefix, sweeps: true, inData: true,
    find: (ctx) =>
    {
        const items: Item[] = [];
        const taken = new Set<string>();
        let root: string | undefined;
        for (const at of nameRoots(ctx, kind, prefix))
        {
            const { dir: atDir, names: atNames } = stateEntries(ctx, kind, at);
            for (const n of atNames.filter((x) => x.startsWith(prefix) && holdsSid(ctx, x) && !taken.has(x)))
            {
                taken.add(n);
                items.push(stateItem(kind, atDir, n));
                if (root === undefined) root = otherRoot(ctx, at);
            }
        }
        const { dir, names } = stateEntries(ctx, kind);
        if (!names.length && root === undefined && !items.length) return { items };
        // The untracked pointer names its untracked-at-start record, which is keyed by HEAD and holds no sid
        // (docs-session-ledger.mts, where the pointer is written and read): the record comes with it, its basename only, from the same folder.
        if (prefix === 'untracked-')
        {
            const pointer = path.join(dir, `untracked-session-${ctx.sid}`);
            let named = '';
            try { named = ctx.fs.readFileSync(pointer, 'utf8').trim(); }
            catch { /* no pointer */ }
            if (named && named === path.basename(named) && named.startsWith('untracked-at-start-') && exists(ctx.fs, path.join(dir, named)))
                items.push(stateItem(kind, dir, named));
        }
        return { items, root };
    },
    held: () => [`data/state/${kind}/${prefix}`],
});
export const unlistedRow = (kind: string, prefixes: string[], skip: string[] = []): StoreRow => ({
    id: `${kind}:unlisted`, cls: 'text', match: 'name', kind, sweeps: true, inData: true,
    find: (ctx) =>
    {
        const { dir, names } = stateEntries(ctx, kind, ctx.project);
        const items = names.filter((x) => holdsSid(ctx, x) && !skip.includes(x) && !prefixes.some((p) => x.startsWith(p))).map((n) => stateItem(kind, dir, n));
        return { items, why: items.length ? 'unlisted prefix' : undefined };
    },
    // What the bundle holds under the same rule, so a file the hook swept since an earlier collect reads kept (R165).
    held: (ctx) => listDir(ctx.fs, path.join(ctx.out, 'data', 'state', kind))
        .filter((x) => holdsSid(ctx, x) && !skip.includes(x) && !prefixes.some((p) => x.startsWith(p)))
        .map((x) => `data/state/${kind}/${x}`),
});

// The hook temp files (spec 4.3): the prefixes every one starts with - the one list the tmp row and the drift test's sweep
// check read - and the names never collected: the V8 compile cache and the machine-wide stop-contract log.
export const TMP_PREFIXES = ['alfred-', 'guard-', 'docs-session-'];
export const TMP_NEVER = [/^alfred-v8-.*\.bin$/, /^guard-stop-contract\.log$/];
// A path's place under the docs root, posix: lexically under it, else under its real path (a transcript naming
// /private/var for a /var root); null when outside.
export function docsRel(ctx: Ctx, abs: string): string | null
{
    return relUnder(ctx.docsRoot, abs) ?? relUnder(realOrSelf(ctx.fs, ctx.docsRoot), realOrSelf(ctx.fs, abs));
}
