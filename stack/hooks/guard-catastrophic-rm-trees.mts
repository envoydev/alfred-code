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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { AssignEvent } from './shell-writes.mts';
import type { GitCall, GitRead, GitRun, Loss, Payload } from './guard-catastrophic-rm-types.mts';

const require = createRequire(import.meta.url);
// git takes any prefix of a long option.
const FORCE_RE = /^(?:-f+|--f(?:o(?:r(?:ce?)?)?)?)$/;
const RECURSIVE_RE = /^(?:--r(?:e(?:c(?:u(?:r(?:s(?:i(?:ve?)?)?)?)?)?)?)?$|-[a-zA-Z]*[rR])/;
// A word the shell only fills at run time, and one that names several paths.
const UNREADABLE_RE = /[$`]/;
const SPECIAL_RE = /[*?[{]/;
const NOT_AN_OPERAND_RE = /^(?:-.*|\{\}|\+|;|\\;)$/;
// What a glob matcher may read wrong: a negated class, an extended glob, an escape and a step up out of the folder.
const UNJUDGED_RE = /\[[!^]|[()\\]|(?:^|\/)\.\.(?:\/|$)/;
// A last part that names every entry of its folder: `*`, `.*`, `{*,.*}`.
const EVERY_ENTRY_RE = /^(?:\*+|\.\*|\{[*?.,]+\})$/;
const LISTING_RE = /\bworktree[ \t]+list\b/;
// A value that is one `mktemp` call and nothing else.
const MKTEMP_RE = /^("?)(?:\$\(\s*mktemp(?:\s[^()`$;&|<>\\\n'"]*)?\)|`\s*mktemp(?:\s[^()`$;&|<>\\\n'"]*)?`)\1$/;
// `-u` and `--dry-run` make nothing: the answer may be a folder that is already there.
const MAKES_NOTHING_RE = /\s(?:-[a-zA-Z]*u|--dr[a-z-]*)/;
// The variables that can be put into a word: `$x`, `${x}`, `${x[..]}`, `${x:?..}`, and `${x:-default}`, whose default
// is a value too. Any other operator leaves a `$` behind, and the word cannot be read.
const USE_RE = /\$(?:\{([A-Za-z_]\w*|[0-9@*])(?:\[[^\]}]*\]|:?[-=]([^}$`]*)|:?\?[^}]*)?\}|([A-Za-z_]\w*|[0-9@*]))/g;
const PLAIN_VAR_RE = /\$\{(?:[A-Za-z_]\w*|[0-9@*])(?:\[[^\]}]*\])?(?::?\?[^}]*)?\}|\$(?:[A-Za-z_]\w*|[0-9@*])/g;
const POSITIONAL_RE = /^(?:[0-9@*]|args)$/;
// A pipeline or the shell fills these with no word of the command.
const SHELL_FILLED_RE = /^(?:_|PSItem|input)$/i;
// What hands a script positionals no call shows: `set` with words, `shift`, and a shell given a script and arguments.
const SETS_POSITIONALS_RE = /(?:^|[;&|({\n])[ \t]*(?:shift(?![\w-])|set[ \t]+(?:[-+][A-Za-z]+[ \t]+)*--|set[ \t]+(?![-+])[^\s;&|#<>])/;
const INLINE_SHELL_RE = /(?<![\w.-])(?:ba|z|da|k)?sh(?:\.exe)?[ \t]+(?:-[\w-]+[ \t]+)*?-[A-Za-z]*[cs](?![\w-])/;
const DEFAULT_OPENER_RE = /\$\{\w+:?[-=]/g;
// One word of a `for` list as written, quotes and all.
const RAW_WORD_RE = /(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\])+/g;
// A variable a word starts with, a `..` step, and what a shell fills with digits or a flag.
const HEAD_USE_RE = /^\$(?:\{([A-Za-z_]\w*|[1-9@*])\}|([A-Za-z_]\w*|[1-9@*]))/;
const UP_RE = /(?<![\w.-])\.\.(?![\w.-])/;
const SPECIAL_VAR_RE = /\$[$?!#]/g;
const SUBSTITUTION_RE = /\$\(|`/;
// Past this many variables, or values of them, a word cannot be read; past this depth neither.
const WORDS_MAX = 50;
const DEPTH_MAX = 20;
// The file systems that take a name in either case.
const CASELESS = process.platform === 'darwin' || process.platform === 'win32';
const UNREAD_ROW = 'git cannot say what this worktree holds';
// What a tool makes again. The one list: a dependency or build output folder, skipped only where git ignores that folder
// as a whole (its row ends in '/'), and a generated file by its ending. `bin/` is not one: people keep scripts there.
const REBUILT_DIR_RE = /(?:^|\/)(?:node_modules|dist|build|out|obj|target|coverage|TestResults|\.angular|\.next|\.nuxt|\.cache|\.turbo|\.vite|\.gradle|\.nuget|__pycache__|\.pytest_cache|\.venv|venv)\/$/;
const REBUILT_FILE_RE = /(?:\.log\.tmp|\.tsbuildinfo|\.pyc|(?:^|\/)\.DS_Store)$/;
// How many ignored or hidden files the ask names.
const UNSEEN_NAMED = 3;
const SHOWN_MAX = 70;
// The index of a large repository, with each entry's mode.
const INDEX_BUFFER = 64 * 1024 * 1024;
// What `find` takes before its start points, and the only words after them that leave a `-delete` deleting everything.
const FIND_OPTION_RE = /^-(?:[HLPEXxs]+|O\d*)$/;
const FIND_NO_TEST_RE = /^-(?:delete|depth|d|xdev|mount|follow|print0?|noleaf|ignore_readdir_race)$/;
const DEADLINE_MS = 10000;
const CALL_MS = 5000;
const MAX_BUFFER = 8 * 1024 * 1024;

// One deadline for every git call of one judged command, the clearance under auto-run included.
let deadline = 0;
const gitAt = (cwd: string, maxBuffer = MAX_BUFFER): GitRun => (argv) =>
{
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('past the deadline');
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return execFileSync(...prelude.gitSafe(argv, { cwd, timeout: Math.min(left, CALL_MS), killSignal: 'SIGKILL', maxBuffer, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).toString();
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
const listedIn = (dir: string, known: Map<string, string[] | null>): string[] | null => allIn(dir, known)?.slice(1) ?? null;

// Whether a folder's name stands as a whole name in the command's text.
const stands = (name: string, command: string): boolean =>
    name !== '' && new RegExp(String.raw`(?<![\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\w-])`).test(command);
// ONE READER OF WHAT FILLS A VARIABLE: the command's assignments, its `for` and `select` lists and, for a positional,
// its function's calls. A word is judged with those values put into it.
// A value as written, and where it is read; `call` is the call that handed it on. `split`: it stands in a `for` list or
// a call with a variable no quote covers, so what fills it is judged whole and split at white space.
interface Value { text: string; at: number; call?: number; split?: boolean }
// A word with its values in it. `whole` is false where a variable the command never fills still stands in it.
interface Filled { text: string; whole: boolean; call: number | null }
// Null: a part cannot be read. 'never': the command fills the variable nowhere.
type Filling = Filled[] | null | 'never';
// `open`: something else may bind the name (`read`, `eval`, a nameref, any other mention), and then nothing is known.
interface Binding { sets: AssignEvent[]; lists: { words: { text: string; split: boolean }[]; at: number }[]; open: boolean }
// One reading of each name and each command: a long command repeats a word thousands of times.
interface Reading { bindings: Map<string, Binding>; fillings: Map<string, Filling>; hidden: boolean | null; stands: Map<string, boolean> }
const READINGS = new WeakMap<GitRead, Reading>();
function readingOf(read: GitRead): Reading
{
    let held = READINGS.get(read);
    if (!held) READINGS.set(read, (held = { bindings: new Map(), fillings: new Map(), hidden: null, stands: new Map() }));
    return held;
}
function bindingOf(read: GitRead, name: string): Binding
{
    const { bindings } = readingOf(read);
    let binding = bindings.get(name);
    if (!binding) bindings.set(name, (binding = readBinding(read, name)));
    return binding;
}
function readBinding(read: GitRead, name: string): Binding
{
    const { command } = read;
    const reader = require('./shell-writes.mts') as typeof import('./shell-writes.mts');
    const sets = (read.parsed?.assignEvents ?? []).filter((event) => event.kind === 'set' && event.name === name);
    const lists = [...command.matchAll(new RegExp(String.raw`\b(?:for|select)[ \t]+${name}[ \t]+in\b((?:[^;\n\\]|\\[\s\S])*)`, 'g'))]
        .map((m) => ({
            words: ((m[1] as string).replace(/\\\r?\n/g, ' ').match(RAW_WORD_RE) ?? []).map((raw) => ({ text: reader.shellWords(raw)[0] ?? '', split: reader.splitsUnquoted(raw) })),
            at: m.index,
        }));
    const mentions = command.match(new RegExp(String.raw`(?<![\w$-])(?<!\$\{)${name}(?!\w)`, 'g')) ?? [];
    // `${D:=x}`, and PowerShell's `$d = x` and `foreach ($d in ...)`, bind with no bare mention.
    const open = mentions.length !== sets.length + lists.length
        || new RegExp(String.raw`\$\{${name}:?=|\$${name}[ \t]*\+?=(?!=)|\bforeach[ \t]*\([ \t]*\$${name}\b`, 'i').test(command)
        || new RegExp(String.raw`\b(?:declare|typeset|local)[ \t]+-\w*n\w*[ \t]+${name}\b`).test(command)
        || (/^(?:REPLY|MAPFILE)$/.test(name) && /\b(?:read|mapfile|readarray)\b/.test(command));
    return { sets, lists, open };
}
const isMktemp = (event: AssignEvent): boolean => MKTEMP_RE.test(String(event.raw)) && !MAKES_NOTHING_RE.test(String(event.raw));

// The words the calls hand a positional parameter. Null is unread, none where no call and no script gives it one.
function argumentsOf(read: GitRead, name: string, at: number): Value[] | null
{
    const reading = readingOf(read);
    reading.hidden ??= SETS_POSITIONALS_RE.test(read.command);
    if (reading.hidden) return null;
    const reader = require('./shell-writes.mts') as typeof import('./shell-writes.mts');
    // function bodies are known to the second reading alone
    for (const parsed of [read.parsed, ...(read.others ?? []).map((other) => other.parsed)])
    {
        const held = parsed ? reader.callWords(parsed, name === 'args' ? '$args' : `$${name}`, at) : null;
        if (held) return held.cut ? null : held.words.map((word) => ({ text: word.raw, at: word.at, call: word.at, split: word.split }));
    }
    return INLINE_SHELL_RE.test(read.command) ? null : [];
}

// What a variable is filled with at `at`: null where nobody can read it, none where the command never fills it. A null
// value is a folder `mktemp` has just made: the variable is filled, and that value names no worktree.
function valuesOf(read: GitRead, name: string, at: number): (Value | null)[] | null
{
    if (SHELL_FILLED_RE.test(name)) return null;
    if (POSITIONAL_RE.test(name)) return argumentsOf(read, name, at);
    const { sets, lists, open } = bindingOf(read, name);
    if (open || sets.length > WORDS_MAX) return null;
    const values: (Value | null)[] = lists.flatMap((list) => list.words.slice(0, WORDS_MAX + 1).map((word) => ({ ...word, at: list.at })));
    for (const event of sets)
    {
        // an array is not followed
        if (String(event.raw ?? event.value).startsWith('(')) return null;
        if (isMktemp(event))
        {
            // one the command runs later, or for one command alone, is not what stands here
            if (event.prefix || event.at >= at) return null;
            values.push(null);
            continue;
        }
        const text = String(event.value);
        values.push({ text, at: event.at });
        // an unquoted use splits it; the spaces of a substitution are its command's
        if (/\s/.test(text) && !SUBSTITUTION_RE.test(text)) values.push(...text.split(/\s+/, WORDS_MAX + 1).filter(Boolean).map((part) => ({ text: part, at: event.at })));
    }
    return values;
}

function fillingOf(read: GitRead, name: string, at: number, depth: number): Filling
{
    const { fillings } = readingOf(read);
    // a positional and a `mktemp` answer are read where they stand, every other name once
    const key = POSITIONAL_RE.test(name) || bindingOf(read, name).sets.some(isMktemp) ? `${at} ${name}` : name;
    const known = fillings.get(key);
    if (known !== undefined) return known;
    // a name that fills itself cannot be read
    fillings.set(key, null);
    const out = readFilling(read, name, at, depth);
    fillings.set(key, out);
    return out;
}
function readFilling(read: GitRead, name: string, at: number, depth: number): Filling
{
    const values = valuesOf(read, name, at);
    if (values === null || values.length > WORDS_MAX) return null;
    if (!values.length) return 'never';
    const out: Filled[] = [];
    for (const value of values)
    {
        if (!value) continue;
        const filled = fill(read, value.text, value.at, depth + 1);
        if (filled === null) return null;
        for (const one of filled)
        {
            const texts = value.split && /\s/.test(one.text) ? [one.text, ...one.text.split(/\s+/, WORDS_MAX + 1).filter(Boolean)] : [one.text];
            out.push(...texts.map((text) => ({ ...one, text, call: one.call ?? value.call ?? null })));
        }
        if (out.length > WORDS_MAX) return null;
    }
    return out;
}

// Every word `text` can be with its variables filled, or null where a part of it cannot be read.
function fill(read: GitRead, text: string, at: number, depth: number): Filled[] | null
{
    if (depth > DEPTH_MAX) return null;
    const word = String(read.vars?.expand(text, at) ?? text);
    if (SUBSTITUTION_RE.test(word)) return null;
    let out: Filled[] = [{ text: '', whole: true, call: null }];
    let from = 0;
    let uses = 0;
    for (const m of word.matchAll(USE_RE))
    {
        const literal = word.slice(from, m.index);
        from = m.index + m[0].length;
        const name = (m[1] ?? m[3]) as string;
        // PowerShell's `$args[0]` picks one argument
        if (literal.includes('$') || ++uses > WORDS_MAX || (m[3] === 'args' && word[from] === '[')) return null;
        let filling = fillingOf(read, name, at, depth);
        if (filling === null) return null;
        if (m[2] !== undefined)
        {
            const other = fill(read, m[2], at, depth + 1);
            if (other === null) return null;
            filling = filling === 'never' ? other : [...filling, ...other];
        }
        const alternatives = filling === 'never' ? [{ text: m[0], whole: false, call: null }] : filling;
        if (out.length * alternatives.length > WORDS_MAX) return null;
        out = out.flatMap((head) => alternatives.map((one) => ({ text: head.text + literal + one.text, whole: head.whole && one.whole, call: one.call ?? head.call })));
    }
    const tail = word.slice(from);
    return tail.includes('$') ? null : out.map((one) => ({ ...one, text: one.text + tail }));
}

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
// The target where it is a linked worktree, else the linked worktrees right under it, listed or not.
function treesAt(dir: string): string[]
{
    if (isLinkedTree(dir)) return [dir];
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name)).filter(isLinkedTree); }
    catch { return []; }
}

// The worktrees a path or a glob written from `base` takes away.
function pathTaken(written: string, base: string, known: Map<string, string[] | null>): string[]
{
    const word = process.platform === 'win32' ? homed(written).replace(/\\/g, '/') : homed(written);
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

// A word without its substitutions: what a command inside one names is no name of the word's.
function outsideSubstitutions(word: string): string
{
    let out = word.replace(/`[^`]*`/g, ' ');
    for (let i = 0, before = ''; i < DEPTH_MAX && before !== out; i++) { before = out; out = out.replace(/\$\([^()]*\)/g, ' '); }
    return out;
}
// Whether what stands behind a readable folder can step back up out of it: a `..` that can be read, or a variable that
// is a whole step of the path and cannot be. A substitution is no variable.
function staysUnder(read: GitRead, rest: string, at: number): boolean
{
    if (UP_RE.test(rest)) return false;
    let bare = rest.replace(SPECIAL_VAR_RE, 'x').replace(/`[^`]*`/g, 'x');
    for (let i = 0, before = ''; i < DEPTH_MAX && before !== bare; i++) { before = bare; bare = bare.replace(/\$\([^()]*\)/g, 'x'); }
    return bare.split('/').every((step) =>
    {
        const uses = [...step.matchAll(USE_RE)];
        const other = step.replace(USE_RE, '');
        if (other.includes('$') || uses.length > WORDS_MAX) return false;
        const whole = !/[^.]/.test(other);
        return uses.every((use) =>
        {
            const filled = fill(read, use[0], at, 0);
            if (filled === null || filled.some((one) => !one.whole)) return !whole;
            return !filled.some((one) => UP_RE.test(one.text));
        });
    });
}

// The folders a word that cannot be read starts with, where nothing behind them can leave them. A variable it starts
// with stands for its values. Null where one of them starts with no readable folder, or can step out of it.
function foldersOf(read: GitRead, word: string, at: number, useAt: number, depth: number): string[] | null
{
    if (depth > DEPTH_MAX) return null;
    const written = String(read.vars?.expand(word, at) ?? word);
    const head = HEAD_USE_RE.exec(written);
    if (head)
    {
        const values = valuesOf(read, (head[1] ?? head[2]) as string, useAt);
        if (!values?.length || values.length > WORDS_MAX) return null;
        const out: string[] = [];
        for (const value of values)
        {
            // a `mktemp` answer is a folder just made
            if (!value) continue;
            const found = foldersOf(read, value.text + written.slice(head[0].length), value.at, useAt, depth + 1);
            if (!found) return null;
            out.push(...found);
            if (out.length > WORDS_MAX) return null;
        }
        return out;
    }
    const literal = written.slice(0, written.search(/[$`]|$/));
    const cut = literal.search(/\/[^/]*$/);
    return cut < 0 || !staysUnder(read, written.slice(cut + 1), useAt) ? null : [written.slice(0, cut + 1)];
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
            if (found && !found.length) out.push(...takenBy(read, '.', (c.args[0] as { s: number } | undefined)?.s ?? 0, cwd, known, judged));
            for (let i = 0; i < c.argv.length; i++)
            {
                const word = c.argv[i] as string;
                if (found ? !found.includes(i) : NOT_AN_OPERAND_RE.test(word) || (i === 0 && word === c.name)) continue;
                const at = (c.args[i] as { s: number }).s;
                const written = String(read.vars?.expand(word, at) ?? word);
                if (written) out.push(...takenBy(read, written, at, cwd, known, judged));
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
        if (verb !== 'remove' || !rest.some((w) => FORCE_RE.test(w))) continue;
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
                if (!plain) { out.dirs.push(...listed); continue; }
                // git also takes a worktree by the end of its path, where one alone ends in it.
                const end = `/${path.posix.normalize(one.replace(/\\/g, '/')).replace(/\/$/, '')}`;
                const fits = listed.filter((tree) => tree.replace(/\\/g, '/').endsWith(end));
                out.dirs.push(...(/[\\/]/.test(one) || fits.length === 1 ? fits : listed));
            }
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
            .filter((row) => row.length > 3 && !(row.startsWith('?? ') && isLinked(path.join(dir, row.slice(3).replace(/\/$/, '')))))
            .concat(unseenIn(dir));
    }
    catch { return [UNREAD_ROW]; }
}

// The hooks' own logs and session scratch under an ignored data root are no work, so an ignored row there is read file by
// file and those two folders are left out. Every other file there is work. Where it cannot be listed, the row stands.
function dataFiles(dir: string, row: string): string[]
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

// What the status does not show and a removal takes: ignored files, and the files git was told not to look at, in the
// worktree and in each initialised submodule, nested ones too. It throws where one cannot be read.
function unseen(dir: string, under: string): string[]
{
    // git answers for the folder above where a submodule's own `.git` is no repository.
    if (under && realOf(gitAt(dir)(['rev-parse', '--show-toplevel']).trim()) !== realOf(dir)) throw new Error('a submodule git cannot read');
    const ignored = gitAt(dir)(['status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching']).split('\0')
        .filter((row) => row.startsWith('!! ')).flatMap((row) => dataFiles(dir, row.slice(3)))
        .filter((name) => !REBUILT_DIR_RE.test(name) && !REBUILT_FILE_RE.test(name) && !isLinked(path.join(dir, name.replace(/\/$/, ''))));
    // `-v` tags an assume-unchanged file in lower case and a skip-worktree one 'S'; `-s` gives the mode, 160000 a submodule.
    const index = gitAt(dir, INDEX_BUFFER)(['ls-files', '-v', '-s', '-z']).split('\0').filter(Boolean)
        .map((row) => ({ tag: row.charAt(0), mode: row.slice(2, 8), name: row.slice(row.indexOf('\t') + 1) }));
    const hidden = index.filter((entry) => /[a-zS]/.test(entry.tag) && entry.mode !== '160000' && fs.existsSync(path.join(dir, entry.name))).map((entry) => entry.name);
    const subs = new Set(index.filter((entry) => entry.mode === '160000' && fs.existsSync(path.join(dir, entry.name, '.git'))).map((entry) => entry.name));
    return [...[...ignored, ...hidden].map((name) => under + name), ...[...subs].flatMap((sub) => unseen(path.join(dir, sub), `${under}${sub}/`))];
}

// A name as the ask shows it: a control or format character is spelled out, a long one keeps its end so the count still
// fits the prompt's sentence, and one that would end that sentence stands in backticks.
function shown(name: string): string
{
    const spelled = name.replace(/[\p{Cc}\p{Cf}\u2028\u2029`]/gu, (char) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`);
    const cut = spelled.length > SHOWN_MAX ? `\u2026${spelled.slice(1 - SHOWN_MAX)}` : spelled;
    return /[.!?](?:\s|$)/.test(cut) ? `\`${cut}\`` : cut;
}

// One '!!' row, which no unasked route clears: up to three names and the true count.
function unseenIn(dir: string): string[]
{
    const found = unseen(dir, '');
    if (!found.length) return [];
    const named = found.slice(0, UNSEEN_NAMED).map(shown).join(', ');
    const kind = found.some((name) => name.endsWith('/')) ? 'entries' : found.length === 1 ? 'file' : 'files';
    const more = found.length - UNSEEN_NAMED;
    return [more > 0 ? `!! ${named} and ${more.toLocaleString('en-US')} more ignored or hidden ${kind}` : `!! ${named} (ignored or hidden)`];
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
