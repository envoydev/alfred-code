// away-acts-log.mts - what the away judge keeps for a session: the acts it let pass (AWAY-DONE), the keys of the ways it gave
// (AWAY-WAYS) and one ledger row a pass. A write that cannot be made reads as false, and the judge then stops the act.
// A flat hook module by contract (HOOK_MODULES).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AWAY_CLASS, AWAY_DONE_PREFIX, AWAY_PASS_REASON, AWAY_WAYS_PREFIX } from './away-acts-constants.mts';
import type { AwayCall, DoneRow } from './away-acts-types.mts';
import { safeSession } from './hook-prelude-constants.mts';
import { rootOfCall } from './hook-prelude-host.mts';
import { actOf } from './hook-prelude-park.mts';
import type { Env, Payload } from './hook-prelude-types.mts';
import { statePath, statsPath } from './layout.mts';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// The session's file under state/sessions; null where no root or no session names one.
function sessionFile(payload: Payload, prefix: string, env: Env): string | null
{
    const sid = text(payload?.session_id);
    const root = rootOfCall(payload, env);
    return sid && root ? statePath(root, 'sessions', `${prefix}${safeSession(sid)}.jsonl`, env) : null;
}

// One append of one line. A file of another kind - a link to nowhere that keeps nothing - takes no row, and a line cut short before
// this one is closed first, so the row stays whole.
function appendRow(file: string, row: object): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let torn = false;
    try
    {
        const stat = fs.lstatSync(file);
        if (!stat.isFile()) throw new Error('not a file');
        if (stat.size)
        {
            const fd = fs.openSync(file, 'r');
            try { const last = Buffer.alloc(1); fs.readSync(fd, last, 0, 1, stat.size - 1); torn = last[0] !== 0x0a; }
            finally { fs.closeSync(fd); }
        }
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    fs.appendFileSync(file, `${torn ? '\n' : ''}${JSON.stringify(row)}\n`);
}

const rowsIn = (body: string): Record<string, unknown>[] => body.split('\n').flatMap((line) =>
{
    try { const row: unknown = JSON.parse(line); return row && typeof row === 'object' && !Array.isArray(row) ? [row as Record<string, unknown>] : []; }
    catch { return []; }
});

// A row beside the guards' blocks. It carries a `mode`, so the analyzer counts it as no block, and no command text.
function ledgerPass(call: AwayCall, env: Env): void
{
    try
    {
        const { payload } = call;
        const file = path.join(statsPath(rootOfCall(payload, env), ['hook-blocks'], env), `${safeSession(payload.session_id)}.jsonl`);
        appendRow(file, {
            ts: new Date().toISOString(), hook: call.guard, event: text(payload.hook_event_name), tool: text(payload.tool_name), agent: text(payload.agent_id) || null,
            tool_use_id: text(payload.tool_use_id) || null, mode: 'probe', kind: 'away-pass', decision: 'pass', cls: AWAY_CLASS[call.kind], reason: AWAY_PASS_REASON, detail: { act: call.kind },
        });
    }
    catch { /* a lost ledger row does not stop the act */ }
}

// The line that says this act passed; false where it was not written, or where nothing names the act.
export function noteDone(call: AwayCall, env: Env): boolean
{
    try
    {
        const file = sessionFile(call.payload, AWAY_DONE_PREFIX, env);
        const act = actOf(call.payload);
        if (!file || !act) return false;
        const row: DoneRow = { ts: new Date().toISOString(), guard: call.guard, kind: call.kind, agent: text(call.payload.agent_id), act, tool_use_id: text(call.payload.tool_use_id) };
        appendRow(file, row);
    }
    catch { return false; }
    ledgerPass(call, env);
    return true;
}

const hashed = (key: string): string => crypto.createHash('sha256').update(key).digest('hex');

export function noteKey(payload: Payload, key: string, env: Env): boolean
{
    try
    {
        const file = sessionFile(payload, AWAY_WAYS_PREFIX, env);
        if (!file) return false;
        appendRow(file, { ts: new Date().toISOString(), key: hashed(key) });
        return true;
    }
    catch { return false; }
}

// True too where nothing can say: a way is not given twice on a list nobody can read.
export function keyNoted(payload: Payload, key: string, env: Env): boolean
{
    try
    {
        const file = sessionFile(payload, AWAY_WAYS_PREFIX, env);
        if (!file) return true;
        const want = hashed(key);
        return rowsIn(fs.readFileSync(file, 'utf8')).some((row) => row.key === want);
    }
    catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

export function doneRows(payload: Payload, env: Env): DoneRow[]
{
    try
    {
        const file = sessionFile(payload, AWAY_DONE_PREFIX, env);
        return file ? rowsIn(fs.readFileSync(file, 'utf8')).filter((row) => typeof row.act === 'string' && row.act) as unknown as DoneRow[] : [];
    }
    catch { return []; }
}

// Removes the done rows written at or before `beforeMs`, all of them without one. A row `keep` takes stays.
export function clearDone(payload: Payload, env: Env, beforeMs?: number, keep?: (row: Record<string, unknown>) => boolean): void
{
    try
    {
        const file = sessionFile(payload, AWAY_DONE_PREFIX, env);
        if (!file) return;
        const until = beforeMs !== undefined && Number.isFinite(beforeMs) ? beforeMs : null;
        if (until !== null || keep)
        {
            const stays = rowsIn(fs.readFileSync(file, 'utf8')).filter((row) => (until !== null && !(Date.parse(String(row.ts)) <= until)) || !!keep?.(row));
            if (stays.length) return fs.writeFileSync(file, stays.map((row) => `${JSON.stringify(row)}\n`).join(''));
        }
        fs.unlinkSync(file);
    }
    catch { /* a list that will not go is named again at the next close */ }
}
