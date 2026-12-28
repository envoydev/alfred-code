// mode-apply.mts - what a typed mode switch writes and says: auto-run and auto-compact for the start hook
// (guard-fresh-session-start-mode.mts), the scoring and the guard level for communication-reminder-switches.mts.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { layout } from './guard-fresh-session-start-base.mts';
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
