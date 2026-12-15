import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';
import type { LeftOut } from '../recs-conditions/types.mts';

const require = createRequire(import.meta.url);

export type Layer = 'skills' | 'agents' | 'rules' | 'hooks' | 'mcps' | 'plugins';
export type Category = 'skill' | 'agent' | 'rule' | 'hook' | 'mcp' | 'plugin';
/** A selection or an inventory: a list of names per layer (a layer may be absent). */
export type Selection = Record<string, string[] | undefined>;
/** The same, read by layer name only. */
export type Picks = { [L in Layer]?: string[] | undefined };
export type EvidenceCatalog = { skills?: Record<string, unknown> | undefined; mcps?: Record<string, unknown> | undefined; plugins?: Record<string, unknown> | undefined };
export type SkillNode = { mcps: string[]; plugins: string[] };
export type GraphNode = SkillNode & { skills: string[]; agents: string[] };
export type Graph = { rules: Record<string, GraphNode>; agents: Record<string, GraphNode>; skills: Record<string, SkillNode>; mcps?: Record<string, { skills?: string[] }> | undefined; catalog: { mcps: string[]; plugins: string[]; hooks?: string[] | undefined; dependencyPlugins?: string[] | undefined } };
export type Closure = { skills: string[]; agents: string[]; rules: string[]; mcps: string[]; plugins: string[]; hooks: string[]; reasons: Record<string, string> };
export type Need = { need: string; how: string; because?: string | undefined };
export type When = { optionIncludes?: [string, string]; mcp?: string; plugin?: string; skillPrefix?: string; option?: string };
export type Prereq = { bin: string; need: string; how: string; severity?: string; init?: boolean; env?: string; when?: When; because?: string };
/** A `manual` plan carries need and how. */
export type ForgeCli = { action: string; need?: string | undefined; how?: string | undefined };
export type Detected = { bins: Record<string, boolean>; envs: Record<string, boolean>; forgeCli?: ForgeCli | null | undefined };
export type Unknown = { category: Category; name: string };
export type Row4 = [string, string, string, string];
export type Orphan = { category: string; name: string; why: string };
export type Recs = { always?: Record<string, string[] | undefined>; general?: (Picks & { notes?: Record<string, Record<string, string> | undefined> | undefined }) | undefined; stacks?: Record<string, Picks> | undefined };
export type TableRow = { n: number; name: string; status: string; why: string; held: boolean };
export type TableOptions = { raw?: Selection | undefined; recs?: Recs | null | undefined; stacks?: string[] | undefined; installed?: Selection | null | undefined; inherited?: Selection | null | undefined; orphans?: Orphan[] | undefined; evidence?: Record<string, Record<string, string> | undefined> | null | undefined; always?: Record<string, string[] | undefined> | undefined; leftOut?: LeftOut[] | undefined };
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

// Phase 1 - always required, a miss is a hard blocker.
export const HARD_PREREQS: Prereq[] = [
    { bin: 'node', need: 'Node.js', how: 'install Node.js (https://nodejs.org)' },
    { bin: 'git', need: 'git', how: 'install git' },
    { bin: 'claude', need: 'Claude Code CLI', how: 'install Claude Code (https://code.claude.com/docs/en/setup)' },
];

// Phase 2 - only checked when 'when' matches the closed selection / options.
// severity: 'blocker' (a kept item will not work) or 'warning' (soft/optional).
export const SCOPED_PREREQS: (Prereq & { when: When })[] = [
    { when: { plugin: 'csharp-lsp' }, bin: 'csharp-ls', severity: 'blocker', need: 'csharp-ls tool', how: 'dotnet tool install -g csharp-ls', init: true },
    // The plugin is an empty package naming `typescript-language-server --stdio`; the server finds tsserver.js in the
    // workspace's TypeScript, else in one installed beside it. TypeScript 7 ships no tsserver.js, so the install pins
    // TypeScript 6, as typescript-language-server 6.0.2's own README does (the docs' bare `typescript` now resolves 7).
    { when: { plugin: 'typescript-lsp' }, bin: 'typescript-language-server', severity: 'blocker', need: 'typescript-language-server', how: 'npm install -g typescript-language-server typescript@6', init: true },
    { when: { skillPrefix: 'dotnet' }, bin: 'dotnet', severity: 'blocker', need: '.NET SDK', how: 'install the .NET SDK (https://dotnet.microsoft.com)' },
    { when: { skillPrefix: 'csharp' }, bin: 'dotnet', severity: 'blocker', need: '.NET SDK', how: 'install the .NET SDK (https://dotnet.microsoft.com)' },
];

export function evaluatePrereqs(selection: { skills?: string[] | undefined; mcps?: string[] | undefined; plugins?: string[] | undefined }, env: Detected, options?: { forgeCli?: boolean; deferInit?: boolean; [key: string]: unknown }): { blockers: Need[]; warnings: Need[]; deferred: Need[]; ok: boolean }
{
    options = options || {};
    const bins = env.bins || {};
    const envs = env.envs || {};
    const skills = new Set(selection.skills || []);
    const mcps = new Set(selection.mcps || []);
    const plugins = new Set(selection.plugins || []);

    const matches = (when: When): boolean =>
    {
        if (when.optionIncludes && !((options[when.optionIncludes[0]] as string[] | undefined) || []).includes(when.optionIncludes[1])) return false;
        if (when.mcp) return mcps.has(when.mcp);
        if (when.plugin) return plugins.has(when.plugin);
        if (when.skillPrefix) return [...skills].some(s => s.startsWith(when.skillPrefix as string));
        if (when.option) return !!options[when.option];
        return false;
    };

    const blockers: Need[] = [];
    const warnings: Need[] = [];
    // `init: true` rows are what /alfred-code:init installs in the session after setup: with
    // options.deferInit (setup's own check) they are named as init's, never a blocker to fix first.
    const deferred: Need[] = [];
    const seen: Set<string> = new Set();
    const add = (bucket: Need[], p: Need) =>
    {
        const key = p.need;
        if (seen.has(key)) return;
        seen.add(key);
        bucket.push({ need: p.need, how: p.how, ...(p.because ? { because: p.because } : {}) });
    };

    for (const p of HARD_PREREQS)
    {
        if (!bins[p.bin]) add(p.init && options.deferInit ? deferred : blockers, p);
    }

    for (const p of SCOPED_PREREQS)
    {
        if (!matches(p.when)) continue;
        const present = p.env ? envs[p.env] : bins[p.bin];
        if (present) continue;
        add(p.init && options.deferInit ? deferred : p.severity === 'blocker' ? blockers : warnings, p);
    }

    // --forge-cli: the CLI the origin's forge needs (forge-session.js cliPlan), named only when the installer cannot put it
    // on PATH itself - no Homebrew on macOS, or another OS. No CLI known for the forge, or one already there: nothing.
    const plan = env.forgeCli;
    if (options.forgeCli && plan && plan.action === 'manual') add(warnings, { need: plan.need as string, how: plan.how as string });

    return { blockers, warnings, deferred, ok: blockers.length === 0 };
}

// Cross-platform "is this command on PATH": walk PATH with fs directly instead of
// shelling out - a `command -v` probe under `shell: '/bin/bash'` spawns nothing on
// native Windows, so every binary read as missing there (all-false rows on Windows
// are the signature of that bug, not of an empty machine). On win32 each PATHEXT
// extension is tried, plus the bare name (a Git-Bash shim without an extension
// still counts as installed); elsewhere the bare name must be an executable file.
export function onPath(bin: string): boolean
{
    const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const exts = process.platform === 'win32'
        ? [...(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean), '']
        : [''];
    for (const dir of dirs)
    {
        for (const ext of exts)
        {
            const candidate = path.join(dir, bin + ext);
            try
            {
                if (!fs.statSync(candidate).isFile()) continue;
                fs.accessSync(candidate, fs.constants.X_OK);
                return true;
            }
            catch { /* not here - keep walking */ }
        }
    }
    return false;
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
export const lockedHooks = (): string[] => (require('../install/selection.mts') as typeof import('../install/selection.mts')).LOCKED_HOOKS;   // lazy: selection.mts requires this file
export function withAlways(raw: Selection, always: Record<string, string[] | undefined> | null | undefined): Selection
{
    const join = (k: string) => [...new Set([...(Array.isArray(raw[k]) ? raw[k] : []), ...(always && Array.isArray(always[k]) ? always[k] : [])])];
    const hooks = Array.isArray(raw.hooks) && raw.hooks.length ? [...new Set([...raw.hooks, ...lockedHooks()])] : raw.hooks;   // unanswered stays so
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
