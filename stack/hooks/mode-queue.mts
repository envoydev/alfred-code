// mode-queue.mts - a mode command typed during a turn is held in the transcript's queue until the turn ends. applyQueued
// reads those rows at the next tool call, or ahead of a prompt's own switch, and hands each to the one locked writer
// (mode-apply.mts). It never throws: a failure here leaves the call to its guards, and the command to its prompt.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { emptyRecord, queueFile, readQueue, saveQueue } from './mode-queue-record.mts';
import { QUEUE_BACK_BYTES, QUEUE_DELIVERED, QUEUE_READ_MAX_BYTES, QUEUE_STORE_BYTES } from './mode-queue-constants.mts';
import { keyOf, scoringRefusal } from './mode-texts.mts';
import { INTERRUPT_ROW_RE } from './guard-stop-contract-rows-constants.mts';
import type { ModeHost, ModeName, Payload } from './mode-types.mts';
import type { Prelude } from './guard-fresh-session-start-types.mts';
import type { Env } from './hook-prelude-types.mts';
import type { GuardResult } from './shell-guards-types.mts';
const require = createRequire(import.meta.url);

interface Held { text: string; passed?: boolean; rowAt: number; end: number; time: number }
interface Read { held: Held[]; end: number; blankRow: boolean; behind: boolean }

// The part of the transcript not read yet, to its last whole line: from the stored byte, else 256 KB back.
function newBytes(file: string, offset: number): { bytes: Buffer; start: number; behind: boolean } | null
{
    let fd: number | undefined;
    try
    {
        fd = fs.openSync(file, 'r');
        const size = fs.fstatSync(fd).size;
        const back = offset === 0 || size < offset;
        // one byte early where the start may cut a line, so the cut piece is what the first newline ends
        const from = back ? Math.max(0, size - QUEUE_BACK_BYTES - 1) : offset;
        const length = Math.min(size - from, QUEUE_READ_MAX_BYTES);
        if (length <= 0) return null;
        const bytes = Buffer.alloc(length);
        const read = fs.readSync(fd, bytes, 0, length, from);
        const first = back && from > 0 ? bytes.indexOf(10) + 1 : 0;
        const last = bytes.lastIndexOf(10, read - 1) + 1;
        const full = from + length < size;
        // a line longer than the whole read is passed over, so it cannot hold the reader for good
        if (last <= first) return full ? { bytes: Buffer.alloc(0), start: from + length, behind: true } : null;
        return { bytes: bytes.subarray(first, last), start: from + first, behind: full };
    }
    catch { return null; }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}

// The held commands of the new rows that still wait in the running turn: a removal with no delivery, popAll and any typed
// row end them, any other user row but a tool result ends what would open, and with no place stored yet a delivered removal does too. Another session's row and one with no readable
// time are no command.
function waiting(host: ModeHost, chunk: { bytes: Buffer; start: number; behind: boolean }, unread: boolean): Read
{
    const { saidPlain } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    const { bytes, start } = chunk;
    const held: Held[] = [];
    let blankRow = false;
    for (let from = 0; from < bytes.length;)
    {
        const end = bytes.indexOf(10, from) + 1 || bytes.length;
        const line = bytes.toString('utf8', from, end - 1);
        const at = start + from;
        from = end;
        if (!line.includes('"queue-operation"') && !line.includes('"user"')) continue;
        let row: { type?: string; operation?: unknown; content?: unknown; reason?: unknown; timestamp?: unknown; sessionId?: unknown };
        try { row = JSON.parse(line); } catch { continue; }
        if (row?.type !== 'queue-operation')
        {
            const user = row as Parameters<typeof saidPlain>[0] & { isSidechain?: boolean; message?: { content?: unknown } };
            const content = user?.message?.content;
            if (user?.type !== 'user' || user.isSidechain || (Array.isArray(content) && content.some((part: { type?: string } | null) => part?.type === 'tool_result'))) continue;
            const typed = saidPlain(user);
            if (typed && !INTERRUPT_ROW_RE.test(typed) && !typed.startsWith('<command-name>')) held.length = 0;
            // a turn nobody typed: what would open before it is left to the command's own prompt
            else for (const one of held) one.passed = true;
            continue;
        }
        if (row.sessionId && row.sessionId !== host.payload.session_id) continue;
        const text = typeof row.content === 'string' ? row.content.trim() : '';
        if (row.operation === 'enqueue')
        {
            if (!text) blankRow = true;
            const time = Date.parse(String(row.timestamp));
            if (text && time && keyOf(host, text)) held.push({ text, rowAt: at, end: start + end, time });
        }
        else if (row.operation === 'remove' && (unread || !QUEUE_DELIVERED.has(String(row.reason))))
        {
            const i = held.findIndex((one) => one.text === text);
            if (i !== -1) held.splice(i, 1);
        }
        else if (row.operation === 'popAll') held.length = 0;
    }
    return { held, end: start + bytes.length, blankRow, behind: chunk.behind };
}

export function applyQueued(payload: Payload, env: Env = process.env, only?: ModeName[]): string[]
{
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude & typeof import('./hook-prelude.mts');
        const { cursorHost } = require('./hook-prelude-host.mts') as typeof import('./hook-prelude-host.mts');
        if (cursorHost(payload) || prelude.partOff('guard-stop-contract', 'mode-queue', env)) return [];
        const session = typeof payload.session_id === 'string' ? payload.session_id.replace(/[^\w.-]/g, '_') : '';
        const transcript = typeof payload.transcript_path === 'string' ? payload.transcript_path : '';
        const root = String(env.CLAUDE_PROJECT_DIR || payload.cwd || '');
        if (!session || !transcript || !root) return [];
        return read(payload, prelude, root, session, transcript, only);
    }
    catch { return []; }
}

// The same as one dispatcher result, beside its guards' verdicts; null where there is nothing to say.
export function queuedResult(stdin: Buffer): GuardResult | null
{
    try
    {
        const lines = applyQueued(JSON.parse(stdin.toString('utf8')) as Payload);
        if (!lines.length) return null;
        const { passing } = require('./shell-guards-checks.mts') as typeof import('./shell-guards-checks.mts');
        return { ...passing({ additionalContext: lines.join('\n') }), guard: 'mode-queue.js' };
    }
    catch { return null; }
}

function read(payload: Payload, prelude: Prelude & typeof import('./hook-prelude.mts'), root: string, session: string, transcript: string, only?: ModeName[]): string[]
{
    // A seat's call carries the main session's transcript: its switch is applied, and the main session is told.
    const { agent_id: seat, agent_type: _type, ...main } = payload;
    const file = queueFile(root, session);
    const record = fs.existsSync(file) ? readQueue(root, session) : emptyRecord();
    const chunk = newBytes(transcript, record.offset);
    const refused: string[] = [];
    const written: Partial<Record<ModeName, string>> = {};
    let behind = false;   // another's lock stood: no further wait in this call
    const ledger = (fields: Record<string, unknown>): void =>
    {
        const { ledgerRow } = require('./shell-guards-merge.mts') as typeof import('./shell-guards-merge.mts');
        ledgerRow(payload as Parameters<typeof ledgerRow>[0], prelude as unknown as Parameters<typeof ledgerRow>[1], { hook: 'mode-queue.js', ...fields });
    };
    if (chunk)
    {
        const host: ModeHost = { payload: main, root, prelude, ledgerRow: ledger, sessionModelId: () => null, stamp: null, markerFile: null };
        const found = waiting(host, chunk, record.offset === 0);
        if (found.behind) ledger({ mode: 'probe', kind: 'mode-queue-behind', reason: 'probe: more transcript than one call reads - the rest is read at the next' });
        if (found.blankRow) ledger({ mode: 'probe', kind: 'mode-queue-no-text', reason: 'probe: a queued row with no text - nothing read from it' });
        let stuck: number | null = null;   // the first row left for a later call
        if (found.held.length)
        {
            const apply = require('./mode-apply.mts') as typeof import('./mode-apply.mts');
            host.stamp = prelude.approvalStamp({ ...main, cwd: root });
            host.markerFile = prelude.runMarkerFile(root, session);
            for (const one of found.held)
            {
                const flags = prelude.modeFlags(one.text);
                const name = flags.mode as ModeName;
                // a prompt hook runs ahead of its own turn: what would open here is left over, or waits for its own prompt
                // and behind another's lock only what takes something away is still written, without a wait
                if ((only && apply.opens(flags, false, 'high')) || (behind && !apply.closesNow(host, flags))) { stuck ??= one.rowAt; continue; }
                if (one.passed && apply.opens(flags, false, 'high') && !apply.closesNow(host, flags)) continue;
                if (name === 'scoring')
                {
                    const state = prelude.scoringState(root, session, process.env);
                    if (!state.usable || state.copy === 'user-invocable-only' || scoringRefusal(flags)) continue;
                }
                const done = apply.applySwitch({ ...host, payload: { ...main, prompt: one.text } }, flags, one.time, 'queue', { offset: stuck ?? one.end, rowAt: one.rowAt, text: one.text, noWait: behind });
                behind ||= done.outcome === 'busy' || apply.heldByAnother(host);
                if (done.outcome === 'busy') stuck ??= one.rowAt;
                else if (done.outcome === 'written') written[name] = done.line;
                else if (done.outcome === 'refused' && (!only || only.includes(name))) refused.push(done.line);
            }
        }
        // Stored without the lock only where something was read for good, so calls side by side stay cheap.
        const worth = found.held.length > 0 || found.blankRow || (found.end - record.offset >= QUEUE_STORE_BYTES && !prelude.neverSetUp());
        if (stuck === null && worth)
        {
            const now = readQueue(root, session);
            now.offset = found.end;
            saveQueue(root, session, now);
        }
    }
    if (Object.keys(written).length) statusAfter(main, prelude, root, session);
    return seat ? [] : [...refused, ...untold(payload, prelude, root, session, written, behind, only)];
}

// The status file after a held switch, as a typed one leaves it.
function statusAfter(payload: Payload, prelude: Prelude & typeof import('./hook-prelude.mts'), root: string, session: string): void
{
    try
    {
        const scoring = prelude.scoringState(root, session, process.env);
        (require('./session-status.mts') as typeof import('./session-status.mts')).onPrompt(payload, { autoRun: Boolean(prelude.autoRunStanding(root)), scoring }, () => !prelude.standDown('history-session'));
    }
    catch { /* the status file never costs the call */ }
}

// The line of every switch applied since the main session was last told of its mode, and its time marked as said.
function untold(payload: Payload, prelude: Prelude, root: string, session: string, written: Partial<Record<ModeName, string>>, noWait: boolean, only?: ModeName[]): string[]
{
    const owed = (record: ReturnType<typeof readQueue>): ModeName[] =>
        (Object.keys(record.typed) as ModeName[]).filter((name) => (!only || only.includes(name)) && record.typed[name]! > (record.said[name] ?? 0));
    let record = readQueue(root, session);
    if (!owed(record).length) return [];
    // chosen and marked under one lock, so calls side by side say a line once; with no lock it is said
    const { lockRecord, releaseRecord } = require('./hook-lock.mts') as typeof import('./hook-lock.mts');
    const locked = !noWait && lockRecord([queueFile(root, session)]);
    let names: ModeName[] = [];
    try
    {
        record = readQueue(root, session);
        names = owed(record);
        if (locked && names.length) saveQueue(root, session, { ...record, said: { ...record.said, ...Object.fromEntries(names.map((name) => [name, record.typed[name]!])) } });
    }
    finally { if (locked) releaseRecord(); }
    const { closedHere, refreshSaid, stateLine } = require('./mode-apply.mts') as typeof import('./mode-apply.mts');
    // another call may have written since this one first read its modes
    refreshSaid(root);
    const host: ModeHost = { payload, root, prelude, ledgerRow: () => { /* a state line writes nothing */ }, sessionModelId: () => null, stamp: null, markerFile: null };
    const lines = names.map((name) =>
    {
        const flags = prelude.modeFlags(`/alfred-code:mode:${name} ${record.words[name]}`);
        // a seat applied it: the closed rows its own line named never reached the main session
        const line = written[name] ?? stateLine(host, flags) + (name === 'auto-run' && flags.presence === 'away' ? closedHere(root, payload) : '');
        if (name !== 'auto-run' || !flags.autoRun) return line;
        const { goOn } = require('./mode-go-on.mts') as typeof import('./mode-go-on.mts');
        const next = goOn(payload, flags.autoRun as 'on' | 'off', flags.presence ?? '', root);
        return next ? `${line}\n${next}` : line;
    });
    return lines.filter(Boolean);
}
