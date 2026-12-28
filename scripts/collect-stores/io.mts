// Reading lines, listing folders and loading a hook module for the store rows.
import { createRequire } from 'node:module';
import path from 'node:path';
import { CHUNK_BYTES, NEWLINE } from './constants.mts';
import type { Fsx, Ctx } from './types.mts';

const require = createRequire(import.meta.url);

// Every line of a file, read in 1 MB chunks with the partial line carried over, so a line of any length arrives whole
// and a store of any size is never held in memory.
export function eachLine(file: string, fsx: Fsx, onLine: (text: string) => void): void
{
    const fd = fsx.openSync(file, 'r');
    try
    {
        const buf = Buffer.alloc(CHUNK_BYTES);
        let carry: Buffer[] = [];
        for (;;)
        {
            const n = fsx.readSync(fd, buf, 0, CHUNK_BYTES, null);
            if (n <= 0) break;
            const view = buf.subarray(0, n);
            let start = 0;
            let nl: number;
            while ((nl = view.indexOf(NEWLINE, start)) !== -1)
            {
                const piece = view.subarray(start, nl);
                onLine((carry.length ? Buffer.concat([...carry, piece]) : piece).toString('utf8'));
                carry = [];
                start = nl + 1;
            }
            if (start < n) carry.push(Buffer.from(view.subarray(start)));
        }
        if (carry.length) onLine(Buffer.concat(carry).toString('utf8'));
    }
    finally { fsx.closeSync(fd); }
}

export const sidDir = (ctx: Ctx): string => path.join(path.dirname(ctx.transcript), ctx.sid);
export function isDir(fsx: Fsx, dir: string): boolean
{
    try { return fsx.statSync(dir).isDirectory(); }
    catch { return false; }
}
export function listDir(fsx: Fsx, dir: string): string[]
{
    try { return fsx.readdirSync(dir).sort(); }
    catch { return []; }
}

export const exists = (fsx: Fsx, p: string): boolean =>
{
    try { fsx.statSync(p); return true; }
    catch { return false; }
};

// A hook module loaded for one function, with the process env put back after: hook-prelude.mts applies a project's
// variables to process.env on load (its `applyVariables` call), and the collector reads no ALFRED_CODE_* value of its own.
export function requireQuiet(file: string): unknown
{
    const before = { ...process.env };
    try { return require(file); }
    finally
    {
        for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
        for (const [key, value] of Object.entries(before)) if (process.env[key] !== value) process.env[key] = value;
    }
}
