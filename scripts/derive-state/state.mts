// What a selection means for a project, and what of it one run may write. Pure.
import { corePluginOn } from '../install/plugins-command.mts';
import { LOCKED_HOOKS } from '../install/selection-constants.mts';
import { itemsOf, parseSelectionText, pluginsFor } from '../selection-plugins/plugins.mts';
import type { HooksState, Place, WritableOptions } from './types.mts';
import { HOOKS_OFF_KEY } from '../../stack/hooks/layout-variables-constants.mts';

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

// `text` holds the selection's lines, `shipped` every hook the release ships.
export function stateOf(text: string, { place, shipped, marketplace }: { place: Place; shipped: string[]; marketplace: string })
{
    const picked = parseSelectionText(text);
    const flat = pickedLines(text);
    const { plugins, copy } = pluginsFor(picked, { placement: place });
    const enabled = plugins.map((p) => `${p}@${marketplace}`);

    const carried = itemsOf(plugins, { placement: place });
    // No plugin carries a seat, so no seat is switched off by a deny row: an unpicked seat has no copy, and
    // the writer only removes the rows an older install left (settings-deny.mts `removeSeatDenies`).
    // No hook line at all means every hook, exactly as the installer's copy filter reads it - a
    // selection that never reached the hooks layer answers nothing about hooks.
    const hooksAnswered = flat.hooks.size > 0;
    // The locked hooks ride every answered selection (selection.applySelection), so they are never off.
    const held = (h: string) => flat.hooks.has(h) || LOCKED_HOOKS.includes(h);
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
        env: { [HOOKS_OFF_KEY]: hooksOff.join(',') },
    };
}

// What of a derived state this run may WRITE. A walk's selection answers both surfaces; a read-back
// answers only what it found evidence of (`answered`), so a failed `claude plugin list` writes
// nothing instead of switching every hook off. The off-lists exist only on the routes
// that load through a plugin: on the copy routes absence from disk is the off-state.
// `wired` / `shipped`: the hook names this run copies and wires, and every hook the release ships -
// the installer passes both on the hooks copy route.
export function writable(state: { hooks: HooksState } | null | undefined, { routes = {}, answered = { hooks: true, agents: true }, wired = null, shipped = [] }: WritableOptions = {})
{
    const hooks = Boolean(state && state.hooks.answered && answered.hooks !== false);
    // The hooks copy route with the core on: the core carries every hook, and a hook the project does
    // not wire has no twin to stand down for, so this name is its only off-switch. The list is the
    // complement of what the run WIRES, whatever the read-back answered - a pre-11b install never
    // wrote one, absence on disk being its off-state.
    const besideCore = !routes.hooks && corePluginOn(routes) && Array.isArray(wired);
    return {
        // Otherwise written whenever the CORE is on; on the full copy route there is no core, and
        // absence is off.
        hooksOff: besideCore && wired ? shipped.filter((h) => !wired.includes(h)) : hooks && state && corePluginOn(routes) ? state.hooks.off : [],
        hooksAnswered: besideCore || hooks,
        besideCore,
        // No seat is denied or allowed by a row any more: the seats are copies (kept in the shape for the CLI's JSON).
        agentDeny: [],
        agentAllow: [],
    };
}
