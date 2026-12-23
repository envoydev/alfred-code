// THE WHOLE TRANSCRIPT, WHATEVER ITS SIZE - the pass under run-messages.mts. One read, every row parsed, so a row's id,
// parent, type and a compaction's links are the row's own fields, never text found in it. Nothing is kept between calls:
// a kept answer is a file the run could plant. The pass has its own deadline, well under the hook's, and past it throws,
// so the caller's guard asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import type { TranscriptRow } from './discard-consent.mts';

const SCAN_MS = 20000;
// The row kinds a person's words can stand in.
const PERSON_TYPES = new Set(['user', 'queue-operation', 'attachment']);

// `place` is where the row's line starts in the file: what came after what, whatever the clocks say.
export type ReadRow = TranscriptRow & {
    place?: number; content?: unknown; uuid?: string; parentUuid?: string | null; logicalParentUuid?: string | null; subtype?: string;
    compactMetadata?: { preservedSegment?: { headUuid?: unknown; tailUuid?: unknown } | null } | null;
};
// `broken`: a chain with a row gone, or a row the caller could not read. `calls` are the call rows that could bear on
// files of these names, each with its result row, in file order: a call that names a worktree or one of the files.
export interface Scan { broken: boolean; calls: (names: string[]) => TranscriptRow[] }

// The id of each row read, with its parent's.
type Chain = Map<string, string | null>;

// A boundary's rows are all there where its logical parent was read before it. Else what it preserved must have been read
// and hang from a row that was: a preserved tail with nothing before it is a file whose older rows are gone (Claude Code
// names logical parents it never writes; 2.1.3xx).
function boundaryHolds(row: ReadRow, chain: Chain): boolean
{
    const logical = row.logicalParentUuid;
    if (typeof logical === 'string' && chain.has(logical)) return true;
    const { headUuid, tailUuid } = row.compactMetadata?.preservedSegment ?? {};
    const above = typeof headUuid === 'string' ? chain.get(headUuid) : null;
    return typeof tailUuid === 'string' && chain.has(tailUuid) && typeof above === 'string' && above !== headUuid && chain.has(above);
}

// What the whole file says. `person` is handed each row a person could have written and answers false where it cannot be
// read; `said` is what it adds to. It throws on a file or a row that cannot be read, and past `until`.
export function scan<Said>(file: string, said: Said, person: (row: ReadRow, said: Said) => boolean, until = Date.now() + SCAN_MS): Scan
{
    const buf = fs.readFileSync(file);
    const chain: Chain = new Map();
    // Parents not read yet, the lines of the call rows, and the line of each call's result.
    const open = new Set<string>();
    const calls: { at: number; ids: string[] }[] = [];
    const results = new Map<string, number>();
    let broken = false;
    const endOf = (at: number): number => { const end = buf.indexOf(10, at); return end < 0 ? buf.length : end; };
    const rowAt = (at: number): ReadRow => ({ ...JSON.parse(buf.toString('utf8', at, endOf(at))) as ReadRow, place: at });

    for (let at = 0; at < buf.length;)
    {
        // Before each row, so one slow row is the most a call overshoots by.
        if (Date.now() > until) throw new Error('past the deadline');
        const start = at;
        const end = endOf(start);
        at = end + 1;
        const line = buf.toString('utf8', start, end);
        if (!line.trim()) continue;
        const row = JSON.parse(line) as ReadRow | null;
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('a row that is no object');
        row.place = start;
        if (row.subtype === 'compact_boundary' && !boundaryHolds(row, chain)) broken = true;
        if (typeof row.uuid === 'string')
        {
            chain.set(row.uuid, typeof row.parentUuid === 'string' ? row.parentUuid : null);
            open.delete(row.uuid);
        }
        if (typeof row.parentUuid === 'string' && row.parentUuid && !chain.has(row.parentUuid)) open.add(row.parentUuid);
        const content = row.message?.content;
        if (row.type === 'assistant' && Array.isArray(content))
        {
            const ids = content.filter((block) => block?.type === 'tool_use').map((block) => String(block.id ?? ''));
            if (ids.length) calls.push({ at: start, ids });
        }
        else if (row.type === 'user' && Array.isArray(content))
            for (const block of content) if (block?.type === 'tool_result' && block.tool_use_id) results.set(block.tool_use_id, start);
        if (PERSON_TYPES.has(String(row.type)) && !person(row, said)) broken = true;
    }

    return {
        broken: broken || open.size > 0,
        calls: (names) =>
        {
            // A name as a row writes it: JSON escapes a quote and a backslash.
            const needles = ['worktree', ...names.map((name) => JSON.stringify(name).slice(1, -1))];
            const found = new Set<number>();
            for (const call of calls)
            {
                const line = buf.subarray(call.at, endOf(call.at));
                if (!needles.some((needle) => line.includes(needle))) continue;
                found.add(call.at);
                for (const id of call.ids)
                {
                    const result = results.get(id);
                    if (result !== undefined) found.add(result);
                }
            }
            return [...found].sort((a, b) => a - b).map(rowAt);
        },
    };
}
