// A small reader for the narrow shell the walk uses: words, `;` `&&` `||` `|`, one `( ... )` group, `> file` and `2>&1`.
// Anything else - a `$`, a backtick, a glob, a `<`, a lone `&` - is not read, and the reader returns null. Pure.
import { SHELL, OP, LIST_OPS, SINGLE_OPS, BOUNDARY_CHARS, TOKEN, KIND, QUOTE } from './constants.mts';

export interface Token
{
    type: string;
    value: string;
    quote?: string;
    label?: boolean;
}
export interface Command
{
    words: Token[];
    out: Token | null;
    err: boolean;
}
export type Element = { kind: typeof KIND.pipeline; commands: Command[] } | { kind: typeof KIND.group; list: ShellList };
export interface ShellList
{
    elements: Element[];
    seps: string[];
}
interface Read<T>
{
    token: T;
    next: number;
}

const isBoundary = (ch: string | undefined): boolean => ch === undefined || BOUNDARY_CHARS.has(ch);

function readQuoted(text: string, start: number): Read<Token> | null
{
    const quote = text[start] as string;
    const end = text.indexOf(quote, start + 1);
    if (end < 0 || !isBoundary(text[end + 1])) return null;
    const value = text.slice(start + 1, end);
    if (quote === QUOTE.single) return { token: { type: TOKEN.word, value, quote }, next: end + 1 };
    if (!SHELL.unsafeInDouble.test(value)) return { token: { type: TOKEN.word, value, quote }, next: end + 1 };
    if (SHELL.echoLabel.test(value)) return { token: { type: TOKEN.word, value, quote, label: true }, next: end + 1 };
    return null;
}

function readBare(text: string, start: number): Read<Token> | null
{
    let end = start;
    while (end < text.length && SHELL.bareChar.test(text[end] as string)) end++;
    if (end === start || !isBoundary(text[end])) return null;
    return { token: { type: TOKEN.word, value: text.slice(start, end), quote: QUOTE.none }, next: end };
}

function readOperator(text: string, start: number): Read<Token> | null
{
    const pair = text.slice(start, start + 2);
    if (pair === OP.and || pair === OP.or) return { token: { type: TOKEN.op, value: pair }, next: start + 2 };
    const ch = text[start] as string;
    if (SINGLE_OPS.has(ch)) return { token: { type: TOKEN.op, value: ch }, next: start + 1 };
    return null;
}

function scan(text: string): Token[] | null
{
    const tokens: Token[] = [];
    let i = 0;
    while (i < text.length)
    {
        const ch = text[i] as string;
        if (ch === SHELL.space) { i++; continue; }
        let read: Read<Token> | null;
        if (text.startsWith(OP.stderrToOut, i) && isBoundary(text[i + OP.stderrToOut.length]))
            read = { token: { type: TOKEN.op, value: OP.stderrToOut }, next: i + OP.stderrToOut.length };
        else if (ch === QUOTE.double || ch === QUOTE.single) read = readQuoted(text, i);
        else read = readOperator(text, i) || readBare(text, i);
        if (!read) return null;
        tokens.push(read.token);
        i = read.next;
    }
    return tokens;
}

const isOp = (token: Token | undefined, value: string): boolean => token !== undefined && token.type === TOKEN.op && token.value === value;

// One command: its words, an optional `> file` and an optional `2>&1`, and nothing after a redirect.
function readCommand(tokens: Token[], start: number): { command: Command; next: number } | null
{
    const command: Command = { words: [], out: null, err: false };
    let i = start;
    while (i < tokens.length)
    {
        const token = tokens[i] as Token;
        if (token.type === TOKEN.word)
        {
            if (command.out || command.err) return null;
            command.words.push(token);
            i++;
        }
        else if (isOp(token, OP.redirect))
        {
            const target = tokens[i + 1];
            if (command.out || !target || target.type !== TOKEN.word) return null;
            command.out = target;
            i += 2;
        }
        else if (isOp(token, OP.stderrToOut))
        {
            if (command.err) return null;
            command.err = true;
            i++;
        }
        else break;
    }
    return command.words.length ? { command, next: i } : null;
}

function readPipeline(tokens: Token[], start: number): { element: Element; next: number } | null
{
    const commands: Command[] = [];
    let i = start;
    for (;;)
    {
        const read = readCommand(tokens, i);
        if (!read) return null;
        commands.push(read.command);
        i = read.next;
        if (!isOp(tokens[i], OP.pipe)) return { element: { kind: KIND.pipeline, commands }, next: i };
        i++;
    }
}

// A list of pipelines and groups joined by `;` `&&` `||`: { list: { elements, seps }, next }. A group holds no group.
function readList(tokens: Token[], start: number, inGroup: boolean): { list: ShellList; next: number } | null
{
    const elements: Element[] = [];
    const seps: string[] = [];
    let i = start;
    for (;;)
    {
        let element: Element;
        if (isOp(tokens[i], OP.open))
        {
            if (inGroup) return null;
            const inner = readList(tokens, i + 1, true);
            if (!inner) return null;
            element = { kind: KIND.group, list: inner.list };
            i = inner.next;
        }
        else
        {
            const read = readPipeline(tokens, i);
            if (!read) return null;
            element = read.element;
            i = read.next;
        }
        elements.push(element);
        const token = tokens[i];
        if (!token) return inGroup ? null : { list: { elements, seps }, next: i };
        if (isOp(token, OP.close)) return inGroup ? { list: { elements, seps }, next: i + 1 } : null;
        if (token.type !== TOKEN.op || !LIST_OPS.has(token.value)) return null;
        seps.push(token.value);
        i++;
    }
}

export function parse(text: string): ShellList | null
{
    const tokens = scan(text);
    if (!tokens || !tokens.length) return null;
    const read = readList(tokens, 0, false);
    return read ? read.list : null;
}
