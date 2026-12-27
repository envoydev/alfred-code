// guard-ungated-commit-reviews.mts - the reviews of the code this session ran, against the ones a receipt's line names. What the hook is for: see guard-ungated-commit-command.mts.
import type { CodeReview } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { REVIEW, SHOWN_ANSWER } from './guard-ungated-commit-gate-constants.mts';
import { kindsNamed, reviewsNamed } from './guard-ungated-commit-review-names.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';

export function reviewsNotRun(ctx: UngatedCommitContext, line: unknown): string[] {
  const named = kindsNamed(ctx, line);
  if (!named.length) return [];
  const ran = new Set([...transcriptScan(ctx).ran].map(ctx.reviewKind));
  return named.filter((n) => !ran.has(n));
}

// Did ANY review of the code run in this session: a review skill (the model's call or the user's typed command - a plan
// review reads no code, so verify-plan alone is none) or a verifier / reviewer seat.
export function codeReviewRan(ctx: UngatedCommitContext): boolean {
  const s = transcriptScan(ctx);
  if (s.reviewSeat) return true;
  return [...s.ran].some((n) => { const k = ctx.reviewKind(n); return k !== REVIEW.verifyPlan && reviewsNamed(ctx, k).length > 0; });
}

// The reviews of the code this session ran that carry a time, each with what it covered (null: the whole change).
export function timedCodeReviews(ctx: UngatedCommitContext): CodeReview[] {
  return transcriptScan(ctx).codeReviews.filter((r) => r.ts > 0);
}

// When the newest review of the code in this session started (ms) - 0 when none carries a time, which judges nothing.
export function lastCodeReviewMs(ctx: UngatedCommitContext): number {
  const times = timedCodeReviews(ctx).map((r) => r.ts);
  return times.length ? times.reduce((a, b) => Math.max(a, b), -Infinity) : 0;
}

// A time of the day as a refusal names it: hours and minutes, local time.
export const clockTime = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);

// A review of the code started after `at` that did not count, with why: it was pointed at words that name no path from its
// cwd (it covers none of the change), or it ended with no `Findings:` line. Without this the refusal names only the older
// review's time, and the same review is run again to the same end. One sentence for each such review, or ''.
export function laterReviewsNotCounted(ctx: UngatedCommitContext, at: number): string {
  const scan = transcriptScan(ctx);
  const out: string[] = [];
  for (const r of scan.codeReviews) {
    if (r.ts <= at || r.args === undefined || !r.args.trim() || !r.targets || r.targets.length) continue;
    out.push(`the review at ${clockTime(r.ts)} was pointed at ${JSON.stringify(r.args.trim().slice(0, SHOWN_ANSWER))}, which names no path from ${r.base || ctx.root}, so it covers none of these files - name the files or a folder`);
  }
  for (const u of scan.unprovenAt) {
    if (u.ts <= at) continue;
    out.push(`the ${u.review} at ${clockTime(u.ts)} reached no \`Findings:\` line, so it did not count - print its report with that line as text`);
  }
  // Capped as the late-file list is: the first three, then a count.
  const shown = out.slice(0, 3).join('; ') + (out.length > 3 ? `; and ${out.length - 3} more` : '');
  return out.length ? `. Also: ${shown}` : '';
}
