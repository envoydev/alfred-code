// The grammar of a typed selection: the words after a command's name to the names they add and drop. Pure - no catalog, no file.
import { AREA_COUNT, AREA_WORDS, DOCS_COMMANDS, DOCS_FLAG, DOCS_VALUES, DOCS_WORD, FILLER, LAYER_WORDS, STRANGE_CHAR, TURNING, VERBS } from './constants.mts';
import type { Command, Layer, NamingAnswer, Parsed, Typed, Verb } from './types.mts';

const own = <T,>(table: Record<string, T>, word: string): T | undefined => (Object.hasOwn(table, word) ? table[word] : undefined);
const wrong = (problem: string): Parsed => ({ kind: 'wrong', problem });

// The names of one group, each with the layer word that covers it: a group that starts with a layer word reads each word
// forward, any other reads it back. `bare` holds the layer words that cover no name.
function covered(words: string[]): { names: { name: string; layer: Layer | null }[]; bare: string[] }
{
    const forward = own(LAYER_WORDS, words[0] ?? '') !== undefined;
    const names: { name: string; layer: Layer | null }[] = [];
    const bare: string[] = [];
    let word: string | null = null;
    let count = 0;
    let waiting: string[] = [];
    for (const w of words)
    {
        const layer = own(LAYER_WORDS, w);
        if (layer === undefined)
        {
            if (forward) { names.push({ name: w, layer: own(LAYER_WORDS, word ?? '') ?? null }); count += 1; }
            else waiting.push(w);
            continue;
        }
        if (forward)
        {
            if (word !== null && count === 0) bare.push(word);
            word = w;
            count = 0;
            continue;
        }
        if (waiting.length === 0) bare.push(w);
        for (const name of waiting) names.push({ name, layer });
        waiting = [];
    }
    if (forward && word !== null && count === 0) bare.push(word);
    for (const name of waiting) names.push({ name, layer: null });
    return { names, bare };
}

// `status`: areas by word, by number or by a row's name.
function areas(words: string[]): Parsed
{
    const verb = words.find((w) => own(VERBS, w) !== undefined);
    if (verb !== undefined) return wrong(`status changes nothing, so it takes no '${verb}' - /alfred-code:configure adds and drops`);
    const numbers: number[] = [];
    const rest: string[] = [];
    for (const w of words)
    {
        if (w === 'all') numbers.push(...Array.from({ length: AREA_COUNT }, (_, i) => i + 1));
        else if (own(AREA_WORDS, w) !== undefined) numbers.push(own(AREA_WORDS, w) as number);
        else if (/^\d+$/.test(w))
        {
            if (Number(w) < 1 || Number(w) > AREA_COUNT) return wrong(`'${w}' is no area - they are 1 to ${AREA_COUNT}`);
            numbers.push(Number(w));
        }
        else rest.push(w);
    }
    const { names, bare } = covered(rest);
    return { kind: 'areas', numbers, layers: bare.map((w) => LAYER_WORDS[w] as Layer), typed: names.map((n) => ({ verb: 'add', ...n })) };
}

/** The words typed after a command's name. `wrong` is the line that goes under the command's usage line. */
export function parse(text: string, command: Command): Parsed
{
    let rest = text;
    const flag = DOCS_COMMANDS.has(command) ? DOCS_FLAG.exec(rest) : null;
    if (flag)
    {
        const value = (flag[1] ?? flag[2] ?? '').toLowerCase();
        if (value !== '' && !DOCS_VALUES.has(value)) return wrong(`'${value}' is no docs versioning - it is git or local`);
        rest = `${rest.slice(0, flag.index)} ${rest.slice(flag.index + flag[0].length)}`;
    }
    // A full stop or a colon behind a name is the sentence's, not the name's.
    const all = rest.toLowerCase().split(/[\s,]+/).map((w) => w.replace(/[.:]+$/, ''));
    // Before the characters: `don't` is said as what it is. A name that only holds such a word is another word.
    const against = command === 'status' ? undefined : all.map((w) => w.replace(/['\u2019]/g, '')).find((w) => TURNING.has(w));
    if (against !== undefined) return wrong(`'${against}' is not read - a line holds names to add or drop, and nothing that limits or turns them`);
    const strange = STRANGE_CHAR.exec(rest);
    if (strange) return wrong(`'${strange[0]}' is in no item's name`);
    const words = all.filter((w) => w !== '' && !FILLER.has(w));
    if (words.length === 0) return { kind: 'none' };
    const other = words.find((w) => w.startsWith('-'));
    if (other !== undefined) return wrong(`'${other}' is no flag of this command`);
    if (command === 'status') return areas(words);
    if (DOCS_COMMANDS.has(command) && words.includes(DOCS_WORD)) return wrong('one line asks for docs versioning and for a change - type them as two');

    const groups: { said: string; verb: Verb; words: string[] }[] = [];
    if (command === 'uninstall' && own(VERBS, words[0] ?? '') === undefined) groups.push({ said: 'uninstall', verb: 'drop', words: [] });
    for (const w of words)
    {
        const verb = own(VERBS, w);
        if (verb !== undefined) { groups.push({ said: w, verb, words: [] }); continue; }
        const group = groups.at(-1);
        if (!group) return wrong(`'${w}' stands before any add or drop`);
        group.words.push(w);
    }
    const typed: Typed[] = [];
    for (const group of groups)
    {
        if (command === 'uninstall' && group.verb === 'add') return wrong('uninstall adds nothing - /alfred-code:configure adds an item');
        if (group.words.length === 0) return wrong(`'${group.said}' names no item`);
        const { names, bare } = covered(group.words);
        if (bare.length > 0) return wrong(`'${bare[0]}' names no item`);
        for (const n of names)
            if (!typed.some((t) => t.verb === group.verb && t.name === n.name && t.layer === n.layer)) typed.push({ verb: group.verb, ...n });
    }
    const both = typed.find((t) => t.verb === 'add' && typed.some((o) => o.verb === 'drop' && o.name === t.name));
    if (both) return wrong(`'${both.name}' stands in an add and in a drop`);
    return { kind: 'change', typed };
}

/** The line after the naming answers: the asked name leaves its list, and each picked row is a group of its own at the end. */
export function withAnswers(typed: Typed[], answers: NamingAnswer[]): Typed[]
{
    let out = typed;
    for (const { asked, picks } of answers)
    {
        const was = out.find((t) => t.name === asked);
        if (!was) continue;
        out = [...out.filter((t) => t.name !== asked), ...picks.map((p) => ({ verb: was.verb, name: p.name, layer: p.layer }))];
    }
    return out;
}

/** Whether a call's words name the same rows as the typed line does. `loose` names the picked rows whose layer the reader of the answers does not know. */
export function sameLine(typed: Typed[], words: Typed[], loose: ReadonlySet<string> = new Set()): boolean
{
    const same = (a: Typed, b: Typed): boolean => a.verb === b.verb && a.name === b.name && (a.layer === b.layer || loose.has(a.name));
    return typed.every((t) => words.some((w) => same(t, w))) && words.every((w) => typed.some((t) => same(t, w)));
}
