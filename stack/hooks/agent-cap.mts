// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// ALFRED_CODE_MAXIMUM_RUN_AGENTS (the user's task of 2026-10-27): how many of a session's agents may run at once. Not a
// hook - a module the dispatch guard, the stop contract and communication-reminder require inside a try, so a copy without it
// fails open. Spec: the maximum-run-agents design of 2026-10-27.
//
// The session's registry of running agents, its lock and its count are agent-cap-registry.mts, handed on from here: a hook
// loads the cap by this one name. Every function fails open: a throw inside returns the neutral value.
import { createRequire } from 'node:module';
import { CAP_DEFAULT, CAP_MAX, TYPES_SHOWN } from './agent-cap-constants.mts';
import { cleanId, count, deniedOf, entries, openRegistry, probeWriter, readEntry, remove, withLock, writeEntry } from './agent-cap-registry.mts';
import type { Env, Payload, Probe, Registry } from './agent-cap-types.mts';
const require = createRequire(import.meta.url);

export { AGENT_ID, ASKED_MS } from './agent-cap-constants.mts';
export { addPending, cleanId, count, deniedOf, dropPending, fileOf, markAsked, openRegistry, probeWriter, readEntry, startAgent, stopAgent, subagentTranscript, withLock } from './agent-cap-registry.mts';

// The status words that say a background task is over. meta/shared-rules.json (settled-status) holds its two copies equal.
export const SETTLED_STATUS = /^(?:completed?|done|failed|killed|stopped|cancell?ed|error|finished)$/i;

// The one parse rule: the value, trimmed, is a whole-string integer, else 5; 0 is off; past 50 reads as 50.
export function capOf(env: Env | null = process.env): number
{
    const s = String((env || {}).ALFRED_CODE_MAXIMUM_RUN_AGENTS ?? '').trim();
    if (!/^\d+$/.test(s)) return CAP_DEFAULT;
    return Math.min(Number(s), CAP_MAX);
}

// The main session's Stop, with the payload's background_tasks: every main-session pending file goes (by its Stop each
// dispatch started or was refused), then the counted started files are matched to the agents still in flight - by id
// when any id matches, else the N most recently active are kept. No registry of tasks: nothing is touched.
export function reconcile(reg: Registry, backgroundTasks: unknown, { now = Date.now(), probe = () => {} }: { now?: number | undefined; probe?: Probe | undefined } = {}): number
{
    try
    {
        if (!Array.isArray(backgroundTasks)) return 0;
        let removed = 0;
        for (const e of entries(reg))
        {
            if (e.kind === 'P' && (!e.body || !String(e.body.parent || ''))) { remove(e.file); removed++; }
        }
        const inflight = backgroundTasks.filter((t) => t && typeof t === 'object' && String(t.type || '').toLowerCase() === 'subagent' && !SETTLED_STATUS.test(String(t.status || '')));
        const ids = new Set(inflight.map((t) => cleanId(t.id, { agent: true })).filter(Boolean));
        const started = count(reg, { now, probe }).live.filter((e) => e.kind === 'R');
        const byId = started.some((e) => ids.has(e.id));
        const keep = byId ? new Set(started.filter((e) => ids.has(e.id)).map((e) => e.id))
            : new Set([...started].sort((a, b) => (b.activity as number) - (a.activity as number)).slice(0, inflight.length).map((e) => e.id));
        for (const e of started) if (!keep.has(e.id)) { remove(e.file); removed++; }
        if (removed) probe('agent-cap-reconciled', `probe: the Stop reconcile dropped ${removed} agent-cap file(s) - ${byId ? 'matched by id' : 'kept the most recently active'} against ${inflight.length} agent(s) in flight`);
        return removed;
    }
    catch { return 0; }
}

// The ONE gate both halves read, so they cannot drift: the cap stands down - writing nothing - with no session id, its
// part or either hook switched off, `minimal`, a repo never set up, a Cursor payload or a cap of 0. `canContinue` is the
// Stop half's extra gate: communication-reminder scopes `.denied` to its prompt, so with it off a Stop never continues for the cap.
export function capGates(payload: Payload | null | undefined, env: Env = process.env, { stop = false }: { stop?: boolean | undefined } = {}): { n: number; reg: Registry; root: string; canContinue: boolean } | null
{
    try
    {
        if (!payload || typeof payload !== 'object') return null;
        const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
        if (pre.cursorHost(payload)) return null;
        for (const hook of ['guard-unapproved-dispatch', 'guard-stop-contract'])
        {
            if (pre.hookDisabled(hook, env) || pre.profileOff(hook, env)) return null;
        }
        if (pre.partOff('guard-unapproved-dispatch', 'cap', env) || pre.neverSetUp(env)) return null;
        const n = capOf(env);
        if (!n) return null;
        const root = (env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd()) as string;
        const reg = openRegistry(root, payload.session_id, env);
        if (!reg) return null;
        reg.transcript = typeof payload.transcript_path === 'string' ? payload.transcript_path : '';
        return { n, reg, root, canContinue: !stop || !(pre.hookDisabled('communication-reminder', env) || pre.profileOff('communication-reminder', env)) };
    }
    catch { return null; }
}

// The denial, three lines: the count and the types (at most 8, then how many more), what to do - a seat works inline -
// and whose the setting is. It never says how to lift the cap: a model told so could write 0 into the shared settings.
// `byName`: a SendMessage naming its agent - the cap cannot tell a resume of a stopped one from a message to a running
// one or a teammate, so at the cap it is refused (R087, the user's ruling of 2026-11-05).
export function denialText(c: { running: number; types: string[] }, n: number, { seat = false, byName = false }: { seat?: boolean | undefined; byName?: boolean | undefined } = {}): string
{
    const types = c.types.slice(0, TYPES_SHOWN).join(', ') + (c.types.length > TYPES_SHOWN ? ` and ${c.types.length - TYPES_SHOWN} more` : '');
    const second = byName ? 'This message names its agent, so the cap cannot tell whether it resumes a stopped one: the cap is full - wait for an agent to finish, then send it.'
        : seat ? 'Do this step yourself - the session is at its cap.' : 'Dispatch this one when one hands back - its notice wakes you - and send the rest of a fan-out the same way.';
    return `${c.running} of this session's agents are running and ALFRED_CODE_MAXIMUM_RUN_AGENTS is ${n}: ${types}\n` +
        second + '\n' +
        "The setting is the user's - never change it yourself.";
}

// `.denied`: a main-session denial the Stop half continues once; a passing main-session dispatch or a typed prompt clears it.
export const markDenied = (reg: Registry, c: { running: number }, n: number) => { try { writeEntry(deniedOf(reg), { at: Date.now(), running: c.running, cap: n }); } catch { /* fail open */ } };
export const clearDenied = (reg: Registry) => remove(deniedOf(reg));

// The line a session's context and a seat's start carry so a flow knows its number before it fans out - '' at the
// default 5, so a session on the default pays nothing.
export function startLine(env: Env = process.env): string
{
    const n = capOf(env);
    if (n === CAP_DEFAULT) return '';
    return n ? `Agents at once: ${n} (ALFRED_CODE_MAXIMUM_RUN_AGENTS)` : 'Agents at once: no cap';
}

// The main session's Stop, in the stop contract's Stop block and behind the same gates as the deny: `stopReconcile`
// right after its state sweep (it never decides), `stopContinue` after the scoring backstop - once per `.denied` file, the
// turn goes on when the count is under the cap again. Neither acts with no task registry on the payload.
const stopGates = (payload: Payload | null | undefined, env: Env) => (!payload || payload.agent_id || !Array.isArray(payload.background_tasks) ? null : capGates(payload, env, { stop: true }));
export function stopReconcile(payload: Payload, env: Env = process.env): void
{
    try
    {
        const g = stopGates(payload, env);
        if (!g) return;
        const probe = probeWriter(g.root, payload, 'guard-stop-contract.js');
        withLock(g.reg, () => reconcile(g.reg, payload.background_tasks, { probe }));
    }
    catch { /* fail open */ }
}
// Returns the continuation's text, or ''.
export function stopContinue(payload: Payload, env: Env = process.env): string
{
    try
    {
        const g = stopGates(payload, env);
        if (!g || !g.canContinue) return '';
        const probe = probeWriter(g.root, payload, 'guard-stop-contract.js');
        const done = withLock(g.reg, () =>
        {
            const denied = readEntry(deniedOf(g.reg));
            if (!denied) return '';
            const c = count(g.reg, { probe });
            if (c.running >= g.n) return '';
            remove(deniedOf(g.reg));
            const stopped = Math.max(1, (Number(denied.running) || 0) - c.running);
            return `Since the user's last message the agent cap denied a dispatch, and ${stopped} of the agents it counted have stopped - send that dispatch again now.`;
        });
        return (done.ok && done.value) || '';
    }
    catch { return ''; }
}
