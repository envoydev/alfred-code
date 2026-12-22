// variables-trust.mts - the one verdict on whether git tracks the project's variables.json. The cross-project guard asks it before it opens the
// folders of AllowWriteOutside, and status asks it to say why the key is ignored: one function, so they never disagree.
// Only an untracked file opens folders. A tracked file is a teammate's (a clone can carry any list), and an answer git did not give is no 'untracked'.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { spawnSync, SpawnSyncOptions } from 'node:child_process';
const require = createRequire(import.meta.url);

export type VariablesTrust = 'untracked' | 'tracked' | 'unknown' | 'norepo';
export interface TrustDeps { run?: (name: string, cwd: string) => number | null; hasGitEntry?: (from: string) => boolean; root?: string; spawn?: typeof spawnSync }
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
// git's exit status for the file's name from the folder it is asked in (askPlace), or null when it cannot run, times out or is stopped. No GIT_* variable steers it
// (as localGitStatus, mode-settings.mts), and the name is literal, since `*`, `?` and `[` are name characters here.
// git starts in the hook's own folder (the plugin's code, which the config guard protects) and is pointed at `dir` with -C: Windows searches a bare `git` in the child's
// own folder before PATH, so a git.exe in the project or its data folder would never be started (whole-branch review M2).
function askGit(name: string, dir: string, spawn?: typeof spawnSync): number | null
{
    try
    {
        const { gitSafe } = require('./hook-prelude-review.mts') as typeof import('./hook-prelude-review.mts');
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_VARIABLE.test(key)));
        const options: SpawnSyncOptions = { cwd: import.meta.dirname, stdio: 'ignore', timeout: GIT_ASK_TIMEOUT_MS, env: { ...env, GIT_LITERAL_PATHSPECS: '1' } };
        const run = spawn ?? (require('node:child_process') as typeof import('node:child_process')).spawnSync;
        const result = run(...gitSafe(['-C', dir, ...ASK_ARGV, name], options));
        return result.error || result.status === null ? null : result.status;
    }
    catch { return null; }
}
// Where git is asked from. A file inside the project root is asked from the root, by its path relative to it, so a repository the session makes in the data
// folder (`git init .alfred`) cannot hide the outer index's entry. A file outside the root, or a call with no root, is asked from the file's own folder.
function askPlace(file: string, real: string, root: string | undefined): { name: string; cwd: string }
{
    if (root)
    {
        let realRoot = root;
        try { realRoot = fs.realpathSync.native(root); } catch { /* the root as given */ }
        for (const [top, inner] of [[root, path.resolve(file)], [realRoot, real]] as const)
        {
            const rel = path.relative(top, inner);
            if (rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) return { name: rel.split(path.sep).join('/'), cwd: top };
        }
    }
    return { name: path.basename(real), cwd: path.dirname(real) };
}
const isLink = (target: string): boolean => { try { return fs.lstatSync(target).isSymbolicLink(); } catch { return false; } };
// A link (a symbolic link, or a junction where lstat reports one) at the file, or at a folder between the root and the file: git tracks the link, not what it leads to, so
// its answer says nothing about the content the reader opens. The file is judged on its own; the folders only where it lies inside the root.
function linkOnTheWay(file: string, root: string | undefined): boolean
{
    const given = path.resolve(file);
    if (isLink(given)) return true;
    if (!root) return false;
    const top = path.resolve(root);
    if (path.relative(top, given).startsWith('..') || path.relative(top, given) === '') return false;
    for (let dir = path.dirname(given); dir !== top && path.dirname(dir) !== dir; dir = path.dirname(dir)) if (isLink(dir)) return true;
    return false;
}
export function variablesTrust(file: string, deps: TrustDeps = {}): VariablesTrust
{
    try
    {
        if (linkOnTheWay(file, deps.root)) return 'unknown';
        const real = fs.realpathSync.native(file);
        const place = askPlace(file, real, deps.root);
        const status = (deps.run ?? ((name: string, dir: string) => askGit(name, dir, deps.spawn)))(place.name, place.cwd);
        if (status === 0) return 'tracked';
        if (status === 1) return 'untracked';
        const entry = deps.hasGitEntry ?? hasGitEntry;
        return entry(path.dirname(file)) || entry(path.dirname(real)) ? 'unknown' : 'norepo';
    }
    catch { return 'unknown'; }
}
