import { LINE_WORDS } from '../derive-state/constants.mts';
import { applyConditions } from '../recs-conditions/apply.mts';
import { ALWAYS_KEY, BASELINE_WORD, EVIDENCE_LAYERS, EVIDENCE_WORD, PICK_LAYERS, WHOLE_LIBRARY_HINT } from './constants.mts';
import type { DefaultPicks, EvidenceFound, Recs } from './types.mts';
import type { Picks } from '../stack-select-command.mts';

const namesOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []);

// The picks init would recommend: the `always` baseline of each layer plus the seeds of every detected stack the data knows.
// A stack key the data lacks adds nothing and is left out of `stacks`.
function recommendedPicks(recs: Recs, stacks: readonly string[]): { picks: Picks; stacks: string[] }
{
    const known = stacks.filter((stack) => Object.hasOwn(recs.stacks ?? {}, stack));
    const sources = [recs[ALWAYS_KEY] ?? {}, ...known.map((stack) => recs.stacks?.[stack] ?? {})];
    const picks: Picks = {};
    for (const layer of PICK_LAYERS) picks[layer] = [...new Set(sources.flatMap((source) => namesOf(source[layer])))];
    return { picks, stacks: known };
}

// Init's walk pre-selects the evidence rows too: the skills and plugins `scan-evidence` found. `evidence` names each one added.
function withEvidence(picks: Picks, found: EvidenceFound | null): { picks: Picks; evidence: string[] }
{
    const next: Picks = { ...picks };
    const evidence: string[] = [];
    for (const layer of EVIDENCE_LAYERS)
    {
        const held = new Set(next[layer] ?? []);
        const added = Object.keys(found?.[layer] ?? {}).filter((name) => !held.has(name));
        next[layer] = [...held, ...added];
        evidence.push(...added);
    }
    return { picks: next, evidence };
}

// What a no-selection install picks before the graph closes it: the recommendations over the data's conditions
// (a plugin left out where another is enabled), then the evidence rows.
export function defaultPicks(recs: Recs, detected: readonly string[], enabledKeys: readonly string[], found: EvidenceFound | null): DefaultPicks
{
    const applied = applyConditions(recs, enabledKeys);
    const recommended = recommendedPicks(applied.recs, detected);
    const withFound = withEvidence(recommended.picks, found);
    return { picks: withFound.picks, stacks: recommended.stacks, evidence: withFound.evidence, leftOut: applied.leftOut.map((row) => row.name) };
}

export function selectionText(picks: Picks): string
{
    const lines = PICK_LAYERS.flatMap((layer) => (picks[layer] ?? []).map((name) => `${LINE_WORDS[layer]} ${name}`));
    return lines.length ? `${lines.join('\n')}\n` : '';
}

// The one line a no-selection install says about what it picked.
export function defaultPickedLine(stacks: readonly string[], evidence: readonly string[], skillCount: number, agentCount: number): string
{
    const names = [BASELINE_WORD, ...stacks, ...(evidence.length ? [`${EVIDENCE_WORD} ${evidence.join(', ')}`] : [])].join(' + ');
    return `selection: ${names} (${skillCount} skills, ${agentCount} agents) - ${WHOLE_LIBRARY_HINT}`;
}
