// Reading lines, listing folders and loading a hook module for the store rows.
import { createRequire } from 'node:module';
import path from 'node:path';
import { realpath } from './collect-privacy.mts';
import type { Fsx, Ctx } from './collect-stores-types.mts';

const require = createRequire(import.meta.url);

const CHUNK = 1048576;

// Every line of a file, read in 1 MB chunks with the partial line carried over, so a line of any length arrives whole
// and a store of any size is never held in memory. `onLine(text, last)` - `last` is true for a final line with no
// newline after it (a torn write, for the stores that count one).
export function eachLine(file: string, fsx: Fsx, onLine: (text: string, last: boolean) => void): void
{
    const fd = fsx.openSync(file, 'r');
    try
    {
        const buf = Buffer.alloc(CHUNK);
        let carry: Buffer[] = [];
        for (;;)
        {
            const n = fsx.readSync(fd, buf, 0, CHUNK, null);
            if (n <= 0) break;
            const view = buf.subarray(0, n);
            let start = 0;
            let nl: number;
            while ((nl = view.indexOf(10, start)) !== -1)
            {
                const piece = view.subarray(start, nl);
                onLine((carry.length ? Buffer.concat([...carry, piece]) : piece).toString('utf8'), false);
                carry = [];
                start = nl + 1;
            }
            if (start < n) carry.push(Buffer.from(view.subarray(start)));
        }
        if (carry.length) onLine(Buffer.concat(carry).toString('utf8'), true);
    }
    finally { fsx.closeSync(fd); }
}

export const toPosix = (p: string): string => p.split(path.sep).join('/');
// `file`'s path under `root`, '/'-separated, judged on the paths as given; null when it is `root` itself or lies outside.
export const relUnder = (root: string, file: string): string | null =>
{
    const rel = path.relative(root, file);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? toPosix(rel) : null;
};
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

export const realOrSelf = (fsx: Fsx, p: string): string =>
{
    try { return realpath(fsx, p); }
    catch { return path.resolve(p); }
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
