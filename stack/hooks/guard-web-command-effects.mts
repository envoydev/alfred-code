// The web-command guard's one file that touches the disk: the per-session state files in the sessions folder, and the look at
// a note's path. A record or a mark is a new file, never a rewrite, so parallel calls cannot lose each other's lines.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { neverSetUp, sweepStale, verdictFields } from './hook-prelude.mts';
import { statePath, statsPath } from './layout.mts';
import { nativePath } from './shell-writes.mts';
import { foldName } from './guard-web-command-powershell.mts';
import {
    FILE_EXTENSION, FILE_TAIL, HEX_BYTES, HOOK, HOOK_BLOCKS, LEDGER_REASON_MAX, MARK_INFIX, MARK_REFRESH_MS, MAX_FILES, NAME_RETRIES, NO_SESSION, NOTE_LIST_ENDING, NOTE_LIST_FOLDER, NOTE_REFUSED_PARTS, PREFIX, PRUNE_MS, SESSION_UNSAFE, SESSIONS_KIND,
    STATE_VERSION,
} from './guard-web-command-constants.mts';
import type { Env, MarkKind, Payload, WebIo, WebMark, WebRecord, WebState } from './guard-web-command-types.mts';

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

// What `lstat` says of a path, or null where nothing is there. Any other error reaches the caller.
function lookAt(file: string): fs.Stats | null
{
    try { return fs.lstatSync(file); }
    catch (error)
    {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

// The path a write to `file` lands on: the real path of its nearest existing parent, and the folders still to be made. A
// parent that is there but has no real path (a link to nothing) throws.
function landing(file: string): string
{
    const missing = [path.basename(file)];
    let parent = path.dirname(file);
    while (lookAt(parent) === null && path.dirname(parent) !== parent)
    {
        missing.unshift(path.basename(parent));
        parent = path.dirname(parent);
    }
    return path.join(fs.realpathSync(parent), ...missing);
}

// Whether a note written to `target` from `cwd` is inert: no dot folder or folder that runs its files on the way, and the
// file is absent, or a plain one with no execute bit and one link. Anything it cannot tell is not inert.
export function inertNote(target: string, cwd: string): boolean
{
    try
    {
        const native = nativePath(target);
        // `..` is resolved by the disk after a link, never by the text; on Windows a `/` path no mount names is not found here
        if (!path.isAbsolute(cwd) || native.split(/[\\/]/).includes('..') || (process.platform === 'win32' && native.startsWith('/'))) return false;
        const file = landing(path.resolve(cwd, native));
        const parts = file.split(/[\\/]/).map((part) => foldName(part).replace(/(?<=[^. ])[. ]+$/, ''));   // Windows drops a trailing dot or space
        if (parts.some((part) => part.startsWith('.') || NOTE_REFUSED_PARTS.has(part))) return false;
        if (parts.at(-1)?.endsWith(NOTE_LIST_ENDING) && parts.at(-2) === NOTE_LIST_FOLDER) return false;
        const found = lookAt(file);
        return found === null || (found.isFile() && (found.mode & 0o111) === 0 && found.nlink === 1);
    }
    catch
    {
        return false;
    }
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

// One row of the block ledger, the shape every guard writes: where the block fell, who was blocked, why, and the decision,
// class and run the prelude kept. A row that cannot be written is a lost measurement, never a changed verdict.
export function writeLedger(root: string, payload: Payload, env: Env): void
{
    try
    {
        const dir = statsPath(root, [HOOK_BLOCKS], env);
        fs.mkdirSync(dir, { recursive: true });
        const session = String(payload.session_id || NO_SESSION).replace(SESSION_UNSAFE, '_');
        const verdict = (globalThis as { BLOCK_VERDICT?: { reason?: string } }).BLOCK_VERDICT;
        const row = {
            ts: new Date().toISOString(),
            hook: `${HOOK}.js`,
            event: payload.hook_event_name || payload.tool_name || '',
            tool: payload.tool_name || '',
            agent: payload.agent_id || null,
            tool_use_id: payload.tool_use_id || null,
            reason: (verdict?.reason ?? '').split('\n')[0]?.slice(0, LEDGER_REASON_MAX),
            detail: (globalThis as { BLOCK_DETAIL?: unknown }).BLOCK_DETAIL || undefined,
            ...verdictFields(),
        };
        fs.appendFileSync(path.join(dir, `${session}.jsonl`), `${JSON.stringify(row)}\n`);
    }
    catch { /* a lost row */ }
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
            pruneOld(dir, session);
            // a mark of this kind written a moment ago already holds the window: a loop of screen calls adds no file per call
            if (read(session).marks.some((held) => held.mark === entry.mark && entry.at >= held.at && entry.at - held.at < MARK_REFRESH_MS)) return;
            writeNew(dir, session, MARK_INFIX, entry.at, entry);
        }
        catch { /* as for a record */ }
    };
    return { canWrite, read, record, mark };
}
