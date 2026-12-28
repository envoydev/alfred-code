// Validate's audits over an install: what is redundant, missing, unevidenced or dormant. Pure.
import { redundantLeftOut } from '../recs-conditions/apply.mts';
import type { LeftOut } from '../recs-conditions/types.mts';
import { computeClosure } from './closure.mts';
import { CATEGORY_LAYER, EVIDENCE_LAYERS, LAYERS, LAYER_CATEGORY } from './constants.mts';
import type { Closure, EvidenceCatalog, EvidenceGaps, Found, Graph, Judgment, Layer, MissingRow, Recs, RedundantRow, Selection } from './types.mts';

// The judgment catalog's installed-set half (meta/judgment.json):
// overlap pairs surfaced only when EVERY item of the pair is installed - each side's unique
// gap rides the line so the keep decision hinges on it - and dormant lines for installed
// occasion-bound items, the cadence text as the citation. The scan owns the catalog's third
// section (versionConflicts - it needs the project's manifests, not the installed set).
export function findJudgment(judgment: Judgment, installed: Selection | null | undefined): string[]
{
    const split = (ref: string) => { const i = ref.indexOf(':'); return { cat: ref.slice(0, i), name: ref.slice(i + 1) }; };
    const has = (ref: string) => { const { cat, name } = split(ref); return ((installed || {})[(CATEGORY_LAYER as Record<string, string>)[cat] as string] || []).includes(name); };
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

// The validate command's core: an installed artifact is REDUNDANT when its entire owning
// stack is absent from the detected project. Ownership is derived - run each stack's
// recommended set through the closure and record what it pulls; exclude the always-baseline
// closure up front (never redundant). Shared items (an owner is detected) and non-stack
// deliberate extras (owned by nothing) survive, and so does anything the evidence scan matched
// (`found`, scan-evidence's per-layer map): evidence proves use the way a detected owner does, or
// the --evidence-gaps pass would flag the removal back as evidence-missing on the next run.
// Returns [{category, name, ownedBy}].
export function findStackRedundant(graph: Graph, recs: Recs | null | undefined, installed: Selection | null | undefined, detected: string[] | null | undefined, found: Found | null = null, leftOut: LeftOut[] = []): RedundantRow[]
{
    const detectedSet = new Set(detected || []);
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
    const out: RedundantRow[] = redundantLeftOut(leftOut, installed?.plugins);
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
            out.push({ category: LAYER_CATEGORY[l], name, ownedBy: [...own].sort().join(',') });
        }
    }
    return out;
}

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

// The inverse of findStackRedundant, for the validate walk's ADD side: what a fresh install
// for the DETECTED stacks (plus the always-baseline) would lay down that is NOT installed here.
// `neededBy` names the source(s) - 'baseline' or the detected stack(s) whose closure pulls it.
export function findStackMissing(graph: Graph, recs: Recs | null | undefined, installed: Selection | null | undefined, detected: string[] | null | undefined): MissingRow[]
{
    const sources: Record<string, Closure> = { baseline: computeClosure(graph, (recs && recs.always) || {}) };
    for (const st of new Set(detected || [])) sources[st] = computeClosure(graph, ((recs && recs.stacks) || {})[st] || {});

    const out: MissingRow[] = [];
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
            out.push({ category: LAYER_CATEGORY[l], name, neededBy });
        }
    }
    return out;
}

// Evidence layer: gaps between what scan-evidence.js found and what is installed.
// missing = evidence present, artifact not installed (actionable add). unevidenced =
// installed, catalog-listed, no signal (ADVISORY ONLY - never a removal; package absence is
// weak proof). Artifacts without a catalog entry never appear - absence of a signal
// definition is not absence of evidence.
export function findEvidenceGaps(catalog: EvidenceCatalog | null | undefined, found: Found | null | undefined, installed: Selection | null | undefined): EvidenceGaps
{
    const missing: EvidenceGaps['missing'] = [];
    const unevidenced: EvidenceGaps['unevidenced'] = [];
    for (const l of EVIDENCE_LAYERS)
    {
        const foundL = (found && found[l]) || {};
        const have = new Set((installed && installed[l]) || []);
        const parked = new Set(offHere(installed, l));
        for (const name of Object.keys((catalog && catalog[l]) || {}))
        {
            const signal = foundL[name];
            if (signal && !have.has(name) && !parked.has(name)) missing.push({ category: LAYER_CATEGORY[l], name, signal });
            else if (!signal && have.has(name)) unevidenced.push({ category: LAYER_CATEGORY[l], name });
        }
    }
    return { missing, unevidenced };
}
