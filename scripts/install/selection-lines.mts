// Selection lines: parse, apply, add, close and drop.
import { homeOf, stackSeat } from '../derive-state-command.mts';
import type { ItemKind } from '../derive-state-command.mts';
import { placement } from '../plugin-placement.mts';
import { computeClosure, findUnknownNames, dropUnknownNames, categoryOf } from '../stack-select-command.mts';
import type { Logger } from './plugins-command.mts';
import type { Layer, Picks as Lists, Graph, GraphNode } from '../stack-select-command.mts';
import type { FullLists, ClosureLayer } from './selection-types.mts';

export const nameOfSkill = (entry: unknown): string => String(entry).split('|').pop() as string;
export const nameOfMcp = (entry: unknown): string => String(entry).split('|')[0] as string;
export const nameOfPlugin = (entry: unknown): string => String(entry).split('@')[0] as string;
export const nameOfFile = (entry: unknown): string => (String(entry).split('::')[0] as string).replace(/\.(md|js)$/, '');
// `text` as a RegExp source that matches it literally.
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const CATEGORY = {
    skills: { line: 'skill', name: nameOfSkill },
    plugins: { line: 'plugin', name: nameOfPlugin },
    mcps: { line: 'mcp', name: nameOfMcp },
    agents: { line: 'agent', name: nameOfFile },
    rules: { line: 'rule', name: nameOfFile },
    hooks: { line: 'hook', name: nameOfFile },
};

// '#' comments and blank lines ignored, exactly as the shell's grep -qxF sees them.
export function parseSelection(text: unknown): Set<string>
{
    const picked = new Set<string>();
    for (const raw of String(text).split('\n'))
    {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        picked.add(line);
    }
    return picked;
}

// Keep only the entries the selection names. HOOKS are the special case: no `hook` line at all
// means the file predates the hooks layer, and every hook stays.
// Workspace stage 4c: the rule loader and the config guard ride every selection that names hooks - no pick leaves them out.
export const LOCKED_HOOKS = ['rules-session', 'guard-config-protection'];
export function applySelection(lists: Lists, picked: Set<string>): FullLists
{
    const hasHooks = [...picked].some((l) => l.startsWith('hook '));
    const out = {} as FullLists;
    for (const [key, { line, name }] of Object.entries(CATEGORY) as [Layer, { line: string; name: (entry: unknown) => string }][])
    {
        const entries = lists[key] || [];
        if (key === 'hooks' && !hasHooks) { out.hooks = [...entries]; continue; }
        out[key] = entries.filter((entry) => picked.has(`${line} ${name(entry)}`) || (key === 'hooks' && LOCKED_HOOKS.includes(name(entry))));
    }
    return out;
}

// The dry run. One hook wired on two tools is ONE hook in the plan.
export function renderPlan(lists: Lists): string[]
{
    const seen = new Set<string>();
    const hooks = (lists.hooks || []).map(nameOfFile).filter((n) => !seen.has(n) && seen.add(n));
    return [
        `plan skills: ${(lists.skills || []).map(nameOfSkill).join(' ')}`,
        `plan plugins: ${(lists.plugins || []).map(nameOfPlugin).join(' ')}`,
        `plan mcps: ${(lists.mcps || []).map(nameOfMcp).join(' ')}`,
        `plan agents: ${(lists.agents || []).map(nameOfFile).join(' ')}`,
        `plan rules: ${(lists.rules || []).map(nameOfFile).join(' ')}`,
        `plan hooks: ${hooks.join(' ')}`,
    ].map((l) => l.replace(/: $/, ':'));
}

// `--add`: the items the user said yes to (update's new-item ask, configure's add), on top of the
// read-back. Duplicates are dropped; each real addition is logged.
export function addLines(lines: string[], add: string[] = [], log: Logger = () => {}): string[]
{
    const out = [...lines];
    for (const line of add) if (!out.includes(line)) { out.push(line); log(`installed-only: adding ${line} - named by --add`); }
    return out;
}

// The read-back CLOSED through the graph, as the frozen twin does: a dependency a new release
// introduced, or one an --add pulls in, arrives with what needs it. `from` is what the user picked;
// hook lines are leaf picks and pass through untouched (`hook none` included), and a name the graph
// does not know - the user's own item - is left where it is.
export function closeLines(lines: string[], { from = [], graph, parked = [], deny = [], log = () => {}, label = 'installed-only' }: { from?: string[] | undefined; graph?: Graph | null | undefined; parked?: string[] | undefined; deny?: unknown; log?: Logger | undefined; label?: string | undefined } = {}): string[]
{
    if (!graph || !graph.catalog) { log(`${label}: closure skipped - no dependency graph in this source`); return [...lines]; }
    const key: Record<string, ClosureLayer> = { skill: 'skills', agent: 'agents', rule: 'rules', mcp: 'mcps', plugin: 'plugins' };
    const raw: Record<ClosureLayer, string[]> = { skills: [], agents: [], rules: [], mcps: [], plugins: [] };
    for (const l of from) { const [cat, ...rest] = String(l).split(' ') as [string, ...string[]]; if (key[cat]) raw[key[cat]].push(rest.join(' ')); }
    const unknown = findUnknownNames(graph, raw);
    const known = unknown.length ? dropUnknownNames(raw, unknown) : raw;
    // The user's own off-state wins over a requirement: a parked entry stays parked and a denied seat
    // stays denied - left out and said so, never switched back on behind them. A left-out item's own
    // requirements go with it: its node is blanked and the closure recomputed until nothing new is
    // left out.
    const place = placement();
    const off = new Set(parked);
    const denied = new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter(Boolean));
    const offReason = (category: string, name: string): string | null =>
    {
        const kind = `${category}s`;
        const home = category === 'skill' || category === 'agent' ? homeOf(place, kind as ItemKind, name) : null;
        if (home && off.has(home)) return `its entry ${home} is parked here`;
        if (category === 'agent' && denied.has(name)) return 'switched off in permissions.deny';
        return null;
    };
    const left = new Map<string, { category: string; why: string; reason: string }>();
    let g = graph;
    let closure = computeClosure(g, known);
    for (;;)
    {
        let grew = false;
        for (const [name, why] of Object.entries(closure.reasons))
        {
            const category = categoryOf(closure, name);
            const reason = offReason(category, name);
            if (reason && !left.has(name)) { left.set(name, { category, why, reason }); grew = true; }
        }
        if (!grew) break;
        const blank = (kind: 'skills' | 'agents', empty: { mcps: string[]; plugins: string[]; skills?: string[]; agents?: string[] }): Record<string, GraphNode> => Object.fromEntries(Object.entries(g[kind]).map(([n, node]) => [n, left.has(n) ? empty : node])) as Record<string, GraphNode>;
        g = { ...g, skills: blank('skills', { mcps: [], plugins: [] }), agents: blank('agents', { skills: [], agents: [], mcps: [], plugins: [] }) };
        closure = computeClosure(g, known);
    }
    const out = [...lines];
    for (const [name, { category, why, reason }] of left)
        if (!out.includes(`${category} ${name}`)) log(`${label}: required: ${category} ${name} - ${why}; left out, ${reason}`);
    for (const [name, why] of Object.entries(closure.reasons))
    {
        const line = `${categoryOf(closure, name)} ${name}`;
        if (left.has(name) || out.includes(line)) continue;
        out.push(line);
        log(`${label}: required: ${line} - ${why}`);
    }
    return out;
}

// E-batch O4: install takes a --selection file as the walk wrote it, already closed - a hand-written partial one was applied
// as given and closed only by the next update's read-back. It is closed here from its own picks, each line it adds said
// once; the walk's own selection gains nothing (computeClosure is what wrote it), so the pass is idempotent.
export function closeSelection(lines: string[], { graph, log = () => {} }: { graph?: Graph | null | undefined; log?: Logger | undefined } = {}): string[]
{
    const picks = lines.map((l) => String(l).trim()).filter((l) => /^(?:skill|agent|rule|mcp|plugin) \S/.test(l));
    if (!graph || !graph.catalog) return [...lines];
    return closeLines(lines, { from: picks, graph, log, label: 'selection' });
}

// `--drop`: the items the user switched off (configure's drop, update carrying a renamed item's
// off-state onto its new name), removed after the closure. Dropping the last hook line keeps the
// hooks answered as `hook none` - no hook line at all would read as 'every hook'.
export function dropLines(lines: string[], drop: string[] = [], log: Logger = () => {}): string[]
{
    const had = lines.some((l) => l.startsWith('hook '));
    const out = lines.filter((l) => { const gone = drop.includes(l); if (gone) log(`installed-only: dropping ${l} - named by --drop`); return !gone; });
    if (had && !out.some((l) => l.startsWith('hook '))) out.push('hook none');
    return out;
}
