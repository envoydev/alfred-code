import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import * as stackSelect from '../scripts/stack-select-command.mts';
import * as reconcileModule from '../scripts/stack-select/reconcile.mts';
import { LOCKED_HOOKS } from '../scripts/install/selection.mts';
import graphJson from '../meta/stack-graph.json' with { type: 'json' };
import recommendationsJson from '../meta/recommendations.json' with { type: 'json' };
import evidenceJson from '../meta/evidence.json' with { type: 'json' };

interface GraphNode { skills?: string[]; mcps?: string[]; suggests?: unknown }
type Graph = import('../scripts/stack-select-command.mts').Graph;
type TableOptions = import('../scripts/stack-select-command.mts').TableOptions;
type TableRow = import('../scripts/stack-select-command.mts').TableRow;
interface Seeds { skills?: string[]; agents?: string[]; rules?: string[]; mcps?: string[]; plugins?: string[]; hooks?: string[] }
interface Recommendations
{
    always: { rules: string[]; skills: string[]; plugins?: string[]; hooks?: string[] };
    general?: Seeds;
    stacks: Record<string, Seeds>;
}
interface EvidenceCatalog { skills?: Record<string, unknown>; mcps?: Record<string, unknown>; plugins?: Record<string, unknown> }
const graph: Graph = graphJson;
const recommendations: Recommendations = recommendationsJson;
const evidenceCatalog: EvidenceCatalog = evidenceJson;

const { computeClosure } = stackSelect;

// emitTable and tableRows give null for a layer they do not know; each case below names a known one, so a null fails it.
function emitTable(graphData: Graph, layer: string, options: TableOptions): string
{
    const table = stackSelect.emitTable(graphData, layer, options);
    assert.ok(table !== null, `no ${layer} table`);
    return table;
}
function tableRows(graphData: Graph, layer: string, options: TableOptions): TableRow[]
{
    const rows = stackSelect.tableRows(graphData, layer, options);
    assert.ok(rows !== null, `no ${layer} rows`);
    return rows;
}

// The temp folders the cases below make with tempDir: each is removed when the file's cases end, pass or fail.
const tempDirs: string[] = [];
test.after(() => { for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true }); });
function tempDir(prefix: string): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

test('--check always names its verdict, clean or not', () => {
    // A clean check printed NOTHING at all, and silence is the one result a caller cannot tell
    // from a call that never ran - the guided walks report the prerequisite verdict to the user,
    // and an empty tool result left them narrating 'no blockers' from the exit code alone.
    const dir = tempDir('check-');
    const sel = path.join(dir, 'raw.json');
    fs.writeFileSync(sel, JSON.stringify({ skills: ['csharp'], rules: [], agents: [], mcps: [], plugins: [], hooks: [] }));
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', sel, '--check'], { encoding: 'utf8' });
    assert.match(r.stdout, /^prereqs: (ok|BLOCKED) - \d+ blocker\(s\), \d+ warning\(s\)$/m, 'the verdict line is always printed');
    assert.strictEqual(r.status === 0, /prereqs: ok/.test(r.stdout), 'the exit code and the line agree');
});

test('an agent pulls its declared skills and plugins; body mentions pull nothing', () => {
    const c = computeClosure(graph, { agents: ['aspnet-solution-designer'] });
    for (const s of ['csharp-design-patterns', 'dotnet-web-backend', 'dotnet-testing'])
    {
        assert.ok(c.skills.includes(s), `expected skill ${s} pulled by aspnet-solution-designer's frontmatter`);
    }
    assert.match(c.reasons['dotnet-web-backend'] as string, /aspnet-solution-designer/);
    // The dotnet ROUTER is deliberately not preloaded by the designers any more (a router beside its
    // own leaves cost ~15k chars per dispatch); it reaches the install through the C# stack seeds.
    assert.ok(!c.skills.includes('dotnet'), 'the dotnet router is no longer an agent edge');
    // aspnet-implementer preloads its operative stack skills via skills: frontmatter (the
    // prose-instructed loads fired in 0 of 5 seats in one measured session while every
    // frontmatter preload landed). A per-task surface pick it merely NAMES in the body is no
    // edge at all - naming a skill must never reach an install decision - and a body-sourced
    // agent still locks nothing.
    const impl = computeClosure(graph, { agents: ['aspnet-implementer'] });
    for (const s of ['csharp', 'dotnet-web-backend', 'dotnet-web-error-handling', 'dotnet-data-access', 'dotnet-testing'])
    {
        assert.ok(impl.skills.includes(s), `the frontmatter preload '${s}' is a hard edge`);
    }
    assert.strictEqual((graph.agents['aspnet-implementer'] as GraphNode).suggests, undefined, 'the suggests edge is removed from the graph');
    assert.ok(!impl.skills.includes('dotnet-minimal-api'), 'a per-task surface pick named in the body is not pulled');
    // The minimal-code plugin was dropped from the stack in 0.2.74 (a standing contradiction with
    // the house no-marker rule, 0 invocations in 115 sessions, and its ladder already inline in 34
    // agent bodies), so the seat's discipline paragraph is now its only home and pulls no plugin.
    assert.deepStrictEqual(impl.plugins, [], 'the implementer carries its discipline inline and pulls no plugin');
    // The resolver PRELOADS the core's root-cause and done-gate methods (R106) and NAMES the C# skills
    // in its body: the preloads are its edges, the body mentions pull nothing.
    const resolver = computeClosure(graph, { agents: ['dotnet-build-error-resolver'] });
    assert.deepStrictEqual([...resolver.skills].sort(), ['habits-done-gate', 'habits-root-cause'], 'a resolver locks only its preloaded method skills');
});

test('a rule pulls its skills', () => {
    const c = computeClosure(graph, { rules: ['csharp-conventions'] });
    assert.ok(c.skills.includes('csharp'));
    assert.match(c.reasons['csharp'] as string, /csharp-conventions/);
});

// 2026-10-24: the stack depends on no MCP server - the navigation rule names the job's tools, never a server, so it
// pulls none; no rule or skill of the graph carries a server edge.
test('no rule or skill pulls an MCP server; the capabilities skill locks none', () => {
    const c = computeClosure(graph, { rules: ['alfred-navigation'] });
    assert.deepStrictEqual(c.mcps, [], 'the alfred-navigation rule names the navigation tools, never a server');
    for (const kind of ['rules', 'skills'] as const)
        for (const [name, node] of Object.entries(graph[kind])) assert.deepStrictEqual(node.mcps || [], [], `${kind} ${name}`);
    // The routing-map mentions in capture-awareness are subject matter, not needs -
    // picking it must never lock the whole MCP baseline into an install.
    const cap = computeClosure(graph, { skills: ['capture-awareness'] });
    assert.deepStrictEqual(cap.mcps, [], 'the awareness skill pulls no MCPs');
});

// The memory rule retired with the memory server (2026-10-24): no seed picks it, and the graph holds no node for it.
test('the memory rule is retired - no seed picks it, the graph has no node for it', () => {
    assert.ok(!(recommendations.always.rules || []).includes('alfred-memory'), 'alfred-memory left the always-on rules');
    assert.strictEqual(graph.rules['alfred-memory'], undefined);
    assert.ok(!((recommendations.general || {}).mcps || []).includes('memory'), 'memory is not in the general (addable) list');
});

test('hooks are leaf picks: kept as-is, emitted, and checked against the catalog', () => {
    const c = computeClosure(graph, { hooks: ['guard-catastrophic-rm'] });
    assert.deepStrictEqual(c.hooks, ['guard-catastrophic-rm'], 'a picked hook survives the closure untouched');
    const { emitSelectionFile, findUnknownNames } = stackSelect;
    assert.ok(emitSelectionFile(c).includes('hook guard-catastrophic-rm'), 'the hook reaches the emitted selection');
    const unknown = findUnknownNames(graph, { hooks: ['guard-catastrophic-rm', 'no-such-hook'] });
    assert.deepStrictEqual(unknown, [{ category: 'hook', name: 'no-such-hook' }], 'an unknown hook is flagged');
});

test('a hooks layer ANSWERED with no pick emits the explicit none line; an unanswered one emits nothing', () => {
    const { emitSelectionFile } = stackSelect;
    const c = computeClosure(graph, { hooks: [] });
    // Without a hook line the installer reads 'every hook' - the pre-hooks-layer default - so a
    // walk whose user picked None must say so, or every hook runs.
    assert.ok(/^hook none$/m.test(emitSelectionFile(c, { hooksAnswered: true })), 'None at the hooks layer is written down');
    // validate and configure emit from a disk inventory, which on the plugin route carries no hook
    // files at all - that must stay 'not answered', never 'switch every hook off'.
    assert.ok(!/^hook /m.test(emitSelectionFile(c)), 'no flag, no hook line');
    const picked = computeClosure(graph, { hooks: ['guard-catastrophic-rm'] });
    assert.ok(!/^hook none$/m.test(emitSelectionFile(picked, { hooksAnswered: true })), 'a real pick never carries the none line');
});

test('--hooks-answered reaches the emitted file through the CLI', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-answered-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify({ hooks: [] }));
        const emit = (extra: string[]) => { const out = path.join(dir, 'sel.txt'); execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', path.join(dir, 'raw.json'), '--emit', out, ...extra], { encoding: 'utf8' }); return fs.readFileSync(out, 'utf8'); };
        assert.ok(/^hook none$/m.test(emit(['--hooks-answered'])));
        assert.ok(!/^hook /m.test(emit([])));
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The 2026-10-28 fix run, live: the walk keeps locked rows out of raw.json ('the closure re-adds them at emit time'), and
// once the always-on rows read `locked` (F21) a fresh root install carried none of its 7 baseline rules and 31 skills.
// So the emit and the prerequisite check close over the snapshot's always-on rules and skills whatever raw.json holds.
test('--emit carries the always-on rules and skills, and what they require, though raw.json names none', () => {
    const always = recommendations.always;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stacksel-always-'));
    try
    {
        for (const raw of [{}, { rules: ['typescript-conventions'], skills: ['ts-js-testing'] }])
        {
            fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify(raw));
            const out = path.join(dir, 'sel.txt');
            const said = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', path.join(dir, 'raw.json'), '--emit', out], { encoding: 'utf8' });
            const lines = fs.readFileSync(out, 'utf8').split('\n');
            for (const r of always.rules) assert.ok(lines.includes(`rule ${r}`), `rule ${r} emitted from ${JSON.stringify(raw)}`);
            for (const s of always.skills) assert.ok(lines.includes(`skill ${s}`), `skill ${s} emitted from ${JSON.stringify(raw)}`);
            for (const s of computeClosure(graph, { rules: always.rules, skills: always.skills }).skills) assert.ok(lines.includes(`skill ${s}`), `required skill ${s}`);
            assert.ok(!lines.some((l) => l.startsWith('hook ')), 'no hook line rides the always set');
            assert.ok(!/^required: (rule|skill) alfred-/m.test(said), 'an always-on item is no required: line - it rides every install itself');
            assert.match(said, /^required: skill docs-as-code - required by rule markdown-docs$/m, 'what the baseline requires is a required: line, so a drop of it is blocked');
        }
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('raw.mcps are direct picks the closure keeps and emits', () => {
    const c = computeClosure(graph, { mcps: ['browser'] });
    assert.ok(c.mcps.includes('browser'), 'a directly chosen mcp survives the closure');
    assert.strictEqual(c.reasons['browser'], undefined, 'a direct mcp pick is not a closure add');
    const { emitSelectionFile } = stackSelect;
    assert.ok(emitSelectionFile(c).includes('mcp browser'), 'the direct mcp reaches the emitted selection');
});

test('user-chosen items carry no reason; only closure-added ones do', () => {
    const c = computeClosure(graph, { skills: ['csharp'] });
    assert.ok(c.skills.includes('csharp'));
    assert.strictEqual(c.reasons['csharp'], undefined, 'a directly chosen item is not a closure add');
});

test('empty selection yields empty closure', () => {
    const c = computeClosure(graph, {});
    assert.deepStrictEqual(c, { skills: [], agents: [], rules: [], mcps: [], plugins: [], hooks: [], reasons: {} });
});

test('a non-array raw field does not char-split into bogus items', () => {
    // @ts-expect-error - a scalar skills field is the malformed raw.json this case pins; a Picks field is an array
    const c = computeClosure(graph, { skills: 'csharp' });
    const skillNames: string[] = c.skills;
    assert.deepStrictEqual(c.skills, [], 'a scalar skills field yields no skills, not per-character entries');
    assert.ok(!skillNames.includes('c') && !skillNames.includes('s'), 'no single-character bogus skills');
});

// An installed name a new release no longer ships (retired or renamed upstream) must be
// reported and excluded, not silently passed through to per-file installer failures -
// the update/configure skills key their retirement handling on the `unknown:` lines.
const { findUnknownNames, dropUnknownNames } = stackSelect;

test('unknown selection names are detected per category and dropped', () => {
    // A retired server (alfred-navigation since 2.10.1) is no catalog name either: unknown, and dropped.
    const raw = { skills: ['csharp', 'totally-retired-skill'], agents: ['no-such-agent'], rules: [], mcps: ['alfred-navigation', 'no-such-mcp'], plugins: [] };
    const unknown = findUnknownNames(graph, raw);
    assert.deepStrictEqual(unknown, [
        { category: 'skill', name: 'totally-retired-skill' },
        { category: 'agent', name: 'no-such-agent' },
        { category: 'mcp', name: 'alfred-navigation' },
        { category: 'mcp', name: 'no-such-mcp' },
    ]);
    const filtered = dropUnknownNames(raw, unknown);
    assert.deepStrictEqual(filtered.skills, ['csharp']);
    assert.deepStrictEqual(filtered.agents, []);
    assert.deepStrictEqual(filtered.mcps, []);
    assert.ok(!computeClosure(graph, filtered).skills.includes('totally-retired-skill'));
});

test('CLI: an unknown name prints an unknown: line and never reaches the emitted selection', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stacksel-'));
    const rawFile = path.join(dir, 'raw.json');
    const emitFile = path.join(dir, 'sel.txt');
    fs.writeFileSync(rawFile, JSON.stringify({ skills: ['csharp', 'totally-retired-skill'], agents: [], rules: [], plugins: [] }));
    try
    {
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'), '--emit', emitFile], { encoding: 'utf8' });
        assert.match(out, /unknown: skill 'totally-retired-skill'/, 'the retirement is named on stdout');
        const emitted = fs.readFileSync(emitFile, 'utf8');
        assert.ok(emitted.includes('skill csharp'), 'known names still emit');
        assert.ok(!emitted.includes('totally-retired-skill'), 'the unknown name is excluded from the emitted selection');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

const { evaluatePrereqs } = stackSelect;

const fullEnv = { bins: { node: true, npx: true, git: true, claude: true, uvx: true, dotnet: true, 'csharp-ls': true }, envs: { CONTEXT7_API_KEY: true } };
const emptyEnv = { bins: {}, envs: {} };

test('phase-1 hard prereqs are blockers when the binary is absent', () => {
    const r = evaluatePrereqs({ skills: [], mcps: [], plugins: [] }, emptyEnv, {});
    const needs = r.blockers.map(b => b.need).join(' ');
    for (const label of ['Node.js', 'git', 'Claude Code CLI'])
    {
        assert.ok(needs.includes(label), `expected hard blocker ${label}`);
    }
    // uv left with the servers it launched (2.10.1): nothing the stack installs runs on uvx.
    assert.ok(!/uv/.test(needs), needs);
    assert.strictEqual(r.ok, false);
});

test('a .NET skill without the dotnet SDK is a blocker', () => {
    const r = evaluatePrereqs({ skills: ['dotnet-web-backend'], mcps: [], plugins: [] }, { bins: { node: true, npx: true, git: true, claude: true, uvx: true }, envs: {} }, {});
    assert.ok(r.blockers.some(b => /\.NET SDK/.test(b.need)), 'dotnet SDK blocker for a dotnet-* skill');
});

test('full env with no risky selection is clean', () => {
    const r = evaluatePrereqs({ skills: ['csharp'], mcps: [], plugins: [] }, fullEnv, {});
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.blockers, []);
});

test('computeClosure follows an agent->agent chain and terminates on a cycle', () => {
    const g = {
        skills: { s1: { mcps: [], plugins: [] }, s2: { mcps: [], plugins: [] } },
        agents: {
            a1: { skills: ['s1'], skillsSource: 'x', agents: ['a2'], mcps: [], plugins: [] },
            a2: { skills: ['s2'], skillsSource: 'x', agents: ['a1'], mcps: [], plugins: [] }, // cycle back to a1
        },
        rules: {}, catalog: { mcps: [], plugins: [] },
    };
    const c = computeClosure(g, { agents: ['a1'] });
    assert.ok(c.agents.includes('a2'), 'a1 pulls a2');
    assert.ok(c.skills.includes('s1') && c.skills.includes('s2'), 'skills pulled through the agent chain');
    // if this test returns at all, the cycle terminated
});

const { emitSelectionFile } = stackSelect;

test('emitSelectionFile produces Component B selection lines', () => {
    const text = emitSelectionFile({ skills: ['csharp'], agents: ['aspnet-implementer'], rules: ['csharp-conventions'], mcps: ['alfred-navigation'], plugins: ['csharp-lsp'] });
    const lines = text.trim().split('\n');
    assert.ok(lines.includes('skill csharp'));
    assert.ok(lines.includes('agent aspnet-implementer'));
    assert.ok(lines.includes('mcp alfred-navigation'));
    assert.ok(lines.includes('plugin csharp-lsp'));
    assert.ok(lines.includes('rule csharp-conventions'));
});

test('CLI prints a clean error and exits 1 on a missing selection file', () => {
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', '/no/such/raw.json'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /cannot read selection/);
    assert.ok(!/at Object\.|at Module\./.test(r.stderr), 'no raw stack trace');
});

test('CLI refuses a selection that is not a JSON object, naming the file', () => {
    // null failed on its first key with a raw TypeError; an array or a scalar emitted the baseline alone, exit 0.
    const dir = tempDir('stacksel-shape-');
    const shapes: Record<string, string> = { null: 'null', scalar: '"csharp"', array: '["csharp"]' };
    for (const [name, text] of Object.entries(shapes))
    {
        const rawFile = path.join(dir, `${name}.json`);
        fs.writeFileSync(rawFile, text);
        const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--emit', path.join(dir, 'sel.txt')], { encoding: 'utf8' });
        assert.strictEqual(r.status, 1, `${name}: ${r.stdout}`);
        assert.match(r.stderr, /cannot read selection .*: not a JSON object/, name);
        assert.ok(!/TypeError|at Object\.|at Module\./.test(r.stderr), `${name}: no raw stack trace`);
        assert.ok(!fs.existsSync(path.join(dir, 'sel.txt')), `${name}: nothing is emitted`);
    }
});

// The prerequisite names the setup page, which keeps the install route current, in place of one command that can go stale.
test('the claude prerequisite points at the setup page, not an npm install', () => {
    const claude = stackSelect.HARD_PREREQS.find((p) => p.bin === 'claude');
    assert.ok(claude, 'claude is a hard prerequisite');
    assert.strictEqual(claude.how, 'install Claude Code (https://code.claude.com/docs/en/setup)');
});

// The configure skill's cascade: dropping an item offers what it alone pulled
// in (orphans), while anything a kept item still needs stays locked.
const { findOrphans } = stackSelect;

// r1 -> a1 -> s1 -> m1; r2 -> s1; s2 is a free-standing direct pick.
const orphanGraph = {
    skills: { s1: { mcps: ['m1'], plugins: [] }, s2: { mcps: [], plugins: [] } },
    agents: { a1: { skills: ['s1'], skillsSource: 'x', agents: [], mcps: [], plugins: [] } },
    rules: {
        r1: { skills: [], agents: ['a1'], mcps: [], plugins: [] },
        r2: { skills: ['s1'], agents: [], mcps: [], plugins: [] },
    },
    catalog: { mcps: ['m1'], plugins: [] },
};
const orphanInstalled = computeClosure(orphanGraph, { rules: ['r1', 'r2'], skills: ['s2'] });

test('a dropped rule orphans only what nothing kept still needs', () => {
    const remaining = { ...orphanInstalled, rules: ['r2'] };
    const orphans = findOrphans(orphanGraph, remaining, { rules: ['r1'] });
    assert.deepStrictEqual(orphans.map(o => `${o.category} ${o.name}`), ['agent a1'], 'a1 was only r1\'s; s1 and m1 stay - r2 still needs them');
    assert.match((orphans[0] as { why: string }).why, /required by rule r1/);
});

test('dropping every dependent cascades transitively; direct picks never orphan', () => {
    const remaining = { ...orphanInstalled, rules: [] };
    const names = findOrphans(orphanGraph, remaining, { rules: ['r1', 'r2'] }).map(o => `${o.category} ${o.name}`).sort();
    assert.deepStrictEqual(names, ['agent a1', 'mcp m1', 'skill s1'], 'the whole chain orphans in one pass');
    assert.ok(!names.includes('skill s2'), 'the direct pick s2 is untouched');
});

// The presentation table is emitted by the tool so alignment never depends on a
// markdown renderer - every row must share the exact separator positions.
test('emitTable emits a perfectly aligned, fully labeled layer table', () => {
    const table = emitTable(orphanGraph, 'skills', { raw: { rules: ['r2'], skills: ['s2'] } });
    const lines = table.trimEnd().split('\n');
    const pos = (l: string) => JSON.stringify([...l].flatMap((c, i) => (c === '|' ? [i] : [])));
    for (const l of lines.slice(2, -3)) assert.strictEqual(pos(l), pos(lines[0] as string), `separators shear on: ${l}`);
    // the trailing footer names the row count so a truncated display is self-evident; the counts line sits above it (F21)
    assert.strictEqual(lines[lines.length - 1], `total: ${lines.length - 5} skills - if fewer rows are visible above, the render was truncated: re-paste it verbatim`, 'row-count footer');
    assert.match(lines[lines.length - 2] as string, /^counts: /);
    assert.match(lines[0] as string, /# \| skill/, 'header names the layer singular');
    assert.match(table, /1 \| s1 +\| required +\| rule r2/, 's1 is closure-locked with its reason');
    assert.match(table, /2 \| s2 +\| added +\| -/, 's2 is a bare direct pick');
    const cfg = emitTable(orphanGraph, 'skills', { raw: { rules: ['r2'] }, installed: { skills: ['s1'] } });
    assert.match(cfg, /installed/, 'configure mode swaps the column');
    assert.match(cfg, /1 \| s1 +\| yes +\| rule r2/, 'installed + still-required');
    assert.strictEqual(stackSelect.emitTable(orphanGraph, 'nope', {}), null, 'unknown layer returns null');
});

// No row may ever be labeled `suggested`: an agent naming a skill must not put it into an
// install. The walk offered `dotnet-aspire` to a devops project with no Aspire and
// `angular-security` to a WinForms one - a need is proven by the evidence scan against the
// project's own manifests, or seeded per stack, never inferred from a body.

test('an install-time need is proven, never suggested by an agent naming a skill', () => {
    const raw = {
        rules: ['csharp-conventions', 'dotnet-repair-agents', 'typescript-conventions', 'angular-conventions', 'angular-styling-conventions', 'angular-repair-agents'],
        agents: ['aspnet-solution-designer', 'aspnet-implementer', 'aspnet-verifier', 'dotnet-build-error-resolver', 'dotnet-test-failure-resolver', 'web-angular-solution-designer', 'web-angular-implementer', 'web-angular-verifier', 'ng-build-error-resolver', 'angular-test-resolver', 'code-style-analyzer'],
    };
    const table = emitTable(graph, 'skills', { raw, recs: recommendations, stacks: ['aspnet', 'web-angular'] });
    const rowOf = (name: string) => table.split('\n').find(l => new RegExp(`\\| ${name} `).test(l)) || '';

    assert.doesNotMatch(table, /suggested/, 'the suggested status is gone from every layer table');
    // the full catalog is still shown - a skill nothing selected is a plain addable row
    for (const s of ['dotnet-wpf', 'database-conventions', 'ionic', 'dotnet-minimal-api', 'dotnet-project-setup'])
    {
        assert.ok(rowOf(s), `${s} still appears in the full-catalog table`);
    }

    // and the real seeds still label their rows
    assert.match(rowOf('csharp'), /required/, 'a closure lock still reads required');
    assert.match(rowOf('angular-security'), /stack:web-angular/, 'a stack seed still reads as its stack');
});

// The evidence layer: gaps between what the scanner found and what is installed.
// missing = actionable add; unevidenced = advisory only (locked decision - never a removal).
const { findEvidenceGaps } = stackSelect;

test('findEvidenceGaps: missing vs unevidenced vs uncatalogued', () => {
    const foundMap = { skills: { 'dotnet-grpc': 'Grpc.AspNetCore in src/Api.csproj' }, mcps: {}, plugins: {} };
    const installed = { skills: ['dotnet-messaging', 'csharp'], mcps: [], plugins: [] };
    const gaps = findEvidenceGaps(evidenceCatalog, foundMap, installed);
    assert.deepStrictEqual(gaps.missing, [{ category: 'skill', name: 'dotnet-grpc', signal: 'Grpc.AspNetCore in src/Api.csproj' }], 'evidence found + not installed = missing');
    const unev = gaps.unevidenced.map(u => `${u.category} ${u.name}`);
    assert.deepStrictEqual(unev, ['skill dotnet-messaging'], 'installed + catalog-listed + no signal = advisory');
    assert.ok(!unev.includes('skill csharp'), 'no catalog entry -> never unevidenced');
    assert.ok(!gaps.missing.some(m => m.name === 'browser') && !unev.includes('mcp browser'), 'not installed + not found = nothing');
});

test('findJudgment: overlap only when both installed, dormant only when installed', () => {
    const { findJudgment } = stackSelect;
    const judgment = {
        overlaps: [{ items: ['mcp:browser', 'skill:browser-extension'], shared: 'drive a browser', gaps: { 'mcp:browser': 'automation + screenshots', 'skill:browser-extension': 'live debug of an open tab' } }],
        occasionBound: { 'skill:capacitor-release': 'release-time - store submission' },
    };
    const both = findJudgment(judgment, { mcps: ['browser'], skills: ['capacitor-release', 'browser-extension'] });
    assert.ok(both.some(l => l.startsWith('overlap: mcp browser + skill browser-extension - shared: drive a browser')), 'overlap line for an installed pair');
    assert.ok(both.some(l => /gap skill browser-extension: live debug of an open tab/.test(l)), 'each side\'s unique gap rides the line');
    assert.ok(both.some(l => l === 'dormant: skill capacitor-release - release-time - store submission'), 'dormant line for an installed occasion-bound item');
    const one = findJudgment(judgment, { mcps: ['browser'], skills: [] });
    assert.deepStrictEqual(one, [], 'no overlap with one side absent, no dormant when not installed');
});

test('emitTable: evidence label is pre-selected, below required, above recommended', () => {
    const evidence = { skills: { 'dotnet-web-backend': 'FAKE-SIGNAL', 'dotnet-grpc': 'Grpc.AspNetCore in src/Api.csproj', 'task-solve-cross': 'FAKE-SIGNAL-2' } };
    const recs = recommendations;
    const table = emitTable(graph, 'skills', { raw: { agents: ['aspnet-solution-designer'] }, recs, stacks: ['aspnet'], evidence });
    const rowOf = (name: string) => table.split('\n').find(l => new RegExp(`\\| ${name} `).test(l)) || '';
    assert.match(rowOf('dotnet-web-backend'), /required/, 'a closure lock beats evidence');
    assert.doesNotMatch(rowOf('dotnet-web-backend'), /FAKE-SIGNAL/, 'the lock reason wins the why column');
    assert.match(rowOf('dotnet-grpc'), /evidence +\| Grpc\.AspNetCore in src\/Api\.csproj/, 'evidence row carries its signal');
    assert.match(rowOf('task-solve-cross'), /evidence/, 'evidence beats the recommended seed label');
    // configure's installed mode keeps yes/- states; the signal informs the why column
    const cfg = emitTable(graph, 'skills', { raw: {}, installed: { skills: ['csharp'] }, evidence });
    const cfgRow = (name: string) => cfg.split('\n').find(l => new RegExp(`\\| ${name} `).test(l)) || '';
    assert.match(cfgRow('dotnet-grpc'), /\| - +\| Grpc\.AspNetCore in src\/Api\.csproj/, 'not-installed row shows the evidence as its why');
});

test('CLI --evidence-gaps prints both directions and dedupes vs stack-missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-evgaps-'));
    try
    {
        const foundFile = path.join(dir, 'found.json');
        const invFile = path.join(dir, 'installed.json');
        fs.writeFileSync(foundFile, JSON.stringify({ found: { skills: { 'dotnet-data-access': 'Npgsql in src/Api.csproj', 'dotnet-grpc': 'Grpc.AspNetCore in src/Api.csproj', 'dotnet-messaging': 'MassTransit in src/Api.csproj' }, mcps: {}, plugins: {} } }));
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: [], skills: ['dotnet-messaging', 'dotnet-openapi'], mcps: [], plugins: [], hooks: [] }));
        const catalogPath = path.join(import.meta.dirname, '..', 'meta', 'evidence.json');
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const base = ['--evidence-gaps', '--found', foundFile, '--catalog', catalogPath, '--installed', invFile, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json')];
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), ...base, '--recs', recsPath, '--stacks', 'aspnet'], { encoding: 'utf8' });
        assert.match(out, /^evidence-missing: skill dotnet-grpc - Grpc\.AspNetCore in src\/Api\.csproj, not installed$/m);
        assert.ok(!/evidence-missing: skill dotnet-data-access/.test(out), 'deduped - aspnet stack-missing already lists it');
        assert.ok(!/evidence-missing: skill dotnet-messaging/.test(out), 'installed - not missing');
        assert.match(out, /^no-evidence: skill dotnet-openapi - installed, no signal found \(advisory\)$/m);
        const noDedupe = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), ...base], { encoding: 'utf8' });
        assert.match(noDedupe, /evidence-missing: skill dotnet-data-access/, 'without --recs the line stays');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// The advisory tier must never overstate droppability: a no-evidence item the kept closure
// still requires names its holders, so 'your call' and 'closure-locked' can't diverge again
// (the angular-material-at-0.1.15 wording defect).
test('no-evidence lines name their closure holders', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-held-'));
    try
    {
        const foundFile = path.join(dir, 'found.json');
        const invFile = path.join(dir, 'installed.json');
        fs.writeFileSync(foundFile, JSON.stringify({ found: { skills: {}, mcps: {}, plugins: {} } }));
        // dotnet-data-access is catalog-listed and hard-held by aspnet-verifier's frontmatter
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: ['aspnet-verifier'], skills: ['dotnet-data-access', 'dotnet-performance'], mcps: [], plugins: [], hooks: [] }));
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--evidence-gaps', '--found', foundFile, '--catalog', path.join(import.meta.dirname, '..', 'meta', 'evidence.json'), '--installed', invFile, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json')], { encoding: 'utf8' });
        assert.match(out, /^no-evidence: skill dotnet-data-access - installed, no signal found \(advisory; held by agent aspnet-verifier\)$/m, 'a closure-held item names its holder');
        assert.match(out, /^no-evidence: skill dotnet-performance - installed, no signal found \(advisory\)$/m, 'an unheld item keeps the plain advisory');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('every evidence-catalog name resolves in the graph', () => {
    const skillKeys = new Set(Object.keys(graph.skills));
    for (const s of Object.keys(evidenceCatalog.skills || {})) assert.ok(skillKeys.has(s), `evidence skill '${s}' not in graph`);
    const mcpCatalog = new Set(graph.catalog.mcps);
    for (const m of Object.keys(evidenceCatalog.mcps || {})) assert.ok(mcpCatalog.has(m), `evidence mcp '${m}' not in catalog`);
    const pluginCatalog = new Set(graph.catalog.plugins);
    for (const p of Object.keys(evidenceCatalog.plugins || {})) assert.ok(pluginCatalog.has(p), `evidence plugin '${p}' not in catalog`);
});

// The inverse cascade: dropping a locked item honestly means dropping everything
// that still requires it - the configure flow turns a flat refusal into a consent-drop.
const { findDependents } = stackSelect;

test('findDependents names every kept rule/agent whose closure reaches the item', () => {
    const remaining = { ...orphanInstalled };
    const deps = findDependents(orphanGraph, remaining, 'skills', 's1').map(d => `${d.category} ${d.name}`).sort();
    assert.deepStrictEqual(deps, ['agent a1', 'rule r1', 'rule r2'], 'r2 directly, a1 directly, r1 via a1 - all transitive holders');
    assert.deepStrictEqual(findDependents(orphanGraph, remaining, 'skills', 's2'), [], 'a direct pick nothing needs has no dependents');
    const mcpDeps = findDependents(orphanGraph, remaining, 'mcps', 'm1').map(d => `${d.category} ${d.name}`).sort();
    assert.deepStrictEqual(mcpDeps, ['agent a1', 'rule r1', 'rule r2', 'skill s1'], 'an mcp counts its holding skills too');
});

test('CLI: --dependents prints the consent-drop list', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-deps-'));
    try
    {
        const graphFile = path.join(dir, 'graph.json');
        const rawFile = path.join(dir, 'raw.json');
        fs.writeFileSync(graphFile, JSON.stringify(orphanGraph));
        fs.writeFileSync(rawFile, JSON.stringify(orphanInstalled));
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--graph', graphFile, '--dependents', 'skill:s1'], { encoding: 'utf8' });
        assert.match(out, /^dependent: rule r2 - requires skill s1$/m);
        assert.match(out, /^dependent: agent a1 - requires skill s1$/m);
        assert.ok(!/dependent: .* s2/.test(out), 's2 has no dependents and appears nowhere');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI: required lines carry the category, --dropped prints the orphan lines', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-orphan-'));
    try
    {
        const graphFile = path.join(dir, 'graph.json');
        const rawFile = path.join(dir, 'raw.json');
        const droppedFile = path.join(dir, 'dropped.json');
        fs.writeFileSync(graphFile, JSON.stringify(orphanGraph));
        fs.writeFileSync(rawFile, JSON.stringify({ ...orphanInstalled, rules: ['r2'] }));
        fs.writeFileSync(droppedFile, JSON.stringify({ rules: ['r1'] }));
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--graph', graphFile, '--dropped', droppedFile], { encoding: 'utf8' });
        assert.match(out, /^orphan: agent a1 - required by rule r1 \(dropped\)/m, 'the orphan is named with its category and why');
        assert.ok(!/orphan: (skill s1|mcp m1)/.test(out), 'still-needed items are not offered as orphans');

        const reqRaw = path.join(dir, 'req.json');
        fs.writeFileSync(reqRaw, JSON.stringify({ rules: ['r1'] }));
        const reqOut = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', reqRaw, '--graph', graphFile], { encoding: 'utf8' });
        assert.match(reqOut, /^required: agent a1 - required by rule r1$/m, 'required lines are category-tagged');
        assert.match(reqOut, /^required: skill s1 - required by agent a1$/m);
        assert.match(reqOut, /^required: mcp m1 - required by skill s1$/m);
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI closure -> emitted file -> installer --print-plan agrees', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
    const rawFile = path.join(dir, 'raw.json');
    const selFile = path.join(dir, 'selection.txt');
    fs.writeFileSync(rawFile, JSON.stringify({ agents: ['aspnet-solution-designer'] }));
    try
    {
        execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--emit', selFile], { encoding: 'utf8' });
        const emitted = fs.readFileSync(selFile, 'utf8');
        // aspnet-solution-designer's frontmatter pulls dotnet-web-backend - the emitted file must list it
        assert.ok(emitted.split('\n').includes('skill dotnet-web-backend'));

        const seed = path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code.js');
        const root = path.join(import.meta.dirname, '..');
        // 2.1.6 K4: run from the throwaway dir, never the suite's own cwd - a git worktree of an installed checkout
        // (every .claude/worktrees/<x> this repo uses) is refused by the installer before any plan is printed.
        const plan = execFileSync(process.execPath, [seed, 'install', '--scope', 'project', '--selection', selFile, '--source', root, '--print-plan'], { encoding: 'utf8', cwd: dir });
        const planSkills = ((plan.match(/^plan skills:(.*)$/m) || [, ''])[1] as string).trim().split(/\s+/);
        assert.ok(planSkills.includes('dotnet-web-backend'), 'installer plan reflects the closed selection');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// The validate command's core: given the detected project stacks and the installed
// inventory, flag every installed artifact whose ENTIRE owning stack is absent. Shared
// items (an owner is present), non-stack deliberate extras, and always-baseline items survive.
const { findStackRedundant, findStackMissing } = stackSelect;

test('findStackRedundant flags whole-stack-absent installs, keeps shared/extra/baseline', () => {
    const installed = {
        rules: ['alfred-navigation', 'csharp-conventions', 'wpf-conventions'],
        agents: ['architecture-analyzer', 'aspnet-implementer', 'dotnet-build-error-resolver', 'wpf-implementer', 'wpf-solution-designer'],
        skills: ['csharp', 'dotnet-web-backend', 'dotnet-wpf'],
        mcps: ['navigation', 'my-own-server'],
        plugins: ['csharp-lsp'],
        hooks: ['guard-catastrophic-rm'],
    };
    const redundant = findStackRedundant(graph, recommendations, installed, ['aspnet']);
    const flagged = redundant.map(r => `${r.category} ${r.name}`).sort();
    assert.deepStrictEqual(flagged, [
        'agent wpf-implementer',
        'agent wpf-solution-designer',
        'rule wpf-conventions',
        'skill dotnet-wpf',
    ], 'only wpf-owned installs are redundant when only aspnet is detected');
    const names = new Set(redundant.map(r => r.name));
    assert.ok(!names.has('dotnet-build-error-resolver'), 'a shared aspnet+wpf item survives - aspnet is present');
    assert.ok(!names.has('csharp-conventions'), 'a rule owned by aspnet too survives');
    assert.ok(!names.has('my-own-server'), 'a non-stack-owned deliberate extra is never redundant');
    assert.ok(!names.has('alfred-navigation'), 'an always-baseline item is never redundant');
    assert.strictEqual(redundant.find(r => r.name === 'wpf-conventions')?.ownedBy, 'wpf', 'the reason names the owning stack');
});

// The curated general list: skills that are cross-stack by nature but happen to be pulled
// only by narrow closures (a wpf designer preloading the GoF skill, the data designer
// preloading dotnet-migrate). Listed in recommendations.json `general`; never flagged
// redundant - a false positive on a destructive command is worse than missed cleanup.
test('a general-listed skill is never redundant even when its only owner is absent', () => {
    const installed = {
        rules: [],
        agents: [],
        skills: ['csharp-design-patterns', 'dotnet-migrate', 'dotnet-hosted-services', 'dotnet-data-access', 'capture-usage-report', 'dotnet-wpf'],
        mcps: [], plugins: [], hooks: [],
    };
    const redundant = findStackRedundant(graph, recommendations, installed, ['aspnet']);
    const names = new Set(redundant.map(r => r.name));
    for (const s of ['csharp-design-patterns', 'dotnet-migrate', 'dotnet-hosted-services', 'dotnet-data-access', 'capture-usage-report'])
    {
        assert.ok(!names.has(s), `${s} is general - never redundant`);
    }
    assert.ok(names.has('dotnet-wpf'), 'a genuinely stack-specific skill is still flagged');
});

test('every general-list name resolves in the graph', () => {
    const skillKeys = new Set(Object.keys(graph.skills));
    for (const s of (recommendations.general || {}).skills || [])
    {
        assert.ok(skillKeys.has(s), `general skill '${s}' not in graph`);
    }
    assert.ok(((recommendations.general || {}).skills || []).length >= 1, 'the curated general set is present');
});

test('findStackMissing flags the detected stacks + baseline closure that is not installed', () => {
    // a partial aspnet install - some of its vertical and the baseline are absent
    const installed = {
        rules: ['csharp-conventions'],
        agents: ['aspnet-implementer'],
        skills: ['csharp'],
        mcps: ['navigation'],
        plugins: [],
        hooks: [],
    };
    const missing = findStackMissing(graph, recommendations, installed, ['aspnet']);
    const names = new Set(missing.map(m => `${m.category} ${m.name}`));
    assert.ok(names.has('plugin csharp-lsp'), 'the aspnet LSP plugin is missing');
    assert.ok(names.has('agent aspnet-verifier'), 'the aspnet vertical is incomplete');
    assert.ok(names.has('skill dotnet-web-backend'), 'the aspnet web hub is missing');
    assert.ok([...names].some(n => n.startsWith('rule alfred-')), 'missing always-baseline rules surface');
    assert.ok(!names.has('agent aspnet-implementer'), 'an installed item is never missing');
    assert.ok(!names.has('skill csharp'), 'an installed skill is never missing');
    assert.ok(![...names].some(n => n.includes('wpf')), 'undetected-stack items are NOT proposed as missing');
    assert.strictEqual(missing.find(m => m.name === 'csharp-lsp')?.neededBy, 'aspnet', 'the reason names who needs it');
    assert.strictEqual(missing.find(m => m.name === 'alfred-security')?.neededBy, 'baseline', 'baseline items are attributed to baseline');
});

test('CLI --missing prints per-category missing lines from an installed inventory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-missing-'));
    try
    {
        const invFile = path.join(dir, 'installed.json');
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: ['aspnet-implementer'], skills: ['csharp'], mcps: [], plugins: [], hooks: [] }));
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--missing', '--installed', invFile, '--recs', recsPath, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'), '--stacks', 'aspnet'], { encoding: 'utf8' });
        assert.match(out, /^missing: plugin csharp-lsp - needed by aspnet, not installed$/m);
        assert.ok(!/missing: agent aspnet-implementer/.test(out), 'an installed agent is not missing');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI: plugins written as {name,scope} - the shape validate step 1 mandates - read as installed', () => {
    // validate carries each plugin's scope into the inventory (an uninstall is scope-addressed),
    // but every --installed consumer compared the raw entries against bare names, so each object
    // matched nothing: --missing reported every installed plugin missing and --redundant never
    // saw one (measured on a live validate run, worked around by re-writing plain names).
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-plugin-scope-'));
    try
    {
        const invFile = path.join(dir, 'installed.json');
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [], plugins: [{ name: 'csharp-lsp', scope: 'project' }, { name: 'typescript-lsp', scope: 'project' }], hooks: [] }));
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const graphPath = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
        const run = (mode: string) => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), mode, '--installed', invFile, '--recs', recsPath, '--graph', graphPath, '--stacks', 'aspnet'], { encoding: 'utf8' });
        assert.ok(!/missing: plugin csharp-lsp/.test(run('--missing')), 'a scoped installed plugin is not missing');
        assert.match(run('--redundant'), /plugin typescript-lsp/, 'a scoped installed plugin is seen by the redundant pass');
        // A DISABLED plugin is a third state (validate.md step 1): never proposed as an install.
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [], hooks: [], plugins: [],
            plugins_disabled: [{ name: 'csharp-lsp', scope: 'project' }, 'superpowers'] }));
        const missing = run('--missing');
        assert.ok(!/missing: plugin csharp-lsp/.test(missing), 'a disabled stack plugin is not missing');
        assert.ok(!/missing: plugin superpowers/.test(missing), 'a disabled baseline plugin is not missing');
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [], hooks: [], plugins: [], plugins_disabled: ['superpowers'] }));
        assert.match(run('--missing'), /missing: plugin csharp-lsp/, 'an absent plugin still is');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI: a --selection built from that inventory keeps its {name,scope} plugins (validate step 11)', () => {
    // validate copies the step-1 inventory into final.json and emits from it; the --selection read
    // never normalized, so every plugin printed `unknown: plugin '[object Object]'` and was dropped
    // from selection.txt (measured on a temp project 2026-09-15).
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-sel-scope-'));
    try
    {
        const sel = path.join(dir, 'final.json');
        const emit = path.join(dir, 'selection.txt');
        const dropped = path.join(dir, 'dropped.json');
        fs.writeFileSync(sel, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [{ name: 'own-server' }, 'alfred-documentation'], hooks: [],
            plugins: [{ name: 'typescript-lsp', scope: 'project' }, { name: 'csharp-lsp', scope: 'user' }] }));
        fs.writeFileSync(dropped, JSON.stringify({}));
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', sel, '--emit', emit, '--dropped', dropped,
            '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json')], { encoding: 'utf8' });
        assert.ok(!/\[object Object\]/.test(out), `no object reads as a name:\n${out}`);
        const txt = fs.readFileSync(emit, 'utf8');
        assert.match(txt, /^plugin typescript-lsp$/m, 'a scoped plugin stays selected');
        assert.match(txt, /^plugin csharp-lsp$/m, 'every scoped plugin stays selected');
        assert.ok(!/^mcp /m.test(txt), 'no server is a catalog name since 2.10.1, an object entry included');
        assert.match(out, /^unknown: mcp 'own-server'/m, 'an object mcp entry is read by its name');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI --redundant --found: a plugin the scan matched is never redundant, so validate does not flip it back and forth', () => {
    // A .NET library repo confirmed as data only: csharp-lsp is stack-owned (aspnet, console, ...) but
    // no owner is detected, while --evidence-gaps would flag it evidence-missing the moment it is gone.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-redundant-found-'));
    try
    {
        const invFile = path.join(dir, 'installed.json');
        const foundFile = path.join(dir, 'found.json');
        fs.writeFileSync(invFile, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [], hooks: [], plugins: [{ name: 'csharp-lsp', scope: 'project' }, { name: 'typescript-lsp', scope: 'project' }] }));
        fs.writeFileSync(foundFile, JSON.stringify({ found: { skills: {}, mcps: {}, plugins: { 'csharp-lsp': 'src/Lib/Lib.csproj present' } } }));
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const base = [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--redundant', '--installed', invFile, '--recs', recsPath, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'), '--stacks', 'data'];
        const withFound = execFileSync(process.execPath, [...base, '--found', foundFile], { encoding: 'utf8' });
        assert.ok(!/redundant: plugin csharp-lsp/.test(withFound), `evidence proves use, like a detected owner:\n${withFound}`);
        assert.match(withFound, /^redundant: plugin typescript-lsp - owned by /m, 'no signal and no owner detected: still redundant');
        const without = execFileSync(process.execPath, base, { encoding: 'utf8' });
        assert.match(without, /^redundant: plugin csharp-lsp - owned by /m, 'no --found: the owner rule alone, as before');
        const unreadable = execFileSync(process.execPath, [...base, '--found', path.join(dir, 'absent.json')], { encoding: 'utf8' });
        assert.match(unreadable, /^redundant: plugin csharp-lsp - owned by /m, 'an unreadable --found is no evidence, never an error');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI --redundant prints per-category redundant lines from an installed inventory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-redundant-'));
    try
    {
        const invFile = path.join(dir, 'installed.json');
        fs.writeFileSync(invFile, JSON.stringify({ rules: ['wpf-conventions'], agents: ['wpf-implementer'], skills: ['dotnet-wpf', 'csharp'], mcps: [], plugins: [], hooks: [] }));
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--redundant', '--installed', invFile, '--recs', recsPath, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'), '--stacks', 'aspnet'], { encoding: 'utf8' });
        assert.match(out, /^redundant: rule wpf-conventions - owned by wpf, not detected$/m);
        assert.match(out, /^redundant: skill dotnet-wpf - owned by wpf, not detected$/m);
        assert.ok(!/redundant: skill csharp\b/.test(out), 'csharp is aspnet-owned and aspnet is detected - not redundant');
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('onPath resolves a real binary without a shell and rejects a nonexistent one', () => {
    const { onPath } = stackSelect;
    assert.strictEqual(onPath('node'), true, 'node runs this test suite, so it must be on PATH');
    assert.strictEqual(onPath('no-such-binary-alfred-code-test'), false);
});

test('detectEnvironment probes bins via the PATH walk (no /bin/bash dependency)', async () => {
    const { bins } = await stackSelect.detectEnvironment();
    assert.strictEqual(bins.node, true, 'all-false bins is the old /bin/bash-on-Windows failure signature');
    assert.strictEqual(bins.git, true);
});

// The guided walks live or die on these renders: a layer table that fails to render is
// what pushes the model into the prose-summary fallback the commands ban. Every layer
// must produce its full catalog with a row count matching the total footer, in both the
// setup shape (--recs/--stacks) and the configure shape (--installed).
test('every layer table renders its full catalog with a matching total footer, in setup and configure shapes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-tables-'));
    try
    {
        const rawFile = path.join(dir, 'raw.json');
        const invFile = path.join(dir, 'inv.json');
        fs.writeFileSync(rawFile, '{}');
        fs.writeFileSync(invFile, JSON.stringify({ skills: ['csharp'], agents: [], rules: [], mcps: [], plugins: [], hooks: [] }));
        const script = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
        const graphPath = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const shapes = {
            setup: ['--recs', recsPath, '--stacks', 'aspnet'],
            configure: ['--installed', invFile],
        };
        for (const layer of ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'])
        {
            for (const [shapeName, shapeArgs] of Object.entries(shapes))
            {
                const out = execFileSync(process.execPath, [script, '--selection', rawFile, '--graph', graphPath, '--table', layer, ...shapeArgs], { encoding: 'utf8' });
                const footer = out.match(new RegExp(`^total: (\\d+) ${layer}`, 'm'));
                assert.ok(footer, `${shapeName} ${layer}: total footer present`);
                const n = Number(footer[1]);
                // The MCP catalog is empty since 2.10.1 (the stack ships no server): its table renders, with no row.
                if (layer === 'mcps') assert.strictEqual(n, 0, `${shapeName} mcps: the stack ships no server`);
                else assert.ok(n > 0, `${shapeName} ${layer}: catalog is not empty`);
                const rows = out.split('\n').filter(l => /^\s*\d+ \|/.test(l)).length;
                assert.strictEqual(rows, n, `${shapeName} ${layer}: visible rows match the footer count`);
            }
        }
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a table still renders when --found and --dropped name missing files (advisory inputs warn, never kill the render)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-soft-'));
    try
    {
        const rawFile = path.join(dir, 'raw.json');
        const invFile = path.join(dir, 'inv.json');
        fs.writeFileSync(rawFile, '{}');
        fs.writeFileSync(invFile, JSON.stringify({ skills: [], agents: [], rules: [], mcps: [], plugins: [], hooks: [] }));
        const r = spawnSync(process.execPath, [
            path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile,
            '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'),
            '--table', 'skills', '--installed', invFile,
            '--dropped', path.join(dir, 'no-such-dropped.json'),
            '--found', path.join(dir, 'no-such-found.json'),
        ], { encoding: 'utf8' });
        assert.strictEqual(r.status, 0, `table render must survive missing advisory files (stderr: ${r.stderr})`);
        assert.match(r.stdout, /^total: \d+ skills/m, 'the table still carries its footer');
        assert.strictEqual(r.stderr.split('warning - cannot read --dropped').length - 1, 1, `named once: ${r.stderr}`);
        assert.match(r.stderr, /warning - cannot read --found/);
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// 'angular' is the display name; the stack key is 'web-angular'. A mistyped --stacks value used
// to seed nothing silently (every web-angular row rendered '-' with no hint).
test('CLI: an unknown --stacks name is named on stderr and the table still renders in full', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stacksel-stacks-'));
    const rawFile = path.join(dir, 'raw.json');
    fs.writeFileSync(rawFile, JSON.stringify({ skills: [], agents: [], rules: [], plugins: [] }));
    try
    {
        const args = [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'), '--table', 'rules', '--recs', path.join(import.meta.dirname, '..', 'meta', 'recommendations.json')];
        const bad = spawnSync(process.execPath, [...args, '--stacks', 'angular'], { encoding: 'utf8' });
        assert.strictEqual(bad.status, 0, bad.stderr);
        assert.match(bad.stderr, /unknown-stack 'angular'/, 'the unknown key is named');
        assert.match(bad.stdout, /^total: \d+ rules/m, 'the table still renders with its footer');
        const good = spawnSync(process.execPath, [...args, '--stacks', 'web-angular'], { encoding: 'utf8' });
        assert.ok(!/unknown-stack/.test(good.stderr), 'a real key is silent');
        assert.match(good.stdout, /\| angular-conventions\s+\| stack:web-angular/, 'the real key seeds its rows');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A plugin the installer adds beside the core on every run (CORE_DEP_PLUGINS, read into the graph as
// catalog.dependencyPlugins) is never something to pick or drop. Which plugin that is changes with the
// release (R72 took superpowers out), so the graph here names one itself: this pins the row status.
test('a plugin the core carries beside it gets its own row status, in both table modes', () => {
    const dir = tempDir('deprow-');
    const sel = path.join(dir, 'raw.json');
    const inv = path.join(dir, 'inv.json');
    const graphPath = path.join(dir, 'graph.json');
    const companion = graph.catalog.plugins.find((p) => p !== 'superpowers');
    fs.writeFileSync(graphPath, JSON.stringify({ ...graph, catalog: { ...graph.catalog, dependencyPlugins: [companion] } }));
    fs.writeFileSync(sel, JSON.stringify({ skills: [], rules: ['alfred-navigation'], agents: [], mcps: [], plugins: [], hooks: [] }));
    fs.writeFileSync(inv, JSON.stringify({ plugins: [companion], skills: [], agents: [], rules: [], mcps: [], hooks: [] }));
    const script = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
    const rowOf = (out: string) => out.split('\n').find((l) => l.split('|')[1] && (l.split('|')[1] as string).trim() === companion) as string;

    const row = rowOf(execFileSync(process.execPath, [script, '--selection', sel, '--graph', graphPath, '--table', 'plugins'], { encoding: 'utf8' }));
    assert.ok(/\bdependency\b/.test(row), `the row must say dependency, got: ${row}`);
    assert.ok(/cannot be dropped/.test(row), `the row must say it cannot be dropped, got: ${row}`);
    assert.ok(!/required by/.test(row), 'it must not read like a pick the closure happens to force');

    const irow = rowOf(execFileSync(process.execPath, [script, '--selection', sel, '--graph', graphPath, '--table', 'plugins', '--installed', inv], { encoding: 'utf8' }));
    assert.ok(/\byes\b/.test(irow), `installed mode keeps its own state column, got: ${irow}`);
    assert.ok(/installed beside alfred-code@envoydev on every run/.test(irow), `installed mode still says where it came from, got: ${irow}`);
    assert.ok(!/carried by/.test(row + irow), 'the core carries no plugin - the installer adds it beside the core');
});

// 2.2.0 (the user's ruling of 2026-10-06, superseding R27): claude-hud is an optional pick the walk marks
// `recommended` - the one always-baseline plugin seed - and nothing is a `dependency` row; the LSP pair is
// suggested on evidence, and superpowers (R109) is no pick at all.
test('claude-hud is a recommended pick, no plugin is a dependency row, and the LSP pair is optional', () => {
    const dir = tempDir('deprow-hud-');
    const sel = path.join(dir, 'raw.json');
    fs.writeFileSync(sel, JSON.stringify({ skills: [], rules: [], agents: [], mcps: [], plugins: [], hooks: [] }));
    const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
    const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', sel, '--table', 'plugins', '--recs', recsPath,
        '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'), '--managed-file', path.join(dir, 'no-managed.json')], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_PROJECT_DIR: dir } });   // no alfred-mods in any settings source: the managed tier is a missing file
    const rowOf = (name: string) => out.split('\n').find((l) => l.split('|')[1] && (l.split('|')[1] as string).trim() === name) || '';
    assert.match(rowOf('claude-hud'), /\|\s*recommended\s*\|/, `claude-hud row: ${rowOf('claude-hud')}`);
    assert.doesNotMatch(out, /\|\s*dependency\s*\|/, 'no plugin is a dependency row');
    for (const name of ['csharp-lsp', 'typescript-lsp'])
        assert.match(rowOf(name), /\|\s*-\s*\|/, `${name} is optional - no evidence, no stack, not selected: ${rowOf(name)}`);
    assert.deepStrictEqual(recommendations.always.plugins || [], ['claude-hud'], 'claude-hud is the one always-baseline plugin seed');
});

// R109: superpowers left every selection surface in 2.0.0 - no seed, no suggestion, no closure, no
// catalog row. It is no retirement either: an installed copy is the user's own and never touched, and
// a selection that still names it drops it with the one 'unknown' line every stale item gets.
test('superpowers is in no selection surface: no seed, no suggestion, no closure, no catalog row', () => {
    const recs = recommendations;
    assert.ok(!((recs.general || {}).plugins || []).includes('superpowers'), 'not suggested');
    assert.ok(!(recs.always.plugins || []).includes('superpowers'), 'never an always seed');
    for (const [st, sel] of Object.entries(recs.stacks)) assert.ok(!(sel.plugins || []).includes('superpowers'), `never a ${st} seed`);
    assert.ok(!(computeClosure(graph, recs.always).plugins || []).includes('superpowers'), 'no baseline rule, skill or seat cites it');
    for (const sel of Object.values(recs.stacks)) assert.ok(!(computeClosure(graph, sel).plugins || []).includes('superpowers'), 'no stack closure reaches it');
    assert.ok(!(graph.catalog.dependencyPlugins || []).includes('superpowers'), 'not a companion the installer adds on every run');
    assert.ok(!graph.catalog.plugins.includes('superpowers'), 'not in the catalog');

    const dir = tempDir('sp-row-');
    const sel = path.join(dir, 'raw.json');
    fs.writeFileSync(sel, JSON.stringify({ ...recs.always, plugins: ['superpowers', 'csharp-lsp'] }));
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', sel, '--table', 'plugins',
        '--recs', path.join(import.meta.dirname, '..', 'meta', 'recommendations.json'), '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json')], { encoding: 'utf8' });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = `${r.stdout}\n${r.stderr}`;
    assert.ok(!out.split('\n').some((l) => l.split('|')[1] && (l.split('|')[1] as string).trim() === 'superpowers'), `no table row: ${out}`);
    assert.strictEqual(out.split('\n').filter((l) => /^unknown: plugin 'superpowers'/.test(l)).length, 1, `an old pick is dropped with one line: ${out}`);
});

// R72, validate's side: an install that has superpowers keeps it. The redundant pass never proposes
// removing it (no stack owns it, and it is on the general list) and the missing pass never proposes
// adding it (nothing the baseline or a detected stack carries needs it).
test('validate proposes neither removing nor adding superpowers, whatever stacks are detected', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-validate-'));
    try
    {
        const inv = path.join(dir, 'installed.json');
        const run = (mode: string, stacks: string | null) => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), mode, '--installed', inv,
            '--recs', path.join(import.meta.dirname, '..', 'meta', 'recommendations.json'), '--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json'),
            ...(stacks ? ['--stacks', stacks] : [])], { encoding: 'utf8' });
        fs.writeFileSync(inv, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [], hooks: [], plugins: [{ name: 'superpowers', scope: 'user' }] }));
        for (const stacks of [null, 'aspnet', 'web-angular,devops'])
            assert.doesNotMatch(run('--redundant', stacks), /superpowers/, `an installed superpowers is never redundant (stacks: ${stacks || 'none'})`);
        fs.writeFileSync(inv, JSON.stringify({ rules: [], agents: [], skills: [], mcps: [], hooks: [], plugins: [] }));
        for (const stacks of [null, 'aspnet'])
            assert.doesNotMatch(run('--missing', stacks), /missing: plugin superpowers/, `an absent superpowers is never missing (stacks: ${stacks || 'none'})`);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the recommended hook set is the whole catalog - a walk that takes it switches nothing off', () => {
    const recs = recommendations;
    const missing = (graph.catalog.hooks || []).filter(h => !(recs.always.hooks || []).includes(h));
    assert.deepEqual(missing, [],
        'a catalog hook the recommendation leaves out lands in ALFRED_CODE_HOOKS_OFF on every default setup');
});

// Phase 8 T4: the installer's read-back lists what the user switched off as `left_out` - a seat
// denied, an item of a parked entry. That is on disk, never MISSING: validate proposing it every run
// would re-enable what the user turned off.
test('findStackMissing: a left_out item is switched off here, never missing', () => {
    const installed = { rules: ['csharp-conventions'], agents: ['aspnet-implementer'], skills: ['csharp'], mcps: ['navigation'], plugins: [], hooks: [],
        left_out: ['agent aspnet-verifier', 'skill dotnet-web-backend'] };
    const names = new Set(findStackMissing(graph, recommendations, installed, ['aspnet']).map(m => `${m.category} ${m.name}`));
    assert.ok(!names.has('agent aspnet-verifier'), 'a denied seat is not proposed back');
    assert.ok(!names.has('skill dotnet-web-backend'), 'a parked entry item is not proposed back');
    assert.ok(names.has('plugin csharp-lsp'), 'everything else still is');
});

test('findStackMissing: a parked MCP entry is that server switched off here, never missing', () => {
    const installed = { rules: [], agents: [], skills: [], mcps: ['navigation'], plugins: [], hooks: [], plugins_disabled: ['chrome-control'] };
    const names = new Set(findStackMissing(graph, recommendations, installed, ['web-angular']).map(m => `${m.category} ${m.name}`));
    assert.ok(!names.has('mcp browser'), 'the parked engine entry folds onto its catalog row');
});

// Task 18a: setup suggests what to install BEFORE anything is installed, with validate's own two
// passes - so there is no --installed inventory yet. Left out, both passes read an empty install:
// every seed and every matched signal is a suggestion, each line carrying its reason.
test('CLI --missing and --evidence-gaps run in a fresh-install mode when --installed is left out', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-fresh-'));
    try
    {
        const foundFile = path.join(dir, 'found.json');
        fs.writeFileSync(foundFile, JSON.stringify({ found: { skills: { 'dotnet-grpc': 'Grpc.AspNetCore in src/Api.csproj', 'dotnet-data-access': 'Npgsql in src/Api.csproj' }, mcps: {}, plugins: {} } }));
        const recsPath = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
        const graphArgs = ['--graph', path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json')];
        const cli = (args: string[]) => spawnSyncNode([path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), ...args, ...graphArgs]);

        const missing = cli(['--missing', '--recs', recsPath, '--stacks', 'aspnet']);
        assert.strictEqual(missing.status, 0, missing.stderr);
        // M1: the baseline is every install's - the walk tables lock or pre-select each item - so a fresh
        // install gets ONE count line for it, and the stack seeds and evidence rows stay readable.
        assert.ok(!/needed by baseline/.test(missing.stdout), `no per-item baseline line in fresh mode:\n${missing.stdout}`);
        const count = /^baseline: (\d+) item\(s\) every install carries - the walk locks or pre-selects each one$/m.exec(missing.stdout);
        assert.ok(count && Number(count[1]) > 10, `one count line: ${missing.stdout}`);
        assert.ok(!/superpowers/.test(missing.stdout), 'R72: superpowers is suggested in the plugins table, never pre-selected here');
        // Over an install (validate) every missing baseline item is still its own line - it is a real gap there.
        const inv = path.join(dir, 'installed.json');
        fs.writeFileSync(inv, JSON.stringify({ skills: [], agents: [], rules: [], mcps: [], plugins: [] }));
        const over = cli(['--missing', '--installed', inv, '--recs', recsPath, '--stacks', 'aspnet']);
        assert.match(over.stdout, /^missing: rule alfred-security - needed by baseline, not installed$/m);
        assert.ok(!/^baseline: /m.test(over.stdout));
        assert.match(missing.stdout, /^missing: plugin csharp-lsp - needed by aspnet, not installed$/m, 'a detected stack seed is suggested, with its reason');

        const gaps = cli(['--evidence-gaps', '--found', foundFile, '--catalog', path.join(import.meta.dirname, '..', 'meta', 'evidence.json'), '--recs', recsPath, '--stacks', 'aspnet']);
        assert.strictEqual(gaps.status, 0, gaps.stderr);
        assert.match(gaps.stdout, /^evidence-missing: skill dotnet-grpc - Grpc\.AspNetCore in src\/Api\.csproj, not installed$/m, 'a matched signal is suggested with the manifest that proved it');
        assert.ok(!/no-evidence:/.test(gaps.stdout), 'nothing is installed, so nothing is unevidenced');
        assert.ok(!/evidence-missing: skill dotnet-data-access/.test(gaps.stdout), 'what --missing already suggests (the aspnet seed) is not suggested twice');
        assert.match(missing.stdout, /^missing: skill dotnet-data-access - needed by aspnet, not installed$/m, '... because --missing carries it');

        const noRecs = cli(['--missing']);
        assert.strictEqual(noRecs.status, 2, 'the recommendations are still required');
        assert.match(noRecs.stderr, /--missing needs --recs/);
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

function spawnSyncNode(args: string[])
{
    return spawnSync(process.execPath, args, { encoding: 'utf8' });
}

// Audit 2026-10-20b (plugins): typescript-lsp names a server it does not ship - the same prerequisite row as csharp-lsp,
// init's to install, with the TypeScript 6 the server reads its tsserver.js from (7 ships none).
test('typescript-lsp needs typescript-language-server, and init installs it with TypeScript 6', () => {
    const bins = { node: true, npx: true, git: true, claude: true, uvx: true };
    const selection = { skills: [], mcps: [], plugins: ['typescript-lsp'] };
    const plain = evaluatePrereqs(selection, { bins, envs: { CONTEXT7_API_KEY: true } }, {});
    assert.deepStrictEqual(plain.blockers, [{ need: 'typescript-language-server', how: 'npm install -g typescript-language-server typescript@6' }]);
    const deferred = evaluatePrereqs(selection, { bins, envs: { CONTEXT7_API_KEY: true } }, { deferInit: true });
    assert.deepStrictEqual([deferred.blockers, deferred.deferred.map(b => b.need)], [[], ['typescript-language-server']]);
    const present = evaluatePrereqs(selection, { bins: { ...bins, 'typescript-language-server': true }, envs: { CONTEXT7_API_KEY: true } }, {});
    assert.strictEqual(present.ok, true);
    assert.ok(!evaluatePrereqs({ skills: [], mcps: [], plugins: [] }, { bins, envs: {} }, {}).blockers.length, 'not asked without the plugin');
});

// Task 18a: /alfred-code:init installs csharp-ls and typescript-language-server in the session after setup, so setup's
// prerequisite check must not refuse the install over them - it names them as init's instead.
// Every other caller (configure, validate) keeps them as blockers.
test('--defer-init moves what init installs out of the blockers, and names it', () => {
    const selection = { skills: [], mcps: [], plugins: ['csharp-lsp', 'typescript-lsp'] };
    const bins = { node: true, git: true, claude: true, 'csharp-ls': false, 'typescript-language-server': false };
    const plain = evaluatePrereqs(selection, { bins, envs: {} }, {});
    assert.deepStrictEqual(plain.blockers.map(b => b.need).sort(), ['csharp-ls tool', 'typescript-language-server'], 'without the flag both still block');
    const deferred = evaluatePrereqs(selection, { bins, envs: {} }, { deferInit: true });
    assert.deepStrictEqual(deferred.blockers, [], 'with it neither blocks');
    assert.deepStrictEqual(deferred.deferred.map(b => b.need).sort(), ['csharp-ls tool', 'typescript-language-server']);
    assert.strictEqual(deferred.ok, true);
    const hard = evaluatePrereqs(selection, { bins: { ...bins, git: false }, envs: {} }, { deferInit: true });
    assert.deepStrictEqual(hard.blockers.map(b => b.need), ['git'], 'what init does NOT install still blocks');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-defer-'));
    try
    {
        const sel = path.join(dir, 'raw.json');
        fs.writeFileSync(sel, JSON.stringify({ skills: [], rules: [], agents: [], mcps: [], plugins: ['csharp-lsp'], hooks: [] }));
        // An empty PATH: every binary reads as absent, so csharp-ls is deferred and node/git/claude block.
        const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', sel, '--check', '--defer-init'],
            { encoding: 'utf8', env: { PATH: dir, HOME: dir } });
        assert.match(r.stdout, /^init: csharp-ls tool -> \/alfred-code:init installs it in the next session$/m);
        assert.ok(!/BLOCKER: csharp-ls/.test(r.stdout), 'csharp-ls is not a blocker here');
        assert.match(r.stdout, /^prereqs: BLOCKED - \d+ blocker\(s\), \d+ warning\(s\), 1 left to \/alfred-code:init$/m);
    }
    finally
    {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// A SERVER CAN BRING THE SKILL THAT TEACHES IT (meta/stack-manifest.json mcps[].skills, read into the
// graph's `mcps` block): the desktop servers bring desktop-automation, so the skill arrives wherever
// either server does - a walk's seed, an --add - and a configure drop cascades both ways.
test('a server pulls the skill it brings; dropping the server orphans it, and the skill names the server as its dependent', () => {
    const { findDependents, findOrphans } = stackSelect;
    const g = {
        skills: { 'desktop-automation': { mcps: [], plugins: [] }, csharp: { mcps: [], plugins: [] } },
        agents: {}, rules: {},
        mcps: { 'windows-control': { skills: ['desktop-automation'] }, 'macos-control': { skills: ['desktop-automation'] } },
        catalog: { mcps: ['windows-control', 'macos-control', 'navigation'], plugins: [], hooks: [] },
    };
    const c = computeClosure(g, { mcps: ['macos-control'] });
    assert.deepStrictEqual(c.skills, ['desktop-automation']);
    assert.strictEqual(c.reasons['desktop-automation'], 'required by mcp macos-control');
    assert.deepStrictEqual(computeClosure(g, { mcps: ['navigation'] }).skills, [], 'a server that brings nothing pulls nothing');
    assert.deepStrictEqual(computeClosure({ ...g, mcps: undefined }, { mcps: ['windows-control'] }).skills, [], 'a graph with no mcps block (an older release) still closes');
    assert.deepStrictEqual(findDependents(g, { mcps: ['windows-control'], skills: ['desktop-automation'] }, 'skills', 'desktop-automation'),
        [{ category: 'mcp', name: 'windows-control' }]);
    const orphans = findOrphans(g, { skills: ['desktop-automation', 'csharp'], mcps: [] }, { mcps: ['windows-control'] });
    assert.deepStrictEqual(orphans.map((o) => `${o.category} ${o.name}`), ['skill desktop-automation']);
});

// Re-verify 4 T4: the installer loads this module for its closure, and it replaced the process-wide fs.readFileSync with
// one that turned every utf8 read's CRLF into LF - so the installer's snapshot of a CRLF .mcp.json lost its line ends. The
// module reads only JSON, which parses either way; loading it changes nothing another module reads.
test('loading stack-select.js leaves the process-wide fs.readFileSync as it was', () =>
{
    const code = `const fs = require('fs'); const read = fs.readFileSync; require(${JSON.stringify(path.join(import.meta.dirname, '..', 'scripts', 'stack-select-command.mts'))}); process.exit(fs.readFileSync === read ? 0 : 3);`;
    const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `fs.readFileSync was replaced (exit ${r.status}) ${r.stderr}`);
});

// --forge-cli: the CLI the origin's forge needs, named by the prerequisite check when the installer cannot install it.
test('prereq names glab for a gitlab origin', () => {
    const sel = { skills: [], mcps: [], plugins: [] };
    const manual = { action: 'manual', cli: 'glab', need: 'Homebrew', how: 'install Homebrew, then brew install glab (macOS)' };
    const w = evaluatePrereqs(sel, { ...fullEnv, forgeCli: manual }, { forgeCli: true }).warnings;
    assert.deepStrictEqual(w, [{ need: 'Homebrew', how: 'install Homebrew, then brew install glab (macOS)' }]);
    assert.deepStrictEqual(evaluatePrereqs(sel, { ...fullEnv, forgeCli: manual }, {}).warnings, [], 'not asked for, not named');
});

test('no prereq for an unknown forge', () => {
    const sel = { skills: [], mcps: [], plugins: [] };
    for (const plan of [{ action: 'none' }, { action: 'present', cli: 'gh' }, { action: 'brew', cli: 'glab', formula: 'glab' }, undefined])
        assert.deepStrictEqual(evaluatePrereqs(sel, { ...fullEnv, forgeCli: plan }, { forgeCli: true }).warnings, [], JSON.stringify(plan));
});

// Workspace layering (plan Task 15): a child's walk reads its parent's set through --inherited, the parent's read-back.
test("stack-select --table marks a row the parent holds 'from root' in fresh mode", () => {
    const dir = tempDir('inherited-');
    const sel = path.join(dir, 'raw.json');
    const inh = path.join(dir, 'parent.json');
    const inv = path.join(dir, 'inv.json');
    fs.writeFileSync(sel, JSON.stringify({ skills: [], rules: ['alfred-navigation'], agents: [], mcps: [], plugins: [], hooks: [] }));
    fs.writeFileSync(inh, JSON.stringify({ skills: ['sqlite', 'javascript'], rules: [], agents: [], mcps: [], plugins: [{ name: 'alfred-code' }], hooks: [], root: 'x', failures: 0 }));
    fs.writeFileSync(inv, JSON.stringify({ skills: ['sqlite', 'npm'], rules: [], agents: [], mcps: [], plugins: [], hooks: [] }));
    const script = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
    const graphPath = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
    const statusOf = (out: string, name: string) => { const l = out.split('\n').find((x: string) => x.split('|')[1] && (x.split('|')[1] as string).trim() === name); return l && (l.split('|')[2] as string).trim(); };
    const table = (...extra: string[]) => execFileSync(process.execPath, [script, '--selection', sel, '--graph', graphPath, '--table', 'skills', ...extra], { encoding: 'utf8' });
    const fresh = table('--inherited', inh);
    assert.strictEqual(statusOf(fresh, 'sqlite'), 'from root', fresh);
    assert.strictEqual(statusOf(table(), 'sqlite'), '-', 'no parent, no mark');
    const installed = table('--inherited', inh, '--installed', inv);
    assert.deepStrictEqual(['sqlite', 'javascript', 'npm'].map((n) => statusOf(installed, n)), ['from root', 'ignored', 'yes'], installed);
});

// A child copies no rule its parent holds, so a rule missing from its inventory is ignored only where its record says so.
test("stack-select --table: a parent's rule is 'ignored' in a child only where the child ignores it", () => {
    const child = tempDir('inherited-rules-');
    const file = (name: string, value: unknown) => { const f = path.join(child, name); fs.writeFileSync(f, JSON.stringify(value)); return f; };
    const none = { skills: [], rules: [], agents: [], mcps: [], plugins: [], hooks: [] };
    const sel = file('raw.json', none);
    const inv = file('inv.json', none);
    const inh = file('parent.json', { ...none, rules: ['javascript-conventions', 'angular-conventions'], root: 'x', failures: 0 });
    fs.mkdirSync(path.join(child, '.alfred'));
    fs.writeFileSync(path.join(child, '.alfred', 'workspace.json'), JSON.stringify({ parent: '..', ignore: { rule: ['angular-conventions'] } }));
    const script = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
    const run = (...extra: string[]) => execFileSync(process.execPath, [script, '--selection', sel, '--table', 'rules', '--installed', inv, '--inherited', inh, ...extra], { encoding: 'utf8', cwd: child, env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
    const statusOf = (out: string, name: string) => out.split('\n').map((l) => l.split('|').map((c) => c.trim())).find((c) => c[1] === name)?.[2];
    assert.deepStrictEqual(['javascript-conventions', 'angular-conventions', 'sql-conventions'].map((n) => statusOf(run(), n)), ['from root', 'ignored', '-']);
    assert.strictEqual(statusOf(run('--ignored-in', child), 'angular-conventions'), 'ignored', 'a child named from elsewhere');
});

// R066 (burn-down 2026-11-04): a parent read-back that exited 0 while reporting failures, unreadable files or a blind
// plugin listing still marked rows `from root` the install then never inherits (its readPlan refuses such a plan).
test('R066: an inherited plan reporting failures prints one !! line and is treated as none', () => {
    const dir = tempDir('inherited-bad-');
    const sel = path.join(dir, 'raw.json');
    fs.writeFileSync(sel, JSON.stringify({ skills: [], rules: [], agents: [], mcps: [], plugins: [], hooks: [] }));
    const script = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
    const graphPath = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
    const set = { skills: ['sqlite'], rules: [], agents: [], mcps: [], plugins: [], hooks: [], root: 'x' };
    const cases: [object, RegExp][] = [
        [{ failures: 2 }, /the plan's run reported 2 failure\(s\)/],
        [{ failures: 0, unreadable: ['.claude/settings.json'] }, /could not read \.claude\/settings\.json/],
        [{ failures: 0, blind: true }, /blind/],
    ];
    for (const [extra, why] of cases)
    {
        const inh = path.join(dir, 'parent.json');
        fs.writeFileSync(inh, JSON.stringify({ ...set, ...extra }));
        const r = spawnSync(process.execPath, [script, '--selection', sel, '--graph', graphPath, '--table', 'skills', '--inherited', inh], { encoding: 'utf8' });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.doesNotMatch(r.stdout, /from root/, `${JSON.stringify(extra)}: no row is marked from root`);
        assert.doesNotMatch(r.stdout, /!! inherited/, 'the table stays paste-clean');
        const lines = r.stderr.split('\n').filter((l) => l.startsWith('!! inherited: '));
        assert.strictEqual(lines.length, 1, r.stderr);
        assert.match(lines[0] as string, why);
        assert.match(lines[0] as string, /no row is marked from root/);
        const check = spawnSync(process.execPath, [script, '--inherited-check', inh], { encoding: 'utf8' });
        assert.strictEqual(check.status, 1, `${JSON.stringify(extra)}: the read-time check fails`);
        assert.match(check.stdout, /^!! inherited: /m);
    }
    fs.writeFileSync(path.join(dir, 'ok.json'), JSON.stringify({ ...set, failures: 0 }));
    const ok = spawnSync(process.execPath, [script, '--inherited-check', path.join(dir, 'ok.json')], { encoding: 'utf8' });
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    assert.strictEqual(ok.stdout, 'inherited: ok\n');
    const gone = spawnSync(process.execPath, [script, '--inherited-check', path.join(dir, 'none.json')], { encoding: 'utf8' });
    assert.strictEqual(gone.status, 1);
    assert.match(gone.stdout, /^!! inherited: no plan was written/m);
});

// F5, F11, F21 (the 2026-10-28 workspace run): the walk counted the table by hand and got it wrong, and an always-on rule
// read as freely droppable. The table marks the always-on baseline `locked` and prints the counts the walk copies.
const ALWAYS = recommendations.always;

// Review (2026-10-28, Important): the walk keeps `locked` rows out of raw.json, so what an always-on item requires fell
// out of the FRESH table and the deal while the emit installed it. The table closes over the baseline as the emit does.
test('a FRESH table reads what the always-on baseline requires as required, and the deal never offers it', () => {
    const opts = { raw: {}, recs: recommendations, stacks: [], always: ALWAYS };
    const rows = tableRows(graph, 'skills', opts);
    for (const name of (graph.rules['markdown-docs'] as GraphNode).skills as string[])
    {
        const row = rows.find((r) => r.name === name);
        assert.strictEqual(row?.status, 'required', `${name}: ${JSON.stringify(row)}`);
        assert.match(row?.why as string, /rule markdown-docs/);
    }
    const { dealSides } = stackSelect;
    const sides = dealSides(rows, 'fresh');
    assert.ok(!JSON.stringify(sides).includes('"docs-as-code"'), JSON.stringify(sides).slice(0, 300));
});

test('--dependents of a skill the baseline requires says it is locked by the always-on rule', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stacksel-dep-'));
    try
    {
        fs.writeFileSync(path.join(dir, 'raw.json'), '{}');
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', path.join(dir, 'raw.json'), '--dependents', 'skill:docs-as-code'], { encoding: 'utf8' });
        assert.match(out, /^locked: skill:docs-as-code - required by the always-on rule markdown-docs, which every install carries; it cannot be dropped$/m, out);
        assert.ok(!/^dependent:/m.test(out), 'no consent-drop is offered: the rule holding it cannot be dropped');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
const rowLine = (t: string, name: string) => t.split('\n').find((l) => (l.split('|')[1] || '').trim() === name) || '';
const countsOf = (rows: TableRow[], installed: boolean) =>
{
    const n = (f: (r: TableRow) => boolean) => rows.filter(f).length;
    if (!installed) return `counts: ${n((r) => r.status !== '-')} marked (${n((r) => ['locked', 'required', 'dependency'].includes(r.status))} locked), ${n((r) => r.status === '-')} unmarked`;
    const inst = (r: TableRow) => ['yes', 'from root', 'locked'].includes(r.status);
    const drop = (r: TableRow) => inst(r) && r.status !== 'locked' && !r.held;
    return `counts: ${n(inst)} installed (${n(drop)} droppable, ${n((r) => inst(r) && !drop(r))} locked), ${n((r) => r.status === 'orphaned')} orphaned, ${n((r) => ['-', 'ignored'].includes(r.status))} not installed`;
};

test('F21: an always rule reads locked in both modes, an always agent recommended', () =>
{
    const fresh = emitTable(graph, 'rules', { raw: {}, recs: recommendations, always: ALWAYS });
    assert.match(rowLine(fresh, 'alfred-interaction'), /\| locked +\| every install carries it$/);
    const inst = emitTable(graph, 'rules', { raw: {}, recs: recommendations, always: ALWAYS, installed: { rules: ['alfred-interaction', 'csharp-conventions'] } });
    assert.match(rowLine(inst, 'alfred-interaction'), /\| locked +\| every install carries it$/);
    assert.match(rowLine(inst, 'csharp-conventions'), /\| yes +\|/);
    assert.match(rowLine(emitTable(graph, 'agents', { raw: {}, recs: recommendations, always: ALWAYS }), 'security-auditor'), /\| recommended +\|/);
    assert.match(inst, /^total: \d+ rules - if fewer rows/m);
});

test('F21: in a child, locked outranks from root, ignored and orphaned', () =>
{
    const child = { inherited: { rules: ['alfred-interaction'], skills: ['habits-clarify'] }, orphans: [{ category: 'skill', name: 'habits-clarify', why: 'x' }] };
    for (const installed of [null, { rules: [], skills: [] }])
        for (const [layer, name] of [['rules', 'alfred-interaction'], ['skills', 'habits-clarify']] as const)
        {
            const t = emitTable(graph, layer, { raw: {}, recs: recommendations, always: ALWAYS, installed, ...child });
            assert.match(rowLine(t, name), /\| locked +\| every install carries it$/, `${layer} ${name}, installed mode ${!!installed}`);
        }
});

test('F21: the counts line equals the rows, in both modes', () =>
{
    const raw = { agents: ['aspnet-solution-designer'] };
    const reasons = computeClosure(graph, raw).reasons;
    const required = Object.keys(graph.skills).find((s) => reasons[s] && !ALWAYS.skills.includes(s));
    const noted = Object.keys(graph.skills).find((s) => !reasons[s] && !ALWAYS.skills.includes(s));
    const always = ALWAYS.skills[0];
    assert.ok(required !== undefined && noted !== undefined && always !== undefined, 'the graph holds a required, a free and an always-on skill');
    const evidence = { skills: { [noted]: 'x in src/a.csproj' } };
    for (const installed of [null, { skills: [required, noted, always] }])
    {
        const opts = { raw, recs: recommendations, always: ALWAYS, installed, evidence };
        const t = emitTable(graph, 'skills', opts);
        assert.strictEqual((t.match(/^counts: .*$/m) as RegExpMatchArray)[0], countsOf(tableRows(graph, 'skills', opts), !!installed), t);
        if (installed)
        {
            const rows = tableRows(graph, 'skills', opts);
            assert.strictEqual(rows.find((r) => r.name === noted)?.held, false, 'evidence is no closure reason: droppable');
            assert.strictEqual(rows.find((r) => r.name === required)?.held, true, 'a closure reason holds it');
        }
    }
    assert.doesNotMatch(emitTable(graph, 'rules', { raw: {}, recs: recommendations, always: {} }), /\| locked +\|/, 'no always list: no locked row');
});

test('F21: --dependents names an always skill locked and lists no dependent', () =>
{
    const rawFile = path.join(os.tmpdir(), `dep-${process.pid}.json`);
    fs.writeFileSync(rawFile, JSON.stringify({ skills: ['habits-clarify'], agents: ['aspnet-solution-designer'] }));
    try
    {
        const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--dependents', 'skill:habits-clarify'], { encoding: 'utf8' });
        assert.match(out, /^locked: skill:habits-clarify - every install carries it; it cannot be dropped$/m);
        assert.doesNotMatch(out, /^dependent:/m);
    }
    finally { fs.rmSync(rawFile, { force: true }); }
});

// E-batch ws-4: walk.md reads a locked row's drop through --dependents, and a rule exited 2. An always rule is locked; any
// other rule has no dependents (no item requires a rule), so it prints nothing.
test('ws-4: --dependents rule:<name>', () =>
{
    const rawFile = path.join(os.tmpdir(), `dep-rule-${process.pid}.json`);
    fs.writeFileSync(rawFile, JSON.stringify({ rules: ['alfred-security', 'sql-conventions'], skills: ['habits-clarify'] }));
    try
    {
        const dep = (spec: string) => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, '--dependents', spec], { encoding: 'utf8' });
        const locked = dep('rule:alfred-security');
        assert.strictEqual(locked.status, 0, locked.stderr);
        // the selection's own `required:` lines print first on every run; the --dependents answer is the rest
        const answer = (out: string) => out.split('\n').filter((l: string) => /^(?:locked|dependent):/.test(l));
        assert.deepStrictEqual(answer(locked.stdout), ['locked: rule:alfred-security - every install carries it; it cannot be dropped']);
        const other = dep('rule:sql-conventions');
        assert.strictEqual(other.status, 0, other.stderr);
        assert.deepStrictEqual(answer(other.stdout), []);
        assert.strictEqual(dep('widget:x').status, 2, 'an unknown category still exits 2');
    }
    finally { fs.rmSync(rawFile, { force: true }); }
});

// F22 (the 2026-10-28 workspace run): the walk built its Pick call by hand and dealt rows unevenly or lost some. The
// tool deals the rows: at most 4 questions of 2-4 options per call, every row in exactly one question.
const { spread, dealSides, dealPick } = stackSelect;
const synth = (k: number, status = '-', extra = {}) => Array.from({ length: k }, (_, i) => ({ n: i + 1, name: `r${i + 1}`, status, why: '-', held: false, ...extra }));

test('F22: spread deals n rows into at most 4 questions of 2-4', () =>
{
    assert.deepStrictEqual(spread(2), [2]);
    assert.deepStrictEqual(spread(5), [3, 2]);
    assert.deepStrictEqual(spread(9), [3, 3, 3]);
    assert.deepStrictEqual(spread(13), [4, 3, 3, 3]);
    assert.deepStrictEqual(spread(16), [4, 4, 4, 4]);
});

test('F22: dealPick over one add side of 0 to 17 rows', () =>
{
    const deal = (k: number) => dealPick({ add: synth(k), drop: [] }, 'add');
    assert.deepStrictEqual(deal(0), ['add: none - 0 rows']);
    assert.deepStrictEqual(deal(1), ["add: none - 1 row; step 1's 'Add all 1 uninstalled' covers it"]);
    assert.deepStrictEqual(deal(2), ['call 1 question 1 (add): #1 r1, #2 r2']);
    for (const [k, lines] of [[5, 2], [9, 3], [13, 4], [16, 4]] as const)
    {
        const out = deal(k);
        assert.strictEqual(out.length, lines, `${k} rows`);
        assert.match(out[0] as string, /^call 1 question 1 \(add\): #1 r1, /);
        const dealt = out.flatMap((l) => l.replace(/^[^:]+: /, '').split(', '));
        assert.strictEqual(dealt.length, k, `${k} rows dealt once each`);
    }
    assert.deepStrictEqual(deal(17), ['call 1 add: groups - 17 rows']);
});

test('F22: fresh shares call 1 while both sides fit in 4 questions', () =>
{
    const both = dealPick({ add: synth(4), drop: synth(4, 'recommended') }, 'fresh');
    assert.strictEqual(both.length, 2);
    assert.match(both[0] as string, /^call 1 question 1 \(add\): /);
    assert.match(both[1] as string, /^call 1 question 2 \(drop\): /);
    const split = dealPick({ add: synth(6), drop: synth(9, 'recommended') }, 'fresh');
    assert.deepStrictEqual(split.map((l) => l.replace(/:.*/, '')),
        ['call 1 question 1 (add)', 'call 1 question 2 (add)', 'call 2 question 1 (drop)', 'call 2 question 2 (drop)', 'call 2 question 3 (drop)']);
    assert.deepStrictEqual(dealPick({ add: synth(1), drop: [] }, 'fresh'), ['deal: nothing to pick - re-ask step 1']);
    // ws-5: both sides empty, and the drop side alone at one row, ask nothing either
    assert.deepStrictEqual(dealPick({ add: [], drop: [] }, 'fresh'), ['deal: nothing to pick - re-ask step 1']);
    assert.deepStrictEqual(dealPick({ add: [], drop: synth(1, 'recommended') }, 'fresh'), ['deal: nothing to pick - re-ask step 1']);
    assert.deepStrictEqual(dealPick({ add: synth(1), drop: synth(3, 'recommended') }, 'fresh'),
        ["add: none - 1 row; step 1's 'Add every ...' covers it", 'call 1 question 1 (drop): #1 r1, #2 r2, #3 r3']);
});

test('F22: dealSides never offers a locked, held or orphaned row to drop', () =>
{
    const rows = [
        { n: 1, name: 'a', status: 'yes', why: '-', held: false },
        { n: 2, name: 'b', status: 'locked', why: 'every install carries it', held: false },
        { n: 3, name: 'c', status: 'yes', why: 'rule x', held: true },
        { n: 4, name: 'd', status: 'orphaned', why: 'was: rule y', held: false },
        { n: 5, name: 'e', status: 'from root', why: '-', held: false },
        { n: 6, name: 'f', status: '-', why: '-', held: false },
        { n: 7, name: 'g', status: 'ignored', why: '-', held: false },
    ];
    assert.deepStrictEqual(dealSides(rows, 'drop').drop.map((r: TableRow) => r.name), ['a', 'e']);
    assert.deepStrictEqual(dealSides(rows, 'add').add.map((r: TableRow) => r.name), ['f', 'g']);
    const fresh = [
        { n: 1, name: 'a', status: 'recommended', why: '-', held: false },
        { n: 2, name: 'b', status: 'locked', why: '-', held: false },
        { n: 3, name: 'c', status: 'required', why: 'rule x', held: false },
        { n: 4, name: 'd', status: 'dependency', why: '-', held: false },
        { n: 5, name: 'e', status: '-', why: '-', held: false },
        { n: 6, name: 'f', status: 'evidence', why: 'x in y', held: false },
    ];
    const s = dealSides(fresh, 'fresh');
    assert.deepStrictEqual(s.add.map((r: TableRow) => r.name), ['e']);
    assert.deepStrictEqual(s.drop.map((r: TableRow) => r.name), ['a', 'f']);
});

test('F22: --deal fresh rules prints only deal lines; a bad mode or layer exits 2', () =>
{
    const rawFile = path.join(os.tmpdir(), `deal-${process.pid}.json`);
    fs.writeFileSync(rawFile, JSON.stringify({ rules: ['csharp-conventions'] }));
    const run = (...a: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', rawFile, ...a], { encoding: 'utf8' });
    try
    {
        const ok = run('--deal', 'fresh', 'rules', '--recs', path.join(import.meta.dirname, '..', 'meta', 'recommendations.json'), '--stacks', 'aspnet');
        assert.strictEqual(ok.status, 0, ok.stderr);
        const lines = ok.stdout.trim().split('\n');
        assert.ok(lines.length > 0);
        for (const l of lines) assert.match(l, /^(call \d|add: none|drop: none|deal: )/, l);
        for (const bad of [['--deal', 'sideways', 'rules'], ['--deal', 'fresh', 'nope']])
        {
            const r = run(...bad);
            assert.strictEqual(r.status, 2);
            assert.strictEqual(r.stderr.trim().split('\n').length, 1);
        }
    }
    finally { fs.rmSync(rawFile, { force: true }); }
});

// Workspace stage 4c, Task 4: the two locked hooks ride every selection that names hooks, and the hooks table says locked.
test('stack-select: withAlways joins the locked hooks, so an emitted selection carries both', () =>
{
    const { withAlways, emitSelectionFile } = stackSelect;
    const joined = withAlways({ rules: [], skills: [], hooks: ['guard-ungated-commit'] }, {});
    assert.ok(joined.hooks);
    assert.deepStrictEqual(joined.hooks.sort(), [...LOCKED_HOOKS, 'guard-ungated-commit'].sort());
    const text = emitSelectionFile(computeClosure(graph, joined), { hooksAnswered: true });
    for (const h of LOCKED_HOOKS) assert.match(text, new RegExp(`^hook ${h}$`, 'm'));
    assert.deepStrictEqual(withAlways({ rules: [], skills: [], hooks: [] }, {}).hooks, [], 'an unanswered hooks layer stays unanswered - every hook ships');
});

test('stack-select: the hooks layer shows both hooks locked', () =>
{
    const dir = tempDir('lockhook-');
    const sel = path.join(dir, 'raw.json');
    fs.writeFileSync(sel, JSON.stringify({ skills: [], rules: [], agents: [], mcps: [], plugins: [], hooks: ['guard-ungated-commit'] }));
    const layer = ['--table', 'hooks'];
    const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js'), '--selection', sel, ...layer], { encoding: 'utf8' });
    const rowOf = (n: string) => out.split('\n').find((l) => l.split('|')[1] && (l.split('|')[1] as string).trim() === n) || '';
    for (const h of LOCKED_HOOKS) assert.match(rowOf(h), /\blocked\b/, h);
    assert.doesNotMatch(rowOf('guard-ungated-commit'), /\blocked\b/);
});

// D3 lift, Task 3: `--reconcile <layer>` builds validate's per-layer table from the audit outputs, as the body built it by hand.
const RECONCILE_STACK_SELECT = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
const RECONCILE_FOOTER = (n: number, layer: string): string => `total: ${n} ${layer} - if fewer rows are visible above, the render was truncated: re-paste it verbatim`;
const reconcileOf = (layer: string, parts: { redundant?: string; missing?: string; evidence?: string; migrations?: string; disabled?: string[]; ownCopies?: string[] }): string =>
    reconcileModule.buildReconcile(layer as import('../scripts/stack-select-command.mts').Layer, { redundant: '', missing: '', evidence: '', migrations: '', disabled: [], ownCopies: [], ...parts });

test('reconcile: a layer with rows in all three files - redundant, missing, evidence-missing - numbered in the body order', () =>
{
    const out = reconcileOf('agents', {
        redundant: 'redundant: agent wpf-implementer - owned by wpf, not detected\nredundant: skill other-skill - owned by wpf, not detected\n',
        missing: 'missing: agent aspnet-verifier - needed by aspnet, not installed\nmissing: agent issue-diagnoser-ci - needed by baseline, not installed\nmissing: rule some-rule - needed by baseline, not installed\n',
        evidence: 'evidence-missing: agent ef-helper - an EF migrations folder, not installed\n',
    });
    assert.strictEqual(out, [
        '# | agent              | state     | reason',
        '--+--------------------+-----------+---------------------------',
        '1 | wpf-implementer    | REDUNDANT | owned by wpf, not detected',
        '2 | aspnet-verifier    | MISSING   | needed by aspnet',
        '3 | issue-diagnoser-ci | MISSING   | needed by baseline',
        '4 | ef-helper          | MISSING   | an EF migrations folder',
        '--+--------------------+-----------+---------------------------',
        'counts: 3 MISSING, 1 REDUNDANT',
        RECONCILE_FOOTER(4, 'agents'),
        '',
    ].join('\n'));
});

test('reconcile: a layer with no row and no advisory prints one line and total: 0', () =>
{
    assert.strictEqual(reconcileOf('rules', {}), 'rules: nothing to reconcile\ntotal: 0 rules\n');
    const other = reconcileOf('rules', { redundant: 'redundant: skill a - owned by wpf, not detected\nmissing: agent b - needed by baseline, not installed\n' });
    assert.strictEqual(other, 'rules: nothing to reconcile\ntotal: 0 rules\n', 'rows of another layer are left out');
});

test('reconcile: no-evidence lines of the layer sit under the table as plain text, a held-by line verbatim; other layers are left out', () =>
{
    const held = 'no-evidence: skill dotnet-data-access - installed, no signal found (advisory; held by agent data-seat)';
    const plain = 'no-evidence: skill dotnet-messaging - installed, no signal found (advisory)';
    const out = reconcileOf('skills', {
        redundant: 'redundant: skill wpf-xaml - owned by wpf, not detected\n',
        evidence: `${plain}\n${held}\nno-evidence: plugin csharp-lsp - installed, no signal found (advisory)\n`,
    });
    assert.ok(out.includes(`${plain}\n${held}\n`), out);
    assert.ok(!out.includes('csharp-lsp'), 'a plugin advisory is not a skills line');
    assert.ok(out.indexOf(plain) > out.indexOf('wpf-xaml'), 'advisories sit under the table');
    assert.ok(out.endsWith(`${RECONCILE_FOOTER(1, 'skills')}\n`), out);
    // A layer with only an advisory shows it and no empty table frame.
    const only = reconcileOf('skills', { evidence: `${plain}\n` });
    assert.strictEqual(only, `skills: nothing to reconcile\n${plain}\ntotal: 0 skills\n`);
});

test('reconcile: a plugins layer with only the claude-hud advisory prints the advisory and no empty table frame', () =>
{
    const out = reconcileOf('plugins', { missing: 'missing: plugin claude-hud - needed by baseline, not installed\n' });
    assert.strictEqual(out, 'plugins: nothing to reconcile\nadvisory: claude-hud is not active - an optional pick, kept off; /alfred-code:configure adds it\ntotal: 0 plugins\n');
});

test('reconcile: a fired migration line joins its layer as REDUNDANT with its why; an env-only entry joins none', () =>
{
    const migrations = [
        'migration: inject-code-style-hook-to-rule\tfile_exists',
        '  why: style delivery moved to a generated rule',
        '  then: re-run the capture',
        '  remove: .claude/hooks/inject-code-style.js',
        '  unwire: inject-code-style.js',
        'migration: scoring-renamed\tsettings_env_key',
        '  why: the key was renamed',
        '  env-rename: OLD -> NEW',
        'version: 1.2.3 -> 1.2.4',
        '',
    ].join('\n');
    const hooks = reconcileOf('hooks', { migrations });
    assert.match(hooks, /1 \| inject-code-style \| REDUNDANT \| \(migration: style delivery moved to a generated rule\)/, hooks);
    assert.ok(!hooks.includes('scoring'), 'an env entry belongs to the environment layer');
    assert.strictEqual(reconcileOf('skills', { migrations }), 'skills: nothing to reconcile\ntotal: 0 skills\n');
    assert.strictEqual(reconcileOf('agents', { migrations: 'migrations: none detected\n' }), 'agents: nothing to reconcile\ntotal: 0 agents\n');
});

test('reconcile: the plugins layer adds DISABLED rows from plugins_disabled and turns a missing claude-hud into an advisory', () =>
{
    const out = reconcileOf('plugins', {
        redundant: 'redundant: plugin typescript-lsp - owned by web-angular, not detected\n',
        missing: 'missing: plugin claude-hud - needed by baseline, not installed\nmissing: plugin csharp-lsp - needed by dotnet, not installed\n',
        evidence: 'evidence-missing: plugin chrome-control - a browser test config, not installed\nno-evidence: plugin other-lsp - installed, no signal found (advisory)\n',
        disabled: ['security-kit', 'docs-kit'],
    });
    const rows = out.split('\n').filter((l) => /\| (REDUNDANT|MISSING|DISABLED)/.test(l)).map((l) => l.split('|').map((c) => c.trim()).join('|'));
    assert.deepStrictEqual(rows, [
        '1|typescript-lsp|REDUNDANT|owned by web-angular, not detected',
        '2|csharp-lsp|MISSING|needed by dotnet',
        '3|chrome-control|MISSING|a browser test config',
        '4|security-kit|DISABLED|installed but disabled for this project',
        '5|docs-kit|DISABLED|installed but disabled for this project',
    ]);
    assert.ok(!/\| claude-hud/.test(out), 'claude-hud is never a MISSING row');
    assert.match(out, /^advisory: claude-hud is not active - an optional pick, kept off; \/alfred-code:configure adds it$/m, out);
    assert.ok(!out.includes('claude-hud is not installed'), 'the wording also holds for a claude-hud the user switched off');
    assert.match(out, /^no-evidence: plugin other-lsp - installed, no signal found \(advisory\)$/m);
    assert.match(out, /^counts: 2 MISSING, 1 REDUNDANT, 2 DISABLED$/m, out);
    assert.ok(out.endsWith(`${RECONCILE_FOOTER(5, 'plugins')}\n`), out);
    // Disabled names come only on the plugins layer.
    assert.ok(!reconcileOf('skills', { disabled: ['security-kit'] }).includes('security-kit'));
});

test('reconcile: a MISSING row of a user\'s own copy reads MISSING (yours), and the counts line says how many', () =>
{
    const missing = 'missing: skill alpha-skill - needed by baseline, not installed\nmissing: skill beta-skill - needed by baseline, not installed\nmissing: skill csharp - needed by dotnet, not installed\n';
    const out = reconcileOf('skills', { missing, ownCopies: ['csharp'] });
    assert.match(out, /1 \| alpha-skill \| MISSING\s+\| needed by baseline/);
    assert.match(out, /3 \| csharp\s+\| MISSING \(yours\) \| needed by dotnet/);
    assert.ok(out.includes('counts: 2 MISSING, 0 REDUNDANT, 1 yours\n'), out);
    assert.ok(out.includes('total: 3 skills'), out);
    const none = reconcileOf('skills', { missing, ownCopies: [] });
    assert.ok(none.includes('counts: 3 MISSING, 0 REDUNDANT\n'), 'no own copy: the counts line is as it was');
    assert.ok(!none.includes('yours'), none);
});

test('reconcile: only a MISSING agents or skills row takes yours - a rule, a redundant row and an evidence row of another layer do not', () =>
{
    const rule = reconcileOf('rules', { missing: 'missing: rule csharp - needed by dotnet, not installed\n', ownCopies: ['csharp'] });
    assert.ok(!rule.includes('yours'), rule);
    const redundant = reconcileOf('skills', { redundant: 'redundant: skill csharp - owned by wpf, not detected\n', ownCopies: ['csharp'] });
    assert.match(redundant, /\| REDUNDANT \|/);
    assert.ok(!redundant.includes('yours'), redundant);
    const agent = reconcileOf('agents', { evidence: 'evidence-missing: agent security-auditor - the scan found a signal, not installed\n', ownCopies: ['security-auditor'] });
    assert.match(agent, /\| MISSING \(yours\) \|/);
    assert.ok(agent.includes('counts: 0 MISSING, 0 REDUNDANT, 1 yours\n'), agent);
});

test('reconcile: ownCopyNames reads the names of one kind out of own_copies and nothing else', () =>
{
    const installed = { own_copies: [{ kind: 'skill', name: 'csharp' }, { kind: 'agent', name: 'security-auditor' }, { kind: 'agent', name: 7 }, null, 'x'] };
    assert.deepStrictEqual(reconcileModule.ownCopyNames(installed, 'skills'), ['csharp']);
    assert.deepStrictEqual(reconcileModule.ownCopyNames(installed, 'agents'), ['security-auditor']);
    assert.deepStrictEqual(reconcileModule.ownCopyNames(installed, 'rules'), []);
    assert.deepStrictEqual(reconcileModule.ownCopyNames({ plugins: [] }, 'skills'), []);
    assert.deepStrictEqual(reconcileModule.ownCopyNames(null, 'skills'), []);
});

test('reconcile: disabledNames reads strings and {name} objects out of plugins_disabled and nothing else', () =>
{
    assert.deepStrictEqual(reconcileModule.disabledNames({ plugins_disabled: ['a', { name: 'b', scope: 'project' }, null, 7] }), ['a', 'b', '7']);
    assert.deepStrictEqual(reconcileModule.disabledNames({ plugins: [{ name: 'x' }] }), []);
    assert.deepStrictEqual(reconcileModule.disabledNames(null), []);
});

test('stack-select.js --reconcile: the CLI reads the five files and prints the table; a bad call exits 2 naming the flag', () =>
{
    const dir = tempDir('reconcile-');
    const file = (name: string, text: string): string => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
    const flags = [
        '--reconcile-redundant', file('redundant.out', 'redundant: rule wpf-style - owned by wpf, not detected\n'),
        '--reconcile-missing', file('missing.out', 'missing: rule aspnet-style - needed by aspnet, not installed\n'),
        '--reconcile-evidence', file('evidence.out', ''),
        '--reconcile-migrations', file('preflight.out', 'migrations: none detected\n'),
        '--reconcile-installed', file('installed.json', JSON.stringify({ plugins: [], plugins_disabled: ['x'], own_copies: [{ kind: 'rule', name: 'aspnet-style' }] })),
    ];
    const run = (args: string[]) => spawnSync(process.execPath, [RECONCILE_STACK_SELECT, ...args], { encoding: 'utf8' });
    const ok = run(['--reconcile', 'rules', ...flags]);
    assert.strictEqual(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /1 \| wpf-style\s+\| REDUNDANT \| owned by wpf, not detected/);
    assert.match(ok.stdout, /2 \| aspnet-style \| MISSING\s+\| needed by aspnet/);
    assert.ok(!ok.stdout.includes('DISABLED'), 'a disabled plugin shows on the plugins layer only');
    const plugins = run(['--reconcile', 'plugins', ...flags]);
    assert.match(plugins.stdout, /1 \| x\s+\| DISABLED \| installed but disabled for this project/);
    const badLayer = run(['--reconcile', 'nope', ...flags]);
    assert.strictEqual(badLayer.status, 2);
    assert.match(badLayer.stderr, /nope/);
    const noFile = run(['--reconcile', 'rules', ...flags.slice(0, 8), '--reconcile-installed', path.join(dir, 'absent.json')]);
    assert.strictEqual(noFile.status, 2);
    assert.match(noFile.stderr, /--reconcile-installed/);
    const missingFlag = run(['--reconcile', 'rules', ...flags.slice(0, 8)]);
    assert.strictEqual(missingFlag.status, 2);
    assert.match(missingFlag.stderr, /--reconcile-installed/);
});
