// What the transcript proves about the user: when they were last heard, and that they typed the auto-run a stamp claims (HK-03, D25).
// A part of hook-prelude.mts.

import fs from 'node:fs';
import { AUTO_NEAR, AUTO_WINDOW, AUTO_WORDS_MIN } from './hook-prelude-constants.mts';
import type { Payload, Stamp } from './hook-prelude-types.mts';
import { askCallIds, autoEventOf, byUser, fromUser, queuedText, resultIds, typedAutoEvent } from './hook-prelude-answers.mts';
import { answerLabelsOf, fromTail, isTypedCandidate, linesWith, lowered, rowOf, tsOfRow, typedRowText } from './hook-prelude-transcript.mts';
import { ANSWER_NEEDLE, ASK_NEEDLE, AUTO_SPELLINGS } from './hook-prelude-transcript-constants.mts';

// The time (ms) of the newest sign of the user that is no typed row: an answer they gave to an AskUserQuestion call, or a
// message of theirs queued mid-run, but for one `skip` takes (an answer always counts). 0 where there is none or the read fails.
export function userHeardAt(file: string, skip: (text: string) => boolean = () => false): number
{
    return fromTail(file, (lines, wider) =>
    {
        // The window's ask calls, read once and only where it holds an answer: a walk back per answer is quadratic, and a
        // guard that runs past its timeout lets the call through.
        let asked: Set<string> | null = null;
        for (let i = lines.length - 1; i >= 0; i--)
        {
            const line = lines[i] ?? '';
            if (line.includes('"queued_command"'))
            {
                const row = rowOf(line);
                const queued = queuedText(row);
                if (queued && !skip(queued)) return tsOfRow(row);
            }
            if (!line.includes(ANSWER_NEEDLE) || !line.includes('"tool_result"')) continue;
            const row = rowOf(line);
            if (!row || row.isMeta || row.isSidechain || !byUser(row) || answerLabelsOf(row) === null) continue;
            const calls: Set<string> = asked ??= new Set(lines.filter((l) => l.includes(ASK_NEEDLE)).flatMap((l) => askCallIds(rowOf(l))));
            if (resultIds(row).some((id) => calls.has(id))) return tsOfRow(row);
            // Its call may lie further back than this window: an older message must not stand for this answer.
            if (wider) return 0;
        }
        return 0;
    });
}
// The AUTO stamp's proof (HK-03). A stamp the start hook wrote names its session and records the transcript's size when
// it was written (`transcript-size:`); it counts when a typed row turning auto-run on sits near that offset - the prompt
// row lands just before the hook on some builds and just after it on others, and the model's Skill route writes the stamp up to
// AUTO_WINDOW bytes after the row - read by position - AND no typed row turns auto-run off after the newest such
// row (the final review of 2026-10-30 FA-1: a stamp the model rewrote over an old on-row, after the user typed the
// off-flag, got the model's own SHOW ask answered and opened the secret receipt). The off read is a typed-line read from that row to the end, and an off-row of any session in this file counts.
// Its quoted words are the typed line's or, on the Skill route, the model's args, so they are never matched. A stamp with
// no `session:` line is task-solve's hand-written waiver: its quoted words (the text after `AUTO -` when unquoted;
// whitespace collapsed, double quotes single, the first 400 characters, at least 8 - a shorter quote matches any turn)
// must appear in a turn the user typed in this session, letter case aside, or the user answered 'Start AUTO here' to an
// AskUserQuestion with auto-run off - never a Skill call alone (the 2026-10-14 ruling 'narrow to a typed user turn'). No
// transcript: the time rule alone, as before. A proof is kept per stamp and transcript size within one process.
// 100MB measured: the search 167 to 217ms, the whole proof 415 to 685ms (paid only while a session-named stamp is live).
const autoProofs = new Map<string, boolean>();
const normWords = (s: unknown): string => String(s).replace(/\s+/g, ' ').trim().replace(/"/g, "'");
// Whether a typed row turns auto-run off anywhere in `file` from byte `from` (a line's first byte) on.
function typedAutoOffFrom(file: string, from: number): boolean
{
    let off = false;
    linesWith(file, [...AUTO_SPELLINGS], (line) => { if (!off && typedAutoEvent(line, '') === 'off') off = true; }, from, { fold: true });
    return off;
}
function typedAutoOnNear(file: string, offset: number, session: string): boolean
{
    let fd: number | undefined;
    try
    {
        fd = fs.openSync(file, 'r');
        const size = fs.fstatSync(fd).size;
        let judged = -1;
        for (const span of [AUTO_NEAR, AUTO_WINDOW])
        {
            const from = Math.max(0, offset - span);
            const to = Math.min(size, offset + span);
            if (to <= from) continue;
            const buf = Buffer.alloc(to - from);
            const n = fs.readSync(fd, buf, 0, buf.length, from);
            const view = buf.subarray(0, n);
            const searched = lowered(view);
            // the newest whole typed on-row of this session in the span, as the byte just past it
            let newest = -1;
            for (const spelling of AUTO_SPELLINGS)
            {
                let at = searched.indexOf(spelling);
                while (at !== -1)
                {
                    const prev = at === 0 ? -1 : view.lastIndexOf(10, at - 1);
                    const nl = view.indexOf(10, at);
                    const whole = (prev !== -1 || from === 0) && (nl !== -1 || from + n >= size);
                    const line = view.subarray(prev + 1, nl === -1 ? n : nl);
                    if (whole && typedAutoEvent(line, session) === 'on') newest = Math.max(newest, nl === -1 ? from + n : from + nl + 1);
                    at = nl === -1 ? -1 : searched.indexOf(spelling, nl + 1);
                }
            }
            if (newest > judged)
            {
                judged = newest;
                if (!typedAutoOffFrom(file, newest)) return true;
            }
        }
        return false;
    }
    catch { return false; }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}
function typedWordsOrStart(file: string, words: string): boolean
{
    const want = words.toLowerCase();
    let auto = false;
    let found = false;
    const asks = new Set<string>();
    // E1-1 (inventory A): read to the end - a typed off flag after the words or the answer ends the waiver, as it ends the
    // hook's own stamp, and the words typed again after it start it again.
    linesWith(file, ['"type":"user"', '"queued_command"', ANSWER_NEEDLE, ASK_NEEDLE], (line) =>
    {
        if (line.includes(ASK_NEEDLE)) for (const id of askCallIds(rowOf(line))) asks.add(id);
        // an off queued while a turn ran ends the waiver as a typed one does
        if (line.includes('"queued_command"') && typedAutoEvent(line, '') === 'off') { auto = found = false; return; }
        if (isTypedCandidate(line))
        {
            const row = rowOf(line);
            const text = fromUser(row) ? typedRowText(row) : '';
            if (!text) return;
            const ev = autoEventOf(text);
            if (ev) auto = ev === 'on';
            if (ev === 'off') { found = false; return; }
            const tagged = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/.exec(text);
            const asLine = tagged ? `/${tagged[1]} ${(/<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(text) || [])[1] || ''}` : '';
            if ([text, asLine].some((t) => t && normWords(t).toLowerCase().includes(want))) found = true;
            return;
        }
        if (line.includes('"toolUseResult"'))
        {
            const row = rowOf(line);
            const labels = answerLabelsOf(row);
            if (labels && !auto && byUser(row) && labels.some((l) => l.startsWith('start auto here'))
                && resultIds(row).some((id) => asks.has(id))) found = true;
        }
    });
    return found;
}
export function autoStampVerified(stamp: Stamp, payload: Payload): boolean
{
    const tp = typeof payload.transcript_path === 'string' ? payload.transcript_path : '';
    let size = -1;
    try { const st = tp !== '' ? fs.statSync(tp) : null; size = st && st.isFile() ? st.size : -1; } catch { size = -1; }
    if (size < 0) return true;
    const key = `${stamp.file}|${stamp.mtimeMs}|${tp}|${size}`;
    const proven = autoProofs.get(key);
    if (proven !== undefined) return proven;
    let ok = false;
    if (stamp.session)
    {
        const offset = Number((/^transcript-size:[ \t]*(\d+)/m.exec(stamp.text) || [])[1]);
        ok = Number.isFinite(offset) && typedAutoOnNear(tp, offset, stamp.session);
    }
    else
    {
        const quoted = /^AUTO\b[^"]*"([\s\S]*)"\s*$/.exec(stamp.first);
        const words = normWords(quoted ? quoted[1] : stamp.first.replace(/^AUTO\b\s*-?\s*/, '')).slice(0, 400);
        ok = words.length >= AUTO_WORDS_MIN && typedWordsOrStart(tp, words);
    }
    autoProofs.set(key, ok);
    return ok;
}
