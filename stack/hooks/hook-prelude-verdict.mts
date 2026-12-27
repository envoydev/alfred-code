// The block verdict a guard leaves, the ask or block it answers, and the stand-down checks of a hook.
// A part of hook-prelude.mts.

import path from 'node:path';
import { createRequire } from 'node:module';
import { PROTECTIVE, hookGlobal, isPlainObject } from './hook-prelude-constants.mts';
import type { BlockOptions, BlockOutput, Call, Env, Payload, Verdict } from './hook-prelude-types.mts';
import { canAsk, guardMode, presentDeny } from './hook-prelude-ask.mts';
import { neverSetUp, yieldToCopiedTwin } from './hook-prelude-twin.mts';
import { baseName, hookDisabled, isCliInvocation, profileOff } from './hook-prelude-gates.mts';
import { classOf, cursorHost, guardLabel, guardLevel, nestedGuard, pushLine, redactShapes, seatLine } from './hook-prelude-host.mts';
import { ASKED_PREFIX, ASK_CONTEXT_MIDDLE, ASK_RECOMMENDATION, ASK_SENTENCE_MAX, BLOCK_LEAD_RE, CURSOR_RUNS, PARK_GO_ON, PARK_NO_PROMPT, ROUTE_LEAD,
    SENTENCE_END_RE, SPAN_SENTENCE_END_RE, STOPS } from './hook-prelude-constants.mts';
import { parkAct, runIdOf } from './hook-prelude-park.mts';

const require = createRequire(import.meta.url);

// The decision, class and run of the block this process wrote last, for a ledger row; {} where none was written.
export function verdictFields(): { decision?: unknown; cls?: unknown; run?: unknown }
{
    try
    {
        const verdict = hookGlobal.BLOCK_VERDICT;
        if (!verdict || typeof verdict !== 'object' || !verdict.decision) return {};
        return { decision: verdict.decision, ...(verdict.cls ? { cls: verdict.cls } : {}), ...(verdict.run ? { run: verdict.run } : {}) };
    }
    catch { return {}; }
}
// The guard name an options argument carries; a missing or hostile argument gives ''.
function guardOf(opts?: BlockOptions | null): string
{
    try { return (opts && opts.guard) || ''; }
    catch { return ''; }
}
// The reason as text; a reason whose conversion throws reads as the fallback line.
function reasonText(reason: unknown, guard: unknown): string
{
    try { return String(reason); }
    catch { return `${guardLabel(guard)}: a guard blocked this call.`; }
}
// The first sentence of a reason for the prompt: a leading 'Blocked: ' or 'Held once: ' dropped, line breaks joined into
// spaces, cut after the first . ! or ? that a space or the end follows - a backtick code span read whole, never cut inside -
// capped at 400 characters (cut at a word, then '...').
function firstSentence(text: string, input: Payload): string
{
    const joined = holdNames(text.trim().replace(BLOCK_LEAD_RE, '').replace(/\s*[\r\n]+\s*/g, ' ').trim(), input);
    const sentence = SPAN_SENTENCE_END_RE.exec(joined) || SENTENCE_END_RE.exec(joined);
    const cut = (sentence ? sentence[0] : joined).trim().replace(/[\ue000-\ue002]/g, (c) => STOPS[c.charCodeAt(0) - 0xe000] ?? c);
    if (cut.length <= ASK_SENTENCE_MAX) return cut;
    const room = cut.slice(0, ASK_SENTENCE_MAX - 3);
    const atWord = room.lastIndexOf(' ');
    return `${(atWord > 0 ? room.slice(0, atWord) : room).trimEnd()}...`;
}
// The text with each stop inside a file or folder name of the call's own path (`Contract No. 12.pdf`) held as a private-use character, one for
// one, so that it ends no sentence; firstSentence puts the stop back.
function holdNames(text: string, input: Payload): string
{
    const given = isPlainObject(input.tool_input) ? input.tool_input : {};
    const names = [given.file_path, given.notebook_path, given.path].flatMap((value) => (typeof value === 'string' ? value.split(/[\\/]/) : [])).filter((name) => /[.!?]\s/.test(name));
    return names.reduce((out, name) => out.split(name).join(name.replace(/[.!?](?=\s)/g, (c) => String.fromCharCode(0xe000 + STOPS.indexOf(c)))), text);
}
// A No at the prompt drops the hook's additionalContext, so the call is recorded for the next prompt's relay (asked-calls.mts).
function recordAskedCall(input: Payload, guard: unknown, reason: unknown, opts?: BlockOptions | null): void
{
    try { (require('./asked-calls.mts') as typeof import('./asked-calls.mts')).recordAsked(input, guard, reason, (opts && opts.env) || process.env); }
    catch { /* an install without the module only loses the relay */ }
}
// The text of a park: the lead with the first sentence, the go-on line, the push line (the main session's first park of the
// run) or the report line (a seat), then today's full text.
function parkText(input: Payload, text: string, opts: BlockOptions): string
{
    const guard = guardOf(opts);
    const { first, act } = parkAct(input, { guard, cls: opts.cls, reason: text }, opts.env || process.env);
    // The reason can quote the raw act (an MCP call's input JSON): masked like the list row, in the lead and the full text.
    const safe = redactShapes(text);
    const lead = `${guardLabel(guard)}: parked for the user - ${firstSentence(safe, input) || 'a guard blocked this call.'}`;
    const extra = input.agent_id ? [seatLine(act)] : first ? [pushLine(act)] : [];
    const env = opts.env || process.env;
    const goOn = canAsk(input, env) && guardLevel(env) !== 'low' ? PARK_GO_ON : PARK_NO_PROMPT;
    return [lead, goOn, ...extra, safe].join('\n');
}
// The verdict a block writes, with the text the block row keeps (`said`) - never throws. The mode is today's (ask where a
// person can answer, else deny) for a call that names no class, and guardMode's for one that does. `ask` carries the user's
// text and, as additionalContext, the model's, and is recorded for the relay after a No (a No drops that context; the
// runner's inner pass records a guard twice, and the note says it once); `deny` carries today's full reason and no
// additionalContext - a `route` site with a route puts the route lead first; `park` is a deny that wrote its row to the
// parked list, and one whose row cannot be written is today's deny. `opts.updatedInput` (a plain object) rides an ask only:
// Claude Code runs an approved ask with it, so a Yes keeps the input change the guard writes on an allowed call.
function deliverVerdict(input: Payload, reason: unknown, opts?: BlockOptions | null): Verdict
{
    let text: string | undefined;
    let guard = '';
    try
    {
        const { env = process.env, guard: named = '', updatedInput, cls, route, forceDeny }: BlockOptions = opts || {};
        guard = named;
        text = String(reason);
        const output = { hookEventName: 'PreToolUse' } as const;
        const denied = (said: string, decision = 'deny'): Verdict => ({ decision, said, hookSpecificOutput: { ...output, permissionDecision: 'deny', permissionDecisionReason: said } });
        // `forceDeny` is a seat's call, which nobody can answer for: a deny at every level, before guardMode reads the mode.
        const mode = forceDeny ? 'deny' : cls === undefined ? (canAsk(input, env) ? 'ask' : 'deny') : guardMode(input, env, cls);
        // A nested guard's text is the dispatcher's input, not the user's: plain, with its class and route on the record.
        if (mode === 'park' && nestedGuard(env)) return denied(redactShapes(text), 'park');
        if (mode === 'park')
        {
            try { return denied(parkText(input, text, { ...opts, env }), 'park'); }
            catch { return denied(text); }
        }
        if (mode === 'deny')
        {
            const routeText = typeof route === 'string' ? route.trim().replace(/\s*[\r\n]+\s*/g, ' ') : '';
            if (cls === 'route' && routeText && !nestedGuard(env)) return denied(`${ROUTE_LEAD}${routeText}\n${text}`);
            const reach = forceDeny || nestedGuard(env) ? '' : presentDeny(input, env, cls);
            return denied(reach ? `${text}\n${reach}` : text);
        }
        recordAskedCall(input, guard, text, opts);
        const sentence = firstSentence(text, input) || 'a guard blocked this call.';
        const spoken = sentence.replace(/[.!?]+$/, '');
        return { decision: 'ask', said: text, hookSpecificOutput: { ...output, permissionDecision: 'ask',
            permissionDecisionReason: `${guardLabel(guard)}: ${sentence}\n${ASK_RECOMMENDATION}`,
            additionalContext: `${ASKED_PREFIX}${spoken}${ASK_CONTEXT_MIDDLE}${text}`,
            ...(isPlainObject(updatedInput) ? { updatedInput } : {}) } };
    }
    catch
    {
        const said = typeof text === 'string' ? text : `${guardLabel(guard)}: a guard blocked this call.`;
        return { decision: 'deny', said, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: said } };
    }
}
// The class, route and run a block row carries; a throw reads as a routine block with no route or run.
function verdictExtras(input: Payload, opts?: BlockOptions | null): { cls: string; route: string; run: string }
{
    try
    {
        const { env = process.env, cls, route }: BlockOptions = opts || {};
        return { cls: classOf(cls), route: typeof route === 'string' ? route : '', run: runIdOf(input, env) };
    }
    catch { return { cls: 'routine', route: '', run: '' }; }
}
// What global.BLOCK_VERDICT holds for a verdict: the decision, the text the row keeps (credential shapes masked, for every decision), the class, the route and the run.
const verdictRecord = (input: Payload, verdict: Verdict, opts?: BlockOptions | null) => ({ decision: verdict.decision, reason: redactShapes(verdict.said), ...verdictExtras(input, opts) });
// The verdict a block writes - never throws: { decision, hookSpecificOutput } with `decision` ask, deny or park (deliverVerdict
// says which). It also sets global.BLOCK_VERDICT, so a guard that calls it directly leaves the same fields as askOrBlock does.
export function blockVerdict(input: Payload, reason: unknown, opts?: BlockOptions | null): { decision: string; hookSpecificOutput: BlockOutput }
{
    const verdict = deliverVerdict(input, reason, opts);
    try { hookGlobal.BLOCK_VERDICT = verdictRecord(input, verdict, opts); } catch { /* a hostile global */ }
    return { decision: verdict.decision, hookSpecificOutput: verdict.hookSpecificOutput };
}
// Writes the verdict as the hook's one JSON object and returns the decision. A Cursor deny or park also writes the reason to
// stderr (blockExitCode then gives 2). Sets global.BLOCK_VERDICT for the block row. It never exits - the site does. A throw
// anywhere in it writes a fixed deny (never no output, which Claude Code reads as a hook error that lets the call run).
export function askOrBlock(input: Payload, reason: unknown, opts?: BlockOptions | null): string
{
    let wrote = false;
    try
    {
        const verdict = deliverVerdict(input, reason, opts);
        const record = verdictRecord(input, verdict, opts);
        const denied = verdict.decision !== 'ask';
        hookGlobal.BLOCK_VERDICT = record;
        wrote = true;
        try { process.stdout.write(JSON.stringify({ hookSpecificOutput: verdict.hookSpecificOutput })); } catch { /* a closed pipe */ }
        if (denied && cursorHost(input))
            try { process.stderr.write(`${record.reason}\n`); } catch { /* a closed pipe */ }
        return verdict.decision;
    }
    catch
    {
        if (wrote) return 'deny';
        const said = reasonText(reason, guardOf(opts));
        try { hookGlobal.BLOCK_VERDICT = { decision: 'deny', reason: said }; } catch { /* a hostile global */ }
        try
        {
            process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: said } }));
        }
        catch { /* a closed pipe */ }
        return 'deny';
    }
}
// The exit code a block site returns: 2 only for a deny or a park on a Cursor payload, which reads exit 2 as the block.
export const blockExitCode = (input: unknown, decision: unknown): number => ((decision === 'deny' || decision === 'park') && cursorHost(input) ? 2 : 0);
// GATE 6's call. A hook runs it ONCE, right after it has parsed its own payload (`if (prelude.cursorStandDown(
// payload, ENTRY_FILE)) process.exit(0)`, the thin entry's path): true only for a Cursor payload and a NON-protective hook, never for
// a CLI invocation. No stdin is read here - the hook already holds the payload, so no bounded read moves and
// nothing is patched. tests/hook-prelude-setup.test.mts fails when a non-protective hook file lacks the call.
export function cursorStandDown(input: unknown, file: unknown, argv?: string[]): boolean
{
    try
    {
        if (isCliInvocation(argv)) return false;
        const name = baseName(path.basename(String(file || '')));
        if (!name || PROTECTIVE.has(name) || CURSOR_RUNS.has(name)) return false;
        return cursorHost(input);
    }
    catch { return false; }
}
// The one call every hook makes: true means do nothing at all, exit 0, print nothing. `setUp: false` skips
// GATE 4 alone - for a hook that keeps one check live in a repo never set up and reads neverSetUp() itself
// (the dispatch guard's implementer gate, M9). `twin: false` leaves GATE 2 to the caller: a hook run as its own process
// calls yieldToCopiedTwin once it has read the payload's session (E-batch final review M1).
export function standDown(hook: unknown, env?: Env, argv?: string[], { setUp = true, call, twin = true }: { setUp?: boolean; call?: Call; twin?: boolean } = {}): boolean
{
    try
    {
        if (isCliInvocation(argv)) return false;
        return hookDisabled(hook, env) || profileOff(hook, env) || (twin && yieldToCopiedTwin(hook, env, call))
            || (setUp && neverSetUp(env) && !PROTECTIVE.has(baseName(hook)));
    }
    catch { return false; }
}
