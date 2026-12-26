// layout-allow-outside.mts - AllowWriteOutside, the folders outside the workspace the user lists: the key's own read and the refusal rule, with
// no file system and no git. Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports both functions.
import path from 'node:path';
import {
    ALLOW_OUTSIDE_ITEM, ALLOW_OUTSIDE_KEY, ALLOW_OUTSIDE_MAX, ALLOW_OUTSIDE_SHOWN, ALLOW_REFUSED_ACCOUNT, ALLOW_REFUSED_FORM, ALLOW_REFUSED_HOME,
    ALLOW_REFUSED_PLUGINS, ALLOW_REFUSED_PROJECT, ALLOW_REFUSED_ROOT, CONTROL_CHAR, DATA_VOLUME_ALIAS, WINDOWS_FORM,
} from './layout-variables-constants.mts';
import type { AllowOutsideRead, AllowRefusalContext } from './layout-types.mts';

const noEntries = (problem: string | null): AllowOutsideRead => ({ entries: [], problem });
export function allowOutsideOfParsed(data: Record<string, unknown> | null): AllowOutsideRead
{
    if (!data) return noEntries(null);
    if (!Object.hasOwn(data, ALLOW_OUTSIDE_KEY))
    {
        const off = Object.keys(data).find((key) => key.toLowerCase() === ALLOW_OUTSIDE_KEY.toLowerCase());
        return noEntries(off === undefined ? null : `${off.slice(0, ALLOW_OUTSIDE_SHOWN)} is not read - the key is ${ALLOW_OUTSIDE_KEY}`);
    }
    const value = data[ALLOW_OUTSIDE_KEY];
    if (!Array.isArray(value)) return noEntries(`${ALLOW_OUTSIDE_KEY} must be a list of folders`);
    if (value.length > ALLOW_OUTSIDE_MAX) return noEntries(`${ALLOW_OUTSIDE_KEY} holds ${value.length} folders - the most is ${ALLOW_OUTSIDE_MAX}`);
    const entries: string[] = [];
    for (const [i, item] of value.entries())
    {
        if (typeof item !== 'string') return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} is not a folder path`);
        if (item.trim() === '') return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} is empty`);
        if (CONTROL_CHAR.test(item)) return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} holds a control or line-break character`);
        if (!ALLOW_OUTSIDE_ITEM.test(item)) return noEntries(`${ALLOW_OUTSIDE_KEY} item ${i + 1} is a relative path '${item.slice(0, ALLOW_OUTSIDE_SHOWN)}' - write the whole path or start it with ~`);
        entries.push(item);
    }
    return { entries, problem: null };
}
// Whether a path is a filesystem root in the POSIX or the Windows form (`/`, `C:\`, `C:/`, a UNC share), a trailing separator aside.
function isRootPath(entry: string): boolean
{
    const bare = (p: string): string => p.replace(/[\\/]+$/, '');
    return [path.posix, path.win32].some((flavour) => { const root = flavour.parse(entry).root; return root !== '' && bare(root) === bare(entry); });
}
// The reason an entry of the key is refused, or null for an entry that stands. Compares folded paths with no trailing separator, on a
// folder boundary, so `/a/b` never covers `/a/bc`. First match in the order: root, home or above, account, plugin code, project.
export function allowOutsideRefusal(given: string, ctx: AllowRefusalContext): string | null
{
    // macOS spells every path twice, through the data volume's firmlink (guard-cross-project-write-helpers.mts withoutDataAlias is the same fixed-prefix strip): both sides read the plain spelling.
    const plain = (p: string): string => (process.platform === 'darwin' && (p === DATA_VOLUME_ALIAS || p.startsWith(`${DATA_VOLUME_ALIAS}/`)) ? p.slice(DATA_VOLUME_ALIAS.length) || '/' : p);
    const entry = plain(given);
    const windows = WINDOWS_FORM.test(entry);
    const sep = windows ? '\\' : '/';
    const norm = (p: string): string => (windows ? ctx.fold(p).replace(/\//g, '\\').toLowerCase() : ctx.fold(plain(p))).replace(windows ? /\\+$/ : /\/+$/, '');
    // `inner` is `outer` or a folder below it.
    const within = (inner: string, outer: string): boolean => `${inner}${sep}`.startsWith(`${outer}${sep}`);
    if (isRootPath(entry)) return ALLOW_REFUSED_ROOT;
    // The project root's own form decides what a listed folder can be: a path of the other form never names a folder this guard compares with.
    if (windows !== WINDOWS_FORM.test(ctx.root)) return ALLOW_REFUSED_FORM;
    const e = norm(entry);
    if (ctx.home !== '' && within(norm(ctx.home), e)) return ALLOW_REFUSED_HOME;
    const prefix = ctx.accountPrefix === null ? null : norm(ctx.accountPrefix);
    // What follows the `~/.claude-` prefix: `work` for an account folder, `work/plugins/...` below one.
    const rest = prefix !== null && e.startsWith(prefix) ? e.slice(prefix.length) : null;
    if (ctx.accountDirs.some((dir) => dir !== '' && within(norm(dir), e)) || (rest !== null && !rest.includes(sep))) return ALLOW_REFUSED_ACCOUNT;
    const trees = [...ctx.pluginTrees, ...(ctx.pluginRoot === null ? [] : [ctx.pluginRoot])].filter((tree) => tree !== '');
    if (trees.some((tree) => within(e, norm(tree))) || (rest !== null && rest.split(sep)[1] === 'plugins')) return ALLOW_REFUSED_PLUGINS;
    if (within(norm(ctx.root), e)) return ALLOW_REFUSED_PROJECT;
    return null;
}
