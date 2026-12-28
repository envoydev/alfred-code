// guard-ungated-commit-late.mts - what changed behind the user's pick, behind a review or behind a receipt's head. What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import type { CodeReview, LateFile, ReceiptOpts } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { CLOCK_SLACK_MS, FILE_COUNT, GIT_OUTPUT_MAX, LOOP_PARTS, PLAIN_PATHS, TESTS_PART, TYPED_SNAPSHOT_MS } from './guard-ungated-commit-gate-constants.mts';
import { readGitText } from './guard-ungated-commit-git.mts';
import { ownPrefixes, realPathOr } from './guard-ungated-commit-places.mts';
import { sentSince } from './guard-ungated-commit-push.mts';
import { proseOnly, specPaths } from './guard-ungated-commit-receipts.mts';
import { clockTime, timedCodeReviews } from './guard-ungated-commit-reviews.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';
import { stagedBlob, versionsCommitted } from './guard-ungated-commit-staged.mts';
import { commitSet, commitSetFromBar } from './guard-ungated-commit-take-in.mts';

// The files the act takes in that changed after `at` - prose too, since the user's pick approved the whole diff - with
// the receipt check's 2s slack. A commit takes in its own set (commitSet): a file gone from the tree whose index stages a
// version of its own counts, its time unknown. A publish takes in the local commits no remote-tracking ref holds
// (sentSince) - and a publish with no commit in its command only those, never the uncommitted tree, which it does not send.
export function changedSince(ctx: UngatedCommitContext, at: number, publish = false): string[] {
  const out: string[] = [];
  if (ctx.commitMatch) {
    const set = commitSetFromBar(ctx);
    const top = realPathOr(set.top);
    for (const rel of [...set.tracked.keys(), ...set.untracked]) {
      let changed;
      try { changed = fs.statSync(path.join(top, rel)).mtimeMs; } catch {
        if (!stagedBlob(ctx, top, rel)) continue;
        changed = Infinity;
      }
      if (changed > at + CLOCK_SLACK_MS) out.push(rel);
    }
  }
  if (publish || !ctx.commitMatch) for (const rel of sentSince(ctx, at)) if (!out.includes(rel)) out.push(rel);
  return out;
}

// The files this commit takes in that changed after the newest review COVERING each started, or that no review covered
// - a version no review saw (2026-10-22, a side agent's note; the user's ruling 'After the last edit'; a review pointed at
// paths covers those alone, the ruling 'Match path targets'), each as { rel, at }. The 2s slack is the receipt check's.
// A file gone from the tree whose index still stages a version of its own is late whatever the times say: that version is
// committed and its time is unknown (a staged removal commits no content and is skipped). A file a review's snapshot saw
// with the content it holds now passes whatever its time says: a stash and pop or a branch round-trip moved the time,
// not the code (a third side note; the user's ruling 'Snapshot at review' - hook-prelude.mts snapshotReview).
// `claimed`: the loop-quality types the receipt's line names (null: it names no review). A unit of another type does not count.
export function editedAfterReview(ctx: UngatedCommitContext, claimed: ReadonlySet<string> | null = null): LateFile[] {
  const set = commitSetFromBar(ctx);
  const top = realPathOr(set.top);
  const all = timedCodeReviews(ctx);
  const counts = (r: CodeReview) => !r.loop || !claimed || claimed.has(r.loop.part);
  const reviews = all.filter(counts);
  const word = (part: string) => LOOP_PARTS[part] ?? part.replace('-quality', '');
  const late: LateFile[] = [];
  for (const rel of [...set.tracked.keys(), ...set.untracked]) {
    if (proseOnly([rel])) continue;
    const abs = path.join(top, rel);
    let changed;
    try { changed = fs.statSync(abs).mtimeMs; } catch {
      if (!stagedBlob(ctx, top, rel)) continue;
      changed = Infinity;
    }
    const covering = reviews.filter((r) => (r.loop ? r.loop.covers(abs) : ctx.reviewCovers(r.targets, abs))).sort((a, b) => b.ts - a.ts);
    const at = covering[0]?.ts ?? 0;
    if (at && changed <= at + CLOCK_SLACK_MS) continue;
    // which unit's verdict the file is measured against, and why a later one does not count for it
    const own = covering[0]?.loop;
    const note = own ? [`the ${word(own.part)} verdict at ${clockTime(at)} came before the change`] : [];
    for (const r of all) {
      if (!r.loop || r.ts <= at || !r.loop.under(abs)) continue;
      if (!counts(r)) note.push(`the ${word(r.loop.part)} verdict counts where the line names ${word(r.loop.part)}`);
      else if (r.loop.part === TESTS_PART && !r.loop.covers(abs)) note.push('a tests verdict covers test files alone');
    }
    late.push({ rel, at, note });
  }
  if (!late.length) return late;
  // only a snapshot whose call counted vouches: a refused or unfinished call's does not, and one taken for a typed
  // review (no call id) counts beside a typed review that counted, started within two minutes of it
  const { done, typedDone } = transcriptScan(ctx);
  const snaps = ctx.readReviewSnapshots(ctx.projectDir || ctx.root, ctx.payload.session_id)
    .filter((r) => (r.id ? done.has(String(r.id)) : typedDone.some((t) => Math.abs(t - Number(r.ts)) <= TYPED_SNAPSHOT_MS)));
  return late.filter((f) => {
    const versions = versionsCommitted(ctx, top, f.rel);
    return !(versions.length && versions.every((v) => ctx.heldByReview(snaps, path.join(top, f.rel), v)));
  });
}

// Why a head: that names an ANCESTOR of HEAD does not cover this act - or null when it does: no merge since it (a
// merge brings in work no review saw), every commit since it made after the receipt was written (under this review,
// never one that was already there), and every file those commits and this act take in inside the reviewed set - the
// paths spec: names, or, when it gives only a count, no more files than that count.
export function batchProblem(ctx: UngatedCommitContext, h: string, spec: unknown, opts: ReceiptOpts | undefined): string | null {
  const top = ctx.gitTop || ctx.root;
  const run = (args: string[]) => readGitText(ctx, [...PLAIN_PATHS, ...args], { cwd: top, maxBuffer: GIT_OUTPUT_MAX.list });
  const different = 'the review ran against a different commit';
  try { run(['merge-base', '--is-ancestor', h, 'HEAD']); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return different; }
  const fresh = 'review the tree as it stands and write head: as the output of git rev-parse HEAD';
  const files: Set<string> = new Set();
  try {
    if (run(['rev-list', '--merges', `${h}..HEAD`]).trim()) return `a merge landed since it and brings in work the review never saw - ${fresh}`;
    const floor = opts && opts.receiptMtimeMs ? Math.floor((opts.receiptMtimeMs - CLOCK_SLACK_MS) / 1000) : 0;
    if (floor && run(['log', '--format=%ct', `${h}..HEAD`]).split('\n').some((t) => t && Number(t) < floor)) {
      return `a commit since it was made before this receipt was written, so the review never covered it - ${fresh}`;
    }
    for (const f of run(['diff', '--name-only', '-z', h, 'HEAD']).split('\0')) if (f) files.add(f);
  } catch (e) { if (ctx.gitTimedOut(e)) throw e; return different; }
  if (opts && opts.countAgainstTree) {
    try { const s = commitSet(ctx); for (const f of s.tracked.keys()) files.add(f); for (const f of s.untracked) files.add(f); } catch (e) { if (ctx.gitTimedOut(e)) throw e; /* unborn or unreadable: the commits alone */ }
  }
  const own = ownPrefixes(ctx, top);
  for (const f of [...files]) if (own.some((p) => f.startsWith(p))) files.delete(f);
  const listed = specPaths(spec);
  const count = FILE_COUNT.exec(String(spec || ''));
  if (listed.length && (!count || listed.length >= Number(count[1]))) {
    const covered = (f: string) => listed.some((p) => p === f || (p.endsWith('/') && f.startsWith(p)) || f.endsWith(`/${p}`));
    const outside = [...files].filter((f) => !covered(f));
    return outside.length ? `the commits since it and this act take in ${outside.slice(0, 5).join(', ')}${outside.length > 5 ? ', ...' : ''}, which spec: never names - ${fresh}` : null;
  }
  if (!count) return `${different} - a receipt covering a batch of commits names its reviewed set in spec: (<N> files, or the paths)`;
  if (files.size > Number(count[1])) return `the commits since it plus this act take in ${files.size} files, more than the ${count[1]} its spec: covered - ${fresh}`;
  return null;
}
