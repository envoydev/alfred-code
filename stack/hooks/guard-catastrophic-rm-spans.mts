// Where one command ends and the next starts in a text, and the bodies of its command substitutions. It reads the text alone.
import { reader } from './guard-catastrophic-rm-base.mts';
import { BRACE_WORDS_RE, DEFINES_RE, DOC_STEP_CUT_RE, EARLIER_STEP_RE, EDITOR_NAMED_RE, RUNS_LATER_RE,FEEDS_SHELL_RE, GH_SPAN_PREFIX, GROUPS_RE, LAST_WORD_RE, LATER_STEP_RE, MESSAGE_DOC_RE, MESSAGE_FLAG_RE, MESSAGE_HEAD_RE, MESSAGE_SPAN_PREFIX,NO_FILE_REDIRECT_RE, NO_FILE_RE, OPENER_REST_RE,
    OPTION_TEXT_RE, PATTERN_WORD_RE, PIPE_RE, PRINTED_DOC_RE, PRINT_SPAN_PREFIX, REDIRECT_TO_RE, RUN_FOLDER_RE, SEARCH_SPAN_PREFIX, SPAN_PREFIX_MAX, SPAN_STEP_KEEPS_RE, SPAN_STEP_RE, TEE_RE, TEXT_FILE_RE } from './guard-catastrophic-rm-constants.mts';

const CUTS = [';', '|', '&', '\n'];
const holdsCut = (text: string): boolean => CUTS.some((mark) => text.includes(mark));
// The command with each quoted text as x characters.
function bareOf(text: string, spans: [number, number][] = reader().quotedSpans(text)): string
{
    const chars = text.split('');
    for (const [from, to] of spans) chars.fill('x', from, to);
    return chars.join('');
}
// Where the last separator before a place stands, -1 with none; for places asked in rising order, so the text is read once.
function cutsBefore(bare: string): (from: number) => number
{
    let at = 0;
    let last = -1;
    return (from) =>
    {
        for (; at < from; at++) if (CUTS.includes(bare[at] as string)) last = at;
        return last;
    };
}
// MESSAGE_SPAN_PREFIX on `text.slice(start, from)`, for places asked in rising order, so one call with many quoted texts is
// not read again for each. The flag is the last word before the place, and the git call that opens it is read once per
// start, on `text.slice(start, end)`.
function messageOpens(text: string): (start: number, from: number, end?: number) => boolean
{
    let at = 0;
    let word = -1;
    let blank = true;
    let read = -1;
    let opened = -1;
    return (start, from, end = from) =>
    {
        for (; at < from; at++)
        {
            const space = /\s/.test(text[at] as string);
            if (blank && !space) word = at;
            blank = space;
        }
        if (read !== start)
        {
            const head = MESSAGE_HEAD_RE.exec(text.slice(start, end));
            read = start;
            opened = head ? start + head[0].length : -1;
        }
        return opened >= 0 && word - 1 >= opened && MESSAGE_FLAG_RE.test(text.slice(word - 1, from));
    };
}
// Whether a commit message is only kept: no function or alias, nothing that runs a text, and no `$_`. A quoted program name
// (`| "sh"`) is read, so only the quoted texts of more than one word are taken out.
export function keepsMessages(text: string): boolean
{
    const spans = reader().quotedSpans(text);
    const seen = bareOf(text, spans.filter(([from, to]) => /[\s;&|]/.test(text.slice(from, to))));
    const bare = bareOf(text, spans);
    if (DEFINES_RE.test(bare) || LAST_WORD_RE.test(text) || EDITOR_NAMED_RE.test(seen.replace(/['"\\]/g, ''))) return false;
    // only what stands behind the first message can run it, unless a loop or a background step stands before it
    const cutAt = cutsBefore(bare);
    const opens = messageOpens(text);
    const first = spans.find(([from]) => opens(cutAt(from) + 1, from, text.length));
    const behind = first && !RUNS_LATER_RE.test(seen.slice(0, first[0]));
    // the `x` keeps the cut from reading as the start of a step
    return !FEEDS_SHELL_RE.test((behind ? `x${seen.slice(first[1])}` : seen).replace(/['"\\]/g, ''));
}
// Whether no step of the command can run or keep a text it prints or searches for. `bare`: the command with its quoted
// texts as x characters.
function staysData(text: string, bare: string, spans: [number, number][]): boolean
{
    const clean = bare.replace(NO_FILE_REDIRECT_RE, (redirect) => ' '.repeat(redirect.length));
    // `$'...'` can spell an option with no character of it
    const spelled = spans.some(([from]) => text[from - 1] === '$');
    if (spelled || GROUPS_RE.test(bare) || BRACE_WORDS_RE.test(bare) || LAST_WORD_RE.test(text) || /[<>]/.test(clean)) return false;
    return [...clean.matchAll(/[^;&|\n]+/g)].every(({ 0: step, index }) => !step.trim()
        || (SPAN_STEP_RE.test(step) && !SPAN_STEP_KEEPS_RE.test(text.slice(index, index + step.length).replace(NO_FILE_REDIRECT_RE, '').replace(/['"\\]/g, ''))));
}
// The command with each quoted text nothing runs as x characters (audit 2026-12-25, B14-5): a commit message where it is
// only kept, and the words `gh` sends, a search's pattern or what echo or printf prints where every step is of the set
// above, a printed line with no pipe besides. A text with no separator in it is no second command and stays.
export function dataBlanked(text: string): string
{
    const spans = reader().quotedSpans(text);
    const held = spans.filter(([from, to]) => holdsCut(text.slice(from, to)));
    if (!held.length) return text;
    const bare = bareOf(text, spans);
    const [keeps, data, piped] = [keepsMessages(text), staysData(text, bare, spans), PIPE_RE.test(bare)];
    const out = text.split('');
    const cutAt = cutsBefore(bare);
    for (const [from, to] of held)
    {
        const cut = cutAt(from);
        // a step that starts further back than this is not read
        if (from > SPAN_PREFIX_MAX && cut < from - SPAN_PREFIX_MAX) continue;
        const before = text.slice(cut + 1, from);
        // a quoted option before the pattern (`--o"p=...`) is read with its quotes off
        const pattern = SEARCH_SPAN_PREFIX.test(before.replace(/['"\\]/g, '')) && PATTERN_WORD_RE.test(before) && !OPTION_TEXT_RE.test(text.slice(from, to));
        if ((keeps && MESSAGE_SPAN_PREFIX.test(before))
            || (data && (GH_SPAN_PREFIX.test(before) || pattern || (!piped && PRINT_SPAN_PREFIX.test(before))))) out.fill('x', from + 1, to - 1);
    }
    return out.join('');
}
// Whether no step behind a printed heredoc can run its text: the rest of the opener's own command, then each later step.
function isLeftAlone(text: string, openEnd: number, lineEnd: number, end: number): boolean
{
    const [own = '', ...later] = `${text.slice(openEnd, lineEnd)}\n${text.slice(end)}`.split(/[;&|\n]/);
    return OPENER_REST_RE.test(own) && later.every((step) => LATER_STEP_RE.test(step));
}
// Whether each file a printed heredoc is written to is one nothing runs; true for one that only goes to the screen.
function writtenAsText(before: string, rest: string): boolean
{
    const command = `${before.split(DOC_STEP_CUT_RE).pop()} ${rest.split(DOC_STEP_CUT_RE)[0]}`;
    const redirected = [...command.matchAll(REDIRECT_TO_RE)].map((m) => m[1] as string);
    const teed = TEE_RE.test(command) ? command.replace(REDIRECT_TO_RE, ' ').trim().split(/\s+/).slice(1).filter((word) => !/^-|^\d$/.test(word)) : [];
    return [...redirected, ...teed].map((word) => word.replace(/['"]/g, '')).every((file) => NO_FILE_RE.test(file) || (TEXT_FILE_RE.test(file) && !RUN_FOLDER_RE.test(file)));
}
// The command without what only a person reads (B14-6): the body of a heredoc that is printed, a comment and the texts above.
export function prose(text: string): string
{
    const all = reader().heredocsOf(text);
    // what stands around the bodies says whether a message is only kept
    const kept = all.length > 0 && keepsMessages(reader().blankHeredocs(text, all));
    const docs = all.filter((doc) =>
    {
        const before = text.slice(0, doc.index);
        if (doc.index > SPAN_PREFIX_MAX) return false;
        if (MESSAGE_DOC_RE.test(before)) return kept && !text.slice(doc.openEnd, doc.lineEnd).includes('|');
        return PRINTED_DOC_RE.test(before) && before.split(/[;&|\n]/).slice(0, -1).every((step) => EARLIER_STEP_RE.test(step) || LATER_STEP_RE.test(step))
            && writtenAsText(before, text.slice(doc.openEnd, doc.lineEnd)) && isLeftAlone(text, doc.openEnd, doc.lineEnd, doc.end);
    });
    return dataBlanked(reader().blankComments(docs.length ? reader().blankHeredocs(text, docs) : text));
}
// Whether a separator stands inside a quoted text: the cuts then leave halves of it.
export const cutsQuotes = (text: string): boolean => reader().quotedSpans(text).some(([from, to]) => holdsCut(text.slice(from, to)));

// Split at the shell's separators (`;`, `|`, `&`, `&&`, `||`, a newline), kept at the odd indexes, except the ones inside a commit message: a message saying
// `a; rm -rf ..` is text, not a second command. Every other separator splits, quoted or not.
// `keep` false: something in the command may run a message, so it is split too.
export function splitOutsideMessages(text: string, keep: boolean = true): string[]
{
    // The spans never overlap and the separators come in order, so one index that only moves forward finds each one's span. A
    // search from the first span for every separator takes the square of a long text.
    const spans = [...reader().quotedSpans(text)].sort(([one], [other]) => one - other);
    let at = 0;
    const spanAt = (i: number): [number, number] | undefined =>
    {
        while (at < spans.length && (spans[at] as [number, number])[1] <= i) at += 1;
        const span = spans[at];
        return span && span[0] < i ? span : undefined;
    };
    const isMessage = new Map<number, boolean>();
    const opens = messageOpens(text);
    const parts: string[] = [];
    let last = 0;
    for (const m of text.matchAll(/[;|&]{1,2}|\n/g))
    {
        const span = spanAt(m.index);
        if (span)
        {
            if (!isMessage.has(span[0])) isMessage.set(span[0], keep && opens(last, span[0]));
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
