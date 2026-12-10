// The first and last timestamp of a transcript, and the other transcripts that overlap a window.
import path from 'node:path';
import type { Fsx, Ctx } from './collect-stores-types.mts';
import { listDir } from './collect-stores-io.mts';

export const APPROVAL_MAX_BYTES = 65536;
const EDGE_STEP = 65536;
const EDGE_MAX = 8388608;

// The first top-level timestamp read forward from a transcript's head, in 64 KB steps up to 8 MB, a line read whole;
// null when none is found inside the budget.
function headTs(fsx: Fsx, file: string): number | null
{
    let fd: number;
    try { fd = fsx.openSync(file, 'r'); }
    catch { return null; }
    try
    {
        const buf = Buffer.alloc(EDGE_STEP);
        let carry = Buffer.alloc(0);
        for (let read = 0; read < EDGE_MAX;)
        {
            const n = fsx.readSync(fd, buf, 0, EDGE_STEP, read);
            if (n <= 0) break;
            read += n;
            let data = Buffer.concat([carry, buf.subarray(0, n)]);
            let nl: number;
            while ((nl = data.indexOf(10)) !== -1)
            {
                const ms = tsOf(data.subarray(0, nl).toString('utf8'));
                if (ms !== null) return ms;
                data = data.subarray(nl + 1);
            }
            carry = Buffer.from(data);
        }
        return carry.length ? tsOf(carry.toString('utf8')) : null;
    }
    finally { fsx.closeSync(fd); }
}
// The last top-level timestamp read backward from the tail, the same budget.
export function tailTs(fsx: Fsx, file: string): number | null
{
    let fd: number | undefined;
    let size: number;
    try { fd = fsx.openSync(file, 'r'); size = fsx.fstatSync(fd).size; }
    catch { if (fd !== undefined) fsx.closeSync(fd); return null; }
    try
    {
        let pos = size;
        let carry = Buffer.alloc(0);
        while (pos > 0 && size - pos < EDGE_MAX)
        {
            const len = Math.min(EDGE_STEP, pos);
            pos -= len;
            const buf = Buffer.alloc(len);
            fsx.readSync(fd, buf, 0, len, pos);
            let data = Buffer.concat([buf, carry]);
            let nl: number;
            // a lone newline left in `data` closes the line before it: searching from offset -1 would find it again
            while (data.length > 1 && (nl = data.lastIndexOf(10, data.length - 2)) !== -1)
            {
                const ms = tsOf(data.subarray(nl + 1).toString('utf8'));
                if (ms !== null) return ms;
                data = data.subarray(0, nl + 1);
            }
            carry = Buffer.from(data);
            if (pos === 0) return tsOf(carry.toString('utf8'));
        }
        return null;
    }
    finally { fsx.closeSync(fd); }
}
function tsOf(text: string): number | null
{
    if (!text.trim()) return null;
    try
    {
        const o = JSON.parse(text);
        const ms = o && typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
        return Number.isNaN(ms) ? null : ms;
    }
    catch { return null; }
}
// The other transcripts, in every <config>/projects/* folder, whose span meets the window: only one modified at or after
// the window's start is opened, and only its edges are read; one whose edge finds no timestamp is unread, never 'none'.
export function overlapOf(ctx: Ctx): { overlap: number; overlapUnread: number }
{
    let overlap = 0;
    let overlapUnread = 0;
    const projects = path.join(ctx.configDir, 'projects');
    for (const folder of listDir(ctx.fs, projects))
    {
        for (const name of listDir(ctx.fs, path.join(projects, folder)))
        {
            const file = path.join(projects, folder, name);
            if (!name.endsWith('.jsonl') || file === ctx.transcript) continue;
            try { if (ctx.fs.statSync(file).mtimeMs < ctx.window.fromMs) continue; }
            catch { continue; }
            const first = headTs(ctx.fs, file);
            const last = first === null ? null : tailTs(ctx.fs, file);
            if (first === null || last === null) overlapUnread += 1;
            else if (first <= ctx.window.toMs && last >= ctx.window.fromMs) overlap += 1;
        }
    }
    return { overlap, overlapUnread };
}
