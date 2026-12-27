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
import { PARKED_LEAD, PARKED_NAME_CHARS, PARKED_TAIL, RUN_CLOSE_PAIRS } from './guard-stop-contract-credentials-constants.mts';
import { PARKED_TAIL_PRESENT, WHOLE_ANSWER } from './guard-stop-contract-pending-constants.mts';
import { isTypedTurn, resultText, rowText } from './guard-stop-contract-rows.mts';
import { ANSWER_RESULT_RE, CLASSIFIER_DENIAL_KIND, CLASSIFIER_DENIAL_RE, CLASSIFIER_TAIL_BYTES, STOP_FEEDBACK_RE } from './guard-stop-contract-rows-constants.mts';
import type { DoneRow } from './away-acts-types.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { actNamed, closeRead, emptyValue, leftForYouOf, leftIsOwn, plainAct } from './guard-stop-contract-left.mts';
import { isRunStamp } from './guard-stop-contract-prompts.mts';
import { loadPrelude, logDir, projectRoot } from './guard-stop-contract-state.mts';
import { ledgerRow, stoppedCalls } from './guard-stop-contract-ledger.mts';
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

// The away judge's files come through require: an install that lacks them, or holds a broken one, still asks for the parked list.
const awayLog = () => require('./away-acts-log.mts') as typeof import('./away-acts-log.mts');
const awayWords = () => require('./away-acts-constants.mts') as typeof import('./away-acts-constants.mts');

const doneLabel = () => closeLabel(awayWords().DONE_LEAD.slice(0, -1));
// A done row as the list prints its act.
const doneAct = (row: DoneRow) => listedAct(row as unknown as Record<string, unknown>);
// A close in two: the lines of its done list, and the rest. `acts` are the done acts, as listed.
function doneSplit(body: string, acts: string[]): { list: string[]; rest: string[] } {
  const label = doneLabel();
  const { CLOSE_LABEL_RE, DONE_ITEM_RE, ITEM_MARK_RE } = awayWords();
  const item = (line: string) => DONE_ITEM_RE.test(line) && (!CLOSE_LABEL_RE.test(line) || acts.some((act) => line.replace(ITEM_MARK_RE, '').startsWith(act)));
  const list: string[] = [];
  const rest: string[] = [];
  let inList = false;
  for (const line of body.split('\n')) {
    inList = label.test(line) || (inList && item(line));
    (inList ? list : rest).push(line);
  }
  return { list, rest };
}
// Whether `line` is a cut of `act`: from where the act starts in it, the two agree for PARKED_NAME_CHARS characters or more, and there
// the line ends or shows a cut mark. A line that goes on differently is another act's.
function cutOf(line: string, act: string): boolean {
  const whole = plainAct(act);
  const text = plainAct(line);
  const at = text.indexOf(whole.slice(0, PARKED_NAME_CHARS));
  if (whole.length <= PARKED_NAME_CHARS || at < 0) return false;
  const tail = text.slice(at);
  return [...tail.matchAll(awayWords().CUT_MARK_RE)].map((mark) => mark.index).concat(tail.length).some((end) => {
    const kept = tail.slice(0, end).trimEnd();
    return kept.length >= PARKED_NAME_CHARS && whole.startsWith(kept);
  });
}
// The done acts the list names. A line names the longest act it holds whole, as printed first, so an act whose text opens another's is
// not named by the other's line. A line that holds none whole names the act it is a cut of, only where one act fits.
function namedDone(body: string, acts: string[]): Set<string> {
  const named = new Set<string>();
  const longest = [...new Set(acts)].sort((a, b) => b.length - a.length);
  for (const line of doneSplit(body, acts).list) {
    const plain = plainAct(line);
    const whole = longest.find((act) => line.includes(act)) ?? longest.find((act) => plain.includes(plainAct(act)));
    const fits = whole === undefined ? longest.filter((act) => cutOf(line, act)) : [whole];
    if (fits.length === 1) named.add(fits[0] as string);
  }
  return named;
}
// Drops the done rows whose act this close names, up to `untilMs` where a hold mark gives one. Every other row stays.
function clearNamedDone(input: Payload, text: string, untilMs?: number): void {
  try {
    const acts = awayLog().doneRows(input, process.env).map(doneAct);
    if (!acts.length) return;
    const named = namedDone(text, acts);
    if (named.size) awayLog().clearDone(input, process.env, undefined, (row) => !named.has(listedAct(row)) || (untilMs !== undefined && Date.parse(String(row.ts)) > untilMs));
  } catch { /* the rows are asked for again */ }
}

// Which of these calls never ran: the auto mode classifier denied it, or the user said No at its prompt. Read from the tail
// classifierDeniedThisTurn reads; a transcript that cannot be read names none.
function refusedCalls(file: unknown, ids: Set<string>): Set<string> {
  const refused = new Set<string>();
  try {
    if (!ids.size || typeof file !== 'string' || !file) return refused;
    const prelude = loadPrelude();
    for (const line of readTail(file, CLASSIFIER_TAIL_BYTES).text.split('\n')) {
      if (!line.includes('tool_result')) continue;
      try {
        const row = JSON.parse(line);
        if (row.type !== 'user' || !Array.isArray(row.message?.content)) continue;
        for (const block of row.message.content) {
          if (!block || block.type !== 'tool_result' || block.is_error !== true || !ids.has(block.tool_use_id)) continue;
          const body = resultText(block);
          if (row.toolDenialKind === CLASSIFIER_DENIAL_KIND || CLASSIFIER_DENIAL_RE.test(body) || prelude.declinedByUser({ found: true, isError: true, text: body })) refused.add(block.tool_use_id);
        }
      } catch { /* a torn or cut line */ }
    }
  } catch { /* the other sources say */ }
  return refused;
}

// The acts the close may name as done: what the judge passed, less each one that a later guard parked or blocked, that Claude Code's own
// check or the user stopped, one row for each call and for each listed act, with the calls it stands for. A pass is written before the
// act runs, so the file alone would name acts that never ran.
export function doneActs(ctx: StopContractContext, input: Payload): Array<DoneRow & { times: number }> {
  try {
    if (input.agent_id) return [];
    const rows = awayLog().doneRows(input, process.env);
    if (!rows.length) return [];
    const { AWAY_HOOK } = awayWords();
    const parked = loadPrelude().parkedRows(input);
    const parkedIds = new Set(parked.map((row) => String(row.tool_use_id || '')).filter(Boolean));
    const stopped = stoppedCalls(ctx);
    const refused = refusedCalls(input.transcript_path, new Set(rows.map((row) => row.tool_use_id).filter(Boolean)));
    const parkedSince = (row: DoneRow, from: (guard: unknown, id: unknown) => boolean) =>
      parked.some((p) => p.act === row.act && from(p.guard, p.tool_use_id) && Date.parse(String(p.ts)) >= Date.parse(row.ts));
    const never = (row: DoneRow) => {
      const id = row.tool_use_id;
      // Claude Code sends permission-park's event after every guard has passed the call, so its pass is the last word.
      if (!id) return row.guard !== AWAY_HOOK && parkedSince(row, () => true);
      return parkedIds.has(id) || stopped.has(id) || refused.has(id) || parkedSince(row, (guard, other) => guard === AWAY_HOOK && !other);
    };
    const calls = new Set<string>();
    const byAct = new Map<string, { row: DoneRow; times: number }>();
    for (const row of rows) {
      if (never(row) || (row.tool_use_id && calls.has(row.tool_use_id))) continue;
      const act = doneAct(row);
      const held = byAct.get(act);
      // A row with no id may be a second guard's pass of one call, so it adds no count.
      if (row.tool_use_id) calls.add(row.tool_use_id);
      if (!held) byAct.set(act, { row, times: 1 });
      else if (row.tool_use_id && held.row.tool_use_id) held.times += 1;
    }
    return [...byAct.values()].map(({ row, times }) => ({ ...row, times }));
  } catch { return []; }
}

export function parkedState(ctx: StopContractContext, input: Payload, text: unknown): ParkedState {
  const none: ParkedState = { acts: false, unnamed: [] };
  try {
    if (input.agent_id) return none;
    if (runLive(ctx, input) && !closesRun(ctx, text)) return none;
    const rows = loadPrelude().parkedRows(input);
    let body = String(text || '');
    try { body = doneSplit(body, awayLog().doneRows(input, process.env).map(doneAct)).rest.join('\n'); } catch { /* no away module: the whole close */ }
    const list = leftForYouOf(body);
    const acts = rows.map(listedAct);
    return { acts: rows.length > 0 || doneActs(ctx, input).length > 0, unnamed: rows.filter((_row, i) => { const act = acts[i] ?? ''; return !actNamed(body, list, act, acts.filter((a) => a !== act)); }) };
  } catch { return none; }
}

// One line for each act and guard: a retry of one act parks it again under a new tool call, and the list kept both rows.
const listLines = (rows: Array<Record<string, unknown>>) => [...new Set(rows.map((row) => `- ${listedAct(row)} (${row.guard || 'guard'})`))];

// What the parked list asks under a typed `present`, else today's.
function parkedTail(input: Payload): string {
  try { return loadPrelude().presenceOf(input) === 'present' ? PARKED_TAIL_PRESENT : PARKED_TAIL; } catch { return PARKED_TAIL; }
}

// The done acts the close still owes, '' where its list names each.
function donePart(ctx: StopContractContext, input: Payload, text: string): string {
  try {
    const rows = doneActs(ctx, input);
    if (!rows.length) return '';
    const named = namedDone(text, rows.map(doneAct));
    const lines = rows.filter((row) => !named.has(doneAct(row)))
      .map((row) => `- ${doneAct(row)} (${row.guard || 'guard'})${row.times > 1 ? ` - ${row.times} times` : ''}`);
    if (!lines.length) return '';
    const { DONE_CHARS_MAX, DONE_LEAD, DONE_LINES_MAX } = awayWords();
    // As many lines as both caps take, so a cut of the hook's output never hides a listed line.
    let fit = 0;
    for (let size = -1; fit < Math.min(lines.length, DONE_LINES_MAX); fit += 1) {
      size += 1 + (lines[fit] as string).length;
      if (size > DONE_CHARS_MAX) break;
    }
    const shown = fit < lines.length ? [...lines.slice(0, fit), `- and ${lines.length - fit} more`] : lines;
    return `Print this list in the close, word for word:\n${DONE_LEAD}\n${shown.join('\n')}`;
  } catch { return ''; }
}

// How to be asked again, where the user typed `away` and the close does not say it yet.
function wayOutPart(input: Payload, text: string): string {
  try {
    const { WAY_OUT, WAY_OUT_SAID_RE } = awayWords();
    return loadPrelude().typedPresence(input) === 'away' && !WAY_OUT_SAID_RE.test(text) ? `Add this line to the close: ${WAY_OUT}` : '';
  } catch { return ''; }
}

// The text that asks the close for its unnamed parked acts and for the acts done alone, one `- <act> (<guard>)` line each, and the
// mark that the hold asked for them; '' where nothing is owed.
export function parkedHoldText(ctx: StopContractContext, input: Payload, text: unknown): string {
  const { acts, unnamed } = parkedState(ctx, input, text);
  if (!acts) return '';
  const body = String(text || '');
  // Once in every text: before the parked list's tail, else on a line of its own over the done list. The space after it is what the
  // exit wrapper cuts where another hold already asks for the whole answer.
  const whole = `${WHOLE_ANSWER} `;
  const parked = unnamed.length ? `${PARKED_LEAD}\n${listLines(unnamed).join('\n')}\n${whole}${parkedTail(input)}` : '';
  const done = donePart(ctx, input, body);
  clearNamedDone(input, body);
  if (!parked && !done) return '';
  try { const mark = loadPrelude().parkedHeldFile(input); if (mark) fs.writeFileSync(mark, new Date().toISOString()); } catch { /* no mark: the held pass compares the text again */ }
  return [parked, parked || !done ? done : `${whole}\n${done}`, wayOutPart(input, body)].filter(Boolean).join('\n');
}

// The held pass: this cycle's hold asked for the lists (its mark stands), or the text names every parked act. A mark clears the parked
// rows that were listed when it was written; a row written after it, a stale mark included, stays. A done row goes only once named.
export function parkedOnHeldPass(ctx: StopContractContext, input: Payload, text: unknown) {
  if (input.agent_id) return;
  try {
    const mark = loadPrelude().parkedHeldFile(input);
    if (mark && fs.existsSync(mark)) {
      const at = heldMarkTime(mark);
      clearNamedDone(input, String(text || ''), at);
      return parkedClear(input, at);
    }
  } catch { return; }
  const state = parkedState(ctx, input, text);
  if (!state.acts) return;
  clearNamedDone(input, String(text || ''));
  if (!state.unnamed.length) parkedClear(input);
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
