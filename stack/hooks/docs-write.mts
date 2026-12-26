// docs-write.mts - the section writers: the base meta, the in-place write and the overlay write. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import { COMMENT, COVERS, MAX_SECTION_CHARS, STAMP, docLines, globList, keepEol, key, matches, messageOf, norm, overlayOwner, overrideFiles, readMetaAt, safe, shownFrom } from './docs-base.mts';
import type { Meta, Section, SetResult } from './docs-base.mts';
import fs from 'node:fs';
import path from 'node:path';
import { ensureHeadingAndId, sectionHash, sectionId, spliceSection } from './docs-sections.mts';
import type { DocsCtx } from './docs-ctx.mts';
import { branch, branchFiles, branchTip, git, gitVersioned, hasGit, inMainline, isMainline, mainlineRefs, outOfTime } from './docs-repo.mts';
import { docFiles, fileDomain, findFile, overlayDir, parseRef, relKey } from './docs-versioning.mts';
import { notOwnedMatch, notOwnedOf, recomputed } from './docs-watch.mts';
import { parse, sectionOverrides, sections } from './docs-read.mts';
import { captureStamp } from './docs-files.mts';

export const shown = (ctx: DocsCtx, p: string) => shownFrom(ctx.ROOT, p);
export const docsRel = (ctx: DocsCtx) => shown(ctx, ctx.DOCS_ROOT);

// What a branch holds, measured from one ref: its fork point (the nearest mainline merge-base), its tip, and the
// files it committed since. Sound only while the branch has NOT reached mainline - once it has, the merge-base
// collapses onto the tip and the fork point is no longer measurable, which is why the snapshot is kept at all.
export function metaFor(ctx: DocsCtx, b: string | null, ref: string, head: string | null = git(ctx, ['rev-parse', ref])): Meta {
  const merged = mainlineRefs(ctx).map((r) => git(ctx, ['merge-base', ref, r])).filter(Boolean)
    .map((mb) => ({ mb, count: Number(git(ctx, ['rev-list', '--count', `${mb}..${ref}`]) || 0) }));
  const base = merged.length ? merged.reduce((best, x) => (x.count < best.count ? x : best)).mb : head;
  return { branch: b, base, head, files: branchFiles(ctx, base, ref), updated: new Date().toISOString() };
}
// ONE rule decides every write: a snapshot is only ever taken while the branch is still short of mainline. Once its
// tip has reached mainline nothing here is measurable any more - the merge-base has collapsed onto the tip, so a
// rewrite would say 'no commits of its own' about a branch that landed (stranding its sections forever) and 'own
// commits' about one that only caught up (promoting sections still being written). The existing snapshot, taken
// while both were still knowable, is kept whole: base, head and files.
function writeBaseMeta(ctx: DocsCtx, dir: string, b: string | null, ref: string = 'HEAD') {
  const head = git(ctx, ['rev-parse', ref]);
  if (head && inMainline(ctx, head) && readMetaAt(dir)) return;
  const meta = metaFor(ctx, b, ref, head);
  // A git call the time budget skipped or cut measured nothing: the snapshot on disk stays, and a later start takes it.
  if (outOfTime(ctx)) return;
  fs.writeFileSync(path.join(dir, 'BASE.json'), `${JSON.stringify(meta, null, 2)}\n`);
}
// Every live overlay is refreshed here, not just this branch's: a branch is only checked out again when someone works
// on it, so a branch that committed after its sections were written would otherwise carry a snapshot from before
// those commits until it is deleted.
export function refreshBaseMeta(ctx: DocsCtx) {
  const dir = overlayDir(ctx);
  if (dir && fs.existsSync(dir)) writeBaseMeta(ctx, dir, branch(ctx));
  if (!hasGit(ctx) || gitVersioned(ctx)) return;
  const current = safe(branch(ctx) || '');
  for (const name of overlayNames(ctx)) {
    if (name === current) continue;
    const meta = readMeta(ctx, name);
    const tip = branchTip(ctx, meta);
    if (!meta || !tip || tip === meta.head || inMainline(ctx, tip)) continue;
    writeBaseMeta(ctx, path.join(ctx.BRANCHES, name), meta.branch, tip);
  }
}
export const readMeta = (ctx: DocsCtx, name: string) => readMetaAt(path.join(ctx.BRANCHES, name));

// The domain goes first: two domains can hold the same relKey (every domain owns a references/ folder, and a
// shared topic name there is ordinary), so without it their overrides, bases and conflict markers would land on
// the same path and the second write would silently erase the first.
export const overlayParts = (ctx: DocsCtx, file: string, id: string) => [fileDomain(ctx, file), ...relKey(ctx, file).split('/'), `${id}.md`];

// `expect` is the hash of the text the writer was SHOWN (the finish ask hands it over). Two agents that both rewrite
// one section used to race: the second `set` won silently and the first's text was gone. A mismatch refuses the write
// and hands the current text back, so the second re-applies on top instead of overwriting what it never read. A `set`
// with no hash is unchanged - nothing that exists today has to pass one.
export function set(ctx: DocsCtx, ref: unknown, newText: unknown, expect?: string): SetResult {
  const [fileKey, sec] = String(ref).split('#');
  if (!sec) return { error: 'name one section: set <file>#<id> - whole-file writes are not supported' };
  // Resolved separately from findFile below: a notOwned file is excluded from domainFiles (never
  // sectioned), so findFile alone cannot tell 'unowned' apart from 'no such file'. parseRef names the
  // domain when the ref itself is domain-qualified (<domain>/<file>#<id>), whatever domainFiles says -
  // but a BARE ref cannot fall back the same way: parseRef's own domain search runs over domainFiles,
  // which has already excluded the file, so a bare ref to one resolves no domain at all. notOwnedMatch
  // covers that spelling too, over every domain's notOwnedOf, so the refusal is not qualified-spelling-only.
  let parsed;
  try { parsed = parseRef(ctx, fileKey); } catch (e) { return { error: messageOf(e) }; }
  if (parsed.domain && matches(notOwnedOf(ctx, parsed.domain), parsed.file)) {
    return { error: `${parsed.file} is maintained by another skill - this engine does not write it` };
  }
  if (!parsed.domain) {
    const bare = notOwnedMatch(ctx, fileKey);
    if (bare) return { error: `${bare.file} is maintained by another skill - this engine does not write it` };
  }
  let file;
  try { file = findFile(ctx, fileKey); } catch (e) { return { error: messageOf(e) }; }
  if (!file) return { error: `no such doc file: ${fileKey}` };
  if (!/^[\w.-]+$/.test(sec)) return { error: `not a valid section id: ${sec}` };
  if (!String(newText).trim()) return { error: 'empty section text: nothing written' };
  const gitRepo = hasGit(ctx);
  const b = branch(ctx);
  if (gitRepo && !b && git(ctx, ['rev-parse', 'HEAD']) !== null) return { error: 'detached HEAD: check out a branch before writing docs' };
  const hit = sections(ctx, file).find((s) => s.id === `${key(file)}#${sec}`);
  if (expect && (!hit || sectionHash(hit.text) !== expect)) {
    const now = hit ? hit.text : '';
    const body = now.length > MAX_SECTION_CHARS ? `${now.slice(0, MAX_SECTION_CHARS)}\n... (${now.length - MAX_SECTION_CHARS} more chars: 'docs.js show ${fileKey}#${sec}')` : now;
    return {
      error: [
        `${fileKey}#${sec} changed while you were working - nothing was written. Here it is now:`,
        '', ...(hit ? [body] : ['(it is gone from the docs)']), '',
        hit
          ? `Re-apply only what your change made untrue on top of THAT text, then: docs.js set ${fileKey}#${sec} --expect ${sectionHash(hit.text)}`
          : `Someone removed it while you worked. Write it back with: docs.js set ${fileKey}#${sec}`,
      ].join('\n'),
    };
  }
  const lines = ensureHeadingAndId(newText, sec, `${'#'.repeat(hit ? hit.level : 2)} ${hit ? hit.heading : sec.replace(/-/g, ' ')}`);
  let j = 2;
  const meta: string[] = [];
  while (j < lines.length && COMMENT.test(lines[j] as string)) meta.push(lines[j++] as string);
  const kept = meta.filter((m) => !STAMP.test(m));
  if (hit && hit.declared && !kept.some((m) => COVERS.test(m))) kept.unshift(`<!-- covers: ${(COVERS.exec(hit.text) || [])[1]} -->`);
  const own = globList((COVERS.exec(kept.join('\n')) || [])[1] || '');
  const stampLine = gitRepo ? captureStamp(ctx, own.length ? own : (hit ? hit.covers : [])) : '';
  const text = [lines[0], lines[1], ...kept, ...(stampLine ? [stampLine] : []), ...lines.slice(j)].join('\n');
  // A recomputed domain is written in place on every branch: the next capture rewrites it from the code, so an
  // overlay would only keep a branch's copy of text that is about to be replaced.
  if (!gitRepo || gitVersioned(ctx) || isMainline(ctx, b) || recomputed(ctx, fileDomain(ctx, file))) return writeInPlace(ctx, file, sec, text);
  return writeOverride(ctx, file, sec, text, b);
}

// A promote conflict can otherwise only be resolved by adopting the branch's lines. Writing this section on
// mainline - by any text, including mainline's own unchanged one - is the human's deliberate call: it clears
// every branch's pending conflict marker for this id, discarding that branch's override rather than blending
// it again.
function writeInPlace(ctx: DocsCtx, file: string, sec: string, text: string): SetResult {
  const raw = fs.readFileSync(file, 'utf8');
  const own = parse(ctx, file, raw).find((s) => s.id === `${key(file)}#${sec}`);
  const next = own ? spliceSection(docLines(raw), own, text).join('\n') : `${norm(raw)}\n\n${norm(text)}\n`;
  fs.writeFileSync(file, keepEol(raw, next));
  const resolved = [];
  if (hasGit(ctx) && !gitVersioned(ctx) && isMainline(ctx, branch(ctx))) {
    const parts = overlayParts(ctx, file, sec);
    for (const name of overlayNames(ctx)) {
      const bdir = path.join(ctx.BRANCHES, name);
      const marker = path.join(bdir, '.conflict', ...parts);
      if (!fs.existsSync(marker)) continue;
      fs.rmSync(path.join(bdir, ...parts), { force: true });
      fs.rmSync(path.join(bdir, '.base', ...parts), { force: true });
      fs.rmSync(marker, { force: true });
      if (overrideFiles(bdir).length === 0) fs.rmSync(bdir, { recursive: true, force: true });
      resolved.push(name);
    }
  }
  return { wrote: shown(ctx, file), inPlace: true, added: !own, resolved };
}

// Parent and child overrides never coexist: a section already served from an ancestor's override lands inside
// that ancestor's file instead of a file of its own, and setting a parent absorbs (and drops) any override of
// its own descendants - one override file per nested block, so every reader sees exactly one.
function writeOverride(ctx: DocsCtx, file: string, sec: string, text: string, b: string | null): SetResult {
  const dir = path.join(ctx.BRANCHES, safe(b));
  const owner = overlayOwner(dir);
  if (owner && owner !== b) return { error: `${shown(ctx, dir)} holds ${owner}'s doc versions, not ${b}'s (both names fold onto one directory) - rename one branch, or promote/prune ${owner} first` };
  const current = sections(ctx, file);
  const hit = current.find((s) => s.id === `${key(file)}#${sec}`);
  if (hit && hit.overrideOf && hit.overrideOf !== sec) {
    const ancestor = (current.find((s) => sectionId(s) === hit.overrideOf) as Section);
    const spliced = spliceSection(ancestor.text.split('\n'), { start: hit.start - ancestor.start, end: hit.end - ancestor.start }, text);
    const target = path.join(dir, ...overlayParts(ctx, file, hit.overrideOf));
    const base = path.join(dir, '.base', ...overlayParts(ctx, file, hit.overrideOf));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${norm(spliced.join('\n'))}\n`);
    writeBaseMeta(ctx, dir, b);
    return { wrote: shown(ctx, target), base: shown(ctx, base), into: hit.overrideOf };
  }
  const mainlineForDrop = parse(ctx, file, fs.readFileSync(file, 'utf8'));
  const dropParent = mainlineForDrop.find((s) => s.id === `${key(file)}#${sec}`);
  if (dropParent) {
    for (const [id, opath] of sectionOverrides(ctx, file, dir)) {
      if (id === sec) continue;
      const descMain = mainlineForDrop.find((s) => sectionId(s) === id);
      if (descMain && descMain.start > dropParent.start && descMain.end <= dropParent.end) {
        fs.rmSync(opath, { force: true });
        fs.rmSync(path.join(dir, '.base', ...overlayParts(ctx, file, id)), { force: true });
      }
    }
  }
  const target = path.join(dir, ...overlayParts(ctx, file, sec));
  const base = path.join(dir, '.base', ...overlayParts(ctx, file, sec));
  if (!fs.existsSync(base)) {
    const mainline = parse(ctx, file, fs.readFileSync(file, 'utf8')).find((s) => s.id === `${key(file)}#${sec}`);
    fs.mkdirSync(path.dirname(base), { recursive: true });
    fs.writeFileSync(base, mainline ? mainline.text : '');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${norm(text)}\n`);
  writeBaseMeta(ctx, dir, b);
  return { wrote: shown(ctx, target), base: shown(ctx, base) };
}

export function allSections(ctx: DocsCtx): Section[] {
  return docFiles(ctx).flatMap((f) => sections(ctx, f));
}

export const overlayNames = (ctx: DocsCtx): string[] => (fs.existsSync(ctx.BRANCHES) ? fs.readdirSync(ctx.BRANCHES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []);
