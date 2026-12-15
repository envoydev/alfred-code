import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { pluginsFor, readSelection, parseSelectionText, itemsOf } from '../selection-plugins-command.mts';
import { placement, formerCore, formerSeats, CORE } from '../plugin-placement.mts';
import type { PluginItems } from '../plugin-placement.mts';
import { computeClosure } from '../stack-select-command.mts';
import type { Graph } from '../stack-select-command.mts';
import { loadManifest } from '../install/manifest.mts';
import { hookDisabled } from '../../stack/hooks/hook-prelude.mts';
import type { RouteFlags as Routes } from '../install/plugins-command.mts';
import { BRAND } from '../install/brand.mts';
import { validItemName } from '../install/stamp-command.mts';

const require = createRequire(import.meta.url);

export const REPO = path.resolve(import.meta.dirname, '..', '..');
// A hook's name from its catalog row (`<file>::<event>...`).
const hookName = (row: string): string => (row.split('::')[0] ?? '').replace(/\.js$/, '');

export type Place = ReturnType<typeof placement>;
export type Kind = 'skill' | 'agent' | 'rule' | 'hook';
export type ItemKind = 'skills' | 'agents';
export type Copied = { skills?: string[] | undefined; agents?: string[] | undefined };
export type Added = { category: Kind; name: string; from?: string | undefined; oldOnDisk?: boolean | undefined };
export type Row = { category: Kind; name: string; verdict: string; entry: string | null; from?: string; oldOnDisk?: boolean; wasOff?: boolean; enables?: string[]; copies?: string[]; recommend?: string };

// The scoped identifier - the address S1's dispatch finding and S3's deny measurement both used.
// `Tool(param:value)` rules exist too, but only for a direct field of the tool's input ('Match by
// input parameter', code.claude.com/docs/en/permissions) - so a plugin named like an Agent field
// (`model`, `isolation`) would be read as one; every stack entry starts `alfred-code`.
export const denySpec = (agent: string, plugin: string): string => `Agent(${plugin}:${agent})`;

// The seat a stack deny names, under ANY stack entry's spelling - null for a user's own entry.
const SEAT_DENY = new RegExp(`^Agent\\(${BRAND.core}[a-z0-9-]*:([A-Za-z0-9_-]+)\\)$`);
export const stackSeat = (spec: unknown): string | null => (SEAT_DENY.exec(String(spec)) || [])[1] || null;

// Which plugin carries each agent - the deny spelling needs the home, not just the name.
export function agentHomes(place: Place): Map<string, string>
{
    const homes = new Map<string, string>();
    for (const [plugin, items] of Object.entries(place.plugins))
        for (const agent of items.agents) if (!homes.has(agent)) homes.set(agent, plugin);
    return homes;
}

// The two kinds selection-plugins does not read: they are copied and wired by NAME, so nothing has
// to resolve them to a plugin.
const pickedLines = (text: unknown): { rules: Set<string>; hooks: Set<string> } =>
{
    const picked: { rules: Set<string>; hooks: Set<string> } = { rules: new Set(), hooks: new Set() };
    for (const line of String(text).split('\n'))
    {
        const m = line.trim().match(/^(rule|hook)\s+(\S+)$/);
        if (m) picked[m[1] === 'rule' ? 'rules' : 'hooks'].add((m[2] as string).replace(/\.(md|js)$/, ''));
    }
    return picked;
};

// `selection` is a FILE; `selectionText` is the same lines already in hand, which is what the
// installer holds on the --installed-only route where nothing was written to disk.
export function deriveState({ selection, selectionText, sourceDir = REPO, marketplace = BRAND.marketplace }: { selection?: string | undefined; selectionText?: string | undefined; sourceDir?: string | undefined; marketplace?: string | undefined } = {})
{
    // readSelection throws with the path in the message when the file is unreadable; an empty
    // install derived from a missing file is the failure mode this refuses to have.
    const picked = selectionText === undefined ? readSelection(selection as string) : parseSelectionText(selectionText);
    const flat = pickedLines(selectionText === undefined ? fs.readFileSync(selection as string, 'utf8') : selectionText);

    const place = placement();
    const { plugins, copy } = pluginsFor(picked, { placement: place });
    const enabled = plugins.map((p) => `${p}@${marketplace}`);

    const carried = itemsOf(plugins, { placement: place });
    // No plugin carries a seat, so no seat is switched off by a deny row: an unpicked seat has no copy, and
    // the writer only removes the rows an older install left (settings.mts `removeSeatDenies`).
    const shipped = [...new Set(loadManifest(sourceDir).catalogs.hooks.map(hookName))];
    // No hook line at all means every hook, exactly as the installer's copy filter reads it - a
    // selection that never reached the hooks layer answers nothing about hooks.
    const hooksAnswered = flat.hooks.size > 0;
    // The locked hooks ride every answered selection (selection.applySelection), so they are never off. selection.mts
    // imports this file, so LOCKED_HOOKS is loaded lazily, here and in readInstalled.
    const held = (h: string) => flat.hooks.has(h) || (require('../install/selection.mts') as typeof import('../install/selection.mts')).LOCKED_HOOKS.includes(h);
    const hooksOn = hooksAnswered ? shipped.filter(held) : shipped;
    const hooksOff = hooksAnswered ? shipped.filter((h) => !held(h)) : [];

    return {
        plugins: enabled,
        skills: {
            picked: [...picked.skills].sort(),
            carried: carried.skills,
            library: copy.skills,
        },
        agents: {
            on: [...picked.agents].sort(),
            off: [],
            deny: [],
            allow: [],
            library: copy.agents,
        },
        rules: { copy: [...flat.rules].sort() },
        hooks: { on: hooksOn, off: hooksOff, answered: hooksAnswered },
        mcps: [...picked.mcps].sort(),
        env: { ALFRED_CODE_HOOKS_OFF: hooksOff.join(',') },
    };
}

// The entry the hooks ride - the core, since 2.0.0 folded the hooks entry into it.
const HOOKS_HOME = BRAND.core;

// THE INVERSE, for a run that asks nothing (`update --installed-only`): the selection lines the
// project carries NOW on each plugin route. On those routes `.claude/` holds only the copies, so the
// disk read alone found no seat and no hook - and the derivation above then switched every one of
// them off. Each surface is read from the state ITS route writes: the enabled entries' contents
// minus the seats `permissions.deny` names, and the hook catalog minus ALFRED_CODE_HOOKS_OFF (the stack ships no MCP
// entry since 2.10.1, so none folds back). Deriving from these lines writes back the state they came from,
// which is how a seat or hook the user switched off survives an update. `plugins` is this stack's
// ENABLED entries only (`install/selection.mts` readBack filters the listing); a surface whose route
// is off, or whose entry is absent, reads back nothing and the caller's disk read decides.
//
// `core` says what the enabled core carried when the LAST install ran (the stamp's `seats-route:`):
//   - 'current' - a 2.1 plugin-route install: every seat, and the one that ran denied each seat it
//     did not pick. `picks` (the stamp's picks, as selection lines) and `managedSeats` (the seats whose
//     deny the stack wrote, the ledger's `managed-deny`) gate them: a seat neither picked nor denied by
//     the last install is one this release ADDED, left for update's offer - never on by itself.
//     A seat the stack denied whose deny is gone was allowed by hand, and stays on.
//   - 'former' - a stamp from before 2.1.0 (no `seats-route:` line): its core carried the always
//     closure (`formerCore`), and every other seat was a library copy the disk read finds - read as
//     'every seat minus the denied', all 44 came back picked and no deny was written (the 2.1.0
//     migration BLOCKER), while the always skills, carried by nothing now, dropped out.
//   - 'none' - the last run copied the seats (`seats-route: copy` or `library`): the disk decides, and
//     the core carries no seat now (a stamp is read this way once seats left the core).
export function readInstalled({ plugins = [], deny = [], hooksOff, routes = {}, sourceDir = REPO, core = 'current', picks = null, managedSeats = [] }: { plugins?: unknown[] | undefined; deny?: unknown; hooksOff?: unknown; routes?: Routes | undefined; sourceDir?: string | undefined; core?: string | undefined; picks?: Iterable<string> | null | undefined; managedSeats?: string[] | undefined } = {}): string[]
{
    const names = [...new Set(plugins.map((p) => String(p).split('@')[0] as string))];
    const lines: string[] = [];
    if (routes.skills)
    {
        const place = placement();
        // A `plugin` stamp's core carried every seat (formerSeats); the current placement carries none.
        const coreItems = core === 'former' ? formerCore() : core === 'none' ? { skills: [], agents: [] } : { ...place.plugins[CORE], agents: formerSeats() };
        const read = { ...place, plugins: { ...place.plugins, [CORE]: { ...place.plugins[CORE], ...coreItems } } } as Place;
        const carried = itemsOf(names.filter((n) => read.plugins[n]), { placement: read });
        // By SEAT, under any stack entry's spelling: a release that moves a seat to another entry
        // changes its deny spelling, and the seat the user switched off must stay off across it.
        const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
        const known = core === 'current' && picks ? new Set([...picks].filter((l) => l.startsWith('agent ')).map((l) => l.slice(6)).concat(managedSeats)) : null;
        for (const s of carried.skills) lines.push(`skill ${s}`);
        for (const a of carried.agents) if (!denied.has(a) && (!known || known.has(a))) lines.push(`agent ${a}`);
    }
    const manifest = loadManifest(sourceDir);
    if (routes.hooks && names.includes(HOOKS_HOME))
    {
        // The prelude's own matcher, so the read-back honours exactly the spellings the hooks do.
        const env = { ALFRED_CODE_HOOKS_OFF: String(hooksOff || '') };
        const shipped = [...new Set(manifest.catalogs.hooks.map(hookName))];
        const on = shipped.filter((h) => !hookDisabled(h, env));
        // Every hook off is the walk's None, and reads back as it was written - no hook line at all
        // would mean 'every hook' to the next derivation. The locked hooks ride every selection, so they are no pick.
        if (on.some((h) => !(require('../install/selection.mts') as typeof import('../install/selection.mts')).LOCKED_HOOKS.includes(h))) for (const h of on) lines.push(`hook ${h}`);
        else lines.push('hook none');
    }
    return lines;
}

// The item's home entry under THIS release's placement, or null for a library item (copied, never carried).
export const homeOf = (place: Place, kind: ItemKind, name: string): string | null => Object.keys(place.plugins).find((p) => (place.plugins[p] as PluginItems)[kind].includes(name)) || null;

// A stamp's picked entry is `name@home` - the entry that carried it when it was stamped (plain
// `name` for a library copy, which the disk holds and no entry carries).
export const splitPick = (entry: unknown): { name: string; home: string | null } => { const [name, home = ''] = String(entry).split('@') as [string, string?]; return { name, home: home || null }; };

// What the LAST install carried that the current placement alone would lose: an item a release
// MOVED out of an entry this project still has enabled, into one it has not enabled. Only a real
// move counts - the stamped home differs from the current one, and the stamped home is still
// enabled here (an entry the user uninstalled or parked took its items with it) - and never past
// the user's own off-state: the new home parked, or the seat denied under any spelling.
export function stampCarried({ stamp = {}, enabled = [], parked = [], deny = [], routes = {} }: { stamp?: Record<string, unknown[] | undefined> | undefined; enabled?: string[] | undefined; parked?: string[] | undefined; deny?: unknown; routes?: Routes | undefined } = {}): string[]
{
    if (!routes.skills) return [];
    const place = placement();
    const on = new Set(enabled);
    const off = new Set(parked);
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    const lines: string[] = [];
    for (const [kind, line] of [['skills', 'skill'], ['agents', 'agent']] as [ItemKind, string][])
        for (const entry of stamp[kind] || [])
        {
            const { name, home: was } = splitPick(entry);
            // R78: the one name check every stamp reader runs - a carried name becomes a selection
            // line the library layer joins into a path.
            if (!validItemName(name)) continue;
            const home = homeOf(place, kind, name);
            // Homed in the core, still enabled here, library now: carried as a pick - the release moved
            // it into the project (2.1.0 moved every core skill so).
            // A core-homed SEAT with no home now is no seat this release ships (every seat rides the core).
            // A seat is a library copy now too: one an entry other than the core carried is carried as a pick (a core seat is
            // read back by `readInstalled`, gated by the same stamp).
            const movedOutOfCore = (was === CORE && kind === 'skills' && place.library.skills.includes(name))
                || (was !== CORE && kind === 'agents' && place.library.agents.includes(name));
            if (was && movedOutOfCore && on.has(was) && !home)
            {
                if (!(kind === 'agents' && denied.has(name))) lines.push(`${line} ${name}`);
                continue;
            }
            if (!was || !home || home === was || !on.has(was) || off.has(home)) continue;
            if (kind === 'agents' && denied.has(name)) continue;
            lines.push(`${line} ${name}`);
        }
    return lines;
}

// What taking ONE item would add beyond itself - the item's closure (a rule pulls the skills and
// seats it attaches) split into the entries it would enable that are not enabled now, and the
// library items it would copy that the project has not copied yet. An offer is cheap only when
// both are empty.
function costOfTaking({ category, name, place, graph, enabled, copied }: { category: Kind; name: string; place: Place; graph: Graph | null; enabled: Set<string> | null; copied: Copied | null }): { enables: string[]; copies: string[] }
{
    if (!graph) return { enables: [], copies: [] };
    const closure = computeClosure(graph, { [`${category}s`]: [name] });
    const items: [ItemKind, string][] = [...closure.skills.map((s): [ItemKind, string] => ['skills', s]), ...closure.agents.map((a): [ItemKind, string] => ['agents', a])];
    const homes = new Set(items.map(([kind, n]) => homeOf(place, kind, n)).filter(Boolean)) as Set<string>;
    const have = { skills: new Set((copied && copied.skills) || []), agents: new Set((copied && copied.agents) || []) };
    const copies = items
        .filter(([kind, n]) => !homeOf(place, kind, n) && !have[kind].has(n) && !(`${category}s` === kind && n === name))
        .map(([kind, n]) => `${kind === 'skills' ? 'skill' : 'agent'} ${n}`)
        .sort();
    return { enables: [...homes].filter((h) => !enabled || !enabled.has(h)).sort(), copies };
}

// THE NEW-ITEM VERDICT, one row per item a release added:
//   arrives  - this refresh brings it, on (a hook on the plugin route always does: the installer
//              enables the core that carries it whatever the listing says, so only HOOKS_OFF can say no);
//   renamed  - a copied item under a new name whose OLD copy is on disk: the update carries it;
//   offer    - only the user's yes brings it; `recommend` is `take` only for a rule whose closure
//              enables no entry and copies no library item the project lacks (`copied`, the
//              project's own copies), and `enables` / `copies` name what a yes would add;
//   off      - the user's own off-state names it: a denied seat, a hook in HOOKS_OFF, every hook
//              switched off before (`noneBefore` - the walk's None), a parked entry;
//   unknown  - the plugin listing could not be read (`plugins` null); never offered on a guess.
// A renamed item carries `from`, and `wasOff` when the OLD name was switched off - the installer
// matches the off-state by name, so the new name comes on and the report must say so. M8: an offer
// whose OLD name is neither on disk nor in `picked` (the stamp's picks by kind, null when it records
// none) was declined under that name, so it is left out - never offered as new.
export function classifyNew({ added = [], plugins = [], parked = [], deny = [], hooksOff, noneBefore = false, routes = {}, always, hasHooks = true, copied = null, picked = null, sourceDir = REPO }: { added?: Added[] | undefined; plugins?: unknown[] | null | undefined; parked?: string[] | undefined; deny?: unknown; hooksOff?: unknown; noneBefore?: boolean | undefined; routes?: Routes | undefined; always?: Record<string, string[] | undefined> | undefined; hasHooks?: boolean | undefined; copied?: Copied | null | undefined; picked?: Record<string, Set<string> | undefined> | null | undefined; sourceDir?: string | undefined } = {}): Row[]
{
    // No always set handed in: the source's own, the one the placement and the installer read.
    if (!always) { try { always = (JSON.parse(fs.readFileSync(path.join(sourceDir, 'meta', 'recommendations.json'), 'utf8')).always || {}) as Record<string, string[] | undefined>; } catch { always = {}; } }
    const place = placement();
    const manifest = loadManifest(sourceDir);
    let graph: Graph | null = null;
    try { graph = JSON.parse(fs.readFileSync(path.join(sourceDir, 'meta', 'stack-graph.json'), 'utf8')); } catch { graph = null; }
    const ships = {
        skill: new Set(manifest.skills.map((e) => String(e).split('|').pop() as string)),
        agent: new Set(manifest.agents.map((e) => String(e).replace(/\.md$/, ''))),
        rule: new Set(manifest.rules.map((e) => String(e).replace(/\.md$/, ''))),
        hook: new Set(manifest.catalogs.hooks.map(hookName)),
    };
    const enabled = plugins === null ? null : new Set(plugins.map((p) => String(p).split('@')[0] as string));
    const off = new Set(parked);
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    const hookOff = (h: string) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: String(hooksOff || '') });
    const rows: Row[] = [];
    // A skill a server brings arrives with that server (the graph's `mcps` block) - offered alone, it is
    // a skill with nothing to drive.
    const brought = new Set(Object.values((graph && graph.mcps) || {}).flatMap((n) => n.skills || []));
    // The always CLOSURE arrives on its own: the locked rules and skills are adopted, the always seats
    // too unless denied, and the installer's closure pulls in what those require.
    const alwaysClosed = graph && graph.catalog ? computeClosure(graph, always) : { skills: always.skills || [], agents: always.agents || [] };
    for (const { category, name, from, oldOnDisk } of added)
    {
        if (!ships[category] || !ships[category].has(name)) continue;
        if (category === 'skill' && brought.has(name)) continue;
        const row: Row = { category, name, verdict: 'offer', entry: null };
        if (category === 'rule') { if ((always.rules || []).includes(name)) row.verdict = 'arrives'; }
        // A locked skill is copied into every install (install/selection.mts adoptAlways), whatever the route.
        else if (category === 'skill' && alwaysClosed.skills.includes(name)) row.verdict = 'arrives';
        else if (category === 'hook')
        {
            if (routes.hooks)
            {
                row.entry = HOOKS_HOME;
                row.verdict = hookOff(name) || noneBefore ? 'off' : 'arrives';
            }
            else if (hasHooks && !noneBefore) row.verdict = 'arrives';
        }
        else
        {
            row.entry = routes.skills ? homeOf(place, `${category}s`, name) : null;
            const adopted = category !== 'agent' || alwaysClosed.agents.includes(name);
            if (row.entry)
            {
                if (enabled === null) row.verdict = adopted ? 'unknown' : 'offer';
                else if (off.has(row.entry) || (category === 'agent' && denied.has(name))) row.verdict = 'off';
                else if (enabled.has(row.entry) && adopted) row.verdict = 'arrives';
            }
            // A seat is a library copy, carried by no entry, so a new one is always offered (absence on disk is its off-state,
            // and an update adopts none) - except where a deny row an older install left still names it: the update drops
            // that row and the seat stays off.
            else if (category === 'agent' && denied.has(name)) row.verdict = 'off';
        }
        if (from)
        {
            if (row.verdict === 'offer' && !oldOnDisk && picked && picked[category] && !picked[category].has(from)) continue;
            row.from = from;
            // The old copy is pruned whatever the new name's verdict - an arriving rename leaves it too.
            if (oldOnDisk) row.oldOnDisk = true;
            if (row.verdict === 'offer' && oldOnDisk) row.verdict = 'renamed';
            // A seat has no copy on disk to go by (it rides the core): the stamp's pick of the old name is
            // what says the install carries it.
            if (row.verdict === 'offer' && category === 'agent' && picked && picked.agent && picked.agent.has(from)) row.verdict = 'renamed';
            if ((category === 'agent' && denied.has(from)) || (category === 'hook' && hookOff(from))) row.wasOff = true;
            // A seat denied under its old name by a row an older install left stays off under the new one.
            if (category === 'agent' && denied.has(from) && row.verdict === 'offer') row.verdict = 'off';
        }
        if (row.verdict === 'offer')
        {
            const cost = costOfTaking({ category, name, place, graph, enabled, copied });
            Object.assign(row, cost);
            row.recommend = category === 'rule' && !cost.enables.length && !cost.copies.length ? 'take' : 'leave';
        }
        rows.push(row);
    }
    return rows;
}
