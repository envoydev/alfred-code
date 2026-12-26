// guard-protected-force-push-git.mts - the outside world of guard-protected-force-push-command.mts: the shared shell reader, git and the checkouts on disk.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { GIT_TIMEOUT_MS, PARENTS_MAX } from './guard-protected-force-push-constants.mts';
import type { GitOptions, RepoReads, ShellWrites } from './guard-protected-force-push-types.mts';
const require = createRequire(import.meta.url);

// Every git this guard runs: fsmonitor off, no optional locks (hook-prelude.mts gitSafe, audit 2026-10-20 H2) - the same two
// inline when the prelude is absent, since a protective read must not skip git or run a repository's own program.
const gitSafe: (argv: string[], opts?: Partial<GitOptions>) => [string, string[], GitOptions] = (() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe as (argv: string[], opts?: Partial<GitOptions>) => [string, string[], GitOptions]; } catch { return (argv: string[], opts: Partial<GitOptions> = {}) => (['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } }] as unknown as [string, string[], GitOptions]); } })();

// The reader every git guard shares; never a second, weaker reader here - without it the command file asks about the
// command (askUnread).
export let shellWrites: ShellWrites | null = null;
try { shellWrites = require('./shell-writes.mts') as unknown as ShellWrites; } catch { /* askUnread, once the command is read */ }
// an empty copy loads with nothing in it
if (typeof (shellWrites as { gitText?: unknown } | null)?.gitText !== 'function') shellWrites = null;

function readCurrentBranch(cwd: string): string | null
{
    try
    {
        // git's stderr stays out of the hook's: on an unborn repo it printed `fatal: ambiguous argument 'HEAD'` (audit 2026-10-08).
        return execFileSync(...gitSafe(['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
    }
    catch
    {
        return null; // not a repo / detached / git missing -> caller fails open
    }
}

// The remote's DEFAULT branch is protected too (audit 2026-10-20, the hooks track's minor list: a repository whose
// default is `trunk` or `production` had it force-pushed unguarded). Read from the remote-tracking HEAD git keeps
// (`refs/remotes/<remote>/HEAD`, set by clone or `git remote set-head`), no network; asked only of a force or a delete.
function readRemoteDefault(cwd: string, remote?: string): string | null | undefined
{
    try
    {
        const ref = execFileSync(...gitSafe(['-C', cwd, 'symbolic-ref', '--quiet', `refs/remotes/${remote || 'origin'}/HEAD`], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
        const m = /^refs\/remotes\/[^/]+\/(.+)$/.exec(ref);
        return m ? m[1] : null;
    }
    catch
    {
        return null;
    }
}

// A word git would check out as a branch: a local one, or a remote-tracking one it would create the local branch from.
// A git that cannot answer reads as no branch, so the push keeps the branch it had - the stricter reading.
function readNamesBranch(cwd: string, name: string): boolean
{
    try
    {
        return execFileSync(...gitSafe(['-C', cwd, 'for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/${name}`, `refs/remotes/*/${name}`],
            { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== '';
    }
    catch
    {
        return false;
    }
}

function readPreviousBranch(cwd: string): string | null
{
    try
    {
        return execFileSync(...gitSafe(['-C', cwd, 'rev-parse', '--abbrev-ref', '@{-1}'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] })).trim() || null;
    }
    catch
    {
        return null;
    }
}

// One HEAD per checkout: the nearest folder holding `.git` (a linked worktree's `.git` file is its own checkout).
function checkoutOf(dir: string): string
{
    let d = dir;
    for (let i = 0; i < PARENTS_MAX; i++)
    {
        if (fs.existsSync(path.join(d, '.git')))
        {
            return d;
        }
        const up = path.dirname(d);
        if (up === d)
        {
            break;
        }
        d = up;
    }

    return dir;
}

// The memos live in this shared part, which a run's later import of the command file does not reload: each run empties them first.
const memos: Map<string, unknown>[] = [];
export const resetAsked = (): void => { for (const m of memos) m.clear(); };
// Every git these helpers run is asked once per directory and name in a run (review 18, F3: each push replayed every
// earlier checkout and spawned a git for each - 8.5 s for 40 chained branch pushes)
const askedOnce = <Args extends unknown[], Result>(fn: (...args: Args) => Result): ((...args: Args) => Result) =>
{
    const seen = new Map<string, { value: Result }>();
    memos.push(seen);
    return (...args) =>
    {
        const key = args.map(String).join('\0');
        let hit = seen.get(key);
        if (!hit)
        {
            hit = { value: fn(...args) };
            seen.set(key, hit);
        }
        return hit.value;
    };
};
/** What the judge reads of the checkouts. */
export const repoReads: RepoReads = {
    namesBranch: askedOnce(readNamesBranch),
    currentBranch: askedOnce(readCurrentBranch),
    previousBranch: askedOnce(readPreviousBranch),
    remoteDefault: askedOnce(readRemoteDefault),
    checkoutOf,
};
