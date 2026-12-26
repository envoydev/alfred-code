// docs-repo.mts - the docs engine's git-state probes and the domain list: the mapping of a domain to its folder, the time budget, the git call, the branch, the mode and mainline answers, the ancestry walks. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function takes the instance's state as its first parameter (ctx, from docs-command.mts): this part holds no state of its own.
import { BRANCH_FILES_MAX, GIT_TIMEOUT_MS, MAINLINE, MIN_GIT_MS, RESERVED_DOMAIN_NAMES, declaredVersioning, mapNames, overlayClash, safe, timedOut } from './docs-base.mts';
import type { Meta } from './docs-base.mts';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import type { DocsCtx } from './docs-ctx.mts';
import { durableDomains } from './docs-watch.mts';
import { docsRel, metaFor, overlayNames, readMeta, shown } from './docs-write.mts';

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
    // quotePath off: a non-ASCII path arrives as written, not octal-escaped; maxBuffer: ls-files on a big tree passes the 1MB default
    const out = execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: ctx.ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, ...opts, timeout: timeoutMs, env: { ...((opts && opts.env) || process.env), GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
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
export function tracked(ctx: DocsCtx) {
  if (ctx.TRACKED_CACHE === undefined) ctx.TRACKED_CACHE = durableDomains(ctx).some((d) => git(ctx, ['ls-files', '--error-unmatch', domainDir(ctx, d)]) !== null);
  return ctx.TRACKED_CACHE;
}
function rootIgnored(ctx: DocsCtx) {
  if (ctx.IGNORED_CACHE === undefined) { const rel = docsRel(ctx); ctx.IGNORED_CACHE = Boolean(rel) && git(ctx, ['check-ignore', '-q', '--', `${rel}/`]) !== null; }
  return ctx.IGNORED_CACHE;
}
// The ONE rule for an ABSENT declaration, shared with the installer's seed (scripts/install/docs.mts) and stamp-docs-root.js
// (tests/docs-versioning-rule.test.mts runs all three over the same repos): the docs are kept out of git - 'local' - only when no domain is tracked AND
// either (a) a domain exists, or (b) git ignores the docs root. Everything else is 'git', a fresh project whose docs
// root is not ignored included: its docs will be committed with the code unless someone says otherwise. A tracked
// domain wins over an ignored root - a doc force-added under an ignore pattern is committed all the same.
const keptOutOfGit = (ctx: DocsCtx) => !tracked(ctx) && (durableDomains(ctx).length > 0 || rootIgnored(ctx));
export const docsMode = (ctx: DocsCtx) => (ctx.MODE_CACHE || (ctx.MODE_CACHE = (declaredVersioning() || {}).mode || (!hasGit(ctx) || keptOutOfGit(ctx) ? 'local' : 'git')));
export const gitVersioned = (ctx: DocsCtx) => docsMode(ctx) === 'git';
// The declaration and the repo can disagree: docs committed under a 'local' install, or ignored under a 'git' one.
// The SETTING wins - a doc write must never be silently untracked or silently local - so the disagreement is
// REPORTED in these words, by `status` and by the session-start block alike, instead of being resolved the other
// way behind the user. Without a repo, or before the docs exist, there is no fact to disagree with.
export function versioningMismatch(ctx: DocsCtx) {
  const declared = declaredVersioning();
  // 'Are there docs at all', not 'does architecture/ exist': the disagreement is about the docs this engine
  // actually reads, which are every domain's files. A docs root holding no domain governs nothing, so there is
  // still no fact to disagree with - and the one line whose job is to report the disagreement used to stay
  // silent for every project documented outside architecture/, the case it exists for.
  if (!declared || !hasGit(ctx) || !domains(ctx).length) return null;
  // The docs ROOT, since tracked() now answers for every domain under it rather than one folder.
  const where = docsRel(ctx);
  if (declared.mode === 'git' && !tracked(ctx)) {
    // Not committed YET is no disagreement (audit 2026-11-03 SYS-04): the installer seeds GIT-PREFERENCES.md under a
    // 'git' declaration and nobody has committed it, and every fresh install read 'mismatch' at each start and compaction.
    // The docs disagree with 'git' only once git ignores their root, or history holds a commit of them the index no
    // longer does (one `git log` on this path alone).
    if (where && !rootIgnored(ctx) && !git(ctx, ['log', '-1', '--format=%H', '--', where])) return null;
    return `Versioning mismatch: ${declared.key} declares 'git', but ${where} is not tracked by git - the setting wins, so doc sections are written in place and nothing versions them until the docs are committed. Switch it to local in /alfred-code:configure's Environment area when these docs are never meant to be committed.`;
  }
  if (declared.mode === 'local' && tracked(ctx)) {
    return `Versioning mismatch: ${declared.key} declares 'local', but ${where} is tracked by git - the setting wins, so this branch's sections stay in the overlay under ${shown(ctx, ctx.BRANCHES)}/ until a promote folds them into the committed text.`;
  }
  return null;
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
  for (const f of changed.filter((x) => !x.startsWith(`${docsRel(ctx)}/`)).slice(0, BRANCH_FILES_MAX)) out[f] = blobAt(ctx, ref, f);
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
const isCommit = (ctx: DocsCtx, sha: string | null | undefined) => {
  if (!sha) return false;
  if (!ctx.COMMITS.has(sha)) ctx.COMMITS.set(sha, git(ctx, ['rev-parse', '--verify', `${sha}^{commit}`]) !== null);
  return ctx.COMMITS.get(sha);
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

// Direct proof that a branch was merged: a commit in mainline's history names the branch's tip as a parent other
// than its first, so a merge commit brought it in.
const mergedInto = (ctx: DocsCtx, tip: string) => (git(ctx, ['rev-list', '--parents', '--ancestry-path', '--merges', `${tip}..HEAD`]) || '')
  .split('\n').filter(Boolean).some((row) => row.split(' ').slice(2).includes(tip));
const onMainlineFirstParent = (ctx: DocsCtx, sha: string, base: string) => {
  const k = `${sha}|${base}`;
  if (!ctx.FIRST_PARENT.has(k)) {
    ctx.FIRST_PARENT.set(k, mainlineRefs(ctx)
      .some((ref) => (git(ctx, ['rev-list', '--first-parent', `${base}..${ref}`]) || '').split('\n').includes(sha)));
  }
  return ctx.FIRST_PARENT.get(k);
};

// A branch landed when its last recorded commit is part of HEAD - provided it had commits of its own - or when every
// file it changed now holds, at HEAD, the content the branch gave it (a squash or a rebase leaves no ancestor), or
// when a merge commit here names its tip.
export function mergedBranches(ctx: DocsCtx): { name: string, branch: string, how: string }[] {
  if (!hasGit(ctx) || gitVersioned(ctx) || isShallow(ctx)) return [];
  // With no list of branches a live one reads as deleted, and its last recorded commit as all it did.
  if (overlayNames(ctx).length > 0 && branchTips(ctx) === null) return [];
  const here = branch(ctx) || '';
  const current = safe(here);
  const out = [];
  for (const name of overlayNames(ctx)) {
    // Skip the overlay of the branch checked out here - by OWNER, not by directory name: 'feature/login' and
    // 'feature-login' share a directory, and skipping by name alone would hide the owner's landed work from
    // every session that happens to sit on the other branch.
    if (name === current && !overlayClash(path.join(ctx.BRANCHES, name), here)) continue;
    const stored = readMeta(ctx, name);
    if (!stored || !stored.head) continue;
    const tip = branchTip(ctx, stored);
    // A live branch still short of mainline can be re-measured from its ref, which replaces a snapshot taken before
    // its first commit. Once its tip IS in mainline only the snapshot can still say what the branch's own work was,
    // so there the stored numbers stand and the merge commit carries the proof instead.
    const meta = tip && tip !== stored.head && !inMainline(ctx, tip) ? metaFor(ctx, stored.branch || name, tip) : stored;
    // Both routes below that reason from the fork point stand down when it is not a commit this repo has: with a
    // base nothing can be measured against, `head !== base` means nothing and the first-parent guard cannot tell
    // mainline's own commits apart. The blob route carries its own evidence and is left alone.
    const baseOk = isCommit(ctx, meta.base);
    const ownCommits = baseOk && meta.head !== meta.base;
    const ancestor = ownCommits && meta.head !== null && isAncestor(ctx, meta.head, 'HEAD');
    const files = Object.entries(meta.files || {});
    const landed = !ancestor && files.length > 0 && files.every(([f, blob]) => (blob === '-'
      ? git(ctx, ['cat-file', '-e', `HEAD:${f}`]) === null
      : (git(ctx, ['rev-parse', `HEAD:${f}`]) || '').startsWith(blob)));
    // Only a snapshot the ref has outgrown needs this route: when the two agree, the ancestor check above already
    // asked about that same commit. Everything else here keeps a branch that committed nothing of its own out of
    // it: the tip must have left the RECORDED fork point, and it must not be a commit mainline itself made.
    const byMerge = !ancestor && !landed && baseOk && tip !== null && meta.base !== null && tip !== stored.head && tip !== meta.base
      && isAncestor(ctx, tip, 'HEAD') && !onMainlineFirstParent(ctx, tip, meta.base) && mergedInto(ctx, tip);
    if (ancestor || landed || byMerge) out.push({ name, branch: meta.branch || name, how: ancestor ? 'ancestor' : landed ? 'blobs' : 'merge' });
  }
  // One call cut, and 'the file is gone at HEAD' may be that call's silence: a promote deletes the overlay it folds in.
  return outOfTime(ctx) ? [] : out;
}
