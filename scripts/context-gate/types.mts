// The shapes of the context gate (scripts/context-gate/): what the walk asks for and what effects.mts read.
import type { WALKS } from './constants.mts';

export type Walk = (typeof WALKS)[number];

// What the transcript and the engine said, before any wording. `sum` is the last reply's input + cache read + cache
// write, null when no usage row was found; `at` is the trigger in tokens, null when the engine switched it off.
export interface GateFacts
{
    walk: Walk;
    off: boolean;
    transcript: boolean;
    sum: number | null;
    at: number | null;
    triggerText: string;
    priorWalk: boolean;
    // The session's id is on the walk-answers 'Run here' list: the user answered that ask in this session.
    ranHere: boolean;
}

export interface UsageCounts
{
    input_tokens?: number | undefined;
    cache_read_input_tokens?: number | undefined;
    cache_creation_input_tokens?: number | undefined;
}
