// away-acts-parts.mts - a shell command as its simple commands, for the away judge: each word as the shell would hand it over,
// each command in the folder it runs in. A value or a folder the text does not settle is never guessed: the word reads as unread,
// or the whole command as null.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { readShell } from './away-acts-grammar.mts';
import { absOf, globbed, globMatches, isDir } from './away-acts-lands.mts';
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
    gone: { count: number };                // the commands that removed or moved something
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
const clone = (st: State): State => ({ ...st, vars: new Map(st.vars) });
// The readers that take many files and write none: a glob sign stands in their operands alone.
const GLOB_TAKERS: readonly string[] = ['cat', 'grep', 'ls', 'head', 'tail', 'wc'];
const flat = (parts: readonly Part[]): Part[] => parts.flatMap((part) => [part, ...flat(part.inner)]);

// The nodes of a tree, the ones inside `$(...)` included.
function walk(node: ShellNode, visit: (node: ShellNode) => void): void
{
    visit(node);
    for (const body of substitutions(node)) walk(body, visit);
    if (node.kind === 'list') for (const item of node.items) walk(item.node, visit);
    else if (node.kind === 'pipe') for (const stage of node.stages) walk(stage, visit);
    else if (node.kind === 'for') walk(node.body, visit);
    else if (node.kind === 'while') { walk(node.cond, visit); walk(node.body, visit); }
}

// The bodies of the `$(...)` in a node's own words. A loop's redirects hold none: `forms` takes /dev/null there alone.
function substitutions(node: ShellNode): ShellNode[]
{
    const words = node.kind === 'cmd' ? [...node.assigns.map((a) => a.value), ...node.words, ...node.redirects.map((r) => r.word ?? [])]
        : node.kind === 'for' ? node.words : [];
    return words.flat().flatMap((seg) => (seg.kind === 'sub' ? [seg.body] : []));
}

const headOf = (node: ShellNode | undefined): string => (node?.kind === 'cmd' ? bareWord(node.words[0]) : '');
const quiet = (redirects: readonly ShellRedirect[]): boolean => redirects.every((r) => r.op === 'write' && bareWord(r.word ?? []) === '/dev/null');
// The listings whose lines a loop may read.
const listing = (node: ShellNode | undefined): boolean =>
    ['ls', 'find'].includes(headOf(node)) || (headOf(node) === 'git' && node?.kind === 'cmd' && node.words.some((word) => bareWord(word) === 'ls-files'));

// The forms the judge knows: a plain sequence of commands and pipes, a `for` loop, and a listing piped into a `while read`
// loop, neither loop inside the other, and a `cd` at the top alone. Any other form throws.
function forms(node: ShellNode, top: boolean): void
{
    const plain = (command: ShellNode): void => { for (const body of substitutions(command)) forms(body, false); };
    if (node.kind !== 'list') return bail('a form that is not read');
    for (const [i, { node: step }] of node.items.entries())
    {
        if (headOf(step) === 'cd' && (!top || node.items[i - 1]?.op === '||')) bail('a cd that does not stand alone at the top');
        if (step.kind === 'cmd') { plain(step); continue; }
        if (step.kind === 'for')
        {
            if (!top || !quiet(step.redirects)) bail('a loop of this form');
            plain(step);
            forms(step.body, false);
            continue;
        }
        if (step.kind !== 'pipe') bail('a while with no listing piped into it');
        else if (step.stages.every((stage) => stage.kind === 'cmd' && headOf(stage) !== 'cd')) step.stages.forEach(plain);
        else
        {
            const [first, loop] = step.stages;
            if (!top || step.stages.length !== 2 || !listing(first) || loop?.kind !== 'while' || !readHead(loop) || !quiet(loop.redirects))
                bail('a pipe of another form');
            else { plain(first as ShellNode); forms(loop.body, false); }
        }
    }
}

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

// Whether a name a glob takes holds a blank or a glob sign, so that the unquoted value becomes words nobody wrote down.
function splits(pattern: string, cwd: string): boolean
{
    const names = globbed(pattern, cwd);
    const itself = absOf(pattern, cwd);
    const from = pattern === itself ? 0 : cwd.length + 1;
    // A glob that takes nothing stays as typed, and reads nothing.
    return !names || names.some((name) => name !== itself && /[ \t\n*?[]/.test(name.slice(from)));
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
            // Unquoted, the shell cuts a listed name at its blanks, so those words are no longer the listing's.
            if (whole && (seg.quoted || value.kind !== 'unread')) out.from = seg.name;
            if (value.kind === 'unread') unread(seg.quoted);
            else if (value.kind === 'glob' && !seg.quoted && splits(value.text, st.cwd)) unread(false);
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
        if (one.op !== 'herestring' && word.glob) bail('a glob as a target');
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
        // A value with a glob sign may be a name nobody wrote down, as one from a `for` over a glob is.
        st.vars.set(name, conditional || word.unread || word.status || word.glob ? { kind: 'unread' } : { kind: 'lit', text: word.text });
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
    const asked = askedName(node);
    const head = asked ? headOf(node) : commandName(node.words[0]);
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
    const taker = Boolean(head) && GLOB_TAKERS.includes(name);
    if (first.glob || words.some((word) => word.glob && (!taker || word.text.startsWith('-')))) bail('a glob outside the operands of a reader');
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
    return [part];
}

// `which NAME` and `command -v NAME`, with a plain name and no path: the two forms that ask where a program is.
function askedName(node: Cmd): boolean
{
    const [head, ...rest] = node.words.map(bareWord);
    const name = head === 'which' && rest.length === 1 ? rest[0] : head === 'command' && rest.length === 2 && rest[0] === '-v' ? rest[1] : '';
    return !node.assigns.length && /^[A-Za-z0-9_.+][A-Za-z0-9_.+-]*$/.test(name ?? '');
}

// The folder a `cd` goes to: one that is there now.
function changeDir(node: Cmd, st: State): string
{
    if (node.assigns.length || node.redirects.length || node.words.length !== 2) bail('a cd with no one folder');
    const inner: Part[] = [];
    const word = noStatus(expand(node.words[1] as ShellWord, st, inner));
    if (inner.length || word.unread || word.glob || !word.text || word.text.startsWith('-')) bail('a cd to an unread folder');
    if (process.env.CDPATH && !/^(?:\/|\.\.?(?:\/|$))/.test(word.text)) bail('a cd while CDPATH is set');
    const target = path.resolve(st.cwd, word.text);
    // Where the folder is not there now, or something was removed or moved before, nobody knows where the shell ends up.
    if (st.gone.count || !isDir(target)) bail('a cd to a folder that may not be there');
    // The shell steps back over a `..` by the text, the system through the link in front of it.
    if (/(?:^|\/)\.\.(?:\/|$)/.test(word.text) && fs.realpathSync.native(path.isAbsolute(word.text) ? word.text : `${st.cwd}/${word.text}`) !== fs.realpathSync.native(target))
        bail('a cd with .. behind a link');
    return target;
}

// Assignments of plain text and values, which cannot fail.
const valuesAlone = (node: ShellNode): boolean =>
    node.kind === 'cmd' && !node.words.length && !node.redirects.length && node.assigns.every((one) => one.value.every((seg) => seg.kind !== 'sub'));
const isCd = (node: ShellNode): node is Cmd => headOf(node) === 'cd';

// Commands in order. A `cd` holds for what follows it where nothing that could fail stands before it in its `&&` chain.
function list(items: { node: ShellNode; op: string }[], st: State): Part[]
{
    const out: Part[] = [];
    let firm = true;                // every `cd` of this chain is sure past it
    let plain = true;               // only a `cd`, a `mkdir` or a value given alone stands before in this chain
    for (let i = 0; i < items.length; i += 1)
    {
        const { node, op } = items[i] as { node: ShellNode; op: string };
        const before = i ? (items[i - 1] as { op: string }).op : '';
        const conditional = before === '&&' || before === '||';
        if (st.lost) bail('a command in an unknown folder');
        if (isCd(node))
        {
            const target = changeDir(node, st);
            out.push(newPart(st, { name: 'cd', rawName: 'cd', argv: [target], bare: [false], text: node.text }));
            firm &&= plain;
            st.cwd = target;
            st.linked = op === '&&';
            if (op === '||') st.lost = true;
        }
        else
        {
            // What stands after `&&` or `||` may not run. After a sure `cd` alone, `&&` runs.
            const unsure = conditional && !(before === '&&' && plain && firm);
            out.push(...evaluate(node, st, unsure));
            if (unsure) forget(st, node);
            if (headOf(node) !== 'mkdir' && !valuesAlone(node)) plain = false;
            if (op && op !== '&&') st.linked = false;
        }
        if (op === '&&') continue;
        if (!firm) st.lost = true;
        firm = true;
        plain = true;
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
        // A pipe inside a loop keeps the loop's find; a loop takes the one that is piped into it.
        const name = readHead(stage);
        if (name) own.found = before.length === 1 && before[0]?.name === 'find' ? { name, part: before[0] } : null;
        runs.push(evaluate(stage, own));
    }
    for (const [i, parts] of runs.entries())
    {
        const next = flat(runs.slice(i + 1).flat());
        for (const part of flat(parts)) { part.next = [...part.next, ...next]; part.piped ||= i > 0; }
    }
    for (const stage of stages) forget(st, stage);
    return runs.flat();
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
    if (node.kind === 'cmd') return command(node, st, conditional);
    if (node.kind === 'list') return list(node.items, st);
    if (node.kind === 'pipe') return pipe(node.stages, st);
    if (node.kind === 'for') return forLoop(node, st);
    // What a loop changes holds inside it and is unsure past it.
    const own = clone(st);
    own.looped = true;
    const parts = [...evaluate(node.cond, own), ...evaluate(node.body, own)];
    forget(st, node);
    return parts;
}

// Every simple command, literal values filled in; null where one word cannot be read.
export function partsOf(commandText: string, cwd: string): Part[] | null
{
    try
    {
        if (commandText.length > COMMAND_MAX || commandText.includes('\0')) return null;
        const tree = readShell(commandText);
        forms(tree, true);
        return evaluate(tree, {
            cwd, lost: false, linked: false, looped: false, vars: new Map(), gone: { count: 0 }, found: null,
            assigned: definers(tree), count: { parts: 0 },
        });
    }
    catch { return null; }
}
