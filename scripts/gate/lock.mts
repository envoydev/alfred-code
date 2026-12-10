// The one-gate-per-machine lock.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Env } from './run-types.mts';
import { readFile } from './util.mts';

// One gate at a time on this MACHINE, not per repo: two clones or worktrees share the one VM, and the
// second run's restore would stop it under the first. A lock left by a dead process is taken over.
// GATE_LOCK_DIR moves it - the gate's own test runs a gate inside a gate.
export function takeLock(root: string, env: Env = process.env): () => void
{
    const lock = env.GATE_LOCK_DIR || path.join(os.tmpdir(), 'alfred-gate.lock');
    for (let attempt = 0; attempt < 2; attempt++)
    {
        try
        {
            fs.mkdirSync(lock);
            fs.writeFileSync(path.join(lock, 'pid'), `${process.pid}\n${root}\n`);
            return () => fs.rmSync(lock, { recursive: true, force: true });
        }
        catch (caught)
        {
            if (!(caught instanceof Error) || !('code' in caught) || caught.code !== 'EEXIST') throw caught;
            const [pid, owner] = readFile(path.join(lock, 'pid')).split('\n');
            if (Number(pid) && alive(Number(pid)))
                throw new Error(`another gate is running (pid ${pid}${owner ? `, ${owner}` : ''}); wait for it, or remove ${lock} if it is gone`);
            fs.rmSync(lock, { recursive: true, force: true });
        }
    }
    throw new Error(`could not take ${lock}`);
}

function alive(pid: number): boolean
{
    try { process.kill(pid, 0); return true; }
    catch (err) { return err instanceof Error && 'code' in err && err.code === 'EPERM'; }
}
