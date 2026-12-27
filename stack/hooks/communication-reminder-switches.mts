// communication-reminder-switches.mts - the modes of one prompt: a typed switch saved to the mode file, then the context lines, the `[mode]` line and the ON line.
// A part of communication-reminder-command.mts, which hands in what it knows (ModesHost); every failure reads as no mode.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SCORING_UNUSABLE, autoRunNow, compactAt, inheritedAutoFrom, scoringFrom, scoringOnLine, scoringWords, walkLine } from './communication-reminder-modes.mts';
import { autoLineFor } from './mode-words-constants.mts';
import { communicationReminderState } from './communication-reminder-state.mts';
import { SCORING_LEVEL, SCORING_ROUNDS, SCORING_STALL } from './hook-prelude-scoring-constants.mts';
import type { AgentCap, ModeFlags, ModeSettings, ModesHost, ModesText, ScoringView } from './communication-reminder-types.mts';
const require = createRequire(import.meta.url);

// An ignored ALFRED_CODE_SCORING_OUTPUTS name is ledgered once per session and name: the names already reported sit in
// the session's SCORING-NOTED- file, and a name that file cannot take is not ledgered, so no prompt repeats it (R25).
function noteIgnored({ prelude, root, ledgerRow }: ModesHost, sid: string | undefined, ignored: string[]): void {
  if (!ignored.length) return;
  const file = prelude.scoringNotedFile(root, sid, process.env);
  if (!file) return;
  let seen: string[] = [];
  try { seen = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { /* none noted yet */ }
  const fresh = ignored.filter((n) => !seen.includes(n));
  if (!fresh.length) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, fresh.map((n) => `${n}\n`).join(''));
  } catch { return; }
  for (const name of fresh) {
    ledgerRow({ mode: 'probe', kind: 'scoring-outputs-ignored', reason: `probe: ALFRED_CODE_SCORING_OUTPUTS names '${name}', which is no automatic output - ignored`, detail: { name } });
  }
}
// The scoring for this prompt: the state the loader's variables give, then the typed switch saved to the mode file (mode
// commands v2) where the scoring can be switched. A level outside 60 to 100 or a failed save changes nothing (`said`).
function scoringNow(host: ModesHost, flags: ModeFlags | null, sid: string | undefined): ScoringView | null {
  const { prelude, root, ledgerRow } = host;
  try {
    // State hygiene (R11): the SCORING- files (v1's switch files among them) and the draft folders, each at most once a day per dir.
    try {
      const heldFile = prelude.scoringHeldFile(root, 'x', process.env);
      if (heldFile) {
        const sessions = path.dirname(heldFile);
        prelude.sweepStale(sessions, 'SCORING-');
        prelude.sweepScoringFolders(path.join(sessions, 'scoring'));
      }
    } catch { /* no layout - nothing of ours to sweep */ }
    const state = prelude.scoringState(root, sid, process.env);
    noteIgnored(host, sid, state.ignored);
    const flag = flags && state.usable && state.copy !== 'user-invocable-only' ? flags.scoring : null;
    if (!flag || !flags) return { ...state, flag };
    const level = flags.level ? Number(flags.level) : null;   // stored canonical: 080 is 80
    if (level !== null && (level < SCORING_LEVEL.min || level > SCORING_LEVEL.max)) return { ...state, flag: null, said: `[mode] the level is a whole number from ${SCORING_LEVEL.min} to ${SCORING_LEVEL.max} - nothing changed` };
    const rounds = flags.rounds ? Number(flags.rounds) : null;   // stored canonical: 03 is 3
    if (rounds !== null && (rounds < SCORING_ROUNDS.min || rounds > SCORING_ROUNDS.max)) return { ...state, flag: null, said: `[mode] the rounds are a whole number from ${SCORING_ROUNDS.min} to ${SCORING_ROUNDS.max} - nothing changed` };
    const stall = flags.stall ? Number(flags.stall) : null;   // stored canonical: 03 is 3
    if (stall !== null && (stall < SCORING_STALL.min || stall > SCORING_STALL.max)) {
      // `on level 90` reads as stall 90: with an on, no level typed and a number in the level range, name the order the user may have meant.
      const levelLike = stall >= SCORING_LEVEL.min && stall <= SCORING_LEVEL.max;
      const order = flag === 'on' && level === null && levelLike ? ' - to set the level, type on <level> level <stall>' : '';
      return { ...state, flag: null, said: `[mode] the stall is a whole number from ${SCORING_STALL.min} to ${SCORING_STALL.max}${order} - nothing changed` };
    }
    const end = flags.end === 'level' || flags.end === 'rounds' ? flags.end : null;
    const floor = flag === 'on' && flags.floor === true;
    const modeSettings = require('./mode-settings.mts') as ModeSettings;
    const written = modeSettings.writeModes(root, { ALFRED_CODE_SCORING: flag === 'on' ? '1' : '0', ...(level ? { ALFRED_CODE_SCORING_LEVEL: String(level) } : {}), ...(rounds ? { ALFRED_CODE_SCORING_ROUNDS: String(rounds) } : {}),
      ...(end ? { ALFRED_CODE_SCORING_END: end } : {}), ...(stall ? { ALFRED_CODE_SCORING_STALL: String(stall) } : {}),
      ALFRED_CODE_SCORING_FLOOR: floor ? '1' : '0' });   // the floor word sets it; any other on or off line clears it
    if (written.why) return { ...state, flag: null, said: `[mode] scoring could not be saved: ${modeSettings.WHY[written.why]} - nothing changed` };
    if (written.changed) ledgerRow({ mode: 'probe', kind: 'scoring-flag', reason: `probe: scoring ${flag} saved to the mode file`, detail: { state: flag, level, rounds, end, stall } });
    return { ...state, on: flag === 'on', level: level || state.level, rounds: rounds || state.rounds, end: end || state.end, stall: stall || state.stall, floor, flag, saved: modeSettings.said(written), source: 'env' };   // this prompt wrote the child's own value
  } catch { return null; }
}
// The guard level for this prompt: the saved ALFRED_CODE_GUARD_LEVEL the loader gave, then the typed word saved to the mode
// file (`medium` is the default, so it removes the key). `said` is the [mode] line of a typed guard-level command, else ''.
function guardLevelNow({ prelude, root, ledgerRow }: ModesHost, flags: ModeFlags | null): { level: string; said: string } {
  const read = (): string => (typeof prelude.guardLevel === 'function' ? prelude.guardLevel(process.env) : 'medium');
  try {
    if (!flags || flags.mode !== 'guard-level') return { level: read(), said: '' };
    if (flags.extra) return { level: read(), said: '[mode] the guard level is high, medium or low - nothing changed' };
    const word = flags.guardLevel;
    if (!word) return { level: read(), said: `[mode] guard level is ${read().toUpperCase()}` };
    const settings = require('./mode-settings.mts') as ModeSettings;
    const saved = settings.writeModes(root, { ALFRED_CODE_GUARD_LEVEL: word === 'medium' ? null : word });
    if (saved.why) return { level: read(), said: `[mode] guard level could not be saved: ${settings.WHY[saved.why]} - nothing changed` };
    if (saved.changed) ledgerRow({ mode: 'probe', kind: 'guard-level-flag', reason: `probe: guard level ${word} saved to the mode file`, detail: { level: word } });
    return { level: word, said: `[mode] guard level is ${word.toUpperCase()}${settings.said(saved)}` };
  } catch { return { level: 'medium', said: '' }; }
}
// The modes for this payload, once: `prompt` is the typed text (null on the compaction route - no typed line, no stack,
// no ON line). `host` is null where the prelude is missing or older than the modes: then no scoring, no auto-run line, no
// ON line. Returns the context lines, the scoring command's `[mode]` line and the ON line's text ('' when no mode is on).
export function modesText(prompt: string | null | undefined, host: ModesHost | null): ModesText {
  const { payload } = communicationReminderState;
  // The agent cap's line (agent-cap.mts startLine): '' at the default 5, so a session that never set it pays nothing.
  let cap = '';
  try { if (!payload.agent_id) cap = (require('./agent-cap.mts') as AgentCap).startLine(process.env); } catch { /* no module: no line */ }
  cap = cap ? ` ${cap}` : '';
  const none: ModesText = { context: cap, message: '', line: '' };
  try {
    if (!host || payload.agent_id) return none;
    const { prelude: pre, root } = host;
    const sid = payload.session_id;
    const parsed = prompt === null ? null : pre.modeFlags(String(prompt || ''));
    const flags = parsed && parsed.family ? parsed : null;   // a mode command line, or a `/mode-auto-run <request>`
    const auto = autoRunNow(pre, flags);
    const state = scoringNow(host, flags, sid);
    const guard = guardLevelNow(host, flags);
    const lines: string[] = [];
    if (state && state.usable) {
      if (state.flag === 'off') lines.push('alfred-code: scoring off');
      else if (state.on) lines.push(scoringOnLine(pre, state, auto));
      // a mode line switches and starts nothing, so it is no stack (spec section 4, round-0 M7)
      if (prompt !== null && pre.stackNamed(prompt) && !(parsed && parsed.flagOnly)) {
        lines.push(`alfred-code: scoring ${scoringWords(state)} - stacked for this request - grade this request's output with mode-output-scoring before releasing it`);
      }
    }
    if (auto) {
      const walk = typeof pre.pluginWalkNow === 'function' ? pre.pluginWalkNow(payload, prompt) : '';
      const from = walk ? '' : inheritedAutoFrom(root);
      // who is there: what this prompt's `on` types (a bare one clears the word, which the start hook may not have written yet), else the saved word
      const who = flags?.autoRun === 'on' ? flags.presence ?? 'clock' : typeof pre.presenceOf === 'function' ? pre.presenceOf(payload) : 'clock';
      lines.push(walk ? walkLine(walk) : autoLineFor(who, from || undefined));
    }
    const scoring = state !== null && state.usable && state.on;
    // auto-compact: auto-run, or the variable - this prompt's typed on or off first, while the hook that saves it runs
    const typed = flags && flags.compact && !pre.hookDisabled('guard-fresh-session-start', process.env) ? flags.compact : '';
    const compact = auto || (typed ? typed === 'on' : Boolean(typeof pre.compactCause === 'function' && pre.compactCause(payload, process.env, flags)));
    const on = [auto ? 'auto-run' : '', scoring ? `scoring ${scoringWords(state)}` : '', compact ? `auto-compact${compactAt()}` : '', guard.level !== 'medium' ? `guard level ${guard.level}` : ''].filter(Boolean);
    const line = parsed && parsed.mode === 'guard-level' ? guard.said
      : !(parsed && parsed.mode === 'scoring') || parsed.extra || !state ? ''
      : !state.usable || state.copy === 'user-invocable-only' ? `[mode] scoring is not available here: ${(state.copy && SCORING_UNUSABLE[state.copy]) || (state.usable ? 'the scoring skill is user-invocable-only here' : 'a scoring hook is switched off')}`
        : state.said || `[mode] alfred-code: scoring ${scoring ? `${scoringWords(state)}${state.flag ? '' : scoringFrom(root, true)}` : `off${state.flag ? '' : scoringFrom(root, false)}${state.flag === 'off' ? ` (${scoringWords(state)} kept)` : ''}`}${state.saved || ''}`;
    return { context: lines.map((l) => ` ${l}`).join('') + cap, message: prompt !== null && on.length ? `Modes ON: ${on.join(', ')}` : '', line, autoRun: auto, scoring: state };
  } catch { return none; }
}
