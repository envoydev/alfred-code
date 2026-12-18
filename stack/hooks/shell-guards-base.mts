// shell-guards-base.mts - what shell-guards-command.mts and its parts share: the dispatcher's name, the payload test and the payload read.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import type { Payload } from './shell-guards-types.mts';

// A parsed stdin is a payload when it is a plain object; each member is checked where it is read.
export const isPayload = (value: unknown): value is Payload => value !== null && typeof value === 'object' && !Array.isArray(value);
export const SELF = 'shell-guards';

// The payload a stdin holds, or null where it is no JSON object.
export function payloadOf(stdin: Buffer): Payload | null
{
    try
    {
        const parsed: unknown = JSON.parse(stdin.toString('utf8'));
        return isPayload(parsed) ? parsed : null;
    }
    catch { return null; }
}
