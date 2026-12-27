// docs-files.mts - which sections cover a path, which are stale and what the orientation block says. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import { ADDED_DIFF_MS, CAPTURE_FILES_MAX, COVERLESS_DOMAINS, COVERLESS_SHAS, FRESH_FOLD_MS, MEMBER_DEPTH_MAX, NARROW_CAP_MIN_FILES, NARROW_CAP_SHARE, PROMOTED_TAIL, PROVISIONAL, SCORED_CHARS_MIN, STAMP_ORDER_MS, STAMP_SHA_MIN, STAMP_TREE_MS, UNREAD_DIRS } from './docs-constants.mts';
import { globRe, key, matches, parseJson, safeRead } from './docs-base.mts';
import type { NamingHit, Section, StaleRow } from './docs-types.mts';
import fs from 'node:fs';
import path from 'node:path';
import { narrowestFirst, tokens } from './docs-sections.mts';
import type { DocsCtx } from './docs-ctx.mts';
import { git } from './docs-repo.mts';
import { fileDomain, recomputed } from './docs-versioning.mts';
import { allSections, porcelainPaths } from './docs-read.mts';

function repoFiles(ctx: DocsCtx): string[] {
  if (ctx.FILES) return ctx.FILES;
  const listed = git(ctx, ['ls-files', '-co', '--exclude-standard']);
  ctx.FILES = listed !== null && listed !== '' ? listed.split('\n').filter(Boolean) : allFiles(ctx);
  return ctx.FILES;
}
const globWidth = (ctx: DocsCtx, g: string) => {
  if (!ctx.WIDTH.has(g)) { const re = globRe(g); ctx.WIDTH.set(g, repoFiles(ctx).filter((f) => re.test(f)).length); }
  return (ctx.WIDTH.get(g) as number);
};
// How narrowly a section describes these paths: the file count of its narrowest glob that matches one of them.
const coverWidth = (ctx: DocsCtx, covers: string[], paths: string[]) => Math.max(1, Math.min(...covers.filter((g) => paths.some((p) => matches([g], p))).map((a) => globWidth(ctx, a))));
// A glob spanning more than this is about an area, not about the file in hand.
const narrowCap = (ctx: DocsCtx) => Math.max(NARROW_CAP_MIN_FILES, Math.round(repoFiles(ctx).length * NARROW_CAP_SHARE));
function freshlyPromoted(ctx: DocsCtx, now: number = Date.now()): string[] {
  let rows;
  try { rows = fs.readFileSync(path.join(ctx.BRANCHES, 'promoted.jsonl'), 'utf8').split('\n').filter(Boolean); } catch { return []; }
  const out = [];
  for (const line of rows.slice(-PROMOTED_TAIL)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const at = Date.parse(row && row.at);
    if (!Number.isFinite(at) || now - at > FRESH_FOLD_MS) continue;
    for (const x of Array.isArray(row.results) ? row.results : []) {
      if (x && typeof x.id === 'string' && x.result !== 'conflict') out.push(x.id);
    }
  }
  return [...new Set(out)];
}

// The narrowest declared cover answers first: a section written about src/Features/Notifications/** says more about a
// notifications handler than a smaller one written about src/Features/**. Word matches come next, weighted by how rare
// each word is across the docs, and the broad globs fill what is left. Review history is never offered.
// A section a merge just folded in is NEWS, and news outranks narrowness: the reader has not read it, and it changed
// what mainline says. It answers only where it covers the path, and never takes the last slot.
// A recomputed domain's sections (the architecture assessment) only fill the slots the durable ones leave: a narrow
// weakness note would otherwise outrank the decision written about its whole area.
export function where(ctx: DocsCtx, paths: string[], limit: number = 3): Section[] {
  const news = freshlyPromoted(ctx);
  const current = allSections(ctx).filter((s) => !s.history);
  const isRecomputed = (s: Section) => recomputed(ctx, fileDomain(ctx, s.file));
  const durable = whereAmong(ctx, current.filter((s) => !isRecomputed(s)), paths, limit, news);
  const left = limit - durable.length;
  const rest = left > 0 ? current.filter(isRecomputed) : [];
  return rest.length ? [...durable, ...whereAmong(ctx, rest, paths, left, news)] : durable;
}
function whereAmong(ctx: DocsCtx, current: Section[], paths: string[], limit: number, news: string[]): Section[] {
  const want = [...new Set(paths.flatMap(tokens))];
  const cap = narrowCap(ctx);
  const covering = (s: Section) => s.covers.length && paths.some((p) => matches(s.covers, p));
  const ranked = (list: Section[]) => list.map((s) => ({ ...s, width: coverWidth(ctx, s.covers, paths) })).sort(narrowestFirst);
  const fresh = ranked(news.length ? current.filter((s) => news.includes(s.id) && covering(s)) : []).slice(0, Math.max(limit - 1, 0));
  const declared = ranked(current.filter((s) => covering(s) && !fresh.some((f) => f.id === s.id)));
  const narrow = declared.filter((s) => s.width <= cap);
  const broad = declared.filter((s) => s.width > cap);
  const room = limit - fresh.length;
  // A narrow section says what this file IS; a broad one says what every change in its area must satisfy. Narrow
  // neighbours would otherwise fill the answer on their own and no area-wide section could ever be offered - which
  // is how a decision written about a whole feature area went unread. The narrowest still answers first, and the
  // gate still hands THAT one over inline; only the last slot is kept for the best broad section.
  if (narrow.length >= room) {
    const kept = narrow.slice(0, room - 1);
    const pick = room > 1 ? broad.find((b) => kept.filter((k) => k.file === b.file).length < 2) : null;
    return [...fresh, ...(pick ? [...kept, pick] : narrow.slice(0, room))];
  }
  const out: Section[] = [...fresh, ...narrow];
  const seenFile = new Map();
  for (const s of out) seenFile.set(s.file, (seenFile.get(s.file) || 0) + 1);
  const take = (s: Section) => {
    const n = seenFile.get(s.file) || 0;
    if (n >= 2 || out.some((x) => x.id === s.id)) return; // never send the reader three sections of one file
    seenFile.set(s.file, n + 1);
    out.push(s);
  };
  if (want.length) {
    // A section that declares its code has said what it is about: it may win on words only when that code shares a
    // path word with these paths. Otherwise a new file named after the task ('BulkRestore...') lands on any section
    // whose prose happens to use the word ('a subscription restore').
    const pathWords = new Set(want);
    const eligible = (s: Section) => !s.covers.length || s.covers.some((g) => tokens(g.replace(/\*+/g, '')).some((t) => pathWords.has(t)));
    const lower = current.map((s) => ({ head: ` ${s.heading.toLowerCase()} ${key(s.file)} `, body: s.text.toLowerCase() }));
    const weight: Record<string, number> = {};
    for (const t of want) {
      const df = lower.filter((s) => s.body.includes(t)).length;
      weight[t] = df ? Math.log(current.length / df) : 0;
    }
    const scored = current.map((s, i) => {
      let score = 0;
      let hits = 0;
      for (const t of want) {
        if (!weight[t]) continue;
        const n = (lower[i] as { head: string, body: string }).body.split(t).length - 1;
        hits += n;
        // Density, not count: a 60k-char review log mentioning a word twelve times is not about it.
        score += (weight[t] * n * 1000) / Math.max(s.chars, SCORED_CHARS_MIN);
        if ((lower[i] as { head: string, body: string }).head.includes(t)) score += 5 * weight[t];
      }
      return { ...s, score, hits };
    }).filter((s) => s.hits >= 2 && eligible(s)).sort((a, b) => b.score - a.score || a.chars - b.chars);
    for (const s of scored) { if (out.length >= limit) break; take(s); }
  }
  for (const s of broad) { if (out.length >= limit) break; take(s); }
  return out;
}

// The sections whose OWN text (subsections aside) names one of these repo paths verbatim - the surest sign a section
// states a fact about that file, a count or a shape (audit 2026-10-10 C23, session 5e550023: the watch entry's three
// sections stated no count for the changed contract, and the two naming it with a count were never offered). History
// is never offered; the most paths named first, then the shorter text. `keep({ id, domain })` drops a section before
// the cap, so a caller leaving a domain out still gets its full count of the rest.
export function namingSections(ctx: DocsCtx, files: string[], limit: number = 3, keep: (hit: NamingHit) => boolean = () => true): NamingHit[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const want = [...new Set(files)].filter((f) => typeof f === 'string' && f.length > 3 && !f.endsWith('/'))
    .map((f) => ({ f, re: new RegExp(`(?<![\\w./-])${esc(f)}(?![\\w/-]|\\.\\w)`) }));
  if (!want.length) return [];
  const out = [];
  for (const s of allSections(ctx)) {
    if (s.history) continue;
    const own = s.text.slice(0, s.ownChars);
    const named = want.filter((w) => own.includes(w.f) && w.re.test(own)).map((w) => w.f);
    const hit = { id: s.id, domain: fileDomain(ctx, s.file), files: named, chars: s.chars };
    if (named.length && keep(hit)) out.push(hit);
  }
  return out.sort((a, b) => b.files.length - a.files.length || a.chars - b.chars).slice(0, limit);
}

// The block is paid for by every session, so every claim in it that CAN be checked against the repo is checked:
// the sections it points at, the paths it names, and any count it states about a file it names.
export function verifyBlock(ctx: DocsCtx): string[] {
  const problems = [];
  if (!fs.existsSync(ctx.BLOCK_FILE)) return [`no ${path.basename(ctx.BLOCK_FILE)}: sessions start with no map`];
  const block = fs.readFileSync(ctx.BLOCK_FILE, 'utf8');
  const ids = new Set(allSections(ctx).map((s) => s.id));
  // 'C#14', 'F#-first' and 'J#' are languages, not sections.
  for (const ref of [...new Set(block.match(/(?<![\w.-])(?![CFJ]#)[\w.-]+#[\w-]+/g) || [])]) {
    if (!ids.has(ref)) problems.push(`points at a section that does not exist: ${ref}`);
  }
  // A path the block names must exist. '<Area>' style placeholders and globs stand for any one segment. Matched from
  // a path's FIRST segment only: inside `web/src/main.ts` the tail `src/main.ts` is not a path the block names. A letter
  // of any script is part of a name, and a name with a space is read to the end of its code span.
  const read = new Set<string>();
  for (const m of block.matchAll(/(?<![\p{L}\p{N}_./-])(?:src|tests|contracts|docs|scripts)\/[\p{L}\p{M}\p{N}_./<>*-]*/gu)) {
    const p = m[0].replace(/[.,;:]$/, '');
    if (read.has(p)) continue;
    const hasHole = /[<*]/.test(p);
    if (!hasHole) {
      const span = ((/^[^`\n]*(?=`)/.exec(block.slice(m.index)) || [''])[0] as string).trim();
      if (fs.existsSync(path.join(ctx.ROOT, p)) || (span && fs.existsSync(path.join(ctx.ROOT, span)))) continue;
      read.add(p);
      problems.push(`names a path that does not exist: ${p}`);
      continue;
    }
    read.add(p);
    const re = globRe(p.replace(/<[^>]*>/g, '*').replace(/\/$/, '/**'));
    const found = allFiles(ctx).some((f) => re.test(f) || re.test(`${f.split('/').slice(0, -1).join('/')}/`));
    if (!found) problems.push(`names a path pattern nothing matches: ${p}`);
  }
  // 'N things in <file>' - count the entries of the largest array in that JSON and compare.
  for (const m of block.matchAll(/(\d+)\s+[\w-]+(?:\s+[\w-]+){0,3}\s+in\s+`?([\w./-]+\.json)`?/gi)) {
    const [, claimed = '', file = ''] = m;
    let json;
    try { json = parseJson(fs.readFileSync(path.join(ctx.ROOT, file), 'utf8')); } catch { problems.push(`counts entries in a file that cannot be read: ${file}`); continue; }
    // Only the file's own top-level lists count: a doc counts codes, not the parameters inside each code.
    const lists = (Array.isArray(json) ? [json] : Object.values(json)).filter(Array.isArray);
    const arrays = lists.map((l) => l.length);
    const uniques = lists.flatMap((l) => {
      const byKey: Record<string, Set<string>> = {};
      for (const row of l.filter((x) => x && typeof x === 'object')) for (const [k, v] of Object.entries(row)) if (typeof v === 'string') (byKey[k] ||= new Set()).add(v);
      return Object.values(byKey).map((set) => set.size);
    });
    // A count is honest if it matches one list, the lists together, or the distinct values of one - the block does
    // not say which shape it counted, and a false alarm here would train the reader to ignore this check.
    const totals = [...new Set([...arrays, ...uniques, arrays.reduce((a, b) => a + b, 0)])];
    if (!totals.includes(Number(claimed))) problems.push(`claims ${claimed} entries in ${file}, which holds ${totals.sort((a, b) => b - a).join(' / ')}`);
  }
  return problems;
}

function allFiles(ctx: DocsCtx): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string = '') => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (UNREAD_DIRS.test(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else out.push(r);
    }
  };
  walk(ctx.ROOT);
  return out;
}
export function outgrownFiles(ctx: DocsCtx, section: Section) {
  if (!section.stamp || !section.covers.length) return [];
  // one diff per stamp: most sections of a file share it
  if (!ctx.DIFFS.has(section.stamp)) ctx.DIFFS.set(section.stamp, git(ctx, ['diff', '--name-only', '--relative', `${section.stamp}...HEAD`]));
  const changed = (ctx.DIFFS.get(section.stamp) as string | null);
  if (changed === null) return [];
  const seen = section.stampWith || {};
  return changed.split('\n').filter(Boolean).filter((f) => matches(section.covers, f)).filter((f) => {
    if (!seen[f]) return true;
    if (seen[f] === '-') return fs.existsSync(path.join(ctx.ROOT, f));
    const now = fs.existsSync(path.join(ctx.ROOT, f)) ? git(ctx, ['hash-object', f]) : null;
    return !now || !now.startsWith(seen[f]);
  });
}

// The stamp for a section written now: HEAD, plus the covered files that are changed but not committed yet. The length of
// the hash is asked for: a repository whose core.abbrev is below it wrote a stamp no reader here takes for one.
export function captureStamp(ctx: DocsCtx, covers: string[]) {
  const head = git(ctx, ['rev-parse', `--short=${STAMP_SHA_MIN}`, 'HEAD']);
  if (!head) return '';
  const withList = porcelainPaths(ctx).filter((f) => covers.length && matches(covers, f)).slice(0, CAPTURE_FILES_MAX)
    .map((f) => `${f}=${fs.existsSync(path.join(ctx.ROOT, f)) ? (git(ctx, ['hash-object', f]) || '').slice(0, 12) : '-'}`);
  return `<!-- captured: ${head}${withList.length ? ` with: ${withList.join(', ')}` : ''} -->`;
}
function addedSince(ctx: DocsCtx, sha: string) {
  if (!ctx.ADDED.has(sha)) {
    const own = [ctx.DOCS_ROOT, path.dirname(ctx.DOCS_ROOT)].map((d) => path.relative(ctx.ROOT, d).split(path.sep).join('/')).filter((d) => d && d !== '..' && !d.startsWith('../') && !path.isAbsolute(d));
    const out = git(ctx, ['diff', '--name-only', '--relative', '--diff-filter=A', sha, 'HEAD'], { timeout: ADDED_DIFF_MS });
    const tree = out === null ? null : git(ctx, ['ls-tree', '--name-only', sha], { timeout: STAMP_TREE_MS });
    const had = new Set(tree === null ? [] : tree.split('\n').filter(Boolean));
    ctx.ADDED.set(sha, tree === null ? [] : (out as string).split('\n').filter(Boolean)
      .filter((f) => !own.some((d) => f === d || f.startsWith(`${d}/`)) && f.includes('/') && !had.has((f.split('/')[0] as string))));
  }
  return (ctx.ADDED.get(sha) as string[]);
}
function coverlessOutgrown(ctx: DocsCtx, secs: Section[]): StaleRow[] {
  const cand = secs.filter((s) => s.stamp && !s.covers.length && !COVERLESS_DOMAINS.has(fileDomain(ctx, s.file)));
  const shas = [...new Set(cand.map((s) => s.stamp))];
  if (!shas.length) return [];
  const order = git(ctx, ['rev-list', '--no-walk', '--ignore-missing', ...shas], { timeout: STAMP_ORDER_MS });
  if (order === null) return [];
  const newest = order.split('\n').filter(Boolean).slice(0, COVERLESS_SHAS);
  const full = (sha: string) => newest.find((h) => h.startsWith(sha));
  return cand.filter((s) => full(s.stamp)).map((s) => ({ s, files: addedSince(ctx, (full(s.stamp) as string)), reason: 'no-covers-new-files' })).filter((x) => x.files.length);
}
export const STALE = (ctx: DocsCtx) => ctx.STALE_ROWS || (ctx.STALE_ROWS = stale(ctx));
export function stale(ctx: DocsCtx): StaleRow[] {
  const secs = allSections(ctx).filter((s) => !s.history && !recomputed(ctx, fileDomain(ctx, s.file)));
  return [...secs.map((s) => ({ s, files: outgrownFiles(ctx, s), reason: 'covered-files-changed' })).filter((x) => x.files.length), ...coverlessOutgrown(ctx, secs)];
}
export const orientationState = (ctx: DocsCtx) => (!fs.existsSync(ctx.BLOCK_FILE) ? 'none' : PROVISIONAL.test(safeRead(ctx.BLOCK_FILE)) ? 'provisional' : 'captured');
// W4.1: the joined members below `start`, each { root, rel } with `rel` from `start` - read from the workspace records, a
// child counting only when its own chain points back (rule N1: workspaceChain lists `start` among its members, so a record
// that does not point back, an ignored child or a missing stamp is no member). Nested members are walked, at most MEMBER_DEPTH_MAX deep.
// No layout engine beside this one, the workspace switch at 0 or any failure reads as no member.
export async function memberRoots(start: string): Promise<{ root: string, rel: string }[]> {
  try {
    const lay = await import('./layout.mts');
    const chain = await import('./layout-chain.mts');
    if (!lay.workspaceOn({ env: process.env, projectRoot: start })) return [];
    const out: { root: string, rel: string }[] = [];
    const seen = new Set([chain.pathKey(start)]);
    const walk = (dir: string, depth: number): void => {
      if (depth > MEMBER_DEPTH_MAX) return;
      for (const c of chain.wsRead(chain.wsDir(chain.wsReal(dir), process.env)).view.children) {
        const child = path.resolve(dir, ...c.split('/'));
        const id = chain.pathKey(child);
        if (seen.has(id) || !fs.existsSync(child)) continue;
        if (!chain.workspaceChain(child).members.some((m) => chain.pathKey(m.root) === chain.pathKey(dir))) continue;
        seen.add(id);
        out.push({ root: child, rel: path.relative(start, child).split(path.sep).join('/') });
        walk(child, depth + 1);
      }
    };
    walk(start, 0);
    return out;
  } catch { return []; }
}
