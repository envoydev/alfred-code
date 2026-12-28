// guard-ungated-commit-review-names.mts - the reviews a line names, read by kind, and the loop types it claims. What the hook is for: see guard-ungated-commit-command.mts.
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { REVIEW_NAMED_RE } from './guard-ungated-commit-constants.mts';
import { LOOP_PARTS, REVIEW } from './guard-ungated-commit-gate-constants.mts';

// Which skills ran in THIS session, by bare name, is the whole-session transcript scan's to say: the model's Skill call,
// or the harness's `<command-name>` row a skill the user TYPED leaves (measured: slash-run loops, zero Skill events). Only
// the NAME proves a review: any skill load once passed for one, so a receipt could claim a review that never ran
// (2026-10-22). The tool-usage ledger is no evidence (the user's 'Fix ALL left gaps', 2026-10-22): its row is written at
// PreToolUse and carries no target, no result and no refusal, so a review past the transcript scan is a review to run again.
// The reviews a VERIFIED line names, and of those the ones no run in this session meets, both sides read by kind -
// `verify-code` is met by `task-verify-code`, never by another skill.
// a name with no kind is none: a prelude without the review words gives every name null, and null matched null (review 2026-10-23)
export const reviewsNamed = (ctx: UngatedCommitContext, line: unknown): string[] =>
  [...new Set([...String(line).matchAll(REVIEW_NAMED_RE)].map((m) => ctx.reviewKind(m[0])).filter((kind): kind is string => Boolean(kind)))];

// What each name on the line asks for, read with the words behind it: 'loop-quality tests' asks for the tests type, not for any run of
// the loop.
export function kindsNamed(ctx: UngatedCommitContext, line: unknown): string[] {
  return [...new Set([...String(line).matchAll(REVIEW_NAMED_RE)]
    .flatMap((m) => ctx.reviewsAsked(m[0], String(line).slice(m.index + m[0].length), String(line).slice(0, m.index))).filter((kind): kind is string => Boolean(kind)))];
}

// The loop-quality types a line claims, as unit parts: none where it names another review and no loop, so a loop unit carries no
// other review's claim. null where it names no review at all, and every unit counts.
export function claimedParts(ctx: UngatedCommitContext, line: unknown): Set<string> | null {
  const kinds = kindsNamed(ctx, line);
  if (!kinds.length) return null;
  return new Set(kinds.flatMap((kind) => (kind === REVIEW.loop ? Object.keys(LOOP_PARTS) : /^loop-/.test(kind) ? [kind.slice(5)] : [])));
}

// For each type in `notRun` that a word behind or before a review's name asked for: that word, and how to take it out of the claim.
export function typeWords(ctx: UngatedCommitContext, line: unknown, notRun: readonly string[]): string[] {
  const read = new Map([...String(line).matchAll(REVIEW_NAMED_RE)]
    .flatMap((m) => ctx.reviewsRead(m[0], String(line).slice(m.index + m[0].length), String(line).slice(0, m.index))));
  return notRun.filter((kind) => read.get(kind)).map((kind) => ` - '${read.get(kind)}' was read as the ${kind} type - where it claimed no run, split the line with ';' before it`);
}
