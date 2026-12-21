// variables-trust.mts - the one verdict on whether git tracks the project's variables.json. The cross-project guard asks it before it opens the
// folders of AllowWriteOutside, and status asks it to say why the key is ignored: one function, so they never disagree.
// Only an untracked file opens folders. A tracked file is a teammate's (a clone can carry any list), and an answer git did not give is no 'untracked'.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { SpawnSyncOptions } from 'node:child_process';
const require = createRequire(import.meta.url);

export type VariablesTrust = 'untracked' | 'tracked' | 'unknown' | 'norepo';
export interface TrustDeps { run?: (name: string, cwd: string) => number | null; hasGitEntry?: (from: string) => boolean }
const GIT_ASK_TIMEOUT_MS = 3000;
const GIT_ENTRY = '.git';
const GIT_VARIABLE = /^GIT_/i;
const ASK_ARGV = ['ls-files', '--error-unmatch', '--'];

const isEntry = (file: string): boolean => { try { fs.lstatSync(file); return true; } catch { return false; } };
// A `.git` entry (a folder, or the file a worktree or a submodule keeps) at `start` or above it, up to the filesystem root with no stop at the home folder.
function entryAtOrAbove(start: string): boolean
{
    for (let dir = start; ; dir = path.dirname(dir))
    {
        if (isEntry(path.join(dir, GIT_ENTRY))) return true;
        if (path.dirname(dir) === dir) return false;
    }
}
// The given path and, where it differs, the real one: git finds its repository from the real path, and a link can lead to another repository.
export function hasGitEntry(from: string): boolean
{
    const given = path.resolve(from);
    if (entryAtOrAbove(given)) return true;
    let real = given;
    try { real = fs.realpathSync.native(given); } catch { return false; }
    return real !== given && entryAtOrAbove(real);
}
// git's exit status for the file's name in its own folder, or null when it cannot run, times out or is stopped. No GIT_* variable steers it
// (as localGitStatus, mode-settings.mts), and the name is literal, since `*`, `?` and `[` are name characters here.
function askGit(name: string, cwd: string): number | null
{
    try
    {
        const { gitSafe } = require('./hook-prelude-review.mts') as typeof import('./hook-prelude-review.mts');
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_VARIABLE.test(key)));
        const options: SpawnSyncOptions = { cwd, stdio: 'ignore', timeout: GIT_ASK_TIMEOUT_MS, env: { ...env, GIT_LITERAL_PATHSPECS: '1' } };
        const result = (require('node:child_process') as typeof import('node:child_process')).spawnSync(...gitSafe([...ASK_ARGV, name], options));
        return result.error || result.status === null ? null : result.status;
    }
    catch { return null; }
}
export function variablesTrust(file: string, deps: TrustDeps = {}): VariablesTrust
{
    try
    {
        const real = fs.realpathSync.native(file);
        const status = (deps.run ?? askGit)(path.basename(real), path.dirname(real));
        if (status === 0) return 'tracked';
        if (status === 1) return 'untracked';
        const entry = deps.hasGitEntry ?? hasGitEntry;
        return entry(path.dirname(file)) || entry(path.dirname(real)) ? 'unknown' : 'norepo';
    }
    catch { return 'unknown'; }
}
