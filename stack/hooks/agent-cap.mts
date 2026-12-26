// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// ALFRED_CODE_MAXIMUM_RUN_AGENTS (the user's task of 2026-10-27): how many of a session's agents may run at once. Not a
// hook - a module the dispatch guard, the stop contract and the answer hook require inside a try, so a copy without it
// fails open. Spec: the maximum-run-agents design of 2026-10-27.
//
// A PreToolUse payload carries no list of running agents, so the session keeps one: flat files in
// <data root>/state/sessions/, one line of JSON each, written to a temp name and renamed into place, ordered by an
// exclusive-create lock. The 7-day sweep of the AGENT-CAP- prefix takes them all.
//   AGENT-CAP-<sid>-P-<tool_use_id>  a dispatch not started yet: { type, at, parent } - once the dispatch guard asked about it, also
//                                    { asked: true, tool_use_id }: it counts until the transcript holds that call's result, or ASKED_MS
//   AGENT-CAP-<sid>-R-<agent_id>     a started agent: { type, at, parent, transcript, stop }
//   AGENT-CAP-<sid>.lock             the lock
//   AGENT-CAP-<sid>.denied           a main-session denial the Stop half may continue once, until a typed prompt
// Every function fails open: a throw inside returns the neutral value.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
type Payload = Record<string, unknown>;
type Probe = (kind: string, reason: string) => void;
interface Registry { dir: string; sid: string; transcript?: string }
interface EntryBody { type?: string; at?: number; parent?: string; transcript?: string; stop?: number; asked?: boolean; tool_use_id?: string; running?: number; cap?: number }
interface Entry { kind: string; id: string; name: string; file: string; body: EntryBody | null; activity?: number }
type LiveEntry = Entry & { body: EntryBody };
interface Count { running: number; types: string[]; counted: Set<string>; live: LiveEntry[] }

const CAP_DEFAULT = 5;
const CAP_MAX = 50;
const PENDING_MS = 60 * 1000;
// The outer bound of a pending file the dispatch guard ASKED about: a user may take minutes to answer the prompt, and the file
// holds the slot until the call's result lands in the transcript (which releases it sooner) or this bound passes.
export const ASKED_MS = 10 * 60 * 1000;
// Just over the Bash tool's 10-minute cap; measured 2026-10-27 over 2,289 subagent transcripts: 26 working gaps past it.
const ACTIVE_MS = 12 * 60 * 1000;
const STOPPED_KEEP_MS = 2 * 60 * 1000;
// A hand-back's own PostToolUse rows land up to 3.65 s after it (final review M1, 183 subagent transcripts): later is a hold.
const SENT_BACK_MS = 5000;
const LOCK_RETRY_MS = 20;
const LOCK_WAIT_MS = 1500;
const LOCK_STALE_MS = 5000;
const TYPES_SHOWN = 8;
// The harness's own agent id: every one of 4,583 local subagent transcripts (2026-10-27) is named agent-a<16 hex>. A
// SendMessage `to` of that shape naming no counted agent is a resume even when its stopped file is gone; another shape
// (a name, a teammate) is out of model, so a changed id format falls back to the registry alone.
export const AGENT_ID = /^a[0-9a-f]{16}$/;
export const SETTLED_STATUS = /^(?:completed?|done|failed|killed|stopped|cancell?ed|error|finished)$/i;   // docs-session.js's test

// The one parse rule: the value, trimmed, is a whole-string integer, else 5; 0 is off; past 50 reads as 50.
export function capOf(env: Env | null = process.env): number
{
    const s = String((env || {}).ALFRED_CODE_MAXIMUM_RUN_AGENTS ?? '').trim();
    if (!/^\d+$/.test(s)) return CAP_DEFAULT;
    return Math.min(Number(s), CAP_MAX);
}

// An id as part of a file name: every character outside [A-Za-z0-9_-] becomes `_`, cut to 64; an agent id loses a
// leading `agent-` (the docs spell it both ways). '' when no letter or digit survives - no such id names a file.
export function cleanId(id: unknown, { agent = false }: { agent?: boolean | undefined } = {}): string
{
    let s = String(id === undefined || id === null ? '' : id);
    if (agent) s = s.replace(/^agent-/, '');
    s = s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    return /[A-Za-z0-9]/.test(s) ? s : '';
}

export function openRegistry(root: string | null | undefined, sessionId: unknown, env: Env = process.env): Registry | null
{
    try
    {
        const sid = cleanId(sessionId);
        if (!sid || !root) return null;
        const layout = require('./layout.mts') as typeof import('./layout.mts');
        const dir = path.dirname(layout.statePath(root, 'sessions', 'x', env));
        // The 7-day sweep of the prefix, every session's files at once - at most once a day per folder (the prelude's stamp).
        try { (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).sweepStale(dir, 'AGENT-CAP-'); } catch { /* no prelude: nothing swept */ }
        return { dir, sid };
    }
    catch { return null; }
}

export const fileOf = (reg: Registry, kind: string, id: string): string => path.join(reg.dir, `AGENT-CAP-${reg.sid}-${kind}-${id}`);
const lockOf = (reg: Registry) => path.join(reg.dir, `AGENT-CAP-${reg.sid}.lock`);
export const deniedOf = (reg: Registry): string => path.join(reg.dir, `AGENT-CAP-${reg.sid}.denied`);

export function readEntry(file: string): EntryBody | null
{
    try
    {
        const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
        return v && typeof v === 'object' && !Array.isArray(v) ? v as EntryBody : null;
    }
    catch { return null; }
}
function writeEntry(file: string, body: object): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, JSON.stringify(body) + '\n');
    fs.renameSync(tmp, file);
}
const remove = (file: string) => { try { fs.rmSync(file, { force: true }); } catch { /* gone */ } };
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const mtimeOf = (file: string | undefined) => { try { return file ? fs.statSync(file).mtimeMs : 0; } catch { return 0; } };

// Every entry of this session: { kind: 'P' | 'R', id, name, file, body } - a temp file never matches.
function entries(reg: Registry): Entry[]
{
    const re = new RegExp(`^AGENT-CAP-${reg.sid}-([PR])-([A-Za-z0-9_-]+)$`);
    const out: Entry[] = [];
    let listed: string[] = [];
    try { listed = fs.readdirSync(reg.dir); } catch { return out; }
    for (const name of listed)
    {
        const m = re.exec(name);
        if (!m) continue;
        const file = path.join(reg.dir, name);
        out.push({ kind: m[1] as string, id: m[2] as string, name, file, body: readEntry(file) });
    }
    return out;
}

// The lock in a line: exclusive create, retried every 20 ms for up to 1.5 s, broken past 5 s. `ok: false` when it was
// never taken; a throw inside `fn` still releases it and reads as no value. On Windows a lock being deleted while another
// process stats it is 'delete pending', and its create fails EPERM (EBUSY on a sharing violation): held, not absent
// (CI windows-2025, 2026-10-27: 6 of 8 dispatches passed a cap of 5).
const LOCK_HELD = new Set<string | undefined>(['EEXIST', 'EPERM', 'EBUSY']);
export function withLock<T>(reg: Registry, fn: () => T): { ok: boolean; value?: T | undefined }
{
    const lock = lockOf(reg);
    const deadline = Date.now() + LOCK_WAIT_MS;
    try { fs.mkdirSync(reg.dir, { recursive: true }); } catch { return { ok: false }; }
    for (;;)
    {
        try { fs.closeSync(fs.openSync(lock, 'wx')); break; }
        catch (err)
        {
            if (!err || !LOCK_HELD.has((err as NodeJS.ErrnoException).code)) return { ok: false };
            // A failed stat (released in between, or a dangling link) waits like a held lock: read as infinitely old, it
            // deleted the lock a third process had just taken (final review I1).
            const m = mtimeOf(lock);
            if (m && Date.now() - m > LOCK_STALE_MS) { remove(lock); if (!mtimeOf(lock)) continue; }   // one that cannot go is waited on, then given up
            if (Date.now() >= deadline) return { ok: false };
            sleep(LOCK_RETRY_MS);
        }
    }
    try { return { ok: true, value: fn() }; }
    catch { return { ok: true, value: undefined }; }
    finally { remove(lock); }
}

// The count, under the lock. A pending file counts under 60 s (an asked one under 10 minutes, below); a started one while its activity - the newer of its `at`
// and its transcript's mtime - is under 12 minutes, and after a stop only when the transcript was written more than a
// 5 s past it (a hold sent the seat back); a file a counted one names as `parent` counts too. What does not count is
// deleted, except a stopped file in its first 2 minutes; one that expired with no stop writes an `agent-cap-expired` row.
// An `asked` pending file - a dispatch whose prompt the user may still answer - counts only while the transcript
// (`reg.transcript`, set by capGates) holds no result for its call: a result of any kind, a decline or an error included,
// releases it at once; a start takes it over before that. With no transcript it counts for its 10 minutes (ASKED_MS).
export function count(reg: Registry, { now = Date.now(), probe = () => {} }: { now?: number | undefined; probe?: Probe | undefined } = {}): Count
{
    const none: Count = { running: 0, types: [], counted: new Set(), live: [] };
    try
    {
        const all = entries(reg);
        const alive = new Map<string, LiveEntry>();
        for (const e of all)
        {
            if (!e.body) { remove(e.file); continue; }
            const at = Number(e.body.at) || 0;
            if (e.kind === 'P')
            {
                const asked = e.body.asked === true;
                if (now - at < (asked ? ASKED_MS : PENDING_MS) && !(asked && resultOfAsked(reg, e.body))) alive.set(e.name, e as LiveEntry);
                else remove(e.file);
                continue;
            }
            const written = mtimeOf(e.body.transcript);
            e.activity = Math.max(at, written);
            const stop = Number(e.body.stop) || 0;
            const fresh = now - e.activity < ACTIVE_MS;
            if (fresh && (!stop || written > stop + SENT_BACK_MS)) alive.set(e.name, e as LiveEntry);
        }
        const started = new Map(all.filter((e) => e.kind === 'R' && e.body).map((e) => [e.id, e])) as Map<string, LiveEntry>;
        for (let grew = true; grew;)
        {
            grew = false;
            for (const e of [...alive.values()])
            {
                const parent = started.get(cleanId(e.body.parent, { agent: true }));
                // A parent that stopped and was not sent back has ended: its child counts alone (R084).
                const pStop = parent ? Number(parent.body.stop) || 0 : 0;
                if (pStop && !(mtimeOf((parent as LiveEntry).body.transcript) > pStop + SENT_BACK_MS)) continue;
                if (parent && !alive.has(parent.name)) { alive.set(parent.name, parent); grew = true; }
            }
        }
        for (const e of started.values())
        {
            if (alive.has(e.name)) continue;
            const stop = Number(e.body.stop) || 0;
            if (stop && now - stop < STOPPED_KEEP_MS) continue;
            if (!stop) probe('agent-cap-expired', `probe: ${e.body.type || 'an agent'} wrote nothing for 12 minutes and no SubagentStop came - its running file is dropped`);
            remove(e.file);
        }
        const live = [...alive.values()];
        return { running: live.length, types: live.map((e) => String(e.body.type || 'agent')), counted: new Set(live.map((e) => `${e.kind}-${e.id}`)), live };
    }
    catch { return none; }
}

// Whether the session transcript already holds the result of an asked dispatch's call. A copy without the prelude reads none.
function resultOfAsked(reg: Registry, body: EntryBody): boolean
{
    try
    {
        if (!reg.transcript || !body.tool_use_id) return false;
        // A seat's own call lands in the seat's transcript, beside the session's, not in it.
        const parent = cleanId(body.parent, { agent: true });
        const file = parent ? subagentTranscript(reg.transcript, reg.sid, parent) : reg.transcript;
        return Boolean(file) && ((require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).toolResultOf(file, String(body.tool_use_id)) as { found: boolean }).found === true;
    }
    catch { return false; }
}

export function addPending(reg: Registry, toolUseId: unknown, { type = '', parent = '', now = Date.now() }: { type?: unknown; parent?: unknown; now?: number | undefined } = {}): string
{
    try
    {
        const id = cleanId(toolUseId) || `t${now}${process.pid}`;
        writeEntry(fileOf(reg, 'P', id), { type: String(type || 'general-purpose'), at: now, parent: String(parent || '') });
        return id;
    }
    catch { return ''; }
}
// The dispatch guard's ask kept the call's pending file: it is marked, so the count can read the call's result. False when the
// file is not there to mark.
export function markAsked(reg: Registry, toolUseId: unknown, rawToolUseId: unknown): boolean
{
    try
    {
        const file = fileOf(reg, 'P', cleanId(toolUseId));
        const body = readEntry(file);
        if (!body) return false;
        writeEntry(file, { ...body, asked: true, tool_use_id: String(rawToolUseId || '') });
        return true;
    }
    catch { return false; }
}
export function dropPending(reg: Registry, toolUseId: unknown): void
{
    const id = cleanId(toolUseId);
    if (id) remove(fileOf(reg, 'P', id));
}

// A start takes the oldest pending file of its type (compared without the `alfred-code:` prefix and case), else the
// oldest one - carrying its parent only when it was the one pending file left, since among several of other types the
// oldest may be another dispatch's (R085); a start with none writes its running file all the same - whatever runs,
// counts. A resume starts the same id again and clears `stop`.
const typeKey = (t: unknown) => String(t || '').replace(/^alfred-code:/i, '').toLowerCase();
export function startAgent(reg: Registry, { agentId, type = '', transcript = '', now = Date.now() }: { agentId?: unknown; type?: unknown; transcript?: unknown; now?: number | undefined } = {}): void
{
    try
    {
        const id = cleanId(agentId, { agent: true });
        if (!id) return;
        const pending = (entries(reg).filter((e) => e.kind === 'P' && e.body) as LiveEntry[]).sort((a, b) => (Number(a.body.at) || 0) - (Number(b.body.at) || 0));
        const ofType = pending.find((e) => typeKey(e.body.type) === typeKey(type));
        const taken = ofType || pending[0];
        const before = readEntry(fileOf(reg, 'R', id));
        const sure = ofType || pending.length === 1;
        const parent = taken && sure ? String(taken.body.parent || '') : String((before && before.parent) || '');
        if (taken) remove(taken.file);
        writeEntry(fileOf(reg, 'R', id), { type: String(type || (taken && taken.body.type) || 'agent'), at: now, parent, transcript: String(transcript || (before && before.transcript) || '') });
    }
    catch { /* fail open */ }
}

// A stop sets `stop`, and the transcript the payload reports when it sits inside the session's folder; nothing is
// deleted, so a seat a hold sends back is still found.
export function stopAgent(reg: Registry, { agentId, transcriptPath = '', sessionDir = '', now = Date.now() }: { agentId?: unknown; transcriptPath?: unknown; sessionDir?: unknown; now?: number | undefined } = {}): void
{
    try
    {
        const id = cleanId(agentId, { agent: true });
        if (!id) return;
        const file = fileOf(reg, 'R', id);
        const body = readEntry(file);
        if (!body) return;
        const reported = transcriptPath ? path.resolve(String(transcriptPath)) : '';
        const home = sessionDir ? path.resolve(String(sessionDir)) : '';
        if (reported && home && reported.startsWith(home + path.sep)) body.transcript = reported;
        body.stop = now;
        writeEntry(file, body);
    }
    catch { /* fail open */ }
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

// Where a seat's transcript lands before its SubagentStop reports it: <session folder>/<session id>/subagents/agent-<id>.jsonl.
export function subagentTranscript(transcriptPath: unknown, sessionId: unknown, agentId: unknown): string
{
    const sid = cleanId(sessionId);
    const id = cleanId(agentId, { agent: true });
    if (!transcriptPath || !sid || !id) return '';
    return path.join(path.dirname(String(transcriptPath)), sid, 'subagents', `agent-${id}.jsonl`);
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

// One `mode: probe` row in the hook-blocks ledger, the shape the guards' ledgerRow writes.
export function probeWriter(root: string, payload: Payload | null | undefined, hookName: string): Probe
{
    return (kind, reason) =>
    {
        try
        {
            const layout = require('./layout.mts') as typeof import('./layout.mts');
            const dir = layout.statsPath(root, ['hook-blocks']);
            fs.mkdirSync(dir, { recursive: true });
            fs.appendFileSync(path.join(dir, `${String((payload && payload.session_id) || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
                ts: new Date().toISOString(), hook: hookName, event: (payload && payload.hook_event_name) || '', tool: (payload && payload.tool_name) || '',
                agent: (payload && payload.agent_id) || null, mode: 'probe', kind, reason,
            }) + '\n');
        }
        catch { /* a lost row is a lost measurement */ }
    };
}
