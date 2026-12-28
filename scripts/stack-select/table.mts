// The walk's table of one layer - its rows, its counts and the Pick call dealt from them. Pure.
import { USER_OFF_WINS } from '../install/plugins-command.mts';
import { LOCKED_HOOKS } from '../install/selection-constants.mts';
import { computeClosure, withAlways } from './closure.mts';
import { CALL_QUESTIONS, CALL_ROWS, DROPPED_WHY, LAYER_CATEGORY, LOCKED_STATUS, ONE_ROW_LABEL, QUESTION_ROWS, TRUNCATION_NOTE, UNMARKED_STATUS } from './constants.mts';
import { tableLines } from './layout.mts';
import type { Graph, Layer, Row4, Selection, TableOptions, TableRow } from './types.mts';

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
    // A child copies no rule its parent holds, so a rule its inventory lacks is ignored only where its record says so.
    const heldAbove = (name: string) => layer === 'rules' && fromRoot(name) && !(opts.ignoredRules || []).includes(name);
    // A FRESH walk's typed drop (scripts/typed-selection/): the row loses its mark, and the user can still pick it.
    const dropped = new Set(installed ? [] : (opts.dropped || {})[layer] || []);
    const orphanSet = new Set((opts.orphans || []).filter(o => o.category === layer.slice(0, -1)).map(o => o.name));
    const orphanWhy: Record<string, string> = {};
    for (const o of opts.orphans || []) if (o.category === layer.slice(0, -1)) orphanWhy[o.name] = o.why;

    // F21 (the 2026-10-28 workspace run): the always-on baseline is in every install whatever the walk answers, so it reads
    // `locked` in both modes, over from root, ignored and orphaned - the installer refuses its drop (selection.lockedLines).
    const always = new Set(layer === 'hooks' ? LOCKED_HOOKS
        : ['rules', 'skills'].includes(layer) && Array.isArray(opts.always?.[layer]) ? opts.always[layer] : []);
    const judge = (name: string): [string, string] =>
    {
        let status: string;
        let why: string;
        if (always.has(name)) return ['locked', 'every install carries it'];
        if (installed)
        {
            status = orphanSet.has(name) ? 'orphaned' : installed.has(name) ? (fromRoot(name) ? 'from root' : 'yes') : heldAbove(name) ? 'from root' : fromRoot(name) ? 'ignored' : '-';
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
        else if (dropped.has(name)) { status = fromRoot(name) ? 'ignored' : '-'; why = DROPPED_WHY; }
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
    if (!installed) return `counts: ${n((r) => !UNMARKED_STATUS.includes(r.status))} marked (${n((r) => LOCKED_STATUS.includes(r.status))} locked), ${n((r) => UNMARKED_STATUS.includes(r.status))} unmarked`;
    const inst = (r: TableRow) => ['yes', 'from root', 'locked'].includes(r.status);
    const droppable = (r: TableRow) => inst(r) && r.status !== 'locked' && !r.held;
    return `counts: ${n(inst)} installed (${n(droppable)} droppable, ${n((r) => inst(r) && !droppable(r))} locked), `
        + `${n((r) => r.status === 'orphaned')} orphaned, ${n((r) => ['-', 'ignored'].includes(r.status))} not installed`;
}

// F22: the walk's Pick call, dealt by the tool - which rows each side offers, then at most 4 questions of 2-4 options per
// call with every row in exactly one. A side of over 16 rows keeps the grouping by the table's labels (a whole call).
export function dealSides<Row extends { status: string; held: boolean }>(rows: Row[], mode: string): { add: Row[]; drop: Row[] }
{
    if (mode === 'fresh') return { add: rows.filter((r) => UNMARKED_STATUS.includes(r.status)), drop: rows.filter((r) => !UNMARKED_STATUS.includes(r.status) && !LOCKED_STATUS.includes(r.status)) };
    if (mode === 'add') return { add: rows.filter((r) => UNMARKED_STATUS.includes(r.status)), drop: [] };
    return { add: [], drop: rows.filter((r) => ['yes', 'from root'].includes(r.status) && !r.held) };
}

// n rows (2-16) as ceil(n / 4) questions, the first n % q of them one row longer: 5 -> [3, 2], 13 -> [4, 3, 3, 3].
export function spread(n: number): number[]
{
    const q = Math.ceil(n / QUESTION_ROWS);
    const base = Math.floor(n / q);
    return Array.from({ length: q }, (_, i) => base + (i < n % q ? 1 : 0));
}

export function dealPick(sides: { add: TableRow[]; drop: TableRow[] }, mode: string): string[]
{
    const labels = ONE_ROW_LABEL[mode === 'fresh' ? 'fresh' : 'delta'];
    const plan = ((mode === 'fresh' ? ['add', 'drop'] : [mode]) as ('add' | 'drop')[]).map((side) =>
    {
        const rows = sides[side] || [];
        return { side, rows, questions: rows.length > CALL_ROWS ? CALL_QUESTIONS : rows.length >= 2 ? spread(rows.length).length : 0 };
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
        if (used + questions > CALL_QUESTIONS) { call += 1; used = 0; }
        if (rows.length > CALL_ROWS) { out.push(`call ${call} ${side}: groups - ${rows.length} rows`); used += CALL_QUESTIONS; continue; }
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
    const installed = Boolean(opts.installed);
    const rows = list.map((r): Row4 => [String(r.n), r.name, r.status, r.why.replace(/^required by /, '')]);
    const header: Row4 = ['#', LAYER_CATEGORY[layer as Layer], installed ? 'installed' : 'selected', 'required by'];
    // Trailing row-count footer: a verbatim paste carries it, so a display showing fewer
    // rows than it names (or missing it) is self-evidently truncated - the user's check,
    // not a prose guard on the model.
    const footer = `total: ${rows.length} ${layer} - ${TRUNCATION_NOTE}`;
    const notes = layer === 'plugins' ? (opts.leftOut || []).map((row) => row.line) : [];
    return [...tableLines(header, rows), ...notes, countsLine(list, installed), footer].join('\n') + '\n';
}
