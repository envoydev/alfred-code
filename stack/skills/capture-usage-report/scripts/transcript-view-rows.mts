// transcript-view-rows.mts - a transcript's text as numbered rows, and what one row says: its blocks, its typed text, its tool call and its one line.
import type { Block, Entry, Row, ToolInput } from './transcript-view-types.mts';
import { ASK_TOOL, COMMAND_TAG, DISPATCH_TOOLS, HARNESS, WIDTH } from './transcript-view-constants.mts';

// A call the reader cannot serve; the command prints its message with the usage text.
export class UsageError extends Error {}

export function errorDetail(e: unknown): string
{
    if (e instanceof Error) return ('code' in e && typeof e.code === 'string' && e.code) || e.message;
    return String(e);
}

// Every row, its 1-based line number kept; a line that is no JSON (a torn tail) is skipped, never fatal.
export function parseRows(text: string): Row[]
{
    const rows: Row[] = [];
    text.split(/\r?\n/).forEach((line, i) =>
    {
        if (!line.trim()) return;
        try { const o: Entry | null = JSON.parse(line); if (o && typeof o === 'object') rows.push({ L: i + 1, o }); } catch { /* torn line */ }
    });
    return rows;
}

export const oneLine = (value: unknown, max: number): string => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max)}...` : text; };
export const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}\n... [${text.length - max} more chars]` : text);
export const hms = (ts: unknown): string => (typeof ts === 'string' && ts.length >= 19 ? ts.slice(11, 19) : '--:--:--');

export function blocks(o: Entry): Block[]
{
    const content = o.message?.content;
    if (Array.isArray(content)) return content;
    return typeof content === 'string' ? [{ type: 'text', text: content }] : [];
}

export function resultText({ content }: Block): string
{
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map((part) => (part?.type === 'text' ? part.text : part?.type ? `[${part.type}]` : '')).join('\n');
}

// A row the user TYPED: a user row whose text is not a tool result and not text the harness wrote.
export function typedText(o: Entry): string | null
{
    if (o.type !== 'user' || o.isMeta) return null;
    const content = o.message?.content;
    const isTyped = (text: string): boolean => !HARNESS.test(text) || COMMAND_TAG.test(text);
    if (typeof content === 'string') return isTyped(content) ? content : null;
    if (!Array.isArray(content) || content.some((b) => b?.type === 'tool_result')) return null;
    const text = content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
    return text && isTyped(text) ? text : null;
}

// What a tool call names, in one phrase: its command, path, pattern, skill, question or brief.
export function inputHead(name: string | undefined, given: ToolInput | undefined): string
{
    const input = given || {};
    if (name === ASK_TOOL) return (input.questions || []).map((q) => q && q.question).filter(Boolean).join(' | ');
    if (name === 'Skill') return `${input.skill || ''} ${input.args || ''}`;
    if (name !== undefined && DISPATCH_TOOLS.includes(name)) return `${input.subagent_type || 'general-purpose'}${input.model ? ` (${input.model})` : ''}: ${input.description || ''}`;
    return input.command || input.file_path || input.path || input.pattern || input.url || input.query || input.description || JSON.stringify(input);
}

function assistantLine(head: string, o: Entry): string | null
{
    const parts = blocks(o).flatMap((b) =>
    {
        if (b.type === 'text') return [`text: ${oneLine(b.text, WIDTH.text)}`];
        return b.type === 'tool_use' ? [`${b.name}: ${oneLine(inputHead(b.name, b.input), WIDTH.text)}`] : [];
    });
    const usage = o.message?.usage;
    const context = usage ? (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) : 0;
    return parts.length ? `${head} assistant${context ? ` [ctx ${Math.round(context / 1000)}k]` : ''} ${parts.join(' / ')}` : null;
}

function userLine(head: string, o: Entry): string | null
{
    const typed = typedText(o);
    if (typed !== null) return `${head} USER: ${oneLine(typed, WIDTH.typed)}`;
    const results = blocks(o).filter((b) => b?.type === 'tool_result');
    if (!results.length) return null;
    const shown = results.map((b) => { const text = resultText(b); return `${text.length} chars ${oneLine(text, WIDTH.result)}`; });
    return `${head} result${results.some((b) => b.is_error) ? ' ERROR' : ''}: ${shown.join(' / ')}`;
}

// One line per row - the timeline's shape and the pack's; null for a row that says nothing.
export function summary({ L, o }: Row): string | null
{
    const head = `L${L} ${hms(o.timestamp)}`;
    if (o.type === 'assistant') return assistantLine(head, o);
    if (o.type === 'user') return userLine(head, o);
    if (o.type === 'system' && o.subtype) return `${head} system ${o.subtype}${o.content ? `: ${oneLine(o.content, WIDTH.system)}` : ''}`;
    return null;
}
