// guard-ungated-commit-steps-3.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-ungated-commit-command.mts, whose `main` it was lifted out of (Rule L). It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Call, CodeReview, CommitMatch, CommitSet, ReceiptOpts, Scope } from './guard-ungated-commit-types.mts';
import { INDEX_MOVER, PUSH_SET_FLAG, PUSH_VALUE_OPT, TEST_FILE, commitArgs, proseOnly, specPaths, underExcluded } from './guard-ungated-commit-receipts.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { transcriptScan, timedCodeReviews } from './guard-ungated-commit-steps-2.mts';
import { git, preExisting, pushTouchedProjects, ownPrefixes } from './guard-ungated-commit-steps-1.mts';

const require = createRequire(import.meta.url);

// The files the act takes in that changed after `at` - prose too, since the user's pick approved the whole diff - with
// the receipt check's 2s slack. A commit takes in its own set (commitSet): a file gone from the tree whose index stages a
// version of its own counts, its time unknown. A publish takes in the local commits no remote-tracking ref holds
// (sentSince) - and a publish with no commit in its command only those, never the uncommitted tree, which it does not send.
export function changedSince(ctx: UngatedCommitContext, at: number, publish = false): string[] {
  const out: string[] = [];
  if (ctx.commitMatch) {
    const set = commitSetFromBar(ctx);
    let top = set.top;
    try { top = fs.realpathSync.native(set.top); } catch { /* the path as git gave it */ }
    for (const rel of [...set.tracked.keys(), ...set.untracked]) {
      let changed;
      try { changed = fs.statSync(path.join(top, rel)).mtimeMs; } catch {
        if (!stagedBlob(ctx, top, rel)) continue;
        changed = Infinity;
      }
      if (changed > at + 2000) out.push(rel);
    }
  }
  if (publish || !ctx.commitMatch) for (const rel of sentSince(ctx, at)) if (!out.includes(rel)) out.push(rel);
  return out;
}

// What a publish sends, as the `git log` positives: a git push's own sources (`wip.pushTargets`, the parse refuseWipPush already
// runs - the checked-out branch for a bare push, each named branch, tag or revision, every local branch for `--all` / `--mirror`), HEAD for a
// push naming no branch (a delete) and for a forge act (a merge or a pull request, whose real head the receipt's own check reads).
// `pushTargets` drops a `refs/tags/` source, so those are read from the same `pushPositionals` words; `--tags` and `--mirror` add every
// tag. A push the reader could not read, or one hidden in a substitution, sends every local branch and tag. Without the wip helper the
// sources cannot be read: that throws, and the caller refuses the receipt as unmeasured.
export function sentSources(ctx: UngatedCommitContext): { branches: boolean, tags: boolean, revs: string[] } {
  const pushes = ctx.calls.filter((c) => c.sub === 'push');
  if (!ctx.publishMatch || !ctx.publishMatch.git) return { branches: false, tags: false, revs: ['HEAD'] };
  if (ctx.publishMatch.hidden || !pushes.length || pushes.some((c) => c.opaque)) return { branches: true, tags: true, revs: ['HEAD'] };
  const wip = require('./guard-ungated-commit-wip.mts') as typeof import('./guard-ungated-commit-wip.mts');
  const revs: string[] = [];
  let branches = false;
  let tags = false;
  for (const c of pushes) {
    const argv = c.argv || [];
    if (argv.some((a) => a === '--tags' || a === '--mirror')) tags = true;
    const found = wip.pushTargets(argv, '', null, []);
    if (found.kind === 'all') { branches = true; continue; }
    const named = found.targets.map((t) => t.src);
    // a tag source, or a source sent to a tag (`<src>:refs/tags/x`), which pushTargets drops; a delete sends no commit, whatever it names
    if (!wip.pushDeletes(argv)) {
      for (const spec of wip.pushPositionals(argv).slice(1)) {
        const body = spec.replace(/^\+/, '');
        const cut = body.indexOf(':');
        const src = cut < 0 ? body : body.slice(0, cut);
        const dst = cut < 0 ? '' : body.slice(cut + 1);
        if (src !== '' && (src.startsWith('refs/tags/') || dst.startsWith('refs/tags/'))) named.push(src);
      }
    }
    for (const src of named.length ? named : ['HEAD']) if (!revs.includes(src)) revs.push(src);
  }
  return { branches, tags, revs: revs.length ? revs : ['HEAD'] };
}

// The files of the local commits made after `at` that no remote-tracking ref holds - what a publish sends that the pick never saw.
// `--not --remotes`, never `@{u}`: a branch with no upstream still has a defined set (every commit no remote holds), where `@{u}` fails.
// The commit's own time (%ct, seconds) against the same 2s slack. A commit that lists no file (a merge, an empty commit) is named by its
// short sha, since it brings in work the pick never saw. A git failure throws: a timeout is the caller's refusal, and any other failure
// (a source that does not resolve included) leaves the pick unmeasured, which the caller refuses too.
export function sentSince(ctx: UngatedCommitContext, at: number): string[] {
  const { branches, tags, revs } = sentSources(ctx);
  // the closing `--` reads each source as a revision: a branch named like a top-level file (`main` beside a file `main`) is not ambiguous
  const args = ['-c', 'core.quotePath=false', 'log', '--format=%x01%ct %h', '--name-only', ...(branches ? ['--branches'] : []), ...(tags ? ['--tags'] : []), '--not', '--remotes', '--not', '--end-of-options', ...revs, '--'];
  const text = execFileSync(...ctx.gitSafe(args, {
    cwd: ctx.gitTop || ctx.root, timeout: ctx.gitTimeout(), maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  })).toString('utf8');
  const out: string[] = [];
  for (const block of text.split('\x01').slice(1)) {
    const [head = '', ...names] = block.split('\n');
    const [time = '', sha = ''] = head.split(' ');
    if (Number(time) * 1000 <= at + 2000) continue;
    const files = names.filter(Boolean);
    for (const f of files.length ? files : [`commit ${sha}`]) if (!out.includes(f)) out.push(f);
  }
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
export function editedAfterReview(ctx: UngatedCommitContext, claimed: ReadonlySet<string> | null = null) {
  const set = commitSetFromBar(ctx);
  let top = set.top;
  try { top = fs.realpathSync.native(set.top); } catch { /* the path as git gave it */ }
  const all = timedCodeReviews(ctx);
  const counts = (r: CodeReview) => !r.loop || !claimed || claimed.has(r.loop.part);
  const reviews = all.filter(counts);
  const word = (part: string) => (part === 'test-coverage-quality' ? 'tests' : part.replace('-quality', ''));
  const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);
  const late: Array<{ rel: string, at: number, note: string[] }> = [];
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
    if (at && changed <= at + 2000) continue;
    // which unit's verdict the file is measured against, and why a later one does not count for it
    const own = covering[0]?.loop;
    const note = own ? [`the ${word(own.part)} verdict at ${hhmm(at)} came before the change`] : [];
    for (const r of all) {
      if (!r.loop || r.ts <= at || !r.loop.under(abs)) continue;
      if (!counts(r)) note.push(`the ${word(r.loop.part)} verdict counts where the line names ${word(r.loop.part)}`);
      else if (r.loop.part === 'test-coverage-quality' && !r.loop.covers(abs)) note.push('a tests verdict covers test files alone');
    }
    late.push({ rel, at, note });
  }
  if (!late.length) return late;
  // only a snapshot whose call counted vouches: a refused or unfinished call's does not, and one taken for a typed
  // review (no call id) counts beside a typed review that counted, started within two minutes of it
  const { done, typedDone } = transcriptScan(ctx);
  const snaps = ctx.readReviewSnapshots(ctx.projectDir || ctx.root, ctx.payload.session_id)
    .filter((r) => (r.id ? done.has(String(r.id)) : typedDone.some((t) => Math.abs(t - Number(r.ts)) <= 120000)));
  return late.filter((f) => {
    const versions = versionsCommitted(ctx, top, f.rel);
    return !(versions.length && versions.every((v) => ctx.heldByReview(snaps, path.join(top, f.rel), v)));
  });
}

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
  const run = (args: string[], input?: string) => execFileSync(...ctx.gitSafe(args, { cwd: top, timeout: ctx.gitTimeout(), maxBuffer: 256 * 1024 * 1024, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], ...(input === undefined ? {} : { input }) }));
  const blobs = new Map<string, Buffer | null>();
  let names: string[] = [];
  // A listing that failed without a timeout is no 'nothing staged': the memo is marked `unlisted` and stagedBlob reads each path by itself, as it did before.
  try { names = run(['diff', '--cached', '--name-only', '--no-renames', '-z']).toString('utf8').split('\0').filter(Boolean); } catch (e) { if (ctx.gitTimedOut(e)) throw e; memo.set(top, { count: 0, blobs, unlisted: true }); return blobs; }
  const own = (rel: string): Buffer | null => { try { return run(['cat-file', 'blob', `:0:${rel}`]); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return removedOrThrow(run, rel, e); } };
  const lined = names.filter((n) => !/[\r\n]/.test(n));
  for (const rel of names) if (/[\r\n]/.test(rel)) blobs.set(rel, own(rel));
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
    const m = /^[0-9a-f]{40,64} (\w+) (\d+)$/.exec(head);
    if (!m) throw new Error('cat-file --batch: an unread header');
    const size = Number(m[2]);
    if (at + size > out.length) throw new Error('cat-file --batch: the answer ended early');
    got.set(rel, m[1] === 'blob' ? out.subarray(at, at + size) : null);
    at += size + 1;
  }
  return got;
}

// The version of `rel` the index stages when it differs from HEAD's, or null - none of its own, or a staged removal.
function stagedBlob(ctx: UngatedCommitContext, top: string, rel: string): Buffer | null {
  const blobs = stagedIndex(ctx, top);
  if (!(ctx.stagedMemo?.get(top)?.unlisted)) return blobs.get(rel) ?? null;
  if (!blobs.has(rel)) blobs.set(rel, stagedBlobOwn(ctx, top, rel));
  return blobs.get(rel) ?? null;
}
// The per-file read of one path, two calls: `diff --cached --quiet` says whether the index stages a version of its own, `cat-file blob` reads it.
// Used only where the listing could not be read. A timeout throws to the retry refusal; any other failure reads as a removal, as it always did.
function stagedBlobOwn(ctx: UngatedCommitContext, top: string, rel: string): Buffer | null {
  const run = (args: string[]) => execFileSync(...ctx.gitSafe(args, { cwd: top, timeout: ctx.gitTimeout(), maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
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
function versionsCommitted(ctx: UngatedCommitContext, top: string, rel: string): Buffer[] {
  const out: Buffer[] = [];
  try { out.push(fs.readFileSync(path.join(top, rel))); } catch { /* not in the tree */ }
  const staged = stagedBlob(ctx, top, rel);
  if (staged && (!out.length || !staged.equals((out[0] as Buffer)))) out.push(staged);
  return out;
}

// Why a head: that names an ANCESTOR of HEAD does not cover this act - or null when it does: no merge since it (a
// merge brings in work no review saw), every commit since it made after the receipt was written (under this review,
// never one that was already there), and every file those commits and this act take in inside the reviewed set - the
// paths spec: names, or, when it gives only a count, no more files than that count.
export function batchProblem(ctx: UngatedCommitContext, h: string, spec: unknown, opts: ReceiptOpts | undefined) {
  const top = ctx.gitTop || ctx.root;
  const run = (args: string[]) => execFileSync(...ctx.gitSafe(['-c', 'core.quotePath=false', ...args], { cwd: top, timeout: ctx.gitTimeout(), maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8');
  const different = 'the review ran against a different commit';
  try { run(['merge-base', '--is-ancestor', h, 'HEAD']); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return different; }
  const fresh = 'review the tree as it stands and write head: as the output of git rev-parse HEAD';
  const files: Set<string> = new Set();
  try {
    if (run(['rev-list', '--merges', `${h}..HEAD`]).trim()) return `a merge landed since it and brings in work the review never saw - ${fresh}`;
    const floor = opts && opts.receiptMtimeMs ? Math.floor(opts.receiptMtimeMs / 1000) - 2 : 0;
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
  const count = /(\d+)\s*files?\b/i.exec(String(spec || ''));
  if (listed.length && (!count || listed.length >= Number(count[1]))) {
    const covered = (f: string) => listed.some((p) => p === f || (p.endsWith('/') && f.startsWith(p)) || f.endsWith(`/${p}`));
    const outside = [...files].filter((f) => !covered(f));
    return outside.length ? `the commits since it and this act take in ${outside.slice(0, 5).join(', ')}${outside.length > 5 ? ', ...' : ''}, which spec: never names - ${fresh}` : null;
  }
  if (!count) return `${different} - a receipt covering a batch of commits names its reviewed set in spec: (<N> files, or the paths)`;
  if (files.size > Number(count[1])) return `the commits since it plus this act take in ${files.size} files, more than the ${count[1]} its spec: covered - ${fresh}`;
  return null;
}

// touchedProjects is computed only for PUSH-GATE - it drives the diff-vs-upstream git call the
// scope check needs, and a COMMIT-GATE receipt is never judged against it.
export const receiptOpts = (ctx: UngatedCommitContext, name: string, receiptMtimeMs = 0) => ({
  gate: name,
  countAgainstTree: name === 'COMMIT-GATE',
  touchedProjects: name === 'PUSH-GATE' ? pushTouchedProjects(ctx) : null,
  receiptMtimeMs,
});

// --- what a push names, for the PUBLISH gate of guard-ungated-commit-command.mts ----------
// Pushing and merging are what put the work where other people and CI get it, and until this
// existed nothing gated either: replayed across four bundles, every `git push` and `gh pr merge`
// passed every guard. In one session the FIRST state-changing act published unpushed commits 18
// minutes before any receipt existed, and 40 files reached a shared `develop` ungated.
// `ahead` reads HEAD against ITS upstream, so a push of another ref - `git push origin feature`, `feature:main`, a tag -
// or of a set (`--all`, `--tags`, `--mirror`, `--follow-tags`) was judged by a level HEAD and ran ungated (audit
// 2026-10-08, replayed). Only the current branch, HEAD or `@` pushed under its own name rides the upstream reading.
export function pushNamesOtherRefs(ctx: UngatedCommitContext, argv: unknown[]) {
  let branch = '';
  try { branch = git(ctx, 'rev-parse --abbrev-ref HEAD'); } catch { branch = ''; }
  const own = new Set(['HEAD', '@', ...(branch && branch !== 'HEAD' ? [branch, `refs/heads/${branch}`] : [])]);
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (a === '--') { positional.push(...argv.slice(i + 1).map(String)); break; }
    if (PUSH_SET_FLAG.test(a)) return true;
    if (PUSH_VALUE_OPT.has(a)) { i++; continue; }
    if (!a.startsWith('-')) positional.push(a);
  }
  return positional.slice(1).some((spec) => {
    const s = spec.replace(/^\+/, '');
    const cut = s.indexOf(':');
    const src = cut < 0 ? s : s.slice(0, cut);
    const dst = cut < 0 ? null : s.slice(cut + 1);
    return !own.has(src) || (dst !== null && !own.has(dst));
  });
}

// A receipt written before this session began is another session's decision (the dispatch guard's APPROVAL rule): a
// push does not move HEAD, so one receipt opened every later push of that head for 2h, in any session (audit
// 2026-10-08). The commit receipt takes the same floor (audit 2026-10-20 H4: a WAIVED one carries no `head:`, so it opened
// every session's commits for 2h). birthtime counts only where the filesystem reports it (a fallback equal to the ctime is
// unknown).
export function sessionStartMs(ctx: UngatedCommitContext) {
  try {
    const st = fs.statSync(String(ctx.payload.transcript_path || ''));
    return st.birthtimeMs && st.birthtimeMs !== st.ctimeMs ? st.birthtimeMs : 0;
  } catch { return 0; }
}

export function lineFinding(ctx: UngatedCommitContext, file: string, text: string, lineNo: number) {
  if (/^(<{7}|>{7}) /.test(text)) return 'a conflict marker';
  if (ctx.SECRET_SHAPE.test(text) || ctx.PEM_PRIVATE.test(text)) return 'a credential-shaped literal';
  const hidden = ctx.hiddenChars ? ctx.hiddenChars.hiddenInLine(text, lineNo, file, () => true) : [];
  if (hidden.length) return `a hidden character U+${hidden[0]} - write it as an escape`;
  if (/\.(md|mdx|txt|rst)$/i.test(file)) return '';
  // A comment-only line spells a pattern without running it; each shape below is a STATEMENT, not a call or a string.
  if (/^\s*(\/\/|\/\*|\*|#)/.test(text)) return '';
  if (/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(file) && /(?:^|[;{}]|\)|\belse\b)\s*debugger\s*;?\s*\}?\s*$/.test(text)) return 'a debugger statement';
  if (/\.cs$/.test(file) && /\bDebugger\.(Break|Launch)\s*\(/.test(text)) return 'Debugger.Break / Launch';
  if (TEST_FILE.test(file) && /(?:^|[;{])\s*(?:(?:fdescribe|fit)\s*\(|(?:test\.)?(?:describe|it|test)\.only\s*\()/.test(text)) return 'a focused test';
  return '';
}

// What the commit takes in, read from the command: the commit's own flags and paths, and every `git add` before it.
// Each path is placed where ITS git call runs and handed to git as a top-relative `:(top)` pathspec - read from the
// repo top instead, a path named from a subfolder matched nothing, and 11 commit shapes counted as empty (2.1.6
// review B1). `unknown` marks a set the command does not spell out: a path word the shell expands (`$F`, `$(...)`,
// a backtick), a path outside this repo, an add fed by `xargs` or `--pathspec-from-file`, an interactive add or
// commit.
export function commitScope(ctx: UngatedCommitContext) {
  if (ctx.scopeCache) return ctx.scopeCache;
  const scope: Scope = { dryRun: false, amend: false, tracked: false, untracked: false, paths: [], commitPaths: [], mode: '', unknown: !!(ctx.commitMatch as CommitMatch).opaque };
  const place = (dir: string, word: string) => {
    if (!ctx.gitTop || /[$`]/.test(word)) return null;
    if (word.startsWith(':')) return word === ':/' ? ':/' : null;
    const rel = path.relative(ctx.gitTop, path.resolve(dir, (ctx.nativePath as (p: string) => string)(word))).split(path.sep).join('/');
    if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
    return rel ? `:(top)${rel}` : ':/';
  };
  const placeAll = (dir: string, words: string[], into: string[]) => {
    for (const w of words) {
      const p = place(dir, w);
      if (p === null) { scope.unknown = true; if (!scope.opaqueWord && /[$`]/.test(w)) scope.opaqueWord = w; }
      into.push(p === null ? w : p);
    }
  };
  if (!(ctx.commitMatch as CommitMatch).opaque) {
    const { flags, paths } = commitArgs(((ctx.commitMatch as CommitMatch).call as Call).argv);
    scope.dryRun = flags.has('--dry-run');
    scope.amend = flags.has('--amend');
    scope.tracked = flags.has('-a') || flags.has('--all') || flags.has('--pathspec-from-file');
    // U26a: `--amend --only` (or -o) with no path and no -a rewrites the message alone - git takes nothing from the index
    scope.messageOnly = scope.amend && (flags.has('--only') || flags.has('-o')) && !paths.length && !scope.tracked;
    if (flags.has('-p') || flags.has('--patch') || flags.has('--interactive')) scope.unknown = true;
    if (paths.length) {
      placeAll(ctx.callDir(((ctx.commitMatch as CommitMatch).call as Call)), paths, scope.commitPaths);
      scope.mode = flags.has('-i') || flags.has('--include') ? 'include' : 'only';
    }
  }
  for (const call of ctx.addCalls) {
    if (call.at >= (ctx.commitMatch as CommitMatch).index) break;
    const args = call.argv;
    const flags = args.filter((a) => a.startsWith('-'));
    if (flags.some((a) => /^(-N|--intent-to-add|-n|--dry-run)$/.test(a))) continue; // a survey or a dry run stages nothing
    if (call.xargs || flags.some((a) => /^(--patch|--interactive|--edit|--pathspec-from-file(=.*)?)$/.test(a) || (/^-[^-]/.test(a) && /[pie]/.test(a.slice(1))))) {
      scope.unknown = true;
      continue;
    }
    if (flags.some((a) => /^(-u|--update)$/.test(a))) scope.tracked = true;
    if (flags.some((a) => /^(-A|--all)$/.test(a)) || args.includes(':/')) { scope.tracked = true; scope.untracked = true; continue; }
    placeAll(ctx.callDir(call), args.filter((a) => !a.startsWith('-')), scope.paths);
  }
  ctx.scopeCache = scope;
  return scope;
}

// The files a set of pathspecs covers, each with its churn against HEAD, named from the repo top: with no scope the
// whole tree, else the index plus what `-a`, a chained `git add` or the named paths (`--only` / `--include`) take in.
// Left out: the docs root, the data root's state/ (the receipt lives there) and statistics/, and what was untracked when
// the change began.
// `every` lists what git would take in, the docs root, the data root and the files untracked at the start included
// (takenExcluded): the size bar leaves those out, an exclusion the user named does not.
export function measure(ctx: UngatedCommitContext, scope: Scope | null, base = 'HEAD', every = false): CommitSet {
  const top = ctx.gitTop || ctx.root;
  const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p; } };
  const realRoot = real(ctx.root);
  const inTop = (r: string) => r && r !== '..' && !r.startsWith('../') && !path.isAbsolute(r);
  const rootRel = path.relative(top, realRoot).split(path.sep).join('/');
  const before = new Set([...preExisting(ctx)].map((f) => (inTop(rootRel) ? `${rootRel}/${f}` : f)));
  const own = ownPrefixes(ctx, top);
  const keep = (f: string) => f && (every || !own.some((p) => f.startsWith(p)));
  const run = (args: string[]) => execFileSync(...ctx.gitSafe(['-c', 'core.quotePath=false', ...args], { cwd: top, timeout: ctx.gitTimeout(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8');
  const tracked: Map<string, number> = new Map();
  if (scope && scope.messageOnly) return { top, tracked, untracked: [], count: 0 }; // U26a: the message alone
  const numstat = (base: string[], paths: string[]) => {
    const f = run([...base, '--numstat', '-z', ...(every ? ['--no-renames'] : []), ...(paths.length ? ['--', ...paths] : [])]).split('\0');
    for (let i = 0; i < f.length; i++) {
      const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec((f[i] as string));
      if (!m) continue;
      const p = ((m[3] || f[i += 2]) as string); // a rename: its old path, then the new one
      if (keep(p)) tracked.set(p, (parseInt((m[1] as string), 10) || 0) + (parseInt((m[2] as string), 10) || 0));
    }
  };
  const untracked: Set<string> = new Set();
  const others = (paths: string[]) => {
    for (const f of run(['ls-files', '-z', '--full-name', '--others', '--exclude-standard', ...(paths.length ? ['--', ...paths] : [])]).split('\0')) {
      if (keep(f) && (every || !before.has(f))) untracked.add(f);
    }
  };
  if (!scope) {
    numstat(['diff', base], []);
    others([]);
  } else if (scope.mode === 'only') {
    numstat(['diff', base], scope.commitPaths);
    if (scope.untracked || scope.paths.length) others(scope.commitPaths);
  } else {
    numstat(['diff', '--cached'], []);
    if (scope.mode === 'include') numstat(['diff', base], scope.commitPaths);
    if (scope.tracked) numstat(['diff', base], []);
    else if (scope.paths.length) numstat(['diff', base], scope.paths);
    if (scope.untracked) others([]);
    else if (scope.paths.length) others(scope.paths);
  }
  return { top, tracked, untracked: [...untracked], count: tracked.size + untracked.size };
}

// The receipt's spec: is measured on what THIS commit takes in (2.1.6 H2): on the whole tree, narrowing a commit
// never helped - the A/B runs hit 'the tree has M uncommitted' in 12 of 12 PR runs, and 3 stopped there. The whole
// tree stands in when the command does not spell the set out (`unknown` above, `git $C`, a chained git call that
// moves the index some other way - `git rm`, `git mv`, `git stash pop`, ...), and when named paths resolve to
// nothing while the tree is dirty - a set the guard could not place, never an empty commit. An unborn HEAD throws, as
// `git diff HEAD` always did. Its callers each meet that throw their own way: judgeReceipt's answered: check refuses the receipt,
// the count checks and the receipt-mtime check refuse the act as unmeasured, batchProblem keeps the commits alone, and barSet measures the first commit against the empty tree (`barBase`);
// editedAfterReview and changedSince read it through `commitSetFromBar`, which measures an unborn HEAD against the empty tree, so only another git failure reaches their callers.
// A command with no commit in it measures the whole tree here, though no publish check asks it to.
export function commitSet(ctx: UngatedCommitContext) {
  if (ctx.commitSetCache) return ctx.commitSetCache;
  git(ctx, 'rev-parse --verify -q HEAD');
  ctx.commitSetCache = commitSetOn(ctx, 'HEAD');
  return ctx.commitSetCache;
}

// `commitSet` where HEAD exists, and the set read off the empty tree while the repository holds no commit, as the bar reads it. Any other
// git failure (a timeout included) throws as `barBase` does, so the caller leaves the call unmeasured and refuses it.
// The set off the empty tree is kept on the call's context in `commitSetBarCache`, apart from `commitSetCache` (a HEAD-based set must not
// read an empty-tree answer), so `editedAfterReview` and `changedSince` measure it once.
export function commitSetFromBar(ctx: UngatedCommitContext): CommitSet {
  if (ctx.commitSetBarCache) return ctx.commitSetBarCache;
  const base = barBase(ctx);
  return base === 'HEAD' ? commitSet(ctx) : (ctx.commitSetBarCache = commitSetOn(ctx, base));
}

// What the commit bar measures against: HEAD, or - while the repository holds no commit yet - the empty tree, so a first
// commit is judged by what it adds, as any other is. Outside a repository, or when the empty tree cannot be read either,
// it throws: the caller refuses the call as unmeasured, or passes it outside a repository.
export function barBase(ctx: UngatedCommitContext): string {
  try { git(ctx, 'rev-parse --verify -q HEAD'); return 'HEAD'; } catch (e) {
    if (ctx.gitTimedOut(e) || !ctx.gitTop) throw e;
  }
  return emptyTree(ctx);
}

// The empty tree's id in this repository's object format (sha1 or sha256). Throws like `barBase`: the caller refuses the call as unmeasured.
export function emptyTree(ctx: UngatedCommitContext): string {
  return execFileSync(...ctx.gitSafe(['hash-object', '-t', 'tree', '--stdin'], { cwd: ctx.root, input: '', timeout: ctx.gitTimeout(), stdio: ['pipe', 'pipe', 'ignore'] })).toString().trim();
}

// `commitSet`'s measure over a given base, never cached: a set read off the empty tree is no answer for the callers that need a HEAD.
export function commitSetOn(ctx: UngatedCommitContext, base: string): CommitSet {
  // A push alone (or a merge) names no commit: `commitMatch` is null, and the whole tree stands in, as for an opaque one.
  const match = ctx.commitMatch as CommitMatch | null;
  const moved = !!match && ctx.calls.some((c) => c.at < match.index && INDEX_MOVER.has(c.sub));
  const scope = !match || match.opaque || moved ? null : commitScope(ctx);
  let set = measure(ctx, scope && !scope.unknown ? scope : null, base);
  if (scope && !scope.unknown && !scope.messageOnly && !set.count && (scope.paths.length || scope.commitPaths.length)) {
    const tree = measure(ctx, null, base);
    if (tree.count) set = tree;
  }
  set.opaqueWord = scope && scope.unknown && scope.opaqueWord ? scope.opaqueWord : '';
  return set;
}

// The first file this commit takes in that sits at or under a path the user's turn leaves out, '' for none. Where the
// command does not let the set be listed - an unread call, a chained index mover, a forced add (an ignored file is in no
// list), a second commit - it is `(unlisted)`: the exclusion cannot be checked, so the commit is not covered.
export function takenExcluded(ctx: UngatedCommitContext, excluded: string[]): string {
  const match = ctx.commitMatch as CommitMatch;
  const scope = match.opaque ? null : commitScope(ctx);
  if (!scope || scope.unknown || ctx.calls.some((c) => (c.at < match.index && INDEX_MOVER.has(c.sub)) || (c.sub === 'commit' && c.at > match.index))
    || ctx.addCalls.some((c) => c.argv.some((a) => /^(?:--forc?e?$|-[A-Za-z]*f)/.test(a)))) return '(unlisted)';
  const base = barBase(ctx);
  const set = measure(ctx, scope, base, true);
  const named = [...scope.paths, ...scope.commitPaths];
  const sets = !set.count && !scope.messageOnly && named.length ? [set, measure(ctx, null, base, true)] : [set];
  const files = [...sets.flatMap((s) => [...s.tracked.keys(), ...s.untracked]), ...named.map((p) => p.replace(/^:\(top\)/, ''))];
  // a path written from the session's folder above the repo ('api/config.yml', the repo at api/) names the file from there
  const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p; } };
  // A linked worktree is the same project at another place, so the repo is named from where its main checkout sits; a
  // read that fails names it from where the commit runs.
  const place = () => { try { return ctx.layout?.mainCounterpart(set.top) || set.top; } catch { return set.top; } };
  const rel = ctx.projectDir ? path.relative(real(ctx.projectDir), real(place())).split(path.sep).join('/') : '';
  const below = rel && rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel) ? `${rel}/` : '';
  return files.find((f) => underExcluded(f, excluded) || (!!below && underExcluded(below + f, excluded))) || '';
}
