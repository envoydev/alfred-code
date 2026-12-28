// variables-trust.mts - the one verdict on whether git tracks the project's variables.json. The cross-project guard asks it before it opens the
// folders of AllowWriteOutside, and status asks it to say why the key is ignored: one function, so they never disagree.
// Only an untracked file opens folders. A tracked file is a teammate's (a clone can carry any list), and an answer git did not give is no 'untracked'.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { spawnSync, SpawnSyncOptions } from 'node:child_process';
const require = createRequire(import.meta.url);

export type VariablesTrust = 'untracked' | 'tracked' | 'unknown' | 'norepo';
interface TrustDeps { run?: (name: string, cwd: string) => number | null; hasGitEntry?: (from: string) => boolean; root?: string; spawn?: typeof spawnSync; lstat?: (entry: string) => unknown }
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
// git's exit status for the file's name from a folder it is asked in (askPlaces), or null when it cannot run, times out or is stopped. No GIT_* variable steers it
// (as localGitStatus, mode-settings.mts), and the name is literal, since `*`, `?` and `[` are name characters here.
// git starts in the hook's own folder (the plugin's code, which the config guard protects) and is pointed at `dir` with -C: Windows searches a bare `git` in the child's
// own folder before PATH, so a git.exe in the project or its data folder would never be started (whole-branch review M2).
function askGit(name: string, dir: string, timeout: number, spawn?: typeof spawnSync): number | null
{
    try
    {
        const { gitSafe } = require('./hook-prelude-git.mts') as typeof import('./hook-prelude-git.mts');
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_VARIABLE.test(key)));
        const options: SpawnSyncOptions = { cwd: import.meta.dirname, stdio: 'ignore', timeout, env: { ...env, GIT_LITERAL_PATHSPECS: '1' } };
        const run = spawn ?? (require('node:child_process') as typeof import('node:child_process')).spawnSync;
        const result = run(...gitSafe(['-C', dir, ...ASK_ARGV, name], options));
        return result.error || result.status === null ? null : result.status;
    }
    catch { return null; }
}
// Where git is asked from: the file's own folder, and every folder above it that holds a `.git` entry, each with the file's path relative to it. One repository alone
// is not enough: an outer one answers 1 for a path inside a submodule or a nested clone, and a `git init` below (the data folder, or a folder on the way) hides the
// outer index's entry. Null where a `.git` lookup fails with anything but 'not there': a repository may stand there.
const NO_ENTRY = ['ENOENT', 'ENOTDIR'];
function askPlaces(real: string, lstat: (entry: string) => unknown): Array<{ name: string; cwd: string }> | null
{
    const own = path.dirname(real);
    const folders = new Set([own]);
    for (let dir = own; ; dir = path.dirname(dir))
    {
        try { lstat(path.join(dir, GIT_ENTRY)); folders.add(dir); }
        catch (error) { if (!NO_ENTRY.includes((error as NodeJS.ErrnoException).code ?? '')) return null; }
        if (path.dirname(dir) === dir) break;
    }
    return [...folders].map((cwd) => ({ name: path.relative(cwd, real).split(path.sep).join('/'), cwd }));
}
const isLink = (target: string): boolean => { try { return fs.lstatSync(target).isSymbolicLink(); } catch { return false; } };
// A link (a symbolic link, or a junction where lstat reports one) at the file, or at a folder between the root and the file: git tracks the link, not what it leads to, so
// its answer says nothing about the content the reader opens. The file and its data folder are always judged, since a sub-folder session holds them outside its root;
// the folders above the data folder only where the file lies inside the root. A data folder lstat cannot read throws, which the caller reads as 'unknown'.
function linkOnTheWay(file: string, root: string | undefined): boolean
{
    const given = path.resolve(file);
    if (isLink(given) || fs.lstatSync(path.dirname(given)).isSymbolicLink()) return true;
    if (!root) return false;
    const top = path.resolve(root);
    const rel = path.relative(top, given);
    // No `path.isAbsolute(rel)` here, unlike the other readers: returning early means fewer folders read for a link, so a file
    // on another Windows drive takes the walk below, up to that drive's root.
    if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`)) return false;
    for (let dir = path.dirname(given); dir !== top && path.dirname(dir) !== dir; dir = path.dirname(dir)) if (isLink(dir)) return true;
    return false;
}
export function variablesTrust(file: string, deps: TrustDeps = {}): VariablesTrust
{
    try
    {
        if (linkOnTheWay(file, deps.root)) return 'unknown';
        const real = fs.realpathSync.native(file);
        const places = askPlaces(real, deps.lstat ?? fs.lstatSync);
        if (places === null) return 'unknown';
        // One bound for the whole check: a call gets what is left of it, and a place with nothing left is not asked and gives no answer.
        const deadline = Date.now() + GIT_ASK_TIMEOUT_MS;
        const run = deps.run ?? ((name: string, dir: string) => { const left = deadline - Date.now(); return left > 0 ? askGit(name, dir, left, deps.spawn) : null; });
        let answered = true;
        for (const place of places)
        {
            const status = run(place.name, place.cwd);
            if (status === 0) return 'tracked';
            if (status !== 1) answered = false;
        }
        if (answered) return 'untracked';
        const entry = deps.hasGitEntry ?? hasGitEntry;
        return entry(path.dirname(file)) || entry(path.dirname(real)) ? 'unknown' : 'norepo';
    }
    catch { return 'unknown'; }
}
