// fresh-session.mts - the fresh-session ARITHMETIC guard-stop-contract.js and
// guard-fresh-session-start.js share: the trigger per window tier, which window this session runs
// in, and what a resume would recover. An ENGINE, copied beside the hooks and never wired (the
// docs.js / history.js pattern): both hooks require it from their own directory (import.meta.dirname), so the plugin cache and a
// copied install find it the same way, and model-windows.json is read from beside it.
// The two copies it replaces were identical, block for block, when they were moved here.
import fs from 'fs';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
// Ships beside hook-prelude.mts on both routes (never among the three engines copied alone), so the
// import is unconditional, the same assumption every other cross-file require here already makes.
import * as prelude from './hook-prelude.mts';
import { freshSessionState } from './fresh-session-state.mts';
import type { Payload, Env, Usage, Block, Row } from './fresh-session-types.mts';
import { tierKeyOf } from './fresh-session-window.mts';

// The parts hold the moved declarations; the names this file exported stay exported from here.
export { compactWindowIgnored, autoCompactWindow, settleCompactPoints, boundaryFresh, idleCompaction, knownWindow, ctxThreshold, ctxThresholdWhy, triggerReason, triggerText } from './fresh-session-settle.mts';
export { coldFloor, RESUME_READ, CACHE_READ_RATES, WRITE_RATES, readRateOf, paybackOf, cacheTtl, AFTER_HOURS_FOLLOW, afterHoursOf, hostOf, cacheLifeOf, idleWait, gapText, freshVerdict, rateX, payText, notPayText, verdictRow, verdictProbe, worthResuming, contextNow } from './fresh-session-verdict.mts';
export { tierKeyOf, sessionModelId, recordSessionModel, modelKey, tableWindow, configuredCompactWindow, compactPointsFile, recordCompactPoint } from './fresh-session-window.mts';

const require = createRequire(import.meta.url);
const { envOf } = prelude;
// An ask the idle timeout closed is no answer (ruling S3); a prelude without the test reads none as timed out.
const askTimedOut = typeof prelude.askTimedOut === 'function' ? prelude.askTimedOut : () => false;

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
// The default's seed, and what it reads as when unset or garbage: it fires before compaction in every window of 200K or
// more, so a session the hook cannot place is never judged against a number past where the harness compacts.
const DEFAULT_SEED = 180000;
export const DEFAULT_AT = freshAt('ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', DEFAULT_SEED);
// { <model id>: <tokens> }: each tier's trigger from `env` (unset or garbage: its DEFAULT, else DEFAULT_SEED; `0` skips it), held
// at 90% of the window and inside 100k-1M; under 200K no row. ALFRED_CODE_AUTO_COMPACT is the caller's test.
export function compactWindowSeeds(models: unknown, env: Env | null = {}): Record<string, number> {
  const num = (key: string) => { const n = parseInt((env && Object.hasOwn(env, key) ? env[key] : NaN) as string, 10); return Number.isNaN(n) || n < 0 ? null : n; };
  const dflt = num('ALFRED_CODE_CONTEXT_WINDOW_DEFAULT') ?? DEFAULT_SEED;
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(models && typeof models === 'object' && !Array.isArray(models) ? models : {})) {
    const at = tierKeyOf(n) && /^[a-z0-9][a-z0-9-]{0,99}$/.test(id) ? num(tierKeyOf(n) as string) ?? dflt : 0;
    if (at > 0) out[id] = Math.max(100000, Math.min(1000000, at >= Number(n) ? Math.floor(Number(n) * 0.9) : at));
  }
  return out;
}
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
// The other harness-written kinds in the corpus: compact summaries, local-command output and
// task notifications.
export function isHumanTurn(line: string): boolean {
  let row;
  try { row = JSON.parse(line); } catch { return false; }
  if (row.type !== 'user' || row.isMeta || row.isCompactSummary) return false;
  const c = row.message && row.message.content;
  const t = typeof c === 'string' ? c : (Array.isArray(c) ? (c.find((x: { type?: string }) => x && x.type === 'text') || {}).text || '' : '');
  return !/^\s*<(local-command-stdout|local-command-caveat|task-notification)>/.test(t);
}
// A RUN is what the user typed: the slash route's `<command-name>` marker in a HUMAN turn's own prompt.
const RUN_MARKER_RE = /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/;
// ...and an answer is not a RUN until it WORKED: audit 2026-10-20 C13 - the model gate's one-line refusal
// ('switch to Sonnet and run it again'), after a single probe call, read as a finished run and the re-typed command was
// told to start a fresh session. A run counts once its answer made RUN_MIN_CALLS tool calls, the whole run's calls
// counted across the human turns inside it; an ask is a call, so a run that stopped to ask and went on still counts.
const RUN_MIN_CALLS = 2;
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
// ---- the asks this session answered (moved from guard-stop-contract.js, audit 2026-10-08) ------------------------------
// The transcript's bytes from `from` on, the newest `max` at most; '' when there is none.
function transcriptText(from: number = 0, max: number = 512 * 1024): string {
  try {
    const p = freshSessionState.payload.transcript_path;
    if (!p) return '';
    const size = fs.statSync(p).size;
    const start = Math.max(from, size - max, 0);
    if (start >= size) return '';
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    return buf.toString('utf8');
  } catch { return ''; }
}
export function transcriptSize(): number { try { return fs.statSync(String(freshSessionState.payload.transcript_path || '')).size; } catch { return 0; } }
// A user row is a TYPED turn only when it carries text and no tool_result - a tool result arrives as a user message.
export function isTypedTurn(o: { message: { content?: unknown }, isMeta?: boolean | undefined }): boolean {
  const c = o.message.content;
  if (typeof c === 'string') return !o.isMeta && c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return !o.isMeta && c.some((b) => b && b.type === 'text' && String(b.text || '').trim());
}
// Did an AskUserQuestion THIS turn (since the last typed prompt) put the fresh-session choice, and get answered?
// Measured (5e550124): a capture skill's own gate asked 'Fresh session (Recommended) / Continue here', the user
// answered, and the fresh-session block on the close forced an identical second ask; task-solve's stop asks carry
// 'Resume in a fresh session', and after 'Implement' the phase Skill call was denied with the same question. The
// choice is made either way - 'Continue here' included. A Stop hook's own feedback row is no typed prompt. Fail-open.
const FRESH_ASK_RE = /(?:fresh session|new session|fresh chat)/i;
// An AskUserQuestion input that puts the fresh-session choice - the one test every reader of an answered choice makes,
// the idle ask route's too (review fix pass, run B, M4).
export const isFreshAsk = (input: unknown): boolean => FRESH_ASK_RE.test(JSON.stringify(input || {}));
// Both answer wordings: a picked option, and a free-text one ('The user answered:' - 7 of 12 answers in audit
// 2026-10-10 session 5e550041, whose 4-second acknowledgement the Stop branch then blocked).
const ANSWERED_RE = /^\s*(?:Your questions have been answered:|The user answered:)/;
const blockText = (b: Block): string => (typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => (x && x.text) || '').join('') : '');
// A tool_result block of a user row that ANSWERS an ask: one of the two answer wordings, and no idle timeout - in the
// text or the row's own `toolUseResult.afkTimeoutMs` (ruling S3: a dialog closed with some picks made still says so).
const answeredBlock = (o: Row | null | undefined, b: Block | null | undefined, re: RegExp = ANSWERED_RE): boolean => !!b && b.type === 'tool_result' && re.test(blockText(b))
  && !askTimedOut(blockText(b)) && !askTimedOut(o && o.toolUseResult);
export function freshAskAnsweredThisTurn(): boolean {
  try {
    const lines = transcriptText().split('\n');
    const answered = new Set();
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!(lines[i] as string).trim()) continue;
      let o;
      try { o = JSON.parse(lines[i] as string); } catch { continue; }
      if (!o || !o.message) continue;
      const c = o.message.content;
      if (o.type === 'user') {
        if (Array.isArray(c)) {
          for (const b of c) {
            if (answeredBlock(o, b)) answered.add(b.tool_use_id);
          }
        }
        if (isTypedTurn(o) && !(typeof c === 'string' && /^Stop hook feedback:/.test(c))) return false;
        continue;
      }
      if (o.type !== 'assistant' || !Array.isArray(c)) continue;
      for (const b of c) {
        if (b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && answered.has(b.id) && isFreshAsk(b.input)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
// The context, in tokens, at the NEWEST answered AskUserQuestion that put the fresh-session choice - in any turn of the
// newest 8MB - read from the usage of the model call that made the ask; 0 when there is none. The Stop offer counts it
// as its own last offer, so a choice answered one typed turn back is not asked again until the carry grows past the
// re-offer step (audit 2026-10-11 SD11, session 5e550015: 'Continue in fresh session' answered, the next turn's close
// carrying the asked-for resume prompt was blocked and the re-ask denied by the user, 878.8k cache-read).
export function freshAskAnsweredCtx(): number { return freshAskAnswered().ctx; }
// The same newest answered fresh-session ask with `at`, the byte offset of the row that answered it (-1 when there is
// none): the Stop branch's post-cycle re-offer counts a choice made before the cycle's next typed turn as spent, and one
// made after it as standing (usage audit 2026-11-03 U13). Lines split on the newline byte, so an offset is a byte offset.
export function freshAskAnswered(): { ctx: number, at: number } {
  const none = { ctx: 0, at: -1 };
  try {
    const p = freshSessionState.payload.transcript_path;
    if (!p) return none;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 8 * 1024 * 1024);
    const buf = Buffer.alloc(size - start);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const rows: [number, number][] = [];
    for (let from = 0; from < buf.length;) {
      let nl = buf.indexOf(10, from);
      if (nl < 0) nl = buf.length;
      rows.push([from, nl]);
      from = nl + 1;
    }
    const answered = new Map();
    for (let i = rows.length - 1; i >= 0; i--) {
      const line = buf.toString('utf8', (rows[i] as [number, number])[0], (rows[i] as [number, number])[1]);
      // only an answer row or an ask row can matter: the idle prompt route reads this at every prompt past the wait
      // (review fix pass, run B, M4), so no other row is parsed
      if (!line.includes('tool_result') && !line.includes('AskUserQuestion')) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.message || !Array.isArray(o.message.content)) continue;
      const c = o.message.content;
      if (o.type === 'user') {
        for (const b of c) {
          if (answeredBlock(o, b) && !answered.has(b.tool_use_id)) answered.set(b.tool_use_id, start + (rows[i] as [number, number])[0]);
        }
        continue;
      }
      if (o.type !== 'assistant') continue;
      const hit = c.find((b: Block) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && answered.has(b.id) && isFreshAsk(b.input));
      if (!hit) continue;
      const u = o.message.usage || {};
      return { ctx: (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0), at: answered.get(hit.id) };
    }
    return none;
  } catch {
    return none;
  }
}
// Was any ask answered (or declined) in the transcript past byte `from` - the size an offer recorded? Only an ask's own
// tool_result counts - the answer wordings opening it - never the same words inside a file a Read or a shell call printed,
// and never an ask the idle timeout closed (audit 2026-10-20, the hooks track's minor list; ruling S3).
const ANSWERED_OR_DECLINED_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/i;
export function askAnsweredSince(from: number): boolean {
  for (const line of transcriptText(from, 8 * 1024 * 1024).split('\n')) {
    if (!line.includes('tool_result')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.type !== 'user' || !o.message || !Array.isArray(o.message.content)) continue;
    if (o.message.content.some((b: Block) => answeredBlock(o, b, ANSWERED_OR_DECLINED_RE))) return true;
  }
  return false;
}
// ---- the last offer each route made (usage audit 2026-11-03 U13) -------------------------------------------------------
// How far the carry must grow before an offer is made again - 150k -> 225k -> 337k: an escalation that tracks the cost
// growing rather than the ask count (guard-stop-contract.js lastBlockCtx).
export const REOFFER_GROWTH = 1.5;
// The Stop branch's record of the carry it last blocked at. The tick hold reads it too: an offer made at a close is spent
// for the tick after it, and a tick hold the Stop has offered over since is released.
export function stopOfferFile(p: Payload = freshSessionState.payload): string {
  const key = String((p && p.transcript_path) || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-fresh-${key}.blocked`;
}
export function stopOfferCtx(p: Payload = freshSessionState.payload): number {
  try { return parseInt(fs.readFileSync(stopOfferFile(p), 'utf8'), 10) || 0; } catch { return 0; }
}
