// Small helpers: git calls, time text, pruning and the pass stamps.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { safeList } from './host.mts';

export function git(cwd: string, args: string[]): string
{
    return rt.execCommand('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function tryGit(cwd: string, args: string[]): string
{
    try { return git(cwd, args); }
    catch { return ''; }
}

export function fmtMs(ms: number): string
{
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export function stamp(d = new Date())
{
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function prune(dir: string, keep: number): void
{
    const entries = safeList(dir).sort();
    for (const e of entries.slice(0, Math.max(0, entries.length - keep))) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
}

export function passedLegs(gateDir: string, sha: string): Set<string>
{
    try { return new Set(JSON.parse(fs.readFileSync(path.join(gateDir, 'pass', `${sha}.json`), 'utf8')).legs || []); }
    catch { return new Set(); }
}

export function readFile(file: string): string
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return ''; }
}
