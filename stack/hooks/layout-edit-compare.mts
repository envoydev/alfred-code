// Whether two texts of one code file differ in layout alone. Pure: text in, a yes or no out. A doubt is always a no - a text that cannot be read
// whole, or a change that could carry meaning, is content. The commit check keeps a byte-equal copy in
// stack/skills/habits-commit-checkpoint/scripts/, since a skill copy has no hook beside it (tests/layout-check.test.mts holds them equal).

// The kinds whose layout carries no meaning beyond what this file judges. Every other kind is never judged.
const KINDS: Readonly<Record<string, string>> = Object.freeze({
    ts: 'js', tsx: 'js', mts: 'js', cts: 'js', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js',
    cs: 'cs', java: 'java', kt: 'kt', swift: 'swift', go: 'go', rs: 'rs', c: 'c', h: 'c', cpp: 'c', hpp: 'c',
    css: 'css', scss: 'scss', less: 'scss', json: 'json', jsonc: 'json', php: 'php', dart: 'dart',
});
const JSX_KINDS = new Set(['tsx', 'jsx', 'js', 'mjs', 'cjs']);

export function kindOf(file: string): string | null
{
    const ext = /\.([A-Za-z]+)$/.exec(file)?.[1]?.toLowerCase() ?? '';
    return Object.hasOwn(KINDS, ext) ? ext : null;
}

interface Token { text: string; type: 'word' | 'punct' | 'str' | 'comment' | 'line'; nl: boolean; gap: boolean }
interface Lexed { tokens: Token[]; nlAfter: boolean }

const OPERATORS = ['>>>=', '...', '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=', '..=', '<=>', '->*', '=>', '==', '!=', '<=', '>=', '&&', '||', '??',
    '?.', '?:', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '->', '::', ':=', '<-', '**', '..', '!!', '|>'];
const WORD_RE = /[\p{L}\p{Mn}\p{N}_$\u200c\u200d]+/uy;
const NUMBER_RE = /[0-9](?:[eEpP][+-]|[\w.]|'(?=[0-9a-fA-F]))*/y;
const SPACE = ' \t\n\r\f\v';
// After one of these words a `/` opens a regular expression, not a division.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'of', 'in', 'delete', 'void', 'throw', 'yield', 'await', 'new', 'instanceof', 'do', 'else']);
// Words that stand beside another word in code, so two or three in a row are not prose.
const KEYWORDS = new Set(('abstract accessor actor any as asserts associatedtype async auto await base bool boolean break byte case catch char class companion const constexpr continue covariant ' +
    'data declare decimal def default deferred delegate delete do double dyn else enum event explicit export extends extension extern factory false final finally fileprivate fixed float ' +
    'fn for foreach friend from fun func function get go goto guard if impl implements implicit import in infer inline inner inout instanceof int interface internal is keyof lateinit ' +
    'late let lock long loop match mixin mod module mut mutating namespace native never new nil null object of open operator out override package params partial private protected protocol ' +
    'pub public readonly record ref register required return rethrows satisfies sealed select self set short signed sizeof static strictfp string struct super suspend switch synchronized ' +
    'template this throw throws trait transient true try type typealias typedef typeof uint ulong union unique unknown unsafe unsigned use using val var virtual void volatile when where ' +
    'while with yield').split(' '));

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_$]/u.test(c);
const lineEnd = (s: string, i: number): number => { const at = s.indexOf('\n', i); return at < 0 ? s.length : at; };

interface Quote { close: string; multiline: boolean; escape: string; interp: string[] }
// The string that opens at `i`, as this language reads it, else null.
function quoteAt(s: string, i: number, lang: string): { open: number; q: Quote } | null
{
    const rest = s.slice(i, i + 8);
    const c = rest[0];
    const q = (open: number, close: string, multiline: boolean, escape = '\\', interp: string[] = []) => ({ open, q: { close, multiline, escape, interp } });
    const before = s[i - 1];
    if (!isWordChar(before))
    {
        if (lang === 'rs') { const m = /^b?r(#*)"/.exec(rest); if (m) return q(m[0].length, `"${m[1]}`, true, ''); }
        if (lang === 'c') { const m = /^(?:u8|[uUL])?R"([^\s()\\"]{0,16})\(/.exec(s.slice(i, i + 24)); if (m) return q(m[0].length, `)${m[1]}"`, true, ''); }
        if (lang === 'cs')
        {
            const m = /^(\$*)(@?)(\$*)("{3,})/.exec(rest);
            if (m) return q(m[0].length, m[4] ?? '"""', true, '', m[1] ? ['{'] : []);
            const v = /^(?:\$@|@\$|@)"/.exec(rest);
            if (v) return q(v[0].length, '"', true, '""', v[0].includes('$') ? ['{'] : []);
            if (rest.startsWith('$"')) return q(2, '"', false, '\\', ['{']);
        }
        if (lang === 'swift') { const m = /^(#+)("""|")/.exec(rest); if (m) return q(m[0].length, `${m[2]}${m[1]}`, m[2] === '"""', ''); }
        if (lang === 'dart') { const m = /^r("""|'''|"|')/.exec(rest); if (m) return q(m[0].length, m[1] ?? '"', (m[1] ?? '').length === 3, ''); }
    }
    const interp = lang === 'kt' || lang === 'dart' || lang === 'php' ? ['${'] : lang === 'swift' ? ['\\('] : [];
    if (rest.startsWith('"""') && (lang === 'kt' || lang === 'swift' || lang === 'java' || lang === 'dart')) return q(3, '"""', true, lang === 'kt' ? '' : '\\', interp);
    if (rest.startsWith("'''") && lang === 'dart') return q(3, "'''", true, '\\', interp);
    if (c === '"') return q(1, '"', lang === 'rs' || lang === 'php', '\\', interp);
    if (c === "'")
    {
        // Rust: `'a` is a lifetime, `'a'` a character.
        if (lang === 'rs' && !/^'(?:\\.[^']{0,8}|[^\\'\n])'/u.test(s.slice(i, i + 14))) return null;
        if (lang === 'json') return null;
        return q(1, "'", lang === 'php', '\\', lang === 'dart' ? ['${'] : []);
    }
    if (c === '`')
    {
        if (lang === 'js') return q(1, '`', true, '\\', ['${']);
        if (lang === 'go') return q(1, '`', true, '');
        if (lang === 'kt' || lang === 'swift') return q(1, '`', false, '');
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
            const end = codeEnd(s, i + inner.length, inner === '\\(' ? ['(', ')'] : ['{', '}'], lang);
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

// The index past the bracket that closes an interpolation, strings inside read whole; -1 where none does.
function codeEnd(s: string, from: number, [open, close]: string[], lang: string): number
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
        else if (s[i] === open) depth++;
        else if (s[i] === close && --depth === 0) return i + 1;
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
// middle of a block comment, a backslash at a line's end, a heredoc.
function lex(s: string, lang: string): Lexed | null
{
    const tokens: Token[] = [];
    let nl = false;
    let gap = false;
    let i = 0;
    const push = (type: Token['type'], end: number, text = s.slice(i, end)): void =>
    {
        tokens.push({ text, type, nl, gap });
        nl = false;
        gap = false;
        i = end;
    };
    const lineStart = (): boolean => /^[ \t]*$/.test(s.slice(s.lastIndexOf('\n', i - 1) + 1, i));
    const slashComments = lang !== 'css';
    while (i < s.length)
    {
        const c = s[i] as string;
        if (SPACE.includes(c)) { nl ||= c === '\n'; gap = true; i++; continue; }
        if (slashComments && s.startsWith('//', i)) { const end = lineEnd(s, i); push('comment', end, s.slice(i, end).trimEnd()); continue; }
        if (s.startsWith('/*', i))
        {
            const end = s.indexOf('*/', i + 2);
            if (end < 0) return null;
            push('comment', end + 2);
            continue;
        }
        if (s.startsWith('*/', i)) return null;
        if (c === '#' && lineStart())
        {
            // a preprocessor or shebang line ends where the line does
            const directive = lang === 'c' || lang === 'cs' || lang === 'swift' || (lang === 'js' && i === 0 && s[1] === '!');
            if (directive) { const end = lineEnd(s, i); if (s[end - 1] === '\\') return null; push('line', end, s.slice(i, end).trimEnd()); continue; }
        }
        if (c === '#' && lang === 'php' && s[i + 1] !== '[') { const end = lineEnd(s, i); push('comment', end, s.slice(i, end).trimEnd()); continue; }
        if (c === '*' && (nl || tokens.length === 0) && lineStart() && /^\*(?:\s|@|$)/.test(s.slice(i, i + 2))) return null;
        if (c === '\\' && /^\\[ \t\r]*(?:\n|$)/.test(s.slice(i, i + 80))) return null;
        if (lang === 'php' && s.startsWith('<<<', i)) return null;
        if (lang === 'scss' || lang === 'css')
        {
            const url = /^url\(\s*(?!["'\s])[^)\n]*\)/i.exec(s.slice(i, i + 4096));
            if (url && !isWordChar(s[i - 1])) { push('str', i + url[0].length); continue; }
        }
        const quote = quoteAt(s, i, lang);
        if (quote)
        {
            const end = stringEnd(s, i + quote.open, quote.q, lang);
            if (end < 0) return null;
            push('str', end);
            continue;
        }
        if (c === '/' && lang === 'js' && opensRegex(tokens.at(-1), nl))
        {
            const end = regexEnd(s, i);
            if (end > 0) { push('str', end); continue; }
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
    return { tokens, nlAfter: nl };
}

const CLOSERS = new Set([')', ']', '}']);
const OPENERS = new Set(['(', '[', '{']);
// Whether the brackets that hold the comma at `at` hold another one: `(a,)` is a tuple in some languages, `(a, b,)` is the list it looks like.
function anotherComma(tokens: Token[], at: number): boolean
{
    let depth = 0;
    for (let i = at - 1; i >= 0; i--)
    {
        const t = (tokens[i] as Token).text;
        if (CLOSERS.has(t)) depth++;
        else if (OPENERS.has(t)) { if (depth === 0) return false; depth--; }
        else if (t === ',' && depth === 0) return true;
    }
    return false;
}

// The tokens with each trailing comma before a closing bracket dropped, the one a re-wrap adds or takes away.
function withoutTrailingCommas(tokens: Token[], lang: string): Token[]
{
    if (lang === 'json' || lang === 'css' || lang === 'scss') return tokens;
    const out: Token[] = [];
    for (const [i, t] of tokens.entries())
    {
        const next = tokens[i + 1];
        const prev = tokens[i - 1];
        const tuple = next?.text === ')' && (lang === 'rs' || lang === 'swift') && !anotherComma(tokens, i);
        if (t.text === ',' && next && CLOSERS.has(next.text) && prev && prev.text !== ',' && !OPENERS.has(prev.text) && !tuple)
        {
            tokens[i + 1] = { ...next, nl: next.nl || t.nl, gap: next.gap || t.gap };
            continue;
        }
        out.push(tokens[i] as Token);
    }
    return out;
}

// ---- where a line break can end a statement

const ASI = new Set(['js', 'go', 'kt', 'swift']);
// A break after one of these ends the statement, whatever follows.
const RESTRICTED = new Set(['return', 'throw', 'break', 'continue', 'yield', 'async']);
const NEVER_ENDS = new Set(['const', 'let', 'var', 'new', 'typeof', 'delete', 'void', 'await', 'function', 'class', 'import', 'export', 'case', 'extends', 'in', 'of', 'instanceof']);
const JS_CONTINUES = new Set(['in', 'instanceof', 'as', 'satisfies', 'of', 'extends', 'implements', 'else']);
const CONTINUES: Readonly<Record<string, Set<string>>> = { go: new Set([')', ']', '}']), kt: new Set([')', ']', '}', '.', '?.', '&&', '||', '?:']),
    swift: new Set([')', ']', '}', '.', '?.', '&&', '||', '??']) };

const canEnd = (t: Token): boolean => t.type === 'str' || (t.type === 'word' && !NEVER_ENDS.has(t.text)) || (t.type === 'punct' && [')', ']', '}', '++', '--', '>', '!', '?'].includes(t.text));
const canStart = (t: Token, lang: string): boolean => (lang !== 'js' ? !CONTINUES[lang]?.has(t.text)
    : t.type === 'str' || (t.type === 'word' && !JS_CONTINUES.has(t.text)) || (t.type === 'punct' && ['!', '~', '++', '--', '@', '#'].includes(t.text)));

// Whether a line break that one side has and the other lacks, between `a` and `b`, changes what the code says.
function breakMatters(a: Token, b: Token, lang: string): boolean
{
    if (a.type === 'comment' || a.type === 'line' || b.type === 'line') return true;
    if (!ASI.has(lang)) return false;
    if (a.type === 'word' && RESTRICTED.has(a.text)) return true;
    if (lang === 'js' && (b.text === '++' || b.text === '--')) return true;
    return canEnd(a) && canStart(b, lang);
}

// ---- where a space itself says something

const CSS_LOOSE = new Set(['{', '}', ';', ',']);
function gapMatters(a: Token, b: Token, lang: string): boolean
{
    if (lang === 'css' || lang === 'scss') return !CSS_LOOSE.has(a.text) && !CSS_LOOSE.has(b.text) && a.text !== ':';
    if (lang !== 'swift') return false;
    // Swift reads `a -b`, `a - b` and `f (x)` apart by their spaces.
    const operator = (t: Token): boolean => t.type === 'punct' && !OPENERS.has(t.text) && !CLOSERS.has(t.text) && t.text !== ',' && t.text !== ';';
    return b.text === '(' || b.text === '[' || operator(a) || operator(b);
}

// Text that reads as words, not as code: it may sit inside a string or an element this fragment does not show.
function looksLikeProse(tokens: Token[], lang: string): boolean
{
    if (tokens.length > 0 && !tokens.some((t) => t.type === 'punct' || t.type === 'comment' || t.type === 'line')) return true;
    let run = 0;
    for (const t of tokens)
    {
        const plain = t.type === 'word' && !/^[0-9]/.test(t.text) && !KEYWORDS.has(t.text);
        run = plain ? (t.nl ? 1 : run + 1) : 0;
        if (run >= (lang === 'js' ? 2 : 3)) return true;
    }
    return false;
}

export interface Options { whole?: boolean }

// True only where `after` says what `before` says and differs in line breaks, indentation, spaces between tokens, blank lines or a trailing
// comma. `whole` says both texts are whole files, so nothing is judged by how a fragment looks.
export function layoutOnly(before: string, after: string, file: string, { whole = false }: Options = {}): boolean
{
    const ext = kindOf(file);
    if (!ext) return false;
    const lang = KINDS[ext] as string;
    const a = before.replace(/\r\n/g, '\n');
    const b = after.replace(/\r\n/g, '\n');
    if (a === b) return false;
    // Markup beside the code: the spaces of its text are content, and a fragment does not show where the text starts.
    if (!whole && JSX_KINDS.has(ext) && /<\/|\/>|<>/.test(a + b)) return false;
    if (lang === 'php' && (/\?>|<\//.test(a + b) || (!whole && (a + b).includes('<?')))) return false;
    const la = lex(a, lang);
    const lb = lex(b, lang);
    if (!la || !lb) return false;
    const ta = withoutTrailingCommas(la.tokens, lang);
    const tb = withoutTrailingCommas(lb.tokens, lang);
    if (ta.length !== tb.length) return false;
    if (!whole && (looksLikeProse(ta, lang) || looksLikeProse(tb, lang))) return false;
    for (let i = 0; i < ta.length; i++)
    {
        const x = ta[i] as Token;
        const y = tb[i] as Token;
        if (x.text !== y.text || x.type !== y.type) return false;
        const prev = ta[i - 1];
        if (!prev) continue;
        if (x.nl !== y.nl && breakMatters(prev, x, lang)) return false;
        if (x.gap !== y.gap && gapMatters(prev, x, lang)) return false;
    }
    // The fragment's two edges meet text it does not show: a break there can end a comment or a statement.
    const first = ta[0];
    const last = ta.at(-1);
    if (last && la.nlAfter !== lb.nlAfter && (last.type === 'comment' || last.type === 'line' || (ASI.has(lang) && (canEnd(last) || RESTRICTED.has(last.text))))) return false;
    if (first && ASI.has(lang) && first.nl !== (tb[0] as Token).nl && canStart(first, lang)) return false;
    return true;
}
