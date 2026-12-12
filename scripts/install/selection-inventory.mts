// The inventory configure and validate read, the item scopes and the left-out items.
import { stackSeat } from '../derive-state-command.mts';
import { placement } from '../plugin-placement.mts';
import { SCOPED_ITEMS } from './args.mts';
import { BRAND, rowOn } from './brand.mts';
import { USER_OFF_WINS, scopeRank } from './plugins-command.mts';
import type { Picks as Lists } from '../stack-select-command.mts';
import type { PluginRow } from './selection-types.mts';
import { nameOfPlugin, nameOfSkill, nameOfFile, nameOfMcp, LOCKED_HOOKS } from './selection-lines.mts';

// configure and validate read the install through this, never by hand: the read-back the update
// itself would write back, as the inventory JSON their walk takes (`stack-select --installed`). A
// hand inventory unioned what the entries CARRY without the denied seats, so every configure run
// switched them back on. A plugin the listing shows disabled is the third state validate keeps
// apart - parked, neither installed nor absent.
//
// `pluginCatalog` is every plugin the catalog names, the core's companions included: an
// enabled one is installed whatever the selection says (a companion every run adds, or an optional
// pick the user installed - kept, never removed), or an
// unchanged walk would add it back on every run. `leftOut` is what the user switched off - the
// seats denied, the items of a parked entry - so the walk's closure cannot quietly turn it back on.
// A disabled claude-hud is parked but gets no DISABLED row: that row's accept action is an enable,
// and the user's off wins for it (plugins-command.mts USER_OFF_WINS).
export function planInventory({ lists, listing = [], answered, pluginCatalog = [], leftOut = [] }: { lists: Lists; listing?: PluginRow[] | undefined; answered: { hooks: boolean; agents: boolean }; pluginCatalog?: string[] | undefined; leftOut?: string[] | undefined })
{
    const uniq = (xs: string[]): string[] => [...new Set(xs)];
    const rowOf = new Map(listing.map((r) => [r.name, r]));
    const picked = uniq([...(lists.plugins || []).map(nameOfPlugin), ...pluginCatalog.filter((n) => rowOf.has(n) && rowOf.get(n)?.enabled)]);
    return {
        skills: uniq((lists.skills || []).map(nameOfSkill)),
        agents: uniq((lists.agents || []).map(nameOfFile)),
        rules: uniq((lists.rules || []).map(nameOfFile)),
        hooks: uniq((lists.hooks || []).map(nameOfFile)),
        mcps: uniq((lists.mcps || []).map(nameOfMcp)),
        plugins: picked.filter((n) => rowOf.has(n) && rowOf.get(n)?.enabled).map((n) => ({ name: n, scope: rowOf.get(n)?.scope })),
        plugins_disabled: listing.filter((r) => !rowOn(r) && !USER_OFF_WINS.includes(r.name)).map((r) => r.name),
        parked_plugins: pluginCatalog.filter((n) => rowOf.has(n) && !rowOf.get(n)?.enabled),
        left_out: leftOut,
        scopes: itemScopes(listing),
        answered,
    };
}

// 2.2.0: where each installed OPTIONAL item lives now (args.mts SCOPED_ITEMS) - `global` for a user-scope row, every
// project on the account, `project` and `local` for this project's own, `managed` for the admin's (shown, never
// moved) - so the walk shows it and offers the move as `--scope-of <item>=<global|project|local>`. An item at
// several reads its narrowest: that row is the one this project loads.
export function itemScopes(listing: { name: string; version?: string | undefined; scope?: string | undefined }[] = []): Record<string, string>
{
    const label = (scope: string | undefined): string => (scope === 'user' ? 'global' : scope === 'local' || scope === 'managed' ? scope : 'project');
    const rank = (scope: string | undefined): number => scopeRank(scope === 'global' ? 'user' : scope);
    const out: Record<string, string> = {};
    for (const r of listing)
    {
        if (!SCOPED_ITEMS.includes(r.name) || !r.version) continue;
        const here = label(r.scope);
        if (!out[r.name] || rank(here) < rank(out[r.name])) out[r.name] = here;
    }
    return out;
}

// What the user switched off, as selection lines: every item a parked stack entry carries, and
// every shipped or retired seat `permissions.deny` names under a stack entry. The closure never crosses either.
export function leftOut({ parked = [], deny = [], seats = null }: { parked?: string[] | undefined; deny?: unknown; seats?: readonly (string | null)[] | null | undefined }): string[]
{
    const place = placement();
    const out: string[] = [];
    for (const name of parked)
    {
        const entry = place.plugins[name];
        if (!entry) continue;
        for (const s of entry.skills) out.push(`skill ${s}`);
        for (const a of entry.agents) out.push(`agent ${a}`);
    }
    // `seats` (the shipped, retired and renamed seat names) keeps a row that names no seat of ours - the user's own - out of the list.
    for (const seat of (Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean)) if (!seats || seats.includes(seat)) out.push(`agent ${seat}`);
    return [...new Set(out)];
}

// The stack entries a --drop took out of the plugin set (`before` / `after` are selection-plugins
// sets), matched to the ENABLED listing rows, in the order the CLI accepts a disable: an entry goes only
// once nothing still queued depends on it.
//
// The core (the hooks ride it) is never queued: a drop of it is refused before it gets here anyway.
const NEVER_DISABLED = new Set([BRAND.core]);
export function droppedEntries({ before, after, listing = [], deps = {}, marketplace }: { before: string[]; after: string[]; listing?: PluginRow[] | undefined; deps?: Record<string, string[] | undefined> | undefined; marketplace?: string | undefined }): PluginRow[]
{
    const gone = new Set(before.filter((n) => !after.includes(n)));
    const queue = listing
        .filter((r) => r.marketplace === marketplace && r.enabled && !NEVER_DISABLED.has(r.name) && gone.has(r.name))
        .sort((a, b) => a.name.localeCompare(b.name));
    const out: PluginRow[] = [];
    while (queue.length)
    {
        const i = queue.findIndex((r) => !queue.some((o) => o !== r && (deps[o.name] || []).includes(r.name)));
        out.push(...queue.splice(i < 0 ? 0 : i, 1));
    }
    return out;
}

// The always-on rules and skills are locked: the read-back adopts them whatever the disk says, so a drop of one would
// come straight back on the next update. One home for the installer's drop refusal and stack-select's `locked` rows.
export function lockedLines(always: Readonly<Record<string, unknown>> | null | undefined): Set<string>
{
    const list = (k: string): string[] => { const names = always?.[k]; return Array.isArray(names) ? names.map(String) : []; };
    return new Set([...list('rules').map((n) => `rule ${n}`), ...list('skills').map((n) => `skill ${n}`), ...LOCKED_HOOKS.map((n) => `hook ${n}`)]);
}
