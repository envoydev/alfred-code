#!/usr/bin/env node
// @ts-check
// The deterministic brain of the setup skill: expand a raw skills/agents/rules
// selection into a dependency-complete install set (computeClosure), and check
// a curated prerequisite map against a detected environment (evaluatePrereqs).
// Reads the committed meta/stack-graph.json (Component A); emits an installer
// selection file for the Node seed's --selection (Component B).
'use strict';
// Every file this module reads is JSON, which parses with either line end - so it leaves fs as it found it. It once
// replaced the process-wide fs.readFileSync with a CRLF-to-LF one for the .ps1 twin's parity check (gone since 2.0.0),
// and the installer, which loads this module for its closure, then read every later file through it: a CRLF .mcp.json
// was snapshotted without its line ends (review 2.1.6 re-verify 4 T4).
const { exitUnderFloor } = require('./install/node-floor.js');
if (require.main === module) exitUnderFloor(process.versions.node);
const fs = require('fs');
const path = require('path');
const { USER_OFF_WINS } = require('./install/plugins-command.mts');
const { parseJson } = require('./install/json-file.mts');
const { probeTsServer } = require('./ts-server/effects.mts');
const { IGNORED_IN_FLAG } = require('./redundant-ignored/constants.mts');
const { dropIgnoredRows } = require('./redundant-ignored/drop-ignored.mts');
const { readIgnoresOf } = require('./redundant-ignored/effects.mts');

/** @typedef {'skills' | 'agents' | 'rules' | 'hooks' | 'mcps' | 'plugins'} Layer */
/** @typedef {'skill' | 'agent' | 'rule' | 'hook' | 'mcp' | 'plugin'} Category */
/** @typedef {Record<string, string[] | undefined>} Selection - a selection or an inventory: a list of names per layer (a layer may be absent) */
/** @typedef {{ [L in Layer]?: string[] | undefined }} Picks - the same, read by layer name only */
/** @typedef {{ skills?: Record<string, unknown> | undefined, mcps?: Record<string, unknown> | undefined, plugins?: Record<string, unknown> | undefined }} EvidenceCatalog */
/** @typedef {{ mcps: string[], plugins: string[] }} SkillNode */
/** @typedef {SkillNode & { skills: string[], agents: string[] }} GraphNode */
/** @typedef {{ rules: Record<string, GraphNode>, agents: Record<string, GraphNode>, skills: Record<string, SkillNode>, mcps?: Record<string, { skills?: string[] }> | undefined, catalog: { mcps: string[], plugins: string[], hooks?: string[] | undefined, dependencyPlugins?: string[] | undefined } }} Graph */
/** @typedef {{ skills: string[], agents: string[], rules: string[], mcps: string[], plugins: string[], hooks: string[], reasons: Record<string, string> }} Closure */
/** @typedef {{ need: string, how: string, because?: string | undefined }} Need */
/** @typedef {{ optionIncludes?: [string, string], mcp?: string, plugin?: string, skillPrefix?: string, option?: string }} When */
/** @typedef {{ bin: string, need: string, how: string, severity?: string, init?: boolean, env?: string, when?: When, because?: string }} Prereq */
/** @typedef {{ action: string, need?: string | undefined, how?: string | undefined }} ForgeCli - a `manual` plan carries need and how */
/** @typedef {{ bins: Record<string, boolean>, envs: Record<string, boolean>, forgeCli?: ForgeCli | null | undefined }} Detected */
/** @typedef {{ category: Category, name: string }} Unknown */
/** @typedef {[string, string, string, string]} Row4 */
/** @typedef {{ category: string, name: string, why: string }} Orphan */
/** @typedef {{ always?: Record<string, string[] | undefined>, general?: (Picks & { notes?: Record<string, Record<string, string> | undefined> | undefined }) | undefined, stacks?: Record<string, Picks> | undefined }} Recs */
/** @typedef {{ n: number, name: string, status: string, why: string, held: boolean }} TableRow */
/** @typedef {{ raw?: Selection | undefined, recs?: Recs | null | undefined, stacks?: string[] | undefined, installed?: Selection | null | undefined, inherited?: Selection | null | undefined, orphans?: Orphan[] | undefined, evidence?: Record<string, Record<string, string> | undefined> | null | undefined, always?: Record<string, string[] | undefined> | undefined }} TableOptions */
// Expand raw = { skills?, agents?, rules?, mcps?, plugins?, hooks? } into the
// dependency-complete set. Edges (skills never pull skills): rule -> skill/agent,
// agent -> skill/agent (to fixpoint), then every kept skill/agent/rule -> its
// mcps/plugins, then every kept server -> the skill it brings. raw.mcps/raw.plugins are direct picks kept as-is - that is how a
// user-added MCP or plugin beyond the closure survives a re-run. raw.hooks are
// pure leaf picks: nothing pulls a hook and a hook pulls nothing.
/** @param {Graph} graph @param {Picks} raw @returns {Closure} */
function computeClosure(graph, raw)
{
    const skills = new Set(Array.isArray(raw.skills) ? raw.skills : []);
    const agents = new Set(Array.isArray(raw.agents) ? raw.agents : []);
    const rules = new Set(Array.isArray(raw.rules) ? raw.rules : []);
    /** @type {Record<string, string>} */
    const reasons = {};
    /** @param {string} name @param {string} why */
    const note = (name, why) => { if (!reasons[name]) reasons[name] = why; };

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
        const a = /** @type {string} */ (queue.shift());
        const node = graph.agents[a];
        if (!node) continue;
        for (const s of node.skills) if (!skills.has(s)) { skills.add(s); note(s, `required by agent ${a}`); }
        for (const a2 of node.agents) if (!agents.has(a2)) { agents.add(a2); note(a2, `required by agent ${a}`); queue.push(a2); }
    }

    const mcps = new Set(Array.isArray(raw.mcps) ? raw.mcps : []);
    const plugins = new Set(Array.isArray(raw.plugins) ? raw.plugins : []);
    const hooks = new Set(Array.isArray(raw.hooks) ? raw.hooks : []);
    /** @param {SkillNode | undefined} node @param {string} why */
    const pull = (node, why) =>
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

    /** @param {Set<string>} set @returns {string[]} */
    const sort = set => [...set].sort();
    return { skills: sort(skills), agents: sort(agents), rules: sort(rules), mcps: sort(mcps), plugins: sort(plugins), hooks: sort(hooks), reasons };
}

// Phase 1 - always required, a miss is a hard blocker.
/** @type {Prereq[]} */
const HARD_PREREQS = [
    { bin: 'node', need: 'Node.js', how: 'install Node.js (https://nodejs.org)' },
    { bin: 'git', need: 'git', how: 'install git' },
    { bin: 'claude', need: 'Claude Code CLI', how: 'npm install -g @anthropic-ai/claude-code' },
];

// Phase 2 - only checked when 'when' matches the closed selection / options.
// severity: 'blocker' (a kept item will not work) or 'warning' (soft/optional).
/** @type {(Prereq & { when: When })[]} */
const SCOPED_PREREQS = [
    { when: { plugin: 'csharp-lsp' }, bin: 'csharp-ls', severity: 'blocker', need: 'csharp-ls tool', how: 'dotnet tool install -g csharp-ls', init: true },
    // The plugin is an empty package naming `typescript-language-server --stdio`; the server finds tsserver.js in the
    // workspace's TypeScript, else in one installed beside it. TypeScript 7 ships no tsserver.js, so the install pins
    // TypeScript 6, as typescript-language-server 6.0.2's own README does (the docs' bare `typescript` now resolves 7).
    { when: { plugin: 'typescript-lsp' }, bin: 'typescript-language-server', severity: 'blocker', need: 'typescript-language-server', how: 'npm install -g typescript-language-server typescript@6', init: true },
    { when: { skillPrefix: 'dotnet' }, bin: 'dotnet', severity: 'blocker', need: '.NET SDK', how: 'install the .NET SDK (https://dotnet.microsoft.com)' },
    { when: { skillPrefix: 'csharp' }, bin: 'dotnet', severity: 'blocker', need: '.NET SDK', how: 'install the .NET SDK (https://dotnet.microsoft.com)' },
];

/** @param {{ skills?: string[] | undefined, mcps?: string[] | undefined, plugins?: string[] | undefined }} selection @param {Detected} env @param {{ forgeCli?: boolean, deferInit?: boolean, [key: string]: unknown }} [options] @returns {{ blockers: Need[], warnings: Need[], deferred: Need[], ok: boolean }} */
function evaluatePrereqs(selection, env, options)
{
    options = options || {};
    const bins = env.bins || {};
    const envs = env.envs || {};
    const skills = new Set(selection.skills || []);
    const mcps = new Set(selection.mcps || []);
    const plugins = new Set(selection.plugins || []);

    /** @param {When} when @returns {boolean} */
    const matches = when =>
    {
        if (when.optionIncludes && !(/** @type {string[] | undefined} */ (options[when.optionIncludes[0]]) || []).includes(when.optionIncludes[1])) return false;
        if (when.mcp) return mcps.has(when.mcp);
        if (when.plugin) return plugins.has(when.plugin);
        if (when.skillPrefix) return [...skills].some(s => s.startsWith(/** @type {string} */ (when.skillPrefix)));
        if (when.option) return !!options[when.option];
        return false;
    };

    /** @type {Need[]} */
    const blockers = [];
    /** @type {Need[]} */
    const warnings = [];
    // `init: true` rows are what /alfred-code:init installs in the session after setup: with
    // options.deferInit (setup's own check) they are named as init's, never a blocker to fix first.
    /** @type {Need[]} */
    const deferred = [];
    /** @type {Set<string>} */
    const seen = new Set();
    /** @param {Need[]} bucket @param {Need} p */
    const add = (bucket, p) =>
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
    if (options.forgeCli && plan && plan.action === 'manual') add(warnings, { need: /** @type {string} */ (plan.need), how: /** @type {string} */ (plan.how) });

    return { blockers, warnings, deferred, ok: blockers.length === 0 };
}

// Cross-platform "is this command on PATH": walk PATH with fs directly instead of
// shelling out - a `command -v` probe under `shell: '/bin/bash'` spawns nothing on
// native Windows, so every binary read as missing there (all-false rows on Windows
// are the signature of that bug, not of an empty machine). On win32 each PATHEXT
// extension is tried, plus the bare name (a Git-Bash shim without an extension
// still counts as installed); elsewhere the bare name must be an executable file.
/** @param {string} bin @returns {boolean} */
function onPath(bin)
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

// Impure - probe the current machine. bins: is the command on PATH; envs: is
// the variable set and non-empty. Kept thin; the pure evaluator is the tested
// part. Extend the probe lists as the prereq map grows.
/** @param {{ cwd?: string }} [opts] @returns {Detected} */
function detectEnvironment(opts)
{
    opts = opts || {};
    const BINS = ['node', 'npx', 'git', 'claude', 'dotnet', 'csharp-ls', 'typescript-language-server', 'brew'];
    /** @type {Record<string, boolean>} */
    const bins = {};
    for (const b of BINS) bins[b] = onPath(b);
    // typescript-lsp's server counts only when its TypeScript holds tsserver.js: a global TypeScript 7 leaves it on PATH
    // and unable to start (2026-11-24); the prereq's `how` installs the TypeScript 6 it reads.
    if (bins['typescript-language-server'] && probeTsServer() === 'missing') bins['typescript-language-server'] = false;
    // No prerequisite reads an env value since 2.10.1 (the documentation server's key left with it); kept as the shape.
    /** @type {Record<string, boolean>} */
    const envs = {};
    /** @type {ForgeCli | null} */
    let forgeCli = null;
    try
    {
        const fsn = require(path.join(__dirname, '..', 'stack', 'hooks', 'forge-session.js'));
        const cwd = opts.cwd || process.cwd();
        forgeCli = fsn.cliPlan(fsn.profile(cwd, { ...process.env, CLAUDE_PROJECT_DIR: cwd }), { hasBrew: bins.brew });
    }
    catch { /* no forge reader: nothing to plan */ }
    return { bins, envs, forgeCli };
}

// Selection names the graph does not know: an item this release retired or renamed
// upstream (or a typo). Reported and EXCLUDED before the closure - an unknown name can
// never install, so passing it through only trades one clear `unknown:` line for a
// per-file failure storm in the installer.
/** @param {Graph} graph @param {Picks} raw @returns {Unknown[]} */
function findUnknownNames(graph, raw)
{
    /** @type {Unknown[]} */
    const unknown = [];
    /** @param {string[] | undefined} names @param {Set<string>} known @param {Category} category */
    const check = (names, known, category) =>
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

/** @param {Picks} raw @param {Unknown[]} unknown @returns {Picks} */
function dropUnknownNames(raw, unknown)
{
    /** @type {Record<Category, Set<string>>} */
    const byCat = { skill: new Set(), agent: new Set(), rule: new Set(), mcp: new Set(), plugin: new Set(), hook: new Set() };
    for (const u of unknown) byCat[u.category].add(u.name);
    /** @param {string[] | undefined} list @param {Category} cat */
    const drop = (list, cat) => (Array.isArray(list) ? list.filter(n => !byCat[cat].has(n)) : list);
    return { ...raw, skills: drop(raw.skills, 'skill'), agents: drop(raw.agents, 'agent'), rules: drop(raw.rules, 'rule'), mcps: drop(raw.mcps, 'mcp'), plugins: drop(raw.plugins, 'plugin'), hooks: drop(raw.hooks, 'hook') };
}

// Which category a closed-selection name belongs to - for tagging output lines.
/** @param {Partial<Closure>} closure @param {string} name @returns {string} */
function categoryOf(closure, name)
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
/** @returns {string[]} */
const lockedHooks = () => require('./install/selection.js').LOCKED_HOOKS;   // lazy: selection.js requires this file
/** @param {Selection} raw @param {Record<string, string[] | undefined> | null | undefined} always @returns {Selection} */
function withAlways(raw, always)
{
    /** @param {string} k */
    const join = (k) => [...new Set([...(Array.isArray(raw[k]) ? raw[k] : []), ...(always && Array.isArray(always[k]) ? always[k] : [])])];
    const hooks = Array.isArray(raw.hooks) && raw.hooks.length ? [...new Set([...raw.hooks, ...lockedHooks()])] : raw.hooks;   // unanswered stays so
    return { ...raw, rules: join('rules'), skills: join('skills'), hooks };
}

// The inverse cascade: everything in the remaining selection that (transitively)
// requires <name> - the rules/agents (and, for mcps/plugins, skills; for a skill, the
// servers that bring it) whose own closure reaches it. Dropping a locked item honestly means dropping these too;
// the configure flow presents them for a consent-drop instead of a flat refusal.
/** @param {Graph} graph @param {Picks} remaining @param {Layer} category @param {string} name @returns {{ category: Category, name: string }[]} */
function findDependents(graph, remaining, category, name)
{
    /** @param {Picks} raw */
    const reaches = raw => (computeClosure(graph, raw)[category] || []).includes(name);
    /** @type {{ category: Category, name: string }[]} */
    const deps = [];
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
/** @param {Graph} graph @param {Picks} remaining @param {Picks} dropped @returns {Orphan[]} */
function findOrphans(graph, remaining, dropped)
{
    /** @type {Layer[]} */
    const cats = ['skills', 'agents', 'rules', 'mcps', 'plugins', 'hooks'];
    /** @param {Picks} obj @param {Layer} cat */
    const asSet = (obj, cat) => new Set(Array.isArray(obj[cat]) ? obj[cat] : []);
    const dropClosure = computeClosure(graph, dropped);

    const candidates = /** @type {Record<Layer, string[]>} */ ({});
    for (const c of cats)
    {
        const rem = asSet(remaining, c);
        const drp = asSet(dropped, c);
        candidates[c] = (dropClosure[c] || []).filter(n => rem.has(n) && !drp.has(n));
    }

    const trimmed = /** @type {Record<Layer, string[]>} */ ({});
    for (const c of cats) trimmed[c] = [...asSet(remaining, c)].filter(n => !candidates[c].includes(n));
    const still = computeClosure(graph, trimmed);

    /** @type {Orphan[]} */
    const orphans = [];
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
/** @param {Graph} graph @param {string | undefined} layer @param {TableOptions} [opts] @returns {TableRow[] | null} */
function tableRows(graph, layer, opts)
{
    if (layer === undefined) return null;
    opts = opts || {};
    const catalog = /** @type {Record<string, string[] | undefined>} */ ({
        rules: Object.keys(graph.rules),
        agents: Object.keys(graph.agents),
        skills: Object.keys(graph.skills),
        hooks: graph.catalog.hooks || [],
        mcps: graph.catalog.mcps,
        plugins: graph.catalog.plugins,
    })[layer];
    if (!catalog) return null;

    const raw = opts.raw || {};
    const closure = computeClosure(graph, withAlways(raw, opts.always));
    const reasons = closure.reasons;
    const direct = new Set(raw[layer] || []);

    /** @param {string} name @returns {string | null} */
    const seedOf = name =>
    {
        const recs = opts.recs;
        if (!recs) return null;
        if (((recs.always || {})[layer] || []).includes(name)) return 'recommended';
        for (const st of opts.stacks || [])
        {
            if (((/** @type {Selection} */ ((recs.stacks || {})[st] || {}))[layer] || []).includes(name)) return `stack:${st}`;
        }

        return null;
    };

    // A plugin every install carries beside the core is in the catalog (its citers are real edges)
    // but it is neither droppable nor a pick: the installer puts it back on every run. Calling that
    // row 'required by skill x' reads like a pick the user still has to make, so it gets its own status.
    const dependencyPlugins = new Set(layer === 'plugins' ? (graph.catalog.dependencyPlugins || []) : []);
    /** @param {string} name */
    const dependencyWhy = (name) => `installed beside alfred-code@envoydev on every run - cannot be dropped${USER_OFF_WINS.includes(name) ? '; one you disable stays off' : ''}`;

    // An opt-in item nothing selects shows '-', so its row says what a pick buys and costs - the
    // general list's own note (meta/recommendations.json general.notes), the moment it is offered.
    /** @param {string} name @returns {string | undefined} */
    const noteOf = (name) => ((((opts.recs || {}).general || {}).notes || {})[layer] || {})[name];

    const installed = opts.installed ? new Set(opts.installed[layer] || []) : null;
    // A child's parent read-back (--inherited): a row it holds is `from root`, and in installed mode one the child does
    // not hold is `ignored` - the walk turns an unpick of the first into an ignore line, a pick of the second into its removal.
    const inherited = opts.inherited ? new Set(opts.inherited[layer] || []) : null;
    /** @param {string} name */
    const fromRoot = (name) => Boolean(inherited && inherited.has(name));
    const orphanSet = new Set((opts.orphans || []).filter(o => o.category === layer.slice(0, -1)).map(o => o.name));
    /** @type {Record<string, string>} */
    const orphanWhy = {};
    for (const o of opts.orphans || []) if (o.category === layer.slice(0, -1)) orphanWhy[o.name] = o.why;

    // F21 (the 2026-10-28 workspace run): the always-on baseline is in every install whatever the walk answers, so it reads
    // `locked` in both modes, over from root, ignored and orphaned - the installer refuses its drop (selection.lockedLines).
    const always = new Set(layer === 'hooks' ? lockedHooks()
        : ['rules', 'skills'].includes(layer) && Array.isArray(opts.always?.[layer]) ? opts.always[layer] : []);
    /** @param {string} name @returns {[string, string]} */
    const judge = (name) =>
    {
        /** @type {string} */
        let status;
        /** @type {string} */
        let why;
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
/** @param {TableRow[]} list @param {boolean} installed @returns {string} */
function countsLine(list, installed)
{
    /** @param {(row: TableRow) => boolean} f */
    const n = (f) => list.filter(f).length;
    if (!installed) return `counts: ${n((r) => r.status !== '-')} marked (${n((r) => ['locked', 'required', 'dependency'].includes(r.status))} locked), ${n((r) => r.status === '-')} unmarked`;
    /** @param {TableRow} r */
    const inst = (r) => ['yes', 'from root', 'locked'].includes(r.status);
    /** @param {TableRow} r */
    const droppable = (r) => inst(r) && r.status !== 'locked' && !r.held;
    return `counts: ${n(inst)} installed (${n(droppable)} droppable, ${n((r) => inst(r) && !droppable(r))} locked), `
        + `${n((r) => r.status === 'orphaned')} orphaned, ${n((r) => ['-', 'ignored'].includes(r.status))} not installed`;
}

// F22: the walk's Pick call, dealt by the tool - which rows each side offers, then at most 4 questions of 2-4 options per
// call with every row in exactly one. A side of over 16 rows keeps the grouping by the table's labels (a whole call).
const LOCKED_STATUS = ['locked', 'required', 'dependency'];
/** @template {{ status: string, held: boolean }} Row @param {Row[]} rows @param {string} mode @returns {{ add: Row[], drop: Row[] }} */
function dealSides(rows, mode)
{
    if (mode === 'fresh') return { add: rows.filter((r) => r.status === '-'), drop: rows.filter((r) => r.status !== '-' && !LOCKED_STATUS.includes(r.status)) };
    if (mode === 'add') return { add: rows.filter((r) => ['-', 'ignored'].includes(r.status)), drop: [] };
    return { add: [], drop: rows.filter((r) => ['yes', 'from root'].includes(r.status) && !r.held) };
}

// n rows (2-16) as ceil(n / 4) questions, the first n % q of them one row longer: 5 -> [3, 2], 13 -> [4, 3, 3, 3].
/** @param {number} n @returns {number[]} */
function spread(n)
{
    const q = Math.ceil(n / 4);
    const base = Math.floor(n / q);
    return Array.from({ length: q }, (_, i) => base + (i < n % q ? 1 : 0));
}

// The step-1 option that already covers a one-row side - walk.md's own labels.
const ONE_ROW_LABEL = { fresh: { add: 'Add every ...', drop: 'Only the locked rows' }, delta: { add: 'Add all 1 uninstalled', drop: 'Drop all droppable' } };

/** @param {{ add: TableRow[], drop: TableRow[] }} sides @param {string} mode @returns {string[]} */
function dealPick(sides, mode)
{
    const labels = ONE_ROW_LABEL[mode === 'fresh' ? 'fresh' : 'delta'];
    const plan = /** @type {('add' | 'drop')[]} */ (mode === 'fresh' ? ['add', 'drop'] : [mode]).map((side) =>
    {
        const rows = sides[side] || [];
        return { side, rows, questions: rows.length > 16 ? 4 : rows.length >= 2 ? spread(rows.length).length : 0 };
    });
    if (mode === 'fresh' && plan.every((p) => p.questions === 0)) return ['deal: nothing to pick - re-ask step 1'];
    const out = [];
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
/** @param {Graph} graph @param {string} layer @param {TableOptions} [opts] @returns {string | null} */
function emitTable(graph, layer, opts)
{
    opts = opts || {};
    const list = tableRows(graph, layer, opts);
    if (!list) return null;
    const singular = /** @type {Record<Layer, Category>} */ ({ rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' })[/** @type {Layer} */ (layer)];
    const installed = Boolean(opts.installed);
    const rows = list.map(/** @returns {Row4} */ (r) => [String(r.n), r.name, r.status, r.why.replace(/^required by /, '')]);
    /** @type {Row4} */
    const header = ['#', singular, installed ? 'installed' : 'selected', 'required by'];
    /** @param {0 | 1 | 2 | 3} c */
    const width = c => Math.max(header[c].length, ...rows.map(r => r[c].length));
    /** @type {[number, number, number, number]} */
    const w = [width(0), width(1), width(2), width(3)];
    /** @param {Row4} r */
    const line = r => `${r[0].padStart(w[0])} | ${r[1].padEnd(w[1])} | ${r[2].padEnd(w[2])} | ${r[3]}`;
    const rule = `${'-'.repeat(w[0])}-+-${'-'.repeat(w[1])}-+-${'-'.repeat(w[2])}-+-${'-'.repeat(w[3])}`;
    // Trailing row-count footer: a verbatim paste carries it, so a display showing fewer
    // rows than it names (or missing it) is self-evidently truncated - the user's check,
    // not a prose guard on the model.
    const footer = `total: ${rows.length} ${layer} - if fewer rows are visible above, the render was truncated: re-paste it verbatim`;
    return [line(header), rule, ...rows.map(line), rule, countsLine(list, installed), footer].join('\n') + '\n';
}

// The judgment catalog's installed-set half (meta/judgment.json):
// overlap pairs surfaced only when EVERY item of the pair is installed - each side's unique
// gap rides the line so the keep decision hinges on it - and dormant lines for installed
// occasion-bound items, the cadence text as the citation. The scan owns the catalog's third
// section (versionConflicts - it needs the project's manifests, not the installed set).
/** @param {{ overlaps?: { items?: string[], shared?: string, gaps?: Record<string, string> }[], occasionBound?: Record<string, string> }} judgment @param {Selection | null | undefined} installed @returns {string[]} */
function findJudgment(judgment, installed)
{
    /** @type {Record<string, string>} */
    const plural = { skill: 'skills', agent: 'agents', mcp: 'mcps', plugin: 'plugins', rule: 'rules', hook: 'hooks' };
    /** @param {string} ref */
    const split = ref => { const i = ref.indexOf(':'); return { cat: ref.slice(0, i), name: ref.slice(i + 1) }; };
    /** @param {string} ref */
    const has = ref => { const { cat, name } = split(ref); return ((installed || {})[/** @type {string} */ (plural[cat])] || []).includes(name); };
    /** @param {string} ref */
    const label = ref => { const { cat, name } = split(ref); return `${cat} ${name}`; };

    const lines = [];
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
/** @param {Partial<Closure>} closure @param {{ hooksAnswered?: boolean }} [options] @returns {string} */
function emitSelectionFile(closure, { hooksAnswered = false } = {})
{
    const lines = [];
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
/** @param {Graph} graph @param {Recs | null | undefined} recs @param {Selection | null | undefined} installed @param {string[] | null | undefined} detected @param {Record<string, Record<string, string> | undefined> | null} [found] @returns {{ category: Category, name: string, ownedBy: string }[]} */
function findStackRedundant(graph, recs, installed, detected, found = null)
{
    const detectedSet = new Set(detected || []);
    /** @type {Layer[]} */
    const LAYERS = ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'];
    /** @type {Record<Layer, Category>} */
    const singular = { rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };

    const always = computeClosure(graph, (recs && recs.always) || {});
    const owners = /** @type {Record<Layer, Record<string, Set<string>>>} */ ({});   // layer -> name -> Set<stack>
    for (const l of LAYERS) owners[l] = {};
    for (const [st, sel] of Object.entries((recs && recs.stacks) || {}))
    {
        const c = computeClosure(graph, sel);
        for (const l of LAYERS)
            for (const name of c[l] || [])
                (owners[l][name] = owners[l][name] || new Set()).add(st);
    }

    const out = [];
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
/** @param {{ plugins_disabled?: unknown } | null | undefined} inv @returns {string[]} */
const parkedPlugins = inv => ((inv && Array.isArray(inv.plugins_disabled)) ? inv.plugins_disabled : [])
    .map(e => (e && typeof e === 'object' ? e.name : e)).filter(Boolean).map(String);
// The same third state for skills and agents: the installer's read-back lists what the user switched
// off (a denied seat, an item of a parked entry) as `left_out` lines - on disk, never MISSING.
/** @param {{ left_out?: unknown } | null | undefined} inv @param {string} layer @returns {string[]} */
const leftOutOf = (inv, layer) => ((inv && Array.isArray(inv.left_out)) ? inv.left_out : [])
    .map(String).filter(l => l.startsWith(`${layer.replace(/s$/, '')} `)).map(l => l.slice(l.indexOf(' ') + 1));
/** @param {Selection | null | undefined} inv @param {string} layer @returns {string[]} */
const offHere = (inv, layer) => [
    ...(layer === 'plugins' ? parkedPlugins(inv) : []),
    ...leftOutOf(inv, layer),
];
/** @param {Graph} graph @param {Recs | null | undefined} recs @param {Selection | null | undefined} installed @param {string[] | null | undefined} detected @returns {{ category: Category, name: string, neededBy: string }[]} */
function findStackMissing(graph, recs, installed, detected)
{
    /** @type {Layer[]} */
    const LAYERS = ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'];
    /** @type {Record<Layer, Category>} */
    const singular = { rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };
    /** @type {Record<string, Closure>} */
    const sources = { baseline: computeClosure(graph, (recs && recs.always) || {}) };
    for (const st of new Set(detected || [])) sources[st] = computeClosure(graph, ((recs && recs.stacks) || {})[st] || {});

    const out = [];
    for (const l of LAYERS)
    {
        // A plugin validate recorded as DISABLED is on disk: its row is an enable, never an install.
        const have = new Set([...((installed && installed[l]) || []), ...offHere(installed, l)]);
        const ideal = new Set();
        for (const c of Object.values(sources)) for (const n of c[l] || []) ideal.add(n);
        for (const name of [...ideal].sort())
        {
            if (have.has(name)) continue;
            const neededBy = Object.keys(sources).filter(k => (/** @type {Closure} */ (sources[k])[l] || []).includes(name)).sort().join(',');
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
/** @param {EvidenceCatalog | null | undefined} catalog @param {Record<string, Record<string, string> | undefined> | null | undefined} found @param {Selection | null | undefined} installed @returns {{ missing: { category: 'skill' | 'mcp' | 'plugin', name: string, signal: string }[], unevidenced: { category: 'skill' | 'mcp' | 'plugin', name: string }[] }} */
function findEvidenceGaps(catalog, found, installed)
{
    /** @type {('skills' | 'mcps' | 'plugins')[]} */
    const LAYERS = ['skills', 'mcps', 'plugins'];
    /** @type {Record<'skills' | 'mcps' | 'plugins', 'skill' | 'mcp' | 'plugin'>} */
    const singular = { skills: 'skill', mcps: 'mcp', plugins: 'plugin' };
    /** @type {{ category: 'skill' | 'mcp' | 'plugin', name: string, signal: string }[]} */
    const missing = [];
    /** @type {{ category: 'skill' | 'mcp' | 'plugin', name: string }[]} */
    const unevidenced = [];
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

/** @param {Record<string, unknown> | null | undefined} inv @returns {Selection | null | undefined} */
function normalizeInventory(inv)
{
    if (!inv || typeof inv !== 'object') return inv;
    const out = { ...inv };
    for (const layer of ['skills', 'agents', 'rules', 'mcps', 'plugins', 'hooks'])
        if (Array.isArray(inv[layer]))
            out[layer] = inv[layer].map(e => (e && typeof e === 'object' ? e.name : e)).filter(Boolean).map(String);
    if (Array.isArray(out.hooks)) out.hooks = out.hooks.map(h => h.replace(/\.js$/, ''));
    return /** @type {Selection} */ (out);
}

// The snapshot's own always-on lists (meta/recommendations.json beside this script), whatever --recs names: the lock is
// the installer's, which reads the same file. Unreadable reads as none.
/** @returns {Record<string, string[] | undefined>} */
function snapshotAlways()
{
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'meta', 'recommendations.json'), 'utf8')).always || {}; }
    catch { return {}; }
}

/** @param {string[]} argv */
function main(argv)
{
    /** @param {string} name @returns {string | null | undefined} */
    const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
    /** @param {string} name */
    const has = name => argv.includes(name);
    /** @param {string} flag @param {string | null | undefined} file */
    const readJson = (flag, file) =>
    {
        if (!file) return null;
        try { const json = JSON.parse(fs.readFileSync(file, 'utf8')); return flag === '--installed' ? normalizeInventory(json) : json; }
        catch (e) { console.error(`stack-select: cannot read ${flag} ${file}: ${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}`); process.exit(1); }
    };
    // Advisory inputs (--found evidence labels, --dropped orphan offers) degrade to a loud
    // stderr warning instead of killing the run: the guided walk must still get its table
    // when the evidence scan was skipped/failed or no drop has happened yet - a dead table
    // render is what makes the model improvise the prose summary the walks ban.
    /** @param {string} flag @param {string | null | undefined} file */
    const readJsonSoft = (flag, file) =>
    {
        if (!file) return null;
        try { const json = JSON.parse(fs.readFileSync(file, 'utf8')); return flag === '--dropped' ? normalizeInventory(json) : json; }
        catch (e) { console.error(`stack-select: warning - cannot read ${flag} ${file} (${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}); continuing without it`); return null; }
    };
    // --stacks names are recommendation keys. An unknown one - a typo, or a display name such as
    // 'angular' for 'web-angular' - would silently seed nothing and flag nothing (measured), so it is
    // named on stderr; the run continues and the table stays paste-clean.
    /** @param {Recs | null | undefined} recs @returns {string[]} */
    const parseStacks = recs =>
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
        const got = require('./install/workspace.js').readPlan(arg('--inherited-check'));
        console.log(got.plan ? 'inherited: ok' : `!! inherited: ${got.why} - no row is marked from root`);
        process.exit(got.plan ? 0 : 1);
    }
    const graphPath = arg('--graph') || path.join(__dirname, '..', 'meta', 'stack-graph.json');
    /** @type {Graph} */
    let graph;
    try { graph = JSON.parse(fs.readFileSync(graphPath, 'utf8')); }
    catch (e) { console.error(`stack-select: cannot read graph ${graphPath}: ${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}`); process.exit(1); }

    // --redundant: project-relative audit for the validate command. Uses --installed (the
    // inventory from disk) + --recs + the detected --stacks; needs no --selection. An optional
    // --found (the evidence scan's output) keeps every matched name; unreadable, it is no evidence.
    if (has('--redundant'))
    {
        const installed = readJson('--installed', arg('--installed'));
        const recs = readJson('--recs', arg('--recs'));
        if (!installed || !recs) { console.error('stack-select: --redundant needs --installed <inventory.json> and --recs <recommendations.json>'); process.exit(2); }
        const detected = parseStacks(recs);
        const foundFile = readJsonSoft('--found', arg('--found'));
        // --only <file>: lines of '<category> <name>'; only a redundant row that one of them names prints.
        /** @type {Set<string> | null} */
        let only = null;
        if (has('--only'))
        {
            try { only = new Set(fs.readFileSync(arg('--only') || '', 'utf8').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean)); }
            catch (e) { console.error(`stack-select: cannot read --only ${arg('--only')}: ${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}`); process.exit(2); }
        }
        // --ignored-in <dir>: the child project's folder; a row that project's workspace record already ignores does not print.
        const ignores = has(IGNORED_IN_FLAG) ? readIgnoresOf(arg(IGNORED_IN_FLAG)) : [];
        const rows = dropIgnoredRows(findStackRedundant(graph, recs, installed, detected, foundFile ? (foundFile.found || foundFile) : null), ignores);
        for (const r of rows)
            if (!only || only.has(`${r.category} ${r.name}`)) console.log(`redundant: ${r.category} ${r.name} - owned by ${r.ownedBy}, not detected`);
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
        const recs = readJson('--recs', arg('--recs'));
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
        /** @type {Record<'skill' | 'mcp' | 'plugin', Layer>} */
        const plural = { skill: 'skills', mcp: 'mcps', plugin: 'plugins' };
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
        const recs = readJson('--recs', arg('--recs'));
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
    /** @type {Selection} */
    let raw;
    try { raw = JSON.parse(fs.readFileSync(rawFile, 'utf8')); }
    catch (e) { console.error(`stack-select: cannot read selection ${rawFile}: ${/** @type {NodeJS.ErrnoException} */ (e).code || /** @type {Error} */ (e).message}`); process.exit(1); }
    // The same boundary as --installed: validate builds its final.json FROM the step-1 inventory, so
    // a {name,scope} plugin read as `[object Object]` and was dropped from the emit (measured
    // 2026-09-15), and a `.claude/hooks/*.js` filename misclassified every hook as unknown.
    raw = /** @type {Selection} */ (normalizeInventory(raw));
    const unknownOut = argv.includes('--table') || argv.includes('--deal') ? console.error : console.log;   // keep the table paste-clean
    const unknown = findUnknownNames(graph, raw);
    for (const u of unknown) unknownOut(`unknown: ${u.category} '${u.name}' - not in this release (your own item, retired upstream, renamed, or a typo); excluded from the selection`);
    const picks = unknown.length ? dropUnknownNames(raw, unknown) : raw;
    // The emit, the prerequisite check and the `required:` lines close over the always-on baseline too (withAlways).
    const always = snapshotAlways();
    const closure = computeClosure(graph, withAlways(picks, always));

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
    /** @returns {TableOptions} */
    const tableOpts = () =>
    {
        const recs = readJson('--recs', arg('--recs'));
        const installed = readJson('--installed', arg('--installed'));
        const droppedForTable = readJsonSoft('--dropped', arg('--dropped'));
        const orphans = droppedForTable ? findOrphans(graph, raw, droppedForTable) : [];
        const stacks = parseStacks(recs);
        const foundFile = readJsonSoft('--found', arg('--found'));
        const evidence = foundFile ? (foundFile.found || foundFile) : null;
        // R066: a parent read-back whose run reported failures, unreadable files or a blind listing is no set to
        // inherit from (the installer's readPlan refuses it too) - one line on stderr, the table paste-clean.
        const inheritedRaw = readJson('--inherited', arg('--inherited'));
        const doubt = inheritedRaw && typeof inheritedRaw === 'object' && !Array.isArray(inheritedRaw) ? require('./install/workspace.js').planDoubt(inheritedRaw) : null;
        if (doubt && !inheritedNoted) { inheritedNoted = true; console.error(`!! inherited: ${doubt} - no row is marked from root`); }
        const inherited = doubt ? null : normalizeInventory(inheritedRaw);
        return { raw, recs, stacks, installed, orphans, evidence, inherited, always };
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
        const cat = /** @type {Record<string, Layer>} */ ({ skill: 'skills', agent: 'agents', mcp: 'mcps', plugin: 'plugins', rule: 'rules' })[dependentsOf.slice(0, i)];
        const name = dependentsOf.slice(i + 1);
        if (!cat || !name) { console.error(`stack-select: --dependents wants <skill|agent|rule|mcp|plugin>:<name>, got '${dependentsOf}'`); process.exit(2); }
        // An item the baseline itself requires is held by a rule or skill no drop can take, so a consent-drop of it fails.
        /** @param {Selection} sel */
        const reaches = (sel) => (computeClosure(graph, sel)[cat] || []).includes(name);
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
        const report = evaluatePrereqs(closure, detectEnvironment(), { forgeCli: has('--forge-cli'), deferInit: has('--defer-init') });
        for (const b of report.blockers) console.log(`BLOCKER: ${b.need} -> ${b.how}`);
        for (const w of report.warnings) console.log(`warning: ${w.need} -> ${w.how}`);
        for (const d of report.deferred) console.log(`init: ${d.need} -> /alfred-code:init installs it in the next session`);
        const later = report.deferred.length ? `, ${report.deferred.length} left to /alfred-code:init` : '';
        // A clean check printed NOTHING, and silence is the one result a caller cannot tell from a
        // call that never ran - the guided walks report the prerequisite verdict to the user, and
        // an empty tool result made them narrate 'no blockers' from the exit code alone. Always
        // name the verdict; the exit code stays the machine-readable half.
        console.log(report.ok
            ? `prereqs: ok - ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)${later}`
            : `prereqs: BLOCKED - ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)${later}`);
        if (!report.ok) process.exit(1);
    }
}

module.exports = { computeClosure, withAlways, normalizeInventory, evaluatePrereqs, detectEnvironment, onPath, emitSelectionFile, emitTable, tableRows, dealSides, spread, dealPick, findUnknownNames, dropUnknownNames, findOrphans, findDependents, findStackRedundant, findStackMissing, findEvidenceGaps, findJudgment, categoryOf, HARD_PREREQS, SCOPED_PREREQS };

if (require.main === module)
{
    require('../stack/hooks/hook-prelude.mts').blockingStdio();
    main(process.argv.slice(2));
}
