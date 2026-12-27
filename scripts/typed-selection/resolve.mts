// A typed line against a set of installed or marked rows: what it adds and drops, what else that needs or takes, and the asks that leaves open.
// Pure: the graph, the set and the memory of the calls before come in; the lines to print and the rows to write go out.
import { LOCKED_HOOKS } from '../install/selection-constants.mts';
import { computeClosure, findDependents, findOrphans, withAlways } from '../stack-select/closure.mts';
import { LAYER_CATEGORY } from '../stack-select/constants.mts';
import type { Closure, Graph, Selection } from '../stack-select/types.mts';
import { catalogOf, closest, place } from './catalog.mts';
import { KINDS, LAYER_ORDER } from './constants.mts';
import type { Asked, Command, Kind, Layer, Memory, Placed, Resolved, ResolveInput, Row, Typed, Verb } from './types.mts';

export const said = (row: Row): string => `${LAYER_CATEGORY[row.layer]} ${row.name}`;
const same = (a: Row, b: Row): boolean => a.layer === b.layer && a.name === b.name;
export const within = (rows: readonly Row[], row: Row): boolean => rows.some((r) => same(r, row));
const word = (rows: readonly Placed[], row: Placed): boolean => rows.some((r) => same(r, row) && r.verb === row.verb);
export const holds = (set: Selection | Closure, row: Row): boolean => ((set as Selection)[row.layer] ?? []).includes(row.name);
export const rowsOf = (set: Selection | Closure): Row[] => LAYER_ORDER.flatMap((layer) => ((set as Selection)[layer] ?? []).map((name) => ({ layer, name })));
export const selectionOf = (rows: readonly Row[]): Selection => Object.fromEntries(LAYER_ORDER.map((layer) => [layer, [...new Set(rows.filter((r) => r.layer === layer).map((r) => r.name))]]));
const without = (rows: readonly Row[], gone: readonly Row[]): Row[] => rows.filter((r) => !within(gone, r));
const layersOf = (rows: readonly Row[]): Layer[] => LAYER_ORDER.filter((l) => rows.some((r) => r.layer === l));
const verbed = (verb: Verb, row: Row): Placed => ({ verb, layer: row.layer, name: row.name });
/** The rows whose own closure reaches `row`. */
const reaching = (graph: Graph, rows: readonly Row[], row: Row): Row[] => rows.filter((r) => !same(r, row) && holds(computeClosure(graph, selectionOf([r])), row));

const nothingOpen = (): Memory['open'] => ({ needs: [], takes: [], clash: [] });
export const emptyMemory = (command: Command): Memory => ({ version: 1, for: command, open: nothingOpen(), agreed: [], out: [], left: [], settled: null });

// The answers to what the last call opened. An agreed need or take joins `agreed`; an agreed take of a row the line itself adds goes out
// of the line too, so no row is ever added and dropped at once. A refused one takes the rows it hangs on out of the line, or out of the walk's picks where a pick asked for it. In a clash 'The later answer' takes the typed rows out, 'Your line' the later ones.
function answered(memory: Memory, line: readonly Placed[], agreed: readonly Kind[], refused: readonly Kind[]): Memory
{
    const next: Memory = { ...memory, open: nothingOpen(), agreed: [...memory.agreed], out: [...memory.out], left: [...memory.left] };
    const add = (list: Placed[], rows: readonly Placed[]) => { for (const r of rows) if (!word(list, r)) list.push(verbed(r.verb, r)); };
    for (const kind of KINDS)
    {
        const open = memory.open[kind];
        const by = open.flatMap((row) => row.by);
        if (agreed.includes(kind))
        {
            // A needed row a table took out, given up with the items that need it, is agreed no longer.
            if (kind === 'clash') next.agreed = next.agreed.filter((a) => !open.some((r) => r.table && r.verb === 'drop' && same(a, r)));
            // A typed row that goes for a table change may still stand in raw.json: its `table` mark takes it from there.
            if (kind === 'clash') for (const r of open.filter((o) => o.table)) for (const b of r.by) { if (!word(next.out, b)) next.out.push({ ...verbed(b.verb, b), table: true }); }
            add(kind === 'clash' ? next.out : next.agreed, kind === 'clash' ? by : open);
            if (kind === 'takes') add(next.out, line.filter((r) => r.verb === 'add' && within(open, r)));
        }
        else if (refused.includes(kind) && kind === 'clash')
            for (const r of open) { if (!word(next.left, r)) next.left.push(r.table ? { ...verbed(r.verb, r), table: true } : verbed(r.verb, r)); }
        else if (refused.includes(kind)) { add(next.out, by.filter((r) => word(line, r))); add(next.left, by.filter((r) => !word(line, r))); }
    }
    return next;
}

// Why no answer can drop a row: every install carries it, or something every install carries needs it.
function lockOf(graph: Graph, always: ResolveInput['always'], row: Row): string | null
{
    const carried = 'every install carries it';
    if (row.layer === 'hooks') return LOCKED_HOOKS.includes(row.name) ? carried : null;
    const base = withAlways({}, always);
    if (holds(base, row)) return carried;
    const holder = reaching(graph, rowsOf(base), row)[0];
    return holder ? `required by the always-on ${said(holder)}` : null;
}

// init's second call: the settled layers were written with the line applied, so a typed row that reads otherwise is a change the user
// made in a table since. A row every install carries is in no selection, and a parent's row is read from ignores.txt.
function tableChanges(input: ResolveInput, line: readonly Placed[], carried: Selection): Placed[]
{
    const { base, inherited, ignored, always, graph } = input;
    return line.flatMap((row): Placed[] =>
    {
        if (row.verb === 'add' ? holds(carried, row) || (row.layer === 'hooks' && LOCKED_HOOKS.includes(row.name)) : lockOf(graph, always, row) !== null) return [];
        const parents = inherited !== null && holds(inherited, row);
        const held = parents ? !within(ignored, row) || holds(base, row) : holds(base, row);
        if (row.verb === 'drop') return held ? [{ ...verbed('add', row), table: true }] : [];
        const out = parents ? within(ignored, row) : !holds(base, row);
        return out ? [{ ...verbed('drop', row), table: true }] : [];
    });
}

interface Named { lines: string[]; asks: string[]; line: Placed[] }
// Each typed name in its layer; a name with no row, or with rows in two layers, is an ask.
function named(graph: Graph, typed: readonly Typed[]): Named
{
    const catalog = catalogOf(graph);
    const out: Named = { lines: [], asks: [], line: [] };
    for (const t of typed)
    {
        const at = place(t, catalog);
        if ('unknown' in at) out.asks.push(`ask unknown: ${t.name} (${t.verb}) - closest: ${closest(t, catalog).map((r) => `${r.name} (${LAYER_CATEGORY[r.layer]})`).join(', ') || 'none'}`);
        else if ('layers' in at) out.asks.push(`ask two-layers: ${t.name} - ${at.layers.join(', ')}`);
        else
        {
            if (at.moved && t.layer !== null) out.lines.push(`moved: ${t.name} - ${LAYER_CATEGORY[at.placed.layer]}, not ${LAYER_CATEGORY[t.layer]}`);
            if (!within(out.line, at.placed)) out.line.push(at.placed);
        }
    }
    return out;
}

export function resolve(input: ResolveInput): Resolved
{
    const { graph, command, always, base, inherited } = input;
    const names = named(graph, input.typed);
    const memory = answered(input.memory, names.line, input.agreed, input.refused);
    const stop = (lines: string[], asks: number, over: Partial<Memory>): Resolved =>
        ({ lines: [...lines, `asks: ${asks}`], asks, memory: { ...memory, ...over }, settled: [], adds: [], drops: [], later: [], restored: [], removed: [] });
    // The names first: a closure over a line with a hole in it would ask about rows the corrected name may bring.
    if (names.asks.length > 0) return stop([...names.lines, ...names.asks], names.asks.length, {});
    let line = names.line.filter((r) => !word(memory.out, r));
    const init = command === 'init';
    const second = input.later !== null;
    const carried = withAlways({}, always);
    const written = init && second && memory.settled !== null;
    let changes = written ? tableChanges(input, line, carried).filter((r) => !word(memory.left, r)) : [];
    // The needed rows an earlier answer added and a table took out since.
    const lost = written ? memory.agreed.filter((r) => r.held && !holds(base, r) && !word(memory.left, verbed('drop', r))) : [];
    // A typed add taken out together with a row it needs is the user's own act on both: it leaves the line and nothing is asked.
    const both = changes.filter((c) => c.verb === 'drop' && lost.some((y) => holds(computeClosure(graph, selectionOf([c])), y)));
    memory.out.push(...both.map((r) => verbed('add', r)));
    line = line.filter((r) => !word(memory.out, r));
    changes = without(changes, both) as Placed[];
    // What the answers took out of the line is told, so no typed name goes unseen.
    const outs = names.line.filter((r) => word(memory.out, r)).map((r) => `out: ${r.verb} ${said(r)} - your answer left it out`);
    if (line.length === 0 && memory.settled === null) return stop([...names.lines, 'settled: none', ...outs], 0, { settled: [] });
    const settled = memory.settled ?? layersOf(line);

    // A needed row taken out on its own is asked about with the typed items that need it; with none it is agreed no longer.
    const adding = line.filter((r) => r.verb === 'add');
    const asked = lost.filter((y) => reaching(graph, adding, y).length > 0);
    memory.agreed = without(memory.agreed, lost.filter((y) => !within(asked, y))) as Placed[];
    changes.push(...asked.map((y): Placed => ({ ...verbed('drop', y), table: true })));

    // The accepted file holds the first call's own rows too: what is left after them is what the later answers changed.
    const answeredLater = (input.later ?? []).filter((r) => !word(names.line, r) && !word(memory.agreed, r) && !word(memory.left, r));
    const later = [...answeredLater, ...changes];
    const leftOut = memory.left.filter((r) => !r.table);
    const removed = memory.out.filter((r) => r.table && r.verb === 'add');
    // What a joined child has of its parent. init counts every row. A child's read-back names what it has but the rules, which load from
    // the parent's own files; any other row it lacks and does not ignore arrives with the next installer run.
    const arriving = without(inherited ? rowsOf(inherited) : [], input.ignored);
    const parent = init ? arriving : arriving.filter((r) => r.layer === 'rules');
    const before = selectionOf([...rowsOf(input.marks ?? base), ...(init && inherited ? rowsOf(inherited) : parent)]);
    const now = selectionOf(without([...rowsOf(base), ...parent], [...later.filter((r) => r.verb === 'drop'), ...(init ? [...leftOut, ...removed] : [])]));
    const expected = computeClosure(graph, withAlways(before, always));

    const adds: Placed[] = [];
    const drops: Placed[] = [];
    const absent: Placed[] = [];
    const still: string[] = [];
    for (const row of line)
    {
        const lock = row.verb === 'drop' ? lockOf(graph, always, row) : null;
        const here = holds(before, row) || holds(carried, row) || (row.layer === 'hooks' && LOCKED_HOOKS.includes(row.name));
        if (lock !== null) still.push(`locked: ${said(row)} - ${lock}`);
        else if (row.verb === 'drop' && row.layer === 'hooks' && input.hooksUnread) still.push(`plan answered: hooks=no - the hooks layer is not walked, so ${said(row)} stays`);
        else if (row.verb === 'add') { if (here) still.push(`already: ${said(row)}`); else adds.push(row); }
        // A row the set only requires is there too: a drop of it is a change.
        else if (here || holds(expected, row) || within(arriving, row)) drops.push(row);
        else { still.push(`already: ${said(row)}`); absent.push(row); }
    }

    // Who needs a dropped row. An agreed one goes with it; one a later answer brought is a clash; the rest are one ask.
    const open = nothingOpen();
    const taken: Placed[] = [];
    // A dropped row that is not there counts too: an add of the same line must not bring it.
    const gone = [...drops, ...absent];
    const standing = without([...rowsOf(now), ...adds, ...later.filter((r) => r.verb === 'add')], gone);
    const needing = new Map<string, Asked>();
    for (const drop of gone)
        for (const d of findDependents(graph, selectionOf(standing), drop.layer, drop.name))
        {
            const row = verbed('drop', { layer: `${d.category}s` as Layer, name: d.name });
            const known = needing.get(said(row));
            if (known) known.by.push(drop);
            else needing.set(said(row), { ...row, by: [drop], why: '' });
        }
    for (const row of needing.values())
    {
        const brought = second && (init || later.some((r) => r.verb === 'add' && same(r, row)));
        if (brought) open.clash.push({ ...row, verb: 'add', why: `needs ${row.by.map(said).join(', ')}, which your line drops` });
        else if (command === 'uninstall' || word(memory.agreed, row)) taken.push(verbed('drop', row));
        else open.takes.push({ ...row, why: `requires ${row.by.map(said).join(', ')}` });
    }
    // On init's second call an agreed row is out of the picks already; it stays dropped while what it needs is.
    if (init && second)
        for (const row of memory.agreed)
            if (row.verb === 'drop' && holds(before, row) && !holds(now, row) && gone.some((d) => reaching(graph, [row], d).length > 0)) taken.push(row);
    for (const row of later.filter((r) => r.verb === 'add' && within(gone, r)))
        open.clash.push({ ...row, by: line.filter((r) => r.verb === 'drop' && same(r, row)), why: row.table ? 'you picked it in a table; your line drops it' : 'your line drops it' });
    for (const row of later.filter((r) => r.verb === 'drop'))
    {
        const by = [...line.filter((r) => r.verb === 'add' && same(r, row)), ...reaching(graph, line.filter((r) => r.verb === 'add'), row).map((r) => verbed('add', r))];
        const why = !row.table ? `needed by ${by.map(said).join(', ')} of your line`
            : within(asked, row) ? `you took it out in a table; your line adds ${by.map(said).join(', ')}, which needs it` : 'you took it out in a table; your line adds it';
        if (by.length > 0) open.clash.push({ ...row, by, why });
    }

    // What the line pulls in and nobody named. In init a row of a layer still to be walked is shown there as required.
    const goes = [...gone, ...taken];
    const picks = without([...rowsOf(now), ...adds], goes);
    const after = computeClosure(graph, withAlways(selectionOf(picks), always));
    const joins: Placed[] = [];
    for (const row of rowsOf(after))
    {
        if (within(picks, row) || holds(expected, row) || holds(carried, row) || within(goes, row) || row.layer === 'hooks') continue;
        if (init && !settled.includes(row.layer)) continue;
        // A row whose clash is open is asked about there and nowhere else.
        if (within(asked, row)) continue;
        const need = verbed('add', row);
        if (word(memory.agreed, need)) joins.push(need);
        else open.needs.push({ ...need, by: reaching(graph, init ? picks : adds, row).map((r) => verbed('add', r)), why: (after.reasons[row.name] ?? '').replace(/^required by /, '') });
    }

    const added = [...adds, ...joins];
    const dropped = [...drops, ...taken];
    // init's marked rows are picks of their own, so none of them is an orphan.
    const orphans = init ? [] : findOrphans(graph, selectionOf([...picks, ...joins]), selectionOf(dropped)).filter((o) => !holds(carried, { layer: `${o.category}s` as Layer, name: o.name }));
    const home = (row: Row, text: string): string => (inherited && holds(inherited, row) ? ` - ${text}` : '');
    const asks = KINDS.flatMap((kind) => open[kind].map((row) => `ask ${kind}: ${said(row)} - ${row.why}`));
    const takes = (row: Placed): string => `takes: ${said(row)} - ${needing.get(said(row))?.by.map((d) => `requires ${said(d)}`).join(', ') ?? 'agreed'}`;
    // init's picks are written between the calls, so a row an earlier answer moved for an item a later one took out stays where it went.
    const gave = init && second && asks.length === 0 ? names.line.filter((r) => word(memory.out, r)) : [];
    const forGone = (row: Row, verb: Placed['verb']): boolean => gave.some((g) => g.verb === verb && (verb === 'drop' ? reaching(graph, [row], g).length > 0 : reaching(graph, [g], row).length > 0));
    const stillOut = memory.agreed.filter((r) => r.verb === 'drop' && !holds(base, r) && forGone(r, 'drop') && !gone.some((d) => reaching(graph, [r], d).length > 0));
    const stillIn = memory.agreed.filter((r) => r.verb === 'add' && holds(base, r) && forGone(r, 'add') && reaching(graph, rowsOf(after), r).length === 0);
    const left = [
        ...(stillOut.length > 0 ? [`still out: ${stillOut.map(said).join(', ')} - agreed for a drop your answer took out`] : []),
        ...(stillIn.length > 0 ? [`still in: ${stillIn.map(said).join(', ')} - added for an item your answer took out`] : []),
    ];
    return {
        lines: [
            ...names.lines, `settled: ${settled.join(', ')}`,
            ...added.map((r) => `add: ${said(r)}${home(r, 'ignored here')}`),
            ...drops.map((r) => `drop: ${said(r)}${home(r, 'from root')}`),
            ...taken.map((r) => (command === 'uninstall' ? takes(r) : `drop: ${said(r)}${home(r, 'from root')}`)),
            ...still, ...outs, ...left, ...orphans.map((o) => `orphan: ${o.category} ${o.name} - ${o.why}`), ...asks, `asks: ${asks.length}`,
        ],
        asks: asks.length,
        // Once the files are written they hold what 'Your line' chose, so a later change of the same row is asked about again.
        memory: { ...memory, open, settled: asks.length === 0 ? settled : memory.settled, left: asks.length === 0 ? leftOut : memory.left,
            agreed: init && asks.length === 0 ? memory.agreed.map((r): Placed => (within(added, r) ? { ...r, held: true } : r)) : memory.agreed,
            out: asks.length === 0 ? memory.out.map((r) => verbed(r.verb, r)) : memory.out },
        settled, adds: added, drops: init ? [...dropped, ...absent] : dropped, later,
        restored: asks.length === 0 ? memory.left.filter((r) => r.table && r.verb === 'drop') : [], removed,
    };
}
