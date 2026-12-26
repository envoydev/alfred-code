// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-read.mts - how a rule's text is read: what the model is sent of it, its `paths:` globs as Claude Code matches
// them, its description, its marker and its key line. The loader's parts and rules-summary.mts both import it, so neither
// loads the other to read a rule. Text in, values out: the disk is rules-session-files.mts's.
import { FRONTMATTER_FENCE, KEY_LINE_CHARS, KEY_LINE_TAIL, RULE_MARKER } from './rules-session-constants.mts';

// What the model is sent of a rule: Claude Code drops the frontmatter and block-level HTML comments, a fenced one
// kept (code.claude.com/docs/en/memory). Lint check 33 counts the always-on surface with this same function.
export function render(text: unknown): string
{
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    let i = 0;
    if (lines[0] === '---')
    {
        const end = lines.indexOf('---', 1);
        if (end > 0) i = end + 1;
    }
    const out: string[] = [];
    let fence: string | null = null;
    let inComment = false;
    const afterClose = (line: string) => line.slice(line.indexOf('-->') + 3);
    for (; i < lines.length; i++)
    {
        const line = lines[i] ?? '';
        if (inComment)
        {
            if (!line.includes('-->')) continue;
            inComment = false;
            if (afterClose(line).trim()) out.push(afterClose(line));
            continue;
        }
        const f = /^\s*(```|~~~)/.exec(line);
        if (f)
        {
            if (!fence) fence = f[1] ?? null;
            else if (line.trim().startsWith(fence)) fence = null;
            out.push(line);
            continue;
        }
        if (!fence && /^\s*<!--/.test(line))
        {
            if (!line.includes('-->')) inComment = true;
            else if (afterClose(line).trim()) out.push(afterClose(line));
            continue;
        }
        out.push(line);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');

// Where the text after the frontmatter starts (0 with none): the index just past the closing fence line and its line end.
export function bodyStart(text: string): number
{
    const eol = eolOf(text);
    if (!text.startsWith(`${FRONTMATTER_FENCE}${eol}`)) return 0;
    const close = text.indexOf(`${eol}${FRONTMATTER_FENCE}`, FRONTMATTER_FENCE.length);
    if (close === -1) return 0;
    const afterFence = close + eol.length + FRONTMATTER_FENCE.length;
    if (afterFence === text.length) return -1;   // the fence ends the text: the body starts after a line end the text lacks
    return text.startsWith(eol, afterFence) ? afterFence + eol.length : 0;
}

export function hasMarker(text: unknown): boolean
{
    if (typeof text !== 'string') return false;
    const start = bodyStart(text);
    if (start === -1) return false;
    const eol = eolOf(text);
    return text.startsWith(`${RULE_MARKER}${eol}`, start) || text.slice(start) === RULE_MARKER;
}

// The frontmatter's `description:` scalar as YAML reads it: a double-quoted one with its JSON escapes read (a bad escape
// leaves the inner text raw), a single-quoted one with `''` read as `'`, a plain one without a trailing ` # comment`; a
// quoted value with text after its closing quote stays raw. Null with no frontmatter, no key, an empty or comment-only
// value, or a block scalar (`>` or `|`). CRLF reads like LF.
export function descriptionOf(raw: string): string | null
{
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    const line = fm && /^description:[ \t]*(.*)$/m.exec((fm[1] ?? '').replace(/\r\n/g, '\n'));
    const value = line ? (line[1] ?? '').trimEnd() : '';
    if (!value || /^[>|#]/.test(value)) return null;
    const double = /^"((?:[^"\\]|\\.)*)"([ \t]*(?:#.*)?)$/.exec(value);
    if (double)
    {
        const inner = double[1] ?? '';
        if (!inner.trim()) return null;
        try { return JSON.parse(`"${inner}"`) as string; } catch { return inner; }
    }
    const single = /^'((?:[^']|'')*)'([ \t]*(?:#.*)?)$/.exec(value);
    if (single)
    {
        const text = (single[1] ?? '').replace(/''/g, '\'');
        return text.trim() ? text : null;
    }
    if (/^["']/.test(value)) return value;
    return value.replace(/[ \t]#.*$/, '').trimEnd();
}

// One YAML scalar: its quotes off, the ` # comment` after it dropped.
function scalarOf(raw: string): string
{
    const value = raw.trim();
    const quoted = /^(["'])(.*?)\1[ \t]*(?:#.*)?$/.exec(value);
    return quoted ? quoted[2] ?? '' : value.replace(/(?:^|[ \t])#.*$/, '').trim();
}

// The frontmatter's `paths:` as a list: an inline `["a", "b"]` on one line or several, `- item` lines, or a comma-separated
// string whose braces keep their commas (code.claude.com/docs/en/memory, 'Rule frontmatter reference'); [] when there is none.
export function pathsOf(text: unknown): string[]
{
    const fm = (/^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text)) || [])[1] ?? '';
    const list = /^paths:[ \t]*\[([\s\S]*?)\][ \t]*(?:#.*)?$/m.exec(fm);
    if (list) return ((list[1] ?? '').match(/"[^"]*"|'[^']*'|[^,\s][^,]*/g) || []).map(scalarOf).filter(Boolean);
    const m = /^paths:[ \t]*(.*)((?:\r?\n[ \t]*(?:-.*|#.*|$))*)/m.exec(fm);
    if (!m) return [];
    const inline = scalarOf(m[1] ?? '');
    if (inline) return (inline.match(/(?:\{(?:[^{}]|\{[^{}]*\})*\}|[^,])+/g) || []).map((s) => s.trim()).filter(Boolean);
    return (m[2] ?? '').split(/\r?\n/).filter((l) => /^\s*-/.test(l)).map((l) => scalarOf(l.replace(/^\s*-/, ''))).filter(Boolean);
}

// A glob as an anchored RegExp, the way Claude Code matches a rule's paths: `**/` any folders, a trailing `/**` all below,
// `*` and `?` within a segment, `[...]` a class, `{a,b}` (nested too) either, a leading `/` the rule's own folder, no `/` at
// all any folder (`*.md`: code.claude.com/docs/en/memory, 'Path-specific rules'); null on a negation, an unclosed brace or class, or a class no RegExp takes (`[z-a]`).
export function pathGlob(glob: unknown): RegExp | null
{
    const anyFolder = String(glob).includes('/') ? '' : '(?:.*/)?';
    const g = String(glob).replace(/^\//, '');
    if (g.startsWith('!')) return null;
    let depth = 0;
    let re = '';
    for (let i = 0; i < g.length;)
    {
        if (g.startsWith('**/', i)) { re += '(?:.*/)?'; i += 3; }
        else if (g.slice(i) === '/**') { re += '/.*'; i = g.length; }
        else if (g.startsWith('**', i)) { re += '.*'; i += 2; }
        else if (g[i] === '*') { re += '[^/]*'; i += 1; }
        else if (g[i] === '?') { re += '[^/]'; i += 1; }
        else if (g[i] === '[')
        {
            const end = g.indexOf(']', i + 2);
            if (end < 0) return null;
            re += `[${g.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
            i = end + 1;
        }
        else if (g[i] === '{') { re += '(?:'; depth += 1; i += 1; }
        else if (g[i] === '}' && depth) { re += ')'; depth -= 1; i += 1; }
        else if (g[i] === ',' && depth) { re += '|'; i += 1; }
        else { re += (g[i] ?? '').replace(/[.+^$()|\\\]}]/, (c) => `\\${c}`); i += 1; }
    }
    if (depth) return null;
    // a run of `**/` or of `**` is one: a group for each would backtrack through every split of the path, inside the guards' own process
    const one = re.replace(/(?:\.\*|\(\?:\.\*\/\)\?){2,}/g, (run) => (run.split('(?:.*/)?').join('') ? '.*' : '(?:.*/)?'));
    try { return new RegExp(`^${anyFolder}${one}$`); } catch { return null; }
}

// The KEY LINE of a rule (card 'Layered native rules', 2026-11-23): its first sentence once the frontmatter, every HTML
// comment (one over several lines included), the headings and fenced blocks are gone - a sentence ends at '.', '!' or
// '?' before whitespace or the end, never inside a code span nor before a lowercase word - cut at KEY_LINE_CHARS with ', ...'.
export function keyLine(text: unknown): string
{
    let body = String(text).replace(/\r\n/g, '\n');
    const fm = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(body);
    if (fm) body = body.slice(fm[0].length);
    body = body.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '');
    const prose = body.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n').trim();
    const flat = (prose.split(/\n\s*\n/)[0] || '').replace(/\s+/g, ' ').trim();
    let inCode = false;
    let end = flat.length;
    for (let i = 0; i < flat.length; i++)
    {
        if (flat[i] === '`') inCode = !inCode;
        else if (!inCode && /[.!?]/.test(flat[i] ?? '') && (i + 1 === flat.length || (flat[i + 1] === ' ' && !/[a-z]/.test(flat[i + 2] || ''))))
        { end = i + 1; break; }
    }
    const sentence = flat.slice(0, end);
    if (sentence.length <= KEY_LINE_CHARS) return sentence;
    const room = KEY_LINE_CHARS - KEY_LINE_TAIL.length;
    const cut = sentence.lastIndexOf(' ', room);
    return `${sentence.slice(0, cut > 0 ? cut : room).replace(/[,;:\s-]+$/, '')}${KEY_LINE_TAIL}`;
}
