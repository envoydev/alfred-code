// guard-stop-contract-steps-3.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AskQuestion, AssistantRow, Exposure, ParkedState, Payload, ScanInto, ScanState, Subject, Usage } from './guard-stop-contract-types.mts';
import { messageOf, readTail } from './guard-stop-contract-io.mts';
import { ASKED_HEAD_RE, ASK_ABOVE_RE, ASK_ROW_STEP_MS, ASK_ROW_WAIT_MS, DEFER_ANSWER_RE, POINTER_VERB_RE, QUOTED_RE, SHOWN_MIN, SUBJECT_NOUN, approvalSubject, clauseStart, stemOf } from './guard-stop-contract-closes.mts';
import { ANY_ANSWER_RE, PARKED_LEAD, PARKED_NAME_CHARS, PARKED_PATH_CHARS, PARKED_TAIL, PARKED_WORD_CHARS, FENCE_RE, FENCE_SHOWN_RE, ROTATE_ANSWER_RE, RUNS_PATH_RE, RUN_CLOSE_PAIRS, SCAN_COLD_BYTES, closeLabel, heldMarkTime, isRotateBlock, listedAct, parkedClear, requestRecord, visibleRow } from './guard-stop-contract-credentials.mts';
import { ANSWER_RESULT_RE, LEFT_EMPTY_RE, LEFT_MARKS_RE, WHOLE_ANSWER, isTypedTurn, resultText, rowText, typedWords } from './guard-stop-contract-patterns.mts';
import { namesOwnStep } from './guard-stop-contract-stop-2.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { DECISION_OFFER_RE } from './guard-stop-contract-runs.mts';
import { walkBack, progressOf } from './guard-stop-contract-steps-2.mts';
import { hookBlocksFile, ledgerRow } from './guard-stop-contract-steps-1.mts';
const require = createRequire(import.meta.url);

// --- read the transcript tail (last ~512KB) and pull the last assistant message ---
// A last row bigger than the window (a huge Write input) leaves only a partial line, so an empty
// read retries once over 8MB rather than reporting no message.
export function lastAssistantMessage(ctx: StopContractContext, tail = 512 * 1024): AssistantRow | null {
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
    if (!last) return start > 0 && tail < 8 * 1024 * 1024 ? lastAssistantMessage(ctx, 8 * 1024 * 1024) : null;
    last.contextUsage = contextUsage;
    return last;
  } catch (err) {
    breadcrumb(ctx, `transcript read failed: ${err && messageOf(err)}`);
    return null;
  }
}

// The assistant's chat text since the user's last typed turn - what the user could read before an ask lands.
export function shownSinceTyped(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => {
      const texts: string[] = [];
      return (o) => {
        if (!o || !o.message) return undefined;
        if (o.type === 'assistant') { const c = o.message.content; if (Array.isArray(c)) for (const b of c) if (b && b.type === 'text' && b.text) texts.push(b.text); return undefined; }
        if (o.type === 'user' && isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return texts.join('\n');
        return undefined;
      };
    }, null);
  } catch { return null; }
}

// A question pointing at something 'above' needs the chat to show it (U04, 5e550111): the thing named right before the
// pointer, when it is one the list knows, else only the length. The resume-block pointer is check 14's.
function pointerSubject(ctx: StopContractContext, t: unknown): Subject | null {
  const s = String(t).replace(ASK_ABOVE_RE, (x) => ' '.repeat(x.length));
  for (const m of s.matchAll(new RegExp(ctx.POINTER_ABOVE_RE.source, 'gi'))) {
    const at = m.index + m[0].toLowerCase().lastIndexOf('above');
    const head = /([\w-]+)$/.exec(s.slice(0, at).replace(POINTER_VERB_RE, '').trimEnd());
    if (head && ASKED_HEAD_RE.test(head[1] ?? '')) continue;
    return { noun: head && new RegExp(`^(?:${SUBJECT_NOUN})$`, 'i').test(head[1] ?? '') ? (head[1] ?? null) : null, pointer: true, at };
  }
  return null;
}

// Read on the QUESTION only: an 'Approve' option label is the solve-task approval stop, whose own contract prints the
// audited plan before it (and whose receipts are notes). A quote of three words or more that is no option's label and no
// pointer is the subject shown in the ask itself (U04, 5e550126: the comment line quoted whole was denied as unseen).
// Known ceiling (U04, measured on 5e550146 and 5e550127): the transcript is written asynchronously and lags the message in
// flight (code.claude.com/docs/en/hooks, transcript_path), so text the SAME message prints before its ask may not be on
// disk here: a would-be denial waits up to ASK_ROW_WAIT_MS for the rows of the ask's own message and judges again at each
// (card item 10, a field session: three denials of shown approvals; W2.4); past that the denial says to re-send the ask unchanged, which the
// once-per-text marker passes.
export function approvalOverNothingShown(ctx: StopContractContext, questions: Array<AskQuestion | null>) {
  const raw = questions.map((q: AskQuestion | null) => String((q && q.question) || '')).join('\n');
  const labels = new Set(questions.flatMap((q: AskQuestion | null) => (q && Array.isArray(q.options) ? q.options : [])
    .map((o: { label?: unknown } | null) => String((o && o.label) || '').replace(/\s*\(Recommended\)/i, '').trim().toLowerCase())));
  const quotes = [...raw.matchAll(QUOTED_RE)];
  const text = quotes.reduce((s, m) => s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length), raw);
  const subject = approvalSubject(text) || pointerSubject(ctx, text);
  if (!subject) return null;
  const shows = (q: string) => { const s = q.replace(/^(?:```[^\n]*\n?|[`"“‘'])|(?:```|[`"”’'])$/g, '').trim(); return s.length >= 12 && s.split(/\s+/).length >= 3 && !/\b(?:above|below|shown|listed)\b/i.test(s) && !labels.has(s.toLowerCase()); };
  // Only a quote that IS the approval's object (the review of 2026-11-03: any code span anywhere passed 'Approve the plan?
  // Its last step is `git push`'): one inside the approval's own clause, or one its sentence only presents ('The line:
  // ...', at most three words beside it). Bounds are read on `text`, where every quote is blanked, so a stop inside one
  // splits nothing.
  const at = Number.isInteger(subject.at) ? subject.at : -1;
  const ownClause = (m: RegExpExecArray) => {
    if (at < 0) return false;
    const from = clauseStart(text, at, true);
    const stop = text.slice(at).search(/[.?!;:\n,(]|\s-\s/);
    return m.index >= from && m.index < (stop < 0 ? text.length : at + stop);
  };
  const presented = (m: RegExpExecArray) => {
    let from = 0;
    for (const x of text.slice(0, m.index).matchAll(/[.?!\n]/g)) from = x.index + 1;
    const stop = text.slice(m.index + m[0].length).search(/[.?!\n]/);
    const around = text.slice(from, stop < 0 ? text.length : m.index + m[0].length + stop);
    return around.split(/\s+/).filter((w) => /\w/.test(w)).length <= 3;
  };
  if (quotes.some((m) => shows(m[0]) && (ownClause(m) || presented(m)))) return null;
  const judge = (shown: string | null) => {
    if (shown === null) return null; // no typed turn to read back to: unknown, never a denial
    const verdict = { noun: subject.noun || null, shown: shown.trim().length, pointer: !!subject.pointer };
    if (verdict.shown < SHOWN_MIN) return verdict;
    return !subject.noun || new RegExp(`\\b${stemOf(subject.noun)}`, 'i').test(shown) ? null : verdict;
  };
  const verdict = judge(shownSinceTyped(ctx));
  // card item 10 (a field session), W2.4: the rows of the message carrying this ask may not be on disk yet - wait for them,
  // and judge again at each new one
  return verdict ? waitForOwnMessage(ctx, judge, verdict) : null;
}

// The rows of the ask's own message on disk, as a number that moves when one lands: those sharing the message id of the row
// holding the call's tool_use id, else (that row not written yet) the file size. -1 where there is no id or no file.
function ownMessageRows(ctx: StopContractContext): number {
  const p = ctx.payload.transcript_path;
  const id = typeof ctx.payload.tool_use_id === 'string' && ctx.payload.tool_use_id ? JSON.stringify(ctx.payload.tool_use_id) : '';
  if (!p || !id) return -1;
  try {
    const size = fs.statSync(p).size;
    const from = Math.max(0, size - 256 * 1024);
    const buf = Buffer.alloc(size - from);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    const own = lines.find((l) => l.includes(`"id":${id}`));
    let mid: unknown = null;
    try { mid = own ? (JSON.parse(own) as { message?: { id?: unknown } })?.message?.id : null; } catch { /* a cut or garbage row: the size moves instead */ }
    if (typeof mid !== 'string' || !mid) return own ? size : -2 - size;
    const tag = `"id":${JSON.stringify(mid)}`;
    return lines.filter((l) => l.includes(tag)).length;
  } catch { return -1; }
}

// A would-be denial waits up to ASK_ROW_WAIT_MS for the rows of the ask's own message (the transcript lags the message in
// flight), and judges again at each new one; the first pass ends the wait. Past the deadline, or where a wait or a read
// fails, the first verdict stands - never a looser one. A payload with no tool_use id has no message to wait for.
type BlindVerdict = { noun: string | null; shown: number; pointer: boolean };
function waitForOwnMessage(ctx: StopContractContext, judge: (shown: string | null) => BlindVerdict | null, first: BlindVerdict): BlindVerdict | null {
  let seen = ownMessageRows(ctx);
  if (seen === -1) return first;
  let verdict = first;
  for (const until = Date.now() + ASK_ROW_WAIT_MS; Date.now() < until;) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ASK_ROW_STEP_MS); } catch { return verdict; }
    const now = ownMessageRows(ctx);
    if (now === -1 || now === seen) continue;
    seen = now;
    const shown = shownSinceTyped(ctx);
    if (shown === null) continue; // a failed re-read decides nothing: the verdict stands
    const next = judge(shown);
    if (next === null) return null;
    verdict = next;
  }
  return verdict;
}

export function deferAnsweredThisTurn(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && DEFER_ANSWER_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}

function scanStateFile(ctx: StopContractContext, p: string) {
  const sid = String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80);
  const tag = crypto.createHash('sha1').update(p).digest('hex').slice(0, 8);
  return path.join(ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-stop-scan-${sid}-${tag}.json`);
}

// One row's effect on the four positions: a rotate-ask block, an answer after one (or naming rotation), a shape.
function scanRow(ctx: StopContractContext, line: string, n: number, into: ScanInto) {
  if (requestRecord(line)) return;
  if (isRotateBlock(line)) into.block = n;
  if (ROTATE_ANSWER_RE.test(line) || (into.block >= 0 && ANY_ANSWER_RE.test(line))) into.answer = n;
  if (!ctx.SECRET_SHAPE.test(line)) return;
  const seen = visibleRow(line);
  if (!exposedShape(ctx, seen)) return;
  into.any = n;
  // USER-role rows: both the tool_results the model's own reads returned, and the user's own typed or pasted text. The
  // assistant's own text is judged separately, by ROTATE_RE.
  if (seen.includes('"tool_result"') || /"type"\s*:\s*"user"/.test(seen)) into.user = { at: n, key: crypto.createHash('sha1').update(line).digest('hex').slice(0, 16), id: (/"tool_use_id"\s*:\s*"([\w-]{1,128})"/.exec(line) || [])[1] || null };
}

const parsesRow = (line: string): boolean => { try { const row: unknown = JSON.parse(line); return !!row && typeof row === 'object'; } catch { return false; } };

// 'Nothing found' and 'cannot be read' give the same positions, so the result says how far to trust them: `read` - the
// whole file was scanned from byte 0, this run or before, and held a row; `seen` - a shape was in it at any scan, one a
// shortened or replaced file no longer holds included.
export function credentialScan(ctx: StopContractContext): ScanInto & { read: boolean, seen: boolean } {
  if (ctx.SCAN) return ctx.SCAN;
  const empty: ScanInto = { user: null, any: -1, block: -1, answer: -1 };
  const p = ctx.payload.transcript_path;
  if (!p) return (ctx.SCAN = { ...empty, read: false, seen: false });
  let seen = false;
  try {
    const st = fs.statSync(p);
    const file = scanStateFile(ctx, p);
    const bytes = (from: number, to: number) => {
      const b = Buffer.alloc(to - from);
      const fd = fs.openSync(p, 'r');
      try { if (fs.readSync(fd, b, 0, b.length, from) !== b.length) throw new Error('the transcript was read in part'); } finally { fs.closeSync(fd); }
      return b;
    };
    // the last bytes before the read point: a file rewritten in place and longer no longer holds them there
    const tailAt = (end: number) => bytes(Math.max(0, end - 64), end).toString('base64');
    let state: ScanState | null = null;
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'));
      seen = !!o && o.path === p && (o.seen === true || o.any >= 0);
      if (o && o.v === 3 && o.path === p && o.ino === st.ino && Number.isInteger(o.scanned) && o.scanned <= st.size && Number.isInteger(o.lines) && o.tail === tailAt(o.scanned)) state = o;
    } catch { /* absent or torn: a cold scan */ }
    if (!state) {
      const from = Math.max(0, st.size - SCAN_COLD_BYTES);
      state = { v: 3, path: p, ino: st.ino, scanned: from, tail: '', lines: 0, whole: from === 0, parsed: false, seen, ...empty };
    }
    const buf = bytes(state.scanned, st.size);
    const cut = buf.lastIndexOf(10) + 1;
    const done = cut ? buf.toString('utf8', 0, cut).split('\n') : [];
    done.pop();   // the empty string after the last newline
    done.forEach((line, i) => scanRow(ctx, line, state.lines + i, state));
    state.parsed ||= done.some(parsesRow);
    state.seen ||= state.any >= 0;
    state.lines += done.length;
    state.scanned += cut;
    state.tail = tailAt(state.scanned);
    try { const tmp = `${file}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, file); } catch { /* the next run scans cold */ }
    const result = { user: state.user, any: state.any, block: state.block, answer: state.answer, read: state.whole && state.parsed, seen: state.seen };
    if (cut < buf.length) scanRow(ctx, buf.toString('utf8', cut), state.lines, result);
    result.seen ||= result.any >= 0;
    return (ctx.SCAN = result);
  } catch {
    return (ctx.SCAN = { ...empty, read: false, seen });
  }
}

// The newest row that put a credential shape in front of the model, as `{ at, key, id }`, or null. A token inside a link that
// states an hour of life or less (hook-prelude.mts shortLivedLinks - a Jira media `?token=`, an S3 presigned URL) is that
// link's own capability and expires by itself, so it is blanked before the shape test: rotating it is no answer to anything.
const exposedShape = (ctx: StopContractContext, row: string) => ctx.SECRET_SHAPE.test(ctx.withoutShortLived(row));

export const secretExposure = (ctx: StopContractContext) => credentialScan(ctx).user;

export const secretInSession = (ctx: StopContractContext) => secretExposure(ctx) !== null;

// The CONSENT to a value being in this transcript is the secret guard's own ask (swap 1, ruling 10): its hook-blocks
// row with `decision: 'ask'` (an older release wrote `mode: 'ask'`) and the exposure's call id says the host was asked about that Read, and the tool result in the
// transcript says the user allowed it - such a shape is not re-asked for rotation every turn. The ledger is a file the
// model can write: a forged row skips one rotation ask and nothing more. No receipt is read any more.
export function askedExposure(ctx: StopContractContext, row: Exposure | null | undefined) {
  if (!row || !row.id) return false;
  const askedId = row.id;
  try {
    const rows = fs.readFileSync(hookBlocksFile(ctx), 'utf8').split('\n');
    return rows.some((line) => {
      if (!line.includes(askedId)) return false;
      try { const r = JSON.parse(line); return r.hook === 'guard-secret-value.js' && r.tool === 'Read' && (r.decision === 'ask' || r.mode === 'ask') && r.tool_use_id === askedId; } catch { return false; }
    });
  } catch {
    return false; // no ledger - no consent recorded
  }
}

export function rotateAskAnswered(ctx: StopContractContext) {
  const { answer, any } = credentialScan(ctx);
  return answer >= 0 && answer > any;
}

// The 'Left for you' sections of a close, apart from the rest. A section runs from its label to the next `<Label>:` line or the
// end. A plain unindented line ends it too once it holds a value or an item, so a question put under the list is kept.
const LEFT_HEAD_RE = /^\s*(?:[-*+]\s+|#{1,6}\s+)?\**Left for you\**(?:\s*\(\d+\))?\**\s*:/i;
const NEXT_LABEL_RE = /^(?:\**[A-Z][\w' -]{0,30}?\**\s*:|\s*(?:[-*+]\s+)?\**(?:Done|Result|Progress|Leftovers|Not run|Deferred by you)\**\s*:)/;
const ITEM_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s+\S/;
// One Stop asks for the same section many times, and a long one costs: each reading keeps its last answer.
const lastOf = <T,>(read: (text: string) => T): ((text: string) => T) => {
  let last: { text: string; value: T } | undefined;
  return (text) => (last && last.text === text ? last : (last = { text, value: read(text) })).value;
};
const splitLeft = lastOf(readLeft);
function readLeft(text: string): { kept: string; left: string } {
  const lines = text.split('\n');
  const kept: string[] = [];
  const left: string[] = [];
  let inside = false;
  let said = false;
  // the next line with text after each line, found once from the end
  const after: string[] = [];
  for (let i = lines.length - 1, next = ''; i >= 0; i -= 1) {
    after[i] = next;
    if (lines[i]!.trim()) next = lines[i]!;
  }
  lines.forEach((line, i) => {
    if (LEFT_HEAD_RE.test(line)) {
      inside = true;
      said = line.replace(LEFT_HEAD_RE, '').replace(/[*_\s]/g, '') !== '';
    } else if (inside && !line.trim()) {
      const next = after[i] ?? '';
      inside = !said || (ITEM_LINE_RE.test(next) && !NEXT_LABEL_RE.test(next));
    } else if (inside) {
      if (NEXT_LABEL_RE.test(line) || (said && !ITEM_LINE_RE.test(line) && !/^\s/.test(line))) inside = false;
      else said = true;
    }
    (inside ? left : kept).push(line);
  });
  return { kept: kept.join('\n'), left: left.join('\n') };
}
// A section that asks ('?' outside quotes), offers ('push develop. Say the word and I push.') or names the run's own next step
// is still judged: the close is then read whole.
export const withoutLeftForYou = (text: string): string => {
  const { kept, left } = splitLeft(text);
  return DECISION_OFFER_RE.test(left) || typedWords(left).includes('?') || leftIsOwn(left) ? text : kept;
};
export const leftForYouOf = (text: string): string => splitLeft(text).left;
// The section without its label lines.
const leftValue = (left: string): string => left.split('\n').map((l) => l.replace(LEFT_HEAD_RE, '')).join('\n');
const leftIsOwn = lastOf((left) => namesOwnStep(leftValue(left)));
// A value that names nothing ('none', '(none)', 'all done'), or nothing at all.
const emptyValue = (left: string): boolean => {
  // a note in brackets that an act is over is filler ('none (git push origin main is done)')
  const said = leftValue(left).replace(/\([^()]*\b(?:is|are|was|were|already|got) (?:done|fixed|finished|pushed|merged|released|landed)\)/gi, ' ').replace(LEFT_MARKS_RE, ' ').replace(/\s+/g, ' ').trim();
  return !said || LEFT_EMPTY_RE.test(said);
};

// What a close is read from. A fenced span is payload (a quoted close template), so it is blanked - unless the close is that
// fence: the text outside holds no close label and names no template, and the fence holds a whole pair of labels.
export function closeRead(text: unknown): string {
  const whole = String(text || '');
  let last: { tag: string; body: string; from: number; to: number } | null = null;
  const outside = whole.replace(FENCE_RE, (all: string, _mark: string, tag: string, body: string, end: string, at: number) => {
    last = { tag: end ? tag.trim() : 'unclosed', body, from: at, to: at + all.length };
    return ' ';
  });
  const fence = last as { tag: string; body: string; from: number; to: number } | null;
  if (!fence || fence.tag || whole.slice(fence.to).trim() || RUN_CLOSE_PAIRS.flat().some((name) => closeLabel(name!).test(outside))) return outside;
  const lead = whole.slice(0, fence.from).trimEnd();
  if (FENCE_SHOWN_RE.test(lead.slice(lead.lastIndexOf('\n') + 1))) return outside;
  return RUN_CLOSE_PAIRS.some((pair) => pair.every((name) => closeLabel(name).test(fence.body))) ? `${outside}\n${fence.body}` : outside;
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
  const stamp = ctx.stampOf(input);
  return Boolean(stamp && stamp.live && stamp.session && /^AUTO\b/.test(stamp.first));
};

// A close prints an act in its own form: backticks and quotes are dropped and space runs joined on both sides.
const plainAct = (text: string) => text.replace(/[`'"\u2018\u2019\u201c\u201d]/g, '').replace(/\s+/g, ' ');
// The scripts and file paths an act names: a word with a `/` or an extension, long enough to be its own.
const pathWords = (act: string) => plainAct(act).split(' ').filter((w) => w.length <= PARKED_WORD_CHARS).map((w) => w.replace(/^--?[\w-]+=/, '').replace(/^[(]+|[),.:;]+$/g, ''))
  .filter((w) => !w.startsWith('-') && w.length >= PARKED_PATH_CHARS && (w.includes('/') || /\.[A-Za-z0-9]{1,8}$/.test(w)));
// The script or file an act RUNS: its first word through an interpreter, else a './' path. '' for any other act.
const ranPath = (act: string): string => {
  const [, path = ''] = RUNS_PATH_RE.exec(plainAct(act)) ?? [];
  return pathWords(path)[0] ?? '';
};
// True where the close names `act`: its first PARKED_NAME_CHARS characters anywhere in `body`, or in `list` (the 'Left for you'
// text - a path under 'Done:' says what was worked on, not what waits) the path it runs, where no act of `others` holds it.
// A list whose value names nothing lists neither.
export function actNamed(body: string, list: string, act: string, others: string[]): boolean {
  const nothing = list !== '' && emptyValue(list);
  if (plainAct(nothing ? body.replace(list, ' ') : body).includes(plainAct(act).slice(0, PARKED_NAME_CHARS))) return true;
  const word = ranPath(act);
  return !nothing && word !== '' && pathWords(list).includes(word) && !others.some((other) => pathWords(other).includes(word));
}

export function parkedState(ctx: StopContractContext, input: Payload, text: unknown): ParkedState {
  const none: ParkedState = { acts: false, unnamed: [] };
  try {
    if (input.agent_id) return none;
    if (runLive(ctx, input) && !closesRun(ctx, text)) return none;
    const rows = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).parkedRows(input);
    const body = String(text || '');
    const list = leftForYouOf(body);
    const acts = rows.map(listedAct);
    return { acts: rows.length > 0, unnamed: rows.filter((_row, i) => !actNamed(body, list, acts[i]!, acts.filter((a) => a !== acts[i]))) };
  } catch { return none; }
}

// The text that asks the close for its unnamed parked acts, one `- <act> (<guard>)` line each, and the mark that the hold asked
// for them; '' where nothing is owed.
export function parkedHoldText(ctx: StopContractContext, input: Payload, text: unknown): string {
  const { unnamed } = parkedState(ctx, input, text);
  if (!unnamed.length) return '';
  try { const mark = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).parkedHeldFile(input); if (mark) fs.writeFileSync(mark, new Date().toISOString()); } catch { /* no mark: the held pass compares the text again */ }
  // One line for each act and guard: a retry of one act parks it again under a new tool call, and the list kept both rows.
  const lines = [...new Set(unnamed.map((row) => `- ${listedAct(row)} (${row.guard || 'guard'})`))];
  return `${PARKED_LEAD}\n${lines.join('\n')}\n${WHOLE_ANSWER} ${PARKED_TAIL}`;
}

// The held pass: this cycle's hold asked for the list (its mark stands), or the text names every act. A mark clears the rows that
// were listed when it was written; a row parked after it, a stale mark included, stays.
export function parkedOnHeldPass(ctx: StopContractContext, input: Payload, text: unknown) {
  if (input.agent_id) return;
  try {
    const mark = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).parkedHeldFile(input);
    if (mark && fs.existsSync(mark)) return parkedClear(input, heldMarkTime(mark));
  } catch { return; }
  const state = parkedState(ctx, input, text);
  if (state.acts && !state.unnamed.length) parkedClear(input);
}

// Removes this session's run marker when `text` is a run close under its live AUTO stamp; true once the marker is gone.
export function endRunOnClose(ctx: StopContractContext, input: Payload, text: unknown) {
  if (input.agent_id || !closesRun(ctx, text)) return false;
  const stamp = ctx.stampOf(input);
  if (!(stamp && stamp.live && stamp.session && /^AUTO\b/.test(stamp.first))) return false;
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

// A silent fail-open is indistinguishable from a clean turn, which is how the misses above
// stayed invisible across 74 audited bundles. Every path that declines to judge says so.
// Name the BRANCH that fired and the substring that matched it, in the ledger row AND in the
// breadcrumb. This hook has four blocking branches and the row carried only the denial's first
// line, which is the same text for every turn one branch denies - so a block that matched none of
// the published triggers could not be reconstructed at all (measured: one status turn blocked at
// 142,455 cache-read, and this audit hit the same wall three times). A block that cannot be
// explained cannot be tuned, and an untunable gate is the one the model learns to work around.
// The matched text is the model's own prose, and a close can quote a credential - the row and the
// breadcrumb are files on disk, so a value in them is a second copy of the exposure. Redacted first, as is every ledger
// row that copies ask or answer text (the auto-run answer, reAskDeny).
export const redactShapes = (ctx: StopContractContext, text: unknown) => String(text == null ? '' : text).replace(new RegExp(ctx.SECRET_SHAPE.source, 'g'), '<redacted>');

export function blockDetail(ctx: StopContractContext, branch: string, matched: unknown) {
  const detail = { branch, matched: redactShapes(ctx, matched).slice(0, 120) };
  global.BLOCK_DETAIL = detail;
  breadcrumb(ctx, `block ${branch}: ${detail.matched}`);
}

export function breadcrumb(ctx: StopContractContext, why: string) {
  try {
    const dir = ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();
    fs.appendFileSync(`${dir}/guard-stop-contract.log`, `${new Date().toISOString()} ${why}\n`);
  } catch { /* never let logging break the gate */ }
}

// --- the output-scoring's seal (mode-output-scoring, spec 5.11) ------------------------------------------
// The grader's report names its score file on one of its first three non-empty lines (a line or two of preface is
// how a seat opens; sc-10), and this hook writes it, sealed: `seal: sha256 <hex of the
// report>` then the report as delivered, so a card the author typed or edited never grades (scorecard.js sealOf, the
// same hash). Only into this session's scoring folder - both sides realpathed, so macOS's /var reads as /private/var and
// a symlinked parent leads nowhere - only a `.score.md`, and only one that does not exist yet (`wx`: a second delivery,
// the hand-back then SubagentStop, never rewrites the first). Never decides; one probe row either way.
export function sealScorecard(ctx: StopContractContext, message: unknown) {
  if (!/(?:^|:)output-scoring$/.test(String(ctx.payload.agent_type || '')) || ctx.partOff('guard-stop-contract', 'scoring')) return;
  let file: string | null = null;
  let written = false;
  try {
    const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    const text = String(message == null ? '' : message);
    const head = text.split('\n').filter((l) => l.trim()).slice(0, 3).map((l) => /^score-file:\s*(\S.*?)\s*$/.exec(l.replace(/[*`]/g, '').trim())).find(Boolean);
    if (head) {
      const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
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
