// The auto-run approval stamp and the typed rows that prove it (HK-03, D25).
// A part of hook-prelude.mts.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileMissing, isPlainObject } from './hook-prelude-constants.mts';
import type { ApprovalStamp, Env, ModeFlags, Payload, Row, Stamp } from './hook-prelude-constants.mts';
import { layout } from './hook-prelude-layout.mts';
import { envOf } from './hook-prelude-gates.mts';
import { ANSWER_NEEDLE, ASK_NEEDLE, AUTO_NEEDLE, LOCAL_ONLY_RE, answerLabelsOf, fromTail, harnessPrompt, isTypedCandidate, linesWith, rowOf, tsOfRow,
    typedRowText } from './hook-prelude-transcript.mts';
import { modeFlags } from './hook-prelude-modes.mts';

const require = createRequire(import.meta.url);

// A live AUTO waiver is nobody at the terminal too (audit 2026-10-10 C08 / C09). The user's 'take every recommended
// option' is written to <data root>/state/approvals/APPROVAL with an `AUTO - "<their words>"` first line, and the dispatch guard reads
// it as consent for THIS session only: under 8h old and not written before the session's transcript was born (a
// birthtime equal to the ctime is a filesystem's fallback, unknown - the age cap still holds). While it is live a
// person-directed ask has nobody to answer it - measured: a fresh-session Stop block demanding an ask while three
// seats ran under AUTO (5e550040), and a post-compaction 'ask the user' that a literal follower would have ended an
// overnight run on (5e550025). The project root is the env's or the payload's own cwd, never this process's cwd.
const AUTO_STAMP_MAX_MS = 8 * 60 * 60 * 1000;
// A stamp an auto-run start writes (guard-fresh-session-start.js, at a typed `/alfred-code:mode:auto-run on` or a typed
// `/mode-auto-run <request>`) names its session on a `session: <id>` line. It is live for THAT session for as
// long as the session runs - an unattended loop outlives the 8h a hand-written stamp gets - and never for another session
// in the same project, which the age and birth checks cannot tell apart from it. A week is the backstop for a stamp whose
// session died without its `/alfred-code:mode:auto-run off`.
const SESSION_STAMP_MAX_MS = 7 * 24 * 60 * 60 * 1000;
// The standing auto-run (spec 3.5): the mode file's own ALFRED_CODE_AUTO_RUN=1, honoured where git vouches the file is this
// machine's alone; memoised per process and root, and a copy without the helper honours nothing.
const standingAt = new Map<string, boolean>();
// The own file's 1, or a workspace member's (mode inheritance D2: a joined child that holds no value of its own). It throws where
// the helper cannot be loaded or read; autoRunStanding says what a throw means to each caller.
const heldHere = (root: string): boolean =>
{
    const modes = require('./mode-settings.mts') as typeof import('./mode-settings.mts');
    return modes.autoRunHeld(root) === 'own' || (modes.autoRunInherited(root) || {}).held === 'own';
};
// A failed read is no memo, so a strict caller after a loose one still sees the failure. Loose, it reads 'not standing' (a copy
// without the helper honours nothing); `strict` rethrows, since a caller that waives a review for the user's absence must not
// take 'no standing auto-run' from a failure (task 13, T6-m3).
export const autoRunStanding = (root: string, strict = false): boolean | undefined =>
{
    if (standingAt.has(root)) return standingAt.get(root);
    try { const held = heldHere(root); standingAt.set(root, held); return held; }
    catch (error) { if (strict) throw error; return false; }
};
// How long auto-run lasts, for the banner, the run contract and the Stop hold: the standing variable carries into new
// sessions, a /mode-auto-run <request> stamp lasts its session (stage 3's final review, finding 7).
export const autoLasts = (root: string): string => (root && autoRunStanding(root) ? 'auto-run stays on, new sessions included, until' : 'auto-run stays on for the session until');
// The rule a stamp with no session line goes stale by: older than 8h, or written before this session's transcript was
// born (unknown birth: the age alone). The auto-run approval record goes stale by it too (auto-approval.mts).
export function stampStale(writtenMs: number, transcriptPath: unknown): boolean
{
    if (Date.now() - writtenMs > AUTO_STAMP_MAX_MS) return true;
    if (typeof transcriptPath !== 'string' || !transcriptPath) return false;
    try
    {
        const t = fs.statSync(transcriptPath);
        const born = t.birthtimeMs && t.birthtimeMs !== t.ctimeMs ? t.birthtimeMs : 0;
        return born !== 0 && writtenMs < born;
    }
    catch { return false; /* no transcript - the age cap decides */ }
}
// The approval stamp's state for this payload: its path, first line, named session and whether it is live. null when absent.
// With `planId`, that plan's own stamp (<data root>/state/approvals/<plan id>/APPROVAL, layout.mts approvalPath); without
// it, the root one - auto-mode's, and a pre-2.8.0 skill copy's.
// With `strict`, a read that fails for any reason but a missing file throws, so a caller that must fail closed sees it.
export function approvalStamp(input?: Payload | null, env?: Env, planId?: string, strict = false): ApprovalStamp | null
{
    try
    {
        const source = env || process.env;
        const payload = input && typeof input === 'object' ? input : {};
        const root = source.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' ? payload.cwd : '');
        if (!root) return null;
        if (!planId && payload.session_id && autoRunStanding(root, strict))   // every named session, no stamp file read
            return { file: layout ? layout.findState(root, 'approvals', 'APPROVAL', source) : '', first: 'AUTO - "ALFRED_CODE_AUTO_RUN=1"',
                session: String(payload.session_id), skill: '', live: true, mtimeMs: Date.now() };
        if (planId && !layout) return null;
        const file = planId && layout ? layout.approvalPath(root, planId, source)
            : layout ? layout.findState(root, 'approvals', 'APPROVAL', source) : path.resolve(root, envOf(source, 'DOCS_PATH') || '.alfred/docs', 'flow', 'APPROVAL');
        const stamp = fs.statSync(file);
        if (!stamp.isFile()) return null;
        const fd = fs.openSync(file, 'r');
        const head = Buffer.alloc(2048);
        let n = 0;
        try { n = fs.readSync(fd, head, 0, head.length, 0); }
        finally { fs.closeSync(fd); }
        const text = head.toString('utf8', 0, n);
        const first = (text.split('\n')[0] ?? '').trim();
        const session = (/^session:[ \t]*(\S+)/m.exec(text) || [])[1] || '';
        const skill = (/^skill:[ \t]*(\S+)/m.exec(text) || [])[1] || '';
        let live = session ? Date.now() - stamp.mtimeMs <= SESSION_STAMP_MAX_MS && String(payload.session_id || '') === session
            : !stampStale(stamp.mtimeMs, payload.transcript_path);
        // The root AUTO stamp is the user's waiver only where the transcript shows the user typing it (audit 2026-10-30
        // HK-03): a stamp the model wrote by hand opened the dispatch gate and the stop contract's ask answering. A plan's
        // own stamp is a workflow gate and keeps the rule above.
        const verified = !live || planId || !/^AUTO\b/.test(first) ? true : autoStampVerified({ file, text, first, session, mtimeMs: stamp.mtimeMs }, payload);
        return { file, first, session, skill, live: live && verified, mtimeMs: stamp.mtimeMs };
    }
    catch (error) { if (strict && !fileMissing(error)) throw error; return null; }
}
export function autoStampLive(input?: Payload | null, env?: Env, strict = false): boolean
{
    const stamp = approvalStamp(input, env, undefined, strict);
    return Boolean(stamp && stamp.live && /^AUTO\b/.test(stamp.first));
}
// 'on' / 'off' when a typed line switches auto-run (the one parser), else null.
export const autoEventOf = (text: string): string | null => { const f = modeFlags(text); return f.family && f.autoRun ? f.autoRun : null; };
// Who answered an answer row: its own `permissionDecision.source` (2.1.323), else ''. The one reader of it.
export const answerSource = (row: Row | null | undefined): string => { const s = row && row.permissionDecision && row.permissionDecision.source; return typeof s === 'string' ? s : ''; };
// Whether a person gave an answer row's answer (D25): the source opens `user`, never `hook`.
export const byUser = (row: Row | null | undefined): boolean => answerSource(row).startsWith('user');
// 'on' / 'off' when a transcript line is a typed row switching auto-run, else null: the one typed-line read every judge of
// auto-run shares. With `session`, a row naming another session is none.
export function typedAutoEvent(line: Buffer | string, session?: string): string | null
{
    if (!line.includes(AUTO_NEEDLE) || !isTypedCandidate(line)) return null;
    const row = rowOf(line);
    if (!row || (session && row.sessionId && row.sessionId !== session)) return null;
    return autoEventOf(typedRowText(row));
}
// An answer is the user's only as the result of an AskUserQuestion call (the final review of 2026-10-30 FA-4: an
// `answers`-shaped result under another tool's id counted as one). The ids of the AskUserQuestion calls an assistant row
// makes, and the ids a user row's tool results answer.
const askCallIds = (row: Row | null | undefined): string[] => { const c = row && row.type === 'assistant' && row.message && row.message.content;
    return Array.isArray(c) ? c.filter((b) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && typeof b.id === 'string').map((b) => b.id) : []; };
const resultIds = (row: Row | null | undefined): string[] => { const c = row && row.type === 'user' && row.message && row.message.content;
    return Array.isArray(c) ? c.filter((b) => b && b.type === 'tool_result' && typeof b.tool_use_id === 'string').map((b) => b.tool_use_id) : []; };
// A message the user typed while a turn ran is a `queued_command` attachment, never a typed row. Only origin `human`
// counts, with text of its own: a task notice, a seat's message and a hook's text are no person. That text, else ''.
export function queuedText(row: Row | null): string
{
    const att = row && row.type === 'attachment' && !row.isMeta && !row.isSidechain && isPlainObject(row.attachment) ? row.attachment : null;
    if (!att || att.type !== 'queued_command' || !isPlainObject(att.origin) || att.origin.kind !== 'human') return '';
    const prompt: unknown = att.prompt;
    const text = typeof prompt === 'string' ? prompt
        : Array.isArray(prompt) ? prompt.map((part) => (isPlainObject(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('\n') : '';
    return text.trim() !== '' && !harnessPrompt(text) && !LOCAL_ONLY_RE.test(text) ? text : '';
}
// The time (ms) of the newest sign of the user that is no typed row: an answer they gave to an AskUserQuestion call, or a
// message of theirs queued mid-run. 0 where there is none or the read fails.
export function userHeardAt(file: string): number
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
                if (queuedText(row)) return tsOfRow(row);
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
// row lands just before the hook on some builds and just after it on others, and the model's Skill route writes it up to
// lastTypedPrompt's 4MB tail after the row - read by position - AND no typed row turns auto-run off after the newest such
// row (the final review of 2026-10-30 FA-1: a stamp the model rewrote over an old on-row, after the user typed the
// off-flag, got the model's own SHOW ask answered and opened the secret receipt). The off read is a typed-line read from that row to the end, and an off-row of any session in this file counts.
// Its quoted words are the typed line's or, on the Skill route, the model's args, so they are never matched. A stamp with
// no `session:` line is task-solve's hand-written waiver: its quoted words (the text after `AUTO -` when unquoted;
// whitespace collapsed, double quotes single, the first 400 characters, at least 8 - a shorter quote matches any turn)
// must appear in a turn the user typed in this session, letter case aside, or the user answered 'Start AUTO here' to an
// AskUserQuestion with auto-run off - never a Skill call alone (the 2026-10-14 ruling 'narrow to a typed user turn'). No
// transcript: the time rule alone, as before. A proof is kept per stamp and transcript size within one process.
// 200MB measured: the positioned read 5ms, the off read from an on-row at the start about 95ms (paid only while a
// session-named stamp is live), the hand-written scan 125ms.
const AUTO_NEAR = 64 * 1024;
const AUTO_WINDOW = 5 * 1024 * 1024;
const AUTO_WORDS_MIN = 8;
const autoProofs = new Map<string, boolean>();
const normWords = (s: unknown): string => String(s).replace(/\s+/g, ' ').trim().replace(/"/g, "'");
// Whether a typed row turns auto-run off anywhere in `file` from byte `from` (a line's first byte) on.
function typedAutoOffFrom(file: string, from: number): boolean
{
    let off = false;
    linesWith(file, [AUTO_NEEDLE], (line) => { if (!off && typedAutoEvent(line, '') === 'off') off = true; }, from);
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
            // the newest whole typed on-row of this session in the span, as the byte just past it
            let newest = -1;
            let at = view.indexOf(AUTO_NEEDLE);
            while (at !== -1)
            {
                const prev = at === 0 ? -1 : view.lastIndexOf(10, at - 1);
                const nl = view.indexOf(10, at);
                const whole = (prev !== -1 || from === 0) && (nl !== -1 || from + n >= size);
                const line = view.subarray(prev + 1, nl === -1 ? n : nl);
                if (whole && typedAutoEvent(line, session) === 'on') newest = nl === -1 ? from + n : from + nl + 1;
                at = nl === -1 ? -1 : view.indexOf(AUTO_NEEDLE, nl + 1);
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
    linesWith(file, ['"type":"user"', ANSWER_NEEDLE, ASK_NEEDLE], (line) =>
    {
        if (line.includes(ASK_NEEDLE)) for (const id of askCallIds(rowOf(line))) asks.add(id);
        if (isTypedCandidate(line))
        {
            const text = typedRowText(rowOf(line));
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
