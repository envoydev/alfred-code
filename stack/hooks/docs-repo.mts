// docs-repo.mts - the docs engine's git-state probes and the domain list: the mapping of a domain to its folder, the time budget, the git call, the branch and mainline answers, the ancestry walks (the versioning mode is in docs-versioning.mts, the proof that a branch landed in docs-promote.mts). Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function takes the instance's state as its first parameter (ctx, from docs-command.mts): this part holds no state of its own.
import { BRANCH_FILES_MAX, GIT_OUTPUT_MAX, GIT_TIMEOUT_MS, MAINLINE, MIN_GIT_MS, RESERVED_DOMAIN_NAMES } from './docs-constants.mts';
import { mapNames, safe, shownFrom, timedOut } from './docs-base.mts';
import type { Meta } from './docs-types.mts';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import type { DocsCtx } from './docs-ctx.mts';

export function mapDomain(ctx: DocsCtx, docsRoot: string = ctx.DOCS_ROOT) {
  const holds = (d: string) => { const n = mapNames(d); return fs.existsSync(path.join(docsRoot, d, n.map)) || fs.existsSync(path.join(docsRoot, d, n.block)); };
  return holds('architecture') && !holds('awareness') ? 'architecture' : 'awareness';
}
export const domains = (ctx: DocsCtx): string[] => {
  if (ctx.DOMAINS_CACHE) return ctx.DOMAINS_CACHE;
  try {
    const found = fs.readdirSync(ctx.DOCS_ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !RESERVED_DOMAIN_NAMES.has(e.name))
      .map((e) => e.name)
      .filter((n) => fs.existsSync(path.join(ctx.DOCS_ROOT, n, 'watch.json')));
    // 'architecture' counts even without a watch.json of its own: it was the one docs folder before domains existed,
    // so every doc written before them lives there, and docFiles, findFile and parseRef all read it from this ONE
    // place. It stays: the installer's migration writes an empty watch.json into preferences/ only (and the awareness
    // move writes awareness/'s with its notOwned entry), never into architecture/, so a pre-domains install still has
    // an architecture/ with none, and its docs are reachable only through this line.
    if (!found.includes('architecture') && fs.existsSync(path.join(ctx.DOCS_ROOT, 'architecture'))) found.push('architecture');
    return (ctx.DOMAINS_CACHE = found.sort());
  } catch { return []; }
};
export const domainDir = (ctx: DocsCtx, name: string) => path.join(ctx.DOCS_ROOT, name);
export const resetDomains = (ctx: DocsCtx) => { ctx.DOMAINS_CACHE = undefined; ctx.WATCH_CACHE = undefined; };
export const setDeadline = (ctx: DocsCtx, at: number | null) => { ctx.DEADLINE = Number.isFinite(at) ? at : null; ctx.OUT_OF_TIME = false; };
export const outOfTime = (ctx: DocsCtx) => ctx.OUT_OF_TIME;
// The timeout a git call gets: its own, cut to the time left; 0 when the budget is spent and the call must not run.
export const budgetMs = (ctx: DocsCtx, own: number = GIT_TIMEOUT_MS): number => {
  if (ctx.DEADLINE === null) return own;
  const left = ctx.DEADLINE - Date.now();
  if (left < MIN_GIT_MS) { ctx.OUT_OF_TIME = true; return 0; }
  return Math.min(own, left);
};

// A git call its timeout cut, the budget's or its own: the answer is a guess, and the caller hears of it.
export const noteTimeout = (ctx: DocsCtx, error: unknown): void => { if (timedOut(error)) ctx.OUT_OF_TIME = true; };
export const git = (ctx: DocsCtx, args: string[], { raw = false, ...opts }: { raw?: boolean, timeout?: number, env?: NodeJS.ProcessEnv, input?: string, stdio?: import('child_process').StdioOptions } = {}): string | null => {
  const timeoutMs = budgetMs(ctx, opts.timeout || GIT_TIMEOUT_MS);
  if (!timeoutMs) return null;
  try {
    // quotePath off: a non-ASCII path arrives as written, not octal-escaped
    const out = execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: ctx.ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: GIT_OUTPUT_MAX, ...opts, timeout: timeoutMs, env: { ...((opts && opts.env) || process.env), GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    return raw ? out : out.trim(); // porcelain rows start with a status column that may be a space
  } catch (e) { noteTimeout(ctx, e); return null; }
};
// A repo with no commit yet has no HEAD to resolve, but HEAD still names its branch: without the symbolic-ref read a
// first `set` there went to `.branches/null`, an overlay no reader serves (found by the C27 temp-project matrix, 2026-10-20).
export function branch(ctx: DocsCtx): string | null {
  if (ctx.BRANCH_CACHE === undefined) {
    const b = git(ctx, ['rev-parse', '--abbrev-ref', 'HEAD']) || git(ctx, ['symbolic-ref', '--short', '-q', 'HEAD']);
    ctx.BRANCH_CACHE = !b || b === 'HEAD' ? null : b;
  }
  return ctx.BRANCH_CACHE;
}
export const hasGit = (ctx: DocsCtx) => (ctx.HAS_GIT_CACHE === undefined ? (ctx.HAS_GIT_CACHE = git(ctx, ['rev-parse', '--git-dir']) !== null) : ctx.HAS_GIT_CACHE);
export function isMainline(ctx: DocsCtx, b: string | null) {
  if (!b) return false;
  if (ctx.MAINLINE_CACHE.has(b)) return ctx.MAINLINE_CACHE.get(b);
  const names = MAINLINE.slice();
  const originHead = git(ctx, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead) names.push(originHead.slice(originHead.indexOf('/') + 1)); // past the remote's name: a branch name can hold a '/'
  const result = names.includes(b);
  ctx.MAINLINE_CACHE.set(b, result);
  return result;
}
export function mainlineRefs(ctx: DocsCtx): string[] {
  if (ctx.MAINLINE_REFS_CACHE) return ctx.MAINLINE_REFS_CACHE;
  const refs = MAINLINE.filter((n) => git(ctx, ['rev-parse', '--verify', '--quiet', `refs/heads/${n}`]) !== null);
  const originHead = git(ctx, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead) refs.push(originHead);
  for (const n of MAINLINE) {
    if (git(ctx, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${n}`]) !== null) refs.push(`origin/${n}`);
  }
  return (ctx.MAINLINE_REFS_CACHE = [...new Set(refs)]);
}

// The files this branch COMMITTED since it left mainline, by their blob at that tip: the evidence that lets a later
// mainline session tell the branch landed even when it was squashed or rebased. Uncommitted and untracked files stay
// out - a log or scratch file never reaches mainline, and recording one would make the branch look unmerged forever.
const blobAt = (ctx: DocsCtx, ref: string, f: string) => (git(ctx, ['rev-parse', `${ref}:${f}`]) || '-').slice(0, 12);
export function branchFiles(ctx: DocsCtx, base: string | null, ref: string = 'HEAD'): Record<string, string> {
  const changed = base ? (git(ctx, ['diff', '--name-only', `${base}..${ref}`]) || '').split('\n').filter(Boolean) : [];
  const out: Record<string, string> = {};
  for (const f of changed.filter((x) => !x.startsWith(`${shownFrom(ctx.ROOT, ctx.DOCS_ROOT)}/`)).slice(0, BRANCH_FILES_MAX)) out[f] = blobAt(ctx, ref, f);
  return out;
}
export const isAncestor = (ctx: DocsCtx, sha: string, ref: string) => {
  const k = `${sha}..${ref}`;
  if (!ctx.ANCESTRY.has(k)) {
    const r = spawnSync('git', ['-c', 'core.fsmonitor=false', 'merge-base', '--is-ancestor', sha, ref], { cwd: ctx.ROOT, timeout: budgetMs(ctx) || 1, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    noteTimeout(ctx, r.error);
    ctx.ANCESTRY.set(k, r.status === 0);
  }
  return ctx.ANCESTRY.get(k);
};
// Has this commit already reached mainline? Measured against every mainline ref that exists, so the answer does not
// depend on which branch the session happens to sit on.
export const inMainline = (ctx: DocsCtx, sha: string) => mainlineRefs(ctx).some((ref) => isAncestor(ctx, sha, ref));
// Null is no answer: git failed or was cut. It is never 'no branches', so nothing is deleted or folded on it.
export function branchTips(ctx: DocsCtx): Map<string, string> | null {
  if (ctx.TIPS_CACHE === undefined) {
    const rows = git(ctx, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads']);
    ctx.TIPS_CACHE = rows === null ? null : new Map(rows.split('\n').filter(Boolean).map((row) => [row.slice(0, row.lastIndexOf(' ')), row.slice(row.lastIndexOf(' ') + 1)]));
  }
  return ctx.TIPS_CACHE;
}
export const liveBranches = (ctx: DocsCtx): Set<string> | null => { const tips = branchTips(ctx); return tips && new Set([...tips.keys()].map(safe)); };
// The branch's ref while it still exists. BASE.json is a snapshot, the ref is the branch itself: a snapshot taken
// before the branch's first commit says head === base forever, and only the ref can correct it.
export const branchTip = (ctx: DocsCtx, meta: Meta | null | undefined) => (meta && meta.branch ? branchTips(ctx)?.get(meta.branch) || null : null);
export const isShallow = (ctx: DocsCtx) => (ctx.SHALLOW_CACHE === undefined ? (ctx.SHALLOW_CACHE = git(ctx, ['rev-parse', '--is-shallow-repository']) === 'true') : ctx.SHALLOW_CACHE);
