// The web-command guard's one file that touches the disk: the per-session state files in the sessions folder.
// A record or a mark is a new file, never a rewrite, so parallel calls cannot lose each other's lines.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { neverSetUp, sweepStale } from './hook-prelude.mts';
import { statePath } from './layout.mts';
import {
    FILE_EXTENSION, FILE_TAIL, HEX_BYTES, MARK_INFIX, MAX_FILES, NAME_RETRIES, NO_SESSION, PREFIX, PRUNE_MS, SESSION_UNSAFE, SESSIONS_KIND, STATE_VERSION,
} from './guard-web-command-constants.mts';
import type { Env, MarkKind, WebIo, WebMark, WebRecord, WebState } from './guard-web-command-types.mts';

const MARK_KINDS: ReadonlySet<string> = new Set<MarkKind>(['terminal', 'launcher']);

interface StateFile { name: string; ms: number; mark: boolean }

const cleanSession = (session: string): string => String(session ?? '').replace(SESSION_UNSAFE, '_') || NO_SESSION;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// The files of one session, read by one exact pattern past `web-lines-<session>-`, so a session whose id starts with
// another's never reads its files.
function filesOf(dir: string, session: string): StateFile[]
{
    const head = `${PREFIX}${cleanSession(session)}-`;
    const files: StateFile[] = [];
    for (const name of fs.readdirSync(dir))
    {
        if (!name.startsWith(head)) continue;
        const tail = FILE_TAIL.exec(name.slice(head.length));
        if (tail) files.push({ name, ms: Number.parseInt(name.slice(head.length + (tail[1] ?? '').length), 10), mark: tail[1] !== undefined });
    }
    return files.sort((a, b) => a.ms - b.ms || (a.name < b.name ? -1 : 1));
}

function asRecord(value: unknown): WebRecord | null
{
    if (!isObject(value) || value.version !== STATE_VERSION || typeof value.at !== 'number' || typeof value.source !== 'string') return null;
    if (typeof value.lure !== 'boolean' || !Array.isArray(value.lines)) return null;
    return { version: STATE_VERSION, at: value.at, source: value.source, lure: value.lure, lines: (value.lines as unknown[]).filter((line): line is string => typeof line === 'string') };
}

function asMark(value: unknown): WebMark | null
{
    if (!isObject(value) || value.version !== STATE_VERSION || typeof value.at !== 'number') return null;
    return typeof value.mark === 'string' && MARK_KINDS.has(value.mark) ? { version: STATE_VERSION, at: value.at, mark: value.mark as MarkKind } : null;
}

// A name that says mark holds a mark and one that says record holds a record: a session called 's1-mark' never
// reads as a mark of 's1'.
function readState(dir: string, session: string): WebState
{
    const state: WebState = { records: [], marks: [] };
    for (const file of filesOf(dir, session))
    {
        try
        {
            const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, file.name), 'utf8'));
            if (file.mark)
            {
                const mark = asMark(parsed);
                if (mark) state.marks.push(mark);
            }
            else
            {
                const record = asRecord(parsed);
                if (record) state.records.push(record);
            }
        }
        catch { /* a file that does not parse is skipped */ }
    }
    return state;
}

// This session's files whose mtime is older than PRUNE_MS go.
function pruneOld(dir: string, session: string): void
{
    for (const file of filesOf(dir, session))
    {
        try
        {
            if (Date.now() - fs.statSync(path.join(dir, file.name)).mtimeMs > PRUNE_MS) fs.rmSync(path.join(dir, file.name), { force: true });
        }
        catch { /* gone or unreadable */ }
    }
}

// Room for one more record: past MAX_FILES record files, the oldest go. Marks are never dropped by the cap.
function capRecords(dir: string, session: string): void
{
    const records = filesOf(dir, session).filter((file) => !file.mark);
    for (const file of records.slice(0, Math.max(0, records.length - (MAX_FILES - 1))))
    {
        try { fs.rmSync(path.join(dir, file.name), { force: true }); }
        catch { /* gone */ }
    }
}

// One new file, flag 'wx': the name carries the time, the process id and four random hex digits.
function writeNew(dir: string, session: string, infix: string, at: number, value: unknown): void
{
    for (let attempt = 0; attempt < NAME_RETRIES; attempt++)
    {
        const hex = crypto.randomBytes(HEX_BYTES).toString('hex');
        const name = `${PREFIX}${cleanSession(session)}-${infix}${Math.trunc(at)}-${process.pid}-${hex}${FILE_EXTENSION}`;
        try
        {
            fs.writeFileSync(path.join(dir, name), JSON.stringify(value), { flag: 'wx' });
            return;
        }
        catch (error)
        {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return;
        }
    }
}

export function webIo(root: string, env: Env): WebIo
{
    const dir = statePath(root, SESSIONS_KIND, '', env);
    const canWrite = !neverSetUp(env);
    const read = (session: string): WebState =>
    {
        try { return readState(dir, session); }
        catch { return { records: [], marks: [] }; }
    };
    const record = (session: string, entry: WebRecord): void =>
    {
        if (!canWrite) return;
        try
        {
            fs.mkdirSync(dir, { recursive: true });
            pruneOld(dir, session);
            sweepStale(dir, PREFIX);
            capRecords(dir, session);
            writeNew(dir, session, '', entry.at, entry);
        }
        catch { /* state that cannot be written leaves the critical patterns and no stored line */ }
    };
    const mark = (session: string, entry: WebMark): void =>
    {
        if (!canWrite) return;
        try
        {
            fs.mkdirSync(dir, { recursive: true });
            writeNew(dir, session, MARK_INFIX, entry.at, entry);
        }
        catch { /* as for a record */ }
    };
    return { canWrite, read, record, mark };
}
