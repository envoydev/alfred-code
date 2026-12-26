// guard-ungated-commit-bar.mts - the trivial bar's set: this commit's own files plus what the session's earlier trivial commits took in, and the ledger row a trivial pass writes.
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import type { BarSet, CommitMatch } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { COMMIT_GATE, GIT_OUTPUT_MAX, HEAD, PLAIN_PATHS } from './guard-ungated-commit-gate-constants.mts';
import { numstatRows } from './guard-ungated-commit-git-text.mts';
import { git, readGitText } from './guard-ungated-commit-git.mts';
import { readReceipt } from './guard-ungated-commit-judge.mts';
import { sessionStartMs } from './guard-ungated-commit-places.mts';
import { ledgerRows, pinUnbornStart, sessionId, sessionStart, sweepLedgers, trivialLedger } from './guard-ungated-commit-start.mts';
import { barBase, commitScope, commitSet, commitSetOn, measure } from './guard-ungated-commit-take-in.mts';

// What the trivial bar measures: this commit's own set, each file with what the session's earlier trivial commits put in it. Read once per call.
export function barSet(ctx: UngatedCommitContext): BarSet {
  if (ctx.barSetCache) return ctx.barSetCache;
  const base0 = barBase(ctx);
  if (base0 !== HEAD) {
    // No commit yet: nothing earlier in the session to count, so the commit's own set against the empty tree is the bar.
    // The empty tree stays the row's base and the session's pinned start, so the slices that follow count from it.
    const first = commitSetOn(ctx, base0);
    ctx.barSetCache = { top: first.top, tracked: new Map(first.tracked), untracked: first.untracked, own: first, head: '', base: base0, amendOf: null };
    pinUnbornStart(ctx, base0);
    return ctx.barSetCache;
  }
  const since = sessionStart(ctx);
  if (!since) {
    ctx.barSetCache = { ...measure(ctx, null), own: null };
    return ctx.barSetCache;
  }
  const own = commitSet(ctx);
  const head = git(ctx, 'rev-parse HEAD');
  let base = head;
  let amendOf: string | null = null;
  if (!(ctx.commitMatch as CommitMatch).opaque && commitScope(ctx).amend) {
    try { base = git(ctx, 'rev-parse --verify -q HEAD~1'); amendOf = head; } catch { /* a root commit has no parent to record on */ }
  }
  // Each file's earlier rows count at most its net change since the start (re-verify 3 R3-m8): a squash done in two calls
  // - `git reset --soft <start>`, then one commit of the same lines - left both small commits' rows beside its own.
  const prior = new Map<string, number>();
  for (const row of ledgerRows(ctx, head, since)) {
    for (const [p, churn] of Object.entries(row.files)) prior.set(p, (prior.get(p) || 0) + (Number(churn) || 0));
  }
  const net = new Map<string, number>();
  if (prior.size) {
    try {
      const text = readGitText(ctx, [...PLAIN_PATHS, 'diff', '--numstat', '-z', '--no-renames', since, 'HEAD'], { maxBuffer: GIT_OUTPUT_MAX.names });
      for (const row of numstatRows(text)) net.set(row.path, row.churn);
    } catch { /* unreadable: the rows stand as written */ }
  }
  const tracked = new Map(own.tracked);
  for (const [p, churn] of prior) tracked.set(p, (tracked.get(p) || 0) + (net.size ? Math.min(churn, net.get(p) || 0) : churn));
  ctx.barSetCache = { top: own.top, tracked, untracked: own.untracked, own, head, base, amendOf };
  return ctx.barSetCache;
}

// A trivial pass writes its row: this commit's own files, each with its churn (an untracked file's line count) - unless
// a receipt covers the commit, which then adds nothing to the bar.
export function recordTrivial(ctx: UngatedCommitContext, set: BarSet): void {
  if (!set.own || !set.base || !sessionId(ctx) || (!(ctx.commitMatch as CommitMatch).opaque && commitScope(ctx).dryRun)) return;
  try {
    const c = readReceipt(ctx, COMMIT_GATE, sessionStartMs(ctx));
    if ((c.waived || c.verified) && !c.problem) return;
  } catch { /* an unreadable receipt covers nothing */ }
  const files: Record<string, number> = {};
  for (const [p, churn] of set.own.tracked) files[p] = churn;
  for (const u of set.own.untracked) {
    try { files[u] = fs.readFileSync(path.join(set.top, u), 'utf8').split('\n').filter(Boolean).length; } catch { files[u] = 0; }
  }
  const row: { head: string | undefined, files: Record<string, number>, at: string, amendOf?: string } = { head: set.base, files, at: new Date().toISOString() };
  if (set.amendOf) row.amendOf = set.amendOf;
  try {
    fs.mkdirSync(path.dirname(trivialLedger(ctx)), { recursive: true });
    fs.appendFileSync(trivialLedger(ctx), `${JSON.stringify(row)}\n`);
  } catch { /* an unwritable ledger only loosens the next commit's bar to this one */ }
  sweepLedgers(ctx);
}
