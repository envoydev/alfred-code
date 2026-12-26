// The audit calls of `stack-select.js`: each reads its files and returns the lines it prints. They need no --selection.
import { IGNORED_IN_FLAG } from '../redundant-ignored/constants.mts';
import { dropIgnoredRows } from '../redundant-ignored/drop-ignored.mts';
import { readIgnoresOf } from '../redundant-ignored/effects.mts';
import { findEvidenceGaps, findJudgment, findStackMissing, findStackRedundant } from './audit.mts';
import { findDependents } from './closure.mts';
import { CATEGORY_LAYER, EXIT } from './constants.mts';
import { Stop, requiredText, type Inputs } from './inputs.mts';
import type { Graph } from './types.mts';

const usage = (text: string): Stop => new Stop(`stack-select: ${text}`, EXIT.usage);

// Without --installed, --missing and --evidence-gaps are the FRESH-INSTALL mode setup's
// suggestions use: nothing is installed yet, so every seed and every matched signal is a line.
// A given --installed that cannot be read still fails - an empty inventory is never a fallback.
const installedOrFresh = (inputs: Inputs) => (inputs.has('--installed') ? inputs.json('--installed') : {});

// --redundant: project-relative audit for the validate command. Uses --installed (the
// inventory from disk) + --recs + the detected --stacks. An optional
// --found (the evidence scan's output) keeps every matched name; unreadable, it is no evidence.
function redundant(graph: Graph, inputs: Inputs): string[]
{
    const installed = inputs.json('--installed');
    const recs = inputs.recs();
    if (!installed || !recs) throw usage('--redundant needs --installed <inventory.json> and --recs <recommendations.json>');
    const detected = inputs.stacks(recs);
    const found = inputs.found();
    // --only <file>: lines of '<category> <name>'; only a redundant row that one of them names prints.
    const onlyFile = inputs.arg('--only') || '';
    const only = inputs.has('--only') ? new Set(requiredText(`--only ${inputs.arg('--only')}`, onlyFile, EXIT.usage).split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean)) : null;
    // --ignored-in <dir>: the child project's folder; a row that project's workspace record already ignores does not print.
    const ignores = inputs.has(IGNORED_IN_FLAG) ? readIgnoresOf(inputs.arg(IGNORED_IN_FLAG)) : [];
    return dropIgnoredRows(findStackRedundant(graph, recs, installed, detected, found, inputs.leftOut(recs)), ignores)
        .filter((r) => !only || only.has(`${r.category} ${r.name}`))
        .map((r) => (r.why ? `redundant: ${r.category} ${r.name} - ${r.why}` : `redundant: ${r.category} ${r.name} - owned by ${r.ownedBy}, not detected`));
}

// --judgment: the judgment catalog's installed-set half for the validate command -
// overlap: lines for pairs with every side installed, dormant: lines for installed
// occasion-bound items. The scan owns versionConflicts.
function judgment(_graph: Graph, inputs: Inputs): string[]
{
    const catalog = inputs.json('--judgment');
    const installed = inputs.json('--installed');
    if (!catalog || !installed) throw usage('--judgment needs a judgment.json and --installed <inventory.json>');
    return findJudgment(catalog, installed);
}

// --evidence-gaps: both evidence directions for the guided commands. With --recs +
// --stacks, evidence-missing lines that stack/baseline-missing already lists are dropped
// (the closure reason wins - one line per artifact, not two).
function evidenceGaps(graph: Graph, inputs: Inputs): string[]
{
    const foundFile = inputs.json('--found');
    const catalog = inputs.json('--catalog');
    const installed = installedOrFresh(inputs);
    if (!foundFile || !catalog || !installed) throw usage('--evidence-gaps needs --found <found.json> and --catalog <evidence.json> (plus --installed <inventory.json> over an install)');
    const gaps = findEvidenceGaps(catalog, foundFile.found || foundFile, installed);
    const recs = inputs.recs();
    const covered = new Set(recs ? findStackMissing(graph, recs, installed, inputs.stacks(recs)).map((m) => `${m.category}:${m.name}`) : []);
    // Never overstate droppability: an advisory item the kept closure still requires
    // names its holders - dropping it means dropping the holder, not the item.
    const heldBy = (category: keyof typeof CATEGORY_LAYER, name: string): string =>
    {
        const deps = findDependents(graph, installed, CATEGORY_LAYER[category], name);
        return deps.length ? `; held by ${deps.map((d) => `${d.category} ${d.name}`).join(', ')}` : '';
    };
    return [
        ...gaps.missing.filter((m) => !covered.has(`${m.category}:${m.name}`)).map((m) => `evidence-missing: ${m.category} ${m.name} - ${m.signal}, not installed`),
        ...gaps.unevidenced.map((u) => `no-evidence: ${u.category} ${u.name} - installed, no signal found (advisory${heldBy(u.category, u.name)})`),
    ];
}

// --missing: the ADD side of validate - detected-stack + baseline items not installed here.
function missing(graph: Graph, inputs: Inputs): string[]
{
    const installed = installedOrFresh(inputs);
    const recs = inputs.recs();
    if (!installed || !recs) throw usage('--missing needs --recs <recommendations.json> (plus --installed <inventory.json> over an install)');
    const rows = findStackMissing(graph, recs, installed, inputs.stacks(recs));
    // Fresh mode (setup): the baseline is every install's and the walk locks or pre-selects each
    // item, so its rows collapse to ONE count and the stack seeds stay readable (Task 18a M1).
    const listed = inputs.has('--installed') ? rows : rows.filter((m) => m.neededBy !== 'baseline');
    const baseline = rows.length - listed.length;
    return [...listed.map((m) => `missing: ${m.category} ${m.name} - needed by ${m.neededBy}, not installed`),
        ...(baseline ? [`baseline: ${baseline} item(s) every install carries - the walk locks or pre-selects each one`] : [])];
}

/** The audit flags, in the order a call that names two is answered. */
export const AUDIT_MODES: [string, (graph: Graph, inputs: Inputs) => string[]][] = [['--redundant', redundant], ['--judgment', judgment], ['--evidence-gaps', evidenceGaps], ['--missing', missing]];
