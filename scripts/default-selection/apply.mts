import { applyConditions } from '../recs-conditions/apply.mts';
import { computeClosure } from '../stack-select-command.mts';
import type { Graph } from '../stack-select-command.mts';
import { ALWAYS_KEY, BASELINE_WORD, LINE_OF_LAYER, PICK_LAYERS, WHOLE_LIBRARY_HINT } from './constants.mts';
import type { DefaultSelection, Picks, Recs } from './types.mts';

const namesOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []);

// The picks init would recommend: the `always` baseline of each layer plus the seeds of every detected stack the data knows.
// A stack key the data lacks adds nothing and is left out of `stacks`.
export function recommendedPicks(recs: Recs, stacks: readonly string[]): { picks: Picks; stacks: string[] }
{
    const known = stacks.filter((stack) => Object.hasOwn(recs.stacks ?? {}, stack));
    const sources = [recs[ALWAYS_KEY] ?? {}, ...known.map((stack) => recs.stacks?.[stack] ?? {})];
    const picks: Picks = {};
    for (const layer of PICK_LAYERS) picks[layer] = [...new Set(sources.flatMap((source) => namesOf(source[layer])))];
    return { picks, stacks: known };
}

export function selectionText(picks: Picks): string
{
    const lines = PICK_LAYERS.flatMap((layer) => (picks[layer] ?? []).map((name) => `${LINE_OF_LAYER[layer]} ${name}`));
    return lines.length ? `${lines.join('\n')}\n` : '';
}

// The picks closed over the graph, so the install's own closure finds nothing to add and says nothing. No graph, no closure.
function closedPicks(graph: Graph | null, picks: Picks): Picks
{
    if (!graph) return picks;
    const closure = computeClosure(graph, picks);
    return { ...picks, skills: closure.skills, agents: closure.agents, rules: closure.rules, plugins: closure.plugins, mcps: closure.mcps, hooks: closure.hooks };
}

// A no-selection install's picks as a selection file: what the recommendations give the detected stacks, with the data's
// conditions applied (a plugin left out where another is enabled), closed over the graph like a walk's file.
export function defaultSelection(recs: Recs, graph: Graph | null, detected: readonly string[], enabledKeys: readonly string[]): DefaultSelection
{
    const applied = applyConditions(recs, enabledKeys);
    const { picks, stacks } = recommendedPicks(applied.recs, detected);
    return { text: selectionText(closedPicks(graph, picks)), stacks, leftOut: applied.leftOut.map((row) => row.name) };
}

// The one line a no-selection install says about what it picked.
export function defaultPickedLine(stacks: readonly string[], skillCount: number, agentCount: number): string
{
    const names = [BASELINE_WORD, ...stacks].join(' + ');
    return `selection: ${names} (${skillCount} skills, ${agentCount} agents) - ${WHOLE_LIBRARY_HINT}`;
}
