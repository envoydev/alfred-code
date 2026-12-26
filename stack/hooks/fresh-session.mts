// fresh-session.mts - the fresh-session ARITHMETIC every reader of a session's context shares (the Stop contract, the
// fresh-session gate, the mode switches, the context gate, the bundle gates): the trigger per window tier, which window this
// session runs in, and what a resume would recover. An ENGINE, copied beside the hooks and never wired: a hook requires it
// from its own directory, so the plugin cache and a copied install find it the same way, and model-windows.json is read
// from beside it.
// Ships beside hook-prelude.mts on both routes (never among the three engines copied alone), so the
// import is unconditional, the same assumption every other cross-file require here already makes.
import * as prelude from './hook-prelude.mts';
import { harnessText } from './fresh-session-asks.mts';
import { DEFAULT_SEED, RUN_MARKER_RE, RUN_MIN_CALLS } from './fresh-session-constants.mts';
import { freshSessionState } from './fresh-session-state.mts';
import type { Payload, Usage } from './fresh-session-types.mts';

// The parts hold the moved declarations; the names this file exported stay exported from here.
export { REOFFER_GROWTH, RESUME_READ, CACHE_READ_RATES, WRITE_RATES, AFTER_HOURS_FOLLOW } from './fresh-session-constants.mts';
export { transcriptSize } from './fresh-session-effects.mts';
export { isTypedTurn, isFreshAsk, freshAskAnsweredThisTurn, freshAskAnsweredCtx, freshAskAnswered, askAnsweredSince, stopOfferFile, stopOfferCtx } from './fresh-session-asks.mts';
export { compactWindowIgnored, autoCompactWindow, settleCompactPoints, boundaryFresh, idleCompaction, knownWindow, ctxThreshold, ctxThresholdWhy, triggerReason, triggerText } from './fresh-session-settle.mts';
export { coldFloor, readRateOf, cacheTtl, hostOf, cacheLifeOf, idleWait, gapText, freshVerdict, rateX, payText, notPayText, verdictRow, verdictProbe, worthResuming, contextNow } from './fresh-session-verdict.mts';
export { tierKeyOf, compactWindowSeeds, paybackOf, afterHoursOf, sessionModelId, recordSessionModel, modelKey, tableWindow, configuredCompactWindow, compactPointsFile, recordCompactPoint } from './fresh-session-window.mts';

const { envOf } = prelude;

// The hook's parsed payload - the transcript path and cwd the reads below need. A hook calls
// use(payload) once, before its first call into this file.
freshSessionState.payload = {};
freshSessionState._settleRan = false;
export function use(p: unknown) {
  freshSessionState.payload = p && typeof p === 'object' ? (p as Payload) : {};
  freshSessionState._knownWindow = undefined;
  freshSessionState._ignored = undefined;
  freshSessionState._started = undefined;
  freshSessionState._modelId = undefined;
  freshSessionState._floor = undefined;
  freshSessionState._firstUsage = undefined;
  freshSessionState._ttl = undefined;
  freshSessionState._settleRan = false;
}

// The trigger is an ABSOLUTE token count per WINDOW TIER, one environment variable each (the user's ruling of 2026-10-16;
// the percentage knob before them was inert at its default on both real tiers, so the clamps decided and the setting lied
// about what it controlled). Say when you want to be asked:
//   ALFRED_CODE_CONTEXT_WINDOW_FOR_1M   - the trigger on a 1M window, 1,000,000 and up (seeded 400,000)
//   ALFRED_CODE_CONTEXT_WINDOW_FOR_300K - the trigger on a 300K window, 300,000 up to 1M (seeded 280,000)
//   ALFRED_CODE_CONTEXT_WINDOW_FOR_200K - the trigger on a 200K window, 200,000 up to 300K (seeded 180,000)
//   ALFRED_CODE_CONTEXT_WINDOW_DEFAULT  - the trigger when the window is unknown or under 200K, or its tier's own value
//                                         is unset or garbage (seeded 180,000; unset or garbage reads as 180,000)
// The WINDOW is the session model's own capacity and nothing else (the user's ruling of 2026-10-21): a window takes the
// largest tier it reaches (tierKeyOf), and a trigger below its own tier's number is clamped inside it (ctxThreshold).
// The default is a TRIGGER, never a window: until 2026-10-21 it was the window an unlisted model was assumed to run in, so a
// session the hook could not place sat on the 300K tier's 280,000 whatever its real size. `0` on a tier turns that tier's
// offer off, `0` on the default the offer of a session with no tier. NOTE the 1M seed sits ABOVE the harness's own auto-compaction (measured preTokens 387,619 / 391,290 / 393,516 /
// 393,969 / 395,112 / 396,651 / 396,954 / 397,171 across three projects), so on that tier the Stop offer is usually
// unreachable by design and the SessionStart `compact` route is what reaches the user - lower the variable to be asked
// before the harness decides. Read through envOf - the key is passed with the ALFRED_CODE_ prefix, read by its suffix.
export function freshAt(key: unknown, dflt: number): number {
  const n = parseInt(String(envOf(process.env, String(key).replace(/^ALFRED_CODE_/, ''))), 10);
  return Number.isNaN(n) || n < 0 ? dflt : n;   // unset or garbage takes the fallback; 0 is a real answer (off)
}
export const DEFAULT_AT = freshAt('ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', DEFAULT_SEED);
export const FRESH_AT_1M = freshAt('ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', DEFAULT_AT);
export const FRESH_AT_300K = freshAt('ALFRED_CODE_CONTEXT_WINDOW_FOR_300K', DEFAULT_AT);
export const FRESH_AT_200K = freshAt('ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', DEFAULT_AT);
freshSessionState.FRESH_AT = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: FRESH_AT_1M, ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: FRESH_AT_300K, ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: FRESH_AT_200K };
freshSessionState.DEFAULT_AT = DEFAULT_AT;
// COMPACT INSTEAD (the user's rulings, 2026-10-14 and 2026-10-16): ALFRED_CODE_AUTO_COMPACT=1 makes the project compact where
// it would have been offered a fresh session - the installer seeds each model's autoCompactWindow at its tier's trigger
// above (compactWindowSeeds), and every offer, ask, note and hold reads the gate as OFF: the switch, never a
// tier set to 0, is what turns the fresh-session hook off. `0` (the seed) keeps the offers; anything but `1` reads as `0`.
export const COMPACT_INSTEAD = String(envOf(process.env, 'AUTO_COMPACT') || '').trim() === '1';
// `0` on all three tiers AND the DEFAULT (the trigger of a session with no tier) is the other whole off switch. The
// retired ALFRED_CODE_FRESH_SESSION_PCT / _DEFAULT are not read.
export const FRESH_OFF = (FRESH_AT_1M === 0 && FRESH_AT_300K === 0 && FRESH_AT_200K === 0 && DEFAULT_AT === 0) || COMPACT_INSTEAD;
// The usage of the last main-session reply in the text of a transcript's TAIL (the guard's own file read and its 8MB
// retry stay with the caller; the context-gate script reads the same way). A `<synthetic>` row's zero usage is skipped,
// a compaction boundary resets (the usage above it is the pre-compaction context, audit 2026-10-10 C08), and a first line
// the tail window cut in two parses as nothing. The raw usage object comes back, so a caller sums what it needs.
export function usageFromTail(text: string): Usage | null {
  let usage: Usage | null = null;
  for (const line of text.split('\n')) {
    if (line.includes('"compact_boundary"') && /"subtype"\s*:\s*"compact_boundary"/.test(line)) { usage = null; continue; }
    if (!line.includes('"assistant"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'assistant' && o.message && o.message.usage && o.message.model !== '<synthetic>') usage = o.message.usage;
    } catch { /* partial first line of the tail window - skip */ }
  }
  return usage;
}
// A `user` record the harness wrote is not the user speaking. Measured 2026-09-14: a slash skill's
// own body lands as an `isMeta` user record on the very next line, so every run's FIRST sub-skill
// call read its own start as a prior run and offered a fresh session inside a fresh session.
// The other harness-written kinds in the corpus: compact summaries, a `!` line's or a local command's rows, task
// notifications and the frames another session's message arrives in.
export function isHumanTurn(line: string): boolean {
  let row;
  try { row = JSON.parse(line); } catch { return false; }
  if (row.type !== 'user' || row.isMeta || row.isCompactSummary) return false;
  const c = row.message && row.message.content;
  const t = typeof c === 'string' ? c : (Array.isArray(c) ? (c.find((x: { type?: string }) => x && x.type === 'text') || {}).text || '' : '');
  return !harnessText(t);
}
// One of this stack's own guided commands: `/alfred-code:` and a command name (the plugin namespace, never another plugin's).
const isGuidedWalk = (name: string): boolean => /^alfred-code:[A-Za-z0-9_-]+$/.test(name);
// Did an EARLIER typed run finish before the newest human turn? `text` is a transcript tail (the guard reads 8MB of it).
// `isRun` says which command names are runs (the guard passes its orchestration list; the default is a guided walk of
// this stack). `expanding`: the command being judged is not on disk yet (UserPromptExpansion fires as it expands), so it
// is itself the human turn after the last answered run, which the final line counts.
// The marker as text anywhere else is not a run - measured 2026-09-15, 28 of 73 markers in the corpus sat in tool results
// (a `sed` over a test file, a transcript dump), and one replayed session was offered a fresh session for a run nobody
// typed. A `Skill` tool_use is NOT a run either: a solve flow calls its own phases that way, and its approval step puts a
// human turn between them, so counting them read ONE gated cycle as a chain (measured 2026-09-14).
// ONE test does both jobs: an earlier run counts only when a HUMAN turn follows it - a `user` record that is not a
// tool_result. That excludes the prompt being judged whether or not its row is on disk yet, because nothing human follows
// it. It also keeps the SAME command chained twice, which matching the last hit by NAME did not.
// ...and a typed marker is not a RUN until the model answered it. Measured (AUDIT/_tools/dupslash.js): 7 of 115 sessions
// re-submitted an orchestration command before any assistant turn - a mis-typed or superseded command, or a double
// submit 3-4s apart - and the human turn that followed made this read the abandoned one as a finished prior run. Worst
// case: a fresh post-`/clear` build resume was told to start a fresh session, the user rejected the ask and quit with 0
// of 2 tasks built and 100% of the session's 86.7k tokens spent on the detour. So the marker needs a real ASSISTANT turn
// between it and the next human turn: a run nobody answered carried no history for the next run to re-send.
export function priorWalkFromTail(text: string, { isRun = isGuidedWalk, expanding = false }: { isRun?: (name: string) => boolean, expanding?: boolean } = {}): boolean {
  let seenRun = false;
  let calls = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // A row that carries BOTH type strings is a user row quoting a transcript, not an answer:
    // it is skipped, which errs toward making no offer - the direction the measured harm was in.
    if (seenRun && /"type"\s*:\s*"assistant"/.test(line) && !/"type"\s*:\s*"user"/.test(line)
        && !/"model"\s*:\s*"<synthetic>"/.test(line)) {
      calls += (line.match(/"type"\s*:\s*"tool_use"/g) || []).length;
      continue;
    }
    if (!line.includes('"type":"user"') || line.includes('"tool_result"') || !isHumanTurn(line)) continue;
    if (seenRun && calls >= RUN_MIN_CALLS) return true;
    const c = (JSON.parse(line).message || {}).content;
    const m = RUN_MARKER_RE.exec(typeof c === 'string' ? c : (Array.isArray(c) ? c.map((x: { type?: string, text?: string }) => (x && x.type === 'text' && x.text) || '').join('\n') : ''));
    if (m && isRun(m[1] as string)) { seenRun = true; calls = 0; }
  }
  return expanding && seenRun && calls >= RUN_MIN_CALLS;
}
