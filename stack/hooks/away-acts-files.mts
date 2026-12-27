// away-acts-files.mts - the data-file, query and scratch-discard rows of the away judge. A stub: every answer is a stop.
// A flat hook module by contract (HOOK_MODULES).

import type { AwayTools, AwayVerdict, Payload } from './away-acts-types.mts';

const notJudged = (): AwayVerdict => ({ answer: 'stop', why: 'not judged' });

export function dataFile(_file: string, _asked: { offset?: number; limit?: number }, _tools: AwayTools): AwayVerdict
{
    return notJudged();
}
export function queryWay(_tokens: string[]): AwayVerdict
{
    return notJudged();
}
export function scratchDiscard(_d: { cwds: string[]; calls: string[][]; whole: boolean; payload: Payload }, _tools: AwayTools): AwayVerdict
{
    return notJudged();
}
