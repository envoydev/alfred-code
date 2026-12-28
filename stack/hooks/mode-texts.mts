// mode-texts.mts - what a text types and where it came from: the words of a switch, whether a schedule or an agent's message
// holds the text, and the waiting queue row of a prompt.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SCHEDULE_TOOLS, SCHEDULED_FILE, STANDING_TAIL_BYTES } from './mode-queue-constants.mts';
import { SCORING_LEVEL, SCORING_ROUNDS, SCORING_STALL } from './hook-prelude-scoring-constants.mts';
import type { ModeFlags } from './guard-fresh-session-start-types.mts';
import type { ModeHost, Standing, Waiting } from './mode-types.mts';
const require = createRequire(import.meta.url);

export const sized = (value: string | null): number | null => (value ? Number(value) : null);

// The words of the mode itself as the grammar reads them, so both spellings are one; '' for a command that switches nothing.
export function wordsOf(flags: ModeFlags): string
{
    if (flags.extra) return '';
    const word = flags.mode === 'auto-run' ? flags.autoRun : flags.mode === 'auto-compact' ? flags.compact : flags.mode === 'scoring' ? flags.scoring : flags.mode === 'guard-level' ? flags.guardLevel : null;
    if (!word) return '';
    const more = flags.mode === 'auto-run' ? [flags.presence] : flags.mode === 'auto-compact' ? [flags.window]
        : flags.mode === 'scoring' ? [sized(flags.level), sized(flags.rounds), flags.end, sized(flags.stall), flags.floor && word === 'on' ? 'floor' : ''] : [];
    return [word, ...more].filter((part) => part !== null && part !== undefined && part !== '').join(' ');
}

// One spelling: a command's tagged row reads as the line the user typed, with no blanks at either end and one between words.
export function spelled(text: string): string
{
    const trimmed = text.trim();
    const name = trimmed.startsWith('<command-') ? /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/.exec(trimmed) : null;
    const line = name ? `/${name[1]} ${(/<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(trimmed) ?? [])[1] ?? ''}` : trimmed;
    return line.replace(/\s+/g, ' ').trim();
}

// Whether a string of a call's input, at any depth, is the typed text.
const holdsText = (value: unknown, wanted: string): boolean => (typeof value === 'string' ? spelled(value) === wanted
    : Boolean(value) && typeof value === 'object' && Object.values(value as object).some((one) => holdsText(one, wanted)));
// The same in a text no parser took: the typed text between a JSON string's quotes, blanks at both ends, escaped ones too.
const quoted = (wanted: string): RegExp =>
{
    const escaped = JSON.stringify(wanted).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '(?:\\s|\\\\[nrt])+');
    return new RegExp(`"(?:\\s|\\\\[nrt])*${escaped}(?:\\s|\\\\[nrt])*"`);
};

// Whether a text reaches the session by itself: it is a whole value of a call that schedules or sends it, or of the schedule
// file; or, for a queue row (`rowAt`, its first byte), the schedule's own row before it fired it. Such a row answers for the
// first enqueue of the text after it alone. A queue row whose transcript cannot be read counts as scheduled.
export function scheduled(host: ModeHost, text: string, rowAt?: number): boolean
{
    const wanted = spelled(text);
    if (!wanted) return false;
    try
    {
        const kept = fs.readFileSync(path.join(host.root, ...SCHEDULED_FILE), 'utf8');
        let data: unknown;
        try { data = JSON.parse(kept); }
        catch { if (quoted(wanted).test(kept) || spelled(kept) === wanted) return true; }
        if (holdsText(data, wanted)) return true;
    }
    catch { /* no schedule file */ }
    const file = String(host.payload.transcript_path ?? '');
    try { fs.accessSync(file, fs.constants.R_OK); if (!fs.statSync(file).isFile()) return rowAt !== undefined; }
    catch { return rowAt !== undefined; }
    const { linesWith, rowOf } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    const long = quoted(wanted);
    let called = false;
    let fired = 0;
    linesWith(file, [...SCHEDULE_TOOLS, 'scheduled_task_fire', '"enqueue"'], (line, offset) =>
    {
        const row = rowOf(line) as { type?: unknown; subtype?: unknown; operation?: unknown; prompt?: unknown; content?: unknown; message?: { content?: unknown } } | null;
        if (!row)   // a row too long to parse is read as text
        {
            const raw = line.toString('utf8');
            if (long.test(raw) && [...SCHEDULE_TOOLS].some((name) => raw.includes(`"${name}"`))) called = true;
            return;
        }
        const blocks = row.type === 'assistant' && Array.isArray(row.message?.content) ? row.message.content as { type?: unknown; name?: unknown; input?: unknown }[] : [];
        if (blocks.some((b) => b?.type === 'tool_use' && SCHEDULE_TOOLS.has(String(b.name)) && holdsText(b.input, wanted))) called = true;
        if (rowAt === undefined || offset >= rowAt) return;
        if (row.type === 'system' && row.subtype === 'scheduled_task_fire' && spelled(String(row.prompt ?? '')) === wanted) fired++;
        else if (fired && row.type === 'queue-operation' && row.operation === 'enqueue' && spelled(String(row.content ?? '')) === wanted) fired--;
    });
    return called || fired > 0;
}

// The line a typed scoring size outside its range gets; '' where every size may be written. `on level 90` reads as
// stall 90: with an on, no level typed and a number in the level range, the order the user may have meant is named.
export function scoringRefusal(flags: ModeFlags): string
{
    const level = sized(flags.level);
    const rounds = sized(flags.rounds);
    const stall = sized(flags.stall);
    if (level !== null && (level < SCORING_LEVEL.min || level > SCORING_LEVEL.max)) return `[mode] the level is a whole number from ${SCORING_LEVEL.min} to ${SCORING_LEVEL.max} - nothing changed`;
    if (rounds !== null && (rounds < SCORING_ROUNDS.min || rounds > SCORING_ROUNDS.max)) return `[mode] the rounds are a whole number from ${SCORING_ROUNDS.min} to ${SCORING_ROUNDS.max} - nothing changed`;
    if (stall === null || (stall >= SCORING_STALL.min && stall <= SCORING_STALL.max)) return '';
    const levelLike = stall >= SCORING_LEVEL.min && stall <= SCORING_LEVEL.max;
    const order = flags.scoring === 'on' && level === null && levelLike ? ' - to set the level, type on <level> level <stall>' : '';
    return `[mode] the stall is a whole number from ${SCORING_STALL.min} to ${SCORING_STALL.max}${order} - nothing changed`;
}

// The words a text types of one mode, so a waiting row is matched by what it switches and not by its spelling.
export function keyOf(host: ModeHost, text: string): string
{
    const flags = host.prelude.modeFlags(text);
    const words = flags.mode ? wordsOf(flags) : '';
    return words ? `${flags.mode} ${words}` : '';
}
// The tail of the transcript, each line with the byte it starts at.
function tailLines(file: string): { line: string; at: number }[]
{
    let fd: number | undefined;
    try
    {
        fd = fs.openSync(file, 'r');
        const size = fs.fstatSync(fd).size;
        const start = Math.max(0, size - STANDING_TAIL_BYTES);
        const bytes = Buffer.alloc(size - start);
        const read = fs.readSync(fd, bytes, 0, bytes.length, start);
        const out: { line: string; at: number }[] = [];
        let from = 0;
        while (from < read)
        {
            const nl = bytes.indexOf(10, from);
            const end = nl === -1 || nl > read ? read : nl;
            if (start === 0 || from > 0) out.push({ line: bytes.toString('utf8', from, end), at: start + from });   // a cut first line is no row
            from = end + 1;
        }
        return out;
    }
    catch { return []; }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}
// The waiting queue rows that type what this prompt types. A later remove of the same text takes one, a later typed row with
// the same words takes one, popAll takes all; a dequeue names no text and takes nothing.
export function standing(host: ModeHost, prompt: string): Standing
{
    const { typedRowText } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    const wanted = keyOf(host, prompt);
    const waiting: (Waiting & { text: string })[] = [];
    let blank: number | null = null;
    let held: number | null = null;   // a textless row, until the next line says it was no dequeue
    for (const { line, at } of tailLines(String(host.payload.transcript_path ?? '')))
    {
        if (held !== null && !(line.includes('"queue-operation"') && line.includes('"dequeue"'))) blank = held;
        held = null;
        if (!line.includes('"queue-operation"') && !line.includes('"user"')) continue;
        let row: { type?: string; operation?: unknown; content?: unknown; timestamp?: unknown; sessionId?: unknown };
        try { row = JSON.parse(line); } catch { continue; }
        if (row?.type === 'queue-operation')
        {
            if (row.sessionId && row.sessionId !== host.payload.session_id) continue;
            const text = typeof row.content === 'string' ? row.content.trim() : '';
            const time = Date.parse(String(row.timestamp)) || 0;
            if (row.operation === 'enqueue' && !text) held = time;
            else if (row.operation === 'enqueue' && wanted && keyOf(host, text) === wanted) waiting.push({ at, time, text });
            else if (row.operation === 'remove') { const i = waiting.findIndex((one) => one.text === text); if (i !== -1) waiting.splice(i, 1); }
            else if (row.operation === 'popAll') waiting.length = 0;
            continue;
        }
        const typed = typedRowText(row as Parameters<typeof typedRowText>[0]);
        if (!typed) continue;
        blank = null;
        if (wanted && keyOf(host, typed) === wanted) waiting.shift();
    }
    if (held !== null) blank = held;
    const own = waiting[0];
    return { own: own ? { at: own.at, time: own.time } : null, blank };
}
