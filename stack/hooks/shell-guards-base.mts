// shell-guards-base.mts - what shell-guards-command.mts and its parts share: the payload test, the payload read and the prelude's load.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import { createRequire } from 'node:module';
import type { Payload, Prelude } from './shell-guards-types.mts';
const require = createRequire(import.meta.url);

// A parsed stdin is a payload when it is a plain object; each member is checked where it is read.
export const isPayload = (value: unknown): value is Payload => value !== null && typeof value === 'object' && !Array.isArray(value);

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

// The prelude beside this file, or null where a copy set has none (a block ask then reads as any other context).
export function preludeOf(): Prelude | null
{
    try { return require('./hook-prelude.mts') as Prelude; }
    catch { return null; }
}
