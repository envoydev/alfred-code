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
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readPlan } from './install/workspace.mts';
import { AUDIT_MODES } from './stack-select/audit-modes.mts';
import { EXIT, USAGE } from './stack-select/constants.mts';
import { GRAPH_FILE, closeSelection, detectEnvironment, writeText } from './stack-select/effects.mts';
import { Inputs, Stop, requiredJson } from './stack-select/inputs.mts';
import { prereqLines } from './stack-select/prereqs.mts';
import { RECONCILE_FLAG } from './stack-select/reconcile-constants.mts';
import { runReconcile } from './stack-select/reconcile-effects.mts';
import { closureLines, dealLines, dependentLines, tableOptions, tableText } from './stack-select/selection-modes.mts';
import { emitSelectionFile, unknownLine } from './stack-select/selection.mts';
import type { Graph } from './stack-select/types.mts';
import { isPlainObject } from './core/values.mts';

export { findEvidenceGaps, findJudgment, findStackMissing, findStackRedundant } from './stack-select/audit.mts';
export { categoryOf, computeClosure, dropUnknownNames, findDependents, findOrphans, findUnknownNames, withAlways } from './stack-select/closure.mts';
export { HARD_PREREQS } from './stack-select/constants.mts';
export { closeSelection, detectBasics, detectEnvironment, onPath } from './stack-select/effects.mts';
export { evaluatePrereqs, prereqLines } from './stack-select/prereqs.mts';
export { emitSelectionFile, unknownLine } from './stack-select/selection.mts';
export { dealPick, dealSides, emitTable, spread, tableRows } from './stack-select/table.mts';
export type { Closure, Detected, EvidenceCatalog, Graph, GraphNode, Layer, Picks, Recs, TableOptions, TableRow } from './stack-select/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stack-select.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const print = (lines: string[]): void => { for (const line of lines) console.log(line); };

// R066: the walk's read-time check of the parent's read-back - `inherited: ok` (exit 0), or one `!! inherited:` line
// naming why the set cannot be inherited (exit 1), so the parent-read step falls back before any table is drawn.
function inheritedCheck(file: string | null | undefined): number
{
    const got = readPlan(file);
    console.log(got.plan ? 'inherited: ok' : `!! inherited: ${got.why} - no row is marked from root`);
    return got.plan ? 0 : EXIT.failed;
}

// The calls over a --selection: the file to emit, then the lines or the table, the dependents and the prerequisite check.
async function selectionCall(graph: Graph, inputs: Inputs): Promise<number>
{
    const rawFile = inputs.arg('--selection');
    if (!rawFile) throw new Stop(USAGE, EXIT.usage);
    const parsed: unknown = requiredJson(`selection ${rawFile}`, rawFile);
    // A selection is an object of picks: null would fail on its first key, and an array or a scalar would emit the
    // baseline alone, as though nothing was picked.
    if (!isPlainObject(parsed)) throw new Stop(`stack-select: cannot read selection ${rawFile}: not a JSON object`, EXIT.failed);
    // --table and --deal are pure presentation: stdout carries ONLY the table, so the guided walks can paste it verbatim.
    const layer = inputs.arg('--table');   // rules|agents|skills|hooks|mcps|plugins
    const deal = inputs.arg('--deal');   // fresh|add|drop, then the layer - the Pick call's deal, the --table call's flags
    const closed = closeSelection(graph, parsed);
    for (const u of closed.unknown) (inputs.has('--table') || inputs.has('--deal') ? console.error : console.log)(unknownLine(u));

    const emit = inputs.arg('--emit');
    if (emit) writeText(emit, emitSelectionFile(closed.closure, { hooksAnswered: inputs.has('--hooks-answered') }));

    if (layer || deal)
    {
        const options = tableOptions(graph, closed, inputs);
        if (layer) process.stdout.write(tableText(graph, layer, options));
        if (deal) print(dealLines(graph, deal, inputs.argv[inputs.argv.indexOf('--deal') + 2], options));
    }
    else print(closureLines(graph, closed, inputs));

    const dependentsOf = inputs.arg('--dependents');
    if (dependentsOf) print(dependentLines(graph, closed, dependentsOf));

    if (!inputs.has('--check')) return 0;
    const report = prereqLines(closed.closure, await detectEnvironment(), { forgeCli: inputs.has('--forge-cli'), deferInit: inputs.has('--defer-init') });
    print(report.lines);
    return report.ok ? 0 : EXIT.failed;
}

async function run(argv: string[]): Promise<number>
{
    // --reconcile <layer>: validate's per-layer table from the audit outputs. Parsed first, so the audit modes never see its flags.
    if (argv.includes(RECONCILE_FLAG)) return runReconcile(argv);
    const inputs = new Inputs(argv);
    if (inputs.has('--inherited-check')) return inheritedCheck(inputs.arg('--inherited-check'));
    const graphFile = inputs.arg('--graph') || GRAPH_FILE;
    const graph: Graph = requiredJson(`graph ${graphFile}`, graphFile);
    for (const [flag, lines] of AUDIT_MODES) if (inputs.has(flag)) { print(lines(graph, inputs)); return 0; }
    return selectionCall(graph, inputs);
}

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    let code: number;
    try { code = await run(process.argv.slice(2)); }
    catch (err) { if (!(err instanceof Stop)) throw err; console.error(err.message); code = err.code; }
    if (code !== 0) process.exit(code);
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
