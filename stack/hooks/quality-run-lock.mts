// quality-run-lock.mts - one call at a time: a lock file that names its holder, and the taking away of one whose holder is gone.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AHEAD_MS, GUARD_UNNAMED_MS, LOCK_POLL_MS, LOCK_STALE_MS, LOCK_WAIT_MS, PS_TIMEOUT_MS, START_SEEN_MS, START_SLACK_MS } from './quality-run-constants.mts';

const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
export const ended = (pid: number): boolean => { try { process.kill(pid, 0); return false; } catch (err) { return (err as NodeJS.ErrnoException).code === 'ESRCH'; } };
// A pid given to another process since: that one started after the file was written. `ps` alone tells a start without a slow shell, so on
// Windows such a pid holds until the file is old.
const startsSeen = new Map<string, { at: number; taken: boolean }>();
function reused(pid: number, written: number): boolean
{
    if (process.platform === 'win32' || Date.now() - written < START_SLACK_MS) return false;
    const key = `${pid}:${written}`;
    const known = startsSeen.get(key);
    // Kept a second, whatever `ps` said: a waiting call judges the lock many times a second.
    if (known && Date.now() - known.at < START_SEEN_MS) return known.taken;
    const keep = (taken: boolean): boolean => { startsSeen.set(key, { at: Date.now(), taken }); return taken; };
    // `etime` is [[days-]hours:]minutes:seconds, the same in every locale.
    const got = /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/.exec(spawnSync('ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_TIMEOUT_MS, windowsHide: true }).stdout ?? '');
    if (!got) return keep(false);
    const [days, hours, minutes, seconds] = got.slice(1).map((n) => Number(n ?? 0)) as [number, number, number, number];
    return keep(Date.now() - (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 > written + START_SLACK_MS);
}
// No holder: the process is gone or its pid is another's, or the file is older than any call, or dated ahead of the clock.
const abandoned = (pid: number, written: number): boolean => { const age = Date.now() - written; return (pid > 0 && (ended(pid) || reused(pid, written))) || age > LOCK_STALE_MS || age < -AHEAD_MS; };
// The lock's text where nobody holds it; null where it stands or cannot be read.
function staleLock(file: string): string | null
{
    try
    {
        const text = fs.readFileSync(file, 'utf8');
        return abandoned(Number.parseInt(text, 10), fs.statSync(file).mtimeMs) ? text : null;
    }
    catch { return null; }
}
// The guard of a stale lock goes once the process that made it is gone, which the one file in it names; one with no name yet is given a
// few seconds.
export function clearGuard(guard: string): void
{
    try
    {
        const [pid] = fs.readdirSync(guard);
        const written = fs.statSync(guard).mtimeMs;
        const age = Date.now() - written;
        if (pid === undefined ? age <= GUARD_UNNAMED_MS && age >= -AHEAD_MS : !abandoned(Number(pid), written)) return;
        if (pid !== undefined) fs.rmSync(path.join(guard, pid), { force: true });
        fs.rmdirSync(guard);
    }
    catch { /* its owner, or another call, removed it */ }
}
// One call at a time takes a stale lock away. Under its guard the lock is judged again, renamed to a name of its own, checked and only
// then removed, so a lock another call has just made is never taken for the old one.
function breakLock(file: string): void
{
    const guard = `${file}.break`;
    const mine = path.join(guard, String(process.pid));
    try { fs.mkdirSync(guard); }
    catch { return clearGuard(guard); }
    try
    {
        fs.writeFileSync(mine, '');
        const text = staleLock(file);
        if (text === null) return;
        const aside = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.renameSync(file, aside);
        if (fs.readFileSync(aside, 'utf8') !== text) fs.linkSync(aside, file);
        fs.rmSync(aside, { force: true });
    }
    catch { /* the next round judges what is there */ }
    finally { try { fs.rmSync(mine, { force: true }); fs.rmdirSync(guard); } catch { /* aged out by another call */ } }
}
// One call at a time does its work under the lock `file`. Where no lock can be made the call runs without one: the
// write that follows fails too and says why, and `claim` (quality-run-command.mts) still reads the others again after its own write.
export function withLock<T>(file: string, busy: (file: string) => never, work: () => T): T
{
    // The pid says whether the holder lives; the random part parts two calls, so a call removes no lock but its own.
    const token = `${process.pid} ${crypto.randomBytes(8).toString('hex')}`;
    const until = Date.now() + LOCK_WAIT_MS;
    let held = false;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { return work(); }
    while (!held)
    {
        try { fs.writeFileSync(file, token, { flag: 'wx' }); held = true; }
        catch (err)
        {
            const { code } = err as NodeJS.ErrnoException;
            // Windows answers EPERM for a file that another process is removing.
            if (code !== 'EEXIST' && !(code === 'EPERM' && process.platform === 'win32')) break;
            if (staleLock(file) !== null) breakLock(file);
            if (Date.now() > until) busy(file);
            pause(LOCK_POLL_MS);
        }
    }
    try { return work(); }
    finally { if (held) try { if (fs.readFileSync(file, 'utf8') === token) fs.rmSync(file, { force: true }); } catch { /* the next call reads it as stale */ } }
}
