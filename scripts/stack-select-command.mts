#!/usr/bin/env node
// The deterministic brain of the setup skill: expand a raw skills/agents/rules
// selection into a dependency-complete install set (computeClosure), and check
// a curated prerequisite map against a detected environment (evaluatePrereqs).
// Reads the committed meta/stack-graph.json (Component A); emits an installer
// selection file for the Node seed's --selection (Component B).
// Every file this module reads is JSON, which parses with either line end - so it leaves fs as it found it. It once
// replaced the process-wide fs.readFileSync with a CRLF-to-LF one for the .ps1 twin's parity check (gone since 2.0.0),
// and the installer, which loads this module for its closure, then read every later file through it: a CRLF .mcp.json
// was snapshotted without its line ends (review 2.1.6 re-verify 4 T4).
import fs from 'fs';
import path from 'path';
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { USER_OFF_WINS } from './install/plugins-command.mts';
import { planDoubt, readPlan } from './install/workspace.mts';
import { probeTsServer } from './ts-server/effects.mts';
import { IGNORED_IN_FLAG } from './redundant-ignored/constants.mts';
import { applyConditions, redundantLeftOut } from './recs-conditions/apply.mts';
import { MANAGED_FILE_FLAG, PROJECT_FLAG, SESSION_ENV_PROJECT } from './recs-conditions/constants.mts';
import { enabledKeysFor } from './recs-conditions/effects.mts';
import type { LeftOut } from './recs-conditions/types.mts';
import { dropIgnoredRows } from './redundant-ignored/drop-ignored.mts';
import { readIgnoresOf } from './redundant-ignored/effects.mts';
import { RECONCILE_FLAG } from './stack-select/reconcile-constants.mts';
import { runReconcile } from './stack-select/reconcile-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stack-select.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

export type Layer = 'skills' | 'agents' | 'rules' | 'hooks' | 'mcps' | 'plugins';
export type Category = 'skill' | 'agent' | 'rule' | 'hook' | 'mcp' | 'plugin';
/** A selection or an inventory: a list of names per layer (a layer may be absent). */
export type Selection = Record<string, string[] | undefined>;
/** The same, read by layer name only. */
export type Picks = { [L in Layer]?: string[] | undefined };
export type EvidenceCatalog = { skills?: Record<string, unknown> | undefined; mcps?: Record<string, unknown> | undefined; plugins?: Record<string, unknown> | undefined };
type SkillNode = { mcps: string[]; plugins: string[] };
export type GraphNode = SkillNode & { skills: string[]; agents: string[] };
export type Graph = { rules: Record<string, GraphNode>; agents: Record<string, GraphNode>; skills: Record<string, SkillNode>; mcps?: Record<string, { skills?: string[] }> | undefined; catalog: { mcps: string[]; plugins: string[]; hooks?: string[] | undefined; dependencyPlugins?: string[] | undefined } };
export type Closure = { skills: string[]; agents: string[]; rules: string[]; mcps: string[]; plugins: string[]; hooks: string[]; reasons: Record<string, string> };
export type Need = { need: string; how: string; because?: string | undefined };
export type When = { optionIncludes?: [string, string]; mcp?: string; plugin?: string; skillPrefix?: string; option?: string };
type Prereq = { bin: string; need: string; how: string; severity?: string; init?: boolean; env?: string; when?: When; because?: string };
/** A `manual` plan carries need and how. */
type ForgeCli = { action: string; need?: string | undefined; how?: string | undefined };
export type Detected = { bins: Record<string, boolean>; envs: Record<string, boolean>; forgeCli?: ForgeCli | null | undefined };
export type Unknown = { category: Category; name: string };
type Row4 = [string, string, string, string];
type Orphan = { category: string; name: string; why: string };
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

// The synchronous half of the probe: the bins on PATH and the env flags. `apply-plan check` reads it alone, since it passes no forge flag.
export function detectBasics(): { bins: Record<string, boolean>; envs: Record<string, boolean> }
{
    const BINS = ['node', 'npx', 'git', 'claude', 'dotnet', 'csharp-ls', 'typescript-language-server', 'brew'];
    const bins: Record<string, boolean> = {};
    for (const b of BINS) bins[b] = onPath(b);
    // typescript-lsp's server counts only when its TypeScript holds tsserver.js: a global TypeScript 7 leaves it on PATH
    // and unable to start (2026-11-24); the prereq's `how` installs the TypeScript 6 it reads.
    if (bins['typescript-language-server'] && probeTsServer() === 'missing') bins['typescript-language-server'] = false;
    // No prerequisite reads an env value since 2.10.1 (the documentation server's key left with it); kept as the shape.
    const envs: Record<string, boolean> = {};
    return { bins, envs };
}

// Impure - probe the current machine. bins: is the command on PATH; envs: is
// the variable set and non-empty. Kept thin; the pure evaluator is the tested
// part. Extend the probe lists as the prereq map grows. The forge reader and its classifier are loaded here alone,
// so a module that imports this file for the closure loads neither.
export async function detectEnvironment(opts?: { cwd?: string }): Promise<Detected>
{
    opts = opts || {};
    const { bins, envs } = detectBasics();
    let forgeCli: ForgeCli | null = null;
    try
    {
        const fsn = await import('../stack/hooks/forge-session-command.mts');
        const cwd = opts.cwd || process.cwd();
        forgeCli = fsn.cliPlan(fsn.profile(cwd, { ...process.env, CLAUDE_PROJECT_DIR: cwd }), { hasBrew: bins.brew === true });
    }
    catch { /* no forge reader: nothing to plan */ }
    return { bins, envs, forgeCli };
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
const lockedHooks = (): string[] => (require('./install/selection.mts') as typeof import('./install/selection.mts')).LOCKED_HOOKS;   // lazy: selection.mts requires this file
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

// The layer table's rows - `{ n, name, status, why, held }`, the sorted catalog numbered from 1 - or null for an unknown
// layer. `held` (installed mode only) is a row a closure requires: the why column cannot tell it from evidence or a note.
export function tableRows(graph: Graph, layer: string | undefined, opts?: TableOptions): TableRow[] | null
{
    if (layer === undefined) return null;
    opts = opts || {};
    const catalog = ({
        rules: Object.keys(graph.rules),
        agents: Object.keys(graph.agents),
        skills: Object.keys(graph.skills),
        hooks: graph.catalog.hooks || [],
        mcps: graph.catalog.mcps,
        plugins: graph.catalog.plugins,
    } as Record<string, string[] | undefined>)[layer];
    if (!catalog) return null;

    const raw = opts.raw || {};
    const closure = computeClosure(graph, withAlways(raw, opts.always));
    const reasons = closure.reasons;
    const direct = new Set(raw[layer] || []);

    const seedOf = (name: string): string | null =>
    {
        const recs = opts.recs;
        if (!recs) return null;
        if (((recs.always || {})[layer] || []).includes(name)) return 'recommended';
        for (const st of opts.stacks || [])
        {
            if (((((recs.stacks || {})[st] || {}) as Selection)[layer] || []).includes(name)) return `stack:${st}`;
        }

        return null;
    };

    // A plugin every install carries beside the core is in the catalog (its citers are real edges)
    // but it is neither droppable nor a pick: the installer puts it back on every run. Calling that
    // row 'required by skill x' reads like a pick the user still has to make, so it gets its own status.
    const dependencyPlugins = new Set(layer === 'plugins' ? (graph.catalog.dependencyPlugins || []) : []);
    const dependencyWhy = (name: string) => `installed beside alfred-code@envoydev on every run - cannot be dropped${USER_OFF_WINS.includes(name) ? '; one you disable stays off' : ''}`;

    // An opt-in item nothing selects shows '-', so its row says what a pick buys and costs - the
    // general list's own note (meta/recommendations.json general.notes), the moment it is offered.
    const noteOf = (name: string): string | undefined => ((((opts.recs || {}).general || {}).notes || {})[layer] || {})[name]
        || (layer === 'plugins' ? (opts.leftOut || []).find((row) => row.name === name)?.cell : undefined);

    const installed = opts.installed ? new Set(opts.installed[layer] || []) : null;
    // A child's parent read-back (--inherited): a row it holds is `from root`, and in installed mode one the child does
    // not hold is `ignored` - the walk turns an unpick of the first into an ignore line, a pick of the second into its removal.
    const inherited = opts.inherited ? new Set(opts.inherited[layer] || []) : null;
    const fromRoot = (name: string) => Boolean(inherited && inherited.has(name));
    const orphanSet = new Set((opts.orphans || []).filter(o => o.category === layer.slice(0, -1)).map(o => o.name));
    const orphanWhy: Record<string, string> = {};
    for (const o of opts.orphans || []) if (o.category === layer.slice(0, -1)) orphanWhy[o.name] = o.why;

    // F21 (the 2026-10-28 workspace run): the always-on baseline is in every install whatever the walk answers, so it reads
    // `locked` in both modes, over from root, ignored and orphaned - the installer refuses its drop (selection.lockedLines).
    const always = new Set(layer === 'hooks' ? lockedHooks()
        : ['rules', 'skills'].includes(layer) && Array.isArray(opts.always?.[layer]) ? opts.always[layer] : []);
    const judge = (name: string): [string, string] =>
    {
        let status: string;
        let why: string;
        if (always.has(name)) return ['locked', 'every install carries it'];
        if (installed)
        {
            status = orphanSet.has(name) ? 'orphaned' : installed.has(name) ? (fromRoot(name) ? 'from root' : 'yes') : fromRoot(name) ? 'ignored' : '-';
            // installed mode keeps its yes/orphaned/- states; evidence informs the why column
            // when nothing stronger claims it - a not-installed row showing 'MassTransit in
            // src/Api.csproj' tells the user the project uses what the install lacks.
            const evidence = opts.evidence && (opts.evidence[layer] || {})[name];
            why = orphanSet.has(name) ? `was: ${orphanWhy[name]}`
                : dependencyPlugins.has(name) ? dependencyWhy(name)
                : reasons[name] || evidence || noteOf(name) || '-';
        }
        else if (dependencyPlugins.has(name)) { status = 'dependency'; why = dependencyWhy(name); }
        else if (reasons[name]) { status = 'required'; why = reasons[name]; }
        else if (fromRoot(name)) { status = 'from root'; why = noteOf(name) || '-'; }
        else
        {
            // evidence sits below required (a closure lock is a fact of the selection) and
            // above the seeds (the scan proved this project uses the tech) - pre-selected,
            // droppable, the matched signal as the reason.
            const evidence = opts.evidence && (opts.evidence[layer] || {})[name];
            const seed = seedOf(name);
            if (evidence) { status = 'evidence'; why = evidence; }
            else if (seed) { status = seed; why = '-'; }
            else if (direct.has(name)) { status = 'added'; why = noteOf(name) || '-'; }
            else { status = '-'; why = noteOf(name) || '-'; }
        }

        return [status, why];
    };

    return [...catalog].sort().map((name, i) =>
    {
        const [status, why] = judge(name);
        return { n: i + 1, name, status, why, held: Boolean(installed && status !== 'locked' && reasons[name]) };
    });
}

// The counts the walk copies, never counts (F21): FRESH marked vs unmarked, DELTA installed vs droppable vs locked.
function countsLine(list: TableRow[], installed: boolean): string
{
    const n = (f: (row: TableRow) => boolean) => list.filter(f).length;
    if (!installed) return `counts: ${n((r) => r.status !== '-')} marked (${n((r) => ['locked', 'required', 'dependency'].includes(r.status))} locked), ${n((r) => r.status === '-')} unmarked`;
    const inst = (r: TableRow) => ['yes', 'from root', 'locked'].includes(r.status);
    const droppable = (r: TableRow) => inst(r) && r.status !== 'locked' && !r.held;
    return `counts: ${n(inst)} installed (${n(droppable)} droppable, ${n((r) => inst(r) && !droppable(r))} locked), `
        + `${n((r) => r.status === 'orphaned')} orphaned, ${n((r) => ['-', 'ignored'].includes(r.status))} not installed`;
}

// F22: the walk's Pick call, dealt by the tool - which rows each side offers, then at most 4 questions of 2-4 options per
// call with every row in exactly one. A side of over 16 rows keeps the grouping by the table's labels (a whole call).
const LOCKED_STATUS = ['locked', 'required', 'dependency'];
export function dealSides<Row extends { status: string; held: boolean }>(rows: Row[], mode: string): { add: Row[]; drop: Row[] }
{
    if (mode === 'fresh') return { add: rows.filter((r) => r.status === '-'), drop: rows.filter((r) => r.status !== '-' && !LOCKED_STATUS.includes(r.status)) };
    if (mode === 'add') return { add: rows.filter((r) => ['-', 'ignored'].includes(r.status)), drop: [] };
    return { add: [], drop: rows.filter((r) => ['yes', 'from root'].includes(r.status) && !r.held) };
}

// n rows (2-16) as ceil(n / 4) questions, the first n % q of them one row longer: 5 -> [3, 2], 13 -> [4, 3, 3, 3].
export function spread(n: number): number[]
{
    const q = Math.ceil(n / 4);
    const base = Math.floor(n / q);
    return Array.from({ length: q }, (_, i) => base + (i < n % q ? 1 : 0));
}

// The step-1 option that already covers a one-row side - walk.md's own labels.
const ONE_ROW_LABEL = { fresh: { add: 'Add every ...', drop: 'Only the locked rows' }, delta: { add: 'Add all 1 uninstalled', drop: 'Drop all droppable' } };

export function dealPick(sides: { add: TableRow[]; drop: TableRow[] }, mode: string): string[]
{
    const labels = ONE_ROW_LABEL[mode === 'fresh' ? 'fresh' : 'delta'];
    const plan = ((mode === 'fresh' ? ['add', 'drop'] : [mode]) as ('add' | 'drop')[]).map((side) =>
    {
        const rows = sides[side] || [];
        return { side, rows, questions: rows.length > 16 ? 4 : rows.length >= 2 ? spread(rows.length).length : 0 };
    });
    if (mode === 'fresh' && plan.every((p) => p.questions === 0)) return ['deal: nothing to pick - re-ask step 1'];
    const out: string[] = [];
    let call = 1;
    let used = 0;
    for (const { side, rows, questions } of plan)
    {
        if (rows.length < 2)
        {
            out.push(rows.length ? `${side}: none - 1 row; step 1's '${labels[side]}' covers it` : `${side}: none - 0 rows`);
            continue;
        }
        if (used + questions > 4) { call += 1; used = 0; }
        if (rows.length > 16) { out.push(`call ${call} ${side}: groups - ${rows.length} rows`); used += 4; continue; }
        let at = 0;
        for (const size of spread(rows.length))
        {
            used += 1;
            out.push(`call ${call} question ${used} (${side}): ${rows.slice(at, at + size).map((r) => `#${r.n} ${r.name}`).join(', ')}`);
            at += size;
        }
    }
    return out;
}

// Presentation-ready layer table for the guided walks - emitted by the tool so
// alignment never depends on a streaming markdown renderer (long tables re-measure
// per flush segment and shear). The commands paste this verbatim inside a code
// fence. Numbering is the sorted catalog, so it is stable across rounds.
export function emitTable(graph: Graph, layer: string, opts?: TableOptions): string | null
{
    opts = opts || {};
    const list = tableRows(graph, layer, opts);
    if (!list) return null;
    const singular = ({ rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' } as Record<Layer, Category>)[layer as Layer];
    const installed = Boolean(opts.installed);
    const rows = list.map((r): Row4 => [String(r.n), r.name, r.status, r.why.replace(/^required by /, '')]);
    const header: Row4 = ['#', singular, installed ? 'installed' : 'selected', 'required by'];
    const width = (c: 0 | 1 | 2 | 3) => Math.max(header[c].length, ...rows.map(r => r[c].length));
    const w: [number, number, number, number] = [width(0), width(1), width(2), width(3)];
    const line = (r: Row4) => `${r[0].padStart(w[0])} | ${r[1].padEnd(w[1])} | ${r[2].padEnd(w[2])} | ${r[3]}`;
    const rule = `${'-'.repeat(w[0])}-+-${'-'.repeat(w[1])}-+-${'-'.repeat(w[2])}-+-${'-'.repeat(w[3])}`;
    // Trailing row-count footer: a verbatim paste carries it, so a display showing fewer
    // rows than it names (or missing it) is self-evidently truncated - the user's check,
    // not a prose guard on the model.
    const footer = `total: ${rows.length} ${layer} - if fewer rows are visible above, the render was truncated: re-paste it verbatim`;
    const notes = layer === 'plugins' ? (opts.leftOut || []).map((row) => row.line) : [];
    return [line(header), rule, ...rows.map(line), rule, ...notes, countsLine(list, installed), footer].join('\n') + '\n';
}

// The judgment catalog's installed-set half (meta/judgment.json):
// overlap pairs surfaced only when EVERY item of the pair is installed - each side's unique
// gap rides the line so the keep decision hinges on it - and dormant lines for installed
// occasion-bound items, the cadence text as the citation. The scan owns the catalog's third
// section (versionConflicts - it needs the project's manifests, not the installed set).
export function findJudgment(judgment: { overlaps?: { items?: string[]; shared?: string; gaps?: Record<string, string> }[]; occasionBound?: Record<string, string> }, installed: Selection | null | undefined): string[]
{
    const plural: Record<string, string> = { skill: 'skills', agent: 'agents', mcp: 'mcps', plugin: 'plugins', rule: 'rules', hook: 'hooks' };
    const split = (ref: string) => { const i = ref.indexOf(':'); return { cat: ref.slice(0, i), name: ref.slice(i + 1) }; };
    const has = (ref: string) => { const { cat, name } = split(ref); return ((installed || {})[plural[cat] as string] || []).includes(name); };
    const label = (ref: string) => { const { cat, name } = split(ref); return `${cat} ${name}`; };

    const lines: string[] = [];
    for (const o of judgment.overlaps || [])
    {
        const items = o.items || [];
        if (!items.length || !items.every(has)) continue;
        const gaps = items.map(i => `gap ${label(i)}: ${(o.gaps || {})[i]}`).join('; ');
        lines.push(`overlap: ${items.map(label).join(' + ')} - shared: ${o.shared}; ${gaps}`);
    }

    for (const [ref, cadence] of Object.entries(judgment.occasionBound || {}))
    {
        if (has(ref)) lines.push(`dormant: ${label(ref)} - ${cadence}`);
    }

    return lines;
}

// A selection with no `hook` line means 'every hook' to the installers - the default a file written
// before the hooks layer existed must keep. So a walk that ASKED the hooks layer and got None says so
// with the one line `hook none`: it counts as an answer and names no shipped hook, so every hook is
// switched off. Only the caller that asked passes `hooksAnswered`; validate and configure emit from a
// disk inventory, which on the plugin route holds no hook file at all.
export function emitSelectionFile(closure: Partial<Closure>, { hooksAnswered = false }: { hooksAnswered?: boolean } = {}): string
{
    const lines: string[] = [];
    for (const s of closure.skills || []) lines.push(`skill ${s}`);
    for (const a of closure.agents || []) lines.push(`agent ${a}`);
    for (const m of closure.mcps || []) lines.push(`mcp ${m}`);
    for (const p of closure.plugins || []) lines.push(`plugin ${p}`);
    for (const r of closure.rules || []) lines.push(`rule ${r}`);
    for (const h of closure.hooks || []) lines.push(`hook ${h}`);
    if (hooksAnswered && !(closure.hooks || []).length) lines.push('hook none');
    return lines.join('\n') + '\n';
}

// The validate command's core: an installed artifact is REDUNDANT when its entire owning
// stack is absent from the detected project. Ownership is derived - run each stack's
// recommended set through the closure and record what it pulls; exclude the always-baseline
// closure up front (never redundant). Shared items (an owner is detected) and non-stack
// deliberate extras (owned by nothing) survive, and so does anything the evidence scan matched
// (`found`, scan-evidence's per-layer map): evidence proves use the way a detected owner does, or
// the --evidence-gaps pass would flag the removal back as evidence-missing on the next run.
// Returns [{category, name, ownedBy}].
export function findStackRedundant(graph: Graph, recs: Recs | null | undefined, installed: Selection | null | undefined, detected: string[] | null | undefined, found: Record<string, Record<string, string> | undefined> | null = null, leftOut: LeftOut[] = []): { category: Category; name: string; ownedBy: string; why?: string }[]
{
    const detectedSet = new Set(detected || []);
    const LAYERS: Layer[] = ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'];
    const singular: Record<Layer, Category> = { rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };

    const always = computeClosure(graph, (recs && recs.always) || {});
    const owners = {} as Record<Layer, Record<string, Set<string>>>;   // layer -> name -> Set<stack>
    for (const l of LAYERS) owners[l] = {};
    for (const [st, sel] of Object.entries((recs && recs.stacks) || {}))
    {
        const c = computeClosure(graph, sel);
        for (const l of LAYERS)
            for (const name of c[l] || [])
                (owners[l][name] = owners[l][name] || new Set()).add(st);
    }

    // A plugin the data leaves out where another is enabled (recs-conditions) is no baseline there: installed, it is redundant.
    const out: { category: Category; name: string; ownedBy: string; why?: string }[] = redundantLeftOut(leftOut, installed?.plugins);
    for (const l of LAYERS)
    {
        const general = new Set(((recs && recs.general) || {})[l] || []);
        for (const name of (installed && installed[l]) || [])
        {
            if ((always[l] || []).includes(name)) continue;             // always-baseline: never redundant
            if (general.has(name)) continue;                            // curated general set: cross-stack by nature, never redundant
            const own = owners[l][name];
            if (!own || own.size === 0) continue;                       // deliberate extra: kept
            if ([...own].some(st => detectedSet.has(st))) continue;     // an owner is present: kept
            if (((found && found[l]) || {})[name]) continue;           // the scan matched it: kept
            out.push({ category: singular[l], name, ownedBy: [...own].sort().join(',') });
        }
    }
    return out;
}

// The inverse of findStackRedundant, for the validate walk's ADD side: what a fresh install
// for the DETECTED stacks (plus the always-baseline) would lay down that is NOT installed here.
// `neededBy` names the source(s) - 'baseline' or the detected stack(s) whose closure pulls it.
// validate keeps a DISABLED plugin out of `plugins` and in `plugins_disabled` (validate.md step 1).
const parkedPlugins = (inv: { plugins_disabled?: unknown } | null | undefined): string[] => ((inv && Array.isArray(inv.plugins_disabled)) ? inv.plugins_disabled : [])
    .map(e => (e && typeof e === 'object' ? e.name : e)).filter(Boolean).map(String);
// The same third state for skills and agents: the installer's read-back lists what the user switched
// off (a denied seat, an item of a parked entry) as `left_out` lines - on disk, never MISSING.
const leftOutOf = (inv: { left_out?: unknown } | null | undefined, layer: string): string[] => ((inv && Array.isArray(inv.left_out)) ? inv.left_out : [])
    .map(String).filter(l => l.startsWith(`${layer.replace(/s$/, '')} `)).map(l => l.slice(l.indexOf(' ') + 1));
const offHere = (inv: Selection | null | undefined, layer: string): string[] => [
    ...(layer === 'plugins' ? parkedPlugins(inv) : []),
    ...leftOutOf(inv, layer),
];
export function findStackMissing(graph: Graph, recs: Recs | null | undefined, installed: Selection | null | undefined, detected: string[] | null | undefined): { category: Category; name: string; neededBy: string }[]
{
    const LAYERS: Layer[] = ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'];
    const singular: Record<Layer, Category> = { rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };
    const sources: Record<string, Closure> = { baseline: computeClosure(graph, (recs && recs.always) || {}) };
    for (const st of new Set(detected || [])) sources[st] = computeClosure(graph, ((recs && recs.stacks) || {})[st] || {});

    const out: { category: Category; name: string; neededBy: string }[] = [];
    for (const l of LAYERS)
    {
        // A plugin validate recorded as DISABLED is on disk: its row is an enable, never an install.
        const have = new Set([...((installed && installed[l]) || []), ...offHere(installed, l)]);
        const ideal = new Set<string>();
        for (const c of Object.values(sources)) for (const n of c[l] || []) ideal.add(n);
        for (const name of [...ideal].sort())
        {
            if (have.has(name)) continue;
            const neededBy = Object.keys(sources).filter(k => ((sources[k] as Closure)[l] || []).includes(name)).sort().join(',');
            out.push({ category: singular[l], name, neededBy });
        }
    }
    return out;
}

// Evidence layer: gaps between what scan-evidence.js found and what is installed.
// missing = evidence present, artifact not installed (actionable add). unevidenced =
// installed, catalog-listed, no signal (ADVISORY ONLY - never a removal; package absence is
// weak proof). Artifacts without a catalog entry never appear - absence of a signal
// definition is not absence of evidence.
export function findEvidenceGaps(catalog: EvidenceCatalog | null | undefined, found: Record<string, Record<string, string> | undefined> | null | undefined, installed: Selection | null | undefined): { missing: { category: 'skill' | 'mcp' | 'plugin'; name: string; signal: string }[]; unevidenced: { category: 'skill' | 'mcp' | 'plugin'; name: string }[] }
{
    const LAYERS: ('skills' | 'mcps' | 'plugins')[] = ['skills', 'mcps', 'plugins'];
    const singular: Record<'skills' | 'mcps' | 'plugins', 'skill' | 'mcp' | 'plugin'> = { skills: 'skill', mcps: 'mcp', plugins: 'plugin' };
    const missing: { category: 'skill' | 'mcp' | 'plugin'; name: string; signal: string }[] = [];
    const unevidenced: { category: 'skill' | 'mcp' | 'plugin'; name: string }[] = [];
    for (const l of LAYERS)
    {
        const foundL = (found && found[l]) || {};
        const have = new Set((installed && installed[l]) || []);
        const parked = new Set(offHere(installed, l));
        for (const name of Object.keys((catalog && catalog[l]) || {}))
        {
            const signal = foundL[name];
            if (signal && !have.has(name) && !parked.has(name)) missing.push({ category: singular[l], name, signal });
            else if (!signal && have.has(name)) unevidenced.push({ category: singular[l], name });
        }
    }
    return { missing, unevidenced };
}

// An --installed inventory to the bare-name arrays every consumer compares against. validate
// writes `plugins` as {name,scope} (an uninstall is scope-addressed), and a bare-name compare
// matched none of those objects - every installed plugin read as missing (measured).

function normalizeInventory(inv: Record<string, unknown> | null | undefined): Selection | null | undefined
{
    if (!inv || typeof inv !== 'object') return inv;
    return normalizeRecord(inv);
}

// normalizeInventory of a value already read as an object of keys.
function normalizeRecord(inv: Record<string, unknown>): Selection
{
    const out = { ...inv };
    for (const layer of ['skills', 'agents', 'rules', 'mcps', 'plugins', 'hooks'])
        if (Array.isArray(inv[layer]))
            out[layer] = inv[layer].map(e => (e && typeof e === 'object' ? e.name : e)).filter(Boolean).map(String);
    if (Array.isArray(out.hooks)) out.hooks = out.hooks.map(h => h.replace(/\.js$/, ''));
    return out as Selection;
}

// A parsed JSON value that is an object of keys - not null, an array or a scalar.
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const unknownLine = (u: Unknown): string => `unknown: ${u.category} '${u.name}' - not in this release (your own item, retired upstream, renamed, or a typo); excluded from the selection`;

// A raw selection (parsed JSON, an object of picks) to its closure: names the graph does not know are dropped first, and the
// closure runs over the always-on baseline too (withAlways) - what the emit, the prerequisite check and the `required:` lines read.
export function closeSelection(graph: Graph, parsed: Record<string, unknown>): { raw: Selection; unknown: Unknown[]; always: Record<string, string[] | undefined>; closure: Closure }
{
    const raw = normalizeRecord(parsed);
    const unknown = findUnknownNames(graph, raw);
    const picks = unknown.length ? dropUnknownNames(raw, unknown) : raw;
    const always = snapshotAlways();
    return { raw, unknown, always, closure: computeClosure(graph, withAlways(picks, always)) };
}

// The prerequisite report as `--check` prints it, one line each, and whether it is clean.
export function prereqLines(closure: Closure, detected: Detected, opts: { forgeCli?: boolean; deferInit?: boolean } = {}): { lines: string[]; blockers: Need[]; ok: boolean }
{
    const report = evaluatePrereqs(closure, detected, opts);
    const lines = [...report.blockers.map((b) => `BLOCKER: ${b.need} -> ${b.how}`), ...report.warnings.map((w) => `warning: ${w.need} -> ${w.how}`),
        ...report.deferred.map((d) => `init: ${d.need} -> /alfred-code:init installs it in the next session`)];
    const later = report.deferred.length ? `, ${report.deferred.length} left to /alfred-code:init` : '';
    // A clean check printed NOTHING, and silence is the one result a caller cannot tell from a call that never ran - the guided
    // walks report the prerequisite verdict to the user, and an empty tool result made them narrate 'no blockers' from the exit
    // code alone. Always name the verdict; the exit code stays the machine-readable half.
    lines.push(report.ok
        ? `prereqs: ok - ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)${later}`
        : `prereqs: BLOCKED - ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)${later}`);
    return { lines, blockers: report.blockers, ok: report.ok };
}

// The snapshot's own always-on lists (meta/recommendations.json beside this script), whatever --recs names: the lock is
// the installer's, which reads the same file. Unreadable reads as none.
function snapshotAlways(): Record<string, string[] | undefined>
{
    try { return JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'recommendations.json'), 'utf8')).always || {}; }
    catch { return {}; }
}

async function main(argv: string[]): Promise<void>
{
    const arg = (name: string): string | null | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
    const has = (name: string) => argv.includes(name);
    // --reconcile <layer>: validate's per-layer table from the audit outputs. Parsed first, so the --redundant and --missing audit modes below never see its flags.
    if (has(RECONCILE_FLAG)) process.exit(runReconcile(argv));
    const readJson = (flag: string, file: string | null | undefined) =>
    {
        if (!file) return null;
        try { const json = JSON.parse(fs.readFileSync(file, 'utf8')); return flag === '--installed' ? normalizeInventory(json) : json; }
        catch (e) { console.error(`stack-select: cannot read ${flag} ${file}: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`); process.exit(1); }
    };
    // Advisory inputs (--found evidence labels, --dropped orphan offers) degrade to a loud
    // stderr warning instead of killing the run: the guided walk must still get its table
    // when the evidence scan was skipped/failed or no drop has happened yet - a dead table
    // render is what makes the model improvise the prose summary the walks ban.
    const readJsonSoft = (flag: string, file: string | null | undefined) =>
    {
        if (!file) return null;
        try { const json = JSON.parse(fs.readFileSync(file, 'utf8')); return flag === '--dropped' ? normalizeInventory(json) : json; }
        catch (e) { console.error(`stack-select: warning - cannot read ${flag} ${file} (${(e as NodeJS.ErrnoException).code || (e as Error).message}); continuing without it`); return null; }
    };
    // --stacks names are recommendation keys. An unknown one - a typo, or a display name such as
    // 'angular' for 'web-angular' - would silently seed nothing and flag nothing (measured), so it is
    // named on stderr; the run continues and the table stays paste-clean.
    const parseStacks = (recs: Recs | null | undefined): string[] =>
    {
        const stacks = (arg('--stacks') || '').split(',').map(s => s.trim()).filter(Boolean);
        const known = new Set(Object.keys((recs && recs.stacks) || {}));
        for (const s of stacks)
        {
            if (recs && !known.has(s)) console.error(`stack-select: unknown-stack '${s}' - not a stack key in recommendations.json (${[...known].sort().join(', ')}); it seeds and flags nothing`);
        }
        return stacks;
    };
    // R066: the walk's read-time check of the parent's read-back - `inherited: ok` (exit 0), or one `!! inherited:` line
    // naming why the set cannot be inherited (exit 1), so the parent-read step falls back before any table is drawn.
    if (has('--inherited-check'))
    {
        const got = readPlan(arg('--inherited-check'));
        console.log(got.plan ? 'inherited: ok' : `!! inherited: ${got.why} - no row is marked from root`);
        process.exit(got.plan ? 0 : 1);
    }
    // The recommendations with the data's conditions applied (recs-conditions): a plugin left out where another is enabled
    // is no longer in `always.plugins`, so the table, the reconcile and the closures all read the one answer. `leftOut`
    // is what the last read left out. The project whose settings decide is the child named by --ignored-in (the workspace
    // fit checks run from the root), else --project, else CLAUDE_PROJECT_DIR, else the cwd.
    let leftOut: LeftOut[] = [];
    const projectOf = (): string =>
    {
        const child = arg(IGNORED_IN_FLAG);
        return child ? path.resolve(child) : arg(PROJECT_FLAG) || process.env[SESSION_ENV_PROJECT] || process.cwd();
    };
    const readRecs = () =>
    {
        const recs = readJson('--recs', arg('--recs'));
        if (!recs || typeof recs !== 'object') return recs;
        const applied = applyConditions(recs, enabledKeysFor(projectOf(), process.env, undefined, arg(MANAGED_FILE_FLAG) || undefined));
        leftOut = applied.leftOut;
        return applied.recs;
    };
    // A call with no --recs (configure's DELTA table) still says what the snapshot's own data leaves out here.
    const snapshotLeftOut = (): LeftOut[] =>
    {
        try { return applyConditions(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'recommendations.json'), 'utf8')), enabledKeysFor(projectOf(), process.env, undefined, arg(MANAGED_FILE_FLAG) || undefined)).leftOut; }
        catch { return []; }
    };
    const graphPath = arg('--graph') || path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
    let graph: Graph;
    try { graph = JSON.parse(fs.readFileSync(graphPath, 'utf8')); }
    catch (e) { console.error(`stack-select: cannot read graph ${graphPath}: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`); process.exit(1); }

    // --redundant: project-relative audit for the validate command. Uses --installed (the
    // inventory from disk) + --recs + the detected --stacks; needs no --selection. An optional
    // --found (the evidence scan's output) keeps every matched name; unreadable, it is no evidence.
    if (has('--redundant'))
    {
        const installed = readJson('--installed', arg('--installed'));
        const recs = readRecs();
        if (!installed || !recs) { console.error('stack-select: --redundant needs --installed <inventory.json> and --recs <recommendations.json>'); process.exit(2); }
        const detected = parseStacks(recs);
        const foundFile = readJsonSoft('--found', arg('--found'));
        // --only <file>: lines of '<category> <name>'; only a redundant row that one of them names prints.
        let only: Set<string> | null = null;
        if (has('--only'))
        {
            try { only = new Set(fs.readFileSync(arg('--only') || '', 'utf8').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean)); }
            catch (e) { console.error(`stack-select: cannot read --only ${arg('--only')}: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`); process.exit(2); }
        }
        // --ignored-in <dir>: the child project's folder; a row that project's workspace record already ignores does not print.
        const ignores = has(IGNORED_IN_FLAG) ? readIgnoresOf(arg(IGNORED_IN_FLAG)) : [];
        const rows = dropIgnoredRows(findStackRedundant(graph, recs, installed, detected, foundFile ? (foundFile.found || foundFile) : null, leftOut), ignores);
        for (const r of rows)
            if (!only || only.has(`${r.category} ${r.name}`)) console.log(r.why ? `redundant: ${r.category} ${r.name} - ${r.why}` : `redundant: ${r.category} ${r.name} - owned by ${r.ownedBy}, not detected`);
        return;
    }

    // --judgment: the judgment catalog's installed-set half for the validate command -
    // overlap: lines for pairs with every side installed, dormant: lines for installed
    // occasion-bound items. Needs no --selection; the scan owns versionConflicts.
    if (has('--judgment'))
    {
        const judgment = readJson('--judgment', arg('--judgment'));
        const installedForJudgment = readJson('--installed', arg('--installed'));
        if (!judgment || !installedForJudgment) { console.error('stack-select: --judgment needs a judgment.json and --installed <inventory.json>'); process.exit(2); }
        for (const line of findJudgment(judgment, installedForJudgment)) console.log(line);
        return;
    }

    // --missing and --evidence-gaps without --installed are the FRESH-INSTALL mode setup's
    // suggestions use: nothing is installed yet, so every seed and every matched signal is a line.
    // A given --installed that cannot be read still fails - an empty inventory is never a fallback.
    const installedOrFresh = () => (has('--installed') ? readJson('--installed', arg('--installed')) : {});

    // --evidence-gaps: both evidence directions for the guided commands. With --recs +
    // --stacks, evidence-missing lines that stack/baseline-missing already lists are dropped
    // (the closure reason wins - one line per artifact, not two).
    if (has('--evidence-gaps'))
    {
        const foundFile = readJson('--found', arg('--found'));
        const catalog = readJson('--catalog', arg('--catalog'));
        const installed = installedOrFresh();
        if (!foundFile || !catalog || !installed) { console.error('stack-select: --evidence-gaps needs --found <found.json> and --catalog <evidence.json> (plus --installed <inventory.json> over an install)'); process.exit(2); }
        const gaps = findEvidenceGaps(catalog, foundFile.found || foundFile, installed);
        const covered = new Set();
        const recs = readRecs();
        if (recs)
        {
            const detected = parseStacks(recs);
            for (const m of findStackMissing(graph, recs, installed, detected)) covered.add(`${m.category}:${m.name}`);
        }
        for (const m of gaps.missing)
        {
            if (!covered.has(`${m.category}:${m.name}`)) console.log(`evidence-missing: ${m.category} ${m.name} - ${m.signal}, not installed`);
        }
        // Never overstate droppability: an advisory item the kept closure still requires
        // names its holders - dropping it means dropping the holder, not the item.
        const plural: Record<'skill' | 'mcp' | 'plugin', Layer> = { skill: 'skills', mcp: 'mcps', plugin: 'plugins' };
        for (const u of gaps.unevidenced)
        {
            const deps = findDependents(graph, installed, plural[u.category], u.name);
            const held = deps.length ? `; held by ${deps.map(d => `${d.category} ${d.name}`).join(', ')}` : '';
            console.log(`no-evidence: ${u.category} ${u.name} - installed, no signal found (advisory${held})`);
        }
        return;
    }

    // --missing: the ADD side of validate - detected-stack + baseline items not installed here.
    if (has('--missing'))
    {
        const installed = installedOrFresh();
        const recs = readRecs();
        if (!installed || !recs) { console.error('stack-select: --missing needs --recs <recommendations.json> (plus --installed <inventory.json> over an install)'); process.exit(2); }
        const detected = parseStacks(recs);
        // Fresh mode (setup): the baseline is every install's and the walk locks or pre-selects each
        // item, so its rows collapse to ONE count and the stack seeds stay readable (Task 18a M1).
        const fresh = !has('--installed');
        let baseline = 0;
        for (const m of findStackMissing(graph, recs, installed, detected))
        {
            if (fresh && m.neededBy === 'baseline') { baseline += 1; continue; }
            console.log(`missing: ${m.category} ${m.name} - needed by ${m.neededBy}, not installed`);
        }
        if (baseline) console.log(`baseline: ${baseline} item(s) every install carries - the walk locks or pre-selects each one`);
        return;
    }

    const rawFile = arg('--selection');
    if (!rawFile) { console.error('usage: stack-select.js --selection <raw.json> [--graph <path>] [--emit <file>] [--hooks-answered] [--dropped <dropped.json>] [--check [--defer-init]] [--forge-cli] | --redundant --installed <inv.json> --recs <recs.json> --stacks <detected> [--only <added.txt>] [--ignored-in <child dir>]'); process.exit(2); }
    let parsed: unknown;
    try { parsed = JSON.parse(fs.readFileSync(rawFile, 'utf8')); }
    catch (e) { console.error(`stack-select: cannot read selection ${rawFile}: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`); process.exit(1); }
    // A selection is an object of picks: null would fail on its first key, and an array or a scalar would emit the
    // baseline alone, as though nothing was picked.
    if (!isRecord(parsed)) { console.error(`stack-select: cannot read selection ${rawFile}: not a JSON object`); process.exit(1); }
    // The same boundary as --installed: validate builds its final.json FROM the step-1 inventory, so
    // a {name,scope} plugin read as `[object Object]` and was dropped from the emit (measured
    // 2026-09-15), and a `.claude/hooks/*.js` filename misclassified every hook as unknown.
    const unknownOut = argv.includes('--table') || argv.includes('--deal') ? console.error : console.log;   // keep the table paste-clean
    const { raw, unknown, always, closure } = closeSelection(graph, parsed);
    for (const u of unknown) unknownOut(unknownLine(u));

    const emit = arg('--emit');
    if (emit) fs.writeFileSync(emit, emitSelectionFile(closure, { hooksAnswered: argv.includes('--hooks-answered') }));

    // --table is a pure presentation mode: stdout carries ONLY the table, so the
    // guided walks can paste it verbatim; the required:/orphan: diagnostics are
    // already baked into its columns.
    const dealMode = arg('--deal');   // fresh|add|drop, then the layer - the Pick call's deal, the --table call's flags
    const tableMode = !!arg('--table') || !!dealMode;
    if (!tableMode) for (const [name, why] of Object.entries(closure.reasons)) console.log(`required: ${categoryOf(closure, name)} ${name} - ${why}`);

    const droppedFile = arg('--dropped');
    if (droppedFile)
    {
        const dropped = readJsonSoft('--dropped', droppedFile);
        if (dropped && !tableMode) for (const o of findOrphans(graph, raw, dropped)) console.log(`orphan: ${o.category} ${o.name} - ${o.why} (dropped); nothing kept still needs it`);
    }

    let inheritedNoted = false;
    const tableOpts = (): TableOptions =>
    {
        const recs = readRecs();
        const installed = readJson('--installed', arg('--installed'));
        const droppedForTable = readJsonSoft('--dropped', arg('--dropped'));
        const orphans = droppedForTable ? findOrphans(graph, raw, droppedForTable) : [];
        const stacks = parseStacks(recs);
        const foundFile = readJsonSoft('--found', arg('--found'));
        const evidence = foundFile ? (foundFile.found || foundFile) : null;
        // R066: a parent read-back whose run reported failures, unreadable files or a blind listing is no set to
        // inherit from (the installer's readPlan refuses it too) - one line on stderr, the table paste-clean.
        const inheritedRaw = readJson('--inherited', arg('--inherited'));
        const doubt = inheritedRaw && typeof inheritedRaw === 'object' && !Array.isArray(inheritedRaw) ? planDoubt(inheritedRaw) : null;
        if (doubt && !inheritedNoted) { inheritedNoted = true; console.error(`!! inherited: ${doubt} - no row is marked from root`); }
        const inherited = doubt ? null : normalizeInventory(inheritedRaw);
        return { raw, recs, stacks, installed, orphans, evidence, inherited, always, leftOut: recs ? leftOut : snapshotLeftOut() };
    };

    const tableLayer = arg('--table');   // rules|agents|skills|hooks|mcps|plugins - print the layer's presentation table
    if (tableLayer)
    {
        const table = emitTable(graph, tableLayer, tableOpts());
        if (table === null) { console.error(`stack-select: unknown table layer '${tableLayer}'`); process.exit(2); }
        process.stdout.write(table);
    }

    if (dealMode)
    {
        const dealLayer = argv[argv.indexOf('--deal') + 2];
        if (!['fresh', 'add', 'drop'].includes(dealMode)) { console.error(`stack-select: --deal wants fresh|add|drop, got '${dealMode}'`); process.exit(2); }
        const rows = tableRows(graph, dealLayer, tableOpts());
        if (rows === null) { console.error(`stack-select: unknown deal layer '${dealLayer}'`); process.exit(2); }
        for (const line of dealPick(dealSides(rows, dealMode), dealMode)) console.log(line);
    }

    const dependentsOf = arg('--dependents');   // '<category>:<name>', singular category, e.g. skill:csharp
    if (dependentsOf)
    {
        const i = dependentsOf.indexOf(':');
        const cat = ({ skill: 'skills', agent: 'agents', mcp: 'mcps', plugin: 'plugins', rule: 'rules' } as Record<string, Layer>)[dependentsOf.slice(0, i)];
        const name = dependentsOf.slice(i + 1);
        if (!cat || !name) { console.error(`stack-select: --dependents wants <skill|agent|rule|mcp|plugin>:<name>, got '${dependentsOf}'`); process.exit(2); }
        // An item the baseline itself requires is held by a rule or skill no drop can take, so a consent-drop of it fails.
        const reaches = (sel: Selection) => (computeClosure(graph, sel)[cat] || []).includes(name);
        const holders = [...(always.rules || []).filter((r) => reaches({ rules: [r] })).map((r) => `rule ${r}`),
            ...(always.skills || []).filter((s) => s !== name && reaches({ skills: [s] })).map((s) => `skill ${s}`)];
        // A rule is required by nothing (E-batch ws-4): an always one is locked, any other has no dependents to list.
        if (cat === 'rules') { if ((always.rules || []).includes(name)) console.log(`locked: ${dependentsOf} - every install carries it; it cannot be dropped`); }
        else if (cat === 'skills' && (always.skills || []).includes(name)) console.log(`locked: ${dependentsOf} - every install carries it; it cannot be dropped`);
        else if (holders.length) console.log(`locked: ${dependentsOf} - required by the always-on ${holders.join(', ')}, which every install carries; it cannot be dropped`);
        else for (const d of findDependents(graph, raw, cat, name)) console.log(`dependent: ${d.category} ${d.name} - requires ${dependentsOf.slice(0, i)} ${name}`);
    }

    if (has('--check'))
    {
        const report = prereqLines(closure, await detectEnvironment(), { forgeCli: has('--forge-cli'), deferInit: has('--defer-init') });
        for (const line of report.lines) console.log(line);
        if (!report.ok) process.exit(1);
    }
}

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    await main(process.argv.slice(2));
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
