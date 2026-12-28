// away-acts-prompts-types.mts - the shapes the permission-prompt judge and its parts share. Nothing here runs.
// A flat hook module by contract (HOOK_MODULES).

import type { AwayTools, Part, Payload, ReadCtx } from './away-acts-types.mts';

// What one simple command of the call is. `way`: a walk it would make has a narrower form. `env`: a compose call that passes
// but for the `.env` beside it, with the command to run in its place.
export type PromptKind =
    | { kind: 'delete' | 'get' | 'get-unread' | 'fine' | 'no' }
    | { kind: 'way'; way: string }
    | { kind: 'env'; command: string };

export interface PromptPart
{
    part: Part;
    before: readonly Part[];    // the commands that stand earlier in the call
    cwd: string;                // the folder of the call
    payload: Payload;
    ctx: ReadCtx;
    tools: AwayTools;
    project: { deletes: boolean };      // a delete of the project's own files stands in the call
}
