// docs-scan.mts - the code scans (the snapshot and the changes since a commit) and the decision records. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import { ADR_FILE, ADR_INDEX, INDEX_HEAD, INDEX_RULE, SHOWN_COMMITS_MAX, SNAPSHOT_DIRS_MAX } from './docs-constants.mts';
import { messageOf, norm, safeRead, slug } from './docs-base.mts';
import type { AdrIndexResult, AdrNewResult, AdrRecord, Snapshot } from './docs-types.mts';
import fs from 'node:fs';
import path from 'node:path';
import { cells, fencer, indexTable } from './docs-sections.mts';
import type { DocsCtx } from './docs-ctx.mts';
import { blobsOf, porcelainPaths, repoPrefix } from './docs-read.mts';
import { git, outOfTime } from './docs-repo.mts';
import { docsRel } from './docs-versioning.mts';
import { shown } from './docs-write.mts';

// The tree as a session found it: HEAD, the blob of every file already dirty or untracked, and every folder that held
// a file. changedSince() compares against it, so a change a script made counts as much as a tool write.
export function snapshot(ctx: DocsCtx): Snapshot | null {
  const dirty = Object.fromEntries(blobsOf(ctx, porcelainPaths(ctx)));
  const dirs = new Set<string>();
  for (const f of (git(ctx, ['ls-files', '-co', '--exclude-standard']) || '').split('\n').filter(Boolean)) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const head = git(ctx, ['rev-parse', 'HEAD']);
  // A snapshot cut short by the time budget would read every unhashed file as changed at Stop: none is better.
  if (outOfTime(ctx)) return null;
  return { head, at: Math.floor(Date.now() / 1000), dirty, dirs: [...dirs].slice(0, SNAPSHOT_DIRS_MAX) };
}

// Of the files the tree diff since the snapshot's HEAD names, only those a commit made SINCE the snapshot touched (audit
// 2026-10-10 C23, session 5e550006: a checkout brought staging's own commit in, and the Stop ask said 'you changed' a
// file the session never touched). A commit a checkout, pull or merge brought in was made before the snapshot, and a
// merge commit's diff is what it brought, so neither counts; the tree diff stays the outer bound, so a change made and
// reverted stays out. A snapshot taken before this (no `at`), or a range git cannot list, keeps the whole diff.
// The committer clock alone cannot tell a replay (audit 2026-10-11 SD09, sessions 5e550026 / 5e550028: a `rebase` and a
// `pull` brought commits whose committer time is after the snapshot, and the Stop ask said 'you changed' files the
// session never edited). HEAD's reflog since the snapshot says how each commit arrived: a `commit` entry (plain, amend,
// initial) is the session's own; a rebase / pull --rebase / cherry-pick pick is a replay, its own only when the commit
// was AUTHORED after the snapshot (the session's own work moved onto a new base); a pull, merge, checkout or reset brings
// commits no entry names. With no reflog entry since the snapshot (logging off, a ref moved by a tool) the clock decides.
function reflogSince(ctx: DocsCtx, at: number): { own: Set<string>, replay: Set<string> } | null {
  const out = git(ctx, ['reflog', 'show', '--date=unix', '--format=%H%x09%gd%x09%gs', 'HEAD']);
  if (out === null) return null;
  const own = new Set<string>();
  const replay = new Set<string>();
  let any = false;
  for (const line of out.split('\n')) {
    const [sha, gd, gs] = line.split('\t');
    const t = Number((/@\{(\d+)\}$/.exec(gd || '') || [])[1]);
    if (!sha || !Number.isFinite(t)) continue;
    if (t < at) break; // newest first
    any = true;
    if (/^commit\b/.test(gs || '')) own.add(sha);
    else if (/^(?:rebase|pull --rebase)\b[^:]*\(pick\)|^cherry-pick\b/.test(gs || '')) replay.add(sha);
  }
  return any ? { own, replay } : null;
}
function ownCommitFiles(ctx: DocsCtx, snap: Snapshot, range: string[]): string[] {
  if (!range.length || !Number.isFinite(snap.at)) return range;
  const listed = git(ctx, ['rev-list', '--no-merges', '--format=%ct %at', `${snap.head}..HEAD`]);
  if (listed === null) return range;
  const log = reflogSince(ctx, snap.at);
  const shas = [];
  const lines = listed.split('\n');
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const sha = (/^commit ([0-9a-f]{7,64})$/.exec(lines[i] as string) || [])[1];
    const [ct, at] = (String(lines[i + 1] || '').split(' ').map(Number) as [number, number]);
    if (!sha) continue;
    if (log ? log.own.has(sha) || (log.replay.has(sha) && at >= snap.at) : ct >= snap.at) shas.push(sha);
  }
  if (!shas.length) return [];
  const touched = new Set((git(ctx, ['show', '--name-only', '--relative', '--format=', ...shas.slice(0, SHOWN_COMMITS_MAX)]) || '').split('\n').filter(Boolean));
  return range.filter((f) => touched.has(f));
}

export function changedSince(ctx: DocsCtx, snap: Snapshot | null | undefined) {
  const out = new Set<string>();
  if (!snap) return { files: [], dirs: [] };
  if (snap.head) for (const f of ownCommitFiles(ctx, snap, (git(ctx, ['diff', '--name-only', '--relative', `${snap.head}..HEAD`]) || '').split('\n').filter(Boolean))) out.add(f);
  const before = snap.dirty || {};
  const prefix = repoPrefix(ctx);
  const listed = new Set(porcelainPaths(ctx));
  // Every path is hashed ONCE: what is dirty now, plus what was dirty at snapshot time and is not listed any more
  // (committed, reverted or deleted) - those still need their blob to say whether the content moved.
  for (const [f, blob] of blobsOf(ctx, [...listed, ...Object.keys(before).filter((f) => !listed.has(f))])) {
    // a snapshot of a release up to 3.28 names a file from the repository's top, with no blob: it was dirty before the session
    if (before[f] !== blob && !(prefix && Object.hasOwn(before, prefix + f))) out.add(f);
  }
  const known = new Set(snap.dirs || []);
  const created = new Set<string>();
  for (const f of out) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/');
      if (!known.has(d) && fs.existsSync(path.join(ctx.ROOT, d))) created.add(d);
    }
  }
  // Cut short by the time budget, the list is a guess: an unhashed file reads as changed. Nothing is asked on a guess.
  if (outOfTime(ctx)) return { files: [], dirs: [] };
  const docs = `${docsRel(ctx)}/`;
  return { files: [...out].filter((f) => !f.startsWith(docs)), dirs: [...created].filter((d) => !`${d}/`.startsWith(docs)) };
}

// The decision log: records at the decisions domain's root as NNNN-<slug>.md, and DECISIONS.md's index table. A
// number picked by hand collides or skips, and a hand-kept index drifts from the records, so both are computed: the
// number is one past the highest record (a gap is never refilled - a record is never deleted, so a gap is someone's
// own numbering), and the table is regenerated from the record files, which are the source. This path CREATES a
// record and rewrites the index; it never rewrites a record - `set` still refuses the whole domain (notOwned **.md).
const adrDir = (ctx: DocsCtx) => path.join(ctx.DOCS_ROOT, 'decisions');

function adrRecords(ctx: DocsCtx, dir: string): AdrRecord[] {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => ADR_FILE.test(n)); } catch { return []; }
  return names.map((file) => {
    const lines = norm(safeRead(path.join(dir, file))).replace(/^\uFEFF/, '').split('\n');
    const h1 = lines.find((l) => /^#\s+\S/.test(l)) || '';
    const title = h1.replace(/^#\s+/, '').replace(/^ADR[-\s]?\d+\s*[:.-]\s*|^\d+\.\s+/i, '').trim() || file.replace(/^\d+-|\.md$/g, '').replace(/-/g, ' ');
    // Nygard keeps the status under its own heading; MADR in front matter.
    const fm = lines[0] === '---' ? lines.slice(1, lines.indexOf('---', 1)).find((l) => /^status:/i.test(l)) : '';
    const at = lines.findIndex((l) => /^##\s+Status\s*$/i.test(l));
    const under = at >= 0 ? lines.slice(at + 1).find((l) => l.trim()) || '' : '';
    const status = (fm ? fm.replace(/^status:\s*/i, '') : /^#/.test(under) ? '' : under).trim().replace(/^[*_"']+|(?<![*_"'])[*_"']+$/g, '');
    const num = ((ADR_FILE.exec(file) as RegExpExecArray)[1] as string);
    return { n: Number(num), num, file, title, status: status || '-' };
  }).sort((a, b) => a.n - b.n || a.file.localeCompare(b.file));
}

// Rewrites only the table: every line outside it is kept byte for byte. A table the engine cannot map back to the
// record files is left untouched and reported - a rewrite that silently dropped a row it did not write would lose
// what a person put there.
export function adrIndex(ctx: DocsCtx): AdrIndexResult {
  const dir = adrDir(ctx);
  const file = path.join(dir, ADR_INDEX);
  const recs = adrRecords(ctx, dir);
  const table = indexTable(recs);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, ['# Decisions', '', 'The decision log, one row per record. The table is rewritten from the record files by `docs.js adr new` and `docs.js adr index` - change a record, never the table.', '', ...table, ''].join('\n'));
    return { file, rows: recs.length };
  }
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const heads = lines.map((l, i) => (INDEX_HEAD.test(l) ? i : -1)).filter((i) => i >= 0);
  if (heads.length > 1) return { file, error: `${heads.length} index tables (header rows at lines ${heads.map((i) => i + 1).join(', ')})` };
  let out;
  if (!heads.length) {
    // No table yet: it goes above the first section, never inside one.
    let at = lines.length;
    const inFence = fencer();
    for (let i = 0; i < lines.length; i++) {
      if (!inFence(lines[i] as string) && /^##\s/.test(lines[i] as string)) { at = i; break; }
    }
    const before = lines.slice(0, at);
    while (before.length && before[before.length - 1] === '') before.pop();
    const after = lines.slice(at);
    out = [...before, ...(before.length ? [''] : []), ...table, ...(after.length ? [''] : []), ...after];
    if (!after.length) out.push('');
  } else {
    const h = (heads[0] as number);
    if (!INDEX_RULE.test(lines[h + 1] || '')) return { file, error: `line ${h + 2}: the row under the index header is not a |---|---|---| rule` };
    const known = new Set(recs.map((r) => r.file));
    let end = h + 2;
    for (; end < lines.length && /^\s*\|/.test(lines[end] as string); end++) {
      const c = cells(lines[end] as string);
      if (c.length !== 3) return { file, error: `line ${end + 1}: ${c.length} cells, the index has 3` };
      const link = /^\[\d+\]\((?:\.\/)?([^)]+)\)$/.exec(c[0] as string);
      if (!link) return { file, error: `line ${end + 1}: the first cell is not an [NNNN](file) link` };
      if (!known.has(link[1] as string)) return { file, error: `line ${end + 1}: names ${link[1]}, which is not a record in ${shown(ctx, dir)} - the rewrite would drop that row` };
    }
    out = [...lines.slice(0, h), ...table, ...lines.slice(end)];
  }
  fs.writeFileSync(file, out.join(eol));
  return { file, rows: recs.length };
}

export function adrNew(ctx: DocsCtx, title: unknown): AdrNewResult {
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!t) return { error: "adr new needs a title: docs.js adr new '<title>'" };
  const dir = adrDir(ctx);
  fs.mkdirSync(dir, { recursive: true });
  // Without a watch.json the folder is no domain, and without the catch-all a record's sections would be linted and
  // writable through `set` - the shape the decisions domain is documented to carry.
  const watch = path.join(dir, 'watch.json');
  const seeded = !fs.existsSync(watch);
  if (seeded) fs.writeFileSync(watch, `${JSON.stringify({ notOwned: ['**.md'] }, null, 2)}\n`);
  const recs = adrRecords(ctx, dir);
  const num = String(recs.reduce((m, r) => Math.max(m, r.n), 0) + 1).padStart(Math.max(4, ...recs.map((r) => r.num.length)), '0');
  const file = path.join(dir, `${num}-${slug(t).replace(/-+$/, '') || 'decision'}.md`);
  const body = [
    `# ADR-${num}: ${t}`, '',
    '## Status', 'Proposed', '',
    '## Context', '<the forces - technical, business, constraints - neutral and factual>', '',
    '## Decision', 'We will <the decision, in full sentences>.', '',
    '## Consequences', 'Positive: <...>', 'Negative: <...>', 'Neutral: <...>', '',
  ].join('\n');
  try { fs.writeFileSync(file, body, { flag: 'wx' }); } catch (e) { return { error: `${shown(ctx, file)} already exists - nothing written (${(e instanceof Error && 'code' in e && e.code) || messageOf(e)})` }; }
  return { file, num, seeded: seeded ? watch : null, index: adrIndex(ctx) };
}
