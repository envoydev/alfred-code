// guard-ungated-commit-scan-settle.mts - which of the transcript's reviews counted: a result line, a receipt or a recorded run closes each one, and what counted lands in the scan.
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Proof, ReceiptCall, ScanCall, TranscriptReading } from './guard-ungated-commit-types.mts';
import type { Taken } from './quality-run-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { COMMIT_GATE, LOOP_PARTS, OLD_CODE_LOOP, PROOF, RECEIPT_WINDOW_MS, REVIEW, SECURITY_FLAG } from './guard-ungated-commit-gate-constants.mts';
import { repositoryOf } from './guard-ungated-commit-git.mts';
import { receiptRead } from './guard-ungated-commit-places.mts';
import { reviewsNamed } from './guard-ungated-commit-review-names.mts';

const require = createRequire(import.meta.url);

type Closing = { at: number, call: ScanCall } | { at: number, proof: Proof } | { at: number, speaks: ReadonlySet<string | null> };

// Settles the calls the rows left open: the runs of loop-quality by their run files, every other review by its result line or a receipt.
export function settleReviews(ctx: UngatedCommitContext, reading: TranscriptReading): void {
  const wasRefused = (id: string): boolean => id !== '' && ctx._scan.refused.has(id);
  const reviewCalls = reading.calls.filter((call) => call.review && !wasRefused(call.id));
  const { proven, open } = closeReviews(ctx, reading, reviewCalls);
  const byRun = proveRuns(ctx, reviewCalls, new Set(reading.proofs.filter((proof) => proof.kind === PROOF.outcome).flatMap((proof) => proof.parts)));
  for (const call of reading.calls) {
    if (byRun.has(call) || wasRefused(call.id)) continue;
    if (call.seat && !reading.seatDone.has(call.id)) continue;   // a seat still running, or one whose result is not on record
    if (call.review && !proven.has(call)) continue;      // a review skill with no result line yet
    if (call.id) ctx._scan.done.add(call.id);
    call.apply(call.ended ?? []);
  }
  // D2: a review a counted receipt followed without speaking for it stays open, and keeps only its start time - for the
  // consent order, never for what ran, what counted or what the code reviews covered.
  for (const call of open) if (call.seen && call.ts > 0) ctx._scan.reviews.push(call.ts);
  // O9 (burn-down 2026-11-04): the Findings reviews run but never proven, by kind - a WAIVED refusal names none through a
  // VERIFIED line, so it names these and the receipt route instead of only the waiver words.
  const unproven = open.filter((call) => ctx.reviewProof(call.review) === PROOF.findings && call.review !== REVIEW.verifyPlan);
  ctx._scan.unprovenFindings = [...new Set(unproven.map((call) => call.review))];
  ctx._scan.unprovenAt = unproven.filter((call) => call.ts > 0).map((call) => ({ review: String(call.review), ts: call.ts }));
}

// Each result line closes the NEWEST open review when it is that review's kind, and nothing otherwise: a review left
// unfinished stays open under a later one, and a loop's verifier reporting Findings closes no review-code before it.
// A seat's report closes only a review started before the seat was sent. A receipt closes each open review whose result line is
// Findings (never a loop's Outcome) that it speaks for, unless a seat sent after that review had not reported before the call. A
// review a receipt followed but did not speak for stays open and keeps only its start time, for the consent order (D2).
function closeReviews(ctx: UngatedCommitContext, reading: TranscriptReading, reviewCalls: ScanCall[]): { proven: Set<ScanCall>, open: ScanCall[] } {
  const open: ScanCall[] = [];
  const proven = new Set<ScanCall>();
  // a seat sent after the review, never refused, that had not reported before the receipt call: the review was unfinished
  const seatRunning = (from: number, to: number) => [...reading.agentAt].some(([id, sent]) => sent > from && sent < to && !ctx._scan.refused.has(id)
    && !((reading.agentDoneAt.get(id) ?? Infinity) < to));
  const closings: Closing[] = [...reviewCalls.map((call) => ({ at: call.at, call })), ...reading.proofs.map((proof) => ({ at: proof.at, proof })), ...countedReceipts(ctx, reading)].sort((a, b) => a.at - b.at);
  for (const closing of closings) {
    if ('call' in closing) { open.push(closing.call); continue; }
    if ('speaks' in closing) {
      for (const call of [...open]) {
        if (ctx.reviewProof(call.review) !== PROOF.findings || seatRunning(call.at, closing.at)) continue;
        if (closing.speaks.has(call.review)) { proven.add(call); open.splice(open.indexOf(call), 1); }
        else call.seen = true;
      }
      continue;
    }
    const { proof } = closing;
    const sentAfter = (call: ScanCall): boolean => !proof.after || proof.after > call.at;
    // A run of loop-quality ends once per unit, and each unit's result line names its type. Only its first line closes the call, as before;
    // the types of each line go to the newest loop started before it, whatever other review stands open.
    const loop = reviewCalls.filter((call) => ctx.reviewProof(call.review) === PROOF.outcome && call.at < closing.at && sentAfter(call)).at(-1);
    if (loop) loop.ended = [...(loop.ended ?? []), ...proof.parts];
    const top = open.at(-1);
    if (top && ctx.reviewProof(top.review) === proof.kind && sentAfter(top)) { open.pop(); proven.add(top); }
  }
  return { proven, open };
}

// The receipt calls that wrote the commit receipt, each with the review kinds it speaks for. The write is proven by the
// writer's own `wrote ...COMMIT-GATE` line, or by the COMMIT-GATE file's time inside the call's window (a
// pipe or a redirect cut the line from 22 of 118 measured calls; 3.12, D3). The file's time is read once, only when some call needs it.
function countedReceipts(ctx: UngatedCommitContext, reading: TranscriptReading): Array<{ at: number, speaks: ReadonlySet<string | null> }> {
  let gateMs = 0;
  if (reading.receiptCalls.some((call) => !call.wrote)) { try { gateMs = fs.statSync(receiptRead(ctx, COMMIT_GATE)).mtimeMs; } catch { gateMs = 0; } }
  const inWindow = (call: ReceiptCall): boolean => gateMs > 0 && call.ts > 0 && call.endTs > 0 && gateMs >= call.ts - RECEIPT_WINDOW_MS && gateMs <= call.endTs + RECEIPT_WINDOW_MS;
  return reading.receiptCalls.filter((call) => call.wrote || inWindow(call)).map((call) => ({ at: call.at, speaks: speaksFor(ctx, call.cmd) }));
}

// D2: the review kinds a receipt speaks for - the two reviews of the code always (they stand for each other), the
// security review when the command names it or carries --security, the plan review when the command names it.
function speaksFor(ctx: UngatedCommitContext, command: string): Set<string | null> {
  const named = reviewsNamed(ctx, command);
  const kinds = new Set<string | null>([REVIEW.verifyCode, REVIEW.reviewCode]);
  if (named.includes(REVIEW.security) || SECURITY_FLAG.test(command)) kinds.add(REVIEW.security);
  if (named.includes(REVIEW.verifyPlan)) kinds.add(REVIEW.verifyPlan);
  return kinds;
}

// The loop-quality calls of the session are proven together, by the run files: every run this session took, a type for each unit in the
// act's repository whose verdict counts (quality-run-proof.mts) and whose result line stands somewhere in the transcript. The line is a
// cross-check alone. Returns the calls judged here; one call by the old spelling is left to the old code loop where no run took its
// words. A run file or a module that cannot be read proves nothing.
function proveRuns(ctx: UngatedCommitContext, calls: ScanCall[], lines: ReadonlySet<string>): Set<ScanCall> {
  let judged = calls.filter((k) => k.loop && !OLD_CODE_LOOP.test(k.loop.name));
  let runs: Taken[] = [];
  try {
    const proof = require('./quality-run-proof.mts') as typeof import('./quality-run-proof.mts');
    const me = String(ctx.payload.session_id ?? '');
    runs = [...new Map(calls.flatMap((k) => (k.loop ? proof.takenRuns(k.loop.base, me) : [])).map((run) => [run.id, run])).values()];
    judged = calls.filter((k) => k.loop && (!OLD_CODE_LOOP.test(k.loop.name) || runs.some((run) => proof.sameWords(run.args, k.loop?.args ?? ''))));
  } catch { runs = []; }
  const call = judged[0]?.loop;
  if (!call) return new Set();
  const here = repositoryOf(ctx, ctx.root);
  // one git call a folder, however many units lie in it
  const repos = new Map([...new Set(runs.flatMap((run) => run.units.map((u) => u.root)))].map((dir) => [dir, repositoryOf(ctx, dir)]));
  const counted = runs.flatMap((run) => run.units).filter((u) => u.at > 0 && lines.has(u.part));
  let held = false;
  // when each run that proved something started: the newest loop call at or before it was taken, else the take itself
  const starts: number[] = [];
  let proved = false;
  for (const run of runs) {
    const mine = here ? run.units.filter((u) => repos.get(u.root) === here) : [];
    held ||= mine.length > 0;
    for (const u of mine) if (u.ask && lines.has(u.part)) ctx._scan.asks.add(u.ask);
    const ended = mine.filter((u) => u.at > 0 && lines.has(u.part));
    if (!ended.length) continue;
    for (const met of ctx.reviewsMet(call.name, [...new Set(mine.map((u) => LOOP_PARTS[u.part] ?? ''))].join(', '), ended.map((u) => u.part))) ctx._scan.ran.add(met);
    // each unit is a review of the files it covers, as of its own verdict: an edit behind that one was not reviewed by it
    for (const u of ended) ctx._scan.codeReviews.push({ ts: u.at, targets: [], loop: { part: u.part, under: u.under, covers: u.covers } });
    proved = true;
    const own = judged.map((k) => k.ts).filter((ts) => ts > 0 && ts <= run.takenAt);
    // A take with no readable time proves no order: Infinity makes a pick be measured against what changed since it.
    starts.push(own.length ? own.reduce((a, b) => Math.max(a, b), -Infinity) : run.takenAt || Infinity);
  }
  // The consent order and the snapshots take the time the review started, as for every other loop: its call's.
  if (proved) {
    for (const start of starts) ctx._scan.reviews.push(start);
    for (const k of judged) if (k.loop?.typed) ctx._scan.typedDone.push(k.ts);
    for (const k of judged) if (k.id) ctx._scan.done.add(k.id);
  }
  if (!held && counted.length) {
    const blind = here ? counted.find((u) => !repos.get(u.root))?.root : ctx.root;
    ctx._scan.elsewhere.add(blind ? `ran, but git cannot name the repository of ${path.basename(blind)}` : `ran on ${[...new Set(counted.map((u) => path.basename(u.root)))].join(', ')}, not on ${path.basename(ctx.root)}`);
  }
  return new Set(judged);
}
