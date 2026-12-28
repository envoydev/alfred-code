// mode-apply.mts - what a typed mode switch writes and says: auto-run and auto-compact for the start hook
// (guard-fresh-session-start-mode.mts), the scoring and the guard level for communication-reminder-switches.mts. Every
// typed switch goes through applySwitch: one lock a session, the typed time of each mode kept in MODE-QUEUED-<session>.json,
// so a switch is applied once and an older word never wins over a newer one.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { layout } from './guard-fresh-session-start-base.mts';
import { lockRecord, releaseRecord } from './hook-lock.mts';
import { BUSY_LINE, COMMAND_FORM_RE, SCHEDULE_TOOLS, SCHEDULED_FILE, SCHEDULED_LINE, STANDING_TAIL_BYTES } from './mode-queue-constants.mts';
import { AUTO_ON } from './guard-fresh-session-start-constants.mts';
import { AUTO_ON_AWAY, AUTO_ON_HINT, AUTO_ON_PRESENT, closedText } from './mode-words-constants.mts';
import type { ApprovalStamp, ModeFlags, Prelude, WriteResult } from './guard-fresh-session-start-types.mts';
import type { ModeSettings } from './communication-reminder-types.mts';
const require = createRequire(import.meta.url);
type Payload = Record<string, unknown>;
// What the hook that applies a switch hands in: the payload, the checkout, the prelude it loaded and its own ledger, the run's
// stamp and marker file (null in the reminder, which switches no run) and the session's model.
export interface ModeHost { payload: Payload; root: string; prelude: Prelude; ledgerRow(fields: Record<string, unknown>): void; sessionModelId(): string | null; stamp: ApprovalStamp | null; markerFile: string | null }

// The newest open plan's lines that this session holds no approval of, on their own line; '' where there are none.
export function closedHere(root: string, payload: Payload): string
{
    try
    {
        const { closedLines } = require('./away-acts-plan.mts') as typeof import('./away-acts-plan.mts');
        const closed = closedLines(root, payload);
        return closed.length ? `\n${closedText(closed)}` : '';
    }
    catch { return ''; }
}

// The auto-run or auto-compact command's write and its [mode] line; a command with no word says the state.
export function commandLine(host: ModeHost, flags: ModeFlags): string
{
    const { payload, root, prelude: pre, ledgerRow, stamp, markerFile } = host;
    // required on use, never imported at the top: an update that runs this hook before mode-settings.mts lands (as with
    // fresh-session.mts in the command file) still answers every other route
    const ms = require('./mode-settings.mts') as typeof import('./mode-settings.mts');
    if (flags.mode === 'auto-compact' && flags.compact && !ms.claudeServed(root, process.env)) return ms.COMPACT_NOT_SERVED;   // Claude Code's own keys: nothing written
    const [input, held, envIs] = [{ ...payload, cwd: root }, ms.autoRunHeld(root), (k: string) => String(pre.envOf(process.env, k) ?? '').trim()];
    const inherited = flags.mode === 'auto-run' && !held ? ms.autoRunInherited(root, process.env) : null;   // D2: read before the write below, which it never sees
    const refusal = flags.autoRun === 'on' ? pre.autoRunRefusal(input, undefined, flags) : '';   // a seat: the prompt never gets here
    const r: { why?: string } | WriteResult | null = refusal ? { why: refusal }
        : flags.autoRun ? ms.writeModes(root, flags.autoRun === 'on' ? { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: flags.presence, ALFRED_CODE_AUTO_COMPACT: '1' }
            : { ALFRED_CODE_AUTO_RUN: '0', ALFRED_CODE_AUTO_RUN_PRESENCE: null })
            : flags.compact === 'off' && pre.autoRunFor(input, undefined, flags) ? { why: 'held' }   // D11: auto-run holds it on, nothing written
                : flags.compact ? ms.writeModes(root, { ALFRED_CODE_AUTO_COMPACT: flags.compact === 'on' ? '1' : '0' }) : null;
    const why = r && r.why ? ms.WHY[r.why] || r.why : '';
    if (flags.autoRun === 'on') ledgerRow({ mode: 'auto', kind: why ? 'auto-start-refused' : 'auto-start',
        reason: `auto-run: the mode command - ${why || 'the variable written'}` });
    if (why === 'held') return '[mode] auto-compact stays ON: auto-run is on - type /alfred-code:mode:auto-run off first';
    // D7: off ends it for the checkout - any session's hook-written stamp goes; a hand-written one (no session line) stays.
    // Off is the safe direction, so the run's stamp and marker go even when the file could not be saved (final review, 2).
    let ended = false;
    if (flags.autoRun === 'off')
    {
        const file = (stamp && stamp.file) || (layout ? layout.findState(root, 'approvals', 'APPROVAL', process.env) : '');
        try
        {
            const text = fs.readFileSync(file, 'utf8').slice(0, 4096);
            if (/^AUTO\b/.test(text) && /^session:/m.test(text)) { fs.rmSync(file); ended = true; }
        }
        catch { /* none, or left: an old reader */ }
        if (markerFile && fs.existsSync(markerFile)) try { fs.rmSync(markerFile); ended = true; } catch { /* left: the hold reads it */ }
        if (ended || (held && !why) || (inherited && inherited.held === 'own' && !why)) ledgerRow({ mode: 'auto', kind: 'auto-end', reason: 'auto-run ended: the user typed /alfred-code:mode:auto-run off' });
    }
    if (flags.autoRun === 'off' && inherited && inherited.held === 'own')   // D3: an off over an inherited on
        return why ? ms.offRefused(inherited.from, (r as { why: string }).why) : ms.offHere(inherited.from) + ms.said((r as WriteResult));
    if (why && ended) return `[mode] ${flags.mode} could not be saved: ${why} - this session's run is ended, the file is unchanged`;
    if (why) return `[mode] ${flags.mode} could not be saved: ${why} - nothing changed`;
    if (flags.autoRun === 'on')
    {
        const said = ms.said((r as WriteResult));
        if (flags.presence) return flags.presence === 'present' ? AUTO_ON_PRESENT + said : AUTO_ON_AWAY + said + closedHere(root, payload);
        return AUTO_ON + said + AUTO_ON_HINT;
    }
    if (flags.autoRun === 'off')
        return `[mode] auto-run is OFF${envIs('AUTO_COMPACT') === '1' ? ' - auto-compact stays ON until /alfred-code:mode:auto-compact off' : ''}${ms.said((r as WriteResult))}`;
    if (held && held !== 'own' && flags.mode === 'auto-run')   // a 1 nobody vouches for is said, never taken
        return `[mode] auto-run is OFF: the file holds it, but ${ms.WHY[held === 'tracked' ? held : 'unvouched']} - asks stay with you`;
    if (!r && inherited && ['tracked', 'unvouched'].includes(inherited.held))   // the same, for the member's file
        return `[mode] auto-run is OFF: ${inherited.from}'s file holds it, but ${ms.WHY[inherited.held]} - asks stay with you`;
    if (!r)
    {
        const on = Boolean((flags.mode === 'auto-run' ? pre.autoRunFor : pre.compactCause)(input, undefined, flags));
        const word = on && flags.mode === 'auto-run' ? ms.presenceHeld(root, process.env) : '';
        return `[mode] ${flags.mode} is ${on ? 'ON' : 'OFF'}${word ? ` (${word})` : ''}${ms.fromTag(root, flags.mode === 'auto-run' ? 'ALFRED_CODE_AUTO_RUN' : 'ALFRED_CODE_AUTO_COMPACT', on, process.env)}`;
    }
    ledgerRow({ mode: 'auto', kind: 'compact-flag', reason: `auto-compact ${flags.compact}` });
    const allOff = ['FOR_1M', 'FOR_300K', 'FOR_200K', 'DEFAULT'].every((k: string) => envIs(`CONTEXT_WINDOW_${k}`) === '0');
    const windowNote = flags.window ? '. The window is not set here: Claude Code reads autoCompactWindow from your account settings (~/.claude/settings.json).' : '';   // D3
    if (flags.compact === 'off') return '[mode] auto-compact is OFF: fresh-session asks are back. From the next session Claude Code no longer compacts'
        + ` by itself here - /compact still works${allOff ? ' - the fresh-session offer is off here too, so nothing else relieves a full context' : ''}`
        + ms.said((r as WriteResult)) + windowNote;
    // Claude Code reads the window when claude launches: a /clear in the same process kept the old one (usage audit
    // 2026-11-19, 5e550105: the mode was saved 21 s before its /clear, and the session compacted at 967.6k of 1M).
    const id = host.sessionModelId();
    const windowOf = id ? (r as WriteResult).windows[id] : undefined;
    return `[mode] auto-compact is ON: no fresh-session ask is made. From the next launch of claude - a /clear keeps the window this launch read - Claude Code compacts at ${
        windowOf ? `${Math.round(windowOf / 1000)}k on ${id}` : 'its own point'}${ms.said((r as WriteResult))}${windowNote}`;
}

// The typed scoring word saved to the mode file, with the sizes typed beside it. `why` means nothing was written.
export interface ScoringWrite { flag: string; level: number | null; rounds: number | null; end: string | null; stall: number | null; floor: boolean }
export function writeScoring(host: Pick<ModeHost, 'root' | 'ledgerRow'>, { flag, level, rounds, end, stall, floor }: ScoringWrite): { why: string; said: string }
{
    const modeSettings = require('./mode-settings.mts') as ModeSettings;
    const written = modeSettings.writeModes(host.root, { ALFRED_CODE_SCORING: flag === 'on' ? '1' : '0', ...(level ? { ALFRED_CODE_SCORING_LEVEL: String(level) } : {}), ...(rounds ? { ALFRED_CODE_SCORING_ROUNDS: String(rounds) } : {}),
        ...(end ? { ALFRED_CODE_SCORING_END: end } : {}), ...(stall ? { ALFRED_CODE_SCORING_STALL: String(stall) } : {}),
        ALFRED_CODE_SCORING_FLOOR: floor ? '1' : '0' });   // the floor word sets it; any other on or off line clears it
    if (written.why) return { why: modeSettings.WHY[written.why] ?? written.why, said: '' };
    if (written.changed) host.ledgerRow({ mode: 'probe', kind: 'scoring-flag', reason: `probe: scoring ${flag} saved to the mode file`, detail: { state: flag, level, rounds, end, stall } });
    return { why: '', said: modeSettings.said(written) };
}
// The typed guard level saved to the mode file: `medium` is the default, so it removes the key.
export function writeGuard(host: Pick<ModeHost, 'root' | 'ledgerRow'>, word: string): { why: string; said: string }
{
    const settings = require('./mode-settings.mts') as ModeSettings;
    const saved = settings.writeModes(host.root, { ALFRED_CODE_GUARD_LEVEL: word === 'medium' ? null : word });
    if (saved.why) return { why: settings.WHY[saved.why] ?? saved.why, said: '' };
    if (saved.changed) host.ledgerRow({ mode: 'probe', kind: 'guard-level-flag', reason: `probe: guard level ${word} saved to the mode file`, detail: { level: word } });
    return { why: '', said: settings.said(saved) };
}

export type ModeName = 'auto-run' | 'auto-compact' | 'scoring' | 'guard-level';
export interface QueueRecord { offset: number; typed: Partial<Record<ModeName, number>>; words: Partial<Record<ModeName, string>>; said: Partial<Record<ModeName, number>> }
export interface Applied { line: string; outcome: 'written' | 'said' | 'again' | 'older' | 'busy' | 'refused'; saved?: string }   // saved: what a write adds to the scoring line
export interface Queued { offset: number; rowAt: number; text: string }      // offset: the byte after the row; rowAt: its first byte
export interface Standing { own: Waiting | null; blank: number | null }      // blank: the time of a held row with no text
export interface Waiting { at: number; time: number }                        // at: the first byte of the enqueue row
type Route = 'prompt' | 'queue';

const SCORING_KEYS = ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS', 'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR'];
const settings = (): typeof import('./mode-settings.mts') => require('./mode-settings.mts') as typeof import('./mode-settings.mts');
// The path helper, required on use as the settings are: it throws where it cannot load, and the caller's prompt goes on without the switch.
const paths = (): typeof import('./layout.mts') => require('./layout.mts') as typeof import('./layout.mts');
const sized = (value: string | null): number | null => (value ? Number(value) : null);

// The words of the mode itself as the grammar reads them, so both spellings are one; '' for a command that switches nothing.
function wordsOf(flags: ModeFlags): string
{
    if (flags.extra) return '';
    const word = flags.mode === 'auto-run' ? flags.autoRun : flags.mode === 'auto-compact' ? flags.compact : flags.mode === 'scoring' ? flags.scoring : flags.mode === 'guard-level' ? flags.guardLevel : null;
    if (!word) return '';
    const more = flags.mode === 'auto-run' ? [flags.presence] : flags.mode === 'auto-compact' ? [flags.window]
        : flags.mode === 'scoring' ? [sized(flags.level), sized(flags.rounds), flags.end, sized(flags.stall), flags.floor && word === 'on' ? 'floor' : ''] : [];
    return [word, ...more].filter((part) => part !== null && part !== undefined && part !== '').join(' ');
}

// Whether a switch takes a stop away, and whether it puts one back.
export function opens(flags: ModeFlags, autoOn: boolean): boolean
{
    if (flags.mode === 'auto-run') return flags.autoRun === 'on' && !(flags.presence === 'present' && autoOn);
    return flags.mode === 'guard-level' && (flags.guardLevel === 'low' || flags.guardLevel === 'medium');
}
export function closes(flags: ModeFlags, autoOn: boolean): boolean
{
    if (flags.mode === 'guard-level') return flags.guardLevel === 'high';
    if (flags.mode === 'auto-run') return flags.autoRun === 'off' || (flags.presence === 'present' && autoOn);
    return (flags.mode === 'auto-compact' ? flags.compact : flags.mode === 'scoring' ? flags.scoring : null) === 'off';
}

// The mode file's env block; {} where it cannot be read.
function fileEnv(root: string): Record<string, unknown>
{
    try
    {
        const data = JSON.parse(fs.readFileSync(paths().modeFile(root), 'utf8')) as { env?: unknown };
        return data.env && typeof data.env === 'object' ? data.env as Record<string, unknown> : {};
    }
    catch { return {}; }
}
const autoOnNow = (root: string): boolean => settings().autoRunHeld(root) === 'own' || (settings().autoRunInherited(root, process.env) || {}).held === 'own';
// The state a mode stands in, as a line names it.
function standsNow(root: string, name: ModeName): string
{
    const env = fileEnv(root);
    if (name === 'guard-level') return String(env.ALFRED_CODE_GUARD_LEVEL ?? 'medium').toUpperCase();
    if (name === 'scoring') return env.ALFRED_CODE_SCORING === '1' ? 'ON' : 'OFF';
    if (name === 'auto-compact') return env.ALFRED_CODE_AUTO_COMPACT === '1' ? 'ON' : 'OFF';
    if (!autoOnNow(root)) return 'OFF';
    const word = settings().presenceHeld(root, process.env);
    return word ? `ON (${word})` : 'ON';
}
// Whether the mode file already holds what a switch types.
function holds(root: string, flags: ModeFlags): boolean
{
    const env = fileEnv(root);
    if (flags.mode === 'auto-run') return flags.autoRun === 'on' ? autoOnNow(root) && settings().presenceHeld(root, process.env) === (flags.presence ?? '') : !autoOnNow(root);
    if (flags.mode === 'auto-compact') return env.ALFRED_CODE_AUTO_COMPACT === (flags.compact === 'on' ? '1' : '0');
    if (flags.mode === 'scoring') return env.ALFRED_CODE_SCORING === (flags.scoring === 'on' ? '1' : '0');
    return (env.ALFRED_CODE_GUARD_LEVEL ?? 'medium') === flags.guardLevel;
}

// What this process was told at its start gives way to what was just written; auto-run and its presence are read from
// their files by whoever asks, so only the kept readings of them are dropped. The guards of a dispatcher share these modules.
export function refreshModes(root: string, keys: readonly string[]): void
{
    const env = fileEnv(root);
    for (const key of keys)
    {
        if (key === 'ALFRED_CODE_AUTO_RUN' || key === paths().AUTO_RUN_PRESENCE_KEY) continue;
        if (typeof env[key] === 'string') process.env[key] = env[key] as string;
        else delete process.env[key];
    }
    (require('./hook-prelude-approval.mts') as typeof import('./hook-prelude-approval.mts')).forgetStanding();
    settings().forgetInherited();
    (require('./hook-prelude-presence.mts') as typeof import('./hook-prelude-presence.mts')).forgetPresence();
}

// The state line of the bare command.
function stateLine(host: ModeHost, flags: ModeFlags): string
{
    const name = flags.mode as ModeName;
    if (name === 'auto-run' || name === 'auto-compact') return commandLine(host, { ...flags, autoRun: null, compact: null, presence: null, window: null });
    return `[mode] ${name === 'guard-level' ? 'guard level' : name} is ${standsNow(host.root, name)}`;
}

// The write of one switch, its line, and whether the file now holds it.
function write(host: ModeHost, flags: ModeFlags): { ok: boolean; line: string; saved?: string }
{
    if (flags.mode === 'scoring')
    {
        const flag = flags.scoring as string;
        const done = writeScoring(host, { flag, level: sized(flags.level), rounds: sized(flags.rounds), end: flags.end === 'level' || flags.end === 'rounds' ? flags.end : null, stall: sized(flags.stall), floor: flag === 'on' && flags.floor === true });
        if (done.why) return { ok: false, line: `[mode] scoring could not be saved: ${done.why} - nothing changed` };
        refreshModes(host.root, SCORING_KEYS);
        return { ok: true, line: `[mode] scoring is ${flag.toUpperCase()}${done.said}`, saved: done.said };
    }
    if (flags.mode === 'guard-level')
    {
        const word = flags.guardLevel as string;
        const done = writeGuard(host, word);
        if (done.why) return { ok: false, line: `[mode] guard level could not be saved: ${done.why} - nothing changed` };
        refreshModes(host.root, ['ALFRED_CODE_GUARD_LEVEL']);
        return { ok: true, line: `[mode] guard level is ${word.toUpperCase()}${done.said}` };
    }
    const line = commandLine(host, flags);
    refreshModes(host.root, ['ALFRED_CODE_AUTO_COMPACT']);
    return { ok: holds(host.root, flags), line };
}

const sessionOf = (host: ModeHost): string => String(host.payload.session_id ?? '').replace(/[^\w.-]/g, '_');
const queueFile = (root: string, session: string): string => paths().statePath(root, 'sessions',`MODE-QUEUED-${session.replace(/[^\w.-]/g, '_')}.json`);
const emptyRecord = (): QueueRecord => ({ offset: 0, typed: {}, words: {}, said: {} });
const tableOf = (value: unknown, type: 'number' | 'string'): boolean =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.values(value as object).every((one) => typeof one === type);
// All zero where the file is absent or malformed.
export function readQueue(root: string, session: string): QueueRecord
{
    try
    {
        const data = JSON.parse(fs.readFileSync(queueFile(root, session), 'utf8')) as QueueRecord;
        const whole = Number.isFinite(data.offset) && tableOf(data.typed, 'number') && tableOf(data.words, 'string') && tableOf(data.said, 'number');
        return whole ? { offset: data.offset, typed: data.typed, words: data.words, said: data.said } : emptyRecord();
    }
    catch { return emptyRecord(); }
}
function saveQueue(root: string, session: string, record: QueueRecord): void
{
    const file = queueFile(root, session);
    const tmp = `${file}.${process.pid}.tmp`;
    try { fs.writeFileSync(tmp, JSON.stringify(record)); fs.renameSync(tmp, file); }
    catch { try { fs.unlinkSync(tmp); } catch { /* none made */ } }
}

// Every string of a call's input, at any depth.
const holdsText = (value: unknown, wanted: string): boolean => (typeof value === 'string' ? value.includes(wanted)
    : Boolean(value) && typeof value === 'object' && Object.values(value as object).some((one) => holdsText(one, wanted)));
// Whether a text reaches the session by itself: it stands in a call that schedules or sends it, or in the schedule file; or,
// for a queue row (`rowAt`, its first byte), the schedule's own row before it fired it. Such a row answers for the first
// enqueue of the text after it alone. A queue row whose transcript cannot be read counts as scheduled.
export function scheduled(host: ModeHost, text: string, rowAt?: number): boolean
{
    const wanted = text.trim();
    if (!wanted) return false;
    try
    {
        const kept = fs.readFileSync(path.join(host.root, ...SCHEDULED_FILE), 'utf8');
        let data: unknown = kept;
        try { data = JSON.parse(kept); } catch { /* read as text */ }
        if (holdsText(data, wanted)) return true;
    }
    catch { /* no schedule file */ }
    const file = String(host.payload.transcript_path ?? '');
    try { fs.accessSync(file, fs.constants.R_OK); if (!fs.statSync(file).isFile()) return rowAt !== undefined; }
    catch { return rowAt !== undefined; }
    const { linesWith, rowOf } = require('./hook-prelude-transcript.mts') as typeof import('./hook-prelude-transcript.mts');
    const escaped = JSON.stringify(wanted).slice(1, -1);
    let called = false;
    let fired = 0;
    linesWith(file, [...SCHEDULE_TOOLS, 'scheduled_task_fire', '"enqueue"'], (line, offset) =>
    {
        const row = rowOf(line) as { type?: unknown; subtype?: unknown; operation?: unknown; prompt?: unknown; content?: unknown; message?: { content?: unknown } } | null;
        if (!row)   // a row too long to parse is read as text
        {
            const raw = line.toString('utf8');
            if (raw.includes(escaped) && [...SCHEDULE_TOOLS].some((name) => raw.includes(`"${name}"`))) called = true;
            return;
        }
        const blocks = row.type === 'assistant' && Array.isArray(row.message?.content) ? row.message.content as { type?: unknown; name?: unknown; input?: unknown }[] : [];
        if (blocks.some((b) => b?.type === 'tool_use' && SCHEDULE_TOOLS.has(String(b.name)) && holdsText(b.input, wanted))) called = true;
        if (rowAt === undefined || offset >= rowAt) return;
        if (row.type === 'system' && row.subtype === 'scheduled_task_fire' && String(row.prompt ?? '').trim() === wanted) fired++;
        else if (fired && row.type === 'queue-operation' && row.operation === 'enqueue' && String(row.content ?? '').trim() === wanted) fired--;
    });
    return called || fired > 0;
}

// The words a text types of one mode, so a waiting row is matched by what it switches and not by its spelling.
function keyOf(host: ModeHost, text: string): string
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
        let row: { type?: string; operation?: unknown; content?: unknown; timestamp?: unknown };
        try { row = JSON.parse(line); } catch { continue; }
        if (row?.type === 'queue-operation')
        {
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

export function applySwitch(host: ModeHost, flags: ModeFlags, typedAt: number, route: Route, queued?: Queued): Applied
{
    const name = flags.mode as ModeName;
    const words = wordsOf(flags);
    if (!words) return { line: stateLine(host, flags), outcome: 'again' };
    const auto = autoOnNow(host.root);
    const shut = closes(flags, auto);
    if (opens(flags, auto) && scheduled(host, queued?.text ?? String(host.payload.prompt ?? ''), route === 'queue' ? queued?.rowAt : undefined))
        return { line: `[mode] ${name} ${SCHEDULED_LINE}`, outcome: 'refused' };
    const session = sessionOf(host);
    const file = session === '' ? '' : queueFile(host.root, session);
    const locked = file !== '' && lockRecord([file]);
    try
    {
        // While another switch holds the lock a closing word is written all the same, with no record, and any other waits to be
        // typed again. A data root that takes no lock file holds nobody: the switch is written, with no record.
        if (file && !locked && !shut && fs.existsSync(`${file}.lock`)) return { line: `[mode] ${name} ${BUSY_LINE}`, outcome: 'busy' };
        const record = locked ? readQueue(host.root, session) : emptyRecord();
        record.offset = Math.max(record.offset, queued?.offset ?? 0);
        const kept = (applied: Applied): Applied => { if (locked && queued) saveQueue(host.root, session, record); return applied; };
        const prior = record.typed[name] ?? 0;
        if (typedAt < prior) return kept({ line: `[mode] ${name} stays ${standsNow(host.root, name)}: you typed it after this command`, outcome: 'older' });
        const same = record.words[name] === words;
        if (locked && typedAt === prior && (same || !shut)) return kept({ line: stateLine(host, flags), outcome: 'again' });
        // A plain message fires its hook and leaves its row a moment apart: the same words again move the time alone.
        if (route === 'queue' && same && typedAt > prior && holds(host.root, flags))
        {
            record.typed[name] = typedAt;
            if (record.said[name] === prior) record.said[name] = typedAt;
            return kept({ line: '', outcome: 'again' });
        }
        const done = write(host, flags);
        if (!done.ok) return kept({ line: done.line, outcome: 'refused' });
        record.typed[name] = typedAt;
        record.words[name] = words;
        if (route === 'prompt') record.said[name] = typedAt;
        if (locked) saveQueue(host.root, session, record);
        return { line: done.line, outcome: 'written', ...(done.saved === undefined ? {} : { saved: done.saved }) };
    }
    finally { if (locked) releaseRecord(); }
}

// The prompt route: the time the words were typed, then applySwitch. A closing word is typed now unless the queue reader has
// read its very row, so it is never refused for its age.
export function applyPrompt(host: ModeHost, flags: ModeFlags, now: number): Applied
{
    const name = flags.mode as ModeName;
    const words = wordsOf(flags);
    if (!words) return applySwitch(host, flags, now, 'prompt');
    const prompt = String(host.payload.prompt ?? '');
    const auto = autoOnNow(host.root);
    const shut = closes(flags, auto);
    const session = sessionOf(host);
    const found = standing(host, prompt);
    const record = session ? readQueue(host.root, session) : emptyRecord();
    const prior = record.typed[name] ?? 0;
    const command = COMMAND_FORM_RE.test(prompt);
    if (found.own && record.offset > found.own.at && (command || !shut))
    {
        if (opens(flags, auto) && scheduled(host, prompt)) return { line: `[mode] ${name} ${SCHEDULED_LINE}`, outcome: 'refused' };
        if (prior === found.own.time && record.said[name] !== prior)
        {
            if (lockRecord([queueFile(host.root, session)]))
            {
                try { const fresh = readQueue(host.root, session); fresh.said[name] = prior; saveQueue(host.root, session, fresh); }
                finally { releaseRecord(); }
            }
            return { line: stateLine(host, flags), outcome: 'said' };
        }
        if (prior > found.own.time && record.words[name] !== words) return { line: `[mode] ${name} stays ${standsNow(host.root, name)}: you typed it after this command`, outcome: 'older' };
        return { line: stateLine(host, flags), outcome: 'again' };
    }
    const time = shut ? Math.max(now, prior + 1) : found.own ? found.own.time : command && found.blank !== null ? found.blank : now;
    return applySwitch(host, flags, time, 'prompt');
}
