// The plugin set of a selection, and the items a plugin set carries. Pure but for the repository's placement, which a caller may hand in.
import { CORE, placement } from '../plugin-placement.mts';
import { PICK_LINE } from './constants.mts';
import type { ItemLists, Picked, PlaceOptions } from './types.mts';
import { SEAT_SUFFIX } from '../core/file-names.mts';

/**
 * Reads the picks out of a selection's text. The installer holds the selection as lines, not as a file, on the
 * `--installed-only` route where nothing was ever written to disk. An MCP server's plugin holds that ONE server and has its
 * name - which is what makes each tool `mcp__plugin_<n>_<n>__<tool>` for a single `<n>`, and what keeps a project from loading
 * a server it did not pick (all of a plugin's servers load together) - so its name goes through as it is; the one expanded
 * family is expanded BEFORE it reaches here: the caller passes `chrome-control`, not `browser`.
 * @param raw - The selection's text, one `<kind> <name>` a line; any other line is left out.
 * @returns The picks by kind, a seat or skill without its `.md`.
 */
export function parseSelectionText(raw: unknown): Picked
{
    const picked: Picked = { skills: new Set(), agents: new Set(), mcps: new Set() };
    for (const line of String(raw).split('\n'))
    {
        const [, kind, name] = PICK_LINE.exec(line.trim()) ?? [];
        if (name === undefined) continue;
        if (kind === 'mcp') picked.mcps.add(name);
        else picked[kind === 'skill' ? 'skills' : 'agents'].add(name.replace(SEAT_SUFFIX, ''));
    }
    return picked;
}

/**
 * Computes the plugin set that carries a selection.
 * @param picked - The items by kind.
 * @param options - A placement, or the graph and recommendations it is computed from.
 * @returns The plugins to enable, the core always among them, and the items no plugin carries.
 */
export function pluginsFor(picked: { skills: Iterable<string>; agents: Iterable<string>; mcps?: Iterable<string> | undefined }, options: PlaceOptions = {}): { plugins: string[]; copy: ItemLists }
{
    const place = options.placement || placement(options);
    const homes = new Map<string, string>();
    for (const [plugin, items] of Object.entries(place.plugins))
    {
        for (const s of items.skills) homes.set(`skill:${s}`, plugin);
        for (const a of items.agents) homes.set(`agent:${a}`, plugin);
    }
    // The core is always enabled: it carries the guided-walk commands, the hooks and every seat.
    const wanted = new Set([CORE]);
    const copy: ItemLists = { skills: [], agents: [] };
    const add = (name: string): void =>
    {
        if (!place.plugins[name] || wanted.has(name)) return;
        wanted.add(name);
        for (const dep of place.plugins[name].dependencies) add(dep);
    };
    for (const kind of ['skills', 'agents'] as const)
    {
        for (const item of [...picked[kind]].sort())
        {
            const home = homes.get(`${kind === 'skills' ? 'skill' : 'agent'}:${item}`);
            if (home) add(home); else copy[kind].push(item);
        }
    }
    // The MCP plugins are not part of the skill/agent placement - each is its own entry generated
    // from the installer's catalog - so they join the set directly, the three locked servers
    // included: the core declares no dependencies, so the set is what installs them.
    for (const plugin of [...(picked.mcps || [])].sort()) wanted.add(plugin);
    return { plugins: [...wanted].sort(), copy };
}

/**
 * Lists what a set of enabled plugins carries: the inverse direction, for the `--installed-only` derivation, which on this
 * route finds the library copies on disk.
 * @param names - The plugins, each with or without its `@<marketplace>`; one the placement does not know carries nothing.
 * @param options - As `pluginsFor` takes them.
 * @returns The skills and the agents, sorted, once each.
 */
export function itemsOf(names: Iterable<unknown>, options: PlaceOptions = {}): ItemLists
{
    const place = options.placement || placement(options);
    const out: ItemLists = { skills: [], agents: [] };
    for (const name of names)
    {
        const plug = place.plugins[String(name).split('@')[0] ?? ''];
        if (!plug) continue;
        out.skills.push(...plug.skills);
        out.agents.push(...plug.agents);
    }
    out.skills = [...new Set(out.skills)].sort();
    out.agents = [...new Set(out.agents)].sort();
    return out;
}
