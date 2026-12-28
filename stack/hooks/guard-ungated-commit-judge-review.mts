// guard-ungated-commit-judge-review.mts - whether the review a VERIFIED line rests on ran in this session, counted, and saw what the commit takes in.
// What the hook is for: see guard-ungated-commit-command.mts.
import type { LateFile, Receipt, Refusal } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { HELD_TREE_DEPTH, MESSAGE_FLAG, MESSAGE_JOINED, PROOF, REVERT_SUBJECT, REVIEW, TYPE_LOOP } from './guard-ungated-commit-gate-constants.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import { commitStandsAlone } from './guard-ungated-commit-shape.mts';
import { commitScope } from './guard-ungated-commit-take-in.mts';
import { editedAfterReview } from './guard-ungated-commit-late.mts';
import { receiptRoute } from './guard-ungated-commit-receipts.mts';
import { claimedParts, reviewsNamed, typeWords } from './guard-ungated-commit-review-names.mts';
import { clockTime, codeReviewRan, lastCodeReviewMs, laterReviewsNotCounted, reviewsNotRun } from './guard-ungated-commit-reviews.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';

// A stamp minted from a CARRIED resume block must say so, or a 9h30m-old answer mints fresh
// consent in 45 seconds and defeats the freshness check.
// Each review the line names is read by its kind (`reviewsNotRun`), so a loop under any of its names needs its run: a
// rename once left this check matching nothing, and a receipt naming the loop minted consent.
export function reviewNotRunRefusal(ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  const notRun = receipt.field('carried') ? [] : reviewsNotRun(ctx, receipt.first);
  if (!notRun.length) return null;
  // a type read from a word of the line: name the word, and ask for no report that may never have been made
  const words = typeWords(ctx, receipt.first, notRun);
  return { problem: `the VERIFIED line names ${notRun.join(', ')}, but no run of ${notRun.length > 1 ? 'them' : 'it'} in this session reached its result line (\`Findings:\`, a loop's \`Outcome:\`) - a launched, refused or unfinished review is not this review, nor another skill's load. ${words.length ? words.join('').slice(3) : reportRoute(ctx, notRun)}${loopHints(ctx, notRun)}. If this review is carried from an earlier cycle say so: \`carried: <cycle id>, reviewed <date>\``,
    branch: 'review-unproven' };
}

// How to make a finished review count: its own result line, printed as text. A text block is one result line, and the receipt writer stands in for Findings only.
function reportRoute(ctx: UngatedCommitContext, notRun: readonly string[]): string {
  const proofs = new Set(notRun.map((name) => ctx.reviewProof(name)));
  const lineName = proofs.size > 1 ? 'result line (`Findings:`, a loop\'s `Outcome:`)' : proofs.has(PROOF.outcome) ? '`Outcome:` line' : '`Findings:` line';
  const ask = notRun.length > 1
    ? `Reviews you finished: print each review's report as text in a reply of its own - its ${lineName}, never only in thinking - then commit again`
    : `A review you finished: print the review's report in your reply - its ${lineName} as text, never only in thinking - then commit again`;
  return ask + (proofs.size === 1 && proofs.has(PROOF.findings) ? ` - or ${receiptRoute(notRun.length)}` : '');
}

// What a run of loop-quality still lacks: its result line, its recorded verdict, its run on this repository, or the end of each type.
function loopHints(ctx: UngatedCommitContext, notRun: readonly string[]): string {
  const { asks, elsewhere } = transcriptScan(ctx);
  // a type's old loop is now a unit of loop-quality, and its report line names the type
  const unit = notRun.some((name) => TYPE_LOOP.test(name)) ? ' - a unit of /loop-quality counts by its own result line, the type first: \'**Outcome**: code SATISFIED on round 1\'' : '';
  // a unit whose result line stands and that has no verdict: the call that records it
  const record = [...asks].map((call) => ` - its unit has no recorded verdict: ${call}`).join('');
  // a loop-quality run proves its types for the projects it ran on alone, and its bare name only where each type ended
  const ran = [...elsewhere].map((where) => ` - a loop-quality run here ${where}`).join('');
  const whole = notRun.includes(REVIEW.loop) ? ' - loop-quality alone asks for every type of the run to have ended: name the types that did' : '';
  return unit + record + ran + whole;
}

// The commit's subject: the first line of its first -m or --message, '' where the message comes any other way.
function subjectOf(argv: string[]): string {
  for (const [i, word] of argv.entries()) {
    const joined = MESSAGE_JOINED.exec(word);
    if (joined) return joined[1]?.split('\n')[0] ?? '';
    if (MESSAGE_FLAG.test(word)) return (argv[i + 1] ?? '').split('\n')[0] ?? '';
  }
  return '';
}

// A revert or a restore of a tree a commit of this branch already held needs no second review, and the note to the user
// says which tree comes back; '' where the review is due. Only for a bare `git commit` of the index whose subject says so:
// no flag or path that takes more in, no add, and nothing before it that could move the index. A git read that fails or
// times out answers ''.
export function treeAlreadyHeld(ctx: UngatedCommitContext): string {
  const match = ctx.commitMatch;
  const call = ctx.commitCall;
  if (!call || !match || match.opaque || ctx.addCalls.length || ctx.calls.filter((c) => c.sub === 'commit').length !== 1 || !commitStandsAlone(ctx, call)) return '';
  const scope = commitScope(ctx);
  if (scope.unknown || scope.amend || scope.tracked || scope.paths.length || scope.commitPaths.length || !REVERT_SUBJECT.test(subjectOf(call.argv.map(String)))) return '';
  try {
    const tree = readGitText(ctx, ['write-tree']).trim();
    const held = readGitText(ctx, ['log', '--format=%H%x09%T%x09%h%x09%s', '-n', String(HELD_TREE_DEPTH), 'HEAD'])
      .split('\n').map((line) => line.split('\t')).find((fields) => fields[1] === tree);
    if (!held) return '';
    const undone = Number(readGitText(ctx, ['rev-list', '--count', `${held[0]}..HEAD`]).trim());
    if (!(undone > 0)) return '';
    return `No second review: this commit brings back the tree of ${held[2]} '${held.slice(3).join(' ')}', and so undoes ${undone} commit${undone === 1 ? '' : 's'}.`;
  } catch { return ''; }
}

const skippedForHeldTree = (ctx: UngatedCommitContext): boolean => (ctx.heldNote = treeAlreadyHeld(ctx)) !== '';

// A commit line that names NO review still needs one (2026-10-22, a side agent's note; the user's ruling 'Need any
// review run'): free wording skipped the check above, so `VERIFIED the checkpoint` passed with no review in the session.
// A line naming only the plan review names no review of the code. A whitespace-only diff is no exemption (the user's
// 'Fix ALL left gaps', 2026-10-22): git's -w read `rm -rf / tmp` for `/tmp`, spacing inside a string and a Python
// line moved out of its `if` as no change.
export function noReviewRefusal(ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  if (!receipt.forCommit || receipt.field('carried')) return null;
  if (reviewsNamed(ctx, receipt.first).some((kind) => kind !== REVIEW.verifyPlan) || codeReviewRan(ctx) || skippedForHeldTree(ctx)) return null;
  return { problem: 'the VERIFIED line names no review and no review ran in this session - run review-code (task-verify-code for a planned build) and name it on the line; a review from an earlier cycle says `carried: <cycle id>, reviewed <date>`, and only the user can waive one' };
}

// And the review saw what is committed: a review early in a long session covered no file edited after it.
export function staleReviewRefusal(ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  if (!receipt.forCommit || receipt.field('carried')) return null;
  const last = lastCodeReviewMs(ctx);
  if (!last) return null;
  let late: LateFile[];
  try { late = editedAfterReview(ctx, claimedParts(ctx, receipt.first)); } catch (e) {
    // A timeout refuses the act through the caller. Any other git failure leaves the files unmeasured against the review: refuse, never let the throw end the hook.
    if (ctx.gitTimedOut(e)) throw e;
    return { problem: 'the files changed since the last review could not be read here (no commit to measure from, or git failed) - run review-code again, then write a new receipt with scripts/receipt.js commit', branch: 'review-unread' };
  }
  if (!late.length || skippedForHeldTree(ctx)) return null;
  const one = late.length === 1;
  const shown = late.slice(0, 5).map((file) => file.rel).join(', ') + (late.length > 5 ? `, and ${late.length - 5} more` : '');
  const at = late.reduce((newest, file) => Math.max(newest, file.at), 0);
  const why = at ? `changed after the last review of the code covering ${one ? 'it' : 'them'} started (${clockTime(at)})`
    : `${one ? 'is' : 'are'} in no review of the code this session ran (the last, at ${clockTime(last)}, was pointed at other paths, or was a seat whose brief named none of ${one ? 'it' : 'them'} and no \`git diff\` of the whole change)`;
  // for a loop-quality unit: whose verdict the files are measured against, and why a later one does not count
  const units = [...new Set(late.flatMap((file) => file.note))].slice(0, 3);
  return {
    problem: `${shown} ${why}${units.length ? ` (${units.join('; ')})` : ''} - no review saw that version; run review-code on ${one ? 'it' : 'those files'} and copy its Findings field into the receipt${laterReviewsNotCounted(ctx, at)}`,
    next: `run review-code on ${shown}, then write a new receipt with scripts/receipt.js commit`, branch: 'review-stale',
  };
}
