// What a word of a recursive `rm` or a `git worktree remove` can be once the shell fills its variables.
import { reader } from './guard-catastrophic-rm-base.mts';
import { DEPTH_MAX, HEAD_USE_RE, INLINE_SHELL_RE, MAKES_NOTHING_RE, MKTEMP_RE, POSITIONAL_RE, RAW_WORD_RE, SETS_POSITIONALS_RE, SHELL_FILLED_RE, SPECIAL_VAR_RE, SUBSTITUTION_RE, UP_RE, USE_RE, WORDS_MAX } from './guard-catastrophic-rm-constants.mts';
import type { AssignEvent } from './shell-writes.mts';
import type { GitRead } from './guard-catastrophic-rm-types.mts';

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
export function readingOf(read: GitRead): Reading
{
    let held = READINGS.get(read);
    if (!held) READINGS.set(read, (held = { bindings: new Map(), fillings: new Map(), hidden: null, stands: new Map() }));
    return held;
}
export function bindingOf(read: GitRead, name: string): Binding
{
    const { bindings } = readingOf(read);
    let binding = bindings.get(name);
    if (!binding) bindings.set(name, (binding = readBinding(read, name)));
    return binding;
}
function readBinding(read: GitRead, name: string): Binding
{
    const { command } = read;
    const sets = (read.parsed?.assignEvents ?? []).filter((event) => event.kind === 'set' && event.name === name);
    const lists = [...command.matchAll(new RegExp(String.raw`\b(?:for|select)[ \t]+${name}[ \t]+in\b((?:[^;\n\\]|\\[\s\S])*)`, 'g'))]
        .map((m) => ({
            words: ((m[1] as string).replace(/\\\r?\n/g, ' ').match(RAW_WORD_RE) ?? []).map((raw) => ({ text: reader().shellWords(raw)[0] ?? '', split: reader().splitsUnquoted(raw) })),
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
    // function bodies are known to the second reading alone
    for (const parsed of [read.parsed, ...(read.others ?? []).map((other) => other.parsed)])
    {
        const held = parsed ? reader().callWords(parsed, name === 'args' ? '$args' : `$${name}`, at) : null;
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
export function fill(read: GitRead, text: string, at: number, depth: number): Filled[] | null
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
// A word without its substitutions: what a command inside one names is no name of the word's.
export function outsideSubstitutions(word: string): string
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
export function foldersOf(read: GitRead, word: string, at: number, useAt: number, depth: number): string[] | null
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
