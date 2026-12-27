// Whether a person can answer a guard's prompt, and what a guard's block does: ask, deny or park.
// A part of hook-prelude.mts.

import { isPlainObject } from './hook-prelude-constants.mts';
import type { Env, Payload } from './hook-prelude-types.mts';
import { envOf } from './hook-prelude-gates.mts';
import { classOf, cursorHost, guardLevel, printMode } from './hook-prelude-host.mts';
import { awayNow } from './hook-prelude-presence.mts';
import { autoRunFor } from './hook-prelude-modes.mts';
import { pluginWalkNow } from './hook-prelude-flow.mts';
import { parkedBefore } from './hook-prelude-park.mts';
import { lastSaidAt } from './hook-prelude-transcript.mts';

const NO_ANSWER_MODES = new Set<unknown>(['dontAsk', 'bypassPermissions']);
const SUBAGENT_HANDBACK = 'SubagentHandback';
// Whether a person can answer a prompt for this call. False for anything but a plain-object payload, the handback tool, a
// Cursor payload, a mode that never prompts, ALFRED_CODE_UNATTENDED=1, print mode and the rollback switch
// ALFRED_CODE_GUARD_ASK=0. It never reads the auto-run stamp: an idle user under auto-run is asked. A throw reads as false.
export function canAsk(input: unknown, env: Env = process.env): boolean
{
    try
    {
        if (!isPlainObject(input)) return false;
        if (input.tool_name === SUBAGENT_HANDBACK) return false;
        if (cursorHost(input)) return false;
        if (NO_ANSWER_MODES.has(input.permission_mode)) return false;
        const source = env || process.env;
        if (String(source.ALFRED_CODE_UNATTENDED || '').trim() === '1') return false;
        if (printMode(input, source)) return false;
        return String(envOf(source, 'GUARD_ASK') ?? '').trim() !== '0';
    }
    catch { return false; }
}
// What a guard block does for a class, the caller and the mode: 'ask' the user, 'deny' with no prompt, or 'park' the act
// for the close. Level high gives today's result first; a hand-back is never parked; a route is never asked; a plugin walk
// under auto-run asks, since its asks go to the user; a throw reads as today's result. Under auto-run a routine act parks
// - and is asked when the same call comes back after the user's next typed message (the user's rule of 2026-12-22) - and
// a critical one - a security act, the ruling of 2026-12-21 - parks when the user is away or the level is `low`.
export function guardMode(input?: Payload | null, env?: Env, cls?: unknown): string
{
    const askable = canAsk(input, env);
    try
    {
        if (guardLevel(env) === 'high') return askable ? 'ask' : 'deny';
        if (input && input.tool_name === SUBAGENT_HANDBACK) return 'deny';
        const kind = classOf(cls);
        if (kind === 'route') return 'deny';
        const auto = autoRunFor(input, env) && !pluginWalkNow(input);
        const parkOrDeny = auto ? 'park' : 'deny';
        if (!askable) return parkOrDeny;
        if (input && input.agent_id) return parkOrDeny;
        if (!auto) return 'ask';
        // A routine act parked before the user's newest typed message is asked while they are here: the run tries it again.
        if (kind === 'routine') return !awayNow(input, env) && parkedBefore(input || {}, env || process.env, lastSaidAt(String(input?.transcript_path || ''))) ? 'ask' : 'park';
        return awayNow(input, env) ? 'park' : 'ask';
    }
    catch { return askable ? 'ask' : 'deny'; }
}
