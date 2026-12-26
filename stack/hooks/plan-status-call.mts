// The words of a plan-status call and of its answer: the flags, the labelled values on stdin, the refusal every rule throws, and
// the reader of a call in a shell command's text. Pure: plan-status-command.mts reads the process.
import {
    BOOL_FLAGS, CALL_ENDS, CALL_LINE_JOIN_RE, CALL_RE, EXIT_REFUSED, FLAG_RE, LABEL_FLAGS, LABEL_FLAG_RE, LABEL_LINE_RE, LABEL_OPENS_RE, UNREAD_REF_RE, VALUE_FLAGS, VERBS,
} from './plan-status-constants.mts';
import type { Ctx, Flags, ParsedCall, PlanRef } from './plan-status-model.mts';

// A call the engine answers with an exit code and one line.
export class Refusal extends Error
{
    code: number;
    line: string;
    constructor(code: number, line: string) { super(line); this.code = code; this.line = line; }
}
export const usage: (line: string) => never = (line) => { throw new Refusal(EXIT_REFUSED, line); };

export const fold = (text: unknown): string => String(text).replace(/\s*\r?\n\s*/g, ' ');
// The code and the message of a thrown value of any kind.
export const codeOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined);
export const messageOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'message' in e ? e.message : undefined);

// Spec 3's stdin rule: a label opening its line starts its value once; every other line continues the value above.
export function parseStdin(text: string, labels: string[]): Record<string, string>
{
    const values: Record<string, string[]> = {};
    let current: string | null = null;
    for (const line of String(text || '').replace(/\r/g, '').split('\n'))
    {
        const m = LABEL_LINE_RE.exec(line);
        const [, label = '', value = ''] = m ?? [];
        if (m && labels.includes(label) && !(label in values)) { current = label; values[current] = [value]; }
        else if (current) values[current]?.push(line);
    }
    return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.join('\n').replace(/\s+$/, '')]));
}

// R4: a value longer than its cap keeps its first cap - 3 characters and ends in '...'.
export const cut = (value: string, cap: number): string => (value.length > cap ? `${value.slice(0, cap - 3)}...` : value);
// The labelled values a verb reads from stdin, each cut at its cap; a label met with an empty value is missing.
export function labelled<K extends string>(stdin: string, caps: Record<K, number>): Partial<Record<K, string>>
{
    const got = parseStdin(stdin, Object.keys(caps));
    return Object.fromEntries(Object.entries(got).filter(([, v]) => v !== '').map(([k, v]) => [k, cut(v, caps[k as K])])) as Partial<Record<K, string>>;
}

export function parseArgs(argv: string[]): { flags: Flags; rest: string[] }
{
    const flags: Flags = {};
    const rest: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i] ?? '';
        if (!a.startsWith('--')) { rest.push(a); continue; }
        const [, name = '', inline] = FLAG_RE.exec(a) ?? [];   // --plan x, or --plan=x
        if (VALUE_FLAGS.includes(name))
        {
            const v = inline ?? argv[i + 1];
            if (v === undefined || (inline === undefined && v.startsWith('--'))) throw new Refusal(EXIT_REFUSED, `--${name} needs a value`);
            flags[name] = v;
            if (inline === undefined) i++;
        }
        else if (BOOL_FLAGS.includes(name) && inline === undefined) flags[name] = true;
        else throw new Refusal(EXIT_REFUSED, `unknown flag ${a}`);
    }
    return { flags, rest };
}

// A verb's label flags taken out of its arguments and added to its stdin as `label: text` lines, after what stdin
// carries; a label given both ways is refused, never merged.
export function labelFlags(verb: string, args: string[], stdin: string): { args: string[]; stdin: string }
{
    const labels = LABEL_FLAGS[verb] || [];
    const kept: string[] = [];
    const given: string[] = [];
    for (let i = 0; i < args.length; i++)
    {
        const arg = args[i] ?? '';
        const m = LABEL_FLAG_RE.exec(arg);
        const name = m && labels.includes(m[1] ?? '') ? m[1] : null;
        if (!m || !name) { kept.push(arg); continue; }
        const v = m[2] !== undefined ? m[2] : args[i + 1];   // --note x, or --note=x
        if (m[2] === undefined) { if (v === undefined || v.startsWith('--')) throw new Refusal(EXIT_REFUSED, `--${name} needs a value`); i++; }
        if (given.some((g) => g.startsWith(`${name}: `))) throw new Refusal(EXIT_REFUSED, `${name}: given twice - as --${name} twice`);
        if (name in parseStdin(stdin, [name])) throw new Refusal(EXIT_REFUSED, `${name}: given twice - as --${name} and on stdin`);
        // a line of the value opening another label would start that label (parseStdin) - refused, never stored half
        const opens = String(v).split(/\r?\n/).slice(1).map((l) => LABEL_OPENS_RE.exec(l)?.[1]).find((l) => l !== undefined && labels.includes(l));
        if (opens) throw new Refusal(EXIT_REFUSED, `--${name} holds a line opening ${opens}: - pass it as its own label`);
        given.push(`${name}: ${v}`);
    }
    if (!given.length) return { args: kept, stdin };
    const head = String(stdin || '');
    return { args: kept, stdin: `${head}${head && !head.endsWith('\n') ? '\n' : ''}${given.join('\n')}\n` };
}

// The plan a verb that takes --plan works on: run() resolves it for each of them (TAKES lists the flag as needed).
export function needPlan(ctx: Ctx): PlanRef
{
    if (ctx.plan === undefined) throw new Refusal(EXIT_REFUSED, `${ctx.verb} needs --plan <ref>`);
    return ctx.plan;
}

// The words of a command line up to its first |, ;, &, < or > outside quotes, each with its quotes removed.
function wordsOf(text: string): string[]
{
    const words: string[] = [];
    let word: string | null = null;
    let quote: string | null = null;
    for (const ch of text)
    {
        if (quote) { if (ch === quote) quote = null; else word = (word === null ? '' : word) + ch; continue; }
        if (ch === '"' || ch === "'") { quote = ch; word = word === null ? '' : word; continue; }
        if (ch === '\n' || CALL_ENDS.includes(ch)) break;
        if (/\s/.test(ch)) { if (word !== null) words.push(word); word = null; continue; }
        word = (word === null ? '' : word) + ch;
    }
    if (word !== null) words.push(word);
    return words;
}

// A plan-status call in a shell command's text, or null: the hooks' one reader of the call.
export function parseCall(command: unknown): ParsedCall | null
{
    if (typeof command !== 'string' || !command) return null;
    const text = command.replace(CALL_LINE_JOIN_RE, '');
    const m = CALL_RE.exec(text);
    if (!m) return null;
    const words = wordsOf(text.slice(m.index + m[0].length));
    const verb = words[0];
    if (verb === undefined || ![...VERBS.write, ...VERBS.read].includes(verb)) return null;
    const valueOf = (flag: string): string | null =>
    {
        const i = words.findIndex((w) => w === flag || w.startsWith(`${flag}=`));
        if (i < 0) return null;
        return (words[i] === flag ? words[i + 1] : words[i]?.slice(flag.length + 1)) ?? null;
    };
    const plan = valueOf('--plan');
    if (plan !== null && UNREAD_REF_RE.test(plan)) return null;
    const namesNone = verb === 'list' || (verb === 'check' && words.includes('--all'));
    if (!namesNone && plan === null) return null;
    return { verb, plan, task: valueOf('--task') };
}
