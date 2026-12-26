// One file replaced whole: a temp file written beside it and renamed into place, so no reader sees half a file. A write or a
// rename that fails removes the temp file and throws; the file itself is then as it was.
import fs from 'node:fs';
import { STEP_MS } from './file-lock.mts';
import { BUSY, LOCK_RETRY_MS } from './lock-constants.mts';
import { sleepSync } from '../core/sleep.mts';

/**
 * Writes `text` into `target` through a temp file in the same folder.
 * @param target - The file's own path: a link there is replaced, so a caller that keeps one passes the file it points at.
 * @param text - The whole new text.
 * @param rename - The move into place; `renameBusy` waits out a reader.
 * @throws What the write or the rename threw.
 */
export function replaceFile(target: string, text: string, rename: (from: string, to: string) => void = fs.renameSync): void
{
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try { fs.writeFileSync(tmp, text); rename(tmp, target); }
    catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to clean */ } throw e; }
}

/**
 * A rename that waits out a reader holding the target open: EPERM, EACCES and EBUSY are tried again every STEP_MS until `retryMs` has
 * passed, any other error, or one past the budget, is thrown. The one retry loop for `write` and the update step's backup move.
 */
export function renameBusy(from: string, to: string, { rename = fs.renameSync, now = Date.now, sleep = sleepSync, retryMs = LOCK_RETRY_MS }: { rename?: ((from: string, to: string) => void) | undefined, now?: (() => number) | undefined, sleep?: ((ms: number) => unknown) | undefined, retryMs?: number | undefined } = {}): void
{
    const start = now();
    for (;;)
    {
        try { rename(from, to); return; }
        catch (e) { if (!e || !BUSY.has((e as NodeJS.ErrnoException).code ?? '') || now() - start >= retryMs) throw e; sleep(STEP_MS); }
    }
}
