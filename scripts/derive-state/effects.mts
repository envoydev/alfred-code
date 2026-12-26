// Everything the derivation reads: the selection, the release's catalogs, a project's own copies, and the command's files.
import fs from 'node:fs';
import path from 'node:path';
import { BRAND } from '../install/brand.mts';
import { hookName, loadManifest } from '../install/manifest.mts';
import { CORE, descriptionChars, formerCore, formerSeats, placement } from '../plugin-placement.mts';
import { itemsOf } from '../selection-plugins/plugins.mts';
import type { Graph } from '../stack-select-command.mts';
import { installedLines, carriedLines } from './installed.mts';
import { agentHomes, deniedSeats, denySpec, descriptionLength, entryNames, manualOnlyText } from './items.mts';
import { classifyItems } from './new-items.mts';
import { stateOf } from './state.mts';
import type { AlwaysSet, CarriedOptions, ClassifyOptions, Copy, Floor, InstalledOptions, ItemKind, Row } from './types.mts';

export const REPO = path.resolve(import.meta.dirname, '..', '..');

export const say = (text: string): void => { console.log(text); };
export const complain = (text: string): void => { console.error(text); };
export const readText = (file: string): string => fs.readFileSync(path.resolve(file), 'utf8');

const readMeta = (sourceDir: string, name: string): unknown => JSON.parse(fs.readFileSync(path.join(sourceDir, 'meta', name), 'utf8'));
const shippedHooks = (sourceDir: string): string[] => [...new Set(loadManifest(sourceDir).catalogs.hooks.map(hookName))];

function readGraph(sourceDir: string): Graph | null
{
    try { return readMeta(sourceDir, 'stack-graph.json') as Graph; } catch { return null; }
}
function readAlways(sourceDir: string): AlwaysSet
{
    try { return (readMeta(sourceDir, 'recommendations.json') as { always?: AlwaysSet }).always || {}; } catch { return {}; }
}
function selectionFile(file: string): string
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch (err) { throw new Error(`derive-state: cannot read ${file} - ${err instanceof Error ? err.message : String(err)}`); }
}
const shippedItems = (kind: ItemKind): Record<string, unknown> => readGraph(REPO)?.[kind] || {};

// `selection` is a FILE; `selectionText` is the same lines already in hand, which is what the
// installer holds on the --installed-only route where nothing was written to disk. An unreadable file throws:
// an empty install derived from a missing file is the failure mode this refuses to have.
export function deriveState({ selection, selectionText, sourceDir = REPO, marketplace = BRAND.marketplace }: { selection?: string | undefined; selectionText?: string | undefined; sourceDir?: string | undefined; marketplace?: string | undefined } = {})
{
    return stateOf(selectionText ?? selectionFile(selection as string), { place: placement(), shipped: shippedHooks(sourceDir), marketplace });
}

export const readInstalled = (options: InstalledOptions = {}): string[] =>
    installedLines(options, { place: placement(), former: formerCore(), seats: formerSeats(), shipped: shippedHooks(options.sourceDir ?? REPO) });

export const stampCarried = (options: CarriedOptions = {}): string[] => carriedLines(options, placement());

// No always set handed in: the source's own, the one the placement and the installer read.
export function classifyNew({ added = [], plugins = [], parked = [], deny = [], hooksOff, noneBefore = false, routes = {}, always, hasHooks = true, copied = null, picked = null, sourceDir = REPO }: ClassifyOptions = {}): Row[]
{
    const manifest = loadManifest(sourceDir);
    const names = (rows: string[]): Set<string> => new Set(rows.map((row) => row.replace(/\.md$/, '')));
    const ships = {
        skill: new Set(manifest.skills.map((row) => row.split('|').pop() as string)),
        agent: names(manifest.agents), rule: names(manifest.rules), hook: new Set(shippedHooks(sourceDir)),
    };
    return classifyItems(added, { place: placement(), graph: readGraph(sourceDir), always: always ?? readAlways(sourceDir), ships }, {
        enabled: plugins === null ? null : new Set(entryNames(plugins)), parked: new Set(parked), denied: deniedSeats(deny),
        hooksOff, noneBefore, routes, hasHooks, copied, picked,
    });
}

const isManualOnly = (skill: string): boolean =>
{
    try { return manualOnlyText(fs.readFileSync(path.join(REPO, 'stack', 'skills', skill, 'SKILL.md'), 'utf8')); }
    catch { return false; }
};

// The project's own skill COPIES (2.1.0: every stack skill is one) - `skillsDir`, the project's
// `.claude/skills`. Only a folder named for a skill the stack ships counts (the project's own skills
// are its own bill), read from the COPY's frontmatter: a copy an older release wrote says what this
// session loads. A `skillOverrides` value other than 'on' lists no description ('name-only' lists the
// name alone, 'user-invocable-only' and 'off' hide it - 'Override skill visibility from settings',
// code.claude.com/docs/en/skills).
function copiedSkills(skillsDir: string | null | undefined, overrides: Record<string, unknown> = {}): Copy[]
{
    if (!skillsDir) return [];
    const graph = shippedItems('skills');
    let dirs: string[] = [];
    try { dirs = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name); } catch { dirs = []; }
    const out: Copy[] = [];
    for (const name of dirs.filter((n) => Object.hasOwn(graph, n)).sort())
    {
        let text: string;
        try { text = fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
        const mode = overrides && typeof overrides === 'object' && typeof overrides[name] === 'string' ? overrides[name] : 'on';
        if (mode !== 'on' || manualOnlyText(text)) continue;
        out.push({ name, chars: descriptionLength(text) });
    }
    return out;
}

// The project's own seat COPIES - `agentsDir`, the project's `.claude/agents`: a folder `<name>/<name>.md` (a link to one too) or
// an older flat `<name>.md`, named for a seat the stack ships. Every one lists its description in the dispatcher's roster, read from
// the copy's frontmatter. The core carries no seat, so these are the whole seat bill.
function copiedSeats(agentsDir: string | null | undefined): Copy[]
{
    if (!agentsDir) return [];
    const graph = shippedItems('agents');
    const out: Copy[] = [];
    for (const name of Object.keys(graph).sort())
    {
        let text: string | null = null;
        for (const file of [path.join(agentsDir, name, `${name}.md`), path.join(agentsDir, `${name}.md`)])
        {
            try { text = fs.readFileSync(file, 'utf8'); break; } catch { text = null; }
        }
        if (text === null) continue;
        out.push({ name, chars: descriptionLength(text) });
    }
    return out;
}

// THE FLOOR the stack adds to every message: the description of each model-invocable
// skill they carry (a `disable-model-invocation` skill's is not in context - 'Control who invokes a
// skill', code.claude.com/docs/en/skills) and of each seat not denied (spike S3: a denied seat
// leaves the Agent listing). Status reports it; before this the seats were not counted at all.
export function floor({ plugins = [], deny = [], skillsDir = null, agentsDir = null, overrides = {} }: { plugins?: unknown[] | undefined; deny?: unknown; skillsDir?: string | null | undefined; agentsDir?: string | null | undefined; overrides?: Record<string, unknown> | undefined } = {}): Floor
{
    const place = placement();
    const named = entryNames(plugins).filter(Boolean);
    const entries = named.filter((n) => place.plugins[n]).sort();
    const carried = itemsOf(entries, { placement: place });
    // The EXACT spelling Claude Code matches - the seat under its home entry. A deny left under an
    // entry the seat has since moved out of hides nothing until the next install rewrites it.
    const homes = agentHomes(place);
    const specs = new Set(Array.isArray(deny) ? deny.map(String) : []);
    const denied = new Set(carried.agents.filter((a) => specs.has(denySpec(a, homes.get(a) || CORE))));
    const skills = carried.skills.filter((s) => !isManualOnly(s));
    const copies = copiedSkills(skillsDir, overrides);
    const seats = carried.agents.filter((a) => !denied.has(a));
    const seatCopies = copiedSeats(agentsDir);
    const sum = (kind: 'skill' | 'agent', names: string[]) => names.reduce((n, name) => n + descriptionChars(kind, name), 0);
    // `skipped`: the entries this count does not cover - the MCP entries, and any other plugin. The
    // caller counts them as any other plugin; a name dropped here without a word is how a floor
    // under-reports. The core's hooks ride it, and their SessionStart injections are text a script
    // cannot size ahead - the caller counts those as the core's hooks, not here.
    const out: Floor = {
        entries,
        skipped: named.filter((n) => !place.plugins[n]).sort(),
        skills: { count: skills.length + copies.length, chars: sum('skill', skills) + copies.reduce((n, c) => n + c.chars, 0) },
        agents: { count: seats.length + seatCopies.length, denied: carried.agents.filter((a) => denied.has(a)), chars: sum('agent', seats) + seatCopies.reduce((n, c) => n + c.chars, 0) },
        chars: 0,
    };
    out.chars = out.skills.chars + out.agents.chars;
    return out;
}
