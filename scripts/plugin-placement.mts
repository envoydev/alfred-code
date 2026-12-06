// Where every skill and agent lives. Placement is COMPUTED from meta/stack-graph.json, never
// hand-written, so `stack/` stays the one home per piece and a new skill or seat lands by the same
// rule as every other.
//
// The rule, whole (seats left the core after 3.17):
//   1. Every SEAT is LIBRARY: a folder the installer copies into the project's store per pick and links
//      from `.claude/agents`, like a skill. The core carries no seat, so a seat the selection did not
//      pick has no copy and no listing, and the installer writes no `Agent(...)` deny row for one.
//      Through 3.17 every seat rode the core and an unpicked one was switched off by
//      `permissions.deny: ["Agent(alfred-code:<seat>)"]` (spike S3: -434 tokens); `formerSeats` below is
//      that placement, read only to bring such an install across.
//   2. Every SKILL is LIBRARY: shipped in this repo, listed by no marketplace entry, copied into a
//      project per pick by the installer.
//
// Why skills are never plugin items: a plugin skill is LOCKED on. Claude Code resolves a plugin
// skill's `skillOverrides` value to 'on' before any setting is read, and a `Skill(...)` deny removes
// nothing from the listing - both measured in the 2026-09-24 library test on 2.1.281. A project COPY
// can be switched off - deleted, set to 'off' / 'name-only' in `skillOverrides`, or hidden by a
// `paths:` line until a matching file is touched. A seat's lever was the deny list, which let it ride the
// plugin through 3.17; it is a library copy now like a skill, so an unpicked seat has no copy at all, and a seat's
// bare `skills:` preload resolves the project copy (plugin-migration evidence S6). Before 2.1.0 the core carried
// the always closure instead (`formerCore` below), and every other seat was a library copy too.
import fs from 'node:fs';
import path from 'node:path';
import { computeClosure } from './stack-select-command.mts';
import type { Graph } from './stack-select-command.mts';

const REPO = path.resolve(import.meta.dirname, '..');
export const CORE = 'alfred-code';
export const LIBRARY = 'library';

export type Selection = { skills: string[]; agents: string[]; rules: string[]; mcps: string[]; plugins: string[]; hooks: string[] };
export type { Graph };
export type Recs = { always: Partial<Selection>; stacks: Record<string, Partial<Selection>> };
export type PlacementOptions = { graph?: unknown; recs?: unknown };
export type PluginItems = { skills: string[]; agents: string[]; dependencies: string[] };

export function readJson(rel: string): unknown
{
    return JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));
}

export function mergeSelections(...selections: Partial<Selection>[]): Selection
{
    const out: Selection = { skills: [], agents: [], rules: [], mcps: [], plugins: [], hooks: [] };
    for (const sel of selections)
        for (const key of Object.keys(out) as (keyof Selection)[]) out[key] = out[key].concat(sel[key] || []);
    for (const key of Object.keys(out) as (keyof Selection)[]) out[key] = [...new Set(out[key])];
    return out;
}

// One description line is what an item costs on every message of every session that carries it.
export function descriptionChars(kind: string, name: string): number
{
    const file = kind === 'skill'
        ? path.join(REPO, 'stack/skills', name, 'SKILL.md')
        : path.join(REPO, 'stack/agents', name + '.md');
    const m = fs.readFileSync(file, 'utf8').match(/^description:\s*(.*)$/m);
    return m ? (m[1] as string).length : 0;
}

export function placement(options: PlacementOptions = {}): { plugins: { 'alfred-code': PluginItems } & Record<string, PluginItems>; library: { skills: string[]; agents: string[] }; stacks: string[] }
{
    const graph = (options.graph || readJson('meta/stack-graph.json')) as Graph;
    const recs = (options.recs || readJson('meta/recommendations.json')) as Recs;
    const stacks = Object.keys(recs.stacks);
    const plugins: { 'alfred-code': PluginItems } & Record<string, PluginItems> = { [CORE]: { skills: [], agents: [], dependencies: [] } };
    const library = { skills: Object.keys(graph.skills).sort(), agents: Object.keys(graph.agents).sort() };
    return { plugins, library, stacks };
}

// Every seat the release ships. Before 3.18 the core carried all of them (the stamp's `seats-route: plugin`), which is how a
// plugin-route install is read back: the seats that ran are these minus the denied.
export function formerSeats(options: PlacementOptions = {}): string[]
{
    const graph = (options.graph || readJson('meta/stack-graph.json')) as Graph;
    return Object.keys(graph.agents).sort();
}

// The current always closure, a superset of what 2.0.x carried (harmless while the always skills stay
// locked, so update adopts them). A 2.0.x install was written under that placement - its read-back goes
// by it until its first 2.1 update stamps `seats-route:` - and the 1.x alias keeps listing it, so a
// straggler still on that id keeps its habit skills until it updates.
export function formerCore(options: PlacementOptions = {}): { skills: string[]; agents: string[] }
{
    const graph = (options.graph || readJson('meta/stack-graph.json')) as Graph;
    const recs = (options.recs || readJson('meta/recommendations.json')) as Recs;
    const closed = computeClosure(graph, recs.always);
    return { skills: [...closed.skills].sort(), agents: [...closed.agents].sort() };
}

// What a project pays: the core plus its stacks' library closure, each item counted once - which
// is per-item selection by construction, so `costOf` and `costToday` agree for every combination.
export function costOf(place: unknown, stacks: string[], options: PlacementOptions = {}): { plugins: string[]; chars: number; skills: number; agents: number }
{
    const today = costToday(stacks, options);
    return { ...today, plugins: [CORE] };
}

// What the same project pays TODAY: per-item selection, no plugin anywhere.
export function costToday(stacks: string[], options: PlacementOptions = {}): { chars: number; skills: number; agents: number }
{
    const graph = (options.graph || readJson('meta/stack-graph.json')) as Graph;
    const recs = (options.recs || readJson('meta/recommendations.json')) as Recs;
    const closed = computeClosure(graph, mergeSelections(recs.always, ...[...new Set(stacks)].map(s => recs.stacks[s] || {})));
    let chars = 0;
    for (const s of closed.skills) chars += descriptionChars('skill', s);
    for (const a of closed.agents) chars += descriptionChars('agent', a);
    return { chars, skills: closed.skills.length, agents: closed.agents.length };
}

// The plugins a release took out of the stack, each with the marketplace it came from when that is
// not the stack's own and the line that adds its server back (meta/retired-plugins.json). Unreadable
// reads as nothing retiring.
export function readRetiredPlugins(repo: string = REPO): Record<string, string>[]
{
    try { return JSON.parse(fs.readFileSync(path.join(repo, 'meta/retired-plugins.json'), 'utf8')).plugins || []; }
    catch { return []; }
}
