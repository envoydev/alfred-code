// THE WHOLE TRANSCRIPT, WHATEVER ITS SIZE - the pass under run-messages.mts. It reads the file line by line, parses only
// the lines a person could have written and keeps what was read in a record in the session's own folder, so a later call
// reads only the new bytes. The record is thrown away where the file is shorter, another file or rewritten before the
// read point, or its shape is off. It is a `.jsonl` under Claude Code's `projects/`, so the outside guard holds a write
// or a removal of it as it does a transcript: forging it takes the same act as rewriting the transcript itself.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { TranscriptRow } from './discard-consent.mts';

export const RECORD_NAME = 'alfred-code-run-read.jsonl';
const RECORD_VERSION = 1;
const CHUNK_BYTES = 8 * 1024 * 1024;
// The bytes before the read point that must still be the same.
const CHECK_BYTES = 64 * 1024;
// How much of a row id is kept.
const ID_CHARS = 18;
// A row that could be a person's, or a compaction's boundary.
const PERSON_KINDS = ['"type":"user"', '"type":"queue-operation"', '"type":"queued_command"', '"compact_boundary"'];
// What a tool result row holds when it carries anybody's words.
const WORDS_RE = /"toolDenialKind"|"answers":|"annotations":|"is_error":true|"type":"text"|The user |User has answered|Your questions have been|tool use was rejected|want to proceed/;
const PARENT_LEAD = '{"parentUuid":';

export type ReadRow = TranscriptRow & {
    content?: unknown; uuid?: string; parentUuid?: string | null; logicalParentUuid?: string | null; subtype?: string;
    compactMetadata?: { preservedSegment?: { tailUuid?: unknown } | null } | null;
};
// What the pass keeps of the file: the caller's own `said` beside the chain of row ids. `broken` never heals.
export interface Read<Said> { said: Said; broken: boolean; ids: Set<string>; open: Set<string> }
interface Record_<Said> { v: number; ino: number; offset: number; check: string; said: Said; broken: boolean; ids: string[]; open: string[] }

const short = (id: unknown): string => String(id).slice(0, ID_CHARS);
// The id written at `from` in a row's own text, cut at its closing quote and kept short.
const idAt = (line: string, from: number): string => line.substr(from, ID_CHARS).split('"')[0] as string;

// The record stands beside the session's transcript, in the folder Claude Code keeps for that session.
export const recordOf = (file: string): string | null => (file.endsWith('.jsonl') ? path.join(file.slice(0, -'.jsonl'.length), RECORD_NAME) : null);

function bytesAt(fd: number, from: number, to: number): Buffer
{
    const buf = Buffer.allocUnsafe(to - from);
    let got = 0;
    while (got < buf.length)
    {
        const n = fs.readSync(fd, buf, got, buf.length - got, from + got);
        if (!n) throw new Error('the transcript got shorter');
        got += n;
    }
    return buf;
}
const checkOf = (fd: number, offset: number): string => createHash('sha256').update(bytesAt(fd, Math.max(0, offset - CHECK_BYTES), offset)).digest('hex');

// The record of this very file, else null: any doubt reads the file again.
function recorded<Said>(file: string, fd: number, stat: fs.Stats, sound: (said: unknown) => boolean): Record_<Said> | null
{
    const at = recordOf(file);
    if (!at) return null;
    try
    {
        const found = JSON.parse(fs.readFileSync(at, 'utf8')) as Record_<Said>;
        const ok = found.v === RECORD_VERSION && found.ino === stat.ino && Number.isInteger(found.offset) && found.offset > 0 && found.offset <= stat.size
            && typeof found.broken === 'boolean'
            && Array.isArray(found.ids) && Array.isArray(found.open) && sound(found.said) && found.check === checkOf(fd, found.offset);
        return ok ? found : null;
    }
    catch { return null; }
}

// Written whole or not at all; a write that fails costs the next call a full read.
function record<Said>(file: string, value: Record_<Said>): void
{
    const at = recordOf(file);
    if (!at) return;
    const part = `${at}.${process.pid}`;
    try
    {
        fs.mkdirSync(path.dirname(at), { recursive: true });
        fs.writeFileSync(part, JSON.stringify(value));
        fs.renameSync(part, at);
    }
    catch { try { fs.rmSync(part, { force: true }); } catch { /* nothing more to do */ } }
}

export const parsed = (line: string): ReadRow =>
{
    const row = JSON.parse(Buffer.from(line, 'latin1').toString('utf8')) as ReadRow | null;
    if (!row || typeof row !== 'object') throw new Error('a row that is no object');
    return row;
};

// A boundary's rows are all there only where a link it names was read before it: its logical parent, else the last row
// of what it preserved (Claude Code names logical parents it never writes; 2.1.3xx).
function boundaryHolds(row: ReadRow, ids: Set<string>): boolean
{
    const links = [row.logicalParentUuid, row.compactMetadata?.preservedSegment?.tailUuid];
    return links.some((id) => typeof id === 'string' && ids.has(short(id)));
}

// One line into the chain, and to the caller where a person could have written it.
function take<Said>(line: string, read: Read<Said>, person: (row: ReadRow, said: Said) => boolean): void
{
    if (!line.trim()) return;
    if (line.charCodeAt(0) !== 123 || !line.trimEnd().endsWith('}')) throw new Error('a torn row');
    const mine = !line.includes('"type":"') || PERSON_KINDS.some((kind) => line.includes(kind));
    let row = mine && !(line.includes('"tool_result"') && !WORDS_RE.test(line)) ? parsed(line) : null;
    if (row?.subtype === 'compact_boundary' && !boundaryHolds(row, read.ids)) read.broken = true;
    // The row's own parent: first in Claude Code's rows, else read from the parsed row.
    let parent: unknown = null;
    if (line.startsWith(PARENT_LEAD)) parent = line.startsWith('"', PARENT_LEAD.length) ? idAt(line, PARENT_LEAD.length + 1) : null;
    else if (line.includes('"parentUuid":"')) parent = (row ??= parsed(line)).parentUuid;
    for (let at = line.indexOf('uuid":"'); at >= 0; at = line.indexOf('uuid":"', at + 7))
    {
        if (line.charCodeAt(at - 1) !== 34) continue;
        const id = idAt(line, at + 7);
        read.ids.add(id);
        read.open.delete(id);
    }
    if (typeof parent === 'string' && parent && !read.ids.has(short(parent))) read.open.add(short(parent));
    if (row && !person(row, read.said)) read.broken = true;
}

// The file from `from` on, line by line; the offset after its last whole line.
function lines(fd: number, from: number, size: number, each: (line: string) => void): number
{
    let rest = '';
    let done = from;
    for (let at = from; at < size; at += CHUNK_BYTES)
    {
        const text = rest + bytesAt(fd, at, Math.min(size, at + CHUNK_BYTES)).toString('latin1');
        let start = 0;
        for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', start))
        {
            each(text.slice(start, end));
            done += end + 1 - start;
            start = end + 1;
        }
        rest = text.slice(start);
    }
    if (rest) each(rest);
    return done;
}

// What the whole file says. `person` adds one row to `said` and answers false where it cannot be read. It throws on a file
// or a row that cannot be read, so the caller's guard asks.
export function scan<Said>(file: string, fresh: () => Said, sound: (said: unknown) => boolean, person: (row: ReadRow, said: Said) => boolean): Read<Said>
{
    const fd = fs.openSync(file, 'r');
    try
    {
        const stat = fs.fstatSync(fd);
        const known = recorded<Said>(file, fd, stat, sound);
        const read: Read<Said> = known
            ? { said: known.said, broken: known.broken, ids: new Set(known.ids), open: new Set(known.open) }
            : { said: fresh(), broken: false, ids: new Set(), open: new Set() };
        const from = known?.offset ?? 0;
        // A last line with no newline is judged, never recorded: it may still be growing.
        const offset = lines(fd, from, stat.size, (line) => take(line, read, person));
        if (offset === stat.size && offset > from)
            record(file, { v: RECORD_VERSION, ino: stat.ino, offset, check: checkOf(fd, offset), said: read.said, broken: read.broken, ids: [...read.ids], open: [...read.open] });
        return read;
    }
    finally { fs.closeSync(fd); }
}

const TOOL_USE = '"type":"tool_use"';
// Past this many names every call row is read rather than searched once a name.
const NAMES_MAX = 8;

// The call rows that could bear on these files, each with its result row, in file order: a call that names a worktree or
// one of the files. A row that does not parse throws.
export function callRows(file: string, names: string[]): TranscriptRow[]
{
    const buf = fs.readFileSync(file);
    const found = new Map<number, ReadRow>();
    const bounds = (at: number): { start: number; end: number } =>
    {
        const end = buf.indexOf(10, at);
        return { start: buf.lastIndexOf(10, at) + 1, end: end < 0 ? buf.length : end };
    };
    const rowAt = (start: number, end: number): ReadRow => found.get(start) ?? parsed(buf.toString('latin1', start, end));
    // The result follows its call, so the search starts there.
    const resultOf = (id: string, from: number): void =>
    {
        const needle = `"tool_use_id":${JSON.stringify(id)}`;
        for (let at = buf.indexOf(needle, from); at >= 0;)
        {
            const { start, end } = bounds(at);
            const row = rowAt(start, end);
            if (row.type === 'user') { found.set(start, row); return; }
            at = buf.indexOf(needle, end);
        }
    };
    // A name as a row writes it: JSON escapes a quote and a backslash.
    const needles = names.length > NAMES_MAX ? [TOOL_USE] : ['worktree', ...names.map((name) => JSON.stringify(name).slice(1, -1))];
    for (const needle of needles)
    {
        for (let at = buf.indexOf(needle); at >= 0;)
        {
            const { start, end } = bounds(at);
            at = buf.indexOf(needle, end);
            const line = buf.subarray(start, end);
            if (found.has(start) || !line.includes(TOOL_USE) || !line.includes('"type":"assistant"')) continue;
            const row = rowAt(start, end);
            if (row.type !== 'assistant') continue;
            found.set(start, row);
            const content = row.message?.content;
            if (Array.isArray(content)) for (const block of content) if (block?.type === 'tool_use' && block.id) resultOf(block.id, end);
        }
    }
    return [...found].sort(([a], [b]) => a - b).map(([, row]) => row);
}
