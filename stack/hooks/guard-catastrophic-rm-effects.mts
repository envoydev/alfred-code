// What the rm guard reads from the outside: git, the links and folders on disk, the user's home and the project.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DEADLINE_MS, GIT_MAX_BUFFER, GIT_TIMEOUT_MS, TREE_BUFFER } from './guard-catastrophic-rm-constants.mts';
import type { GitRun, GitSafe, Payload } from './guard-catastrophic-rm-types.mts';
const require = createRequire(import.meta.url);

export const WINDOWS = process.platform === 'win32';
// The file systems that take a name in either case.
export const CASELESS = process.platform === 'darwin' || WINDOWS;

// Every git this guard runs: fsmonitor off, no optional locks (hook-prelude.mts gitSafe, audit 2026-10-20 H2) - the same two
// inline when the prelude is absent, since a protective read must not skip git or run a repository's own program.
const gitSafe = (() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe as GitSafe; } catch { return (((argv, opts = {}) => ['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } }]) as GitSafe); } })();
// git in the call's own directory, for a discard. argv, never a shell string: on win32 a quoted line runs through cmd.exe,
// where a single quote is a literal character. Its stderr is captured, or a folder that is no repository prints git's
// `fatal:` line to the user on a call that passes. LC_ALL=C: the dry runs are read by their English words.
export const gitIn = (cwd: string): GitRun => (argv) =>
    execFileSync(...gitSafe(argv, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } })).toString();

// One deadline for every git call of one judged command, the clearance under auto-run included.
let deadline = 0;
export const startDeadline = (): void => { deadline = Date.now() + DEADLINE_MS; };
export const deadlineAt = (): number => deadline;
// git for a worktree. It has no fallback for a missing prelude: it throws, and the worktree is not judged as clean.
export const gitAt = (cwd: string, maxBuffer = TREE_BUFFER): GitRun => (argv) =>
{
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('past the deadline');
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return execFileSync(...prelude.gitSafe(argv, { cwd, timeout: Math.min(left, GIT_TIMEOUT_MS), killSignal: 'SIGKILL', maxBuffer, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).toString();
};

export const onDisk = (file: string): boolean => fs.existsSync(file);
// Whether a path is a folder; null where nothing is there.
export const isFolder = (file: string): boolean | null => { try { return fs.statSync(file).isDirectory(); } catch { return null; } };
export const isLinked = (file: string): boolean => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };
// A linked worktree (or a submodule): its `.git` is a file.
export const isLinkedTree = (dir: string): boolean => { try { return fs.lstatSync(path.join(dir, '.git')).isFile(); } catch { return false; } };
// The real path of a file, or the path as it resolves where it is not on disk.
export const realOf = (file: string): string => { try { return fs.realpathSync.native(file); } catch { return path.resolve(file); } };
// The closest folder at or above a path that is on disk.
export const nearest = (file: string): string => { let at = file; while (path.dirname(at) !== at && !(fs.existsSync(at) && fs.statSync(at).isDirectory())) at = path.dirname(at); return at; };
export const homed = (word: string): string => (word === '~' || word.startsWith('~/') ? path.join(os.homedir(), word.slice(2)) : word);
// The target where it is a linked worktree, else the linked worktrees right under it, listed or not.
export function treesAt(dir: string): string[]
{
    if (isLinkedTree(dir)) return [dir];
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name)).filter(isLinkedTree); }
    catch { return []; }
}

// The three folders a delete may not name, as they are on disk; '' for one the call does not have.
export function placesOf(payload: Payload): { cwd: string, home: string, project: string }
{
    const real = (file: string | undefined): string => (file ? realOf(file) : '');
    return { cwd: real(typeof payload.cwd === 'string' ? payload.cwd : ''), home: real(os.homedir()), project: real(process.env.CLAUDE_PROJECT_DIR) };
}

// The worktrees of the repository a folder is in, the main one first; null where git does not say.
export function allIn(dir: string, known: Map<string, string[] | null>): string[] | null
{
    let found = known.get(dir);
    if (found === undefined)
    {
        try
        {
            const rows = gitAt(dir)(['worktree', 'list', '--porcelain']).split(/\r?\n/).filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length));
            // git always lists the main worktree: nothing at all is no answer.
            found = rows.length ? rows : null;
        }
        catch { found = null; }
        known.set(dir, found);
    }
    return found;
}
// The linked ones, never the main one.
export const listedIn = (dir: string, known: Map<string, string[] | null>): string[] | null => allIn(dir, known)?.slice(1) ?? null;

export const within = (target: string, dir: string): boolean => target === dir || target.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

// The hooks' own logs and session scratch under an ignored data root are no work, so an ignored row there is read file by
// file and those two folders are left out. Every other file there is work. Where it cannot be listed, the row stands.
export function dataFiles(dir: string, row: string): string[]
{
    try
    {
        const layout = require('./layout.mts') as typeof import('./layout.mts');
        const data = `${layout.dataRoot()}/`;
        if (!row.startsWith(data)) return [row];
        const scratch = [layout.statsPath(dir, []), layout.statePath(dir, 'sessions', '')];
        const walk = (rel: string): string[] =>
        {
            const file = path.resolve(dir, rel);
            if (scratch.some((folder) => within(file, folder))) return [];
            const stat = fs.lstatSync(file);
            if (stat.isSymbolicLink()) return [];
            return stat.isDirectory() ? fs.readdirSync(file).flatMap((name) => walk(`${rel}/${name}`)) : [rel];
        };
        return walk(row.replace(/\/$/, ''));
    }
    catch { return [row]; }
}
