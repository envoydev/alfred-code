// THE SESSION'S OWN LINES - the netting the discard routes stand on (discard-consent.mts, run-made.mts): what the
// session's Edit, MultiEdit and creating Write added and took out, and whether a diff changes nothing else.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import path from 'path';
import type { TranscriptRow } from './discard-consent-types.mts';

interface LineLists { added: string[]; removed: string[] }
interface ToolResult { isError: boolean; result: TranscriptRow['toolUseResult']; at: number }
interface LineCountMaps { added: Map<string, number>; removed: Map<string, number> }
export interface OwnNet { added: Map<string, number>; removed: Map<string, number>; rawAdded?: Map<string, number>; rawRemoved?: Map<string, number> }

const EDIT_TOOLS = new Set<string | undefined>(['Edit', 'MultiEdit', 'Write']);

// The lines one edit adds and takes out, with their counts: what the new text has more of is added, the rest removed.
export function editLines(oldText: unknown, newText: unknown): LineLists
{
    const count = (t: unknown): Map<string, number> =>
    {
        const m = new Map<string, number>();
        for (const l of String(t || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) m.set(l, (m.get(l) || 0) + 1);
        return m;
    };
    const before = count(oldText);
    const after = count(newText);
    const added: string[] = [];
    const removed: string[] = [];
    for (const [l, n] of after) for (let i = (before.get(l) || 0); i < n; i++) added.push(l);
    for (const [l, n] of before) for (let i = (after.get(l) || 0); i < n; i++) removed.push(l);
    return { added, removed };
}

// The result of each tool call in the rows, by call id: { isError, result, at }, `at` the time of its row.
export function resultsOf(rows: TranscriptRow[]): Map<string, ToolResult>
{
    const out = new Map<string, ToolResult>();
    for (const row of rows)
    {
        const content = row && row.type === 'user' && row.message && row.message.content;
        if (!Array.isArray(content)) continue;
        for (const b of content) if (b && b.type === 'tool_result' && b.tool_use_id) out.set(b.tool_use_id, { isError: b.is_error === true, result: row.toolUseResult, at: Date.parse(String(row.timestamp)) });
    }
    return out;
}

// The session's own edits by absolute file path, as NET line counts: { added: Map, removed: Map }. An edit counts only
// once its result came back without an error, and a Write only when it created the file - a Write over a file keeps
// whatever it was handed, the user's lines included (review F5, F6).
export function ownEditsOf(rows: TranscriptRow[]): Map<string, OwnNet>
{
    const results = resultsOf(rows);
    const raw = new Map<string, LineCountMaps>();
    const add = (file: string | undefined, lines: LineLists): void =>
    {
        if (!file) return;
        const key = path.resolve(file);
        const entry = raw.get(key) || { added: new Map<string, number>(), removed: new Map<string, number>() };
        for (const l of lines.added) entry.added.set(l, (entry.added.get(l) || 0) + 1);
        for (const l of lines.removed) entry.removed.set(l, (entry.removed.get(l) || 0) + 1);
        raw.set(key, entry);
    };
    for (const row of rows)
    {
        if (!row || row.type !== 'assistant' || row.isSidechain) continue;
        const content = row.message && row.message.content;
        if (!Array.isArray(content)) continue;
        for (const block of content)
        {
            if (!block || block.type !== 'tool_use' || !EDIT_TOOLS.has(block.name) || !block.input) continue;
            const done = block.id === undefined ? undefined : results.get(block.id);
            if (!done || done.isError) continue;
            const input = block.input;
            if (block.name === 'Write') { if (done.result && done.result.type === 'create') add(input.file_path, editLines('', input.content)); }
            else if (block.name === 'Edit') add(input.file_path, editLines(input.old_string, input.new_string));
            else for (const e of Array.isArray(input.edits) ? input.edits : []) add(input.file_path, editLines(e && e.old_string, e && e.new_string));
        }
    }
    const byFile = new Map<string, OwnNet>();
    for (const [file, e] of raw)
    {
        const net: OwnNet = { added: new Map<string, number>(), removed: new Map<string, number>() };
        for (const l of new Set([...e.added.keys(), ...e.removed.keys()]))
        {
            const d = (e.added.get(l) || 0) - (e.removed.get(l) || 0);
            if (d > 0) net.added.set(l, d);
            if (d < 0) net.removed.set(l, -d);
        }
        net.rawAdded = e.added;
        net.rawRemoved = e.removed;
        byFile.set(file, net);
    }
    return byFile;
}

// The path a `diff --git` line names, or null when it cannot be read (a quoted one). A path with a space is read only where
// both sides name the same file: a rename of one could be cut in two ways.
function headerPath(line: string): string | null
{
    const plain = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line)?.[2];
    if (plain !== undefined) return plain;
    const sides = line.slice('diff --git '.length);
    const name = sides.slice('a/'.length, (sides.length - 1) / 2);
    return name && sides === `a/${name} b/${name}` ? name : null;
}

// The `+` and `-` lines of a unified diff by file, read by hunk state (review F7: a content line opening `--` or `++`
// is content); null when a file header cannot be read (review F8: a quoted path).
export function diffLines(diff: unknown): Map<string, LineLists> | null
{
    const out = new Map<string, LineLists>();
    let file: string | null = null;
    let inHunk = false;
    for (const line of String(diff || '').split('\n'))
    {
        if (line.startsWith('diff --git '))
        {
            file = headerPath(line);
            if (file === null) return null;
            inHunk = false;
            out.set(file, { added: [], removed: [] });
            continue;
        }
        if (!file) continue;
        if (line.startsWith('@@')) { inHunk = true; continue; }
        if (!inHunk) continue;
        const text = line.slice(1).trim();
        if (!text) continue;
        if (line[0] === '+') out.get(file)?.added.push(text);
        else if (line[0] === '-') out.get(file)?.removed.push(text);
    }
    return out;
}

// Whether a count of lines fits inside the own net counts.
function fits(lines: string[], own: Map<string, number>): boolean
{
    const need = new Map<string, number>();
    for (const l of lines) need.set(l, (need.get(l) || 0) + 1);
    for (const [l, n] of need) if ((own.get(l) || 0) < n) return false;
    return true;
}

// Whether every line a diff changes is the session's own: the lines the discard loses were added by own edits of that
// file and the lines it puts back were taken out by them, counted. Returns the count of both, or -1 when not own.
export function diffOwnLines(diff: unknown, top: string, own: Map<string, OwnNet>, filesMax: number): number
{
    const files = diffLines(diff);
    if (!files || !files.size || files.size > filesMax) return -1;
    let total = 0;
    for (const [rel, lines] of files)
    {
        const mine = own.get(path.resolve(top, rel));
        if (!mine || (!lines.added.length && !lines.removed.length)) return -1;
        // A line an own edit took out is gone from the base in this diff, or an own edit had added it: else the edit
        // rewrote a line the user wrote, and its new text is not the run's alone (re-review N5, third review H2, R1).
        const gone = new Map<string, number>();
        for (const l of lines.removed) gone.set(l, (gone.get(l) || 0) + 1);
        for (const [l, n] of mine.rawRemoved || []) if ((gone.get(l) || 0) + ((mine.rawAdded && mine.rawAdded.get(l)) || 0) < n) return -1;
        if (!fits(lines.added, mine.added) || !fits(lines.removed, mine.removed)) return -1;
        total += lines.added.length + lines.removed.length;
    }
    return total;
}
