// away-acts-plan.mts - the `Outside:` and `Act:` lines of an approved plan. A stub: no line is read and none is open.
// A flat hook module by contract (HOOK_MODULES).

import type { Env, Payload, PlanLine, ReadCtx } from './away-acts-types.mts';

export function planLinesIn(_text: string): PlanLine[]
{
    return [];
}
// Proved in this session's transcript, none taken back.
export function openLines(_payload: Payload, _env?: Env): PlanLine[]
{
    return [];
}
// In the newest open plan file, not in openLines.
export function closedLines(_root: string, _payload: Payload, _env?: Env): PlanLine[]
{
    return [];
}
// One use of an Act line.
export function takeAct(_payload: Payload, _command: string, _env?: Env): boolean
{
    return false;
}
// The acts no line opens; true on any doubt.
export function neverOpened(_command: string, _cwd: string, _ctx: ReadCtx): boolean
{
    return true;
}
