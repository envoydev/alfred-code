// A WORKTREE REMOVED WITH UNCOMMITTED WORK: `git worktree remove --force` and `rm -r` of a linked worktree throw that
// work away as surely as a discard does. A worktree whose `git status --porcelain` lists anything, or gives no answer,
// asks; a clean one passes, ignored files and all. Under auto-run the run's own work goes (run-made.mts).
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { GitCall, GitRead, GitRun, Loss, Payload } from './guard-catastrophic-rm-types.mts';

const require = createRequire(import.meta.url);
const RECURSIVE_RE = /^(?:--recursive$|-[a-zA-Z]*[rR])/;
const UNREAD_ROW = 'git cannot say what this worktree holds';

// The folders an `rm -r` names: a trailing `/*` is its folder, another glob or an unexpanded word names none.
function removedByRm(read: GitRead, cwd: string): string[]
{
    const out: string[] = [];
    for (const cmd of read.parsed?.cmds ?? [])
    {
        for (const c of cmd.cands)
        {
            if (c.name !== 'rm' || !c.argv.some((w: string) => RECURSIVE_RE.test(w))) continue;
            for (let i = 0; i < c.argv.length; i++)
            {
                const word = c.argv[i] as string;
                if (word.startsWith('-')) continue;
                const at = (c.args[i] as { s: number }).s;
                const written = String(read.vars?.expand(word, at) ?? word).replace(/\/+\*?$/, '');
                if (written && !/[$`*?[\]{]/.test(written)) out.push(path.resolve(read.vars?.pwdAt(at) ?? cwd, written));
            }
        }
    }
    return out;
}
// A linked worktree (or a submodule): its `.git` is a file.
const isLinkedTree = (dir: string): boolean => { try { return fs.lstatSync(path.join(dir, '.git')).isFile(); } catch { return false; } };
// The folder where it is a linked worktree, else the linked worktrees right under it.
function treesAt(dir: string): string[]
{
    if (isLinkedTree(dir)) return [dir];
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name)).filter(isLinkedTree); }
    catch { return []; }
}

// What the command's removals would lose: one loss for each worktree that holds uncommitted work.
export function removalLosses(read: GitRead, argvOf: (call: GitCall) => string[], cwd: string, gitIn: (cwd: string) => GitRun): Loss[]
{
    const forced = read.calls.filter((call) => call.sub === 'worktree').flatMap((call) =>
    {
        const [verb, ...rest] = argvOf(call);
        if (verb !== 'remove' || !rest.some((w) => w === '--force' || /^-f+$/.test(w))) return [];
        return rest.filter((w) => !w.startsWith('-')).map((w) => path.resolve(read.callDir(call), w));
    });
    const losses: Loss[] = [];
    for (const dir of new Set([...forced, ...removedByRm(read, cwd).flatMap(treesAt)]))
    {
        if (!fs.existsSync(path.join(dir, '.git'))) continue;
        let rows: string[];
        try { rows = gitIn(dir)(['status', '--porcelain', '-z', '--untracked-files=normal']).split('\0').filter((field) => field.length > 3); }
        catch { rows = [UNREAD_ROW]; }
        if (rows.length) losses.push({ kind: 'tree', rows, named: true, cwd: dir });
    }
    return losses;
}

// Whether the removals lose only the run's own work. A module that is missing or broken passes nothing.
export function removalCleared(payload: Payload, losses: Loss[], single: boolean, gitIn: (cwd: string) => GitRun): boolean
{
    try { return (require('./run-made.mts') as typeof import('./run-made.mts')).runMadeDiscard(payload, losses, single, gitIn); }
    catch { return false; }
}
