// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-read.mts - how a rule file is read: its rendered text, its `paths:` globs as Claude Code matches them, its
// key line and the rule files of one folder. rules-session-command.mts (the loader) and rules-summary.mts (the summary and
// edit-time lines) both import it, so neither loads the other to read a rule.
import fs from 'node:fs';
import path from 'node:path';

export const RULE_FILES = ['.claude', 'rules'];
const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const mdFiles = (dir: string) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && isFile(path.join(dir, f))).sort(); } catch { return []; } };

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

// The frontmatter's `paths:` as a list: an inline `["a", "b"]`, a scalar or `- item` lines; [] when there is none.
export function pathsOf(text: unknown): string[]
{
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text));
    const m = fm && /^paths:[ \t]*(.*)((?:\r?\n[ \t]*-.*)*)/m.exec(fm[1] ?? '');
    if (!m) return [];
    const inline = (m[1] ?? '').trim();
    const list = /^\[(.*)\]$/.exec(inline);
    const items = !inline ? (m[2] ?? '').split(/\r?\n/).map((l) => l.replace(/^\s*-/, '')) : list ? (list[1] ?? '').match(/"[^"]*"|'[^']*'|[^,]+/g) || [] : [inline];
    return items.map((s) => s.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean);
}

// A glob as an anchored RegExp, the way Claude Code matches a rule's paths: `**/` any folders, a trailing `/**` all below,
// `*` and `?` within a segment, `[...]` a class, `{a,b}` (nested too) either, a leading `/` the rule's own folder;
// null on a negation or an unclosed brace or class.
export function pathGlob(glob: unknown): RegExp | null
{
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
    return depth ? null : new RegExp(`^${re}$`);
}

// The KEY LINE of a rule (card 'Layered native rules', 2026-11-23): its first sentence once the frontmatter, every HTML
// comment (one over several lines included), the headings and fenced blocks are gone - a sentence ends at '.', '!' or
// '?' before whitespace or the end, never inside a code span nor before a lowercase word - cut at KEY_LINE_CHARS with ', ...'.
const KEY_LINE_CHARS = 240;
const KEY_LINE_TAIL = ', ...';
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
