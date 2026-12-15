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
import { fileURLToPath } from 'node:url';
import { computeClosure, evaluatePrereqs, findDependents, findOrphans, categoryOf, dropUnknownNames, findUnknownNames, onPath, withAlways } from './stack-select/closure.mts';
import type { Closure, Detected, ForgeCli, Graph, Layer, Need, Recs, Selection, TableOptions, Unknown } from './stack-select/closure.mts';
import { dealPick, dealSides, emitSelectionFile, emitTable, findEvidenceGaps, findJudgment, findStackMissing, findStackRedundant, tableRows } from './stack-select/table.mts';
import { planDoubt, readPlan } from './install/workspace.mts';
import { probeTsServer } from './ts-server/effects.mts';
import { IGNORED_IN_FLAG } from './redundant-ignored/constants.mts';
import { applyConditions } from './recs-conditions/apply.mts';
import { MANAGED_FILE_FLAG, PROJECT_FLAG, SESSION_ENV_PROJECT } from './recs-conditions/constants.mts';
import { enabledKeysFor } from './recs-conditions/effects.mts';
import type { LeftOut } from './recs-conditions/types.mts';
import { dropIgnoredRows } from './redundant-ignored/drop-ignored.mts';
import { readIgnoresOf } from './redundant-ignored/effects.mts';
import { RECONCILE_FLAG } from './stack-select/reconcile-constants.mts';
import { runReconcile } from './stack-select/reconcile-effects.mts';
export { computeClosure, evaluatePrereqs, findDependents, findOrphans, categoryOf, dropUnknownNames, findUnknownNames, onPath, withAlways, HARD_PREREQS, SCOPED_PREREQS } from './stack-select/closure.mts';
export type { Category, Closure, Detected, EvidenceCatalog, Graph, GraphNode, Layer, Need, Picks, Recs, Selection, TableOptions, TableRow, Unknown, When } from './stack-select/closure.mts';
export { dealPick, dealSides, emitSelectionFile, emitTable, findEvidenceGaps, findJudgment, findStackMissing, findStackRedundant, spread, tableRows } from './stack-select/table.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stack-select.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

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
