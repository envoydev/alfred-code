// Whether two texts of one code file differ in layout alone. Pure: text in, a yes or no out. A doubt is always a no - a text that cannot be read
// whole, or a change that could carry meaning, is content. The list of judged kinds is closed: a kind joins it only where its spaces and breaks
// can be read in full. The commit check keeps a byte-equal copy in stack/skills/habits-commit-checkpoint/scripts/, since a skill copy has no hook
// beside it (tests/layout-check.test.mts holds them equal).

const KINDS: Readonly<Record<string, string>> = Object.freeze({
    ts: 'js', mts: 'js', cts: 'js', js: 'js', mjs: 'js', cjs: 'js', tsx: 'js', jsx: 'js',
    cs: 'cs', java: 'java', go: 'go', json: 'json', jsonc: 'json', css: 'css',
});
// Judged in one closed form only, since their markup holds text whose spaces are content.
const CLOSED_KINDS = new Set(['tsx', 'jsx']);
const CLOSED_START = /^\s*(?:const|let|var|import|export|return|type|interface)(?![\w$])/;
// These four also open a line of text, so the fragment needs a sign of code too.
const TEXT_WORD_START = /^\s*(?:return|type|import|export)(?![\w$])/;
const CODE_SIGN = /[;='"`]/;
const PLAIN_JS_KINDS = new Set(['js', 'mjs', 'cjs']);

export function kindOf(file: string): string | null
{
    const ext = /\.([A-Za-z]+)$/.exec(file)?.[1]?.toLowerCase() ?? '';
    return Object.hasOwn(KINDS, ext) ? ext : null;
}

// `breaks` is the line breaks before the token: 0, 1, or 2 for any more.
interface Token { text: string; type: 'word' | 'punct' | 'str' | 'comment' | 'line'; breaks: number; gap: boolean }
interface Lexed { tokens: Token[]; breaksAfter: number }

const OPERATORS = ['>>>=', '...', '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??',
    '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '->', '::', ':=', '<-', '**', '..'];
const WORD_RE = /[\p{L}\p{Mn}\p{N}_$\u200c\u200d]+/uy;
const NUMBER_RE = /[0-9](?:[eEpP][+-]|[\w.])*/y;
const SPACE = ' \t\n\r\f\v';
// After one of these words a `/` opens a regular expression, not a division.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'of', 'in', 'delete', 'void', 'throw', 'yield', 'await', 'new', 'instanceof', 'do', 'else']);
// Words that stand beside another word in code, so two or three in a row are not prose.
const KEYWORDS = new Set(('abstract accessor any as asserts async auto await base bool boolean break byte case catch char class const continue declare decimal default delegate ' +
    'delete do double dynamic else enum event explicit export extends extern false final finally fixed float for foreach from func function get go goto if implements implicit ' +
    'import in infer instanceof int interface internal is keyof let lock long namespace native new null object of operator out override package params partial private protected ' +
    'public readonly record ref required return satisfies sealed select set short sizeof static strictfp string struct super switch synchronized template this throw throws ' +
    'transient true try type typeof uint ulong unknown unsafe using var virtual void volatile when where while with yield').split(' '));

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_$]/u.test(c);
const lineEnd = (s: string, i: number): number => { const at = s.indexOf('\n', i); return at < 0 ? s.length : at; };

interface Quote { close: string; multiline: boolean; escape: string; interp: string[] }
// The string that opens at `i`, as this language reads it, else null.
function quoteAt(s: string, i: number, lang: string): { open: number; q: Quote } | null
{
    const rest = s.slice(i, i + 8);
    const c = rest[0];
    const q = (open: number, close: string, multiline: boolean, escape = '\\', interp: string[] = []) => ({ open, q: { close, multiline, escape, interp } });
    if (lang === 'cs' && !isWordChar(s[i - 1]))
    {
        const m = /^(\$*)(@?)(\$*)("{3,})/.exec(rest);
        if (m) return q(m[0].length, m[4] ?? '"""', true, '', m[1] ? ['{'] : []);
        const v = /^(?:\$@|@\$|@)"/.exec(rest);
        if (v) return q(v[0].length, '"', true, '""', v[0].includes('$') ? ['{'] : []);
        if (rest.startsWith('$"')) return q(2, '"', false, '\\', ['{']);
    }
    if (lang === 'java' && rest.startsWith('"""')) return q(3, '"""', true);
    if (c === '"') return q(1, '"', false);
    if (c === "'") return lang === 'json' ? null : q(1, "'", false);
    if (c === '`')
    {
        if (lang === 'js') return q(1, '`', true, '\\', ['${']);
        if (lang === 'go') return q(1, '`', true, '');
    }
    return null;
}

// The index past the string that opened before `from`, else -1 (it never closes).
function stringEnd(s: string, from: number, q: Quote, lang: string): number
{
    for (let i = from; i < s.length; i++)
    {
        if (q.escape === '""' && s.startsWith('""', i)) { i++; continue; }
        const inner = q.interp.find((open) => s.startsWith(open, i));
        if (inner === '{' && s[i + 1] === '{') { i++; continue; }
        if (inner)
        {
            const end = codeEnd(s, i + inner.length, lang);
            if (end < 0) return -1;
            i = end - 1;
            continue;
        }
        if (q.escape === '\\' && s[i] === '\\') { i++; continue; }
        if (s.startsWith(q.close, i)) return i + q.close.length;
        if (s[i] === '\n' && !q.multiline) return -1;
    }
    return -1;
}

// The index past the brace that closes an interpolation, strings inside read whole; -1 where none does.
function codeEnd(s: string, from: number, lang: string): number
{
    let depth = 1;
    for (let i = from; i < s.length; i++)
    {
        const found = quoteAt(s, i, lang);
        if (found)
        {
            const end = stringEnd(s, i + found.open, found.q, lang);
            if (end < 0) return -1;
            i = end - 1;
        }
        else if (s[i] === '{') depth++;
        else if (s[i] === '}' && --depth === 0) return i + 1;
    }
    return -1;
}

function regexEnd(s: string, from: number): number
{
    let inClass = false;
    for (let i = from + 1; i < s.length && s[i] !== '\n'; i++)
    {
        if (s[i] === '\\') { i++; continue; }
        if (inClass) inClass = s[i] !== ']';
        else if (s[i] === '[') inClass = true;
        else if (s[i] === '/') { let end = i + 1; while (isWordChar(s[end])) end++; return end; }
    }
    return -1;
}

const opensRegex = (last: Token | undefined, nl: boolean): boolean => !last
    || (last.type === 'punct' && last.text !== ')' && last.text !== ']' && (last.text !== '}' || nl))
    || (last.type === 'word' && BEFORE_REGEX.has(last.text)) || last.type === 'comment';

// The tokens of a text, or null where it cannot be read whole: an open string or comment, a `*/` with no opener, a line that reads as the
// middle of a block comment, a backslash at a line's end, a `/` after `)` that may open a regular expression.
function lex(s: string, lang: string): Lexed | null
{
    const tokens: Token[] = [];
    let breaks = 0;
    let gap = false;
    let i = 0;
    const push = (type: Token['type'], end: number, text = s.slice(i, end)): void =>
    {
        tokens.push({ text, type, breaks, gap });
        breaks = 0;
        gap = false;
        i = end;
    };
    const lineStart = (): boolean => /^[ \t]*$/.test(s.slice(s.lastIndexOf('\n', i - 1) + 1, i));
    while (i < s.length)
    {
        const c = s[i] as string;
        if (SPACE.includes(c)) { if (c === '\n') breaks = Math.min(breaks + 1, 2); gap = true; i++; continue; }
        if (lang !== 'css' && s.startsWith('//', i)) { const end = lineEnd(s, i); push('comment', end, s.slice(i, end).trimEnd()); continue; }
        if (s.startsWith('/*', i))
        {
            const end = s.indexOf('*/', i + 2);
            if (end < 0) return null;
            push('comment', end + 2);
            continue;
        }
        if (s.startsWith('*/', i)) return null;
        // a C# preprocessor line or a shebang ends where the line does
        if (c === '#' && (lang === 'cs' || (lang === 'js' && i === 0 && s[1] === '!')) && lineStart())
        {
            const end = lineEnd(s, i);
            push('line', end, s.slice(i, end).trimEnd());
            continue;
        }
        if (c === '*' && (breaks > 0 || tokens.length === 0) && lineStart() && /^\*(?:\s|@|$)/.test(s.slice(i, i + 2))) return null;
        if (c === '\\' && /^\\[ \t\r]*(?:\n|$)/.test(s.slice(i, i + 80))) return null;
        if (lang === 'css')
        {
            const url = /^url\(\s*(?!["'\s])[^)\n]*\)/i.exec(s.slice(i, i + 4096));
            if (url && !isWordChar(s[i - 1])) { push('str', i + url[0].length); continue; }
        }
        // a css escape takes the space after its hex digits, and JSON has no single-quoted string to read
        if ((lang === 'css' && c === '\\' && /[0-9a-fA-F]/.test(s[i + 1] ?? '')) || (lang === 'json' && c === '\'')) return null;
        const quote = quoteAt(s, i, lang);
        if (quote)
        {
            const end = stringEnd(s, i + quote.open, quote.q, lang);
            if (end < 0) return null;
            push('str', end);
            continue;
        }
        if (c === '/' && lang === 'js')
        {
            if (opensRegex(tokens.at(-1), breaks > 0))
            {
                const end = regexEnd(s, i);
                if (end > 0) { push('str', end); continue; }
            }
            // `if (x) /re/` and `(a) / b` look alike, and so do a block and an object before it; with a second slash on the line it may be either
            else if ((tokens.at(-1)?.text === ')' || tokens.at(-1)?.text === '}') && s.slice(i + 1, lineEnd(s, i)).includes('/')) return null;
        }
        NUMBER_RE.lastIndex = i;
        const number = NUMBER_RE.exec(s);
        if (number) { push('word', i + number[0].length); continue; }
        WORD_RE.lastIndex = i;
        const word = WORD_RE.exec(s);
        if (word) { push('word', i + word[0].length); continue; }
        const operator = OPERATORS.find((op) => s.startsWith(op, i));
        push('punct', i + (operator?.length ?? 1));
    }
    return { tokens, breaksAfter: breaks };
}

// Whether the text can be read whole as its kind.
export function readable(text: string, file: string): boolean
{
    const ext = kindOf(file);
    return ext !== null && lex(text.replace(/\r\n/g, '\n'), KINDS[ext] as string) !== null;
}

const CLOSERS = new Set([')', ']', '}']);
const OPENERS = new Set(['(', '[', '{']);

// The tokens with each trailing comma before a closing bracket dropped, the one a re-wrap adds or takes away.
function withoutTrailingCommas(tokens: Token[], lang: string): Token[]
{
    if (lang === 'json' || lang === 'css') return tokens;
    const out: Token[] = [];
    for (const [i, t] of tokens.entries())
    {
        const next = tokens[i + 1];
        const prev = tokens[i - 1];
        // Go reads `[P *C,]` as a type parameter list and `[P *C]` as an array length
        if (t.text === ',' && next && CLOSERS.has(next.text) && !(lang === 'go' && next.text === ']') && prev && prev.text !== ',' && !OPENERS.has(prev.text))
        {
            tokens[i + 1] = { ...next, breaks: Math.min(next.breaks + t.breaks, 2), gap: next.gap || t.gap };
            continue;
        }
        out.push(t);
    }
    return out;
}

// ---- where a line break can end a statement

const ASI = new Set(['js', 'go']);
// A break after one of these ends the statement, whatever follows.
const RESTRICTED = new Set(['return', 'throw', 'break', 'continue', 'yield', 'async']);
const NEVER_ENDS = new Set(['const', 'let', 'var', 'new', 'typeof', 'delete', 'void', 'await', 'function', 'class', 'import', 'export', 'case', 'extends', 'in', 'of', 'instanceof']);
// `as` and `satisfies` are not here: on their own line they start a statement.
const JS_CONTINUES = new Set(['in', 'instanceof', 'extends', 'implements', 'else']);
const GO_CONTINUES = new Set([')', ']', '}']);

const canEnd = (t: Token): boolean => t.type === 'str' || (t.type === 'word' && !NEVER_ENDS.has(t.text)) || (t.type === 'punct' && [')', ']', '}', '++', '--', '>', '!', '?'].includes(t.text));
const canStart = (t: Token, lang: string): boolean => (lang !== 'js' ? !GO_CONTINUES.has(t.text)
    : t.type === 'str' || (t.type === 'word' && !JS_CONTINUES.has(t.text)) || (t.type === 'punct' && ['!', '~', '++', '--', '@', '#', '['].includes(t.text)));

// Whether a line break that one side has and the other lacks, between `a` and `b`, changes what the code says.
function breakMatters(a: Token, b: Token, lang: string): boolean
{
    if (a.type === 'line' || b.type === 'line') return true;
    if (!ASI.has(lang)) return false;
    if (a.type === 'word' && RESTRICTED.has(a.text)) return true;
    if (lang === 'js' && (b.text === '++' || b.text === '--')) return true;
    return canEnd(a) && canStart(b, lang);
}

// ---- where a space itself says something

const CSS_LOOSE = new Set(['{', '}', ';', ',']);
// Whether the colon at `at` ends a property's name: a `;` or a `}` comes before any `{`. Else it is part of a selector.
function declares(tokens: Token[], at: number): boolean
{
    for (let i = at + 1; i < tokens.length; i++)
    {
        const t = (tokens[i] as Token).text;
        if (t === '{') return false;
        if (t === ';' || t === '}') return true;
    }
    return false;
}
function gapMatters(tokens: Token[], at: number, lang: string): boolean
{
    if (lang !== 'css') return false;
    const a = tokens[at - 1] as Token;
    const b = tokens[at] as Token;
    return !CSS_LOOSE.has(a.text) && !CSS_LOOSE.has(b.text) && !(a.text === ':' && declares(tokens, at - 1));
}
// A custom property keeps its value's spaces as they are written. A name is read once, from its start, so a long run of dashes costs one pass.
const PROPERTY_NAME = /(?<![^\s:;{}(),/])([^\s:;{}(),/]+)\s*:/g;
const hasCustomProperty = (text: string): boolean => [...text.matchAll(PROPERTY_NAME)].some((m) => (m[1] as string).startsWith('--'));
// Whether a file is left unjudged for the custom property it holds, so that the commit check can say so.
export const holdsCustomProperty = (text: string, file: string): boolean => KINDS[kindOf(file) ?? ''] === 'css' && hasCustomProperty(text);

// Text that reads as words, not as code: it may sit inside a string or an element this fragment does not show.
function looksLikeProse(tokens: Token[], lang: string): boolean
{
    if (tokens.length > 0 && !tokens.some((t) => t.type === 'punct' || t.type === 'comment' || t.type === 'line')) return true;
    let run = 0;
    for (const t of tokens)
    {
        const plain = t.type === 'word' && !/^[0-9]/.test(t.text) && !KEYWORDS.has(t.text);
        run = plain ? (t.breaks ? 1 : run + 1) : 0;
        if (run >= (lang === 'js' ? 2 : 3)) return true;
    }
    return false;
}

const isBrace = (t: Token): boolean => t.text === '{' || t.text === '}';
const STATEMENT_MARKS = new Set(['=', '(', ';', '=>']);

export interface Options { whole?: boolean; edgesSeen?: boolean; asMarkup?: boolean }

// True only where `after` says what `before` says and differs in line breaks, indentation, spaces between tokens, blank lines or a trailing
// comma. `whole` says both texts are whole files, so nothing is judged by how a fragment looks. `edgesSeen` says the caller also compares the
// whole files, so the text beside a fragment is judged there. `asMarkup` says the fragment's file holds markup, so it is judged as jsx is.
export function layoutOnly(before: string, after: string, file: string, { whole = false, edgesSeen = whole, asMarkup = false }: Options = {}): boolean
{
    const ext = kindOf(file);
    if (!ext) return false;
    const lang = KINDS[ext] as string;
    const a = before.replace(/\r\n/g, '\n');
    const b = after.replace(/\r\n/g, '\n');
    // the cheap look first: a change of content is told without reading either text
    if (a === b || a.replace(/[\s,]+/g, '') !== b.replace(/[\s,]+/g, '')) return false;
    const closed = !whole && (asMarkup || CLOSED_KINDS.has(ext));
    if (closed && (!CLOSED_START.test(a) || !CLOSED_START.test(b) || (a + b).includes('<'))) return false;
    if (closed && (TEXT_WORD_START.test(a) || TEXT_WORD_START.test(b)) && !(CODE_SIGN.test(a) && CODE_SIGN.test(b))) return false;
    // Markup beside plain code: the spaces of its text are content, and a fragment does not show where the text starts.
    if (!whole && PLAIN_JS_KINDS.has(ext) && /<\/|\/>|<>/.test(a + b)) return false;
    if (lang === 'css' && hasCustomProperty(a + b)) return false;
    const la = lex(a, lang);
    const lb = lex(b, lang);
    if (!la || !lb) return false;
    const ta = withoutTrailingCommas(la.tokens, lang);
    const tb = withoutTrailingCommas(lb.tokens, lang);
    if (ta.length !== tb.length) return false;
    if (!whole && (looksLikeProse(ta, lang) || looksLikeProse(tb, lang))) return false;
    // A .js fragment with no sign of a statement may be the text of an element, where a space beside a brace shows on the page.
    const braces = closed || (!whole && PLAIN_JS_KINDS.has(ext) && !ta.some((t) => STATEMENT_MARKS.has(t.text)));
    for (let i = 0; i < ta.length; i++)
    {
        const x = ta[i] as Token;
        const y = tb[i] as Token;
        if (x.text !== y.text || x.type !== y.type) return false;
        const prev = ta[i - 1];
        if (!prev) continue;
        const broke = !x.breaks !== !y.breaks;
        if (braces && (x.gap !== y.gap || broke) && (isBrace(prev) || isBrace(x))) return false;
        // beside a comment the number of breaks counts: a blank line can end or detach what the comment says
        if ((prev.type === 'comment' || x.type === 'comment') && x.breaks !== y.breaks) return false;
        if (broke && breakMatters(prev, x, lang)) return false;
        if (x.gap !== y.gap && gapMatters(ta, i, lang)) return false;
    }
    const first = ta[0];
    const last = ta.at(-1);
    if (!first || !last) return true;
    // The fragment's two edges meet text it does not show, which may be a comment: the number of breaks there stays.
    const lead = (tb[0] as Token).breaks;
    if (!edgesSeen && (first.breaks !== lead || la.breaksAfter !== lb.breaksAfter)) return false;
    const endBreak = !la.breaksAfter !== !lb.breaksAfter;
    if (endBreak && (last.type === 'comment' || last.type === 'line' || (ASI.has(lang) && (canEnd(last) || RESTRICTED.has(last.text))))) return false;
    return !(ASI.has(lang) && !first.breaks !== !lead && canStart(first, lang));
}
