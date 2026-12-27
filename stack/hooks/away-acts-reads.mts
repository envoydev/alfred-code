// away-acts-reads.mts - a plain read outside the workspace, and a program that gets an outside path. A stub: every answer is the one
// that stops.
// A flat hook module by contract (HOOK_MODULES).

import type { AwayTools, AwayVerdict, Part, ReadCtx } from './away-acts-types.mts';

const notJudged = (): AwayVerdict => ({ answer: 'stop', why: 'not judged' });

export function partRead(_part: Part, _ctx: ReadCtx, _tools: AwayTools): 'plain' | 'other' | { way: string }
{
    return 'other';
}
export function outsideRead(_tool: string, _input: Record<string, unknown>, _cwd: string, _ctx: ReadCtx, _tools: AwayTools): AwayVerdict
{
    return notJudged();
}
export function programOutside(_command: string, _cwd: string, _ctx: ReadCtx, _tools: AwayTools): AwayVerdict
{
    return notJudged();
}
// Whether a write or a delete at this path stays in the scratchpad.
export function landsIn(_abs: string, _before: readonly Part[], _ctx: ReadCtx): boolean
{
    return false;
}
