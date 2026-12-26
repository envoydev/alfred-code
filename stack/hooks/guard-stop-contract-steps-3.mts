// guard-stop-contract-steps-3.mts - the closing message and its context, what the turn showed, a run's close with its parked acts, the hook's log and the seal of a grader's report.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AssistantRow, ParkedState, Payload, Usage } from './guard-stop-contract-types.mts';
import { heldMarkTime, listedAct, messageOf, parkedClear, readTail } from './guard-stop-contract-io.mts';
import { DEFER_ANSWER_RE } from './guard-stop-contract-closes-constants.mts';
import { closeLabel } from './guard-stop-contract-credentials.mts';
import { PARKED_LEAD, PARKED_TAIL, RUN_CLOSE_PAIRS } from './guard-stop-contract-credentials-constants.mts';
import { WHOLE_ANSWER } from './guard-stop-contract-pending-constants.mts';
import { isTypedTurn, resultText, rowText } from './guard-stop-contract-rows.mts';
import { ANSWER_RESULT_RE, STOP_FEEDBACK_RE } from './guard-stop-contract-rows-constants.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { actNamed, closeRead, emptyValue, leftForYouOf, leftIsOwn } from './guard-stop-contract-left.mts';
import { isRunStamp } from './guard-stop-contract-prompts.mts';
import { loadPrelude, logDir, projectRoot } from './guard-stop-contract-state.mts';
import { ledgerRow } from './guard-stop-contract-ledger.mts';
import { progressOf } from './guard-stop-contract-flow.mts';
import { READ_BYTES } from './guard-stop-contract-turn-constants.mts';
import { walkBack } from './guard-stop-contract-transcript.mts';
const require = createRequire(import.meta.url);

// --- read the transcript tail (last ~512KB) and pull the last assistant message ---
// A last row bigger than the window (a huge Write input) leaves only a partial line, so an empty
// read retries once over 8MB rather than reporting no message.
export function lastAssistantMessage(ctx: StopContractContext, tail: number = READ_BYTES.closing): AssistantRow | null {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return null;
    const { text, start } = readTail(p, tail);
    const lines = text.split('\n');
    let last = null;
    // The context figure comes from the last REAL model call: a `<synthetic>` row (an interrupt, an
    // API error) carries zero usage and would read a hot session as empty.
    let contextUsage: Usage | null = null;
    for (const line of lines) {
      // A compaction boundary drops the context read so far: the usage above it is the pre-compaction context
      // (audit 2026-10-10 C08) - unknown until the next real model call lands.
      if (line.includes('"compact_boundary"') && /"subtype"\s*:\s*"compact_boundary"/.test(line)) { contextUsage = null; continue; }
      if (!line.includes('"assistant"')) continue;
      try {
        const o = JSON.parse(line);
        if (o.type !== 'assistant' || !o.message || !Array.isArray(o.message.content)) continue;
        if (o.message.usage && o.message.model !== '<synthetic>') contextUsage = o.message.usage;
        // One logical assistant turn is written as SEVERAL jsonl lines sharing one message.id
        // (a thinking line, then the text line). Taking the last line as the whole message made
        // the hook read an empty-text or tool_use-only fragment and pass silently - measured: 6
        // sessions where an offline replay of this same hook blocks the turn the live run let
        // through, stalls of 15-74 minutes. Merge every line carrying the same id.
        const id = o.message.id;
        if (last && id && last.message.id === id) {
          last.message.content = last.message.content.concat(o.message.content);
          if (o.message.usage) last.message.usage = o.message.usage;
        } else {
          last = { ...o, message: { ...o.message, content: o.message.content.slice() } };
        }
      } catch { /* partial first line of the tail window - skip */ }
    }
    if (!last) return start > 0 && tail < READ_BYTES.wide ? lastAssistantMessage(ctx, READ_BYTES.wide) : null;
    last.contextUsage = contextUsage;
    return last;
  } catch (err) {
    breadcrumb(ctx, `transcript read failed: ${err && messageOf(err)}`);
    return null;
  }
}

// The tokens the session's last real model call carried; 0 where the transcript shows none.
export function currentCarry(ctx: StopContractContext): number {
  const usage = lastAssistantMessage(ctx)?.contextUsage;
  return usage ? (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.input_tokens || 0) : 0;
}

// The assistant's chat text since the user's last typed turn - what the user could read before an ask lands.
export function shownSinceTyped(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => {
      const texts: string[] = [];
      return (o) => {
        if (!o || !o.message) return undefined;
        if (o.type === 'assistant') { const c = o.message.content; if (Array.isArray(c)) for (const b of c) if (b && b.type === 'text' && b.text) texts.push(b.text); return undefined; }
        if (o.type === 'user' && isTypedTurn(o) && !STOP_FEEDBACK_RE.test(rowText(o))) return texts.join('\n');
        return undefined;
      };
    }, null);
  } catch { return null; }
}

export function deferAnsweredThisTurn(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && DEFER_ANSWER_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !STOP_FEEDBACK_RE.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}

// A solve-task stop prints its fields at every stop, so a `Progress:` short of its total is a stop mid-run, never the close
// (review 2026-11-27, findings 1 and 3) - unless its 'Left for you' names what waits for the user. At any progress, and with
// none, a 'Left for you' that names the run's own next step is no close.
export function closesRun(ctx: StopContractContext, text: unknown) {
  const t = closeRead(text);
  const progress = progressOf(ctx, t);
  const left = leftForYouOf(t);
  if (leftIsOwn(left)) return false;
  if (progress && progress.n < progress.m && emptyValue(left)) return false;
  return RUN_CLOSE_PAIRS.some((pair) => pair.every((name) => closeLabel(name).test(t)));
}

// A run marker counts only while this session's AUTO stamp is live: a marker left by a run whose stamp lapsed hides nothing.
const runLive = (ctx: StopContractContext, input: Payload) => {
  const marker = ctx.runMarkerOf(input);
  if (!marker || !fs.existsSync(marker)) return false;
  return isRunStamp(ctx.stampOf(input));
};

export function parkedState(ctx: StopContractContext, input: Payload, text: unknown): ParkedState {
  const none: ParkedState = { acts: false, unnamed: [] };
  try {
    if (input.agent_id) return none;
    if (runLive(ctx, input) && !closesRun(ctx, text)) return none;
    const rows = loadPrelude().parkedRows(input);
    const body = String(text || '');
    const list = leftForYouOf(body);
    const acts = rows.map(listedAct);
    return { acts: rows.length > 0, unnamed: rows.filter((_row, i) => { const act = acts[i] ?? ''; return !actNamed(body, list, act, acts.filter((a) => a !== act)); }) };
  } catch { return none; }
}

// The text that asks the close for its unnamed parked acts, one `- <act> (<guard>)` line each, and the mark that the hold asked
// for them; '' where nothing is owed.
export function parkedHoldText(ctx: StopContractContext, input: Payload, text: unknown): string {
  const { unnamed } = parkedState(ctx, input, text);
  if (!unnamed.length) return '';
  try { const mark = loadPrelude().parkedHeldFile(input); if (mark) fs.writeFileSync(mark, new Date().toISOString()); } catch { /* no mark: the held pass compares the text again */ }
  // One line for each act and guard: a retry of one act parks it again under a new tool call, and the list kept both rows.
  const lines = [...new Set(unnamed.map((row) => `- ${listedAct(row)} (${row.guard || 'guard'})`))];
  return `${PARKED_LEAD}\n${lines.join('\n')}\n${WHOLE_ANSWER} ${PARKED_TAIL}`;
}

// The held pass: this cycle's hold asked for the list (its mark stands), or the text names every act. A mark clears the rows that
// were listed when it was written; a row parked after it, a stale mark included, stays.
export function parkedOnHeldPass(ctx: StopContractContext, input: Payload, text: unknown) {
  if (input.agent_id) return;
  try {
    const mark = loadPrelude().parkedHeldFile(input);
    if (mark && fs.existsSync(mark)) return parkedClear(input, heldMarkTime(mark));
  } catch { return; }
  const state = parkedState(ctx, input, text);
  if (state.acts && !state.unnamed.length) parkedClear(input);
}

// Removes this session's run marker when `text` is a run close under its live AUTO stamp; true once the marker is gone.
export function endRunOnClose(ctx: StopContractContext, input: Payload, text: unknown) {
  if (input.agent_id || !closesRun(ctx, text)) return false;
  if (!isRunStamp(ctx.stampOf(input))) return false;
  const marker = ctx.runMarkerOf(input);
  if (!marker || !fs.existsSync(marker)) return false;
  try { fs.rmSync(marker, { force: true }); } catch { /* a marker that will not go keeps the hold and its cap */ }
  if (fs.existsSync(marker)) return false;
  ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-run-closed', detail: { marker },
    reason: 'auto-run: the run printed its close - the hook removed its marker; auto-run stays on until /alfred-code:mode:auto-run off' });
  return true;
}

export function countAutoContinue(ctx: StopContractContext, session: unknown, markerMtimeMs: unknown) {
  const file = ctx.autoCountFile(ctx.payload);
  const key = `${session}@${markerMtimeMs}`;
  let n = 0;
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o && o.stamp === key && Number.isInteger(o.count) && o.count > 0) n = o.count; } catch { /* absent or torn: 0 */ }
  try { fs.writeFileSync(file, JSON.stringify({ stamp: key, count: n + 1 })); } catch { return 0; }
  return n + 1;
}

// The matched text is the model's own prose, and a close can quote a credential - the ledger row and the breadcrumb are files on
// disk, so a value in them is a second copy of the exposure. Redacted first, as is every ledger row that copies ask or answer
// text (the auto-run answer, reAskDeny).
export const redactShapes = (ctx: StopContractContext, text: unknown) => String(text == null ? '' : text).replace(new RegExp(ctx.SECRET_SHAPE.source, 'g'), '<redacted>');

// Names the BRANCH that fired and the substring that matched it, in the ledger row AND in the breadcrumb: the row alone carries
// the denial's first line, which is the same text for every turn one branch denies, so a block could not be reconstructed. A block
// that cannot be explained cannot be tuned, and an untunable gate is the one the model learns to work around.
export function blockDetail(ctx: StopContractContext, branch: string, matched: unknown) {
  const detail = { branch, matched: redactShapes(ctx, matched).slice(0, 120) };
  global.BLOCK_DETAIL = detail;
  breadcrumb(ctx, `block ${branch}: ${detail.matched}`);
}

// A silent fail-open is indistinguishable from a clean turn, which is how misses stayed invisible across 74 audited bundles. Every
// path that declines to judge says so.
export function breadcrumb(ctx: StopContractContext, why: string) {
  try {
    fs.appendFileSync(`${logDir(ctx)}/guard-stop-contract.log`, `${new Date().toISOString()} ${why}\n`);
  } catch { /* never let logging break the gate */ }
}

// --- the output-scoring's seal (mode-output-scoring, spec 5.11) ------------------------------------------
// The grader's report names its score file on one of its first three non-empty lines (a line or two of preface is how a seat
// opens; sc-10), and this hook writes it, sealed: `seal: sha256 <hex of the report>` then the report as delivered, so a card the
// author typed or edited never grades (sealOf in the skill's scorecard-grade.mts, the same hash). Only into this session's scoring
// folder - both sides realpathed, so macOS's /var reads as /private/var and a symlinked parent leads nowhere - only a `.score.md`,
// and only one that does not exist yet (`wx`: a second delivery, the hand-back then SubagentStop, never rewrites the first). Never
// decides; one probe row either way.
export function sealScorecard(ctx: StopContractContext, message: unknown) {
  if (!/(?:^|:)output-scoring$/.test(String(ctx.payload.agent_type || '')) || ctx.partOff('guard-stop-contract', 'scoring')) return;
  let file: string | null = null;
  let written = false;
  try {
    const pre = loadPrelude();
    const text = String(message == null ? '' : message);
    const head = text.split('\n').filter((l) => l.trim()).slice(0, 3).map((l) => /^score-file:\s*(\S.*?)\s*$/.exec(l.replace(/[*`]/g, '').trim())).find(Boolean);
    if (head) {
      const root = projectRoot(ctx);
      file = path.resolve(root, (head[1] ?? '').replace(/\\/g, '/'));
      const folder = fs.realpathSync.native(path.join((require('./layout.mts') as typeof import('./layout.mts')).statePath(root, 'sessions', 'scoring'), pre.safeSession(ctx.payload.session_id)));
      const parent = fs.realpathSync.native(path.dirname(file));
      if ((parent + path.sep).startsWith(folder + path.sep) && file.endsWith('.score.md')) {
        const hash = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
        fs.writeFileSync(path.join(parent, path.basename(file)), `seal: sha256 ${hash}\n${text}`, { flag: 'wx' });
        written = true;
      }
    }
  } catch { /* a folder that is not there, a file that already is: nothing written */ }
  ledgerRow(ctx, { tool: ctx.payload.tool_name || '', mode: 'probe', kind: 'scoring-seal', reason: `probe: the output-scoring's report ${written ? 'sealed' : 'not sealed'}`, detail: { file, written } });
}
