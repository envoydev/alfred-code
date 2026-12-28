// docs-promote.mts - the proof that a branch landed, the promote of its overrides into mainline and the prune of the overlays. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import { COVERS, DAY_MS, LOCK_STALE_MS, MAP_DOMAINS, ORPHAN_OVERLAY_DAYS } from './docs-constants.mts';
import { docLines, dotName, globList, keepEol, newestFileMs, norm, overlayClash, overlayOwner, overrideFiles, safe, safeRead } from './docs-base.mts';
import type { Meta, PromoteOk, PromoteResult, PromoteRow } from './docs-types.mts';
import fs from 'node:fs';
import path from 'node:path';
import { spliceSection, stripStamp, withStamp } from './docs-sections.mts';
import type { DocsCtx } from './docs-ctx.mts';
import { branch, branchTip, branchTips, domainDir, domains, git, hasGit, inMainline, isAncestor, isMainline, isShallow, liveBranches, mainlineRefs, mapDomain, outOfTime } from './docs-repo.mts';
import { metaFor, overlayNames, readMeta, shown } from './docs-write.mts';
import { domainFiles, gitVersioned } from './docs-versioning.mts';
import { notOwnedOverride } from './docs-watch.mts';
import { merge3, parse } from './docs-read.mts';
import { captureStamp } from './docs-files.mts';

const isCommit = (ctx: DocsCtx, sha: string | null | undefined) => {
  if (!sha) return false;
  if (!ctx.COMMITS.has(sha)) ctx.COMMITS.set(sha, git(ctx, ['rev-parse', '--verify', `${sha}^{commit}`]) !== null);
  return ctx.COMMITS.get(sha);
};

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
function mergedBranches(ctx: DocsCtx): { name: string, branch: string, how: string }[] {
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

function takeLock(ctx: DocsCtx): (() => void) | null {
  const file = path.join(ctx.BRANCHES, '.promote.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`, { flag: 'wx' });
      return () => { try { fs.rmSync(file, { force: true }); } catch {} };
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) return null;
      let ageMs = LOCK_STALE_MS + 1;
      try { ageMs = Date.now() - fs.statSync(file).mtimeMs; } catch {}
      if (ageMs < LOCK_STALE_MS) return null;
      try { fs.rmSync(file, { force: true }); } catch { return null; }
    }
  }
  return null;
}

export function promote(ctx: DocsCtx, name: string): PromoteResult {
  const dir = path.join(ctx.BRANCHES, safe(name));
  if (dotName(name) || !fs.existsSync(dir)) return { error: `no doc overrides for ${name}` };
  // Both names fold onto one directory. Promoting by a name that is a live branch of its own, while the overlay
  // records a DIFFERENT branch, would fold one branch's decisions into mainline under the other's name.
  const owner = overlayOwner(dir);
  if (owner && owner !== name && branchTips(ctx)?.has(name) !== false) {
    return { error: `${shown(ctx, dir)} holds ${owner}'s doc versions, not ${name}'s (both names fold onto one directory) - promote ${owner} instead` };
  }
  const release = takeLock(ctx);
  if (!release) return { results: [], removed: false, changed: false, locked: true };
  try { return promoteLocked(ctx, name, dir); } finally { release(); }
}

function promoteLocked(ctx: DocsCtx, name: string, dir: string): PromoteResult {
  const results: (PromoteRow & { path: string })[] = [];
  let freshConflict = false;
  for (let over of overrideFiles(dir)) {
    let rel = path.relative(dir, over).split(path.sep);
    const id = path.basename((rel.pop() as string), '.md');
    // rel's own leading segment is the domain overlayParts wrote (kept in rel for the .base/.conflict
    // paths below, which mirror overlayParts' own shape); only the mainline file lives outside it.
    const [domain, ...relParts] = rel;
    let mainline = domain ? `${path.join(domainDir(ctx, domain), ...relParts)}.md` : '';
    // The segment on disk is trusted only once it names a real domain and - where the composed path already exists -
    // only once that file is one of the domain's own. A composed path that does not exist is the ordinary 'mainline
    // dropped this file' conflict below. An EXISTING file another domain owns is the dangerous case: an overlay written
    // before domains, or one whose file has since moved to another domain, would fold into that unrelated file and the
    // overlay holding the only other copy would then be deleted. One case is fixed automatically: NO domain segment at
    // all, since 'architecture' was the only domain the engine wrote before domains existed, so the whole rel IS the
    // old relKey. Anything else is reported, never guessed.
    let stranded = !domain || !mainline || !domains(ctx).includes(domain)
      || (fs.existsSync(mainline) && !domainFiles(ctx, domain).includes(mainline));
    // the map's home that holds the file - its own home first: architecture/ until the awareness move, awareness/ after it
    const legacyOf = (d: string) => `${path.join(domainDir(ctx, d), ...rel)}.md`;
    const home = stranded && [mapDomain(ctx), ...MAP_DOMAINS].find((d) => domains(ctx).includes(d) && domainFiles(ctx, d).includes(legacyOf(d)));
    if (home) {
      const legacy = legacyOf(home);
      // The rescue moves the FILES onto the domain-qualified shape, not just the `mainline` pointer: a
      // marker later written under the legacy rel would sit where writeInPlace never looks (it always
      // builds a marker path from overlayParts, domain-qualified), so a migrated overlay's own
      // conflict could never be resolved the documented way. Moving the override, its .base twin and
      // any .conflict twin already on disk onto `<home>/` first means every line below - base
      // read, marker path, post-fold cleanup - runs over one spelling, the same as an overlay this
      // version wrote itself.
      const migrate = (root: string) => {
        const from = path.join(root, ...rel, `${id}.md`);
        const to = path.join(root, home, ...rel, `${id}.md`);
        if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
        return to;
      };
      over = migrate(dir);
      migrate(path.join(dir, '.base'));
      migrate(path.join(dir, '.conflict'));
      rel = [home, ...rel];
      mainline = legacy;
      stranded = false;
    }
    const label = stranded ? [...rel, id].join('/') : `${path.basename(mainline, '.md')}#${id}`;
    const marker = path.join(dir, '.conflict', ...rel, `${id}.md`);
    // A standing conflict is flagged with a marker holding mainline's text at THIS moment - not to compare
    // against later (any set of the section on mainline resolves it, whatever it says), just for reference.
    // Only a marker that did not already exist counts toward whether this run changed anything.
    const flagConflict = (why: string, mainlineText: string) => {
      if (!fs.existsSync(marker)) freshConflict = true;
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, `${stripStamp(mainlineText || '')}\n`);
      results.push({ id: label, result: 'conflict', why, path: over });
    };
    if (stranded) {
      // A fourth, distinguishable cause: the domain and the file both still exist, but the domain has
      // since declared the file notOwned - none of the other three causes' shared advice ('move the text
      // under the right domain by hand, then promote again') can ever apply, because promoting again
      // hits this same check forever. Reported on its own, with advice that can actually be followed.
      const orphan = notOwnedOverride(ctx, dir, over);
      flagConflict(orphan
        ? `${orphan.target} is declared notOwned by ${orphan.domain}/watch.json - this override will never be folded automatically, however many times promote runs; recover its text by hand from ${shown(ctx, over)} and hand it to whatever now owns ${orphan.target}, then 'docs.js prune ${name}' once you no longer need this branch's copy`
        : 'its overlay path does not resolve to a file any domain in this install owns - an overlay from before domains existed with no matching architecture file, one whose domain moved, or one nested deeper than a domain keeps its own files; nothing was folded or removed - move the text under the right domain by hand, then promote again', '');
      continue;
    }
    // No marker here: a missing doc file is a conflict `set` can never match (there is no file to write the
    // section into), so a marker for it could only ever be cleared by prune - which drops the whole branch,
    // including any of its other, perfectly fine overrides. It stays a plain, always-reported conflict.
    if (!fs.existsSync(mainline)) { results.push({ id: label, result: 'conflict', why: 'mainline has no such doc file', path: over }); continue; }
    const raw = fs.readFileSync(mainline, 'utf8');
    const hit = parse(ctx, mainline, raw).find((s) => s.id === label);
    const base = safeRead(path.join(dir, '.base', ...rel, `${id}.md`));
    const mine = fs.readFileSync(over, 'utf8');
    const covers = (t: unknown) => globList((COVERS.exec(norm(t).split('\n').slice(0, 10).join('\n')) || [])[1] || '');
    const restamp = (t: unknown) => withStamp(t, captureStamp(ctx, covers(t)));
    if (!hit) {
      if (norm(base)) { flagConflict('mainline removed this section', ''); continue; }
      const text = norm(restamp(mine));
      // The time budget ran out: the merge or the stamp above is a guess. This section and the rest stay for the next start.
      if (outOfTime(ctx)) break;
      fs.writeFileSync(mainline, keepEol(raw, `${norm(raw)}\n\n${text}\n`));
      results.push({ id: label, result: 'added', path: over });
      continue;
    }
    // An empty base with mainline HOLDING the id means some other branch's own promote already added it (this
    // override's base was captured before that landed) - the same text is a no-op merge, different text is a
    // second, independent decision for the same id and is never silently taken as the winner.
    if (!norm(base)) {
      if (stripStamp(hit.text) !== stripStamp(mine)) { flagConflict('both added this section', hit.text); continue; }
      const text = norm(restamp(mine));
      if (outOfTime(ctx)) break;
      fs.writeFileSync(mainline, keepEol(raw, spliceSection(docLines(raw), hit, text).join('\n')));
      results.push({ id: label, result: 'merged', path: over });
      continue;
    }
    const m = merge3(ctx, stripStamp(hit.text), stripStamp(base), stripStamp(mine), name);
    if (outOfTime(ctx)) break;
    if (m.error || m.conflicts) { flagConflict(m.error || 'both sides changed the same lines', hit.text); continue; }
    const text = norm(restamp(m.text));
    if (outOfTime(ctx)) break;
    fs.writeFileSync(mainline, keepEol(raw, spliceSection(docLines(raw), hit, text).join('\n')));
    results.push({ id: label, result: 'merged', path: over });
  }
  for (const r of results.filter((x) => x.result !== 'conflict')) {
    fs.rmSync(r.path, { force: true });
    fs.rmSync(path.join(dir, '.base', path.relative(dir, r.path)), { force: true });
    fs.rmSync(path.join(dir, '.conflict', path.relative(dir, r.path)), { force: true });
  }
  const removed = overrideFiles(dir).length === 0;
  if (removed) fs.rmSync(dir, { recursive: true, force: true });
  const changed = results.some((x) => x.result !== 'conflict') || freshConflict;
  if (changed) {
    try { fs.appendFileSync(path.join(ctx.BRANCHES, 'promoted.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), branch: safe(name), results: results.map(({ id, result }) => ({ id, result })) })}\n`); } catch {}
  }
  return { results: results.map(({ id, result, why }) => ({ id, result, why })), removed, changed };
}

export function autoPromote(ctx: DocsCtx): ({ branch: string, how: string } & PromoteOk)[] {
  const b = branch(ctx);
  if (!b || !isMainline(ctx, b) || gitVersioned(ctx)) return [];
  // By the branch the overlay records, never by its directory name: the two differ whenever the name was folded
  // (any slash), and only the recorded one passes promote's own owner check. An overlay a promote refuses -
  // removed since mergedBranches listed it (another session's start promoted it), or kept under a folder its recorded
  // branch no longer names - folds nothing here and yields no row.
  // An overlay of the mainline itself: a release up to 3.28 cut a default branch 'release/next' to 'next' and wrote its
  // sections as a feature branch's. Nothing serves them on the mainline, so they are folded in first.
  const own = overlayOwner(path.join(ctx.BRANCHES, safe(b))) === b ? [{ branch: b, how: 'mainline' }] : [];
  // Once the time budget is spent the list is a guess: nothing more is folded, and the next start asks again.
  return [...own, ...mergedBranches(ctx)].flatMap((m) => {
    if (outOfTime(ctx)) return [];
    const p = promote(ctx, m.branch);
    return p.error === undefined ? [{ branch: m.branch, how: m.how, ...p }] : [];
  });
}

// The overlays no promote will ever pick up by itself, in one pass over the branches (mergedBranches is the
// expensive part and is asked once):
//   deleted   - the branch is gone and nothing proved it merged; only the user knows which it was.
//   onMainline - the branch is alive and its tip already sits in mainline with no proof it landed. A branch that
//     merely caught up looks exactly like one whose sections were written before its first commit and was then
//     fast-forwarded in, so the engine cannot choose - but saying nothing leaves the second kind stranded in
//     silence. A branch still sitting ON its own fork point is not either of those: it has committed nothing, so
//     nothing of it can have landed, and inviting a promote there would publish an unfinished decision.
export function unpromotable(ctx: DocsCtx): { deleted: string[], onMainline: string[] } {
  if (!hasGit(ctx) || gitVersioned(ctx)) return { deleted: [], onMainline: [] };
  const live = liveBranches(ctx);
  const current = safe(branch(ctx) || '');
  const merged = new Set(mergedBranches(ctx).map((m) => m.name));
  if (live === null || outOfTime(ctx)) return { deleted: [], onMainline: [] };
  const rest = overlayNames(ctx).filter((n) => n !== current && !merged.has(n));
  // Only a session ON mainline can act on the second list, and only there is HEAD the ref to ask - which is also
  // the question mergedBranches just asked about most of these tips, so the answer is usually already paid for.
  const here = !isMainline(ctx, branch(ctx)) ? [] : rest.filter((n) => live.has(n))
    .filter((n) => { const m = readMeta(ctx, n); const t = branchTip(ctx, m); return Boolean(t) && t !== (m as Meta).base && isAncestor(ctx, (t as string), 'HEAD'); });
  return { deleted: rest.filter((n) => !live.has(n)), onMainline: here };
}

// The names it dropped, or null where git gave no answer on the branches: then nothing is dropped.
export function prune(ctx: DocsCtx, name?: string): string[] | null {
  if (name) {
    const dir = path.join(ctx.BRANCHES, safe(name));
    if (dotName(name) || !fs.existsSync(dir)) return [];
    fs.rmSync(dir, { recursive: true, force: true });
    return [safe(name)];
  }
  // The sweep keeps an overlay while mergedBranches() still names it, which is what stops it dropping a decision a
  // promote could still fold in. Under git versioning that list is empty by design, so the guard would be half
  // gone and a merged, never-promoted overlay would be deleted with its text: the whole machinery stands down
  // here too, and `prune <branch>` above stays the way to drop one by name.
  if (!hasGit(ctx) || gitVersioned(ctx)) return [];
  const live = liveBranches(ctx);
  const merged = new Set(mergedBranches(ctx).map((m) => m.name));
  if (live === null || outOfTime(ctx)) return null;
  const dropped = [];
  for (const n of overlayNames(ctx)) {
    if (live.has(n) || merged.has(n)) continue;
    const dir = path.join(ctx.BRANCHES, n);
    const meta = readMeta(ctx, n);
    const updatedMs = meta && meta.updated ? Date.parse(meta.updated) : NaN;
    const ageMs = Date.now() - (Number.isFinite(updatedMs) ? updatedMs : newestFileMs(dir));
    if (ageMs < ORPHAN_OVERLAY_DAYS * DAY_MS) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    dropped.push(n);
  }
  return dropped;
}
