// The command refresh-mcp-pins.mts runs: it resolves the pins, prints the report and, on `--write`, writes both committed files.
import path from 'node:path';
import { writeAll } from '../seat-tools/effects.mts';
import { FLAG, GENERATED_BY, NAVIGATION, NPM_SERVERS, PACKAGES, PINS_NOTE, TOOL_SERVERS, TOOLS_NOTE } from './constants.mts';
import { readPins, readToolLists, readUpstreamRecord, REAL_CALLS, writeJson } from './effects.mts';
import { keptRow, resolvedRow } from './resolve.mts';
import type { Deps, Pins, PinsFile, ToolLists } from './types.mts';
import { cutoffOf } from './versions.mts';

const REPO = path.join(import.meta.dirname, '..', '..');
const PINS = path.join(REPO, 'meta', 'mcp-pins.json');
const TOOLS = path.join(REPO, 'meta', 'mcp-tools.json');
const ADAPTERS = path.join(REPO, 'meta', 'tool-adapters.json');
const relative = (file: string): string => path.relative(REPO, file);

// The servers `--only` names, or null for all of them.
function namedServers(argv: readonly string[]): string[] | null
{
    const at = argv.indexOf(FLAG.only);
    return at < 0 ? null : (argv[at + 1] || '').split(',').map((name) => name.trim()).filter(Boolean);
}

// Why `--only` is refused, or null.
function onlyRefusal(only: readonly string[]): string | null
{
    const refused = only.filter((name) => !NPM_SERVERS.includes(name));
    if (only.length && !refused.length) return null;
    return `--only takes npm rows of PACKAGES (${NPM_SERVERS.join(', ')}) - ${refused.join(', ') || 'none named'} refused: a PyPI pin moves with the shared cut-off, so refresh them all`;
}

function resolvePins(only: readonly string[] | null, current: PinsFile, deps: Deps): { pins: Pins; report: string[]; refused: boolean }
{
    const pins: Pins = {};
    const report: string[] = [];
    let anyRefused = false;
    for (const [name, spec] of Object.entries(PACKAGES))
    {
        if (only && !only.includes(name)) { pins[name] = keptRow(spec, current.pins?.[name]); continue; }
        const { row, lines, refused } = resolvedRow(name, spec, current, deps, () => readUpstreamRecord(deps.adaptersFile));
        pins[name] = row;
        report.push(...lines);
        anyRefused ||= refused;
    }
    return { pins, report, refused: anyRefused };
}

// Every listed server's tool names, over the committed lists: one this machine cannot list keeps its own.
async function listServers(names: readonly string[], pins: Pins, refreshed: string, deps: Deps): Promise<{ servers: ToolLists; lines: string[] }>
{
    const servers = readToolLists(deps.toolsFile);
    const lines: string[] = [];
    for (const name of names)
    {
        const row = pins[name] || { version: null };
        const listed = await deps.listTools(name, row, { cutoff: cutoffOf(refreshed) });
        const kept = servers[name];
        if (!Array.isArray(listed) || !listed.length)
        {
            lines.push(`  tools ${name}: NOT CHECKED - keeping ${kept ? `the ${kept.version || 'hosted'} list` : 'no list'}`);
            continue;
        }
        const tools = [...new Set(listed)];
        const added = name === NAVIGATION && kept ? tools.filter((tool) => !kept.tools.includes(tool)) : [];
        for (const tool of added) lines.push(`  !! alfred-navigation: new tool ${tool} - an editing tool no house hook sees would go unwatched`);
        lines.push(`  tools ${name}: ${listed.length}`);
        servers[name] = { version: row.version, tools: tools.sort() };
    }
    return { servers, lines };
}

/**
 * Runs one refresh and returns its exit code: 1 on a refused `--only` or a refused navigation move, else 0.
 * @param deps - seams for a test, each defaulting to the real call or file.
 */
export async function main(argv: string[], deps: Partial<Deps> = {}): Promise<number>
{
    const all: Deps = {
        ...REAL_CALLS, log: (line) => console.log(line), pinsFile: PINS, toolsFile: TOOLS, adaptersFile: ADAPTERS,
        today: () => new Date().toISOString().slice(0, 10), ...deps,
    };
    const only = namedServers(argv);
    const refusal = only && onlyRefusal(only);
    if (refusal) { all.log(refusal); return 1; }

    const current = readPins(all.pinsFile);
    const { pins, report, refused } = resolvePins(only, current, all);
    all.log(report.join('\n'));
    if (!argv.includes(FLAG.write)) { all.log('\nnothing written - re-run with --write to commit these pins'); return refused ? 1 : 0; }

    const refreshed = only && current.refreshed ? current.refreshed : all.today();
    writeJson(all.pinsFile, { generatedBy: GENERATED_BY, note: PINS_NOTE, refreshed, pins });
    all.log(`\npins written: ${relative(all.pinsFile)}`);

    const { servers, lines } = await listServers(TOOL_SERVERS.filter((name) => !only || only.includes(name)), pins, refreshed, all);
    const sorted = Object.fromEntries(Object.entries(servers).sort(([first], [second]) => first.localeCompare(second)));
    writeJson(all.toolsFile, { generatedBy: GENERATED_BY, note: TOOLS_NOTE, servers: sorted });
    all.log(`${lines.join('\n')}\ntools written: ${relative(all.toolsFile)}`);
    // The seats remove each server's tools they do not name (scripts/seat-tools.mts), so a list that moved moves their
    // removals: a tool a pin adds lands on that side until meta/seat-tools.json names it (lint check 63). Only the
    // shipped list - a test's own file never rewrites the shipped seats.
    if (path.resolve(all.toolsFile) === path.resolve(TOOLS))
    {
        const { changed, errors } = writeAll();
        all.log([`seats regenerated: ${changed}`, ...errors.map((error) => `  !! seat-tools: ${error}`)].join('\n'));
    }
    return refused ? 1 : 0;
}
