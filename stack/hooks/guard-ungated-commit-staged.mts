// guard-ungated-commit-staged.mts - the versions the index stages, read once per call, and the refusal once that read ate the git budget.
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { BATCH_HEADER, BREAKS_LINE, GIT_OUTPUT_MAX } from './guard-ungated-commit-gate-constants.mts';
import { readGit } from './guard-ungated-commit-git.mts';

// The index, read once per `top` (memoised on the context): every path whose staged version differs from HEAD's, mapped to
// that version's bytes - or to null for a staged removal. A path not in the map has HEAD's blob. One `diff --cached` lists
// the paths (NUL-separated, so no name is mis-split) and one `cat-file --batch` reads them, each `:0:<rel>` on its own line;
// a path holding a newline or a carriage return cannot ride a line-fed batch, so it is read by its own `cat-file blob`, its
// name in argv - never read as a removal. The batch's output is read by each `<oid> <type> <size>` header and its byte count,
// never by lines; a `missing` answer is a staged removal. A git call the budget cut off answers nothing, and reading that
// as 'no staged version' would pass a commit on the tree text alone: a timeout goes up to the retry refusal. Any other
// failure of the batch falls back to the per-file read, so the verdict never rests on a read that did not happen.
export function stagedIndex(ctx: UngatedCommitContext, top: string): Map<string, Buffer | null> {
  const memo = (ctx.stagedMemo ||= new Map());
  const held = memo.get(top);
  if (held) return held.blobs;
  const run = (args: string[], input?: string) => readGit(ctx, args, { cwd: top, maxBuffer: GIT_OUTPUT_MAX.blobs, ...(input === undefined ? {} : { input }) });
  const blobs = new Map<string, Buffer | null>();
  let names: string[] = [];
  // A listing that failed without a timeout is no 'nothing staged': the memo is marked `unlisted` and stagedBlob reads each path by itself, as it did before.
  try { names = run(['diff', '--cached', '--name-only', '--no-renames', '-z']).toString('utf8').split('\0').filter(Boolean); } catch (e) { if (ctx.gitTimedOut(e)) throw e; memo.set(top, { count: 0, blobs, unlisted: true }); return blobs; }
  const own = (rel: string): Buffer | null => { try { return run(['cat-file', 'blob', `:0:${rel}`]); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return removedOrThrow(run, rel, e); } };
  const lined = names.filter((name) => !BREAKS_LINE.test(name));
  for (const rel of names) if (BREAKS_LINE.test(rel)) blobs.set(rel, own(rel));
  if (lined.length) {
    let batch: Map<string, Buffer | null> | null = null;
    try { batch = batchBlobs(lined, run(['cat-file', '--batch'], lined.map((n) => `:0:${n}\n`).join(''))); } catch (e) { if (ctx.gitTimedOut(e)) throw e; /* an unreadable batch: each file by itself, below */ }
    for (const rel of lined) blobs.set(rel, batch ? (batch.get(rel) ?? null) : own(rel));
  }
  memo.set(top, { count: names.length, blobs });
  return blobs;
}

// `cat-file --batch`'s answer for `names`, in order: a blob's bytes, null for a `missing` object or one that is no blob (a
// submodule's commit). A header or a count that does not fit throws, and the caller reads each file by itself.
function batchBlobs(names: string[], out: Buffer): Map<string, Buffer | null> {
  const got = new Map<string, Buffer | null>();
  let at = 0;
  for (const rel of names) {
    const end = out.indexOf(0x0a, at);
    if (end < 0) throw new Error('cat-file --batch: the answer ended early');
    const head = out.toString('utf8', at, end);
    at = end + 1;
    if (head.endsWith(' missing')) { got.set(rel, null); continue; }
    const m = BATCH_HEADER.exec(head);
    if (!m) throw new Error('cat-file --batch: an unread header');
    const size = Number(m[2]);
    if (at + size > out.length) throw new Error('cat-file --batch: the answer ended early');
    got.set(rel, m[1] === 'blob' ? out.subarray(at, at + size) : null);
    at += size + 1;
  }
  return got;
}

// The version of `rel` the index stages when it differs from HEAD's, or null - none of its own, or a staged removal.
export function stagedBlob(ctx: UngatedCommitContext, top: string, rel: string): Buffer | null {
  const blobs = stagedIndex(ctx, top);
  if (!(ctx.stagedMemo?.get(top)?.unlisted)) return blobs.get(rel) ?? null;
  if (!blobs.has(rel)) blobs.set(rel, stagedBlobOwn(ctx, top, rel));
  return blobs.get(rel) ?? null;
}

// The per-file read of one path, two calls: `diff --cached --quiet` says whether the index stages a version of its own, `cat-file blob` reads it.
// Used only where the listing could not be read. A timeout throws to the retry refusal; any other failure reads as a removal, as it always did.
function stagedBlobOwn(ctx: UngatedCommitContext, top: string, rel: string): Buffer | null {
  const run = (args: string[]) => readGit(ctx, args, { cwd: top, maxBuffer: GIT_OUTPUT_MAX.list });
  try { run(['diff', '--cached', '--quiet', '--', `:(literal)${rel}`]); return null; } catch (e) { if (ctx.gitTimedOut(e)) throw e; /* the index stages a version */ }
  try { return run(['cat-file', 'blob', `:0:${rel}`]); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return removedOrThrow(run, rel, e); }
}

// A `cat-file blob` that failed without a timeout is a staged removal only where the index holds no entry for the path. An entry it holds and
// git could not read is no removal: reading it as one dropped the staged version from the review check, so a file whose tree text a
// review saw passed with an unreviewed version staged. That throws (the caller refuses the call as unmeasured); a listing that fails
// throws too.
function removedOrThrow(run: (args: string[]) => Buffer, rel: string, failed: unknown): null {
  if (run(['ls-files', '--stage', '-z', '--', `:(literal)${rel}`]).length) throw failed;
  return null;
}

// The refusal once the staged read finished and the budget ran out later: reading the index again repeats the same cost, so
// the text says a retry will not pass. It reads no git.
export const budgetSpentBlock = (count: number): string =>
  `Blocked: git commit - the guard read ${count} staged files, and its git budget ran out before it finished judging them. A retry will not pass: the read costs the same each time. Split the commit into smaller ones, or commit the deletions first.`;

// That refusal and its route for a timed-out call, or null where no staged read finished (the plain retry text stands).
export function budgetSpent(ctx: UngatedCommitContext): { text: string, route: string } | null {
  const done = [...(ctx.stagedMemo ? ctx.stagedMemo.values() : [])].filter((d) => !d.unlisted && d.count > 0);
  if (!done.length) return null;
  return { text: budgetSpentBlock(Math.max(...done.map((d) => d.count))), route: 'split the commit into smaller ones, or commit the deletions first' };
}

// The versions of `rel` the commit may take in: the work tree's, and the index's as well when it stages one of its own -
// a plain commit takes the index, `-a`, a named path or a chained add the tree - so a file the two differ on passes the
// snapshot only when a review saw both (2026-10-22: the snapshot read the tree alone, so staging an unreviewed version
// and putting the reviewed text back in the tree passed).
export function versionsCommitted(ctx: UngatedCommitContext, top: string, rel: string): Buffer[] {
  const out: Buffer[] = [];
  try { out.push(fs.readFileSync(path.join(top, rel))); } catch { /* not in the tree */ }
  const [inTree] = out;
  const staged = stagedBlob(ctx, top, rel);
  if (staged && !(inTree && staged.equals(inTree))) out.push(staged);
  return out;
}
