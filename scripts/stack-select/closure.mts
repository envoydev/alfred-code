// The dependency closure of a selection, and what follows from it: unknown names, dependents and orphans. Pure.
import { LOCKED_HOOKS } from '../install/selection-constants.mts';
import type { Category, Closure, Graph, Layer, Orphan, Picks, Selection, SkillNode, Unknown } from './types.mts';

// Expand raw = { skills?, agents?, rules?, mcps?, plugins?, hooks? } into the
// dependency-complete set. Edges (skills never pull skills): rule -> skill/agent,
// agent -> skill/agent (to fixpoint), then every kept skill/agent/rule -> its
// mcps/plugins, then every kept server -> the skill it brings. raw.mcps/raw.plugins are direct picks kept as-is - that is how a
// user-added MCP or plugin beyond the closure survives a re-run. raw.hooks are
// pure leaf picks: nothing pulls a hook and a hook pulls nothing.
export function computeClosure(graph: Graph, raw: Picks): Closure
{
    const skills = new Set(Array.isArray(raw.skills) ? raw.skills : []);
    const agents = new Set(Array.isArray(raw.agents) ? raw.agents : []);
    const rules = new Set(Array.isArray(raw.rules) ? raw.rules : []);
    const reasons: Record<string, string> = {};
    const note = (name: string, why: string) => { if (!reasons[name]) reasons[name] = why; };

    for (const r of rules)
    {
        const node = graph.rules[r];
        if (!node) continue;
        for (const s of node.skills) if (!skills.has(s)) { skills.add(s); note(s, `required by rule ${r}`); }
        for (const a of node.agents) if (!agents.has(a)) { agents.add(a); note(a, `required by rule ${r}`); }
    }

    const queue = [...agents];
    while (queue.length)
    {
        const a = queue.shift() as string;
        const node = graph.agents[a];
        if (!node) continue;
        for (const s of node.skills) if (!skills.has(s)) { skills.add(s); note(s, `required by agent ${a}`); }
        for (const a2 of node.agents) if (!agents.has(a2)) { agents.add(a2); note(a2, `required by agent ${a}`); queue.push(a2); }
    }

    const mcps = new Set(Array.isArray(raw.mcps) ? raw.mcps : []);
    const plugins = new Set(Array.isArray(raw.plugins) ? raw.plugins : []);
    const hooks = new Set(Array.isArray(raw.hooks) ? raw.hooks : []);
    const pull = (node: SkillNode | undefined, why: string) =>
    {
        if (!node) return;
        for (const m of node.mcps) if (!mcps.has(m)) { mcps.add(m); note(m, why); }
        for (const p of node.plugins) if (!plugins.has(p)) { plugins.add(p); note(p, why); }
    };
    for (const s of skills) pull(graph.skills[s], `required by skill ${s}`);
    for (const a of agents) pull(graph.agents[a], `required by agent ${a}`);
    for (const r of rules) pull(graph.rules[r], `required by rule ${r}`);
    // A server brings the skill that teaches it (the graph's `mcps` block): the desktop servers bring
    // desktop-automation, so the skill arrives wherever either one does. What it brings pulls its own
    // servers and plugins in turn, to a fixpoint.
    for (let grew = true; grew;)
    {
        grew = false;
        for (const m of [...mcps])
            for (const s of ((graph.mcps || {})[m] || {}).skills || [])
            {
                if (skills.has(s)) continue;
                skills.add(s);
                note(s, `required by mcp ${m}`);
                pull(graph.skills[s], `required by skill ${s}`);
                grew = true;
            }
    }

    const sort = (set: Set<string>): string[] => [...set].sort();
    return { skills: sort(skills), agents: sort(agents), rules: sort(rules), mcps: sort(mcps), plugins: sort(plugins), hooks: sort(hooks), reasons };
}

// Selection names the graph does not know: an item this release retired or renamed
// upstream (or a typo). Reported and EXCLUDED before the closure - an unknown name can
// never install, so passing it through only trades one clear `unknown:` line for a
// per-file failure storm in the installer.
export function findUnknownNames(graph: Graph, raw: Picks): Unknown[]
{
    const unknown: Unknown[] = [];
    const check = (names: string[] | undefined, known: Set<string>, category: Category) =>
    {
        for (const n of Array.isArray(names) ? names : [])
        {
            if (!known.has(n)) unknown.push({ category, name: n });
        }
    };
    check(raw.skills, new Set(Object.keys(graph.skills)), 'skill');
    check(raw.agents, new Set(Object.keys(graph.agents)), 'agent');
    check(raw.rules, new Set(Object.keys(graph.rules)), 'rule');
    check(raw.mcps, new Set(graph.catalog.mcps), 'mcp');
    check(raw.plugins, new Set(graph.catalog.plugins), 'plugin');
    check(raw.hooks, new Set(graph.catalog.hooks || []), 'hook');
    return unknown;
}

export function dropUnknownNames(raw: Picks, unknown: Unknown[]): Picks
{
    const byCat: Record<Category, Set<string>> = { skill: new Set(), agent: new Set(), rule: new Set(), mcp: new Set(), plugin: new Set(), hook: new Set() };
    for (const u of unknown) byCat[u.category].add(u.name);
    const drop = (list: string[] | undefined, cat: Category) => (Array.isArray(list) ? list.filter(n => !byCat[cat].has(n)) : list);
    return { ...raw, skills: drop(raw.skills, 'skill'), agents: drop(raw.agents, 'agent'), rules: drop(raw.rules, 'rule'), mcps: drop(raw.mcps, 'mcp'), plugins: drop(raw.plugins, 'plugin'), hooks: drop(raw.hooks, 'hook') };
}

// Which category a closed-selection name belongs to - for tagging output lines.
export function categoryOf(closure: Partial<Closure>, name: string): string
{
    if ((closure.skills || []).includes(name)) return 'skill';
    if ((closure.agents || []).includes(name)) return 'agent';
    if ((closure.rules || []).includes(name)) return 'rule';
    if ((closure.mcps || []).includes(name)) return 'mcp';
    if ((closure.plugins || []).includes(name)) return 'plugin';
    if ((closure.hooks || []).includes(name)) return 'hook';
    return 'item';
}

// The picks plus the always-on rules and skills, which ride every install whatever raw.json holds - the walk keeps
// locked rows out of it, so a closure over raw alone reads what the baseline requires as unrequired (the 2026-10-28
// fix run: a root install emitted without its baseline, and a FRESH table offered docs-as-code as a free pick).
export function withAlways(raw: Selection, always: Record<string, string[] | undefined> | null | undefined): Selection
{
    const join = (k: string) => [...new Set([...(Array.isArray(raw[k]) ? raw[k] : []), ...(always && Array.isArray(always[k]) ? always[k] : [])])];
    const hooks = Array.isArray(raw.hooks) && raw.hooks.length ? [...new Set([...raw.hooks, ...LOCKED_HOOKS])] : raw.hooks;   // unanswered stays so
    return { ...raw, rules: join('rules'), skills: join('skills'), hooks };
}

// The inverse cascade: everything in the remaining selection that (transitively)
// requires <name> - the rules/agents (and, for mcps/plugins, skills; for a skill, the
// servers that bring it) whose own closure reaches it. Dropping a locked item honestly means dropping these too;
// the configure flow presents them for a consent-drop instead of a flat refusal.
export function findDependents(graph: Graph, remaining: Picks, category: Layer, name: string): { category: Category; name: string }[]
{
    const reaches = (raw: Picks) => (computeClosure(graph, raw)[category] || []).includes(name);
    const deps: { category: Category; name: string }[] = [];
    for (const r of remaining.rules || []) if (reaches({ rules: [r] })) deps.push({ category: 'rule', name: r });
    for (const a of remaining.agents || []) if (reaches({ agents: [a] })) deps.push({ category: 'agent', name: a });
    if (category === 'mcps' || category === 'plugins')
    {
        for (const s of remaining.skills || []) if (reaches({ skills: [s] })) deps.push({ category: 'skill', name: s });
    }
    if (category === 'skills')
    {
        for (const m of remaining.mcps || []) if (reaches({ mcps: [m] })) deps.push({ category: 'mcp', name: m });
    }

    return deps;
}

// The configure skill's cascade: given the REMAINING selection (after drops) and
// the DROPPED items, list what the drops pulled in that nothing remaining still
// needs - the orphans the user may want to drop too. One pass covers the whole
// transitive cascade: computeClosure of the dropped set already reaches every
// downstream dependency, and re-closing the remaining set (with the candidates
// taken out of its direct picks) re-adds exactly what is still required.
export function findOrphans(graph: Graph, remaining: Picks, dropped: Picks): Orphan[]
{
    const cats: Layer[] = ['skills', 'agents', 'rules', 'mcps', 'plugins', 'hooks'];
    const asSet = (obj: Picks, cat: Layer) => new Set(Array.isArray(obj[cat]) ? obj[cat] : []);
    const dropClosure = computeClosure(graph, dropped);

    const candidates = {} as Record<Layer, string[]>;
    for (const c of cats)
    {
        const rem = asSet(remaining, c);
        const drp = asSet(dropped, c);
        candidates[c] = (dropClosure[c] || []).filter(n => rem.has(n) && !drp.has(n));
    }

    const trimmed = {} as Record<Layer, string[]>;
    for (const c of cats) trimmed[c] = [...asSet(remaining, c)].filter(n => !candidates[c].includes(n));
    const still = computeClosure(graph, trimmed);

    const orphans: Orphan[] = [];
    for (const c of cats)
    {
        const stillSet = new Set(still[c] || []);
        for (const n of candidates[c])
        {
            if (stillSet.has(n)) continue;
            orphans.push({ category: c.slice(0, -1), name: n, why: dropClosure.reasons[n] || 'required only by the dropped items' });
        }
    }
    return orphans;
}
