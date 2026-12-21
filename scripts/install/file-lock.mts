// The installer's exclusive-create lock, shared by the workspace file and the variables file: a lock file created with `wx`,
// retried every 50 ms for `retryMs`, taken over when its mtime is older than `staleMs` (a run that died holding it).
import fs from 'node:fs';

interface LockOptions
{
    now: () => number;
    sleep: (ms: number) => unknown;
    retryMs: number;
    staleMs: number;
}

export const STEP_MS = 50;

// Atomics.wait blocks without spinning; the installer and the CLI are synchronous throughout.
export const sleepMs = (ms: number): unknown => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const errorCode = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined);

const isLink = (p: string): boolean => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

// true once this run holds the lock, false when another run held it past `retryMs`. A lock older than `staleMs`
// (by its mtime) is a run that died holding it, and is taken over.
export function takeLock(lock: string, { now, sleep, retryMs, staleMs }: LockOptions): boolean
{
    const start = now();
    for (;;)
    {
        // A link at the lock's path is never opened: on Windows an exclusive create follows a dangling link and makes its
        // target, so the lock was taken through it and an empty file written wherever it pointed (the gate's VM leg,
        // 2026-11-04). A link waits out `retryMs` below like any lock this run cannot remove, on every OS.
        if (!isLink(lock))
        {
            try
            {
                fs.closeSync(fs.openSync(lock, 'wx'));
                return true;
            }
            catch (e)
            {
                if (errorCode(e) !== 'EEXIST') throw e;
            }
        }
        // A lock this run cannot read or remove - a dangling link, a directory named like it, a read-only file on
        // Windows - waits out `retryMs` like a live one, never spins (R065). Only a lock gone by the time of the stat
        // or the unlink (another run released or took it over) is tried again at once.
        let age = 0;
        let stuck = false;
        try { age = now() - fs.statSync(lock).mtimeMs; }
        catch (e) { if (errorCode(e) === 'ENOENT' && !isLink(lock)) continue; stuck = true; }
        if (!stuck && age > staleMs)
        {
            try { fs.unlinkSync(lock); continue; }
            catch (e) { if (errorCode(e) === 'ENOENT') continue; }
        }
        if (now() - start >= retryMs) return false;
        sleep(STEP_MS);
    }
}
