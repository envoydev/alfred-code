// The generator's half of the value templates: each `node "$TMP/repo/<script>" ...` call a walk body writes becomes a mode, a
// list of positional templates and a flag -> value templates map, and the calls of one (script, mode) merge. Pure.
import { SCRIPT_RE, CALL, ARG, QUOTE, VALUE, TEMPLATE, WORD, PATH_VALUE_FLAGS, ACCOUNT } from './constants.mts';
import { readCallWords, type CallWord } from './call-words.mts';

export interface Template
{
    kind: string;
    value?: string;
    suffix?: string;
    repeat?: true;
}
export type FlagEntry = Template | true;
export interface CallShape
{
    mode: string;
    sequences: Template[][];
    flags: Map<string, FlagEntry[]>;
    required: Set<string>;
}
export interface Call
{
    script: string;
    shape: CallShape;
}
interface MergedMode
{
    sequences: Map<string, Template[]>;
    flags: Map<string, Map<string, FlagEntry>>;
    required: Set<string> | null;
}
export type MergedScripts = Map<string, Map<string, MergedMode>>;
export interface TableMode
{
    positionals: Template[][];
    flags: Record<string, FlagEntry[]>;
    required?: string[];
}
export type ScriptsObject = Record<string, Record<string, TableMode>>;

const isFlagWord = (word: CallWord): boolean => word.quote === QUOTE.none && !word.placeholder
    && (ARG.longFlag.test(word.value) || ARG.shortFlag.test(word.value) || word.value === ARG.passthrough);

const literal = (value: string): Template => ({ kind: VALUE.literal, value });
const plain = (kind: string): Template => ({ kind });

// The templates one word of a call stands for: a bare `a|b` is a choice of literals, so it stands for several.
export function classify(word: CallWord): Template[]
{
    const { value, quote, placeholder } = word;
    if (quote === QUOTE.double && value.startsWith(TEMPLATE.tmpPrefix)) return [{ kind: VALUE.runDir, suffix: value.slice(TEMPLATE.tmpPrefix.length) }];
    if (quote === QUOTE.double && value.startsWith(`${WORD.here}${TEMPLATE.segmentSep}`) && placeholder) return [plain(VALUE.cwdPath)];
    if (quote === QUOTE.none && !placeholder && value === WORD.here) return [plain(VALUE.cwdPath)];
    if (placeholder)
    {
        const spaced = quote === QUOTE.single || (quote === QUOTE.double && TEMPLATE.whitespace.test(value));
        return [plain(spaced ? VALUE.phrase : VALUE.word)];
    }
    if (quote === QUOTE.none && value.includes(TEMPLATE.choiceSep)) return value.split(TEMPLATE.choiceSep).map(literal);
    return [literal(value)];
}

// A placeholder a path-valued flag takes: the account's folder where the body says so, else no template at all.
const pathPlaceholder = (flag: string, word: CallWord): Template[] => (flag === ACCOUNT.dirFlag && ACCOUNT.placeholder.test(word.value) ? [plain(VALUE.accountDir)] : []);

const product = (lists: Template[][]): Template[][] => lists.reduce<Template[][]>((rows, alternatives) => rows.flatMap((row) => alternatives.map((one) => [...row, one])), [[]]);

// One call's arguments (the words after the script): { mode, sequences, flags, required } - `flags` maps a flag to the templates
// of its value, `true` for the flag with none, and `required` holds the flags this call writes outside a `[...]` part. The words
// after a `--` are the data of that flag.
export function shapeOfCall(words: readonly CallWord[]): CallShape
{
    const [first] = words;
    const hasMode = first && first.quote === QUOTE.none && !first.placeholder && ARG.modeWord.test(first.value);
    const flags = new Map<string, FlagEntry[]>();
    const positionals: Template[][] = [];
    const required = new Set<string>();
    const note = (flag: string, entry: FlagEntry): Map<string, FlagEntry[]> => flags.set(flag, [...(flags.get(flag) || []), entry]);
    for (let at = hasMode ? 1 : 0; at < words.length; at++)
    {
        const word = words[at] as CallWord;
        if (!isFlagWord(word)) { positionals.push(classify(word).map((entry) => (word.repeat ? { ...entry, repeat: true as const } : entry))); continue; }
        if (!word.optional) required.add(word.value);
        if (word.value === ARG.passthrough)
        {
            const rest = words.slice(at + 1);
            if (rest.length === 0) note(word.value, true);
            for (const data of rest) for (const entry of classify(data)) note(word.value, entry);
            break;
        }
        const next = words[at + 1];
        if (next && !isFlagWord(next))
        {
            if (!flags.has(word.value)) flags.set(word.value, []);
            const entries = PATH_VALUE_FLAGS.has(word.value) && next.placeholder ? pathPlaceholder(word.value, next) : classify(next);
            for (const entry of entries) note(word.value, entry);
            at++;
        }
        else note(word.value, true);
    }
    return { mode: hasMode ? (first as CallWord).value : ARG.noMode, sequences: product(positionals), flags, required };
}

// Every node call of one command text, as { script, shape }.
export function callsOf(text: string): Call[]
{
    const found: Call[] = [];
    for (const match of text.matchAll(SCRIPT_RE))
    {
        if (!CALL.head.test(text.slice(0, match.index))) continue;
        found.push({ script: match[1] as string, shape: shapeOfCall(readCallWords(text.slice(match.index + match[0].length))) });
    }
    return found;
}

const keyOf = (entry: unknown): string => JSON.stringify(entry);

// Adds one call's shape to the merged scripts Map: script -> mode -> { sequences: Map key -> sequence, flags: Map flag -> Map key
// -> entry, required: the flags every call of the mode writes }.
export function mergeCall(scripts: MergedScripts, { script, shape }: Call): void
{
    if (!scripts.has(script)) scripts.set(script, new Map());
    const modes = scripts.get(script) as Map<string, MergedMode>;
    if (!modes.has(shape.mode)) modes.set(shape.mode, { sequences: new Map(), flags: new Map(), required: null });
    const into = modes.get(shape.mode) as MergedMode;
    into.required = into.required ? new Set([...into.required].filter((flag) => shape.required.has(flag))) : new Set(shape.required);
    for (const sequence of shape.sequences) into.sequences.set(keyOf(sequence), sequence);
    for (const [flag, entries] of shape.flags)
    {
        if (!into.flags.has(flag)) into.flags.set(flag, new Map());
        for (const entry of entries) (into.flags.get(flag) as Map<string, FlagEntry>).set(keyOf(entry), entry);
    }
}

const sorted = <Value,>(map: ReadonlyMap<string, Value>): Value[] => [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, value]) => value);

// The merged Map as the table's `scripts` object, every list in a stable order.
export function scriptsObject(scripts: MergedScripts): ScriptsObject
{
    const out: ScriptsObject = {};
    for (const name of [...scripts.keys()].sort())
    {
        const modes = scripts.get(name) as Map<string, MergedMode>;
        const byMode: Record<string, TableMode> = {};
        out[name] = byMode;
        for (const mode of [...modes.keys()].sort())
        {
            const { sequences, flags, required } = modes.get(mode) as MergedMode;
            const flagObject: Record<string, FlagEntry[]> = {};
            for (const flag of [...flags.keys()].sort()) flagObject[flag] = sorted(flags.get(flag) as Map<string, FlagEntry>);
            const entry: TableMode = { positionals: sorted(sequences), flags: flagObject };
            byMode[mode] = entry;
            if ((required as Set<string>).size > 0) entry.required = [...(required as Set<string>)].sort();
        }
    }
    return out;
}
