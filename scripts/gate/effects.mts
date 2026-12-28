// The gate's own machine: git, the pass stamps, the logs and the one-gate-per-machine lock. What the gate asks of the Windows VM
// stands in vm-effects.mts, and the three legs in leg-effects.mts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { namesIn, readTextOrEmpty } from '../core/disk-reads.mts';
import { RESULT } from '../gate-leg.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { KEEP_PASS_STAMPS, LOG_TAIL_LINES } from './constants.mts';
import type { Env } from './types.mts';

export function git(cwd: string, args: string[]): string
{
    return rt.execCommand('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function tryGit(cwd: string, args: string[]): string
{
    try { return git(cwd, args); }
    catch { return ''; }
}

// Keeps the last `keep` entries of a folder, by name or - `byTime` - by when each was last written.
export function prune(dir: string, keep: number, { byTime = false }: { byTime?: boolean } = {}): void
{
    const names = namesIn(dir).sort();
    if (byTime)
    {
        const writtenAt = new Map(names.map((name) => [name, fs.statSync(path.join(dir, name)).mtimeMs]));
        names.sort((a, b) => (writtenAt.get(a) ?? 0) - (writtenAt.get(b) ?? 0));
    }
    for (const name of names.slice(0, Math.max(0, names.length - keep))) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
}

export function passedLegs(gateDir: string, sha: string): Set<string>
{
    try { return new Set(JSON.parse(fs.readFileSync(path.join(gateDir, 'pass', `${sha}.json`), 'utf8')).legs || []); }
    catch { return new Set(); }
}

// The end of a leg's log, its RESULT line left out.
export function tail(file: string, lines = LOG_TAIL_LINES): string
{
    return readTextOrEmpty(file).split(/\r?\n/).filter((line) => !line.startsWith(RESULT)).slice(-lines - 1).join('\n');
}

export function writeStamp(gateDir: string, sha: string, branch: string, legs: string[]): void
{
    const passDir = path.join(gateDir, 'pass');
    fs.mkdirSync(passDir, { recursive: true });
    const passed = [...new Set([...passedLegs(gateDir, sha), ...legs])];
    fs.writeFileSync(path.join(passDir, `${sha}.json`), JSON.stringify({ legs: passed, branch, at: new Date().toISOString() }) + '\n');
    prune(passDir, KEEP_PASS_STAMPS, { byTime: true });
}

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
            const [pid, owner] = readTextOrEmpty(path.join(lock, 'pid')).split('\n');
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
