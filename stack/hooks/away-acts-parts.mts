// away-acts-parts.mts - a shell command as its simple commands, for the away judge: each word as the shell would hand it over,
// each command in the folder it runs in. A value or a folder the text does not settle is never guessed: the word reads as unread,
// or the whole command as null.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { readShell } from './away-acts-grammar.mts';
import { bareWord, Unread } from './away-acts-lex.mts';
import { BUILTINS, COMMAND_MAX, COMMAND_UNREAD, ENV_NAMES, KNOWN_VARS, LOOP_VALUES_MAX, PARTS_MAX, REMOVES, UNREAD_VERBS } from './away-acts-reads-constants.mts';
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
interface Expanded { text: string; unread: boolean; bare: boolean; glob: boolean; from: string; empty: boolean }
type Cmd = Extract<ShellNode, { kind: 'cmd' }>;

const bail = (why: string): never => { throw new Unread(why); };
const ownName = (name: string): boolean => process.env[name] !== undefined || ENV_NAMES.test(name);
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

const readNames = (words: readonly ShellWord[]): string[] => words.slice(1).map(bareWord).filter((w) => /^[A-Za-z_]\w*$/.test(w));
const holdsCd = (node: ShellNode): boolean =>
{
    let found = false;
    walk(node, (n) => { if (n.kind === 'cmd' && bareWord(n.words[0]) === 'cd') found = true; });
    return found;
};

// How many `read` commands of a subtree give the name a value.
const readsOf = (node: ShellNode, name: string): number =>
{
    let count = 0;
    walk(node, (n) => { if (n.kind === 'cmd' && bareWord(n.words[0]) === 'read' && readNames(n.words).includes(name)) count += 1; });
    return count;
};

// The names a subtree gives a value, by how.
function definers(node: ShellNode): { assigns: Map<string, number>; loops: Set<string>; reads: Set<string>; prefixes: Set<string> }
{
    const out = { assigns: new Map<string, number>(), loops: new Set<string>(), reads: new Set<string>(), prefixes: new Set<string>() };
    walk(node, (n) =>
    {
        if (n.kind === 'for') out.loops.add(n.name);
        if (n.kind !== 'cmd') return;
        for (const { name } of n.assigns)
        {
            if (n.words.length) out.prefixes.add(name);
            else out.assigns.set(name, (out.assigns.get(name) ?? 0) + 1);
        }
        if (bareWord(n.words[0]) === 'read') for (const name of readNames(n.words)) out.reads.add(name);
    });
    return out;
}
const namesOf = (node: ShellNode): string[] => { const d = definers(node); return [...d.assigns.keys(), ...d.loops, ...d.reads]; };
const forget = (st: State, node: ShellNode): void => { for (const name of namesOf(node)) st.vars.set(name, { kind: 'unread' }); };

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
    const out: Expanded = { text: '', unread: false, bare: false, glob: false, from: '', empty: false };
    const unread = (quoted: boolean): void => { out.text += '\0'; out.unread = true; out.bare ||= !quoted; };
    let quotedSome = false;
    // The quotes around a variable leave an empty text beside it.
    const whole = word.filter((seg) => seg.kind !== 'lit' || seg.text).length === 1;
    for (const seg of word)
    {
        if (seg.kind !== 'sub' && seg.kind !== 'special' && seg.quoted) quotedSome = true;
        if (seg.kind === 'lit') { out.text += seg.text; out.glob ||= !seg.quoted && /[*?[]/.test(seg.text); }
        else if (seg.kind === 'special') unread(seg.quoted);
        else if (seg.kind === 'sub') { inner.push(...evaluate(seg.body, clone(st))); unread(seg.quoted); }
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
    out.empty = !out.text && !quotedSome;
    return out;
}

function redirectsOf(list: readonly ShellRedirect[], st: State, inner: Part[]): { redirects: Redirect[]; fed: string }
{
    const redirects: Redirect[] = [];
    let fed = '';
    for (const one of list)
    {
        if (one.op === 'heredoc')
        {
            fed += `${one.body ?? ''}\n`;
            if (one.unread) redirects.push({ target: '\0', reads: true });
            continue;
        }
        const word = expand(one.word ?? [], st, inner);
        if (one.op !== 'herestring') redirects.push({ target: word.unread ? '\0' : word.text, reads: one.op === 'read' });
        else { fed += `${word.text}\n`; if (word.unread) redirects.push({ target: '\0', reads: true }); }
    }
    return { redirects, fed };
}

function newPart(st: State, fields: Partial<Part>): Part
{
    if (++st.count.parts > PARTS_MAX) bail('too many commands');
    return {
        name: '', rawName: '', argv: [], fed: '', cwd: st.cwd, next: [], piped: false, looped: st.looped, spoiled: false, bare: [], dash: false,
        redirects: [], inner: [], names: null, linked: st.linked, text: '', ...fields,
    };
}

const nameRe = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\[!/g, '[^').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`);
// Whether a glob word can hand the program a name that opens with `-`, by the names in its folder now.
function dashed(word: string, cwd: string): boolean
{
    if (!/^[*?[]/.test(word)) return false;
    const first = word.split('/')[0] as string;
    const re = nameRe(first);
    return fs.readdirSync(cwd).some((name) => name.startsWith('-') && re.test(name));
}

function assignAlone(node: Cmd, st: State, conditional: boolean): Part[]
{
    const inner: Part[] = [];
    for (const { name, value } of node.assigns)
    {
        // A name the shell or a program reads by itself stays changed for everything after.
        if (ownName(name)) bail(`${name} is changed for the rest`);
        const word = expand(value, st, inner);
        st.vars.set(name, conditional || word.unread ? { kind: 'unread' } : { kind: 'lit', text: word.text });
    }
    const { redirects, fed } = redirectsOf(node.redirects, st, inner);
    return inner.length || redirects.length ? [newPart(st, { inner, redirects, fed, text: node.text })] : [];
}

function command(node: Cmd, st: State, conditional: boolean): Part[]
{
    if (!node.words.length)
    {
        if (!node.assigns.length) bail('a redirect with no command');
        return assignAlone(node, st, conditional);
    }
    const inner: Part[] = [];
    const head = bareWord(node.words[0]);
    const spoiled = node.assigns.some(({ name }) => ownName(name) && !(name === 'IFS' && head === 'read'));
    if (spoiled && (!head || BUILTINS.has(head) || UNREAD_VERBS.has(head))) bail('an assignment that stays');
    // An assignment before a command is not filled in; only what runs inside it is read.
    for (const { value } of node.assigns) for (const seg of value) if (seg.kind === 'sub') inner.push(...evaluate(seg.body, clone(st)));
    const words = node.words.map((word) => expand(word, st, inner)).filter((word) => !word.empty);
    const first = words.shift() ?? bail('a command with no name');
    const rawName = first.unread ? '\0' : first.text;
    const name = rawName.slice(rawName.lastIndexOf('/') + 1);
    const argv = words.map((word) => word.text);
    if (UNREAD_VERBS.has(rawName) || (name === 'command' && argv.some((a) => COMMAND_UNREAD.has(a) || UNREAD_VERBS.has(a)))) bail(`${name} is not read past`);
    if (rawName === 'printf' && argv[0]?.startsWith('-v')) bail('printf -v');
    const unreadWords = words.filter((word) => word.unread);
    const { redirects, fed } = redirectsOf(node.redirects, st, inner);
    const part = newPart(st, {
        name, rawName, argv, fed, spoiled, redirects, inner, text: node.text,
        bare: words.map((word) => word.unread && word.bare),
        dash: words.some((word) => word.glob && dashed(word.text, st.cwd)),
        names: st.found && unreadWords.length && unreadWords.every((word) => word.from === st.found?.name) ? st.found.part : null,
    });
    if (rawName === 'read') for (const word of readNames(node.words)) st.vars.set(word, { kind: 'unread' });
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
    const word = expand(node.words[1] as ShellWord, st, inner);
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
const isCd =(node: ShellNode): node is Cmd => node.kind === 'cmd' && node.words.length > 0 && bareWord(node.words[0]) === 'cd';
const headOf = (node: ShellNode | undefined): string => (node?.kind === 'cmd' ? bareWord(node.words[0]) : '');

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
        if (isCd(node))
        {
            if (st.lost) bail('a command in an unknown folder');
            const { target, there, made } = changeDir(node, st);
            out.push(newPart(st, { name: 'cd', rawName: 'cd', argv: [target], bare: [false], text: node.text }));
            const exits = op === '||' && headOf(items[i + 1]?.node) === 'exit';
            firm &&= before !== '||' && plain && (made || there || exits);
            moved = true;
            st.cwd = target;
            st.linked = op === '&&';
            if (op === '||' && !exits) st.lost = true;
        }
        else
        {
            if (st.lost && !(headOf(node) === 'exit' && before === '||')) bail('a command in an unknown folder');
            // What stands after `&&` or `||` may not run, and what stands before `&` runs in a shell of its own. After a sure
            // `cd` or a `mkdir -p` alone, `&&` runs.
            const unsure = (conditional && !(before === '&&' && plain && firm)) || op === '&';
            out.push(...evaluate(node, st, unsure));
            if (unsure) { forget(st, node); st.lost ||= holdsCd(node); }
            if (headOf(node) !== 'mkdir' && !valuesAlone(node)) plain = false;
            if (op && op !== '&&' && !(op === '||' && headOf(items[i + 1]?.node) === 'exit')) st.linked = false;
        }
        if (op === '&&' || (op === '||' && headOf(items[i + 1]?.node) === 'exit')) continue;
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
        const loop = stage.kind === 'while' && stage.cond.kind === 'list' && stage.cond.items.length === 1 ? stage.cond.items[0]?.node : undefined;
        const taken = loop?.kind === 'cmd' && headOf(loop) === 'read' ? readNames(loop.words) : [];
        // A pipe inside a loop keeps the loop's find. A loop of its own takes its own, where one `read` alone gives the name a value.
        if (taken.length)
        {
            const name = taken[0] as string;
            const one = taken.length === 1 && name !== 'REPLY' && readsOf(stage, name) === 1;
            own.found = one && before.length === 1 && before[0]?.name === 'find' ? { name, part: before[0] } : null;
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
    if (ownName(node.name)) bail(`a loop over ${node.name}`);
    const inner: Part[] = [];
    const values: Value[] = node.words.map((word) => expand(word, st, inner)).filter((word) => !word.empty)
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
        if (commandText.length > COMMAND_MAX) return null;
        const tree = readShell(commandText);
        const found = definers(tree);
        for (const [name, times] of found.assigns) if (times > 1 || found.loops.has(name) || found.reads.has(name)) return null;
        for (const name of found.loops) if (found.reads.has(name)) return null;
        const assigned = new Set([...found.assigns.keys(), ...found.loops, ...found.reads, ...found.prefixes]);
        return evaluate(tree, {
            cwd, lost: false, linked: false, looped: false, vars: new Map(), made: new Map(), gone: { count: 0 }, found: null, assigned, count: { parts: 0 },
        });
    }
    catch { return null; }
}
