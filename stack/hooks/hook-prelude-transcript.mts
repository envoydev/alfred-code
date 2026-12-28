// The transcript reads: the typed row, the client version, the last typed prompt and the answers of an ask.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import { isPlainObject } from './hook-prelude-constants.mts';
import type { Payload, Row } from './hook-prelude-types.mts';
import { readSpan } from './hook-prelude-bytes.mts';
import {
    ASK_TIMEOUT_RE, AUTO_WORD_RE, AWAY_AFTER_MS, FIRST_ROW_BYTES, LOCAL_ONLY_RE, REJECTED_RE, ROW_PARSE_MAX, SCAN_CHUNK, TRANSCRIPT_WINDOWS, WIDEST_WINDOW,
} from './hook-prelude-transcript-constants.mts';

// The whole lines of `file` from byte `start` to `size`: the first is dropped where the cut can fall inside a row.
function linesFrom(file: string, start: number, size: number): string[]
{
    const lines = readSpan(file, start, size - start).toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return lines;
}
// UNATTENDED - no person can answer (print mode, or auto-run once the user is away), so a Stop block or an offer reaches no person: it only buys
// the model another turn (pilot 2, 2026-09-27: 8 of 12 print-mode cells ended on 'docs ok', nine
// em-dash blocks re-sent finished answers). Not a gate every hook runs - the hooks that ASK call it at
// the ask; a denial that protects something never does. True on ALFRED_CODE_UNATTENDED=1 (exactly
// '1', init-plan.js's switch), or when the transcript's newest row carrying an `entrypoint` says
// `sdk-cli`: every conversation row of a `claude -p` transcript does, an interactive one says `cli`,
// and bookkeeping rows (last-prompt, atis-latch, cost-state) carry none (measured, 12 pilot-2 cells).
// The newest row decides, so a resumed session is judged by who is there now. Anything unreadable - no
// file, an empty one, a torn or garbage LAST row - is a person: the behaviour they expect.
export function transcriptField(file: string, key: string): string | null
{
    let found: fs.Stats;
    try { found = fs.statSync(file); } catch { return null; }
    // A folder is no transcript. POSIX fails the read of one by itself; Windows gives it size 0 and reads nothing, which
    // passed for an empty file in the strict read.
    if (found.isDirectory()) throw Object.assign(new Error('EISDIR: the transcript path is a folder'), { code: 'EISDIR' });
    const size = found.size;
    for (const span of TRANSCRIPT_WINDOWS)
    {
        const start = Math.max(0, size - span);
        const lines = linesFrom(file, start, size);
        let last = true;
        for (let i = lines.length - 1; i >= 0; i--)
        {
            const line = (lines[i] ?? '').trim();
            if (!line) continue;
            let row: Row | null = null;
            try { row = JSON.parse(line); } catch { /* judged below */ }
            const isRow = row !== null && typeof row === 'object' && !Array.isArray(row);
            if (last && !isRow) return null;
            last = false;
            const value = isRow && row ? row[key] : undefined;
            if (typeof value === 'string') return value;
        }
        // Nothing complete in this window: one row longer than it - read the wider one.
        if (start === 0 || !last) return null;
    }
    return null;
}
// The clock's own answer (hook-prelude-presence.mts userAway goes over it) to whether the user is away under a live stamp:
// the newest row the user TYPED (typedRowText) in the transcript's tail windows is AWAY_AFTER_MS old or more. No transcript,
// no typed row in the widest window, or one with no timestamp is away - the stamp's old reading.
export function clockAway(input?: Payload | null, now = Date.now(), unreadAway = false): boolean
{
    const file = input && typeof input === 'object' && typeof input.transcript_path === 'string' ? input.transcript_path : '';
    const at = file ? lastTypedAt(file) : 0;
    if (at) return now - at >= AWAY_AFTER_MS;
    // No typed row in the widest window. Where the transcript is longer than that window the prompt lies further back, and a run of
    // large tool output can push a minute-old prompt out of it: the user is away only where the window's own first row is old, never
    // on no reading (the ask then reaches the user).
    const first = file ? windowStartAt(file) : null;
    // A first row with no time says nothing: a caller that must not show an ask on no reading passes `unreadAway`.
    return first === null ? true : first === 0 ? unreadAway : now - first >= AWAY_AFTER_MS;
}
// The timestamp (ms) of the first complete row of the widest tail window when the transcript is longer than it (0 where that row has
// none), else null: a transcript the window holds whole has no older prompt to find.
function windowStartAt(file: string): number | null
{
    try
    {
        const size = fs.statSync(file).size;
        const start = size - WIDEST_WINDOW;
        if (start <= 0) return null;
        for (const line of linesFrom(file, start, start + FIRST_ROW_BYTES)) { const row = rowOf(line); if (row && typeof row === 'object') return tsOfRow(row); }
        return 0;
    }
    catch { return null; }
}
// The first value `find` gives for the whole lines of a tail window, the narrow one first, else 0; 0 for a failed read too.
// `wider` says a wider window follows, so `find` may give 0 to have it read.
export function fromTail(file: string, find: (lines: string[], wider: boolean) => number): number
{
    let size: number;
    try { size = fs.statSync(file).size; } catch { return 0; }
    for (const [at, span] of TRANSCRIPT_WINDOWS.entries())
    {
        const start = Math.max(0, size - span);
        let lines: string[];
        try { lines = linesFrom(file, start, size); }
        catch { return 0; }
        const found = find(lines, start > 0 && at < TRANSCRIPT_WINDOWS.length - 1);
        if (found || start === 0) return found;
    }
    return 0;
}
// Plain typed text: it opens with no tag but the ones of a typed command. A teammate's, a hook's or a paste's text does.
const opensPlain = (text: string): boolean => !/^\s*<(?!\/?command-(?:message|name|args)>)/.test(text);
// The timestamp (ms) of the newest typed row in the transcript's tail windows, else 0.
const lastTypedAt = (file: string): number => newestAt(file, isTypedCandidate, typedRowText);
// The same for the user's newest plain word, a message queued while the model worked included. A word `skip` takes is passed over.
export const lastSaidAt = (file: string, skip: (text: string) => boolean = () => false): number => newestAt(file, (line) => isTypedCandidate(line) || line.includes('"queued_command"'), (row) =>
{
    const said = saidPlain(row);
    return skip(said) ? '' : said;
});
export function saidPlain(row: Row | null): string
{
    type Sent = { type?: string; origin?: { kind?: string } | null; prompt?: unknown };
    const att = row && row.type === 'attachment' && !row.isMeta && !row.isSidechain ? row.attachment as Sent | undefined : undefined;
    const queued = att?.type === 'queued_command' && att.origin?.kind === 'human';
    const origin = (row?.origin as Sent['origin'])?.kind;
    const content = queued ? att.prompt : null;
    const text = queued
        ? (typeof content === 'string' ? content : Array.isArray(content) ? (content as { text?: string }[]).map((x) => x?.text || '').join('\n') : '')
        : origin === undefined || origin === 'human' ? typedRowText(row) : '';
    return text.trim() && !harnessPrompt(text) && opensPlain(text) ? text : '';
}
// The time of the newest row in the tail windows that `candidate` lets through and `textOf` reads a text from, else 0.
function newestAt(file: string, candidate: (line: string) => boolean, textOf: (row: Row | null) => string): number
{
    return fromTail(file, (lines) =>
    {
        for (let i = lines.length - 1; i >= 0; i--)
        {
            if (!candidate(lines[i] ?? '')) continue;
            const row = rowOf(lines[i] ?? '');
            if (textOf(row)) return tsOfRow(row);
        }
        return 0;
    });
}
// --- TRANSCRIPT READS (audit 2026-10-30 HK-03, FA-4) ----------------------------------------------------------------
// The auto-run stamp's proof reads the transcript's typed rows and the AskUserQuestion answers below. A receipt file is no
// consent in this file any more: a chat yes opens no guard (guards ask instead, 2026-11-25), and the proof receipts
// (COMMIT-GATE, PUSH-GATE, APPROVAL) are read by their own guards.
// A payload with no transcript (a CLI run, a test fixture) keeps the time rule alone: every real session carries one.
// The bytes with letter case folded, at the same length, so an offset in the copy is an offset in the bytes.
export const lowered = (bytes: Buffer): Buffer => Buffer.from(bytes.toString('latin1').toLowerCase(), 'latin1');
export const holdsAutoWord = (line: Buffer | string): boolean => AUTO_WORD_RE.test(typeof line === 'string' ? line : line.toString('latin1'));
// Every line of `file` that holds one of `needles`, in file order: onLine(lineBuffer, byteOffset). A needle is searched in
// the raw bytes and only a line it hits is handed on, so a long transcript costs its read and no per-line work. `from`
// starts the read at a line's first byte. `fold` reads the needles, given in lower case, in any letter case.
export function linesWith(file: string, needles: string[], onLine: (line: Buffer, offset: number) => void, from = 0, { fold = false }: { fold?: boolean } = {}): void
{
    let fd: number | undefined;
    try
    {
        fd = fs.openSync(file, 'r');
        const size = fs.fstatSync(fd).size;
        const keys = needles.map((n) => Buffer.from(n));
        const chunk = Buffer.alloc(Math.min(SCAN_CHUNK, Math.max(1, size - from)));
        let carry = Buffer.alloc(0);
        let base = from;
        let pos = from;
        while (pos < size)
        {
            const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - pos), pos);
            if (n <= 0) break;
            pos += n;
            const buf = carry.length ? Buffer.concat([carry, chunk.subarray(0, n)]) : chunk.subarray(0, n);
            const end = pos >= size ? buf.length : buf.lastIndexOf(10) + 1;
            const starts = new Set<number>();
            const searched = fold ? lowered(buf) : buf;
            for (const key of keys)
            {
                let at = searched.indexOf(key);
                while (at !== -1 && at < end)
                {
                    starts.add(at === 0 ? 0 : buf.lastIndexOf(10, at - 1) + 1);
                    const nl = buf.indexOf(10, at);
                    at = nl === -1 ? -1 : searched.indexOf(key, nl + 1);
                }
            }
            for (const s of [...starts].sort((a, b) => a - b))
            {
                const nl = buf.indexOf(10, s);
                onLine(buf.subarray(s, nl === -1 || nl > end ? end : nl), base + s);
            }
            carry = Buffer.from(buf.subarray(end));
            base += end;
        }
    }
    catch { /* an unreadable file is read as far as it went */ }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}
export const rowOf = (line: Buffer | string): Row | null => { if (line.length > ROW_PARSE_MAX) return null; try { return JSON.parse(line.toString('utf8')); } catch { return null; } };
// The text of a turn the user TYPED: a user row, never a meta row (a skill body, an expansion), a compaction summary or a
// sidechain row (both the model's words - the final review of 2026-10-30 FA-2: `AUTO - "Pending Tasks"` was proven by a
// summary), a tool result (an ask's answer is the harness's row) or a harness prompt (a task notice, a command's output, a
// seat's hand-back). The tagged `<command-name>` / `<command-args>` row of a typed command is the user's. A `!` line's rows
// (`<bash-input>`, `<bash-stdout>`, `<bash-stderr>`) and a local command's are the harness's whole, as a command's output
// row is (LOCAL_ONLY_RE; review fix pass run B m6: a literal `</bash-stdout>` inside the output cut the span strip short,
// and a path printed after it read as typed and opened writes, U20).
export function typedRowText(row: Row | null | undefined): string
{
    if (!row || row.type !== 'user' || row.isMeta || row.isCompactSummary || row.isSidechain) return '';
    const c = row.message && row.message.content;
    if (Array.isArray(c) && c.some((x) => x && x.type === 'tool_result')) return '';
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '';
    return text.trim() && !harnessPrompt(text) && !LOCAL_ONLY_RE.test(text) ? text : '';
}
// The words the person gave with a call they rejected, out of the call's error result; '' for any other result. Anchored
// near the start, so a long failed output is read once. The harness's own note after the words is not theirs.
export function rejectedWords(content: unknown): string
{
    const body = Array.isArray(content) ? (content as { text?: unknown }[]).map((c) => String(c?.text || '')).join('\n') : String(content || '');
    return REJECTED_RE.exec(body)?.[1]?.replace(/\n\s*Note: The user's next message[\s\S]*$/i, '') || '';
}
const normLabel = (t: unknown): string => String(t).replace(/(?<!\s)\s*\(recommended\)\s*$/i, '').replace(/["'“‘”’]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
export const tsOfRow = (row: Row | null | undefined): number => { const t = Date.parse(String(row && row.timestamp)); return Number.isFinite(t) ? t : 0; };
// An answered ask's labels (each answer and its comma-split parts), or null for no answer row or one the idle timeout closed.
export function answerLabelsOf(row: Row | null | undefined): string[] | null
{
    const result = row && row.toolUseResult;
    const answers = isPlainObject(result) ? result.answers : null;
    if (!answers || typeof answers !== 'object' || askTimedOut(result)) return null;
    const labels: string[] = [];
    for (const a of Object.values(answers)) for (const one of [a, ...String(a).split(/,\s*/)]) if (normLabel(one)) labels.push(normLabel(one));
    return labels.length ? labels : null;
}
export const isTypedCandidate = (line: Buffer | string): boolean => line.includes('"type":"user"') && !line.includes('"tool_result"');
// A UserPromptSubmit prompt the HARNESS wrote, not the user: a task notice, a command's output, and a seat's hand-back
// ('Another Claude session sent a message:' over an `<agent-message>` frame - its transcript row is `isMeta` with
// `origin.kind: peer`, which the payload does not carry). One test for every hook that reads a prompt as someone typing
// (audit 2026-10-14 HK14: a hand-back ended auto-mode, drew the answer budget - 351 of 960 injections in a week - and
// reset the turn of the since-removed session monitor). A side agent's note opens 'Here is a note offered by a side agent'
// (session audit 2026-11-27, C2): it is the harness's text too, at the start of the prompt only. So are a
// `<cross-session-message>` frame and a '[SYSTEM NOTIFICATION' block (reply-budget.mts reads both as untyped).
const HARNESS_PROMPT_RE = /^\s*(?:<(?:task-notification|local-command-stdout|local-command-caveat|agent-message|cross-session-message)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message:|Here is a note offered by a side agent\b)/;
export function harnessPrompt(prompt: unknown): boolean
{
    return HARNESS_PROMPT_RE.test(String(prompt || ''));
}
// AN ASK NOBODY ANSWERED (ruling S3, 2026-10-20): Claude Code 2.1.304 closes an AskUserQuestion left idle past its
// auto-continue timeout itself - the tool result carries `afkTimeoutMs` ('Set when the dialog auto-resolved ...
// Absent on every human-resolved path', the bundle's output schema) and the model reads 'No response after <N>s - the
// user may be away from keyboard. Proceed using your best judgment ...' (code.claude.com/docs/en/tools-reference,
// 'Question auto-continue timeout'). That is no answer: no approval, no consent, no pick. `askTimedOut` takes the PostToolUse
// `tool_response`, a transcript row's `toolUseResult` or the result text; `askTimeoutMarker` is the per-session file the
// answer hook writes on a timeout and removes on the next answer or typed prompt, which the dispatch guard reads.
export function askTimedOut(response: unknown): boolean
{
    if (isPlainObject(response) && Number(response.afkTimeoutMs) > 0) return true;
    let text = '';
    try { text = typeof response === 'string' ? response : JSON.stringify(response || ''); } catch { return false; }
    return ASK_TIMEOUT_RE.test(String(text || ''));
}
