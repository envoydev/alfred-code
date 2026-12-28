// guard-stop-contract-blind.mts - an approval asked over nothing the chat has shown, and the wait for the rows of the ask's own message.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import type { AskQ, BlindVerdict, Subject } from './guard-stop-contract-types.mts';
import { approvalSubject, clauseStart, stemOf } from './guard-stop-contract-closes.mts';
import { ASK_ABOVE_RE, ASK_ROW_STEP_MS, ASK_ROW_WAIT_MS, ASKED_HEAD_RE, POINTER_VERB_RE, QUOTED_RE, SHOWN_MIN, SUBJECT_NOUN } from './guard-stop-contract-closes-constants.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { shownSinceTyped } from './guard-stop-contract-steps-3.mts';
import { READ_BYTES } from './guard-stop-contract-turn-constants.mts';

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
export function approvalOverNothingShown(ctx: StopContractContext, questions: Array<AskQ | null>) {
  const raw = questions.map((q) => String((q && q.question) || '')).join('\n');
  const labels = new Set(questions.flatMap((q) => (q && Array.isArray(q.options) ? q.options : [])
    .map((o) => String((o && o.label) || '').replace(/\s*\(Recommended\)/i, '').trim().toLowerCase())));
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
  // the count before the read that judges: a row that lands between the two is in the read, or moves the count
  const counted = ownMessageRows(ctx);
  const verdict = judge(shownSinceTyped(ctx));
  // card item 10 (a field session), W2.4: the rows of the message carrying this ask may not be on disk yet - wait for them,
  // and judge again at each new one
  return verdict ? waitForOwnMessage(ctx, judge, verdict, counted) : null;
}

// The rows of the ask's own message on disk, as a number that moves when one lands: those sharing the message id of the row
// holding the call's tool_use id, else (that row not written yet) the file size. -1 where there is no id or no file.
function ownMessageRows(ctx: StopContractContext): number {
  const p = ctx.payload.transcript_path;
  const id = typeof ctx.payload.tool_use_id === 'string' && ctx.payload.tool_use_id ? JSON.stringify(ctx.payload.tool_use_id) : '';
  if (!p || !id) return -1;
  try {
    const size = fs.statSync(p).size;
    const from = Math.max(0, size - READ_BYTES.turn);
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
function waitForOwnMessage(ctx: StopContractContext, judge: (shown: string | null) => BlindVerdict | null, first: BlindVerdict, counted: number): BlindVerdict | null {
  let seen = counted;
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
