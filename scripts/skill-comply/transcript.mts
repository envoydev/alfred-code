import { ASK_TIMEOUT_RE } from '../../stack/hooks/hook-prelude.mts';
import type { Mark, ParsedRun, Row, TraceEvent } from './types.mts';

export const TEXT = '@text';
// A shell tool's non-zero exit comes back is_error with this head - the command RAN.
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const EXIT_STATUS = /^Exit code \d+/;

// A Bash call that does nothing but write files gets one synthetic `Write` event per file, so every write matcher
// grades a heredoc write like a Write call. A word is bare or in one pair of quotes.
const BASH_WRITE_MARK = 'bash-write';
const WORD = String.raw`"[^"]*"|'[^']*'|[^\s'"<>|&;()]+`;
const HEREDOC_WRITE = new RegExp(String.raw`^(?:cat\s*>>?|tee\s)\s*(${WORD})\s*<<(?!-)\s*(${WORD})$`);
const PRINTF_HEAD = /^printf\s+/;
const WORD_ONLY = new RegExp(`^(?:${WORD})$`);
const NEUTRAL_SEGMENT = new RegExp(String.raw`^(?:cd\s+(?:${WORD})|mkdir(?:\s+-p)?\s+(?:${WORD}))$`);
const UNEXPANDED_PATH = /[$`*?~[{]/;
// A user row the harness wrote with no isMeta - a task notice, a command's output, a peer session's message, an
// interrupt marker (hook-prelude.mts harnessPrompt's list) - is no typed turn: it marks as an attachment.
const HARNESS_ROW = /^\s*(?:<(?:local-command-stdout|local-command-caveat|task-notification|agent-message|cross-session-message|bash-input|bash-stdout|bash-stderr|system-reminder)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message:|Here is a note offered by a side agent\b|\[Request interrupted by user)/;

// --- the transcript -------------------------------------------------------------------------------

// One ordered trace of the MAIN session: tool calls (deduplicated by id - a streamed message can
// repeat a block) and assistant text blocks. A subagent's lines are its own session, not this one -
// unless `sidechain` says the text IS a seat's own transcript (`subagents/agent-*.jsonl`, every row
// marked isSidechain).
// `marks` place the user rows in that trace (item 7, 2026-10-25): `at` is how many events came before
// the row, `kind` a typed `prompt`, a `<command-name>` row (`command`, still a user turn) or a
// harness-written `attachment` (a hook's text, a skill body - no user turn); a tool result is no mark.
// A session file's `attachment` rows mark too: a hook's additionalContext (its text), the instruction
// files a session or a seat loaded (their paths, one per line), and a prompt typed while the run was busy
// (`queued_command`, a typed `prompt`).
// Each event carries `ts`, its row's timestamp in ms (null when the row has none).
// `seat` reads the other half of a stream-json run: ONLY the rows a dispatched seat wrote (each carries
// `parent_tool_use_id`), the main session's rows and its result row dropped - a fixture whose steps
// grade the seat's own work (`run.trace: 'seat'`).
export function parseTranscript(text: string, { sidechain = false, seat = false }: { sidechain?: boolean; seat?: boolean } = {}): ParsedRun
{
    const events: TraceEvent[] = [];
    const users: string[] = [];
    const marks: Mark[] = [];
    const byId = new Map<string | undefined, TraceEvent>();
    const writesOf = new Map<string, TraceEvent[]>();
    const seenText = new Set<string>();
    let lastMessage = '';
    let result = '';
    let bad = 0;
    for (const line of String(text).split('\n'))
    {
        if (!line.trim()) continue;
        let o: Row | null;
        try { o = JSON.parse(line); }
        catch { bad++; continue; }
        if (!o || typeof o !== 'object') { bad++; continue; }
        if (seat ? !o.parent_tool_use_id : (o.isSidechain === true && !sidechain) || o.parent_tool_use_id) continue;
        const m = o.message;
        const stamp = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
        const ts = Number.isFinite(stamp) ? stamp : null;
        if (o.type === 'attachment' && o.attachment && typeof o.attachment === 'object')
        {
            const a = o.attachment;
            if (a.type === 'queued_command' && typeof a.prompt === 'string' && a.prompt.trim())
            {
                users.push(a.prompt);
                marks.push({ at: events.length, kind: HARNESS_ROW.test(a.prompt) ? 'attachment' : /^\s*<command-name>/.test(a.prompt) ? 'command' : 'prompt', text: a.prompt });
                continue;
            }
            const body = a.type === 'hook_additional_context' ? strings(a.content).join('\n')
                : a.type === 'instructions' ? (Array.isArray(a.files) ? a.files : []).map((f) => String((f && f.path) || '').replace(/\\/g, '/')).filter(Boolean).join('\n')
                : a.type === 'nested_memory' ? String(a.path || a.displayPath || '').replace(/\\/g, '/') : '';
            if (body) marks.push({ at: events.length, kind: 'attachment', text: body });
            continue;
        }
        if (o.type === 'assistant' && m && Array.isArray(m.content))
        {
            for (const c of m.content)
            {
                if (!c) continue;
                if (c.type === 'tool_use')
                {
                    if (c.id && byId.has(c.id)) continue;
                    const input = c.input && typeof c.input === 'object' ? c.input : {};
                    const ev = { tool: String(c.name || ''), input, inputText: jsonText(input), isError: false, failed: false, ts };
                    events.push(ev);
                    if (c.id) byId.set(c.id, ev);
                    if (canonical(ev.tool) === 'Bash' && typeof input.command === 'string')
                    {
                        const synthetic = bashWrites(input.command).map(({ path: file, content }): TraceEvent =>
                        {
                            const body = { file_path: file, content, synthetic: BASH_WRITE_MARK };
                            return { tool: 'Write', input: body, inputText: jsonText(body), isError: false, failed: false, ts };
                        });
                        events.push(...synthetic);
                        if (c.id && synthetic.length) writesOf.set(c.id, synthetic);
                    }
                }
                else if (c.type === 'text' && typeof c.text === 'string' && c.text.trim())
                {
                    const key = `${m.id || ''}|${c.text}`;
                    if (seenText.has(key)) continue;
                    seenText.add(key);
                    events.push({ tool: TEXT, input: { text: c.text }, inputText: jsonText({ text: c.text }), isError: false, failed: false, ts });
                    lastMessage = c.text;
                }
            }
        }
        else if (o.type === 'user' && m)
        {
            // A harness-written row (a loaded skill body, a hook injection) is no user turn - the
            // skill's own receipt template must never count as the words it asks the run to quote.
            if (o.isMeta === true)
            {
                const body = typeof m.content === 'string' ? m.content
                    : (Array.isArray(m.content) ? m.content : []).filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
                marks.push({ at: events.length, kind: 'attachment', text: body });
                continue;
            }
            // A compaction summary, and text riding a tool-result row, are the harness's too.
            const harness = o.isCompactSummary === true || (Array.isArray(m.content) && m.content.some((c) => c && c.type === 'tool_result'));
            const typed = (t: string): void =>
            {
                users.push(t);
                const kind = harness || HARNESS_ROW.test(t) ? 'attachment' : /^\s*<command-name>/.test(t) ? 'command' : 'prompt';
                marks.push({ at: events.length, kind, text: t, ...(o.isCompactSummary === true ? { compact: true } : {}) });
            };
            if (typeof m.content === 'string') typed(m.content);
            else if (Array.isArray(m.content)) for (const c of m.content)
            {
                if (c && c.type === 'text' && typeof c.text === 'string') typed(c.text);
                else if (c && c.type === 'tool_result')
                {
                    const ev = byId.get(c.tool_use_id);
                    if (ev === undefined) continue;
                    ev.isError = c.is_error === true;
                    const body = typeof c.content === 'string' ? c.content : strings(c.content).join('\n');
                    ev.failed = ev.isError && !(SHELL_TOOLS.has(canonical(ev.tool)) && EXIT_STATUS.test(body));
                    // a write-only call that exits non-zero failed in one of its steps: its writes may not exist
                    for (const w of writesOf.get(String(c.tool_use_id)) ?? []) { w.isError = ev.isError; w.failed = ev.isError; }
                    if (canonical(ev.tool) === 'AskUserQuestion' && ASK_TIMEOUT_RE.test(body)) ev.timedOut = true;
                }
            }
        }
        else if (o.type === 'result' && typeof o.result === 'string') result = o.result;
    }
    return { events, users, lastMessage: lastMessage || result, bad, marks };
}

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

function jsonText(v: unknown): string
{
    try { return JSON.stringify(v) ?? ''; }
    catch { return ''; }
}

export function strings(v: unknown, out: string[] = []): string[]
{
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
    return out;
}

// The plugin route spells a server's tools `mcp__plugin_<n>_<n>__<tool>` (one plugin, one server,
// same name); the registration route spells them bare. Both are the same tool to a grader.
export const canonical = (name: unknown): string => String(name).replace(/^mcp__plugin_(.+?)_\1__/, 'mcp__$1__');
export const norm = (s: unknown): string => String(s).replace(/\s+/g, ' ').trim();
export const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
