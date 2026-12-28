// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// agent-cap-registry.mts - what the agent cap (agent-cap.mts) reads and writes outside itself: the session's entry files, their lock, the count over them and a probe row.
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
import { ACTIVE_MS, ASKED_MS, LOCK_HELD, LOCK_RETRY_MS, LOCK_STALE_MS, LOCK_WAIT_MS, PENDING_MS, SENT_BACK_MS, STOPPED_KEEP_MS } from './agent-cap-constants.mts';
import type { Count, Entry, EntryBody, Env, LiveEntry, Payload, Probe, Registry } from './agent-cap-types.mts';
const require = createRequire(import.meta.url);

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
export function writeEntry(file: string, body: object): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, JSON.stringify(body) + '\n');
    fs.renameSync(tmp, file);
}
export const remove = (file: string) => { try { fs.rmSync(file, { force: true }); } catch { /* gone */ } };
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const mtimeOf = (file: string | undefined) => { try { return file ? fs.statSync(file).mtimeMs : 0; } catch { return 0; } };

// Every entry of this session: { kind: 'P' | 'R', id, name, file, body } - a temp file never matches.
export function entries(reg: Registry): Entry[]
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
// never taken; a throw inside `fn` still releases it and reads as no value.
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

// Where a seat's transcript lands before its SubagentStop reports it: <session folder>/<session id>/subagents/agent-<id>.jsonl.
export function subagentTranscript(transcriptPath: unknown, sessionId: unknown, agentId: unknown): string
{
    const sid = cleanId(sessionId);
    const id = cleanId(agentId, { agent: true });
    if (!transcriptPath || !sid || !id) return '';
    return path.join(path.dirname(String(transcriptPath)), sid, 'subagents', `agent-${id}.jsonl`);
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
