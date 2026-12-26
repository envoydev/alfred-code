// The calls of `stack-select.js` over a --selection: the installer file, the closure's lines, the layer table, the Pick call and
// the dependents. Each returns the lines it prints.
import { planDoubt } from '../install/workspace.mts';
import { categoryOf, computeClosure, findDependents, findOrphans } from './closure.mts';
import { CATEGORY_LAYER, DEAL_MODES, EXIT } from './constants.mts';
import { Stop, type Inputs } from './inputs.mts';
import { normalizeInventory } from './selection.mts';
import { dealPick, dealSides, emitTable, tableRows } from './table.mts';
import type { Closed, Graph, Layer, Selection, TableOptions } from './types.mts';

const usage = (text: string): Stop => new Stop(`stack-select: ${text}`, EXIT.usage);

/** The `required:` and `orphan:` lines; a table bakes both into its columns. */
export function closureLines(graph: Graph, closed: Closed, inputs: Inputs): string[]
{
    const dropped = inputs.advisory('--dropped');
    return [...Object.entries(closed.closure.reasons).map(([name, why]) => `required: ${categoryOf(closed.closure, name)} ${name} - ${why}`),
        ...(dropped ? findOrphans(graph, closed.raw, dropped).map((o) => `orphan: ${o.category} ${o.name} - ${o.why} (dropped); nothing kept still needs it`) : [])];
}

/** What a table marks its rows from, read once for the table and the Pick call of one run. */
export function tableOptions(graph: Graph, closed: Closed, inputs: Inputs): TableOptions
{
    const recs = inputs.recs();
    const installed = inputs.json('--installed');
    const dropped = inputs.advisory('--dropped');
    const orphans = dropped ? findOrphans(graph, closed.raw, dropped) : [];
    const stacks = inputs.stacks(recs);
    const evidence = inputs.found();
    // R066: a parent read-back whose run reported failures, unreadable files or a blind listing is no set to
    // inherit from (the installer's readPlan refuses it too) - one line on stderr, the table paste-clean.
    const readBack = inputs.json('--inherited');
    const doubt = readBack && typeof readBack === 'object' && !Array.isArray(readBack) ? planDoubt(readBack) : null;
    if (doubt) console.error(`!! inherited: ${doubt} - no row is marked from root`);
    return { raw: closed.raw, recs, stacks, installed, orphans, evidence, inherited: doubt ? null : normalizeInventory(readBack), always: closed.always, leftOut: inputs.leftOut(recs) };
}

/** --table <layer>: the layer's presentation table, alone on stdout. */
export function tableText(graph: Graph, layer: string, options: TableOptions): string
{
    const table = emitTable(graph, layer, options);
    if (table === null) throw usage(`unknown table layer '${layer}'`);
    return table;
}

/** --deal fresh|add|drop <layer>: the Pick call, dealt over the rows the --table call prints. */
export function dealLines(graph: Graph, mode: string, layer: string | undefined, options: TableOptions): string[]
{
    if (!DEAL_MODES.includes(mode)) throw usage(`--deal wants ${DEAL_MODES.join('|')}, got '${mode}'`);
    const rows = tableRows(graph, layer, options);
    if (rows === null) throw usage(`unknown deal layer '${layer}'`);
    return dealPick(dealSides(rows, mode), mode);
}

/** --dependents '<category>:<name>', singular category, e.g. skill:csharp: what a drop of it takes along, or why it is locked. */
export function dependentLines(graph: Graph, { raw, always }: Closed, asked: string): string[]
{
    const i = asked.indexOf(':');
    const kind = asked.slice(0, i);
    const name = asked.slice(i + 1);
    const layer: Layer | undefined = kind !== 'hook' && Object.hasOwn(CATEGORY_LAYER, kind) ? CATEGORY_LAYER[kind as keyof typeof CATEGORY_LAYER] : undefined;
    if (!layer || !name) throw usage(`--dependents wants <skill|agent|rule|mcp|plugin>:<name>, got '${asked}'`);
    const locked = `locked: ${asked} - every install carries it; it cannot be dropped`;
    // A rule is required by nothing (E-batch ws-4): an always one is locked, any other has no dependents to list.
    if (layer === 'rules') return (always.rules || []).includes(name) ? [locked] : [];
    if (layer === 'skills' && (always.skills || []).includes(name)) return [locked];
    // An item the baseline itself requires is held by a rule or skill no drop can take, so a consent-drop of it fails.
    const reaches = (sel: Selection): boolean => (computeClosure(graph, sel)[layer] || []).includes(name);
    const holders = [...(always.rules || []).filter((r) => reaches({ rules: [r] })).map((r) => `rule ${r}`),
        ...(always.skills || []).filter((s) => s !== name && reaches({ skills: [s] })).map((s) => `skill ${s}`)];
    if (holders.length) return [`locked: ${asked} - required by the always-on ${holders.join(', ')}, which every install carries; it cannot be dropped`];
    return findDependents(graph, raw, layer, name).map((d) => `dependent: ${d.category} ${d.name} - requires ${kind} ${name}`);
}
