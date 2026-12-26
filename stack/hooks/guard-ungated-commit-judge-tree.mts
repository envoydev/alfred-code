// guard-ungated-commit-judge-tree.mts - what a receipt says it covers, held against the repository: the head it names, the file set, the probe, the formatter check and the findings.
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import type { Receipt, Refusal, ReviewedTree } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { findingsProblem } from './guard-ungated-commit-findings.mts';
import {
  CLEAN, CLOCK_SLACK_MS, COMMIT_FINDINGS, COMMIT_GATE, EMPTY_SECURITY, FILES_OVER, FILE_COUNT, HEAD, HEAD_SHA, NOT_MEASURED, NOT_RUN, PROBE_LINE, PROBE_WORDS, PUSH_GATE, RUN_AGAIN, SECURITY_WORD,
  SHOWN_QUOTE, SKIPPED_REVIEW, WHOLE_REPO,
} from './guard-ungated-commit-gate-constants.mts';
import { git, readGitText } from './guard-ungated-commit-git.mts';
import { lineWaived } from './guard-ungated-commit-judge-consent.mts';
import { batchProblem } from './guard-ungated-commit-late.mts';
import { receiptWrite } from './guard-ungated-commit-places.mts';
import { proseOnly } from './guard-ungated-commit-receipts.mts';
import { barBase, commitSet, commitSetOn } from './guard-ungated-commit-take-in.mts';

// A first-commit receipt names the branch it was written for (`unborn-branch:`), since `git checkout --orphan` brings the
// empty-tree head: back on another branch. A receipt with no such line comes from an older writer: it holds only while the
// repository has no ref with a commit. Each failed read refuses, naming the read; a timeout is the gate's refusal.
function unbornBranchProblem(ctx: UngatedCommitContext, named: string | null): string | null {
  const now = measured(ctx, () => readGitText(ctx, ['symbolic-ref', '--short', 'HEAD']).trim());
  if (!now) return 'the branch HEAD names could not be read (git symbolic-ref --short HEAD failed) - the first-commit receipt cannot be matched to it';
  if (named !== null) {
    return named.trim() === now ? null : `unborn-branch: ${named.trim()} is not the branch HEAD names now (${now}) - this receipt was written for another first commit; write it again with scripts/receipt.js`;
  }
  const refs = measured(ctx, () => readGitText(ctx, ['for-each-ref', '--count=1', 'refs/']).trim());
  if (refs === null) return 'the refs could not be read (git for-each-ref failed) - a receipt with no unborn-branch: line cannot be matched to this first commit';
  return refs ? 'this receipt carries no unborn-branch: line and the repository already holds a commit - write the receipt again with scripts/receipt.js; if this refusal repeats, run /alfred-code:update to refresh the habits-commit-checkpoint skill' : null;
}

// What `read` gives, or null where git failed. A timeout throws: the caller refuses the act with its retry text.
function measured<T>(ctx: UngatedCommitContext, read: () => T): T | null {
  try { return read(); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return null; }
}

// The tree the review ran against: HEAD, or the empty tree while the repository holds no commit yet, or why the receipt names neither.
export function reviewedTree(ctx: UngatedCommitContext, receipt: Receipt): ReviewedTree | Refusal {
  const head = receipt.field('head');
  if (!head) return { problem: 'no head: line - the review covered a TREE, and without its sha a receipt written before three more edits landed still reads as this diff\'s review' };
  const realHead = measured(ctx, () => git(ctx, 'rev-parse HEAD')) ?? '';
  // While the repository holds no commit yet, the review ran against the empty tree (`barBase`), and `receipt.js` writes that id as head:.
  let unborn = '';
  if (!realHead) {
    // A failure other than a timeout leaves the first commit unmeasured: refuse it, never read it as a born HEAD (the head, branch and count checks below would be skipped).
    const base = measured(ctx, () => barBase(ctx));
    if (base === null) return { problem: `the empty tree this first commit is measured against could not be read here (git failed) - the receipt cannot be matched to this commit; ${RUN_AGAIN}` };
    if (base !== HEAD) unborn = base;
  }
  // The sha is the first 7-64 hex WORD (40 in sha1, 64 in sha256) on the line, lower-cased: stripping every other character read `head: unknown`
  // as no sha at all (it passed), and `head: <sha> (main)` or an upper-case sha as a different one (audit 2026-10-08).
  const named = (HEAD_SHA.exec(head)?.[0] ?? '').toLowerCase();
  if (!named) return { problem: `head: ${head.slice(0, 40)} names no commit sha - write the output of git rev-parse HEAD` };
  const spec = receipt.field('spec');
  if (unborn && !unborn.startsWith(named)) {
    return { problem: `head: ${head} is not the empty tree (${unborn.slice(0, 12)}) this repo's first commit is measured against - the repository holds no commit yet, so write head: with scripts/receipt.js` };
  }
  const branchProblem = unborn ? unbornBranchProblem(ctx, receipt.field('unborn-branch')) : null;
  if (branchProblem) return { problem: branchProblem };
  if (realHead && !realHead.startsWith(named) && !named.startsWith(realHead)) {
    // One receipt covers a reviewed BATCH (habits-commit-checkpoint: clear it 'after the LAST commit'): commit 1 moves
    // HEAD, and demanding head: == HEAD sent three sessions to sed-rewrite head: to a sha the review never ran against
    // (audit 2026-10-10, sessions 5e550063, 5e550024, 5e550142). A head: that is an ANCESTOR of HEAD still names the
    // reviewed tree, and passes when every commit since it, plus what this act takes in, stays inside what the review
    // covered.
    const batch = batchProblem(ctx, named, spec, receipt.opts);
    if (batch) return { problem: `head: ${head} is not this repo's HEAD (${realHead.slice(0, 12)}) - ${batch}` };
  }
  if (!spec) return { problem: 'no spec: line naming the file set reviewed (measured: a receipt asserted a review of a 17-file diff in which 9 files had been read)' };
  return { spec, takenIn: () => (unborn ? commitSetOn(ctx, unborn) : commitSet(ctx)) };
}

// The count is compared for a COMMIT only, against what THIS commit takes in (commitSet, 2.1.6 H2):
// a publish's spec names the commit set leaving the machine, which has nothing to do with what is
// uncommitted here.
export function countRefusal(ctx: UngatedCommitContext, receipt: Receipt, tree: ReviewedTree): Refusal | null {
  const claimed = receipt.opts?.countAgainstTree ? FILE_COUNT.exec(tree.spec) : null;
  if (!claimed) return null;
  // Any failure but a timeout (a buffer past its cap, a missing object, exit 128) leaves the count unmeasured: refuse, never skip the over-count check.
  const set = measured(ctx, tree.takenIn);
  if (!set) return { problem: `${NOT_MEASURED} the spec: count cannot be held to them; ${RUN_AGAIN}` };
  if (!set.count || Number(claimed[1]) >= set.count) return null;
  // U26c: a path word built when the command runs (`${=G1}`, `$F`) cannot be read here, so the count is the whole tree
  const how = set.opaqueWord ? ` - \`${set.opaqueWord.slice(0, SHOWN_QUOTE)}\` is built when the command runs, so the gate counts the whole uncommitted tree; name the paths literally`
    : ' (the index, plus what -a, a chained git add or the paths it names add)';
  return { problem: `spec: claims ${claimed[1]} file(s) but this commit takes in ${set.count}${how} - review the rest, or narrow what this act commits` };
}

export function probeRefusal(_ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  return PROBE_WORDS.test(receipt.text) ? null
    : { problem: 'no live-probe line - a VERIFIED review states what it actually ran, either the quoted output or `NOT RUN - <reason>` (spelled live-probe, live probe or live_probe)' };
}

// The formatter CHECK over what the commit takes in (COMMIT-GATE only): the checkpoint formatted only the files the
// session edited, and a commit shipped an unformatted inherited file that held CI's format gate red for 29.5h (audit
// 2026-10-10, session 5e550140). The receipt records the check and its verdict, `format: <check command> - clean over
// <N> staged files`; a quoted user waiver on the line (`format: skipped - "<their words>"`) stands in for it.
export function formatRefusal(ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  if (!receipt.forCommit) return null;
  const format = receipt.field('format');
  if (lineWaived(ctx, receipt, format) || (format && CLEAN.test(format))) return null;
  return { problem: `${format ? `format: ${format.slice(0, SHOWN_QUOTE)} carries no clean verdict` : 'no format: line'} - a commit receipt records the formatter CHECK run over every staged file, \`format: <the check command> - clean over <N> staged files\` (a project with no formatter: \`format: none configured - clean over <N> staged files\`; the user's own waiver: \`format: skipped - "<their words>"\`)` };
}

// The findings rule the receipt writer enforces: a count above 0 needs `answered:` equal to the act's label.
function ledgerRefusal(ctx: UngatedCommitContext, receipt: Receipt, gate: 'COMMIT-GATE' | 'PUSH-GATE', findings: string | null): Refusal | null {
  const problem = findingsProblem({ gate, findings, answered: receipt.field('answered') || receipt.field('answer'), authorized: receipt.field('authorized') !== null,
    waived: lineWaived(ctx, receipt, findings), ledgerFile: receiptWrite(ctx, COMMIT_FINDINGS) });
  return problem ? { problem } : null;
}

// The review's verdict travels with the receipt: two sessions' reviews closed in prose and no Findings field reached
// the user (audit 2026-10-10, sessions 5e550006, 5e550044). `findings: <count by severity | none>`, or the user's
// quoted waiver, the format: rule.
export function commitFindingsRefusal(ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  if (!receipt.forCommit) return null;
  const findings = receipt.field('findings');
  const said = !!findings && findings.replace(/[-:\s]/g, '') !== '';
  // a findings line that says the review was skipped is a waiver, and a waiver is the user's quoted words
  if ((!said || SKIPPED_REVIEW.test(findings)) && !lineWaived(ctx, receipt, findings)) {
    return { problem: `${said ? `findings: ${findings.slice(0, SHOWN_QUOTE)} skips the review with no waiver the user typed or picked` : 'no findings: line'} - a commit receipt carries the review's Findings field, copied: \`findings: <a count by severity, or none>\` (the user's own waiver: \`findings: skipped - "<their words>"\`)` };
  }
  return ledgerRefusal(ctx, receipt, COMMIT_GATE, findings);
}

// A push carries at least the commits' open findings (the COMMIT-FINDINGS ledger) and, when any are open, the push label.
export function pushFindingsRefusal(ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  return receipt.forPush ? ledgerRefusal(ctx, receipt, PUSH_GATE, receipt.field('findings')) : null;
}

// The security half covers what the commit takes in: a receipt claimed a review over the full 11-file diff while the
// security diff read 4 (audit 2026-10-10, session 5e550038). `security: ... - over <N> files` is held to the set.
export function securityCountRefusal(ctx: UngatedCommitContext, receipt: Receipt, tree: ReviewedTree): Refusal | null {
  const over = receipt.forCommit ? FILES_OVER.exec(receipt.field('security') || '') : null;
  if (!over) return null;
  const set = measured(ctx, tree.takenIn);
  if (!set) return { problem: `${NOT_MEASURED} the security: count cannot be held to them; ${RUN_AGAIN}` };
  return set.count && Number(over[1]) < set.count
    ? { problem: `security: covered ${over[1]} file(s) but this commit takes in ${set.count} - the security half reads the FULL change set, untracked files included` } : null;
}

// A staged file changed AFTER the receipt was written: the review never saw that version - a fix delta committed
// under the review it was meant to get again (audit 2026-10-10, session 5e550037). The receipt's own write time is
// the review's latest moment, with the clock's slack.
export function laterFilesRefusal(ctx: UngatedCommitContext, receipt: Receipt, tree: ReviewedTree): Refusal | null {
  const writtenAt = receipt.forCommit ? receipt.opts?.receiptMtimeMs : 0;
  if (!writtenAt) return null;
  const set = measured(ctx, tree.takenIn);
  if (!set) return { problem: `${NOT_MEASURED} the receipt time cannot be held against them; ${RUN_AGAIN}` };
  const later = [...set.tracked.keys(), ...set.untracked].filter((file) => {
    if (proseOnly([file])) return false;
    try { return fs.statSync(path.resolve(set.top || ctx.gitTop || ctx.root, file)).mtimeMs > writtenAt + CLOCK_SLACK_MS; } catch { return false; }
  });
  return later.length
    ? { problem: `${later.slice(0, 3).join(', ')}${later.length > 3 ? ` and ${later.length - 3} more` : ''} changed after this receipt was written - the review never saw that version; review the delta again (the same reviewer) and rewrite the receipt` } : null;
}

// The probe's SCOPE (push only - opts.touchedProjects is set only for PUSH-GATE): a receipt
// naming one project's narrow run passed both gates once and CI broke right after the push.
// Required only when the probe actually ran something AND the commit set going out touches
// more than one identifiable project - a NOT RUN probe, a single-project push, or a pure docs
// diff names nothing extra (audit 2026-10-10, sessions 5e550064 and 5e550036: three one-project pushes were asked for the line).
export function scopeRefusal(_ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  const projects = receipt.opts?.touchedProjects ?? [];
  if (projects.length <= 1 || NOT_RUN.test(PROBE_LINE.exec(receipt.text)?.[1] || '')) return null;
  const scope = receipt.field('scope');
  if (!scope) return { problem: `this push touches ${projects.join(', ')} - no scope: line names what the probe covered (workspace, or the project list it ran)` };
  if (WHOLE_REPO.test(scope)) return null;
  const named = scope.toLowerCase();
  const missing = projects.filter((project) => !named.includes(project.toLowerCase()));
  return missing.length ? { problem: `scope: ${scope} - this push also touches ${missing.join(', ')}, which the probe never ran` } : null;
}

// A security-flavored VERIFIED line must name what it checked - alfred-security.md's honesty
// rule calls a one-line 'no findings' nod not a review. Skipped when the review is `carried:`
// from an earlier session - the categories were named THEN, not now.
export function securityNamedRefusal(_ctx: UngatedCommitContext, receipt: Receipt): Refusal | null {
  if (!SECURITY_WORD.test(receipt.first) || receipt.field('carried')) return null;
  const security = receipt.field('security');
  return !security || EMPTY_SECURITY.test(security)
    ? { problem: 'the VERIFIED line claims a security review but no security: line names the categories checked (auth, secrets, injection, data-access, ...) - an empty list is not a review' } : null;
}
