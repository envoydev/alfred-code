// guard-ungated-commit-judge.mts - the judge of a receipt: what the document says, clause by clause, and the receipt file it is read from.
// The clauses stand in guard-ungated-commit-judge-consent.mts (whose word it is), guard-ungated-commit-judge-tree.mts (what it covers) and guard-ungated-commit-judge-review.mts (that a review ran).
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import type { Answer, Receipt, ReceiptOpts, ReceiptRead, Refusal, ReviewedTree, Verdict } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { consentIn } from './guard-ungated-commit-consent.mts';
import { MAX_RECEIPT_AGE_MS } from './guard-ungated-commit-constants.mts';
import { COMMIT_GATE, PUSH_GATE, VERDICT_LINE } from './guard-ungated-commit-gate-constants.mts';
import { openAnswer } from './guard-ungated-commit-free.mts';
import { judgeConsent, judgeWaiver } from './guard-ungated-commit-judge-consent.mts';
import { noReviewRefusal, reviewNotRunRefusal, staleReviewRefusal } from './guard-ungated-commit-judge-review.mts';
import {
  commitFindingsRefusal, countRefusal, formatRefusal, laterFilesRefusal, probeRefusal, pushFindingsRefusal, reviewedTree, scopeRefusal, securityCountRefusal, securityNamedRefusal,
} from './guard-ungated-commit-judge-tree.mts';
import { answeredAt, labelKey } from './guard-ungated-commit-picks.mts';
import { receiptRead, receiptWrite } from './guard-ungated-commit-places.mts';
import { pushTouchedProjects } from './guard-ungated-commit-push.mts';
import { quoteTyped } from './guard-ungated-commit-quote.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';

// The document's verdict, its fields and the gate it is judged for.
function parseReceipt(body: unknown, opts: ReceiptOpts | undefined): Receipt {
  // A receipt written through `printf` carries LITERAL backslash-n, not newlines.
  const text = String(body).replace(/\\n/g, '\n');
  // The verdict token, and the rest of ITS line. Anchoring to the start of a line read the atomic
  // shape as having no verdict at all, because there the line begins `printf 'VERIFIED ...`.
  const first = (VERDICT_LINE.exec(text)?.[0] ?? '').trim();
  // Fields are read by PREFIX from any line, not by line number: a receipt that carries its
  // head/spec lines in a different order is still a conformant receipt.
  // The key is a whole word: `head` never reads a `header:` line (audit 2026-10-08).
  const field = (key: string): string | null => new RegExp(`^\\s*${key}\\b\\s*:?[ \\t]*(.*)$`, 'im').exec(text)?.[1]?.trim() ?? null;
  return { text, first, field, opts, gate: opts?.gate, forCommit: opts?.gate === COMMIT_GATE, forPush: opts?.gate === PUSH_GATE };
}

// The clauses of a VERIFIED receipt past the user's word, in the order they are read. The first that does not hold names the refusal.
const COVERAGE_CLAUSES: ReadonlyArray<(ctx: UngatedCommitContext, receipt: Receipt, tree: ReviewedTree) => Refusal | null> = [
  countRefusal, probeRefusal, formatRefusal, commitFindingsRefusal, securityCountRefusal, laterFilesRefusal, pushFindingsRefusal, scopeRefusal,
  securityNamedRefusal, reviewNotRunRefusal, noReviewRefusal, staleReviewRefusal,
];

// One judge, two routes. The receipt written as its own file and the receipt written inside the
// same command as the act are the SAME document, so they answer to the same contract - otherwise
// the atomic shape (which this gate accepts by design) is a hole straight through every clause.
export function judgeReceipt(ctx: UngatedCommitContext, body: unknown, opts?: ReceiptOpts | undefined): Verdict {
  const receipt = parseReceipt(body, opts);
  const waived = receipt.first.startsWith('WAIVED');
  const verified = receipt.first.startsWith('VERIFIED');
  if (waived) return { waived, verified, ...judgeWaiver(ctx, receipt) };
  if (!verified) return { waived, verified, problem: null };
  const consent = judgeConsent(ctx, receipt);
  if (consent.problem) return { waived, verified, ...consent };
  const tree = reviewedTree(ctx, receipt);
  if ('problem' in tree) return { waived, verified, ...consent, ...tree };
  for (const clause of COVERAGE_CLAUSES) {
    const refusal = clause(ctx, receipt, tree);
    if (refusal) return { waived, verified, ...consent, ...refusal };
  }
  return { waived, verified, ...consent };
}

// Why the word a receipt rests on does not open a small commit, '' where it does: its quote must be in a message the user
// typed or answered (quoteTyped), or its answered: label picked by a person (answeredAt), and either must ask for the commit
// - 'skip the review' waives a check and asks for none. The small-change route has no review behind it.
export function unprovenWord(ctx: UngatedCommitContext, c: Verdict): string {
  if (c.quote) {
    if (!quoteTyped(ctx, c.quote, transcriptScan(ctx), COMMIT_GATE)) return 'its quote was not found in the user\'s messages';
    return consentIn(c.quote, COMMIT_GATE) ? '' : 'its quote asks for no commit';
  }
  const label = String(c.answered || '');
  return answeredAt(ctx, label, true, COMMIT_GATE) > 0 && consentIn(label, COMMIT_GATE) ? '' : 'no answer a person gave holds its answered: label as a commit word';
}

// Which typed turn or person's answer holds that word (receiptMayOpen reads from it onward).
export function holdsWord(ctx: UngatedCommitContext, c: Verdict): (text: string, answer: Answer | null) => boolean {
  return (text, answer) => {
    if (c.quote) return quoteTyped(ctx, c.quote, { typedRaw: answer ? [] : [{ text, ts: 0 }], answers: answer ? [answer] : [] }, COMMIT_GATE);
    return !!answer && openAnswer(ctx, answer, COMMIT_GATE).labels.includes(labelKey(c.answered));
  };
}

// touchedProjects is computed only for PUSH-GATE - it drives the diff-vs-upstream git call the
// scope check needs, and a COMMIT-GATE receipt is never judged against it.
export const receiptOpts = (ctx: UngatedCommitContext, name: string, receiptMtimeMs = 0): ReceiptOpts => ({
  gate: name,
  countAgainstTree: name === COMMIT_GATE,
  touchedProjects: name === PUSH_GATE ? pushTouchedProjects(ctx) : null,
  receiptMtimeMs,
});

// The receipt file of a gate, judged. One older than MAX_RECEIPT_AGE_MS or than `notBeforeMs` is stale and is not read; an absent or unreadable one carries no verdict.
export function readReceipt(ctx: UngatedCommitContext, name: string, notBeforeMs: number = 0): ReceiptRead {
  const gate = receiptRead(ctx, name);
  const write = receiptWrite(ctx, name);
  let stale = false;
  let body = '';
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(gate).mtimeMs;
    const age = Date.now() - mtimeMs;
    if (age > MAX_RECEIPT_AGE_MS || (notBeforeMs && mtimeMs < notBeforeMs)) stale = true;
    else body = fs.readFileSync(gate, 'utf8');
  } catch {
    // absent or unreadable - no gate receipt
  }
  if (stale) return { gate, write, stale, waived: false, verified: false, problem: null };
  return { gate, write, stale, ...judgeReceipt(ctx, body, receiptOpts(ctx, name, mtimeMs)) };
}
