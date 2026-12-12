// The web-command guard's lines: what a web result's text holds, which of it is kept, and which stored line a
// command repeats. Pure: text in, values out.
import { redactShapes } from './hook-prelude.mts';
import { riskOf } from './guard-web-command-critical.mts';
import {
    AGENT_FIELD, ENTER_SLICE, ENTER_WORD, EVENT_FIELD, EVENT_PRE, EXPANSION_MARK, JSON_ESCAPE, JSON_ESCAPED, KEY_RUNS, SESSION_FIELD, TOOL_FIELD, LEAF_DEPTH, LINE_SPLIT, LURE_WINDOW, MARKDOWN_MARKS, MAX_LINE, MAX_LINES, MIN_MATCH, PASTE_ENTER_WINDOW, PASTE_KEY,
    PHRASE_RUN, PROMPT_START, QUERY_START, QUOTE_ESCAPES, QUOTE_ESCAPES_ALL, READ_CAP, REGEX_SPECIALS, RESPONSE_FIELDS, RISK_PREFIXES, RISK_WORDS, SPACES, STATE_VERSION, URL_START, ZERO_WIDTH,
} from './guard-web-command-constants.mts';
import type { LineHit, Payload, WebRecord, WebState } from './guard-web-command-types.mts';

interface Span { start: number; end: number }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// The string parts of one content value: a string, or an array of strings and `{ text }` blocks.
function contentParts(value: unknown): string[]
{
    if (typeof value === 'string') return [value];
    if (!Array.isArray(value)) return [];
    const parts: string[] = [];
    for (const item of value as unknown[])
    {
        if (typeof item === 'string') parts.push(item);
        else if (isObject(item) && typeof item.text === 'string') parts.push(item.text);
    }
    return parts;
}

// Every string leaf of a structured value, in order, down to LEAF_DEPTH levels; stops once READ_CAP characters are held.
function leavesOf(value: unknown, depth: number, out: string[], held: { size: number }): void
{
    if (held.size > READ_CAP) return;
    if (typeof value === 'string')
    {
        out.push(value);
        held.size += value.length;
    }
    else if (depth < LEAF_DEPTH && isObject(value))
    {
        for (const child of Object.values(value)) leavesOf(child, depth + 1, out, held);
    }
}

// The text of a tool result: a string as is, else its string parts, else every string leaf of it, one per line, as
// written (never its JSON, which would escape quotes and backslashes). Cut to READ_CAP characters. Never throws.
export function responseText(response: unknown): string
{
    try
    {
        if (typeof response === 'string') return response.slice(0, READ_CAP);
        if (!isObject(response)) return '';
        const parts = Array.isArray(response) ? contentParts(response) : RESPONSE_FIELDS.flatMap((field) => contentParts(response[field]));
        if (parts.length > 0) return parts.join('\n').slice(0, READ_CAP);
        const leaves: string[] = [];
        leavesOf(response, 0, leaves, { size: 0 });
        return leaves.join('\n').slice(0, READ_CAP);
    }
    catch
    {
        return '';
    }
}

const spansOf = (text: string, pattern: RegExp): Span[] =>
    [...text.matchAll(pattern)].map((found) => ({ start: found.index, end: found.index + found[0].length }));

// A paste key counts when Enter or Return follows it within PASTE_ENTER_WINDOW characters.
function pasteSpans(text: string): Span[]
{
    return spansOf(text, PASTE_KEY).filter((span) =>
    {
        const enter = ENTER_WORD.exec(text.slice(span.end, span.end + ENTER_SLICE));
        return enter !== null && enter.index <= PASTE_ENTER_WINDOW;
    });
}

// Is some phrase within LURE_WINDOW characters of the key, before or after it? The phrases are sorted and apart.
function phraseNear(phrases: readonly Span[], key: Span): boolean
{
    let low = 0;
    let high = phrases.length;
    while (low < high)
    {
        const middle = (low + high) >> 1;
        if ((phrases[middle]?.end ?? 0) >= key.start - LURE_WINDOW) high = middle;
        else low = middle + 1;
    }
    const phrase = phrases[low];
    return phrase !== undefined && phrase.start <= key.end + LURE_WINDOW;
}

// A lure page: a human-check phrase and a keystroke run instruction within LURE_WINDOW characters of it. Case-folded,
// whitespace collapsed, markdown marks (*, _, backtick) dropped. Never throws.
export function isLurePage(text: string): boolean
{
    try
    {
        const folded = String(text ?? '').replace(MARKDOWN_MARKS, '').replace(ZERO_WIDTH, '').toLowerCase().replace(SPACES, ' ');
        const phrases = spansOf(folded, PHRASE_RUN);
        if (phrases.length === 0) return false;
        const keys = [...KEY_RUNS.flatMap((pattern) => spansOf(folded, pattern)), ...pasteSpans(folded)];
        return keys.some((key) => phraseNear(phrases, key));
    }
    catch
    {
        return false;
    }
}

// One line as a person copies it: no leading prompt, one space between words, no ends.
export const normalizeLine = (line: string): string => String(line ?? '').replace(PROMPT_START, '').replace(SPACES, ' ').trim();

// A filter over words: does a line hold one of them as a whole word (not a URL scheme such as `https://`)? One compiled pattern;
// a line with a quote or a backslash is looked at again without them, since the readers drop them inside a word, and a line
// with a `$` or a backtick always passes, since the command word may come from an expansion and the filter adds no decoder.
export function riskFilterFrom(words: Iterable<string>, prefixes: readonly string[] = []): (line: string) => boolean
{
    const escaped = (list: Iterable<string>): string => [...list].map((word) => word.replace(REGEX_SPECIALS, '\\$&')).join('|');
    const whole = `(?:${escaped(words)})(?![a-z0-9_-]|://)`;
    const pattern = new RegExp(`(?<![a-z0-9_-])(?:${prefixes.length > 0 ? `${whole}|(?:${escaped(prefixes)})` : whole})`);
    return (line) =>
    {
        const folded = line.toLowerCase();
        return EXPANSION_MARK.test(folded) || pattern.test(folded) || (QUOTE_ESCAPES.test(folded) && pattern.test(folded.replace(QUOTE_ESCAPES_ALL, '')));
    };
}

// Can the line carry a risk? The full reader runs only on a line that passes the filter: a reader word (also one that shows once
// quotes and backslashes are removed), a `$` or a backtick.
export const mayBeRisky = riskFilterFrom(RISK_WORDS, RISK_PREFIXES);

// What a result keeps: every line of a lure page, else the lines that carry a risk; masked, cut, and at most MAX_LINES.
export function recordFrom(text: string, source: string, at: number): WebRecord | null
{
    try
    {
        const lure = isLurePage(text);
        // A lure page keeps all its lines, its risky ones first: a page with filler ahead of the command would else lose it past the cap.
        const risky: string[] = [];
        const rest: string[] = [];
        for (const raw of String(text ?? '').split(LINE_SPLIT))
        {
            if (risky.length >= MAX_LINES) break;
            const line = normalizeLine(raw);
            if (line === '') continue;
            const keep = lure ? mayBeRisky(line) : mayBeRisky(line) && riskOf(line) !== null;
            if (keep) risky.push(redactShapes(line).slice(0, MAX_LINE));
            else if (lure && rest.length < MAX_LINES) rest.push(redactShapes(line).slice(0, MAX_LINE));
        }
        const lines = [...risky, ...rest].slice(0, MAX_LINES);
        if (lines.length === 0) return null;
        return { version: STATE_VERSION, at, source: redactShapes(source).slice(0, MAX_LINE), lure, lines };
    }
    catch
    {
        return null;
    }
}

// Where a result came from: a URL without its query and fragment, a non-URL string as is, else ''.
export function sourceOf(url: unknown): string
{
    if (typeof url !== 'string') return '';
    return URL_START.test(url) ? url.replace(QUERY_START, '') : url;
}

// The newest stored line that the command repeats (the command masked as a stored line is): the command holds the line, or the line holds the whole command,
// and the shorter of the two has MIN_MATCH characters or more. Over the newest MAX_LINES lines across records.
export function storedHit(command: string, state: WebState): LineHit | null
{
    try
    {
        const wanted = redactShapes(normalizeLine(command));
        if (wanted.length < MIN_MATCH) return null;
        const entries = state.records.flatMap((record) => record.lines.map((line) => ({ record, line })));
        for (const { record, line } of entries.slice(-MAX_LINES).reverse())
        {
            if (line.length < MIN_MATCH || !(wanted.includes(line) || line.includes(wanted))) continue;
            return { kind: record.lure ? 'lure' : 'risky', line, source: record.source, at: record.at };
        }
        return null;
    }
    catch
    {
        return null;
    }
}

// A payload read from the raw head of text that did not parse, or that was too large to: its event, tool, session and seat
// found by their keys, and the head itself, its JSON escapes put back, as the command or the result. Null where the head
// names no event or no tool. Never throws.
export function payloadFromHead(head: string): Payload | null
{
    try
    {
        const event = EVENT_FIELD.exec(head)?.[1];
        const tool = TOOL_FIELD.exec(head)?.[1];
        if (event === undefined || tool === undefined) return null;
        const text = head.replace(JSON_ESCAPE, (_all: string, hex: string | undefined, simple: string | undefined) =>
            (hex === undefined ? (JSON_ESCAPED[simple ?? ''] ?? simple ?? '') : String.fromCharCode(Number.parseInt(hex, 16))));
        const found: Payload = { hook_event_name: event, tool_name: tool, session_id: SESSION_FIELD.exec(head)?.[1] ?? '' };
        const seat = AGENT_FIELD.exec(head)?.[1];
        if (seat !== undefined) found.agent_id = seat;
        return event === EVENT_PRE ? { ...found, tool_input: { command: text } } : { ...found, tool_input: {}, tool_response: text };
    }
    catch
    {
        return null;
    }
}
