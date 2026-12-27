// Whether a person can answer a guard's prompt, and what a guard's block does: ask, deny or park.
// A part of hook-prelude.mts.

import { PRESENT_DONT_ASK, PRESENT_NO_PROMPT,PRESENT_PROMPTS_OFF, PRESENT_SEAT, isPlainObject } from './hook-prelude-constants.mts';
import type { Env, Payload } from './hook-prelude-types.mts';
import { envOf } from './hook-prelude-gates.mts';
import { classOf, cursorHost, guardLevel, printMode } from './hook-prelude-host.mts';
import { awayNow, backSince, presenceOf } from './hook-prelude-presence.mts';
import { autoRunFor } from './hook-prelude-modes.mts';
import { pluginWalkNow } from './hook-prelude-flow.mts';
import { parkedAt, parkedBefore } from './hook-prelude-park.mts';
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
// The line a deny carries under the typed `present`: how the user is reached where no prompt did it. '' for anything else, and for
// a throw - the deny then stands with the guard's reason alone.
export function presentDeny(input: Payload, env: Env = process.env, cls?: unknown): string
{
    try
    {
        if (classOf(cls) === 'route' || input.tool_name === SUBAGENT_HANDBACK || guardLevel(env) === 'high') return '';
        if (!autoRunFor(input, env) || pluginWalkNow(input) || presenceOf(input, env) !== 'present') return '';
        if (input.agent_id) return PRESENT_SEAT;
        if (String(envOf(env || process.env, 'GUARD_ASK') ?? '').trim() === '0') return PRESENT_PROMPTS_OFF;
        if (input.permission_mode === 'dontAsk') return PRESENT_DONT_ASK;
        return NO_ANSWER_MODES.has(input.permission_mode) ? PRESENT_NO_PROMPT : '';
    }
    catch { return ''; }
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
        const seat = Boolean(input && input.agent_id);
        const who = auto ? presenceOf(input, env) : 'clock';
        // The typed `present`: the user is asked, and what cannot be asked is denied with the way to ask. Nothing is parked.
        if (who === 'present') return askable && !seat ? 'ask' : 'deny';
        const parkOrDeny = auto ? 'park' : 'deny';
        if (!askable || seat) return parkOrDeny;
        if (!auto) return 'ask';
        // Under the typed `away` an act parked before the user's newest word is asked now that they are here: the park's text
        // promised that prompt. Level low promised none, and the clock keeps the routine rule below.
        if (who === 'away' && guardLevel(env) !== 'low' && backSince(input, parkedAt(input || {}, env || process.env))) return 'ask';
        // A routine act parked before the user's newest typed message is asked while they are here: the run tries it again.
        if (kind === 'routine') return !awayNow(input, env) && parkedBefore(input || {}, env || process.env, lastSaidAt(String(input?.transcript_path || ''))) ? 'ask' : 'park';
        return awayNow(input, env) ? 'park' : 'ask';
    }
    catch { return askable ? 'ask' : 'deny'; }
}
