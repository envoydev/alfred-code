// One file replaced whole: a temp file written beside it and renamed into place, so no reader sees half a file. A write or a
// rename that fails removes the temp file and throws; the file itself is then as it was.
import fs from 'node:fs';
import path from 'node:path';
import { STEP_MS } from './file-lock.mts';
import { BUSY, LOCK_RETRY_MS } from './lock-constants.mts';
import { sleepSync } from '../core/sleep.mts';

/**
 * Writes `text` into `target` through a temp file in the same folder. A file already there keeps its mode.
 * @param target - The file's own path: a link there is replaced, so a caller that keeps one passes the file it points at.
 * @param text - The whole new text.
 * @param rename - The move into place; `renameBusy` waits out a reader.
 * @throws What the write or the rename threw.
 */
export function replaceFile(target: string, text: string, rename: (from: string, to: string) => void = fs.renameSync): void
{
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try
    {
        const mode = fs.statSync(target, { throwIfNoEntry: false })?.mode;
        fs.writeFileSync(tmp, text, mode === undefined ? {} : { mode: mode & 0o777 });
        if (mode !== undefined) try { fs.chmodSync(tmp, mode & 0o777); } catch { /* no modes here: the creation mode is never wider */ } // the umask trims a mode given at creation
        rename(tmp, target);
    }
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

// The file a write through `file` lands on: `file` itself, or the end of its chain of links, each link read from its own
// folder's REAL place as the OS reads it (a relative `..` under a linked folder) - a dangling end included, which the
// write then makes. A loop throws ELOOP before anything is written.
export function linkTarget(file: string): string
{
    let at = file;
    for (let hop = 0; hop < 40; hop++)
    {
        let st;
        try { st = fs.lstatSync(at); } catch { return at; }
        if (!st.isSymbolicLink()) return at;
        at = path.resolve(fs.realpathSync(path.dirname(at)), fs.readlinkSync(at));
    }
    throw Object.assign(new Error(`${file}: too many levels of symbolic links`), { code: 'ELOOP' });
}
