// Who is there under auto-run: the typed present or away, else the 10-minute clock. The one reader every hook goes through; the raw
// clock readers (clockAway, clockHeard) are named here and in their own files alone, which tests/presence.test.mts holds.
// A part of hook-prelude.mts.

import { createRequire } from 'node:module';
import type { Env, Payload } from './hook-prelude-types.mts';
import { autoStampLive } from './hook-prelude-approval.mts';
import { isSwitchAlone } from './hook-prelude-flags.mts';
import { clockHeard, guardLevel, printMode, rootOfCall } from './hook-prelude-host.mts';
import { autoRunFor } from './hook-prelude-modes.mts';
import { userHeardAt } from './hook-prelude-proof.mts';
import { AWAY_AFTER_MS } from './hook-prelude-transcript-constants.mts';
import { clockAway, lastSaidAt } from './hook-prelude-transcript.mts';

const require = createRequire(import.meta.url);
export type Presence = 'present' | 'away' | 'clock';
type Typed = '' | 'present' | 'away';

// One reading of the typed word for each call. A dispatcher runs its guards in one process, but each parses a payload object of its own, so
// the call's id is the key. A call with no id is read each time.
const known = new Map<string, Typed>();
export function forgetPresence(): void { known.clear(); }

export const nobodyCanAnswer = (input: Payload | null | undefined, env: Env = process.env): boolean =>
    String(env.ALFRED_CODE_UNATTENDED || '').trim() === '1' || printMode(input, env);

function readTyped(root: string, input: Payload | null | undefined, env: Env): Typed
{
    try
    {
        if (!root || !autoRunFor(input, env)) return '';
        return (require('./mode-settings.mts') as typeof import('./mode-settings.mts')).presenceHeld(root, env);
    }
    // a reader that cannot read (an older mode-settings.mts beside this prelude, a git that answers no more) keeps the one word
    // that only asks more: `away` stays unread
    catch { return env.ALFRED_CODE_AUTO_RUN_PRESENCE === 'present' ? 'present' : ''; }
}

// The word the user typed, whoever can answer now. The commit gate reads this one: a `present` that nobody can answer is no word for a commit.
export function typedPresence(input?: Payload | null, env: Env = process.env): Typed
{
    try
    {
        const source = env || process.env;
        const root = rootOfCall(input, source);
        const id = String(input?.tool_use_id || '');
        if (!id) return readTyped(root, input, source);
        const key = [root, String(input?.session_id || ''), id].join('\0');
        const word = known.get(key) ?? readTyped(root, input, source);
        known.set(key, word);
        return word;
    }
    catch { return ''; }
}

// Whether anybody can answer is the environment's to say, so it is read each time and never kept.
export function presenceOf(input?: Payload | null, env: Env = process.env): Presence
{
    const source = env || process.env;
    try
    {
        const typed = typedPresence(input, source);
        if (typed === 'present') return nobodyCanAnswer(input, source) ? 'away' : 'present';
        return typed === 'away' ? 'away' : 'clock';
    }
    catch { return 'clock'; }
}

const awayFor = (input: Payload | null | undefined, env: Env, now: number, unreadAway: boolean): boolean =>
{
    const who = presenceOf(input, env);
    return who === 'clock' ? clockAway(input, now, unreadAway) : who === 'away';
};
export function userAway(input?: Payload | null, now = Date.now(), unreadAway = false): boolean
{
    return awayFor(input, process.env, now, unreadAway);
}
export function heardLately(input?: Payload | null, now = Date.now()): boolean
{
    const who = presenceOf(input);
    return who === 'clock' ? clockHeard(input, now) : who === 'present';
}
// Whether a critical act counts as asked of nobody. A typed `present` is the newer, plainer word, so it outranks level low; under the
// clock level low always counts, else the newest typed prompt is old and the user was not heard since either.
export function awayNow(input?: Payload | null, env?: Env): boolean
{
    const who = presenceOf(input, env);
    if (who !== 'clock') return who === 'away';
    return guardLevel(env) === 'low' || (clockAway(input) && !clockHeard(input));
}
// Whether the user came back after an act was parked: their newest word is later than the park and under 10 minutes old. A switch typed
// alone is no such word: `auto-run on away` would else open the prompt it is meant to close.
export function backSince(input: Payload | null | undefined, parkedMs: number, now = Date.now()): boolean
{
    try
    {
        const file = input && typeof input.transcript_path === 'string' ? input.transcript_path : '';
        if (!file || !parkedMs) return false;
        const at = Math.max(lastSaidAt(file, isSwitchAlone), userHeardAt(file, isSwitchAlone));
        return at > parkedMs && at <= now && now - at < AWAY_AFTER_MS;
    }
    catch { return false; }
}
// The unattended read itself: it throws where a read fails, and each caller below says what a throw means.
function presenceRead(input?: Payload | null, env?: Env, strict = false): boolean
{
    const source = env || process.env;
    if (String(source.ALFRED_CODE_UNATTENDED || '').trim() === '1') return true;
    // Auto-run alone is no absence (card item 11, a field session: three Stops judged 'nobody at the terminal' 28 s to 74 s
    // after the user typed): a live stamp reads as away only as userAway says it.
    if (autoStampLive(input, source, strict)) return awayFor(input, source, Date.now(), false);
    return printMode(input, source, strict);
}
// A failed read counts as someone present: every hook but the commit gate's answered: waiver keeps this default.
export function unattended(input?: Payload | null, env?: Env): boolean
{
    try { return presenceRead(input, env); }
    catch { return false; }
}
// A failed read counts as nobody present: a skipped review needs the user, so the answered: waiver fails closed.
export function unattendedStrict(input?: Payload | null, env?: Env): boolean
{
    try { return presenceRead(input, env, true); }
    catch { return true; }
}
