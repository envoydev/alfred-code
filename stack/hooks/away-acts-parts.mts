// away-acts-parts.mts - a shell command as its simple commands, for the away judge: each word as the shell would hand it over,
// each command in the folder it runs in. A value or a folder the text does not settle is never guessed: the word reads as unread,
// or the whole command as null.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { readShell } from './away-acts-grammar.mts';
import { globMatches } from './away-acts-lands.mts';
import { COMMAND_MAX } from './away-acts-lex-constants.mts';
import { bareWord, Unread } from './away-acts-lex.mts';
import { ENV_NAMES, KNOWN_VARS, LOOP_VALUES_MAX, PARTS_MAX, REMOVES, SYSTEM_DIRS } from './away-acts-reads-constants.mts';
import { KNOWN_BUILTINS, PREFIX_NAMES, SHELL_WORDS, SPECIAL_PARAMETERS } from './away-acts-shell-constants.mts';
import type { Part, Redirect, ShellNode, ShellRedirect, ShellWord } from './away-acts-types.mts';

type Value = { kind: 'lit' | 'glob'; text: string } | { kind: 'unread' };
interface State
{
    cwd: string;
    lost: boolean;                          // nobody knows the folder any more
    linked: boolean;
    looped: boolean;
    vars: Map<string, Value>;
    made: Map<string, number>;              // the folders a `mkdir -p` of this `&&` chain makes, each with the removals before it
    gone: { count: number };                // the commands that removed or moved something, subshells' included
    found: { name: string; part: Part } | null;   // the `find` whose lines this loop's `read` takes
    assigned: ReadonlySet<string>;          // each name the command gives a value anywhere
    count: { parts: number };
}
interface Expanded { text: string; unread: boolean; bare: boolean; glob: boolean; from: string; empty: boolean; status: boolean }
// The commands that open nothing a word names, so a word with `$?` may stand in them: elsewhere it could name a file.
const STATUS_TAKERS: readonly string[] = ['echo', 'printf', 'test', '['];
const noStatus = (word: Expanded): Expanded => (word.status ? bail('$? in a word that can name a file') : word);
type Cmd = Extract<ShellNode, { kind: 'cmd' }>;
type Assign = Cmd['assigns'][number];

const bail = (why: string): never => { throw new Unread(why); };
const ownName = (name: string): boolean => process.env[name] !== undefined || ENV_NAMES.test(name);
// A name a step of its own may give a value: none the shells or a program read by themselves.
const assignable = (name: string): string => (SPECIAL_PARAMETERS.has(name) || ownName(name) ? bail(`${name} is changed for the rest`) : name);
const clone = (st: State): State => ({ ...st, vars: new Map(st.vars), made: new Map(st.made) });
const under = (file: string, folder: string): boolean => file === folder || file.startsWith(folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`);
const flat = (parts: readonly Part[]): Part[] => parts.flatMap((part) => [part, ...flat(part.inner)]);

// The nodes of a tree, the ones inside `$(...)` included.
function walk(node: ShellNode, visit: (node: ShellNode) => void): void
{
    visit(node);
    const words = (list: readonly ShellWord[]): void => { for (const word of list) for (const seg of word) if (seg.kind === 'sub') walk(seg.body, visit); };
    if (node.kind !== 'list' && node.kind !== 'pipe' && node.kind !== 'cmd') words(node.redirects.map((r) => r.word ?? []));
    if (node.kind === 'cmd') words([...node.assigns.map((a) => a.value), ...node.words, ...node.redirects.map((r) => r.word ?? [])]);
    else if (node.kind === 'list') for (const item of node.items) walk(item.node, visit);
    else if (node.kind === 'pipe') for (const stage of node.stages) walk(stage, visit);
    else if (node.kind === 'sub' || node.kind === 'group') walk(node.body, visit);
    else if (node.kind === 'for') { words(node.words); walk(node.body, visit); }
    else if (node.kind === 'while') { walk(node.cond, visit); walk(node.body, visit); }
    else for (const list of node.lists) walk(list, visit);
}

const headOf = (node: ShellNode | undefined): string => (node?.kind === 'cmd' ? bareWord(node.words[0]) : '');
const holdsCd = (node: ShellNode): boolean =>
{
    let found = false;
    walk(node, (n) => { if (headOf(n) === 'cd') found = true; });
    return found;
};

// The `name=value` words of an `export`; any other form of it is not read.
function exported(node: Cmd): Assign[]
{
    if (node.assigns.length || node.redirects.length || node.words.length < 2) bail('an export of this form');
    return node.words.slice(1).map((word) =>
    {
        const first = word[0];
        if (!first || first.kind !== 'lit' || first.quoted) return bail('an export of this form');
        const set = /^([A-Za-z_]\w*)=/.exec(first.text) ?? bail('an export of this form');
        const tail = first.text.slice(set[0].length);
        return { name: set[1] as string, value: [...(tail ? [{ kind: 'lit' as const, text: tail, quoted: false }] : []), ...word.slice(1)] };
    });
}

const emptyIfs = (assigns: readonly Assign[]): boolean => assigns.length === 1 && assigns[0]?.name === 'IFS' && !assigns[0].value.length;

// `while read -r NAME`, with `IFS=` before it or nothing, is the one form of `read` that is taken: the name, else ''.
function readHead(node: ShellNode): string
{
    if (node.kind !== 'while' || node.cond.kind !== 'list' || node.cond.items.length !== 1) return '';
    const cmd = node.cond.items[0]?.node;
    if (cmd?.kind !== 'cmd' || (cmd.assigns.length && !emptyIfs(cmd.assigns)) || cmd.redirects.length || cmd.words.length !== 3) return '';
    const [read, flag, name] = cmd.words.map(bareWord);
    return read === 'read' && flag === '-r' && /^[A-Za-z_]\w*$/.test(name ?? '') ? name as string : '';
}

// The names the command gives a value: each bound in one way alone, and no `read` but a loop's own.
function definers(tree: ShellNode): ReadonlySet<string>
{
    const assigns = new Set<string>();
    const loops = new Set<string>();
    const reads = new Set<string>();
    const heads = new Set<ShellNode>();
    const set = (name: string): void => { if (assigns.has(name)) bail(`${name} is set twice`); assigns.add(name); };
    walk(tree, (n) =>
    {
        const name = readHead(n);
        if (name && n.kind === 'while' && n.cond.kind === 'list')
        {
            if (reads.has(name)) bail(`${name} is read twice`);
            reads.add(assignable(name));
            heads.add((n.cond.items[0] as { node: ShellNode }).node);
        }
        if (n.kind === 'for') loops.add(assignable(n.name));
        if (n.kind !== 'cmd') return;
        if (!n.words.length) for (const one of n.assigns) set(one.name);
        const head = bareWord(n.words[0]);
        if (head === 'export') for (const one of exported(n)) set(one.name);
        if (head === 'read' && !heads.has(n)) bail('a read outside the head of a while');
    });
    for (const name of assigns) if (loops.has(name) || reads.has(name)) bail(`${name} is bound twice`);
    for (const name of loops) if (reads.has(name)) bail(`${name} is bound twice`);
    return new Set([...assigns, ...loops, ...reads]);
}

// What a subtree gives a value is unsure past it.
const forget = (st: State, node: ShellNode): void =>
{
    walk(node, (n) =>
    {
        if (n.kind === 'for') st.vars.set(n.name, { kind: 'unread' });
        if (n.kind !== 'cmd') return;
        const head = headOf(n);
        const names = !n.words.length ? n.assigns.map((one) => one.name)
            : head === 'export' ? exported(n).map((one) => one.name) : head === 'read' ? [bareWord(n.words[2])] : [];
        for (const name of names) st.vars.set(name, { kind: 'unread' });
    });
};

function lookup(st: State, name: string): Value
{
    const known = KNOWN_VARS.includes(name);
    // A known name the command changes anywhere is not known at all.
    if (known && st.assigned.has(name)) return bail(`${name} is changed here`);
    const set = st.vars.get(name);
    if (set) return set;
    if (known)
    {
        const text = name === 'PWD' ? st.cwd : process.env[name];
        return text === undefined ? bail(`${name} has no value`) : { kind: 'lit', text };
    }
    return st.assigned.has(name) ? { kind: 'unread' } : bail(`${name} is not known`);
}

// One word as the shell hands it over; the commands of each `$(...)` in it go to `inner`. `\0` stands for what nobody knows.
function expand(word: ShellWord, st: State, inner: Part[]): Expanded
{
    const out: Expanded = { text: '', unread: false, bare: false, glob: false, from: '', empty: false, status: false };
    const unread = (quoted: boolean): void => { out.text += '\0'; out.unread = true; out.bare ||= !quoted; };
    let quotedSome = false;
    // The quotes around a variable leave an empty text beside it.
    const whole = word.filter((seg) => seg.kind !== 'lit' || seg.text).length === 1;
    for (const seg of word)
    {
        if (seg.kind !== 'sub' && seg.quoted) quotedSome = true;
        if (seg.kind === 'lit') { out.text += seg.text; out.glob ||= !seg.quoted && /[*?]/.test(seg.text); }
        else if (seg.kind === 'sub') { inner.push(...evaluate(seg.body, clone(st))); unread(seg.quoted); }
        // Some number: 0 stands for it.
        else if (seg.kind === 'status') { out.text += '0'; out.status = true; }
        else
        {
            const value = lookup(st, seg.name);
            if (whole) out.from = seg.name;
            if (value.kind === 'unread') unread(seg.quoted);
            else if (value.kind === 'glob') { out.text += value.text; out.glob = true; }
            // Unquoted, a value with a blank or a glob sign becomes words nobody wrote down.
            else if (!seg.quoted && /[ \t\n*?[]/.test(value.text)) unread(false);
            else out.text += value.text;
        }
    }
    // Whether `.*` takes `.` and `..` differs from shell to shell.
    if (out.glob && /(?:^|\/)\.[^/]*[*?]/.test(out.text)) bail('a glob that opens with a dot');
    out.empty = !out.text && !quotedSome;
    return out;
}

function redirectsOf(list: readonly ShellRedirect[], st: State, inner: Part[]): { redirects: Redirect[]; fed: string }
{
    const redirects: Redirect[] = [];
    let fed = '';
    for (const one of list)
    {
        if (one.op === 'heredoc') { fed += `${one.body ?? ''}\n`; continue; }
        const word = noStatus(expand(one.word ?? [], st, inner));
        if (one.op !== 'herestring') redirects.push({ target: word.unread ? '\0' : word.text, reads: one.op === 'read' });
        else { fed += `${word.text}\n`; if (word.unread) redirects.push({ target: '\0', reads: true }); }
    }
    return { redirects, fed };
}

function newPart(st: State, fields: Partial<Part>): Part
{
    if (++st.count.parts > PARTS_MAX) bail('too many commands');
    return {
        name: '', rawName: '', argv: [], fed: '', cwd: st.cwd, next: [], piped: false, looped: st.looped, bare: [], dash: false,
        redirects: [], inner: [], names: null, linked: st.linked, text: '', variable: false, ...fields,
    };
}

// Whether a glob word can hand the program a name that opens with `-`, by the names in its folder now.
function dashed(word: string, cwd: string): boolean
{
    if (!/^[*?]/.test(word)) return false;
    const first = word.split('/')[0] as string;
    return fs.readdirSync(cwd).some((name) => name.startsWith('-') && globMatches(first, name));
}

function assignAlone(node: Cmd, st: State, conditional: boolean): Part[]
{
    const inner: Part[] = [];
    for (const { name, value } of node.assigns)
    {
        assignable(name);
        const word = expand(value, st, inner);
        st.vars.set(name, conditional || word.unread || word.status ? { kind: 'unread' } : { kind: 'lit', text: word.text });
    }
    const { redirects, fed } = redirectsOf(node.redirects, st, inner);
    return inner.length || redirects.length ? [newPart(st, { inner, redirects, fed, text: node.text })] : [];
}

// The command's own name: one plain word, no path but one in a system folder, and no word of a shell that is not known here. ''
// where it is a variable: such a command is a program, judged by the program rule and never passed.
function commandName(word: ShellWord | undefined): string
{
    if (word?.some((seg) => seg.kind === 'var') && word.every((seg) => seg.kind !== 'sub')) return '';
    const name = bareWord(word);
    if (!name || /[*?%]/.test(name)) return bail('a command name that is no plain word');
    if (SHELL_WORDS.has(name) && !KNOWN_BUILTINS.has(name)) return bail(`${name} is not read`);
    if (name.includes('/') && !SYSTEM_DIRS.some((dir) => name === `${dir}/${path.basename(name)}`)) return bail('a program by its path');
    return name;
}

// The value of a variable that names a program: read in full, and no word of a shell, which would change the shell itself.
function byValue(word: Expanded): string
{
    const name = path.basename(word.text);
    return word.unread || word.glob || !word.text || /[ \t\n]/.test(word.text) || SHELL_WORDS.has(word.text) || SHELL_WORDS.has(name)
        ? bail('a command name that is not read') : word.text;
}

// The builtins that can run what a word holds: `printf` where it reads a number or a width out of one, `test -v` a subscript.
function builtinArgs(name: string, words: readonly Expanded[]): void
{
    if (name === 'test' || name === '[') { if (words.some((word) => word.text === '-v' || word.text === '-R')) bail('test -v'); return; }
    if (name !== 'printf') return;
    const [format, ...rest] = words;
    if (!format || format.unread || format.text.startsWith('-')) return bail('a printf format that is not read');
    const plain = !format.text.replace(/%%|%-?\d*(?:\.\d+)?[sbq]/g, '').includes('%');
    if (!plain && !rest.every((word) => /^-?\d+$/.test(word.text))) bail('a printf that reads a number out of a word');
}

function command(node: Cmd, st: State, conditional: boolean): Part[]
{
    if (!node.words.length)
    {
        if (!node.assigns.length) bail('a redirect with no command');
        return assignAlone(node, st, conditional);
    }
    const head = commandName(node.words[0]);
    if (head === 'export') return assignAlone({ ...node, assigns: exported(node), words: [] }, st, conditional);
    // `IFS=` stands before the `read` of a loop's head alone, which `definers` holds every `read` to.
    if (!(head === 'read' && emptyIfs(node.assigns)) && node.assigns.some(({ name }) => !PREFIX_NAMES.test(name))) bail('an assignment before a command');
    const inner: Part[] = [];
    // An assignment before a command is not filled in; only what runs inside it is read.
    for (const { value } of node.assigns) for (const seg of value) if (seg.kind === 'sub') inner.push(...evaluate(seg.body, clone(st)));
    const words = node.words.map((word) => expand(word, st, inner)).filter((word) => !word.empty);
    const first = words.shift() ?? bail('a command with no name');
    const rawName = head ? first.text : byValue(first);
    const name = rawName.slice(rawName.lastIndexOf('/') + 1);
    const argv = words.map((word) => word.text);
    if (!STATUS_TAKERS.includes(rawName)) for (const word of [first, ...words]) noStatus(word);
    builtinArgs(name, words);
    const unreadWords = words.filter((word) => word.unread);
    const { redirects, fed } = redirectsOf(node.redirects, st, inner);
    const part = newPart(st, {
        name, rawName, argv, fed, redirects, inner, text: node.text, variable: !head,
        bare: words.map((word) => word.unread && word.bare),
        dash: words.some((word) => word.glob && dashed(word.text, st.cwd)),
        names: st.found && unreadWords.length && unreadWords.every((word) => word.from === st.found?.name) ? st.found.part : null,
    });
    if (head === 'read') st.vars.set(bareWord(node.words[2]), { kind: 'unread' });
    if (REMOVES.has(name)) st.gone.count += 1;
    if (name === 'mkdir' && argv.includes('-p')) for (const word of words) if (!word.unread && !word.text.startsWith('-')) st.made.set(path.resolve(st.cwd, word.text), st.gone.count);
    return [part];
}

const isDir = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };

// The folder a `cd` goes to, and how sure it is: there now, or made by a `mkdir -p` before it.
function changeDir(node: Cmd, st: State): { target: string; there: boolean; made: boolean }
{
    if (node.assigns.length || node.redirects.length || node.words.length !== 2) bail('a cd with no one folder');
    const inner: Part[] = [];
    const word = noStatus(expand(node.words[1] as ShellWord, st, inner));
    if (inner.length || word.unread || word.glob || !word.text || word.text.startsWith('-')) bail('a cd to an unread folder');
    if (process.env.CDPATH && !/^(?:\/|\.\.?(?:\/|$))/.test(word.text)) bail('a cd while CDPATH is set');
    const target = path.resolve(st.cwd, word.text);
    // `mkdir -p` makes each folder above its own too, and a later removal takes the proof back.
    const made = [...st.made].some(([folder, at]) => at === st.gone.count && under(folder, target));
    return { target, there: !st.gone.count && isDir(target), made };
}

// Assignments of plain text and values, which cannot fail.
const valuesAlone = (node: ShellNode): boolean =>
    node.kind === 'cmd' && !node.words.length && !node.redirects.length && node.assigns.every((one) => one.value.every((seg) => seg.kind !== 'sub'));
const isCd = (node: ShellNode): node is Cmd => headOf(node) === 'cd';

// Commands in order. A `cd` holds for what `&&` joins to it; past that only where its folder is there, or it could not have failed.
function list(items: { node: ShellNode; op: string }[], st: State): Part[]
{
    const out: Part[] = [];
    let firm = true;                // every `cd` of this chain is sure past it
    let plain = true;               // only a `mkdir -p` or a sure `cd` stands before in this chain
    let moved = false;              // this chain holds a `cd`
    for (let i = 0; i < items.length; i += 1)
    {
        const { node, op } = items[i] as { node: ShellNode; op: string };
        const before = i ? (items[i - 1] as { op: string }).op : '';
        const conditional = before === '&&' || before === '||';
        if (st.lost) bail('a command in an unknown folder');
        if (isCd(node))
        {
            const { target, there, made } = changeDir(node, st);
            out.push(newPart(st, { name: 'cd', rawName: 'cd', argv: [target], bare: [false], text: node.text }));
            firm &&= before !== '||' && plain && (made || there);
            moved = true;
            st.cwd = target;
            st.linked = op === '&&';
            if (op === '||') st.lost = true;
        }
        else
        {
            // What stands after `&&` or `||` may not run, and what stands before `&` runs in a shell of its own. After a sure
            // `cd` or a `mkdir -p` alone, `&&` runs.
            const unsure = (conditional && !(before === '&&' && plain && firm)) || op === '&';
            out.push(...evaluate(node, st, unsure));
            if (unsure) { forget(st, node); st.lost ||= holdsCd(node); }
            if (headOf(node) !== 'mkdir' && !valuesAlone(node)) plain = false;
            if (op && op !== '&&') st.linked = false;
        }
        if (op === '&&') continue;
        if (!firm) st.lost = true;
        if (op === '&' && moved) st.lost = true;
        firm = true;
        plain = true;
        moved = false;
        st.made = new Map();
    }
    return out;
}

// The stages of a pipe: each in its own shell, save that zsh keeps the last one's in the current one.
function pipe(stages: ShellNode[], st: State): Part[]
{
    const runs: Part[][] = [];
    for (const [i, stage] of stages.entries())
    {
        const own = clone(st);
        const before = i ? runs[i - 1] as Part[] : [];
        // A pipe inside a loop keeps the loop's find. A loop of its own takes its own, where no other input takes its place.
        const name = readHead(stage);
        if (name && stage.kind === 'while')
        {
            const fed = stage.redirects.some((r) => r.op !== 'write');
            own.found = !fed && before.length === 1 && before[0]?.name === 'find' ? { name, part: before[0] } : null;
        }
        runs.push(evaluate(stage, own));
    }
    for (const [i, parts] of runs.entries())
    {
        const next = flat(runs.slice(i + 1).flat());
        for (const part of flat(parts)) { part.next = [...part.next, ...next]; part.piped ||= i > 0; }
    }
    for (const stage of stages) { forget(st, stage); if (holdsCd(stage)) st.lost = true; }
    return runs.flat();
}

// A redirect of a whole loop or group reaches every command in it.
function redirected(node: { redirects: ShellRedirect[] }, st: State, run: () => Part[]): Part[]
{
    const inner: Part[] = [];
    const { redirects, fed } = redirectsOf(node.redirects, st, inner);
    const parts = run();
    if (!redirects.length && !inner.length && !fed) return parts;
    if (!parts.length) return [newPart(st, { redirects, inner, fed })];
    for (const part of flat(parts)) part.redirects = [...part.redirects, ...redirects];
    (parts[0] as Part).inner.push(...inner);
    return parts;
}

function forLoop(node: Extract<ShellNode, { kind: 'for' }>, st: State): Part[]
{
    const inner: Part[] = [];
    const values: Value[] = node.words.map((word) => noStatus(expand(word, st, inner))).filter((word) => !word.empty)
        .map((word): Value => (word.unread ? { kind: 'unread' } : { kind: word.glob ? 'glob' : 'lit', text: word.text }));
    if (values.length > LOOP_VALUES_MAX) bail('a loop over too many values');
    const out: Part[] = inner.length ? [newPart(st, { inner, text: node.text })] : [];
    const { looped } = st;
    for (const value of values)
    {
        st.vars.set(node.name, value);
        st.looped = true;
        out.push(...evaluate(node.body, st));
    }
    st.looped = looped;
    forget(st, node);
    return out;
}

function evaluate(node: ShellNode, st: State, conditional = false): Part[]
{
    if (node.kind === 'cmd')
    {
        if (isCd(node)) return list([{ node, op: '' }], st);
        return command(node, st, conditional);
    }
    if (node.kind === 'list') return list(node.items, st);
    if (node.kind === 'pipe') return pipe(node.stages, st);
    // A subshell keeps its folder and its values to itself.
    if (node.kind === 'sub') { const own = clone(st); return redirected(node, own, () => evaluate(node.body, own)); }
    if (node.kind === 'group') return redirected(node, st, () => evaluate(node.body, st));
    if (node.kind === 'for') return redirected(node, st, () => forLoop(node, st));
    // What a loop or a branch changes holds inside it and is unsure past it.
    const own = clone(st);
    let parts: Part[];
    if (node.kind === 'while')
    {
        if (holdsCd(node)) bail('a cd in a loop that runs an unknown number of times');
        own.looped = true;
        parts = redirected(node, own, () => [...evaluate(node.cond, own), ...evaluate(node.body, own)]);
    }
    else parts = redirected(node, own, () => node.lists.flatMap((one) => { const branch = clone(own); return evaluate(one, branch); }));
    forget(st, node);
    if (holdsCd(node)) st.lost = true;
    return parts;
}

// Every simple command, literal values filled in; null where one word cannot be read.
export function partsOf(commandText: string, cwd: string): Part[] | null
{
    try
    {
        if (commandText.length > COMMAND_MAX || commandText.includes('\0')) return null;
        const tree = readShell(commandText);
        return evaluate(tree, {
            cwd, lost: false, linked: false, looped: false, vars: new Map(), made: new Map(), gone: { count: 0 }, found: null,
            assigned: definers(tree), count: { parts: 0 },
        });
    }
    catch { return null; }
}
