// away-acts-prompts.mts - a permission prompt judged in its parts, for the away judge. A stub: every answer is a stop.
// A flat hook module by contract (HOOK_MODULES).

import type { AwayTools, AwayVerdict, Payload } from './away-acts-types.mts';
import type { ParkFacts } from './permission-park-types.mts';

export function promptVerdict(_p: { payload: Payload; command: string; cwd: string; facts: ParkFacts }, _tools: AwayTools): AwayVerdict
{
    return { answer: 'stop', why: 'not judged' };
}
