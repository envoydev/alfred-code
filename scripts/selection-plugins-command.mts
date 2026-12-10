#!/usr/bin/env node
// Turns a SELECTION file into the plugin set that carries it, for the installers.
//
//   node scripts/selection-plugins.js --selection <file>   one `<plugin>@<marketplace>` per line
//   node scripts/selection-plugins.js --selection <file> --copy   the items no plugin carries
//   node scripts/selection-plugins.js --items <plugin>[,<plugin>]  the skills and agents those carry
//
// The core plugin carries every seat; every skill is LIBRARY, listed by no entry (plugin-placement.mts
// says why). So an install is: enable the core, copy the skills the selection picked, copy nothing
// else - a seat it did not pick is denied (derive-state.js). `copy` is that library list.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { placement, CORE } from './plugin-placement.mts';
import type { Recs } from './plugin-placement.mts';
import type { Graph } from './stack-select-command.mts';

const ENTRY_FILE = fileURLToPath(new URL('./selection-plugins.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Picked = { skills: Set<string>; agents: Set<string>; mcps: Set<string> };
type ItemLists = { skills: string[]; agents: string[] };
type PlaceOptions = { placement?: ReturnType<typeof placement> | undefined; graph?: Graph | undefined; recs?: Recs | undefined };

export function readSelection(file: string): Picked
{
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) { throw new Error(`selection-plugins: cannot read ${file} - ${(err as Error).message}`); }
    return parseSelectionText(raw);
}

// The same parse over text already in hand - the installer holds the selection as lines, not as a
// file, on the `--installed-only` route where nothing was ever written to disk.
export function parseSelectionText(raw: unknown): Picked
{
    const picked: Picked = { skills: new Set(), agents: new Set(), mcps: new Set() };
    for (const line of String(raw).split('\n'))
    {
        const m = line.trim().match(/^(skill|agent|mcp)\s+(\S+)$/);
        if (!m) continue;
        const name = m[2] as string;
        if (m[1] === 'mcp') { picked.mcps.add(mcpPlugin(name)); continue; }
        picked[m[1] === 'skill' ? 'skills' : 'agents'].add(name.replace(/\.md$/, ''));
    }
    return picked;
}

// From Phase 6 every catalog server is carried by a plugin holding exactly ONE server, named
// exactly like the plugin - which is what makes each tool `mcp__plugin_<n>_<n>__<tool>` for a
// single `<n>`, and what keeps a project from loading a server it did not pick (all of a plugin's
// servers load together). So the mapping is the IDENTITY, and the one expanded family is expanded
// BEFORE it reaches here: the caller passes `chrome-control`, not `browser`.
function mcpPlugin(server: unknown): string
{
    return String(server);
}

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
    const add = (name: string) =>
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

// The inverse direction, for a reader that has the ENABLED PLUGINS and needs the set they carry -
// the `--installed-only` derivation, which on this route finds the library copies on disk.
export function itemsOf(names: Iterable<unknown>, options: PlaceOptions = {}): ItemLists
{
    const place = options.placement || placement(options);
    const out: ItemLists = { skills: [], agents: [] };
    for (const name of names)
    {
        const bare = String(name).split('@')[0] as string;
        const plug = place.plugins[bare];
        if (!plug) continue;
        out.skills.push(...plug.skills);
        out.agents.push(...plug.agents);
    }
    out.skills = [...new Set(out.skills)].sort();
    out.agents = [...new Set(out.agents)].sort();
    return out;
}

function main(argv: string[]): number
{
    const arg = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
    const items = arg('--items');
    if (items)
    {
        const got = itemsOf(items.split(',').map(s => s.trim()).filter(Boolean));
        for (const s of got.skills) console.log(`skill ${s}`);
        for (const a of got.agents) console.log(`agent ${a}`);
        return 0;
    }
    const file = arg('--selection');
    if (!file) { console.error('usage: selection-plugins.js --selection <file> [--copy] [--marketplace <name>] | --items <plugin>[,<plugin>]'); return 1; }
    const marketplace = arg('--marketplace') || 'envoydev';
    const { plugins, copy } = pluginsFor(readSelection(path.resolve(file)));
    if (argv.includes('--copy'))
    {
        for (const s of copy.skills) console.log(`skill ${s}`);
        for (const a of copy.agents) console.log(`agent ${a}`);
        return 0;
    }
    for (const p of plugins) console.log(`${p}@${marketplace}`);
    return 0;
}

if (IS_MAIN) Promise.resolve().then(() =>
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    try { process.exit(main(process.argv.slice(2))); }
    catch (err) { console.error(String((err as Error).message || err)); process.exit(1); }
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
