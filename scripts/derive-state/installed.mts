// What a project carries now, read back as selection lines. Pure.
import { hookDisabled } from '../../stack/hooks/hook-prelude.mts';
import { LOCKED_HOOKS } from '../install/selection-constants.mts';
import { validItemName } from '../install/stamp-command.mts';
import { CORE } from '../plugin-placement.mts';
import { itemsOf } from '../selection-plugins/plugins.mts';
import { HOOK_NONE, HOOKS_HOME } from './constants.mts';
import { deniedSeats, entryNames, homeOf, splitPick } from './items.mts';
import type { CarriedOptions, InstalledOptions, ItemKind, Place } from './types.mts';
import { HOOKS_OFF_KEY } from '../../stack/hooks/layout-variables-constants.mts';

// THE INVERSE, for a run that asks nothing (`update --installed-only`): the selection lines the
// project carries NOW on each plugin route. On those routes `.claude/` holds only the copies, so the
// disk read alone found no seat and no hook - and the derivation (state.mts) then switched every one of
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
// `former` and `seats` are what a core of those two kinds carried, `shipped` every hook the release ships.
export function installedLines({ plugins = [], deny = [], hooksOff, routes = {}, core = 'current', picks = null, managedSeats = [] }: InstalledOptions, { place, former, seats, shipped }: { place: Place; former: { skills: string[]; agents: string[] }; seats: string[]; shipped: string[] }): string[]
{
    const names = entryNames(plugins);
    const lines: string[] = [];
    if (routes.skills)
    {
        // A `plugin` stamp's core carried every seat (formerSeats); the current placement carries none.
        const coreItems = core === 'former' ? former : core === 'none' ? { skills: [], agents: [] } : { ...place.plugins[CORE], agents: seats };
        const read = { ...place, plugins: { ...place.plugins, [CORE]: { ...place.plugins[CORE], ...coreItems } } } as Place;
        const carried = itemsOf(names.filter((n) => read.plugins[n]), { placement: read });
        // By SEAT, under any stack entry's spelling: a release that moves a seat to another entry
        // changes its deny spelling, and the seat the user switched off must stay off across it.
        const denied = deniedSeats(deny);
        const known = core === 'current' && picks ? new Set([...picks].filter((l) => l.startsWith('agent ')).map((l) => l.slice(6)).concat(managedSeats)) : null;
        for (const s of carried.skills) lines.push(`skill ${s}`);
        for (const a of carried.agents) if (!denied.has(a) && (!known || known.has(a))) lines.push(`agent ${a}`);
    }
    if (routes.hooks && names.includes(HOOKS_HOME))
    {
        // The prelude's own matcher, so the read-back honours exactly the spellings the hooks do.
        const env = { [HOOKS_OFF_KEY]: String(hooksOff || '') };
        const on = shipped.filter((h) => !hookDisabled(h, env));
        // Every hook off is the walk's None, and reads back as it was written - no hook line at all
        // would mean 'every hook' to the next derivation. The locked hooks ride every selection, so they are no pick.
        if (on.some((h) => !LOCKED_HOOKS.includes(h))) for (const h of on) lines.push(`hook ${h}`);
        else lines.push(HOOK_NONE);
    }
    return lines;
}

// What the LAST install carried that the current placement alone would lose: an item a release
// MOVED out of an entry this project still has enabled, into one it has not enabled. Only a real
// move counts - the stamped home differs from the current one, and the stamped home is still
// enabled here (an entry the user uninstalled or parked took its items with it) - and never past
// the user's own off-state: the new home parked, or the seat denied under any spelling.
export function carriedLines({ stamp = {}, enabled = [], parked = [], deny = [], routes = {} }: CarriedOptions, place: Place): string[]
{
    if (!routes.skills) return [];
    const on = new Set(enabled);
    const off = new Set(parked);
    const denied = deniedSeats(deny);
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
