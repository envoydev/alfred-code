// A WORKTREE REMOVED WITH UNCOMMITTED WORK: a forced `git worktree remove` and a recursive `rm` of a linked worktree throw
// that work away as surely as a discard does. A worktree whose `git status --porcelain` lists anything but an untracked
// link, or gives no answer, asks; a clean one passes, ignored files and all. Under auto-run the run's own work goes
// (run-made.mts). An `rm` of a word nobody can read judges the linked worktrees whose folder, or folder above, the
// command names. A removal by `xargs` or `find -exec` names no folder here and is not read, and neither is another
// repository's worktree deeper than one level under the target.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { GitCall, GitRead, GitRun, Loss, Payload } from './guard-catastrophic-rm-types.mts';

const require = createRequire(import.meta.url);
// git takes any prefix of a long option.
const FORCE_RE = /^(?:-f+|--f(?:o(?:r(?:ce?)?)?)?)$/;
const RECURSIVE_RE = /^(?:--r(?:e(?:c(?:u(?:r(?:s(?:i(?:ve?)?)?)?)?)?)?)?$|-[a-zA-Z]*[rR])/;
// A word the shell only fills at run time, and one that names several paths.
const UNREADABLE_RE = /[$`]/;
const SPECIAL_RE = /[*?[{]/;
const NOT_AN_OPERAND_RE = /^(?:-.*|\{\}|\+|;|\\;)$/;
const UNREAD_ROW = 'git cannot say what this worktree holds';
const DEADLINE_MS = 10000;
const CALL_MS = 5000;
const MAX_BUFFER = 8 * 1024 * 1024;

// One deadline for every git call of one judged command, the clearance under auto-run included.
let deadline = 0;
const gitAt = (cwd: string): GitRun => (argv) =>
{
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('past the deadline');
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return execFileSync(...prelude.gitSafe(argv, { cwd, timeout: Math.min(left, CALL_MS), killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).toString();
};

const isLinked = (file: string): boolean => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };
// A linked worktree (or a submodule): its `.git` is a file.
const isLinkedTree = (dir: string): boolean => { try { return fs.lstatSync(path.join(dir, '.git')).isFile(); } catch { return false; } };
const realOf = (file: string): string => { try { return fs.realpathSync.native(file); } catch { return path.resolve(file); } };
const within = (target: string, dir: string): boolean => target === dir || target.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const nearest = (file: string): string => { let at = file; while (path.dirname(at) !== at && !(fs.existsSync(at) && fs.statSync(at).isDirectory())) at = path.dirname(at); return at; };
const homed = (word: string): string => (word === '~' || word.startsWith('~/') ? path.join(os.homedir(), word.slice(2)) : word);

// The worktrees of the repository a folder is in, the main one first; null where git does not say.
function allIn(dir: string, known: Map<string, string[] | null>): string[] | null
{
    let found = known.get(dir);
    if (found === undefined)
    {
        try { found = gitAt(dir)(['worktree', 'list', '--porcelain']).split(/\r?\n/).filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length)); }
        catch { found = null; }
        known.set(dir, found);
    }
    return found;
}
// The linked ones, never the main one.
const listedIn = (dir: string, known: Map<string, string[] | null>): string[] | null => allIn(dir, known)?.slice(1) ?? null;

// Whether a folder's name stands as a whole name in the command's text.
const stands = (name: string, command: string): boolean =>
    name !== '' && new RegExp(String.raw`(?<![\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\w-])`).test(command);
// The linked worktrees a word nobody can read may name: by their own folder, or by the folder above where that is not
// the repository itself.
function namedIn(base: string, known: Map<string, string[] | null>, command: string): string[]
{
    const [main = '', ...linked] = allIn(base, known) ?? [];
    return linked.filter((tree) => stands(path.basename(tree), command)
        || (realOf(path.dirname(tree)) !== realOf(main) && stands(path.basename(path.dirname(tree)), command)));
}
// The target where it is a linked worktree, else the linked worktrees right under it, listed or not.
function treesAt(dir: string): string[]
{
    if (isLinkedTree(dir)) return [dir];
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name)).filter(isLinkedTree); }
    catch { return []; }
}

// The worktrees one operand of a recursive `rm` takes away.
function takenBy(written: string, base: string, known: Map<string, string[] | null>, command: string): string[]
{
    if (UNREADABLE_RE.test(written)) return namedIn(base, known, command);
    const word = homed(written);
    const special = word.search(SPECIAL_RE);
    const plain = special < 0 ? word : word.slice(0, special);
    const target = path.resolve(base, special < 0 || /[\\/]$/.test(plain) ? plain || '.' : path.dirname(plain));
    // `rm` of a link takes the link alone.
    if (special < 0 && !/[\\/]$/.test(word) && isLinked(target)) return [];
    const under = realOf(target);
    const listed = [...listedIn(base, known) ?? [], ...listedIn(nearest(target), known) ?? []];
    return [...listed.filter((tree) => within(realOf(tree), under)), ...(special < 0 ? treesAt(target) : [])];
}

function removedByRm(read: GitRead, cwd: string, known: Map<string, string[] | null>): string[]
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
                if (NOT_AN_OPERAND_RE.test(word) || (i === 0 && word === c.name)) continue;
                const at = (c.args[i] as { s: number }).s;
                const written = String(read.vars?.expand(word, at) ?? word);
                if (written) out.push(...takenBy(written, read.vars?.pwdAt(at) ?? cwd, known, read.command));
            }
        }
    }
    return out;
}

// The worktrees a forced `git worktree remove` takes: the folder it names, else any of the repository's, since git also
// takes a name and the shell fills a variable or a glob. `unread` is where git could not list them.
function removedByGit(read: GitRead, argvOf: (call: GitCall) => string[], known: Map<string, string[] | null>): { dirs: string[]; unread: string[] }
{
    const out = { dirs: [] as string[], unread: [] as string[] };
    for (const call of read.calls.filter((c) => c.sub === 'worktree'))
    {
        const [verb, ...rest] = argvOf(call);
        if (verb !== 'remove' || !rest.some((w) => FORCE_RE.test(w))) continue;
        const at = read.callDir(call);
        const words = rest.filter((w) => !w.startsWith('-'));
        for (const word of words.length ? words : ['$'])
        {
            const dir = path.resolve(at, homed(word));
            if (!UNREADABLE_RE.test(word) && !SPECIAL_RE.test(word) && isLinkedTree(dir)) { out.dirs.push(dir); continue; }
            const listed = listedIn(at, known);
            if (listed) out.dirs.push(...listed);
            else out.unread.push(at);
        }
    }
    return out;
}

// The rows of one worktree that are work: an untracked link holds none.
function workIn(dir: string): string[]
{
    try
    {
        return gitAt(dir)(['status', '--porcelain', '-z', '--untracked-files=normal']).split('\0')
            .filter((row) => row.length > 3 && !(row.startsWith('?? ') && isLinked(path.join(dir, row.slice(3).replace(/\/$/, '')))));
    }
    catch { return [UNREAD_ROW]; }
}

// What the command's removals would lose: one loss for each worktree that holds uncommitted work.
export function removalLosses(read: GitRead, argvOf: (call: GitCall) => string[], cwd: string): Loss[]
{
    deadline = Date.now() + DEADLINE_MS;
    const known = new Map<string, string[] | null>();
    const git = removedByGit(read, argvOf, known);
    const losses: Loss[] = git.unread.map((dir) => ({ kind: 'tree', rows: [UNREAD_ROW], named: true, cwd: dir }));
    for (const dir of new Set([...git.dirs, ...removedByRm(read, cwd, known)].map(realOf)))
    {
        if (!fs.existsSync(path.join(dir, '.git'))) continue;
        const rows = workIn(dir);
        if (rows.length) losses.push({ kind: 'tree', rows, named: true, cwd: dir });
    }
    return losses;
}

// Whether the removals lose only the run's own work. A module that is missing or broken passes nothing.
export function removalCleared(payload: Payload, losses: Loss[], single: boolean): boolean
{
    try { return (require('./run-made.mts') as typeof import('./run-made.mts')).runMadeDiscard(payload, losses, single, deadline); }
    catch { return false; }
}
