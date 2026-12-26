// guard-ungated-commit-start.mts - the session's start for the trivial bar: the record or ledger pin, the trivial ledger and its sweep.
// A part of guard-ungated-commit-command.mts. It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { EMPTY_TREE_IDS, SHA_RE } from './guard-ungated-commit-constants.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';
import { emptyTree, git } from './guard-ungated-commit-git.mts';
import { layoutOf } from './guard-ungated-commit-places.mts';

export const sessionId = (ctx: UngatedCommitContext) => String(ctx.payload.session_id || '').replace(/[^\w.-]/g, '_');

// The trivial bar is cumulative per SESSION (2.1.6 review M2, its recommended fix): this commit's own set plus what the
// session's earlier TRIVIAL commits took in, so one small commit stays exempt and a change split into small commits
// crosses the bar at the slice that takes the session past it - measured per commit, all six slices of a 60-line
// feature walked under it; measured on the whole tree, a staged one-liner beside unrelated dirty work gated (T18).
// What counts is the guard's own ledger, <data root>/state/sessions/trivial-<session>: one row per commit it let through under the
// bar (the HEAD it was made on, its files and their churn; an amend's row sits on the amended commit's parent and names
// the commit it replaces). A commit a receipt covered writes no row, and commits a pull, a merge or a rebase brought in
// have none (review re-verify N1: summing every commit since the start made a typo after a reviewed feature, or a
// one-liner after a pull, need a receipt). Rows are read (re-verify 2 R2-M4):
//   - once per attempt: a retry of the same commit (same HEAD, files and amended commit) is one row, the last one;
//   - while any of the row's files still differs between the session's start and HEAD, so a rebase or an amend that
//     rewrote the commit keeps its row, and a branch switch drops what it took away (keyed by ancestry instead, an
//     amend loop built a 43-line commit 14 lines at a time and a rebase dropped every row after the first);
//   - never when made on today's HEAD, or as this same amend retried: that commit has not landed.
// An amend adds its own lines to the rows of the commit it replaces, so each amend is one more slice of that commit.
// The session's start is the sha history-session.js pins at its first SessionStart (<data root>/state/history/<session>.json,
// else the pre-2.8.0 <docs-path>/history/ one,
// kept across a resume or compaction of the same session); a new session has a ledger of its own, so it begins a new
// change. A start the branch rewrote (an amend of it, a rebase) is read from where it meets HEAD (`git merge-base`).
// With no record (the history hook off) the ledger pins its own start - HEAD at the session's first judged commit, a
// `{"start"}` row - so a staged one-liner beside unrelated work is still this commit alone (re-verify 3 R3-m9). With no
// session in the payload, or a start that shares no history with HEAD, there is no start (`sessionStart` returns null) and the bar
// is the whole-tree bar, as it always was: the uncommitted tree against HEAD, no earlier slice (`measure(ctx, null)` in guard-ungated-commit-bar.mts).
// A session that began on an unborn HEAD has no start sha: its record holds `startSha: ''`, and the start is the empty tree
// when no commit reachable from HEAD is older than the record's `startedAt` (a record with no usable `startedAt` keeps the
// whole-tree bar). With no record, the ledger pins the empty tree at the first judged commit (`pinUnbornStart`).
export function sessionStart(ctx: UngatedCommitContext) {
  if (!sessionId(ctx)) return null;
  let sha = '';
  let startedAt = '';
  let recorded = false;
  try {
    const rec = JSON.parse(fs.readFileSync(historyRecord(ctx), 'utf8'));
    // A start that is no string (a number, null, an object) is no record, as `pinUnbornStart` reads it: the ledger's own start stands.
    if (typeof rec.startSha !== 'string') throw new Error('the record holds no start sha');
    sha = rec.startSha; startedAt = String(rec.startedAt || ''); recorded = true;
  } catch { sha = pinnedStart(ctx); }
  if (recorded && sha === '' && Number.isFinite(Date.parse(startedAt))) sha = unbornSessionStart(ctx, startedAt);
  if (!SHA_RE.test(sha)) return null;
  if (EMPTY_TREE_IDS.has(sha)) return sha;
  // A timeout in either read re-throws, so the gate refuses the commit with its retry text: no start would measure the bar without
  // the session's earlier trivial commits, a looser bar. The is-ancestor read otherwise only picks the path - the merge-base read
  // after it decides - so its other failures fall through. A merge-base that ran and found no common history exits 1: no start, the
  // whole-tree bar as before. Any other merge-base failure re-throws too, and the caller refuses the commit as unmeasured.
  // An is-ancestor read that exits 128 is told apart by one more read, `rev-parse --verify --quiet <sha>^{commit}`: exit 1 means this repo
  // holds no such object (the record is pinned from the project's HEAD, the commit runs in a nested clone, a submodule or a workspace
  // sibling) - no start, the whole-tree bar, as before. Any other failure of that read (a corrupt object, a broken repo) or a timeout
  // throws, and the caller refuses the commit as unmeasured. A read that finds the object falls through to the merge-base read.
  try { git(ctx, `merge-base --is-ancestor ${sha} HEAD`); return sha; } catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    if (e instanceof Error && 'status' in e && e.status === 128) {
      try { execFileSync(...ctx.gitSafe(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], { cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e2) {
        if (e2 instanceof Error && 'status' in e2 && e2.status === 1 && !ctx.gitTimedOut(e2)) return null;
        throw e2;
      }
    }
    /* rewritten, or elsewhere */
  }
  try { const base = git(ctx, `merge-base ${sha} HEAD`); return SHA_RE.test(base) ? base : null; } catch (e) {
    if (e instanceof Error && 'status' in e && e.status === 1 && !ctx.gitTimedOut(e)) return null;
    throw e;
  }
}

// The record history-session.js pins for this session; findState takes its pre-2.8.0 spelling where an older hook wrote it.
const historyRecord = (ctx: UngatedCommitContext): string => layoutOf(ctx).findState(ctx.projectDir || ctx.root, 'history', `${sessionId(ctx)}.json`);

// The empty tree where the record's session began before every commit HEAD reaches, else '' (the whole-tree bar). A read that
// fails leaves '' - today's bar - and one that timed out re-throws, so the gate refuses the call.
function unbornSessionStart(ctx: UngatedCommitContext, startedAt: string): string {
  try {
    const older = execFileSync(...ctx.gitSafe(['rev-list', '-1', `--before=${new Date(Date.parse(startedAt)).toISOString()}`, 'HEAD'], {
      cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'],
    })).toString().trim();
    return older ? '' : emptyTree(ctx);
  } catch (e) { if (ctx.gitTimedOut(e)) throw e; return ''; }
}

// A session an older hook started keeps its pre-2.8.0 ledger; a new one starts in state/sessions/.
export const trivialLedger = (ctx: UngatedCommitContext) => layoutOf(ctx).findState(ctx.projectDir || ctx.root, 'sessions', `trivial-${sessionId(ctx)}`);

// The first `{"start"}` row of the session's trivial ledger, '' when it has none or none can be read (a torn row is skipped).
function ledgerStart(ctx: UngatedCommitContext): string {
  let text = '';
  try { text = fs.readFileSync(trivialLedger(ctx), 'utf8'); } catch { /* no ledger yet */ }
  for (const line of text.split('\n')) {
    try { const row = JSON.parse(line); if (row && SHA_RE.test(String(row.start))) return row.start; } catch { /* a torn row */ }
  }
  return '';
}

// The start the ledger pinned for itself, pinned now when it has none.
function pinnedStart(ctx: UngatedCommitContext) {
  const pinned = ledgerStart(ctx);
  if (pinned) return pinned;
  let head = '';
  try { head = git(ctx, 'rev-parse HEAD'); } catch (e) { if (ctx.gitTimedOut(e)) throw e; return ''; } // a timeout refuses the commit; another failure keeps the whole-tree bar
  try {
    fs.mkdirSync(path.dirname(trivialLedger(ctx)), { recursive: true });
    fs.appendFileSync(trivialLedger(ctx), `${JSON.stringify({ start: head })}\n`);
    sweepLedgers(ctx);
    return head;
  } catch { return ''; }
}

// Pins the empty tree as this session's start in the trivial ledger, for a session that begins on an unborn HEAD: its first
// commit is measured against the empty tree, and the later ones count from it. Nothing is pinned with no session id, where the
// history record already names a start, or where the ledger already holds one. A write failure only loosens the bar back to
// the whole-tree bar.
export function pinUnbornStart(ctx: UngatedCommitContext, tree: string): void {
  if (!sessionId(ctx)) return;
  try { if (typeof JSON.parse(fs.readFileSync(historyRecord(ctx), 'utf8')).startSha === 'string') return; } catch { /* no usable record */ }
  if (ledgerStart(ctx)) return;
  try {
    fs.mkdirSync(path.dirname(trivialLedger(ctx)), { recursive: true });
    fs.appendFileSync(trivialLedger(ctx), `${JSON.stringify({ start: tree })}\n`);
    sweepLedgers(ctx);
  } catch { /* an unwritable ledger only loosens the bar */ }
}

export function ledgerRows(ctx: UngatedCommitContext, head: string, since: string) {
  let text = '';
  try { text = fs.readFileSync(trivialLedger(ctx), 'utf8'); } catch { return []; }
  const byKey = new Map();
  for (const line of text.split('\n')) {
    let row = null;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || !SHA_RE.test(String(row.head)) || !row.files || typeof row.files !== 'object' || Array.isArray(row.files)) continue;
    const amendOf = SHA_RE.test(String(row.amendOf || '')) ? row.amendOf : '';
    if (row.head === head || amendOf === head) continue;
    byKey.set(JSON.stringify([row.head, amendOf, Object.keys(row.files).sort()]), row);
  }
  if (!byKey.size) return [];
  // No catch: a timeout refuses the act through the caller's retry text, and any other git failure refuses it as unmeasured.
  // Leaving the rows out on a failure would measure the bar from this commit alone, looser than the ledger says.
  const still = new Set(execFileSync(...ctx.gitSafe(['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', since, 'HEAD'], {
    cwd: ctx.root, timeout: ctx.gitTimeout(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  })).toString('utf8').split('\0').filter(Boolean));
  return [...byKey.values()].filter((row) => Object.keys(row.files).some((f) => still.has(f)));
}

// When this guard writes its ledger, other sessions' ledgers past 7 days go (hook-prelude.mts sweepStale, audit
// 2026-10-08 S9) - the bar reads only this session's.
export function sweepLedgers(ctx: UngatedCommitContext) {
  try { const pre = prelude(); if (typeof pre.sweepStale === 'function') pre.sweepStale(path.dirname(trivialLedger(ctx)), 'trivial-'); } catch { /* no prelude */ }
}
