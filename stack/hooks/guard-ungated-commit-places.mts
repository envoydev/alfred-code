// guard-ungated-commit-places.mts - where the commit gate reads and writes: the receipts, the block ledger, the record of what was untracked at the start, the session's start,
// and the folders an act never commits. What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { LAYOUT_MISSING_TEXT } from './guard-ungated-commit-constants.mts';
import { BLOCK_LEDGER_KIND, NO_SESSION, START_POINTER_PREFIX, START_RECORD_PREFIX } from './guard-ungated-commit-gate-constants.mts';
import { git } from './guard-ungated-commit-git.mts';

// The path with its links resolved, or as it stands where it cannot be.
export const realPathOr = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };

// A path written with forward slashes, as git and a pathspec write it.
export const slashed = (p: string): string => p.split(path.sep).join('/');

// Whether a path relative to a folder stays below it: neither the folder itself nor a way out of it.
export const isBelow = (relative: string): boolean => relative !== '' && relative !== '..' && !relative.startsWith('../') && !path.isAbsolute(relative);

// This session's id as a file name holds it, `none` where the payload names no session.
const sessionFileName = (ctx: UngatedCommitContext, none: string): string => String(ctx.payload.session_id || none).replace(/[^\w.-]/g, '_');

// The files this act would commit. The stack's own docs root is excluded: the receipt is written
// INTO it moments before the act, so counting it inflated both the trivial-diff bar and the spec
// check - a conformant `spec: 3 files` read as covering 3 of 4 because the fourth was the receipt.
export const docsPrefix = (ctx: UngatedCommitContext): string | null => {
  let d = ctx.docsRootEnv().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!d) return null;
  // An ABSOLUTE docs root can still sit INSIDE the repo, and then the receipt this gate is reading
  // counts as one of the changed files its own `spec:` line is measured against - so a conformant
  // receipt fails its own count and the gate blocks the commit it just authorized. Relativize
  // against the repo root and exclude it whenever it lands inside; a root genuinely outside the
  // tree has nothing to exclude.
  if (path.isAbsolute(d)) {
    const rel = path.relative(ctx.root, d).replace(/\\/g, '/');
    if (!rel || rel === '..' || rel.startsWith('../')) return null;
    d = rel;
  }
  return `${d}/`;
};

// What was untracked when this change started (docs-session.js writes it once per HEAD at session start,
// root-relative, spelled with core.quotePath=false) is not the change: out of the count and the trivial bar. The record
// for this HEAD first; a commit made since the session started has none yet, so the newest record stands - a path it lists that is still untracked is still not the change,
// and one it lists that got committed no longer matters. No record at all - an older install, no SessionStart - is an
// empty set. Before either: the record this session's first start used, named in `untracked-session-<sid>` (audit
// 2026-10-10 C09), so a HEAD the session moved never hands it another session's snapshot.
// 2.8.0: state/sessions/ first, then the pre-2.8.0 <docs-path>/flow/ an older hook wrote them to.
function preExistingRecord(ctx: UngatedCommitContext): string | null {
  const dirs = [...new Set([...(ctx.layout ? [ctx.layout.statePath(ctx.root, 'sessions', '')] : []), path.resolve(ctx.root, ctx.docsRootEnv(), 'flow')])];
  const sid = sessionFileName(ctx, '');
  if (sid) {
    for (const dir of dirs) {
      try {
        const named = path.basename(fs.readFileSync(path.join(dir, `${START_POINTER_PREFIX}${sid}`), 'utf8').trim());
        const hit = dirs.map((d) => path.join(d, named)).find((f) => fs.existsSync(f));
        if (named.startsWith(START_RECORD_PREFIX) && hit) return hit;
      } catch { /* no pointer here - an older start */ }
    }
  }
  let head = '';
  try { head = git(ctx, 'rev-parse --verify -q HEAD'); } catch { head = ''; }
  const name = `untracked-at-start-${/^[0-9a-f]{7,64}$/.test(head) ? head : 'unborn'}`;
  const own = dirs.map((d) => path.join(d, name)).find((f) => fs.existsSync(f));
  if (own) return own;
  let newest: { f: string, m: number } | null = null;
  for (const dir of dirs) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.startsWith(START_RECORD_PREFIX)) continue;
        const m = fs.statSync(path.join(dir, f)).mtimeMs;
        if (!newest || m > newest.m) newest = { f: path.join(dir, f), m };
      }
    } catch { /* no such folder - no record */ }
  }
  return newest ? newest.f : null;
}

export function preExisting(ctx: UngatedCommitContext): Set<string> {
  if (ctx.preExistingCache) return ctx.preExistingCache;
  const file = preExistingRecord(ctx);
  try { ctx.preExistingCache = new Set(file ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []); } catch { ctx.preExistingCache = new Set(); }
  return ctx.preExistingCache;
}

// The layout module, or a throw: a null layout is a broken install, which the command refuses (refuseNoLayout) before any
// path below is asked for, so this throw is never the first to run.
export const layoutOf = (ctx: UngatedCommitContext): typeof import('./layout.mts') => {
  if (!ctx.layout) throw new Error(LAYOUT_MISSING_TEXT);
  return ctx.layout;
};

// 2.8.0: every receipt lives in <data root>/state/approvals/ (layout.mts); the pre-2.8.0 flow/ one a 2.7.0 skill copy writes
// is still read for the 2.x line (preExistingRecord, carriesOwnReceipt), but a missing layout.mts is refused, not served from
// flow/. A read takes the new file, else the old one; a denial says to write the new one.
export const receiptRead = (ctx: UngatedCommitContext, name: string): string => layoutOf(ctx).findState(ctx.root, 'approvals', name);

export const receiptWrite = (ctx: UngatedCommitContext, name: string): string => layoutOf(ctx).statePath(ctx.root, 'approvals', name);

// What an act never commits, as prefixes relative to the repo top `top` (each only when inside it): the docs root, and from
// 2.8.0 the data root's state/ and statistics/ - the receipt is written into state/approvals/ moments before the act, and
// counting it would inflate the trivial bar and the spec: check (git ignores both through the data root's .gitignore, which
// a repo set up by hand may lack).
export function ownPrefixes(ctx: UngatedCommitContext, top: string): string[] {
  const base = realPathOr(ctx.root);
  const dirs = [path.resolve(base, ctx.docsRootEnv())];
  if (ctx.layout) dirs.push(path.resolve(base, ctx.layout.dataRoot(), 'state'), path.resolve(base, ctx.layout.dataRoot(), 'statistics'));
  return dirs.map((dir) => slashed(path.relative(top, realPathOr(dir)))).filter(isBelow).map((relative) => `${relative}/`);
}

// A receipt written before this session began is another session's decision (the dispatch guard's APPROVAL rule): a
// push does not move HEAD, so one receipt opened every later push of that head for 2h, in any session (audit
// 2026-10-08). The commit receipt takes the same floor (audit 2026-10-20 H4: a WAIVED one carries no `head:`, so it opened
// every session's commits for 2h). birthtime counts only where the filesystem reports it (a fallback equal to the ctime is
// unknown).
export function sessionStartMs(ctx: UngatedCommitContext): number {
  try {
    const st = fs.statSync(String(ctx.payload.transcript_path || ''));
    return st.birthtimeMs && st.birthtimeMs !== st.ctimeMs ? st.birthtimeMs : 0;
  } catch { return 0; }
}

// This session's block ledger, where the command file writes a row for each block.
export function blockLedger(ctx: UngatedCommitContext): string {
  const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
  const dir = ctx.layout ? ctx.layout.statsPath(root, [BLOCK_LEDGER_KIND]) : path.resolve(root, ctx.docsRootEnv(), BLOCK_LEDGER_KIND);
  return path.join(dir, `${sessionFileName(ctx, NO_SESSION)}.jsonl`);
}

// Whether this session's block ledger already holds this guard's row with the same first line (card item 6). Unreadable: no.
export function sameBlockSeen(ctx: UngatedCommitContext, head: string): boolean {
  try {
    const want = head.slice(0, 200);
    return fs.readFileSync(blockLedger(ctx), 'utf8').split('\n').some((l) => { try { const o = JSON.parse(l); return o.hook === path.basename(ctx.ENTRY_FILE) && o.reason === want; } catch { return false; } });
  } catch { return false; }
}
