// docs-read.mts - the section reader: the parse of a doc file, the overlay and conflict views, the three-way merge and the committed blobs. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import { COVERS, HEAD_SNIFF_CHARS, HISTORY, ID, PORCELAIN_CAP, STAMP } from './docs-constants.mts';
import { docLines, globList, key, matches, messageOf, norm, safe, safeRead, slug } from './docs-base.mts';
import type { Heading, MergeResult, OverrideRange, Section } from './docs-types.mts';
import { ensureHeadingAndId, fencer, metaUnder, parseWith, sectionId, stampLineOf, stripStamp, trailingBlanks, withStamp } from './docs-sections.mts';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import type { DocsCtx } from './docs-ctx.mts';
import { docFiles, fileDomain, findFile, loadWatch, overlayDir, overlayParts, relKey } from './docs-versioning.mts';
import { branch, budgetMs, git, noteTimeout, outOfTime } from './docs-repo.mts';

export const isHistory = (ctx: DocsCtx, file: string) => relKey(ctx, file).startsWith('history/') || HISTORY.test(safeRead(file).slice(0, HEAD_SNIFF_CHARS));

// Sections run from one heading (## to ####) to the next heading at the same or a higher level; a section's OWN text
// stops at its first child heading, trailing blank lines dropped, and that is what the size budget measures.
export function parse(ctx: DocsCtx, file: string, raw: string): Section[] {
  const lines = docLines(raw.replace(/^\uFEFF/, '')); // a byte order mark would hide a heading on the first line
  const heads: Heading[] = [];
  const inFence = fencer();
  lines.forEach((line, i) => {
    if (inFence(line)) return;
    const m = (/^(#{1,4})\s+(.+?)\s*$/.exec(line) as [string, string, string] | null);
    if (m && m[1].length >= 2) heads.push({ level: m[1].length, heading: m[2].replace(/[`*]/g, ''), line: i });
  });
  const preamble = lines.slice(0, heads.length ? (heads[0] as Heading).line : lines.length).join('\n');
  const fileCovers = globList((COVERS.exec(preamble) || [])[1] || '');
  const history = relKey(ctx, file).startsWith('history/') || HISTORY.test(raw.slice(0, HEAD_SNIFF_CHARS));
  const fileStamp = STAMP.exec(preamble) || [];
  return heads.map((h, i) => {
    let end = lines.length;
    for (let j = i + 1; j < heads.length; j++) if ((heads[j] as Heading).level <= h.level) { end = (heads[j] as Heading).line; break; }
    const ownEnd = i + 1 < heads.length ? Math.min((heads[i + 1] as Heading).line, end) : end;
    const text = lines.slice(h.line, end).join('\n');
    const meta = metaUnder(lines, h.line);
    const own = globList((COVERS.exec(meta) || [])[1] || '');
    const declaredId = (ID.exec(meta) || [])[1];
    const stamp = STAMP.exec(meta) || fileStamp;
    return {
      id: `${key(file)}#${declaredId || slug(h.heading)}`, file, from: file, heading: h.heading, level: h.level,
      start: h.line, end, ownEnd, text, chars: text.length, ownChars: lines.slice(h.line, ownEnd).join('\n').replace(/\s+$/, '').length,
      covers: own.length ? own : fileCovers, declared: own.length > 0, declaredId: declaredId || '', history,
      stamp: stamp[1] || '', stampWith: parseWith(stamp[2]), overlaid: false,
    };
  });
}

export function sectionOverrides(ctx: DocsCtx, file: string, dir: string | null): Map<string, string> {
  if (!dir) return new Map();
  const sdir = path.join(dir, fileDomain(ctx, file), ...relKey(ctx, file).split('/'));
  if (!fs.existsSync(sdir)) return new Map();
  return new Map(fs.readdirSync(sdir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => [e.name.slice(0, -3), path.join(sdir, e.name)]));
}
// Three-way merge of three texts through git merge-file; conflicts come back as marked text.
export function merge3(ctx: DocsCtx, ours: string, base: string, theirs: string, name: string): MergeResult {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-merge-'));
  try {
    const trim = (t: unknown) => `${String(t).replace(/\n+$/, '')}\n`;
    const [a, o, b] = (['mainline', 'base', 'branch'].map((n, i) => { const p = path.join(tmp, n); fs.writeFileSync(p, trim([ours, base, theirs][i])); return p; }) as [string, string, string]);
    const r = spawnSync('git', ['-c', 'core.fsmonitor=false', 'merge-file', '-p', '-L', 'mainline', '-L', 'base', '-L', name, a, o, b], { encoding: 'utf8', timeout: budgetMs(ctx) || 1, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    noteTimeout(ctx, r.error);
    if (r.status === null || r.status > 127) return { error: (r.stderr || 'git merge-file failed').trim() };
    return { text: r.stdout, conflicts: r.status };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const baseText = (ctx: DocsCtx, dir: string, file: string, id: string) => safeRead(path.join(dir, '.base', ...overlayParts(ctx, file, id)));

// What a branch reads for a section it overrides: its own text while mainline still holds the base it started from;
// a three-way merge (stamps aside) once mainline moved; its own text, flagged, when both sides changed the same lines.
function servedText(ctx: DocsCtx, dir: string, file: string, id: string, mainlineText: string, overridePath: string) {
  const mine = fs.readFileSync(overridePath, 'utf8');
  const base = baseText(ctx, dir, file, id);
  if (!norm(base) || stripStamp(base) === stripStamp(mainlineText)) return { text: mine, conflict: false };
  const m = merge3(ctx, stripStamp(mainlineText), stripStamp(base), stripStamp(mine), 'branch');
  if (m.error || m.conflicts) return { text: mine, conflict: true };
  return { text: withStamp(m.text, stampLineOf(mine)), conflict: false };
}

function withSectionOverrides(ctx: DocsCtx, file: string, raw: string, dir: string | null): { raw: string, ranges: OverrideRange[] } {
  const over = sectionOverrides(ctx, file, dir);
  if (!over.size) return { raw, ranges: [] };
  const secs = parse(ctx, file, raw);
  const lines = docLines(raw);
  const chosen: { s: Section, id: string }[] = [];
  const seen = new Set();
  for (const s of secs) {
    const id = sectionId(s);
    if (!over.has(id)) continue;
    seen.add(id);
    if (chosen.some((c) => s.start >= c.s.start && s.end <= c.s.end)) continue;
    chosen.push({ s, id });
  }
  const out: string[] = [];
  const ranges: OverrideRange[] = [];
  let at = 0;
  for (const { s, id } of chosen) {
    for (const line of lines.slice(at, s.start)) out.push(line);
    const served = servedText(ctx, (dir as string), file, id, s.text, (over.get(id) as string));
    const body = ensureHeadingAndId(served.text, id, (lines[s.start] as string));
    ranges.push({ start: out.length, end: out.length + body.length, id, path: over.get(id), conflict: served.conflict });
    for (const line of body) out.push(line);
    for (let n = trailingBlanks(lines.slice(s.start, s.end)); n > 0; n -= 1) out.push('');
    at = s.end;
  }
  for (const line of lines.slice(at)) out.push(line);
  for (const [id, p] of over) {
    if (seen.has(id)) continue;
    const orphan = Boolean(norm(baseText(ctx, (dir as string), file, id)));
    const body = ensureHeadingAndId(fs.readFileSync(p, 'utf8'), id, `## ${id}`);
    if (out.length && out[out.length - 1] !== '') out.push('');
    ranges.push({ start: out.length, end: out.length + body.length, id, path: p, orphan, added: !orphan });
    for (const line of body) out.push(line);
  }
  return { raw: out.join('\n'), ranges };
}

export function sections(ctx: DocsCtx, file: string): Section[] {
  const dir = overlayDir(ctx);
  const { raw, ranges } = withSectionOverrides(ctx, file, fs.readFileSync(file, 'utf8'), dir);
  const secs = parse(ctx, file, raw);
  for (const s of secs) {
    const r = ranges.find((x) => s.start >= x.start && s.start < x.end);
    if (r) Object.assign(s, { from: r.path, overlaid: true, overrideOf: r.id, conflict: Boolean(r.conflict), orphan: Boolean(r.orphan), added: Boolean(r.added) });
  }
  return secs;
}

// Both sides of a conflicting section, with git's markers, for reconciling by hand. On a feature branch the overlay is
// the branch's own; on mainline, name the branch whose promote conflicted.
export function conflictView(ctx: DocsCtx, ref: unknown, branchName?: string): string {
  const [fileKey, id] = String(ref).split('#');
  let file;
  try { file = findFile(ctx, fileKey); } catch (e) { return messageOf(e); }
  if (!file || !id) return `name a section: show <file>#<id> --conflict [branch]`;
  const dir = branchName ? path.join(ctx.BRANCHES, safe(branchName)) : overlayDir(ctx);
  const label = branchName || branch(ctx) || 'branch';
  if (!dir) return 'no branch overlay here: on mainline, name the branch - show <file>#<id> --conflict <branch>';
  const over = path.join(dir, ...overlayParts(ctx, file, id));
  if (!fs.existsSync(over)) return `${label} has no version of ${key(file)}#${id}`;
  const main = parse(ctx, file, fs.readFileSync(file, 'utf8')).find((s) => s.id === `${key(file)}#${id}`);
  const m = merge3(ctx, stripStamp(main ? main.text : ''), stripStamp(baseText(ctx, dir, file, id)), stripStamp(fs.readFileSync(over, 'utf8')), label);
  if (m.error) return `cannot merge: ${m.error}`;
  return `${key(file)}#${id} - mainline against ${label}${m.conflicts ? '' : ' (no conflict left)'}\nSave the reconciled section with: node .claude/hooks/docs.js set ${key(file)}#${id}\n\n${m.text}`;
}
// `git status` names a path from the repository's top whatever folder it runs in, and every reader here joins a path to
// ROOT: in a project below that top the prefix is cut, and a path outside the project is left out.
export const repoPrefix = (ctx: DocsCtx): string => {
  if (ctx.PREFIX_CACHE === undefined) ctx.PREFIX_CACHE = fs.existsSync(path.join(ctx.ROOT, '.git')) ? '' : git(ctx, ['rev-parse', '--show-prefix']) || '';
  return ctx.PREFIX_CACHE;
};
// A rename row ('R  old -> new') carries both sides: the old path is otherwise never seen again, so a caller
// watching it would miss its disappearance. Every other row still yields its one path.
export const porcelainPaths = (ctx: DocsCtx): string[] => {
  const prefix = repoPrefix(ctx);
  const all = (git(ctx, ['status', '--porcelain', '--untracked-files=all'], { raw: true }) || '')
    .split('\n').filter(Boolean).flatMap((l) => {
      const rest = l.slice(3);
      return (rest.includes(' -> ') ? rest.split(' -> ') : [rest]).map((p) => p.replace(/^"|"$/g, ''))
        .filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
    });
  if (all.length <= PORCELAIN_CAP) return all;
  let w = null;
  try { w = loadWatch(ctx); } catch { w = null; }
  const globs = w ? w.watch.flatMap((e) => e.globs || []) : [];
  const roots = w ? w.sourceRoots.map((r) => `${String(r).replace(/^\.\//, '').replace(/\/+$/, '')}/`) : [];
  const watched = (p: string) => roots.some((r) => p.startsWith(r)) || (globs.length > 0 && matches(globs, p));
  const first: string[] = [];
  const rest: string[] = [];
  for (const p of all) (watched(p) ? first : rest).push(p);
  return [...first, ...rest].slice(0, PORCELAIN_CAP);
};
export const blobOf = (ctx: DocsCtx, f: string) => (fs.existsSync(path.join(ctx.ROOT, f)) ? (git(ctx, ['hash-object', f]) || '').slice(0, 12) : '-');
// One `git hash-object` per file is one PROCESS per file - 800 dirty files measured 4.5s for the snapshot alone,
// and Stop pays changedSince at the END of every turn until a watch entry hits, so past roughly a thousand dirty
// files the time limit of the hook ends it and the end-of-session ask silently never fires. `--stdin-paths`
// hashes the whole list in one process (the same 800 measured at 24ms). A path that is gone never reaches git:
// ONE missing path fails the whole batch.
export function blobsOf(ctx: DocsCtx, files: Iterable<string>): Map<string, string> {
  const out = new Map();
  const live = [];
  for (const f of files) {
    if (out.has(f)) continue;
    const there = fs.existsSync(path.join(ctx.ROOT, f));
    out.set(f, there ? '' : '-');
    // a nested repository or a moved submodule is a row too: a folder has no blob, and one of them fails the batch
    if (there && !fs.statSync(path.join(ctx.ROOT, f)).isDirectory()) live.push(f);
  }
  if (!live.length) return out;
  // `--stdin-paths` reads one path per LINE, so a name holding a newline cannot be batched at all.
  // `stdio` is spelled out: the helper's own 'ignore' on stdin would hand git an immediate EOF and it would hash
  // nothing, silently falling back to one call per file (measured SLOWER than no batching at all).
  const hashed = live.some((f) => /[\n\r]/.test(f)) ? null
    : git(ctx, ['hash-object', '--stdin-paths'], { raw: true, input: `${live.join('\n')}\n`, stdio: ['pipe', 'pipe', 'ignore'] });
  const rows = hashed === null ? [] : hashed.split('\n').filter(Boolean);
  if (rows.length === live.length) { live.forEach((f, i) => out.set(f, (rows[i] as string).slice(0, 12))); return out; }
  // git refuses the WHOLE batch over one path it cannot hash (an unreadable file). One call per file
  // then: a hiccup costs time rather than reporting every file in the tree as changed.
  // A batch git gave up on for time is no refusal: one process per file then cost the start 31s (a large checkout,
  // 2026-11-23). Past the budget each file keeps '' - unknown - and the caller, reading outOfTime(), uses none of it.
  for (const f of live) { if (outOfTime(ctx)) break; out.set(f, blobOf(ctx, f)); }
  return out;
}
export function allSections(ctx: DocsCtx): Section[] {
  return docFiles(ctx).flatMap((f) => sections(ctx, f));
}
