// hook-lock.mts - the lock beside a record, for a hook call whose load - decide - save another call must wait for.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LOCK_POLL_MS, LOCK_SKEW_MS, LOCK_STALE_MS, LOCK_WAIT_MS } from './hook-lock-constants.mts';

// One message's parallel Reads run their PreToolUse hooks at once, so two calls could each load the record before either
// saved it and hand a judge the same docs twice (or drop each other's read marks). A PreToolUse call's load - decide - save
// runs under a lock beside the record: a second call waits for the first's save.
let heldLock: { lock: string; id: string } | null = null;
const pause = (ms: number): void => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait: try again at once */ } };
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code;
export function lockRecord(files: string[]): boolean {
  const id = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  for (const file of files) {
    const lock = `${file}.lock`;
    try { fs.mkdirSync(path.dirname(lock), { recursive: true }); } catch { continue; }
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try { fs.writeFileSync(lock, id, { flag: 'wx' }); heldLock = { lock, id }; return true; }
      catch (err) {
        if (codeOf(err) !== 'EEXIST') break;   // this place takes no lock: the next one
        // The entry itself is read, never what it links to: a link to nothing is held to the create above and gone to a stat.
        let age = 0;
        let folder = false;
        try { const at = fs.lstatSync(lock); age = Date.now() - at.mtimeMs; folder = at.isDirectory(); } catch { /* released meanwhile: tried again until the deadline */ }
        if (folder) break;   // nobody's lock, and none can be made: the next place
        // A lock dated ahead of the clock is stale too; a file time may run a little ahead of it.
        if (age > LOCK_STALE_MS || age < -LOCK_SKEW_MS) { try { fs.unlinkSync(lock); } catch (gone) { if (codeOf(gone) !== 'ENOENT') break; } continue; }   // one that cannot go: the next place
        if (Date.now() > deadline) return false;
        pause(LOCK_POLL_MS);
      }
    }
  }
  return false;
}
export function releaseRecord(): void {
  if (!heldLock) return;
  const { lock, id } = heldLock;
  heldLock = null;
  try { if (fs.readFileSync(lock, 'utf8') === id) fs.rmSync(lock, { force: true }); } catch { /* gone already */ }
}
