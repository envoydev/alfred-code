// A WORKTREE REMOVED WITH UNCOMMITTED WORK: a forced `git worktree remove` and a recursive `rm` of a linked worktree throw
// that work away as surely as a discard does. A worktree whose `git status --porcelain` lists anything but an untracked
// link, or gives no answer, asks. So does one that holds, itself or in a submodule, an ignored file (a build folder
// ignored as a whole and a generated file aside) or a file git was told not to look at (skip-worktree,
// assume-unchanged): neither shows in the status. Under auto-run the run's own work goes (run-made.mts), never an
// ignored or hidden file. A `find` that deletes all it walks counts as a recursive `rm`. A glob takes a tree only where
// it can match it or a folder above it. A word with variables is judged by their values, each put into it (at most 50).
// An unquoted `for` word or call word is split at white space too, and a call's word is read from the call's folder and
// the `rm`'s. Where a value cannot be read, every linked worktree where the command lists them, else none for a word
// under a folder away from every worktree, else those whose own folder the word names, else those whose folder above the
// command names. A variable the command never fills names none. A removal by `xargs` or `find -exec` is not read, and
// neither is another repository's worktree deeper than one level under the target.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import path from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_OPENER_RE, EVERY_ENTRY_RE, FIND_NO_TEST_RE, FIND_OPTION_RE, FORCED_RE, LISTING_RE, NOT_AN_OPERAND_RE, PLAIN_VAR_RE, RECURSIVE_RE, SPECIAL_RE, UNJUDGED_RE, UNREADABLE_RE, UNREAD_ROW } from './guard-catastrophic-rm-constants.mts';
import { CASELESS, WINDOWS, allIn, deadlineAt, homed, isLinked, isLinkedTree, listedIn, nearest, onDisk, realOf, startDeadline, treesAt, within } from './guard-catastrophic-rm-effects.mts';
import { fill, foldersOf, outsideSubstitutions, readingOf } from './guard-catastrophic-rm-tree-words.mts';
import { workIn } from './guard-catastrophic-rm-tree-work.mts';
import type { GitCall, GitRead, Loss, Payload } from './guard-catastrophic-rm-types.mts';

const require = createRequire(import.meta.url);

// Whether a folder's name stands as a whole name in the command's text.
const stands = (name: string, command: string): boolean =>
    name !== '' && new RegExp(String.raw`(?<![\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\w-])`).test(command);

// The linked worktrees a word that is not all read may name, never the one the `rm` runs in. A command that lists the
// worktrees may name every one. Else their own folder's name in the `rm`'s word picks them out; with none, the folder
// above counts where it is not the repository itself and stands in `folders`, or the command moved the `rm` into it.
function namedIn(read: GitRead, own: string, folders: string, base: string, cwd: string, known: Map<string, string[] | null>): string[]
{
    const [main = '', ...linked] = allIn(base, known) ?? [];
    if (!linked.length || LISTING_RE.test(read.command)) return linked;
    const others = linked.filter((tree) => !within(realOf(base), realOf(tree)));
    const owned = others.filter((tree) => stands(path.basename(tree), own));
    if (owned.length) return owned;
    const above = (tree: string): string => realOf(path.dirname(tree));
    const moved = realOf(base) !== realOf(cwd);
    const inBase = (tree: string): boolean => moved && above(tree) === realOf(base) && above(tree) !== realOf(main);
    // the whole command is long, and each folder's name is looked for once in it
    const seen = readingOf(read).stands;
    const named = (name: string): boolean =>
    {
        if (folders !== read.command) return stands(name, folders);
        let found = seen.get(name);
        // the `-` of `${x:-.name}` is no part of the name
        if (found === undefined) seen.set(name, (found = stands(name, folders.replace(DEFAULT_OPENER_RE, ' '))));
        return found;
    };
    return others.filter((tree) => inBase(tree) || (above(tree) !== realOf(main) && named(path.basename(path.dirname(tree)))));
}
// Whether a glob, read from the folder before its first special character, can take the tree at `rel` below that folder:
// it matches the tree or a folder above it, or it names every entry of the tree. A pattern nobody can judge takes it.
function globTakes(rel: string, rest: string): boolean
{
    if (UNJUDGED_RE.test(rest)) return true;
    const fold = (text: string): string => (CASELESS ? text.toLowerCase() : text);
    const names = rel.split(path.sep).filter(Boolean);
    const parts = rest.split('/').filter(Boolean);
    const matches = (depth: number, count: number): boolean => path.posix.matchesGlob(fold(names.slice(0, depth).join('/')), fold(parts.slice(0, count).join('/')));
    try
    {
        if (names.some((_name, i) => matches(i + 1, parts.length))) return true;
        if (!EVERY_ENTRY_RE.test(parts.at(-1) ?? '')) return false;
        return names.length === 0 ? parts.length === 1 : parts.length > 1 && matches(names.length, parts.length - 1);
    }
    catch { return true; }
}

// The worktrees a path or a glob written from `base` takes away.
function pathTaken(written: string, base: string, known: Map<string, string[] | null>): string[]
{
    const word = WINDOWS ? homed(written).replace(/\\/g, '/') : homed(written);
    const special = word.search(SPECIAL_RE);
    // Where the folder before the first special character ends: the glob is read from there.
    const cut = special < 0 ? word.length : word.slice(0, special).search(/[^\\/]*$/);
    const target = path.resolve(base, word.slice(0, cut) || '.');
    // `rm` of a link takes the link alone.
    if (special < 0 && !/[\\/]$/.test(word) && isLinked(target)) return [];
    const under = realOf(target);
    const answers = [listedIn(base, known), listedIn(nearest(target), known)];
    const listed = answers.flatMap((trees) => trees ?? []).filter((tree) => within(realOf(tree), under));
    if (special < 0) return [...listed, ...treesAt(target)];
    // With no list, the worktrees right there are read from the folder itself.
    const found = answers.every((trees) => trees === null) ? treesAt(target).filter((tree) => within(realOf(tree), under)) : listed;
    return found.filter((tree) => globTakes(path.relative(under, realOf(tree)), word.slice(cut)));
}

// Whether every folder the word starts with is neither above nor inside a linked worktree's folder: it names none then.
function namesNone(read: GitRead, word: string, at: number, base: string, stood: boolean, known: Map<string, string[] | null>): boolean
{
    const linked = listedIn(base, known);
    if (!linked || LISTING_RE.test(read.command)) return false;
    const folders = foldersOf(read, word, at, at, 0);
    if (!folders) return false;
    const fold = (file: string): string => (CASELESS ? file.toLowerCase() : file);
    return folders.every((folder) =>
    {
        const home = homed(folder);
        if (SPECIAL_RE.test(home) || (!stood && !path.isAbsolute(home))) return false;
        const full = path.resolve(base, home);
        const near = nearest(full);
        const real = fold(path.join(realOf(near), path.relative(near, full)));
        return linked.every((tree) => { const own = fold(realOf(tree)); return !within(own, real) && !within(real, own); });
    });
}

// The worktrees one operand of a recursive `rm` takes away. A word with a variable is judged by its values, each as if
// it were written so. Where a value cannot be read, or the `rm` stands behind a `cd` to a folder nobody can read, only a
// worktree's name in the word itself picks it, else the folders the command names; a word under a folder away from
// every worktree names none.
function takenBy(read: GitRead, written: string, at: number, cwd: string, known: Map<string, string[] | null>, judged: Map<string, string[]>): string[]
{
    const stood = read.vars?.pwdAt(at);
    const base = stood ?? cwd;
    const trees = (word: string, from: string): string[] =>
    {
        const key = `${from}\0${word}`;
        let found = judged.get(key);
        if (!found) judged.set(key, (found = pathTaken(word, from, known)));
        return found;
    };
    if (!UNREADABLE_RE.test(written)) return trees(written, base);
    const filled = stood === null ? null : fill(read, written, at, 0);
    if (filled === null)
        return namesNone(read, written, at, base, stood !== null, known) ? [] : namedIn(read, outsideSubstitutions(written), read.command, base, cwd, known);
    return filled.flatMap((one) =>
    {
        const from = (word: string, there: string): string[] =>
        {
            if (one.whole) return word ? trees(word, there) : [];
            // a word of nothing but variables the command never fills names none
            const text = /[A-Za-z0-9]/.test(word.replace(PLAIN_VAR_RE, '')) ? word : '';
            return namedIn(read, text, text, there, cwd, known);
        };
        if (one.call === null) return from(one.text, base);
        // a call's word is read where the call stands, and where the `rm` stands: the body may have gone elsewhere
        const there = read.vars?.pwdAt(one.call);
        const called = there === null ? namedIn(read, one.text, read.command, base, cwd, known) : from(one.text, there ?? cwd);
        return there === base ? called : [...called, ...from(one.text, base)];
    });
}

// Which words of a `find` call are its start points, where it deletes everything it walks: `-delete` and no test. A call
// with any test is left alone. Null is such a call, an empty list one that walks the folder it runs in.
function findStarts(argv: string[], name: string): number[] | null
{
    let i = argv[0] === name ? 1 : 0;
    while (i < argv.length && FIND_OPTION_RE.test(argv[i] as string)) i++;
    const starts: number[] = [];
    for (; i < argv.length && !/^[-(!]/.test(argv[i] as string); i++) starts.push(i);
    const rest = argv.slice(i);
    if (!rest.includes('-delete')) return null;
    for (let at = 0; at < rest.length; at++)
    {
        if (/^-(?:min|max)depth$/.test(rest[at] as string)) at++;
        else if (!FIND_NO_TEST_RE.test(rest[at] as string)) return null;
    }
    return starts;
}

// The worktrees a recursive `rm`, or a `find` that deletes all it walks, takes.
function removedByRm(read: GitRead, cwd: string, known: Map<string, string[] | null>): string[]
{
    const out: string[] = [];
    const judged = new Map<string, string[]>();
    for (const cmd of read.parsed?.cmds ?? [])
    {
        for (const c of cmd.cands)
        {
            const found = c.name === 'find' ? findStarts(c.argv, c.name) : null;
            if (!found && (c.name !== 'rm' || !c.argv.some((w: string) => RECURSIVE_RE.test(w)))) continue;
            if (found && !found.length) for (const item of takenBy(read, '.', (c.args[0] as { s: number } | undefined)?.s ?? 0, cwd, known, judged)) out.push(item);
            for (let i = 0; i < c.argv.length; i++)
            {
                const word = c.argv[i] as string;
                if (found ? !found.includes(i) : NOT_AN_OPERAND_RE.test(word) || (i === 0 && word === c.name)) continue;
                const at = (c.args[i] as { s: number }).s;
                const written = String(read.vars?.expand(word, at) ?? word);
                if (written) for (const item of takenBy(read, written, at, cwd, known, judged)) out.push(item);
            }
        }
    }
    return out;
}

// The paths a `git worktree remove` word can be: itself, or its variables' values. Null is a word nobody can read, and
// none one that names no linked worktree.
function removedPaths(read: GitRead, word: string, written: string, at: number, base: string, known: Map<string, string[] | null>): string[] | null
{
    if (!UNREADABLE_RE.test(written)) return [word];
    const filled = fill(read, written, at, 0);
    if (filled?.every((one) => one.whole)) return filled.map((one) => one.text).filter(Boolean);
    return namesNone(read, written, at, base, read.vars?.pwdAt(at) !== null, known) ? [] : null;
}

// The worktrees a forced `git worktree remove` takes: the folder it names, else the one whose path ends in it. A bare
// name that fits no single one, a glob and a word nobody can read take any of the repository's, since the shell or git
// fills them; a path that is no worktree's takes none, as git finds none. `unread` is where git could not list them.
function removedByGit(read: GitRead, argvOf: (call: GitCall) => string[], known: Map<string, string[] | null>): { dirs: string[]; unread: string[] }
{
    const out = { dirs: [] as string[], unread: [] as string[] };
    for (const call of read.calls.filter((c) => c.sub === 'worktree'))
    {
        const [verb, ...rest] = argvOf(call);
        if (verb !== 'remove' || !rest.some((w) => FORCED_RE.test(w))) continue;
        const at = read.callDir(call);
        // `rest` is argv past the verb, so each of its words keeps its place as written
        const skipped = call.argv.length - rest.length;
        const words = rest.map((word, i) => ({ word, written: String(call.argv[skipped + i]) })).filter((one) => !one.word.startsWith('-'));
        for (const { word, written } of words.length ? words : [{ word: '$', written: '$' }])
        {
            const paths = removedPaths(read, word, written, call.at, at, known);
            for (const one of paths ?? [null])
            {
                const plain = one !== null && !SPECIAL_RE.test(one);
                const dir = path.resolve(at, homed(one ?? '.'));
                if (plain && isLinkedTree(dir)) { out.dirs.push(dir); continue; }
                const listed = listedIn(at, known);
                if (!listed) { out.unread.push(at); continue; }
                if (!plain) { for (const dir of listed) out.dirs.push(dir); continue; }
                // git also takes a worktree by the end of its path, where one alone ends in it.
                const end = `/${path.posix.normalize(one.replace(/\\/g, '/')).replace(/\/$/, '')}`;
                const fits = listed.filter((tree) => tree.replace(/\\/g, '/').endsWith(end));
                for (const dir of /[\\/]/.test(one) || fits.length === 1 ? fits : listed) out.dirs.push(dir);
            }
        }
    }
    return out;
}

// What the command's removals would lose: one loss for each worktree that holds uncommitted work.
export function removalLosses(read: GitRead, argvOf: (call: GitCall) => string[], cwd: string): Loss[]
{
    startDeadline();
    const known = new Map<string, string[] | null>();
    const git = removedByGit(read, argvOf, known);
    const losses: Loss[] = git.unread.map((dir) => ({ kind: 'tree', rows: [UNREAD_ROW], named: true, cwd: dir }));
    for (const dir of new Set([...git.dirs, ...removedByRm(read, cwd, known)].map(realOf)))
    {
        if (!onDisk(path.join(dir, '.git'))) continue;
        const rows = workIn(dir);
        if (rows.length) losses.push({ kind: 'tree', rows, named: true, cwd: dir });
    }
    return losses;
}

// Whether the removals lose only the run's own work. A module that is missing or broken passes nothing.
export function removalCleared(payload: Payload, losses: Loss[], single: boolean): boolean
{
    try { return (require('./run-made.mts') as typeof import('./run-made.mts')).runMadeDiscard(payload, losses, single, deadlineAt()); }
    catch { return false; }
}
