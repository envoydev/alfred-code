import { USER_OFF_WINS } from '../install/plugins-command.mts';
import { redundantLeftOut } from '../recs-conditions/apply.mts';
import type { LeftOut } from '../recs-conditions/types.mts';
import { computeClosure, lockedHooks, withAlways } from './closure.mts';
import type { Category, Closure, EvidenceCatalog, Graph, Layer, Recs, Row4, Selection, TableOptions, TableRow } from './closure.mts';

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
