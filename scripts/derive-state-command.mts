#!/usr/bin/env node
// THE ONE DERIVATION - what a selection means for a project, decided once.
//
//   node scripts/derive-state.js --selection <file> [--source <dir>] [--marketplace <name>] [--root <project>] [--scope <scope>]
//   node scripts/derive-state.js --floor --plugins <enabled entries, csv> [--skills-dir <.claude/skills>] [--agents-dir <.claude/agents>] [--settings <file>]...
//
// Before this script, four readers answered the same question in their own words: the three guided
// walks described what the install would write, and the seed computed it again in code. That is how
// a route change reaches three of them and not the fourth. Every one of them now runs this and
// REPORTS its output, so a disagreement is a diff of one JSON object rather than an argument
// between two prose paragraphs.
//
// It owns no engine of its own. The closure is `stack-select.js`, the placement is
// `selection-plugins.js`, and this script is the third thing they never covered: what the project
// carries that it did NOT pick, and what can be switched off about it.
//
// Three rules, one per surface, each measured:
//
//   - AGENTS are copies too. Spike S3 measured the lever a seat had while it rode the core:
//     `permissions.deny: ["Agent(<plugin>:<name>)"]` drops the seat from the listing and its description
//     from the bill, -434 tokens for one seat. No plugin carries a seat now, so a seat the selection did
//     not pick has no copy and no deny is written; the installer only removes the rows an older install
//     left (settings.mts `removeSeatDenies`), read under any stack entry's spelling (`stackSeat`). The
//     docs give the general form as `Agent(AgentName)` ('Agent (subagents)', code.claude.com/docs/en/permissions),
//     the spelling for a project-local seat.
//   - SKILLS are copies. From 2.1.0 no plugin carries a skill, so every picked skill is copied into
//     the project, and a copy is droppable: deleted by a drop, or switched per project through
//     `skillOverrides`. (A plugin skill had no lever at all - spike S2 moved 0 tokens.)
//   - HOOKS are switched off by NAME, against the whole shipped catalog, because the core carries
//     every one whatever the project picked (`ALFRED_CODE_HOOKS_OFF`, Phase 2; the core since 2.0.0).
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { itemsOf } from './selection-plugins-command.mts';
import { descriptionChars, CORE, placement } from './plugin-placement.mts';
import type { PluginItems } from './plugin-placement.mts';
import { REPO, agentHomes, denySpec, deriveState } from './derive-state/derive.mts';
import { effectiveLists, planLines } from './install/workspace.mts';
import type { PlanOut } from './install/workspace.mts';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { committedRoutesAt, ledgerEnvOf, corePluginOn } from './install/plugins-command.mts';
import type { RouteFlags as Routes } from './install/plugins-command.mts';
import { BRAND, stampFile as stampIn } from './install/brand.mts';
export { REPO, agentHomes, classifyNew, denySpec, deriveState, homeOf, readInstalled, splitPick, stackSeat, stampCarried } from './derive-state/derive.mts';
export type { Added, Copied, ItemKind, Kind, Place, Row } from './derive-state/derive.mts';

const ENTRY_FILE = fileURLToPath(new URL('./derive-state.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
// A SKILL.md or seat file's frontmatter block, and the length of the description it lists.
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const DESCRIPTION_LINE = /^description:\s*(.*)$/m;
const frontmatterOf = (text: unknown): string => (FRONTMATTER.exec(String(text)) || [])[1] || '';
const descriptionLength = (frontmatter: string): number => ((DESCRIPTION_LINE.exec(frontmatter) || [])[1] || '').length;
export type { PluginItems };
export type DerivedRoutes = { hooks: boolean; skills: boolean };
export type Floor = { entries: string[]; skipped: string[]; skills: { count: number; chars: number }; agents: { count: number; denied: string[]; chars: number }; chars: number };
export type Inventory = Record<string, (string | { name: string })[] | undefined>;

// What of a derived state this run may WRITE. A walk's selection answers both surfaces; a read-back
// answers only what it found evidence of (`answered`), so a failed `claude plugin list` writes
// nothing instead of switching every hook off. The off-lists exist only on the routes
// that load through a plugin: on the copy routes absence from disk is the off-state.
// `wired` / `shipped`: the hook names this run copies and wires, and every hook the release ships -
// the installer passes both on the hooks copy route.
export function writable(state: ReturnType<typeof deriveState> | null | undefined, { routes = {}, answered = { hooks: true, agents: true }, wired = null, shipped = [] }: { routes?: Routes | undefined; answered?: { hooks?: boolean; agents?: boolean } | undefined; wired?: string[] | null | undefined; shipped?: string[] | undefined } = {})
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

// THE FLOOR the stack adds to every message: the description of each model-invocable
// skill they carry (a `disable-model-invocation` skill's is not in context - 'Control who invokes a
// skill', code.claude.com/docs/en/skills) and of each seat not denied (spike S3: a denied seat
// leaves the Agent listing). Status reports it; before this the seats were not counted at all.
// Read from the FRONTMATTER only: a body line or a code fence showing the key is not the flag.
export const manualOnlyText = (text: unknown): boolean => /^disable-model-invocation:\s*true\s*$/m.test(frontmatterOf(text));
const manualOnly = (skill: string): boolean =>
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
function copiedSkills(skillsDir: string | null | undefined, overrides: Record<string, unknown> = {}): { name: string; chars: number }[]
{
    if (!skillsDir) return [];
    let graph: Record<string, unknown> = {};
    try { graph = JSON.parse(fs.readFileSync(path.join(REPO, 'meta', 'stack-graph.json'), 'utf8')).skills || {}; } catch { graph = {}; }
    let dirs: string[] = [];
    try { dirs = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name); } catch { dirs = []; }
    const out: { name: string; chars: number }[] = [];
    for (const name of dirs.filter((n) => Object.hasOwn(graph, n)).sort())
    {
        let text: string;
        try { text = fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
        const mode = overrides && typeof overrides === 'object' && typeof overrides[name] === 'string' ? overrides[name] : 'on';
        if (mode !== 'on' || manualOnlyText(text)) continue;
        out.push({ name, chars: descriptionLength(frontmatterOf(text)) });
    }
    return out;
}

// The project's own seat COPIES - `agentsDir`, the project's `.claude/agents`: a folder `<name>/<name>.md` (a link to one too) or
// an older flat `<name>.md`, named for a seat the stack ships. Every one lists its description in the dispatcher's roster, read from
// the copy's frontmatter. The core carries no seat, so these are the whole seat bill.
function copiedSeats(agentsDir: string | null | undefined): { name: string; chars: number }[]
{
    if (!agentsDir) return [];
    let graph: Record<string, unknown> = {};
    try { graph = JSON.parse(fs.readFileSync(path.join(REPO, 'meta', 'stack-graph.json'), 'utf8')).agents || {}; } catch { graph = {}; }
    const out: { name: string; chars: number }[] = [];
    for (const name of Object.keys(graph).sort())
    {
        let text: string | null = null;
        for (const file of [path.join(agentsDir, name, `${name}.md`), path.join(agentsDir, `${name}.md`)])
        {
            try { text = fs.readFileSync(file, 'utf8'); break; } catch { text = null; }
        }
        if (text === null) continue;
        out.push({ name, chars: descriptionLength(frontmatterOf(text)) });
    }
    return out;
}

export function floor({ plugins = [], deny = [], skillsDir = null, agentsDir = null, overrides = {} }: { plugins?: unknown[] | undefined; deny?: unknown; skillsDir?: string | null | undefined; agentsDir?: string | null | undefined; overrides?: Record<string, unknown> | undefined } = {}): Floor
{
    const place = placement();
    const named = [...new Set(plugins.map((p) => String(p).split('@')[0] as string).filter(Boolean))];
    const entries = named.filter((n) => place.plugins[n]).sort();
    const carried = itemsOf(entries, { placement: place });
    // The EXACT spelling Claude Code matches - the seat under its home entry. A deny left under an
    // entry the seat has since moved out of hides nothing until the next install rewrites it.
    const homes = agentHomes(place);
    const specs = new Set(Array.isArray(deny) ? deny.map(String) : []);
    const denied = new Set(carried.agents.filter((a) => specs.has(denySpec(a, homes.get(a) || CORE))));
    const skills = carried.skills.filter((s) => !manualOnly(s));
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

// F18: a child's preview over what it gets, not only what it picked - the parent plan's lines (less the child's ignores)
// the selection lacks are added, so an inherited seat reads on and an inherited hook wired. A hook line added retires
// the selection's `hook none`.
export function inheritedSelection(selectionText: string, plan: PlanOut, ignores: { category: string; name: string }[]): string
{
    const lines = selectionText.split('\n').map((l) => l.trim()).filter(Boolean);
    const have = new Set(lines);
    const added = effectiveLists({ parentLines: planLines(plan), ignores, own: [] }).filter((l) => !have.has(l));
    const kept = added.some((l) => l.startsWith('hook ')) ? lines.filter((l) => l !== 'hook none') : lines;
    return [...kept, ...added].join('\n');
}

function main(argv: string[]): number
{
    const arg = (flag: string): string | null | undefined => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
    if (argv.includes('--floor'))
    {
        // Every --settings file counts: deny rules merge across the account, project and local
        // scopes, so a seat switched off in any of them is off. An unreadable file denies nothing.
        // `skillOverrides` the same way, a later file over an earlier one - pass them account, project,
        // local, the order Claude Code ranks them.
        const deny: unknown[] = [];
        const overrides: Record<string, unknown> = {};
        argv.forEach((a, i) =>
        {
            if (a !== '--settings' || !argv[i + 1]) return;
            let stored: { permissions?: { deny?: unknown }; skillOverrides?: unknown } = {};
            try { stored = JSON.parse(fs.readFileSync(argv[i + 1] as string, 'utf8')); } catch { stored = {}; }
            if (stored && stored.permissions && Array.isArray(stored.permissions.deny)) deny.push(...stored.permissions.deny);
            if (stored && stored.skillOverrides && typeof stored.skillOverrides === 'object' && !Array.isArray(stored.skillOverrides)) Object.assign(overrides, stored.skillOverrides);
        });
        const plugins = String(arg('--plugins') || '').split(',').map((p) => p.trim()).filter(Boolean);
        const skillsDir = arg('--skills-dir') ? path.resolve(arg('--skills-dir') as string) : null;
        // The seat copies sit beside the skill copies unless `--agents-dir` says otherwise.
        const agentsDir = arg('--agents-dir') ? path.resolve(arg('--agents-dir') as string) : skillsDir ? path.join(path.dirname(skillsDir), 'agents') : null;
        console.log(JSON.stringify(floor({ plugins, deny, skillsDir, agentsDir, overrides }), null, 2));
        return 0;
    }
    const selection = arg('--selection');
    if (!selection)
    {
        console.error('usage: derive-state.js --selection <file> [--source <dir>] [--marketplace <name>] [--root <project>] [--scope project|user|local] [--inherited <parent plan json> [--ignores <file>]]\n       derive-state.js --floor --plugins <enabled entries, csv> [--skills-dir <.claude/skills>] [--agents-dir <.claude/agents>] [--settings <settings.json>]...\n       derive-state.js --delta --installed <inventory.json> --selection <file> [--picked <walk file>]');
        return 1;
    }
    if (argv.includes('--delta'))
    {
        // One line per change, `add <line>` / `drop <line>`, each passed on as --add / --drop.
        const installedFile = arg('--installed');
        if (!installedFile) { console.error('derive-state: --delta needs --installed <inventory.json>'); return 1; }
        const installed = JSON.parse(fs.readFileSync(path.resolve(installedFile), 'utf8'));
        const pickedFile = arg('--picked');
        const { add, drop, keptOff, keepParked } = delta({
            installed, selectionText: fs.readFileSync(path.resolve(selection), 'utf8'),
            picked: pickedFile ? JSON.parse(fs.readFileSync(path.resolve(pickedFile), 'utf8')) : null,
        });
        // `none` is the walk's no-op verdict: nothing to add or drop. The other two kinds are what
        // the run leaves off, printed either way.
        const lines = [...add.map((l) => `add ${l}`), ...drop.map((l) => `drop ${l}`)];
        console.log([...(lines.length ? lines : ['none']), ...keptOff.map((l) => `kept-off ${l}`), ...keepParked.map((l) => `keep-parked ${l}`)].join('\n'));
        return 0;
    }
    // --inherited <parent plan json> [--ignores <file>]: a joined child's preview (F18). An unreadable plan is an error -
    // a preview missing what the child inherits is the misreport this flag exists to stop.
    const inheritedFile = arg('--inherited');
    let selectionText: string | undefined;
    if (inheritedFile)
    {
        let plan: PlanOut;
        try { plan = JSON.parse(fs.readFileSync(path.resolve(inheritedFile), 'utf8')); }
        catch (err) { console.error(`derive-state: --inherited ${inheritedFile} - ${err instanceof Error && 'code' in err && err.code === 'ENOENT' ? 'not found' : 'does not parse'}`); return 1; }
        let ignoreText = '';
        try { ignoreText = arg('--ignores') ? fs.readFileSync(path.resolve(arg('--ignores') as string), 'utf8') : ''; } catch { ignoreText = ''; }
        const ignores = ignoreText.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 2).map(([category, name]) => ({ category: category as string, name: name as string }));
        selectionText = inheritedSelection(fs.readFileSync(path.resolve(selection), 'utf8'), plan, ignores);
    }
    const source = arg('--source');
    const state = deriveState({
        selection: path.resolve(selection),
        selectionText,
        sourceDir: source ? path.resolve(source) : REPO,
        marketplace: arg('--marketplace') || BRAND.marketplace,
    });
    // What THIS environment's routes write, by the installer's own rule - so a walk reporting the
    // derivation before the install reports the copy routes as writing no off-state. N6: read the way the
    // installer reads them (C5) - a switch only settings.local.json holds yields to settings.json at
    // project and user scope - from the project `--root` names (the cwd by default) at `--scope`.
    const routeDir = path.join(path.resolve(arg('--root') || '.'), '.claude');
    const { hooks, skills } = committedRoutesAt({ env: process.env, claudeDir: routeDir, scope: arg('--scope') || 'project', ledgerEnv: ledgerEnvOf(stampIn(routeDir).read) });
    const routes = { hooks, skills };
    console.log(JSON.stringify({ ...state, routes, written: writable(state, { routes }) }, null, 2));
    return 0;
}

if (IS_MAIN) Promise.resolve().then(() =>
{
    blockingStdio();
    try { process.exit(main(process.argv.slice(2))); }
    catch (err) { console.error(err instanceof Error ? err.message || String(err) : String(err)); process.exit(1); }
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });

// configure and validate walk from the read-back inventory to a closed selection; what differs is
// what they APPLY, as the --add / --drop lines `update --installed-only` takes - never a whole
// --selection, which on the plugin route rebuilds the install from what is on disk. Hooks read as
// the installer reads them: no hook line at all means that layer was never answered, `hook none`
// means every hook off.
//
// What the user switched off stays off unless the walk PICKED it (`picked`, the walk's own running
// file in the inventory's shape): a seat denied, an item of a parked retired entry (`left_out`) or a parked
// catalog plugin (`parked_plugins`) that the closure merely re-requires is `keptOff`, never an add.
// And the read-back enables a parked catalog plugin like any other it finds, so every one the walk
// did not pick is `keepParked` - passed as a --drop whenever the installer runs, but no reason on
// its own to run it.
export function delta({ installed = {}, selectionText, picked = null }: { installed?: Inventory | undefined; selectionText: unknown; picked?: Inventory | null | undefined }): { add: string[]; drop: string[]; keptOff: string[]; keepParked: string[] }
{
    const want = new Set(String(selectionText).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    const hooksAnswered = [...want].some((l) => l.startsWith('hook '));
    const layers = { skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };
    const nameOf = (e: string | { name: string }): string => (e && typeof e === 'object' ? e.name : String(e));
    const chose = new Set<string>();
    for (const [layer, cat] of Object.entries(layers))
        for (const e of (picked && picked[layer]) || []) chose.add(`${cat} ${nameOf(e)}`);
    const off = new Set([...(installed.left_out || []), ...(installed.parked_plugins || []).map((n) => `plugin ${n}`)]);
    const add: string[] = [];
    const drop: string[] = [];
    const keptOff: string[] = [];
    for (const [layer, cat] of Object.entries(layers))
    {
        const have = new Set((installed[layer] || []).map(nameOf));
        for (const line of want)
        {
            if (!line.startsWith(`${cat} `) || line === 'hook none' || have.has(line.slice(cat.length + 1))) continue;
            (off.has(line) && !chose.has(line) ? keptOff : add).push(line);
        }
        if (layer === 'hooks' && !hooksAnswered) continue;
        for (const name of have) if (!want.has(`${cat} ${name}`)) drop.push(`${cat} ${name}`);
    }
    const keepParked = (installed.parked_plugins || []).map((n) => `plugin ${n}`).filter((l) => !chose.has(l));
    return { add, drop, keptOff, keepParked };
}
