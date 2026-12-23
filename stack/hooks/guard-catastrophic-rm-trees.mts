// A WORKTREE REMOVED WITH UNCOMMITTED WORK: a forced `git worktree remove` and a recursive `rm` of a linked worktree throw
// that work away as surely as a discard does. A worktree whose `git status --porcelain` lists anything but an untracked
// link, or gives no answer, asks. So does one that holds, itself or in a submodule, an ignored file (a build folder
// ignored as a whole and a generated file aside) or a file git was told not to look at (skip-worktree,
// assume-unchanged): neither shows in the status. Under auto-run the run's own work goes (run-made.mts), never an
// ignored or hidden file. A `find` that deletes all it walks counts as a recursive `rm`. A glob takes a tree only where
// it can match it or a folder above it. An `rm` of a word nobody can read judges every linked worktree where the command
// lists them, else those whose own folder it names, else those whose folder above stands in the word, in what the command
// fills its variables with, or in the whole command where that cannot be read. A variable the command never fills names
// none. A removal by `xargs` or `find -exec` is not read, and neither is another repository's worktree deeper than one
// level under the target.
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
// A word that is one variable and nothing else, and a value that is one `mktemp` call and nothing else.
const ONE_VARIABLE_RE = /^\$(?:\{(\w+)\}|(\w+))$/;
const MKTEMP_RE = /^("?)(?:\$\(\s*mktemp(?:\s[^()`$;&|<>\\\n'"]*)?\)|`\s*mktemp(?:\s[^()`$;&|<>\\\n'"]*)?`)\1$/;
// `-u` and `--dry-run` make nothing: the answer may be a folder that is already there.
const MAKES_NOTHING_RE = /\s(?:-[a-zA-Z]*u|--dr[a-z-]*)/;
// A variable or a positional in a word, and the plain spellings, which hold no text of their own.
const VAR_USE_RE = /\$(?:\{([A-Za-z_]\w*|[1-9@*])|([A-Za-z_]\w*|[1-9@*]))/g;
const PLAIN_VAR_RE = /\$\{(?:[A-Za-z_]\w*|[1-9@*])(?:\[[^\]}]*\])?(?::?\?[^}]*)?\}|\$(?:[A-Za-z_]\w*|[1-9@*])/g;
const POSITIONAL_RE = /^(?:[1-9@*]|args)$/;
// A pipeline or the shell fills these with no word of the command.
const SHELL_FILLED_RE = /^(?:_|PSItem|input)$/i;
// `set` and `shift` hand a script its positionals.
const SETS_POSITIONALS_RE = /(?:^|[;&|({\n])[ \t]*(?:set|shift)(?![\w-])/;
const SUBSTITUTION_RE = /\$\(|`/;
// Past this many variables in one word's chain the whole command speaks.
const NAMES_FOLLOWED = 20;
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
// What the command's own words may fill a variable with: its assignments and its `for` lists. `open`: something else
// may bind it (`read`, `eval`, a default form, any other mention), and then nothing is known.
interface Binding { sets: AssignEvent[]; lists: string[]; open: boolean }
// One reading of each name: a long command repeats a word thousands of times.
const BINDINGS = new WeakMap<GitRead, Map<string, Binding>>();
function bindingOf(read: GitRead, name: string): Binding
{
    let held = BINDINGS.get(read);
    if (!held) BINDINGS.set(read, (held = new Map()));
    let binding = held.get(name);
    if (!binding) held.set(name, (binding = readBinding(read, name)));
    return binding;
}
function readBinding(read: GitRead, name: string): Binding
{
    const { command } = read;
    const sets = (read.parsed?.assignEvents ?? []).filter((event) => event.kind === 'set' && event.name === name);
    const lists = [...command.matchAll(new RegExp(String.raw`\b(?:for|select)[ \t]+${name}[ \t]+in\b([^;\n]*)`, 'g'))].map((m) => m[1] as string);
    const mentions = command.match(new RegExp(String.raw`(?<![\w$-])(?<!\$\{)${name}(?!\w)`, 'g')) ?? [];
    // `${D:=x}`, and PowerShell's `$d = x` and `foreach ($d in ...)`, bind with no bare mention.
    const open = mentions.length !== sets.length + lists.length
        || new RegExp(String.raw`\$\{${name}:?=|\$${name}[ \t]*\+?=(?!=)|\bforeach[ \t]*\([ \t]*\$${name}\b`, 'i').test(command)
        || (/^(?:REPLY|MAPFILE)$/.test(name) && /\b(?:read|mapfile|readarray)\b/.test(command));
    return { sets, lists, open };
}
const isMktemp = (event: AssignEvent): boolean => MKTEMP_RE.test(String(event.raw)) && !MAKES_NOTHING_RE.test(String(event.raw));

// The words the calls hand a positional parameter: the function's calls, else the script's own `set`. Null is unread.
function argumentsOf(read: GitRead, name: string, at: number): string[] | null
{
    const reader = require('./shell-writes.mts') as typeof import('./shell-writes.mts');
    // function bodies are known to the second reading alone
    for (const parsed of [read.parsed, ...(read.others ?? []).map((other) => other.parsed)])
    {
        const held = parsed ? reader.callWords(parsed, name === 'args' ? '$args' : `$${name}`, at) : null;
        if (held) return held.cut ? null : held.words.map((word) => word.raw);
    }
    return SETS_POSITIONALS_RE.test(read.command) ? null : [];
}

// What a variable is filled with, as written: null where nobody can read it, none where the command never fills it.
function valuesOf(read: GitRead, name: string, at: number): string[] | null
{
    if (SHELL_FILLED_RE.test(name)) return null;
    if (POSITIONAL_RE.test(name)) return argumentsOf(read, name, at);
    const { sets, lists, open } = bindingOf(read, name);
    if (open) return null;
    // a `mktemp` answer is a folder just made: the variable is filled, and names none. An array is not followed.
    const raws = sets.map((event) => (isMktemp(event) ? '' : String(event.raw ?? event.value)));
    return raws.some((raw) => raw.startsWith('(')) ? null : [...lists, ...raws];
}

// The text that may name the folder above a worktree, for a word nobody can read: the word and what the command fills its
// variables with, through each other. Null is the whole command; '' a word of variables the command never fills.
const SPOKEN = new WeakMap<GitRead, Map<string, string | null>>();
function spokenBy(read: GitRead, written: string, at: number): string | null
{
    let held = SPOKEN.get(read);
    if (!held) SPOKEN.set(read, (held = new Map()));
    // a positional is read where it stands, every other word once
    const key = /\$\{?(?:[1-9@*]|args\b)/.test(written) ? `${at} ${written}` : written;
    let said = held.get(key);
    if (said === undefined) held.set(key, (said = readSpoken(read, written, at)));
    return said;
}
function readSpoken(read: GitRead, written: string, at: number): string | null
{
    const texts = [written];
    const seen = new Set<string>();
    let filled = false;
    for (let i = 0; i < texts.length; i++)
    {
        const text = texts[i] as string;
        if (SUBSTITUTION_RE.test(text)) return null;
        for (const m of text.matchAll(VAR_USE_RE))
        {
            const name = (m[1] ?? m[2]) as string;
            if (seen.has(name)) continue;
            seen.add(name);
            const values = seen.size > NAMES_FOLLOWED ? null : valuesOf(read, name, at);
            if (values === null) return null;
            for (const value of values) { texts.push(value); filled = true; }
        }
    }
    return filled || /[A-Za-z0-9]/.test(written.replace(PLAIN_VAR_RE, '')) ? texts.join('\n') : '';
}

// The linked worktrees a word nobody can read may name, never the one the `rm` runs in. A command that lists the
// worktrees may name every one. Else their own folder's name picks them out; with none, the folder above counts where it
// is not the repository itself and stands in what speaks for the word, or the command moved the `rm` into it.
function namedIn(read: GitRead, written: string, at: number, base: string, cwd: string, known: Map<string, string[] | null>): string[]
{
    const [main = '', ...linked] = allIn(base, known) ?? [];
    const { command } = read;
    if (!linked.length || LISTING_RE.test(command)) return linked;
    const others = linked.filter((tree) => !within(realOf(base), realOf(tree)));
    const above = (tree: string): string => realOf(path.dirname(tree));
    const moved = realOf(base) !== realOf(cwd);
    const inBase = (tree: string): boolean => moved && above(tree) === realOf(base) && above(tree) !== realOf(main);
    const said = spokenBy(read, written, at);
    if (said === '') return others.filter(inBase);
    const owned = others.filter((tree) => stands(path.basename(tree), command));
    if (owned.length) return owned;
    return others.filter((tree) => inBase(tree) || (above(tree) !== realOf(main) && stands(path.basename(path.dirname(tree)), said ?? command)));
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

// The worktrees one operand of a recursive `rm` takes away.
function takenBy(read: GitRead, written: string, at: number, base: string, cwd: string, known: Map<string, string[] | null>): string[]
{
    if (UNREADABLE_RE.test(written)) return namedIn(read, written, at, base, cwd, known);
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

// Whether the word at `at` is a variable the command only ever fills from `mktemp`: a folder it just made. Any other
// mention of the name may bind it (`read`, `for`, `eval`), and then nothing is known.
function madeByMktemp(read: GitRead, word: string, at: number): boolean
{
    const [, braced, bare] = ONE_VARIABLE_RE.exec(word) ?? [];
    const name = braced ?? bare;
    if (!name) return false;
    const { sets, lists, open } = bindingOf(read, name);
    return !open && !lists.length && sets.some((event) => event.at < at) && sets.every((event) => !event.prefix && isMktemp(event));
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
    for (const cmd of read.parsed?.cmds ?? [])
    {
        for (const c of cmd.cands)
        {
            const found = c.name === 'find' ? findStarts(c.argv, c.name) : null;
            if (!found && (c.name !== 'rm' || !c.argv.some((w: string) => RECURSIVE_RE.test(w)))) continue;
            if (found && !found.length) out.push(...takenBy(read, '.', 0, read.vars?.pwdAt((c.args[0] as { s: number } | undefined)?.s ?? 0) ?? cwd, cwd, known));
            for (let i = 0; i < c.argv.length; i++)
            {
                const word = c.argv[i] as string;
                if (found ? !found.includes(i) : NOT_AN_OPERAND_RE.test(word) || (i === 0 && word === c.name)) continue;
                const at = (c.args[i] as { s: number }).s;
                const written = String(read.vars?.expand(word, at) ?? word);
                if (written && !madeByMktemp(read, written, at)) out.push(...takenBy(read, written, at, read.vars?.pwdAt(at) ?? cwd, cwd, known));
            }
        }
    }
    return out;
}

// The worktrees a forced `git worktree remove` takes: the folder it names, else the one whose last part it is, else any
// of the repository's, since the shell fills a variable or a glob. `unread` is where git could not list them.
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
            const plain = !UNREADABLE_RE.test(word) && !SPECIAL_RE.test(word);
            if (plain && isLinkedTree(dir)) { out.dirs.push(dir); continue; }
            const listed = listedIn(at, known);
            if (!listed) { out.unread.push(at); continue; }
            // git also takes a worktree by the last part of its path, where one alone ends in it.
            const fits = plain ? listed.filter((tree) => path.basename(tree) === word) : [];
            out.dirs.push(...(fits.length === 1 ? fits : listed));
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
