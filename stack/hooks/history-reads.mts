// history-reads.mts - what a pass of history-command.mts reads: git's facts, the transcript's new rows, the open receipts and the hook blocks.
// Each answers with nothing where it cannot read. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES).

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { docsRootEnv, layout } from './history-base.mts';
import { BLOCK_LEDGER_MAX, GIT_MS, GIT_OUTPUT_MAX, MAX_PASS_BYTES, RECEIPT_NAME } from './history-constants.mts';
import type { NewRows, Stamp, TranscriptRow } from './history-types.mts';

// GIT_OPTIONAL_LOCKS=0 keeps the Stop's `status` from taking .git/index.lock beside a git command the session is running
// (audit 2026-10-08 row 44).
export const git = (root: string, args: string[]): string => {
  try { return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, timeout: GIT_MS, maxBuffer: GIT_OUTPUT_MAX, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).toString().trimEnd(); } // trimEnd, never trim: the first porcelain row starts with a space that is part of its status column
  catch { return ''; }
};
// A `.git` in `dir` or above it, up to the filesystem root: a repository at the home can commit too.
function inRepository(dir: string): boolean {
  for (let at = dir; ; at = path.dirname(at)) {
    try { if (fs.lstatSync(path.join(at, '.git'), { throwIfNoEntry: false })) return true; }
    catch { return true; }   // a folder that cannot be asked counts as one
    if (path.dirname(at) === at) return false;
  }
}

// Whether a record may hold a chat's words: git ignores it, or no repository is there to commit it. Where git says it is not
// ignored, or cannot say (no git, a broken repository, a timeout), it may not.
export function keptOutOfGit(file: string): boolean {
  try {
    const dir = fs.realpathSync.native(path.dirname(file));
    if (!inRepository(dir)) return true;
    execFileSync('git', ['-c', 'core.fsmonitor=false', 'check-ignore', '-q', '--', path.basename(file)], { cwd: dir, timeout: GIT_MS, stdio: 'ignore', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    return true;   // exit 0: ignored; 1 (not ignored) and 128 (an error) throw
  } catch { return false; }
}
// Only the bytes after `offset`, only whole lines; a half-written last line waits for the next pass.
export function readNewRows(transcriptPath: string, offset: number): NewRows {
  let size = 0;
  try { size = fs.statSync(transcriptPath).size; } catch { return { rows: [], next: offset }; }
  let from = offset > size ? 0 : offset;
  if (size - from > MAX_PASS_BYTES) from = size - MAX_PASS_BYTES;
  if (size === from) return { rows: [], next: from };
  const buf = Buffer.alloc(size - from);
  const fd = fs.openSync(transcriptPath, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const lastNl = buf.lastIndexOf(0x0a);
  if (lastNl < 0) return { rows: [], next: from };
  const rows: (TranscriptRow | null)[] = [];
  for (const line of buf.subarray(0, lastNl).toString('utf8').split('\n')) {
    if (!line) continue;
    try { rows.push(JSON.parse(line)); } catch { /* a cut first line after a skip-ahead */ }
  }
  return { rows, next: from + lastNl + 1 };
}
// The open receipts: <data root>/state/approvals/, then the pre-2.8.0 <docs-path>/flow/ - a name once, its newest home first.
export function stamps(root: string): Stamp[] {
  const out = new Map<string, Stamp>();
  const dirs = [layout && path.dirname(layout.statePath(root, 'approvals', 'APPROVAL')), path.resolve(root, docsRootEnv(), 'flow')].filter((d): d is string => Boolean(d));
  const age = (file: string): number => Math.round((Date.now() - fs.statSync(file).mtimeMs) / 60000);
  for (const dir of dirs) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (out.has(f) || !RECEIPT_NAME.test(f)) continue;
        out.set(f, { name: f, ageMin: age(path.join(dir, f)) });
      }
    } catch { /* no such folder */ }
  }
  // a plan's own stamp (per-plan approvals, 2026-10-20): <plan id>/APPROVAL
  if (layout && layout.approvalStamps) {
    for (const file of layout.approvalStamps(root)) {
      const name = path.relative(dirs[0] ?? '', file).split(path.sep).join('/');
      if (name === 'APPROVAL' || out.has(name)) continue;
      try { out.set(name, { name, ageMin: age(file) }); } catch { /* gone meanwhile */ }
    }
  }
  return [...out.values()];
}
// How often each hook blocked in the session, from its ledger; a probe or a monitor row is no block.
export function blocks(root: string, session: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const p = layout ? layout.findStats(root, ['hook-blocks', `${session}.jsonl`]) : path.resolve(root, docsRootEnv(), 'hook-blocks', `${session}.jsonl`);
    if (fs.statSync(p).size > BLOCK_LEDGER_MAX) return out;
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line) continue;
      let j: { mode?: unknown; hook: string }; try { j = JSON.parse(line); } catch { continue; }
      if (j.mode) continue; // probe / monitor rows are not blocks
      out[j.hook] = (out[j.hook] || 0) + 1;
    }
  } catch { /* no ledger */ }
  return out;
}
