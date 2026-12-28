// guard-ungated-commit-scan-rows.mts - one row of the transcript, read into the scan: a review or a seat that was called, a result line, an answer, a turn the user typed.
// What the hook is for: see guard-ungated-commit-command.mts.
//
// A Skill or seat call counts once the scan is done, and only when its result was no error: a call another hook
// refused, or a skill that does not exist, still leaves its tool_use row (a fifth side note, 2026-10-22: the
// fresh-session gate refused review-code late in a session, and that call passed for the review). A review SEAT counts
// only once it reported (a seventh side note; the user's ruling 'Seats must finish', 2026-10-22): a foreground seat's
// result row is its report; a background one's is a launch notice (`toolUseResult.status: async_launched`), so it
// counts at its `<task-notification>` naming its `<tool-use-id>` with `<status>completed</status>`. A review SKILL, the
// model's call or the user's typed command, counts once its result line followed it (the user's 'Fix ALL left gaps',
// 2026-10-22: a Skill review counted once it launched) - hook-prelude.mts REVIEW_PROOF, in the model's own text or in the
// report of a seat dispatched after the call (review-code and review-security hand a large change to one).
import type { AskedQuestion, AskInput, RowBlock, TranscriptReading, TranscriptRow } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { normQuote } from './guard-ungated-commit-consent.mts';
import {
  ASSISTANT_ROW, CALL_ROW, COMMAND_ARGS, COMMAND_NAME, DRY_RUN_FLAG, ERROR_ROW, FINDINGS_FLAG, HARNESS_OPENER, LABEL_FIELD, LAUNCHED, LAUNCH_NOTICE, LONG_ROW, NOTICE_CALL_ID, NOTICE_STATUS, PROOF,
  PROOF_WORDS, RECEIPT_RUN, RECEIPT_SCRIPT, REFUSABLE_ACTS, REVIEW, SEAT_TOOL, SHELL_VARIABLE, TASK_NOTICE, TOOL_RESULT_ROW, TOOL_USE_ID, USER_ROW, WROTE_LINE,
} from './guard-ungated-commit-gate-constants.mts';
import { harnessRow, prelude } from './guard-ungated-commit-receipts.mts';
import { turnSays } from './guard-ungated-commit-refusal.mts';
import { consentSaid, refusesCommit, typedRowText } from './guard-ungated-commit-turns.mts';
import { rejectedWords, tsOfRow } from './hook-prelude-transcript.mts';

// One row, at its place in the transcript. Each reader tests the raw line first, so a row that none of them needs is never parsed.
export function readRow(ctx: UngatedCommitContext, reading: TranscriptReading, line: string, at: number): void {
  const short = line.length < LONG_ROW;
  if (short && (CALL_ROW.test(line) || line.includes('"answers"') || (ASSISTANT_ROW.test(line) && PROOF_WORDS.test(line)))) readCallsAndAnswers(ctx, reading, line, at);
  const holdsResult = line.includes('"tool_result"');
  if (holdsResult && reading.agentAt.size) readSeatResults(ctx, reading, line, at);
  if (holdsResult && short && reading.receiptPending.size) readReceiptResults(reading, line);
  if (reading.agentAt.size && line.includes('<task-notification>')) readTaskNotices(ctx, reading, line, at);
  if (holdsResult && short && ERROR_ROW.test(line)) readErrors(ctx, line, at);
  if (line.includes('"label"')) readLabels(ctx, line);
  if (TOOL_RESULT_ROW.test(line)) return;
  if (line.includes('"queued_command"')) readQueued(ctx, line, at);
  if (USER_ROW.test(line)) readTyped(ctx, reading, line, at);
}

const parsedRow = (line: string): TranscriptRow | null => { try { return JSON.parse(line); } catch { return null; } };
const blocksOf = (row: TranscriptRow | null): Array<RowBlock | null> => { const content = row?.message?.content; return Array.isArray(content) ? content : []; };
const textOf = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('\n') : '');
const resultIds = (line: string): Set<string> => new Set([...line.matchAll(TOOL_USE_ID)].map((m) => m[1] ?? ''));
// The result a row holds for one call, or null where it holds none or an error.
const resultFor = (row: TranscriptRow | null, id: string): RowBlock | null => {
  const own = blocksOf(row).find((block) => block?.type === 'tool_result' && String(block.tool_use_id) === id);
  return !own || own.is_error === true ? null : own;
};

// A text block is one proof however many result lines it holds: a report's `**Findings:**` header and its closing
// `Findings:` line are one review's (2026-11-04: counting every line let one report close two reviews).
function proofsIn(ctx: UngatedCommitContext, reading: TranscriptReading, text: string, at: number, after = 0): void {
  for (const [kind, line] of Object.entries(ctx.REVIEW_PROOF)) if (line.test(text)) reading.proofs.push({ at, kind, after, parts: kind === PROOF.outcome ? ctx.outcomeParts(text) : [] });
}

// one message the user typed, a user row's or a queued one's, as consentSaid reads it for the stop hook too
function heard(ctx: UngatedCommitContext, at: number, text: string, ts: number, origin?: unknown): void {
  const said = consentSaid(text, harnessRow(text), origin);
  if (!said) return;
  const { words, ...rest } = said;
  if (words) ctx._scan.typed.push(normQuote(words));
  ctx._scan.typedRaw.push({ at, text: words, ts, ...rest });
}

// The words given with a rejected call are the person's: a refusal in them is read as a typed one. They are never a
// yes, so words that refuse nothing are not kept at all.
function heardRejected(ctx: UngatedCommitContext, at: number, said: string, ts: number): void {
  if (!said) return;
  if (refusesCommit(said) || REFUSABLE_ACTS.some((act) => turnSays(said, act, 'rejected', false) === true)) ctx._scan.typedRaw.push({ at, text: '', said, ts, notice: true, rejected: true });
}

// The checkpoint's receipt writer is a result line too (2026-11-04, the commit-path A/B's smoke: in 4 of 4 runs the
// reviews' reports stayed in thinking, stored empty, and no Findings line reached the transcript whatever the refusal
// said). The call counts when it runs `node <receipt.js> commit` with a `--findings` value and no `--dry-run` - the
// script named by its path, or by a variable the same command set to that path (`R=".../receipt.js"` then
// `node "$R" commit`, the shape every smoke run used). An echo or another script is no receipt.
function receiptCommit(command: unknown): boolean {
  if (typeof command !== 'string' || !FINDINGS_FLAG.test(command) || DRY_RUN_FLAG.test(command)) return false;
  for (const m of command.matchAll(RECEIPT_RUN)) {
    const script = (m[1] ?? '').replace(/^(["'])(.*)\1$/, '$2');
    if (RECEIPT_SCRIPT.test(script)) return true;
    const variable = SHELL_VARIABLE.exec(script);
    const name = variable && (variable[1] || variable[2]);
    if (name && new RegExp(`(?:^|[\\s;&|(])\\$?${name}[ \\t]*=[ \\t]*(["']?)[^\\n;"']*receipt\\.js\\1(?=[\\s;&|]|$)`).test(command)) return true;
  }
  return false;
}

// Each answered question with its header, its option labels and the parts of its answer that are options picked. The
// questions are read from the result row, else from the call; where neither holds them, every answer reads as typed words.
function askedOf(reading: TranscriptReading, row: TranscriptRow, answers: Record<string, unknown>): AskedQuestion[] {
  const id = blocksOf(row).find((block) => block?.type === 'tool_result')?.tool_use_id;
  const own = row.toolUseResult?.questions;
  const questions = (Array.isArray(own) ? own : reading.asks.get(String(id)) || []) as Array<AskInput | null>;
  return Object.entries(answers).map(([question, given]) => {
    const q = questions.find((one) => one?.question === question);
    const options = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o?.label ?? ''));
    const answer = String(given);
    const offered = new Set(options.map(normQuote));
    const parts = answer.split(/,\s*/);
    const picked = offered.has(normQuote(answer)) ? [answer, ...parts] : q?.multiSelect ? parts.filter((part) => offered.has(normQuote(part))) : [];
    return { question, header: String(q?.header ?? ''), options, answer, picked };
  });
}

// The model's calls and result lines, and the answers of an ask.
function readCallsAndAnswers(ctx: UngatedCommitContext, reading: TranscriptReading, line: string, at: number): void {
  const row = parsedRow(line);
  if (row?.type === 'assistant') blocksOf(row).forEach((block, i) => { if (block) readBlock(ctx, reading, row, block, at + i); });
  const answers = row?.toolUseResult?.answers;
  if (!row || !answers || typeof answers !== 'object') return;
  const picks: Array<[string, string]> = [];
  for (const [question, answer] of Object.entries(answers)) for (const one of [answer, ...String(answer).split(/,\s*/)]) if (normQuote(one)) picks.push([question, String(one)]);
  if (!picks.length) return;
  ctx._scan.answers.push({ at, ts: tsOfRow(row), labels: picks.map(([, one]) => normQuote(one)), picks, asked: askedOf(reading, row, answers), text: Object.values(answers).map(String).join(', '),
    user: (() => { try { return prelude().byUser(row) === true; } catch { return false; } })(),   // D25: who gave it
    hook: (() => { try { return prelude().answerSource(row).startsWith('hook'); } catch { return false; } })() });
}

function readBlock(ctx: UngatedCommitContext, reading: TranscriptReading, row: TranscriptRow, block: RowBlock, at: number): void {
  if (block.type === 'text' && typeof block.text === 'string') proofsIn(ctx, reading, block.text, at);
  const input = block.input;
  if (block.type !== 'tool_use' || !input) return;
  const id = block.id ? String(block.id) : '';
  const isSkill = block.name === 'Skill';
  const isSeat = SEAT_TOOL.test(String(block.name));
  const ts = tsOfRow(row);
  if (block.name === 'AskUserQuestion' && id && Array.isArray(input.questions)) reading.asks.set(id, input.questions);
  if ((block.name === 'Bash' || block.name === 'PowerShell') && id && receiptCommit(input.command)) reading.receiptPending.set(id, { at, ts, cmd: String(input.command) });
  if (isSeat && id) reading.agentAt.set(id, at);
  const named = isSkill ? String(input.skill || input.command || '') : isSeat ? String(input.subagent_type || '') : '';
  if (!named) return;
  const base = row.cwd || ctx.projectDir || ctx.root;
  const seat = !isSkill && ctx.REVIEW_SEAT.test(named);
  const review = isSkill && ctx.REVIEW_SKILL.test(named.trim()) ? ctx.reviewKind(named) : null;
  if (seat && id) reading.seatIds.add(id);
  const loop = review === REVIEW.loop ? { name: named.trim(), args: String(input.args ?? ''), base, typed: false } : undefined;
  reading.calls.push({ id, at, seat, review, ts, loop, apply: (ended) => {
    if (isSkill) for (const met of ctx.reviewsMet(named, input.args, ended)) ctx._scan.ran.add(met);
    if (seat) { ctx._scan.reviews.push(ts); ctx._scan.reviewSeat = true; ctx._scan.codeReviews.push({ ts, targets: ctx.briefTargets(input.prompt, base) }); }
    if (review) ctx._scan.reviews.push(ts);
    if (review && review !== REVIEW.verifyPlan) ctx._scan.codeReviews.push({ ts, targets: ctx.reviewTargets(named, input.args, base), args: String(input.args || ''), base });
  } });
}

// A seat's report landed: a review seat's counts, and any seat's place is kept for the reviews that were open when it was sent.
function seatReported(reading: TranscriptReading, id: string, at: number): void {
  if (reading.seatIds.has(id)) reading.seatDone.add(id);
  if (!reading.agentDoneAt.has(id)) reading.agentDoneAt.set(id, at);
}

// a seat's own result: a review seat's report, unless it is a background seat's launch notice (a report past 1MB
// is no notice), and any seat's report may carry a Skill review's result line
function readSeatResults(ctx: UngatedCommitContext, reading: TranscriptReading, line: string, at: number): void {
  for (const id of resultIds(line)) {
    const sentAt = reading.agentAt.get(id);
    if (sentAt === undefined) continue;
    if (line.length >= LONG_ROW) { seatReported(reading, id, at); continue; }
    const row = parsedRow(line);
    const own = resultFor(row, id);
    if (!own) continue;
    const text = textOf(own.content);
    if (row?.toolUseResult?.status === LAUNCHED || LAUNCH_NOTICE.test(text)) continue;
    seatReported(reading, id, at);
    proofsIn(ctx, reading, text, at, sentAt);
  }
}

// the receipt writer's own result: it wrote the commit receipt
function readReceiptResults(reading: TranscriptReading, line: string): void {
  for (const id of resultIds(line)) {
    const call = reading.receiptPending.get(id);
    if (call === undefined) continue;
    const row = parsedRow(line);
    const own = resultFor(row, id);
    if (!own) continue;
    // the call's own result that is no error decides: the wrote line, else the file's time (countedReceipts)
    reading.receiptPending.delete(id);
    reading.receiptCalls.push({ ...call, endTs: tsOfRow(row), wrote: WROTE_LINE.test(textOf(own.content)) });
  }
}

// a background seat's completion, and the report it carries
function readTaskNotices(ctx: UngatedCommitContext, reading: TranscriptReading, line: string, at: number): void {
  const text = (line.length < LONG_ROW && textOf(parsedRow(line)?.message?.content)) || line;
  for (const [block] of text.matchAll(TASK_NOTICE)) {
    const id = NOTICE_CALL_ID.exec(block)?.[1];
    if (!id || !reading.agentAt.has(id) || NOTICE_STATUS.exec(block)?.[1] !== 'completed') continue;
    seatReported(reading, id, at);
    if (text !== line) proofsIn(ctx, reading, block, at, reading.agentAt.get(id));
  }
}

// a call's error result: the call never ran (an error result is short; a longer row is a seat's report)
function readErrors(ctx: UngatedCommitContext, line: string, at: number): void {
  const row = parsedRow(line);
  for (const block of blocksOf(row)) {
    if (block?.type !== 'tool_result' || block.is_error !== true || !block.tool_use_id) continue;
    ctx._scan.refused.add(String(block.tool_use_id));
    if (!row?.isSidechain) heardRejected(ctx, at, rejectedWords(block.content), tsOfRow(row));
  }
}

function readLabels(ctx: UngatedCommitContext, line: string): void {
  for (const m of line.matchAll(LABEL_FIELD)) {
    let label: unknown;
    try { label = JSON.parse(`"${m[1]}"`); } catch { label = m[1]; }
    ctx._scan.labels.add(normQuote(label));
  }
}

// A row of the user's that does not parse is the newest turn, its text unread: it consents to nothing.
const unreadTurn = (ctx: UngatedCommitContext, at: number): void => { ctx._scan.typedRaw.push({ at, text: '', ts: 0, unread: true }); };

// A message the user typed while the model worked is a `queued_command` attachment, not a user row (final review I2): a
// human-origin one is a typed turn, so its 'commit it' gives consent and its 'wait, do not commit' takes it back. A task
// notice or any other origin is the harness's. Same transcript file; discard-consent.mts reads these rows too.
function readQueued(ctx: UngatedCommitContext, line: string, at: number): void {
  let row: TranscriptRow | null;
  try { row = JSON.parse(line); } catch { unreadTurn(ctx, at); return; }
  const queued = row?.type === 'attachment' ? row.attachment : null;
  if (queued?.type !== 'queued_command' || queued.origin?.kind !== 'human') return;
  const text = textOf(queued.prompt);
  if (text.trim()) heard(ctx, at, text, tsOfRow(row));
}

// A turn the user TYPED: a user row whose content is text, never a tool_result (an ask's answer is the
// harness's row) and never a meta row (a skill body, a command expansion). The raw test names a tool_result BLOCK
// (a typed string holds its quotes escaped, so no typed row is lost) and spares the parse of those large rows.
// A row of any length is read (a pasted picture makes a long one).
function readTyped(ctx: UngatedCommitContext, reading: TranscriptReading, line: string, at: number): void {
  let row: TranscriptRow | null;
  try { row = JSON.parse(line); } catch { unreadTurn(ctx, at); return; }
  if (!row || row.type !== 'user' || row.isMeta || row.isCompactSummary) return;   // a compaction summary quotes old words: never a typed turn
  const text = typedRowText(row.message?.content);
  if (text === null) return;
  // A slash command the user typed, tagged or raw, is a typed turn whose words are its arguments (empty with none): a
  // later command, `/model opus` included, ends an earlier 'commit it' (N01, one extra ask on the safe side). Any other
  // row is a typed turn unless the harness wrote it (consentSaid). The gate's own openers and a sibling hook's Stop hold
  // (final review I1) are the harness's rows too, and say nothing.
  if (harnessRow(text) || !HARNESS_OPENER.test(text)) heard(ctx, at, text, tsOfRow(row), row.origin?.kind);
  const name = COMMAND_NAME.exec(text)?.[1];
  if (name === undefined) return;
  if (ctx.REVIEW_SKILL.test(name)) typedReview(ctx, reading, row, name, COMMAND_ARGS.exec(text)?.[1], at);
  else ctx._scan.ran.add(ctx.bareSkill(name));
}

// a review the user TYPED as a slash command is a review run too, once its result line followed it
function typedReview(ctx: UngatedCommitContext, reading: TranscriptReading, row: TranscriptRow, name: string, args: string | undefined, at: number): void {
  const ts = tsOfRow(row);
  const review = ctx.reviewKind(name);
  const base = row.cwd || ctx.projectDir || ctx.root;
  const loop = review === REVIEW.loop ? { name, args: String(args ?? ''), base, typed: true } : undefined;
  reading.calls.push({ id: '', at, seat: false, review, ts, loop, apply: (ended) => {
    for (const met of ctx.reviewsMet(name, args, ended)) ctx._scan.ran.add(met);
    ctx._scan.reviews.push(ts);
    ctx._scan.typedDone.push(ts);
    if (review !== REVIEW.verifyPlan) ctx._scan.codeReviews.push({ ts, targets: ctx.reviewTargets(name, args, base), args: String(args || ''), base });
  } });
}
