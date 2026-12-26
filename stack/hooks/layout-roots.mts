// layout-roots.mts - where a folder belongs: the session's root, the git top level, a linked worktree's main checkout and the project that
// holds the install. Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports every name.
import fs, { type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLIMB_MAX } from './layout-constants.mts';
import type { Env } from './layout-types.mts';

// THE PROJECT A FOLDER BELONGS TO (moved here from the retired memory engine, 2026-10-24). The launch directory of a
// command or a seat's Bash, bounded the way hook-prelude's set-up gate reads a folder: the checkout is the git top level
// (gitTopOf), or the nearest folder between the start and that top level holding the install record; with no git it is
// the start alone. Nothing above the checkout's top level is read - a record planted in a shared ancestor would redirect
// the state (T1). A home directory is never passed: its .claude/ is the account dir.
//   checkout  the folder the session works in.
//   project   the install the checkout belongs to - in a linked worktree the main checkout whenever that one holds a record,
//             so a seat in a worktree writes the state the main session and the next seat read.
const INSTALL_RECORDS = [['alfred-code.stamp'], ['hooks', 'docs.js']];
export const holdsRecord = (dir: string): boolean => INSTALL_RECORDS.some((r) => fs.existsSync(path.join(dir, '.claude', ...r)));
// THE SESSION'S ROOT, the cross-project guard's (the config guard keeps `CLAUDE_PROJECT_DIR || cwd` and also watches this root's files in settingsAt): CLAUDE_PROJECT_DIR, which the harness
// sets for every hook; else the nearest folder at or above `cwd` holding a `.git` entry, since `cwd` may be a sub-folder the session moved into; else `cwd` itself.
// The climb stops at the home folder, as gitTopOf's does: a `.git` in the home (a dotfiles repository) makes no project of every folder under it, and a home is never a root.
export function sessionRoot(cwd: string, env: Env = process.env): string
{
    if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
    const home = dirKey(os.homedir());
    let dir = path.resolve(cwd);
    for (let level = 0; level < CLIMB_MAX; level++)
    {
        if (dirKey(dir) === home) break;
        if (fs.existsSync(path.join(dir, '.git'))) return dir;
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return cwd;
}
export function realpathOrSelf(p: string): string
{
    try { return fs.realpathSync.native(p); } catch { /* not there */ }
    try { return fs.realpathSync(p); } catch { /* not there */ }
    // Not created yet: its deepest existing folder resolved natively, the rest re-attached (an 8.3 parent kept short
    // while its project resolved long - 2.1.7, the windows-2025 job).
    const abs = path.resolve(p);
    const rest: string[] = [];
    for (let dir = abs; ;)
    {
        const up = path.dirname(dir);
        if (up === dir) return abs;
        rest.unshift(path.basename(dir));
        dir = up;
        try { return path.join(fs.realpathSync.native(dir), ...rest); } catch { /* keep climbing */ }
    }
}
// The form two directory spellings are compared in: folded on Windows, where names are case-insensitive.
export const dirKey = (p: string): string => { const r = realpathOrSelf(p); return path.sep === '\\' ? r.toLowerCase() : r; };
// The main checkout of a linked worktree (a `.git` FILE naming `<main>/.git/worktrees/<n>`), read from the files alone.
export function worktreeMain(top: string): string | null
{
    try
    {
        // A `.git` folder is a main checkout: no read (a hook start pays for the throw).
        if (!fs.statSync(path.join(top, '.git'), { throwIfNoEntry: false })?.isFile()) return null;
        const line = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(path.join(top, '.git'), 'utf8'));
        if (!line) return null;
        const gitdir = path.resolve(top, (line[1] as string));
        let common: string | null = null;
        try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); }
        catch { if (path.basename(path.dirname(gitdir)) === 'worktrees') common = path.dirname(path.dirname(gitdir)); }
        return common && path.basename(common) === '.git' ? path.dirname(common) : null;
    }
    catch { return null; }
}
// The checkout's git top level: the first folder at or above `from` holding a `.git`, '' when a home or '/' comes first.
// A `.git` another user owns is no repository (git(1) SECURITY, safe.directory). `uid` is null where the platform has none.
const ownUid = () => (typeof process.getuid === 'function' ? process.getuid() : null);
export function gitTopOf(from: string, { home = os.homedir(), uid = ownUid() }: { home?: string | undefined, uid?: number | null | undefined } = {}): string
{
    const homeKey = dirKey(home);
    for (let at = from; ;)
    {
        if (dirKey(at) === homeKey) return '';
        let git: Stats | null = null;
        try { git = fs.statSync(path.join(at, '.git'), { throwIfNoEntry: false }) || null; } catch { /* not this level */ }
        if (git) return uid === null || git.uid === uid ? at : '';
        const up = path.dirname(at);
        if (up === at) return '';
        at = up;
    }
}
export function projectRootOf(start: string | undefined, { home = os.homedir() }: { home?: string | undefined } = {}): { checkout: string, project: string }
{
    const from = path.resolve(start || process.cwd());
    const top = gitTopOf(from, { home });
    if (!top) return { checkout: from, project: from };
    let checkout = top;
    for (let at = from; at !== top; at = path.dirname(at)) if (holdsRecord(at)) { checkout = at; break; }
    const main = worktreeMain(top);
    if (main) for (const at of [path.join(main, path.relative(top, checkout)), main]) if (holdsRecord(at)) return { checkout, project: at };
    return { checkout, project: checkout };
}
