// communication-reminder-modes.mts - the helpers of the modes section of communication-reminder-command.mts: the auto-run and scoring lines, the scoring bounds and the compaction point.
// A part of communication-reminder-command.mts: modesText and its callers of ledgerRow stay there, beside dataRoot.
import { communicationReminderState } from './communication-reminder-state.mts';
import { createRequire } from 'node:module';
import type { Fresh, ModeFlags, ModeSettings, ModesPrelude, ScoringState } from './communication-reminder-types.mts';
const require = createRequire(import.meta.url);
// --- the modes (stack-modes spec section 3; the mode-commands spec, 2026-11-12): the session's modes and their lines ---
// A mode is switched by its command, typed alone on its line (hook-prelude.mts modeFlags). A mode's state for this prompt
// is that line, else the stored state - computed here, never read back after the start hook's write, since the two
// hooks run in parallel: an auto-run `on` counts only when autoRunRefusal says '', else the stamp live for this session
// decides; the scoring command saves ALFRED_CODE_SCORING to the checkout's mode file (mode-settings.mts writeModes) and gets its
// `[mode]` line - the first line of the context, since the command file tells the model to say a line starting so. A
// seat's prompt and a missing prelude carry no line. Each other line rides after the budget with one leading space.
export const AUTO_LINE = 'auto-run: on - each ask takes its (Recommended) option while you are away (no typed prompt in the last 10 minutes); only /alfred-code:mode:auto-run off ends it';
// The plugin's own walks are never auto-run's (the user's ruling, 2026-11-20): the line says so for their turns.
// A standing auto-run the checkout inherits from a workspace member's mode file (mode inheritance D3): the member's rel, else ''.
export function inheritedAutoFrom(root: string): string | undefined {
  try { const i = (require('./mode-settings.mts') as ModeSettings).autoRunInherited(root, process.env); return i && i.held === 'own' ? i.from : ''; } catch { return ''; }
}
export const inheritedAutoLine = (from: string | undefined): string => `auto-run: on, inherited from ${from} - each ask takes its (Recommended) option while you are away (no typed prompt in the last 10 minutes); /alfred-code:mode:auto-run off here stops it for this folder`;
export const walkLine = (walk: string): string => `auto-run: on, but not for /alfred-code:${walk} - put each of its asks to the user and wait for the answer`;
export const SCORING_UNUSABLE: Record<string, string> = { absent: 'the scoring skill is not installed in this project', off: 'the scoring skill is switched off in this project' };
function scoringPhrases(prelude: ModesPrelude, outputs: string[]): string | undefined {
  const named: Readonly<Record<string, string>> = prelude.SCORING_PHRASES;
  const phrases = outputs.map((output) => named[output]);
  return phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')} or ${phrases[phrases.length - 1]}` : phrases[0];
}
// ' (from <rel>)' on the bare scoring line where the member's mode file holds the state it says (mode inheritance D3).
export function scoringFrom(root: string, on: boolean): string {
  try { return (require('./mode-settings.mts') as ModeSettings).fromTag(root, 'ALFRED_CODE_SCORING', on, process.env); } catch { return ''; }
}
// The scoring in the user's words (2026-12-13), the number after `scoring` being the level: `90 rounds 5`, or `90 level 3` in
// `level` mode (its stall count). A prelude older than this hook gives no end, which reads as rounds. Every line that carries
// it opens with the `alfred-code:` label, so it is never read as the claude-kit `kit status:` line.
export const scoringWords = (s: Pick<ScoringState, 'level' | 'rounds'> & Partial<Pick<ScoringState, 'end' | 'stall' | 'floor'>>): string => `${s.end === 'level' ? `${s.level} level ${s.stall ?? 3}` : `${s.level} rounds ${s.rounds}`}${s.floor ? ' floor' : ''}`;
export function scoringOnLine(prelude: ModesPrelude, s: ScoringState, auto: boolean): string {
  return `alfred-code: scoring ${scoringWords(s)} (${s.source}${auto ? ', auto-run' : ''}) - load mode-output-scoring before releasing a ${scoringPhrases(prelude, s.outputs)}; /alfred-code:mode:scoring off stops it`;
}
// auto-run for this prompt: the typed off, the typed on when nothing refuses it, else the stamp live for this session.
export function autoRunNow(prelude: ModesPrelude, flags: ModeFlags | null): boolean {
  try {
    if (typeof prelude.autoRunFor === 'function') return prelude.autoRunFor(communicationReminderState.payload, process.env, flags);
    // a prelude older than autoRunFor (the copy route mid-update): its body, from the calls that prelude has
    if (flags && flags.autoRun === 'off') return false;
    if (flags && flags.autoRun === 'on' && !prelude.autoRunRefusal(communicationReminderState.payload, process.env, flags)) return true;
    const stamp = prelude.approvalStamp(communicationReminderState.payload, process.env);
    return Boolean(stamp && stamp.live && stamp.session && stamp.session === String(communicationReminderState.payload.session_id || '') && /^AUTO\b/.test(String(stamp.first)));
  } catch { return false; }
}
// The range a typed scoring level and run cap may take.
export const SCORING_LEVEL = Object.freeze({ min: 60, max: 100 });
export const SCORING_ROUNDS = Object.freeze({ min: 1, max: 10 });
export const SCORING_STALL = Object.freeze({ min: 1, max: 10 });
// ' (at 400k)' when a settings file names this session's model's compaction window (the engine's own reader), else ''.
export function compactAt(): string {
  try { const fresh = require('./fresh-session.mts') as Fresh; fresh.use(communicationReminderState.payload); const compactWindow = fresh.autoCompactWindow();
    return compactWindow ? ` (at ${Math.round(compactWindow / 1000)}k)` : ''; } catch { return ''; }
}
