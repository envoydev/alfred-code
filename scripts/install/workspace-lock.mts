// The workspace lock as a pass over several projects takes it: one short wait a project, and a lock that cannot be taken -
// held by a live run, or its folder refused - is a no the caller names, never a throw.
import fs from 'node:fs';
import { takeLock } from './file-lock.mts';
import { SHORT_LOCK_RETRY_MS, STALE_LOCK_MS } from './lock-constants.mts';
import { sleepSync } from '../core/sleep.mts';

/** Takes `lock`; false when another run held it past `retryMs`, or it could not be made. `dir`: a folder to make first. */
export function tryLock(lock: string, { dir, retryMs = SHORT_LOCK_RETRY_MS }: { dir?: string, retryMs?: number } = {}): boolean
{
    try
    {
        if (dir !== undefined) fs.mkdirSync(dir, { recursive: true });
        return takeLock(lock, { now: Date.now, sleep: sleepSync, retryMs, staleMs: STALE_LOCK_MS });
    }
    catch { return false; }
}

/** Gives a taken lock back. */
export function releaseLock(lock: string): void
{
    try { fs.unlinkSync(lock); } catch { /* already gone */ }
}
