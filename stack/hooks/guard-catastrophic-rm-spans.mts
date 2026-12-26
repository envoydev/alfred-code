// Where one command ends and the next starts in a text, and the bodies of its command substitutions. It reads the text alone.
import { reader } from './guard-catastrophic-rm-base.mts';
import { MESSAGE_SPAN_PREFIX } from './guard-catastrophic-rm-constants.mts';

// Split at the shell's separators (`;`, `|`, `&`, `&&`, `||`, a newline), kept at the odd indexes, except the ones inside a commit message: a message saying
// `a; rm -rf ..` is text, not a second command. Every other separator splits, quoted or not.
export function splitOutsideMessages(text: string): string[]
{
    const spans = reader().quotedSpans(text);
    const spanAt = (i: number): [number, number] | undefined => spans.find(([from, to]) => from < i && i < to);
    const isMessage = new Map<number, boolean>();
    const parts: string[] = [];
    let last = 0;
    for (const m of text.matchAll(/[;|&]{1,2}|\n/g))
    {
        const span = spanAt(m.index);
        if (span)
        {
            if (!isMessage.has(span[0])) isMessage.set(span[0], MESSAGE_SPAN_PREFIX.test(text.slice(last, span[0])));
            if (isMessage.get(span[0])) continue;
        }
        parts.push(text.slice(last, m.index), m[0]);
        last = m.index + m[0].length;
    }
    parts.push(text.slice(last));
    return parts;
}

// The bodies of the command substitutions in a command - `$( ... )`, `<( ... )`, `>( ... )` and backticks, inside double quotes or outside any - each a script of
// its own with its own `cd`. A single-quoted opening, an escaped one, a `$((` arithmetic opening and a `<(` inside double quotes run nothing and give none. A body
// ends at its own closing parenthesis: one inside quotes or inside a nested substitution does not end it. The scan moves past a body once it has it, so a nested
// body is found when its parent is judged, so the work is linear per level and quadratic in the nesting depth (the dispatcher's 256-level limit bounds it). In PowerShell a backtick is an escape, never a substitution (`$( )` still is one).
export function substitutionBodies(text: string, powershell: boolean): string[]
{
    const bodies: string[] = [];
    let single = false;
    let double = false;
    for (let i = 0; i < text.length; i++)
    {
        const c = text[i];
        if (c === '\\' && !single) { i++; continue; }
        if (c === "'" && !double) { single = !single; continue; }
        if (c === '"' && !single) { double = !double; continue; }
        if (single) continue;
        const open = c === '$' ? text[i + 1] === '(' && text[i + 2] !== '(' : !double && !powershell && (c === '<' || c === '>') && text[i + 1] === '(';
        if (open)
        {
            const end = bodyEnd(text, i + 2, powershell);
            bodies.push(text.slice(i + 2, end));
            i = end;
            continue;
        }
        if (c === '`' && !powershell)
        {
            const end = backtickEnd(text, i + 1);
            bodies.push(text.slice(i + 1, end));
            i = end;
        }
    }
    return bodies;
}
const backtickEnd = (text: string, from: number): number =>
{
    let j = from;
    for (; j < text.length && text[j] !== '`'; j++) if (text[j] === '\\') j++;
    return Math.min(j, text.length);
};
// The index of the parenthesis that closes a body opened before `from` (the text length for an unclosed one), reading its quotes and its nested groups.
function bodyEnd(text: string, from: number, powershell: boolean): number
{
    let depth = 0;
    for (let j = from; j < text.length; j++)
    {
        const c = text[j];
        if (c === '\\') { j++; continue; }
        if (c === "'") { const close = text.indexOf("'", j + 1); if (close < 0) continue; j = close; continue; } // a quote that never closes (an apostrophe in a comment, `$'it\'s'`) is a plain character
        if (c === '"') { j = quoteEnd(text, j + 1, powershell); continue; }
        if (c === '`' && !powershell) { j = backtickEnd(text, j + 1); continue; }
        if (c === '(') depth++;
        else if (c === ')') { if (depth === 0) return j; depth--; }
    }
    return text.length;
}
// The index of the double quote that closes a string opened before `from`; a substitution inside it has its own quotes and parentheses.
function quoteEnd(text: string, from: number, powershell: boolean): number
{
    for (let j = from; j < text.length; j++)
    {
        const c = text[j];
        if (c === '\\') { j++; continue; }
        if (c === '"') return j;
        if (c === '$' && text[j + 1] === '(') { j = bodyEnd(text, j + 2, powershell); continue; }
        if (c === '`' && !powershell) j = backtickEnd(text, j + 1);
    }
    return text.length;
}
