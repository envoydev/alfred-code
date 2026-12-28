// The files a Bash command writes, read from its text. Pure.
import { HEREDOC_WRITE, NEUTRAL_SEGMENT, PRINTF_HEAD, UNEXPANDED_PATH, WORD_ONLY } from './constants.mts';

const unquote = (w: string): string => (/^(["']).*\1$/s.test(w) && w.length > 1 ? w.slice(1, -1) : w);

// One line cut at `&&`, `||`, `;`, `|` and `&` outside quotes; `or` says the line held a `||`.
function cutLine(line: string): { parts: string[]; or: boolean }
{
    const parts: string[] = [];
    let or = false;
    let quote = '';
    let from = 0;
    for (let i = 0; i < line.length; i++)
    {
        const ch = line.charAt(i);
        if (quote) { if (ch === quote) quote = ''; else if (ch === '\\' && quote === '"') i++; continue; }
        if (ch === '\\') { i++; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch !== '&' && ch !== '|' && ch !== ';') continue;
        const pair = line.charAt(i + 1) === ch && ch !== ';';
        if (ch === '|' && pair) or = true;
        parts.push(line.slice(from, i));
        if (pair) i++;
        from = i + 1;
    }
    parts.push(line.slice(from));
    return { parts: parts.map((p) => p.trim()).filter(Boolean), or };
}

// The files a Bash command writes when EVERY segment of it is a heredoc write (`cat >`, `cat >>`, `tee`), a
// `printf ... > path`, `cd <dir>` or `mkdir [-p] <dir>`. Any other segment, a `||`, an open heredoc or a path that
// needs the shell to expand it gives none: a write joined to another command does not happen before that command's
// own checks, so no place for its event grades both right. A path is kept as written, no cd resolved.
export function bashWrites(command: string): { path: string; content: string }[]
{
    const lines = command.replace(/\r\n?/g, '\n').split('\n');
    const writes: { path: string; content: string; tag?: string }[] = [];
    for (let n = 0; n < lines.length; n++)
    {
        const cut = cutLine(lines[n] ?? '');
        if (cut.or) return [];
        const bodies: (typeof writes)[number][] = [];
        for (const part of cut.parts)
        {
            const heredoc = HEREDOC_WRITE.exec(part);
            const printf = heredoc ? null : printfWrite(part);
            if (heredoc)
            {
                const pending = { path: unquote(String(heredoc[1])), content: '', tag: unquote(String(heredoc[2])) };
                bodies.push(pending);
                writes.push(pending);
            }
            else if (printf) writes.push(printf);
            else if (!NEUTRAL_SEGMENT.test(part)) return [];
        }
        for (const body of bodies)
        {
            const end = lines.findIndex((l, i) => i > n && l === body.tag);
            if (end < 0) return [];
            body.content = lines.slice(n + 1, end).join('\n');
            n = end;
        }
    }
    return writes.every((w) => w.path && !UNEXPANDED_PATH.test(w.path)) ? writes.map(({ path: file, content }) => ({ path: file, content })) : [];
}

// `printf <args> > <path>` as one segment: ONE unquoted `>`, no `>>`, `&>` or `2>`, and a single word after it. One
// pass over the text, quote-aware as `cutLine` is, so a long run of spaces costs time in line with its length.
function printfWrite(part: string): { path: string; content: string } | null
{
    const head = PRINTF_HEAD.exec(part);
    if (!head) return null;
    let quote = '';
    let at = -1;
    for (let i = head[0].length; i < part.length; i++)
    {
        const ch = part.charAt(i);
        if (quote) { if (ch === quote) quote = ''; else if (ch === '\\' && quote === '"') i++; continue; }
        if (ch === '\\') { i++; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch !== '>') continue;
        if (at >= 0) return null;
        at = i;
    }
    if (at < 0 || quote) return null;
    const before = part.charAt(at - 1);
    if (before === '&' || (/\d/.test(before) && /\s/.test(part.charAt(at - 2)))) return null;
    const content = part.slice(head[0].length, at).trim();
    const target = part.slice(at + 1).trim();
    return content && WORD_ONLY.test(target) ? { path: unquote(target), content } : null;
}
