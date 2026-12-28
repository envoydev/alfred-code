// mode-apply.mts - what a typed mode switch writes and says: auto-run and auto-compact for the start hook
// (guard-fresh-session-start-mode.mts), the scoring and the guard level for communication-reminder-switches.mts. Every
// typed switch goes through applySwitch: one lock a session, the typed time of each mode kept in MODE-QUEUED-<session>.json
// (mode-queue-record.mts), so a switch is applied once and an older word never wins over a newer one. A word that turns
// something off or a guard up always wins: it needs no lock, and whoever writes beside it puts it back.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { layout } from './guard-fresh-session-start-base.mts';
import { lockRecord, releaseRecord, whileHeld } from './hook-lock.mts';
import { BUSY_LINE, CLOSED_BESIDE_MS, COMMAND_FORM_RE, LEVEL_RANK, SCHEDULED_LINE, SCORING_KEYS } from './mode-queue-constants.mts';
import { emptyRecord, paths, queueFile, readQueue, sane, saveQueue } from './mode-queue-record.mts';
import { scheduled, sized, standing, wordsOf } from './mode-texts.mts';
import { AUTO_ON } from './guard-fresh-session-start-constants.mts';
import { AUTO_ON_AWAY, AUTO_ON_HINT, AUTO_ON_PRESENT, closedText } from './mode-words-constants.mts';
import type { ModeFlags, WriteResult } from './guard-fresh-session-start-types.mts';
import type { ModeSettings } from './communication-reminder-types.mts';
import type { Applied, ModeHost, ModeName, Payload, QueueRecord, Queued, Route, ScoringWrite } from './mode-types.mts';
const require = createRequire(import.meta.url);

export { readQueue } from './mode-queue-record.mts';
export { scheduled, standing } from './mode-texts.mts';
export type { Applied, ModeHost } from './mode-types.mts';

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

const settings = (): typeof import('./mode-settings.mts') => require('./mode-settings.mts') as typeof import('./mode-settings.mts');

// Whether a switch takes a stop away, and whether it puts one back; `level` is the guard level that stands. `high` closes
// whatever stands: a `low` may be on its way into the file.
export function opens(flags: ModeFlags, autoOn: boolean, level = 'medium'): boolean
{
    if (flags.mode === 'auto-run') return flags.autoRun === 'on' && !(flags.presence === 'present' && autoOn);
    return flags.mode === 'guard-level' && LEVEL_RANK[String(flags.guardLevel)]! < LEVEL_RANK[level]!;
}
export function closes(flags: ModeFlags, autoOn: boolean, level = 'medium'): boolean
{
    if (flags.mode === 'guard-level') return flags.guardLevel === 'high' || LEVEL_RANK[String(flags.guardLevel)]! > LEVEL_RANK[level]!;
    if (flags.mode === 'auto-run') return flags.autoRun === 'off' || (flags.presence === 'present' && autoOn);
    return (flags.mode === 'auto-compact' ? flags.compact : flags.mode === 'scoring' ? flags.scoring : null) === 'off';
}

// The mode file's env block; {} where it cannot be read.
function fileEnv(root: string): Record<string, unknown>
{
    try
    {
        const data = JSON.parse(whileHeld(() => fs.readFileSync(paths().modeFile(root), 'utf8'))) as { env?: unknown };
        return data.env && typeof data.env === 'object' ? data.env as Record<string, unknown> : {};
    }
    catch { return {}; }
}
// What a process started now would read: the mode file's value, else the one the other layers give. `before` is what the
// file held before a write of this process: a launch value equal to it came from that file, and goes with it.
function resolved(root: string, key: string, before?: unknown): string | undefined
{
    const own = fileEnv(root)[key];
    if (typeof own === 'string') return own;
    try
    {
        const env = paths().launchEnv(process.env);
        if (before !== undefined && env[key] === before) delete env[key];
        paths().applyVariables(root, env);
        return env[key];
    }
    catch { return process.env[key]; }
}
const levelNow = (host: ModeHost): string => host.prelude.guardLevel({ ALFRED_CODE_GUARD_LEVEL: resolved(host.root, 'ALFRED_CODE_GUARD_LEVEL') });
const autoOnNow = (root: string): boolean => settings().autoRunHeld(root) === 'own' || (settings().autoRunInherited(root, process.env) || {}).held === 'own';
// The state a mode stands in, as a line names it.
function standsNow(host: ModeHost, name: ModeName): string
{
    const root = host.root;
    if (name === 'guard-level') return levelNow(host).toUpperCase();
    if (name === 'scoring') return resolved(root, 'ALFRED_CODE_SCORING') === '1' ? 'ON' : 'OFF';
    if (name === 'auto-compact') return resolved(root, 'ALFRED_CODE_AUTO_COMPACT') === '1' ? 'ON' : 'OFF';
    if (!autoOnNow(root)) return 'OFF';
    const word = settings().presenceHeld(root, process.env);
    return word ? `ON (${word})` : 'ON';
}
// Whether what a switch types is what holds.
function holds(host: ModeHost, flags: ModeFlags): boolean
{
    const root = host.root;
    if (flags.mode === 'auto-run') return flags.autoRun === 'on' ? autoOnNow(root) && settings().presenceHeld(root, process.env) === (flags.presence ?? '') : !autoOnNow(root);
    if (flags.mode === 'auto-compact') return fileEnv(root).ALFRED_CODE_AUTO_COMPACT === (flags.compact === 'on' ? '1' : '0');
    if (flags.mode === 'scoring') return fileEnv(root).ALFRED_CODE_SCORING === (flags.scoring === 'on' ? '1' : '0');
    return levelNow(host) === flags.guardLevel;
}

// What this process was told at its start gives way to what was just written; auto-run and its presence are read from
// their files by whoever asks, so only the kept readings of them are dropped. The guards of a dispatcher share these modules.
export function refreshModes(root: string, keys: readonly string[], before: Record<string, unknown> = {}): void
{
    for (const key of keys)
    {
        if (key === 'ALFRED_CODE_AUTO_RUN' || key === paths().AUTO_RUN_PRESENCE_KEY) continue;
        const value = resolved(root, key, before[key]);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    (require('./hook-prelude-approval.mts') as typeof import('./hook-prelude-approval.mts')).forgetStanding();
    settings().forgetInherited();
    (require('./hook-prelude-presence.mts') as typeof import('./hook-prelude-presence.mts')).forgetPresence();
}

// Every mode a line may name, read anew.
export const refreshSaid = (root: string): void => refreshModes(root, ['ALFRED_CODE_GUARD_LEVEL', 'ALFRED_CODE_AUTO_COMPACT', 'ALFRED_CODE_SCORING']);

// The state line of the bare command.
export function stateLine(host: ModeHost, flags: ModeFlags): string
{
    const name = flags.mode as ModeName;
    if (name === 'auto-run' || name === 'auto-compact') return commandLine(host, { ...flags, autoRun: null, compact: null, presence: null, window: null });
    return `[mode] ${name === 'guard-level' ? 'guard level' : name} is ${standsNow(host, name)}`;
}

// The write of one switch, its line, and whether it now holds.
function write(host: ModeHost, flags: ModeFlags): { ok: boolean; line: string; saved?: string }
{
    const before = fileEnv(host.root);
    if (flags.mode === 'scoring')
    {
        const flag = flags.scoring as string;
        const done = writeScoring(host, { flag, level: sized(flags.level), rounds: sized(flags.rounds), end: flags.end === 'level' || flags.end === 'rounds' ? flags.end : null, stall: sized(flags.stall), floor: flag === 'on' && flags.floor === true });
        if (done.why) return { ok: false, line: `[mode] scoring could not be saved: ${done.why} - nothing changed` };
        refreshModes(host.root, SCORING_KEYS, before);
        return { ok: true, line: `[mode] scoring is ${flag.toUpperCase()}${done.said}`, saved: done.said };
    }
    if (flags.mode === 'guard-level')
    {
        const word = flags.guardLevel as string;
        const done = writeGuard(host, word);
        if (done.why) return { ok: false, line: `[mode] guard level could not be saved: ${done.why} - nothing changed` };
        refreshModes(host.root, ['ALFRED_CODE_GUARD_LEVEL'], before);
        return { ok: true, line: `[mode] guard level is ${word.toUpperCase()}${done.said}` };
    }
    const line = commandLine(host, flags);
    refreshModes(host.root, ['ALFRED_CODE_AUTO_COMPACT'], before);
    return { ok: holds(host, flags), line };
}

// A closing word written beside this write, by a process that had no lock, is written again where it no longer holds: one
// of this mode typed at or after this word, or the newest word of another mode typed around this write. True where this
// word is the one that gave way.
function keepClosed(host: ModeHost, session: string, own: { name: ModeName; words: string; at: number; shut: boolean }, started: number): boolean
{
    const record = readQueue(host.root, session);
    let gaveWay = false;
    for (const [name, at] of Object.entries(record.shut ?? {}) as [ModeName, number][])
    {
        const mine = name === own.name;
        const stands = mine ? (own.shut ? at > own.at : at >= own.at) && record.words[name] !== own.words : at === record.typed[name] && at >= started - CLOSED_BESIDE_MS;
        if (!stands) continue;
        const back = host.prelude.modeFlags(`/alfred-code:mode:${name} ${record.words[name]}`);
        if (!holds(host, back)) write(host, back);
        gaveWay ||= mine;
    }
    return gaveWay;
}

const sessionOf = (host: ModeHost): string => String(host.payload.session_id ?? '').replace(/[^\w.-]/g, '_');
// A lock file of another writer; a folder at its path is none.
const lockHeld = (file: string): boolean =>
{
    try { return !fs.lstatSync(`${file}.lock`).isDirectory(); }
    catch { return false; }
};
// Whether another writer holds this session's switch lock, and whether a switch would take something away now.
export const heldByAnother = (host: ModeHost): boolean => lockHeld(queueFile(host.root, sessionOf(host)));
export const closesNow = (host: ModeHost, flags: ModeFlags): boolean => closes(flags, autoOnNow(host.root), flags.mode === 'guard-level' ? levelNow(host) : undefined);
const olderLine = (host: ModeHost, name: ModeName): string => `[mode] ${name} stays ${standsNow(host, name)}: you typed it after this command`;

// `last`: a closing word just typed, which stands after whatever the record holds.
export function applySwitch(host: ModeHost, flags: ModeFlags, typed: number, route: Route, queued?: Queued, last = false): Applied
{
    const name = flags.mode as ModeName;
    const words = wordsOf(flags);
    if (!words) return { line: stateLine(host, flags), outcome: 'again' };
    let typedAt = sane(typed) ? typed : Date.now();
    const auto = autoOnNow(host.root);
    const level = name === 'guard-level' ? levelNow(host) : undefined;
    const shut = closes(flags, auto, level);
    const open = opens(flags, auto, level);
    if (open && scheduled(host, queued?.text ?? String(host.payload.prompt ?? ''), route === 'queue' ? queued?.rowAt : undefined))
        return { line: `[mode] ${name} ${SCHEDULED_LINE}`, outcome: 'refused' };
    const session = sessionOf(host);
    const file = session === '' ? '' : queueFile(host.root, session);
    const started = Date.now();
    const locked = file !== '' && !queued?.noWait && lockRecord([file]);
    try
    {
        // While another switch holds the lock a closing word is written all the same, and any other waits to be typed again.
        // A data root that takes no lock file holds nobody.
        if (file && !locked && !shut && lockHeld(file)) return { line: `[mode] ${name} ${BUSY_LINE}`, outcome: 'busy' };
        const record = file ? readQueue(host.root, session) : emptyRecord();
        record.offset = Math.max(record.offset, queued?.offset ?? 0);
        const save = (): void => { if (file && (locked || shut)) saveQueue(host.root, session, record); };
        const kept = (applied: Applied): Applied => { if (queued) save(); return applied; };
        const prior = record.typed[name] ?? 0;
        // Judged against this read alone: a record at the edge of the future may count here and not a moment before.
        if (last) typedAt = Math.max(typedAt, prior + 1);
        if (typedAt < prior) return kept({ line: olderLine(host, name), outcome: 'older' });
        const same = record.words[name] === words;
        if (locked && typedAt === prior && (same || !shut) && !(shut && !holds(host, flags))) return kept({ line: stateLine(host, flags), outcome: 'again' });
        const mark = (): void =>
        {
            record.typed[name] = typedAt;
            record.words[name] = words;
            if (shut && !locked) record.shut = { ...record.shut, [name]: typedAt };   // only such a write can be written over
            if (route === 'prompt') record.said[name] = typedAt;
        };
        // A plain message fires its hook and leaves its row a moment apart: the same words again move the time alone.
        if (route === 'queue' && same && typedAt > prior && holds(host, flags))
        {
            record.typed[name] = typedAt;
            if (record.said[name] === prior) record.said[name] = typedAt;
            return kept({ line: '', outcome: 'again' });
        }
        // A closing word leaves its time before it writes, so the writer that holds the lock finds it.
        if (shut && !locked) { mark(); save(); }
        const beside = open && file ? readQueue(host.root, session) : null;
        if (beside && (beside.shut?.[name] ?? -1) >= typedAt && beside.words[name] !== words) return kept({ line: olderLine(host, name), outcome: 'older' });
        const done = write(host, flags);
        if (file && keepClosed(host, session, { name, words, at: typedAt, shut }, started)) return kept({ line: olderLine(host, name), outcome: 'older' });
        if (!done.ok) return kept({ line: done.line, outcome: 'refused' });
        mark();
        save();
        return { line: done.line, outcome: 'written', ...(done.saved === undefined ? {} : { saved: done.saved }) };
    }
    finally { if (locked) releaseRecord(); }
}

// The prompt route: the time the words were typed, then applySwitch. A closing word is typed now unless the queue reader has
// read its very row and it holds, so it is never refused for its age.
export function applyPrompt(host: ModeHost, flags: ModeFlags, now: number): Applied
{
    const name = flags.mode as ModeName;
    const words = wordsOf(flags);
    if (!words) return applySwitch(host, flags, now, 'prompt');
    const prompt = String(host.payload.prompt ?? '');
    const auto = autoOnNow(host.root);
    const level = name === 'guard-level' ? levelNow(host) : undefined;
    const shut = closes(flags, auto, level);
    const session = sessionOf(host);
    const found = standing(host, prompt);
    const own = found.own && sane(found.own.time) ? found.own : null;
    const record: QueueRecord = session ? readQueue(host.root, session) : emptyRecord();
    const prior = record.typed[name] ?? 0;
    const command = COMMAND_FORM_RE.test(prompt);
    const later = Boolean(own) && prior > own!.time && record.words[name] !== words;
    if (own && record.offset > own.at && prior >= own.time && (command || !shut) && !(shut && !later && !holds(host, flags)))
    {
        if (opens(flags, auto, level) && scheduled(host, prompt)) return { line: `[mode] ${name} ${SCHEDULED_LINE}`, outcome: 'refused' };
        if (prior === own.time && record.said[name] !== prior)
        {
            if (lockRecord([queueFile(host.root, session)]))
            {
                try { const fresh = readQueue(host.root, session); fresh.said[name] = prior; saveQueue(host.root, session, fresh); }
                finally { releaseRecord(); }
            }
            return { line: stateLine(host, flags), outcome: 'said' };
        }
        if (later) return { line: olderLine(host, name), outcome: 'older' };
        return { line: stateLine(host, flags), outcome: 'again' };
    }
    const blank = found.blank !== null && sane(found.blank) ? found.blank : null;
    const time = shut ? now : own ? own.time : command && blank !== null ? blank : now;
    return applySwitch(host, flags, time, 'prompt', undefined, shut);
}
