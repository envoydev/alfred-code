// The one judge of a harmless act while the user is away. Every guard asks through judgeAway, so a throw, a slow git, an answer nobody
// can read and a module that is not there all end in the same place: the act stops, as it did before this file.
// A flat hook module by contract (HOOK_MODULES).

import { createRequire } from 'node:module';
import { AWAY_BUDGET_MS, AWAY_HOOK, AWAY_PART } from './away-acts-constants.mts';
import { keyNoted, noteDone, noteKey } from './away-acts-log.mts';
import { toolsUntil } from './away-acts-tools.mts';
import type { AwayCall, AwayTools, AwayVerdict } from './away-acts-types.mts';
import type { Env, Payload } from './hook-prelude-types.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');
const prelude = (): Prelude => require('./hook-prelude.mts') as Prelude;
const stop = (why: string): AwayVerdict => ({ answer: 'stop', why });

// Whether the judge has a say: auto-run on, no plugin walk, the user away by the one reader, a level under high, the part switched on.
export function awayJudges(payload: Payload, env: Env = process.env): boolean
{
    const p = prelude();
    if (p.partOff(AWAY_HOOK, AWAY_PART, env) || p.guardLevel(env) === 'high') return false;
    if (!p.autoRunFor(payload, env) || p.pluginWalkNow(payload)) return false;
    return p.userAway(payload) && !p.heardLately(payload);
}

// Each answer is built anew from what was read once, so nothing a judge handed back can change between its check and its use.
function answerOf(call: AwayCall, tools: AwayTools, env: Env): AwayVerdict
{
    const said = call.judge(tools);
    if (tools.left() <= 0) return stop('the judge ran out of time');
    if (!said || typeof said !== 'object') return stop('no answer');
    const { answer } = said;
    if (answer === 'pass') return noteDone(call, env) ? { answer } : stop('the pass could not be logged');
    if (said.answer === 'way')
    {
        const { way, unless, note } = said;
        if (typeof way !== 'string' || !way.trim()) return stop('a way with no text');
        if (unless && keyNoted(call.payload, unless, env)) return stop('its way was given before');
        if (note && !noteKey(call.payload, note, env)) return stop('the way could not be noted');
        return { answer: 'way', way, ...(unless ? { unless } : {}), ...(note ? { note } : {}) };
    }
    if (said.answer !== 'stop') return stop('no answer');
    const { why, note } = said;
    if (note) noteKey(call.payload, note, env);
    return { answer: 'stop', why, ...(note ? { note } : {}) };
}

export function judgeAway(call: AwayCall, env: Env = process.env): AwayVerdict
{
    try
    {
        if (!awayJudges(call.payload, env)) return stop('the user is not away');
        return answerOf(call, toolsUntil(performance.now() + AWAY_BUDGET_MS), env);
    }
    catch (error) { return stop(error instanceof Error ? error.name : 'a throw'); }
}

// The deny that names the other way: its exit code, null where it could not be written.
function wayExit(call: AwayCall, way: string, env: Env): number | null
{
    try
    {
        const p = prelude();
        const text = `${call.guard}: not done this way while the user is away. ${way}`;
        return p.blockExitCode(call.payload, p.askOrBlock(call.payload, text, { guard: call.guard, cls: 'route', route: way, env }));
    }
    catch { return null; }
}

// What the calling guard does next: go on where this gives true, block as before where it gives false. A way is answered here.
export function settleAway(call: AwayCall, env: Env = process.env): boolean
{
    const said = judgeAway(call, env);
    if (said.answer !== 'way') return said.answer === 'pass';
    const exit = wayExit(call, said.way, env);
    if (exit === null) return false;
    process.exit(exit);
}
