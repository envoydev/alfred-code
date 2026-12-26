// docs-refs.mts - the commands that show a section: the ceilings, the ask ref, the protected ref, toc and show. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import { CEILINGS_HISTORY, CLOSED_CELL_RE, KNOWN_CEILINGS, SHOW_CHARS, key, mapNames, matches, messageOf, norm, slug, stripMd, tableCells } from './docs-base.mts';
import type { CeilingRow, CeilingsResult, Section } from './docs-base.mts';
import path from 'node:path';
import fs from 'node:fs';
import { firstSentence, sectionHash } from './docs-sections.mts';
import type { DocsCtx } from './docs-ctx.mts';
import { domainDir, domains, mapDomain } from './docs-repo.mts';
import { allSections, set, shown } from './docs-write.mts';
import { docFiles, findFile, knownKey } from './docs-versioning.mts';
import { notOwnedOf } from './docs-watch.mts';
import { parse, sections } from './docs-read.mts';
import { outgrownFiles } from './docs-files.mts';

// The Known ceilings register only grows: the build closes append rows and the capture carries them row for row, so the
// section passed its size cap and stayed there (audit 2026-10-20 C27, 5e550093: 10,171 chars). A row is CLOSED when its
// revisit cell opens on lifted / closed / resolved / done (the build that lifted it marks it so). `ceilings` lists them;
// `--prune` moves them to history/known-ceilings-closed.md (history, never read at orientation) and rewrites the section
// without them. A row whose where path (one holding a '/') is gone is only named STALE, never moved: a rename or a move
// in a refactor leaves the shortcut in the code, so the row is re-anchored or marked by whoever knows.
function ceilingRows(ctx: DocsCtx): { s: Section, lines: string[], header: string, rows: CeilingRow[] } | null {
  const file = path.join(ctx.DOCS, mapNames(mapDomain(ctx)).map);
  const s = allSections(ctx).find((x) => x.file === file && x.id === `${key(file)}#${KNOWN_CEILINGS}`);
  if (!s) return null;
  const lines = norm(s.text).split('\n');
  const rows: CeilingRow[] = [];
  let header = -1;
  lines.forEach((line, i) => {
    if (!/^\s*\|/.test(line)) return;
    if (header < 0) { header = i; return; }
    if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) return;
    const cells = tableCells(line);
    let why = '';
    let stale = '';
    if (CLOSED_CELL_RE.test(cells[cells.length - 1] || '')) why = `marked ${((cells[cells.length - 1] as string).replace(/\*/g, '').split(/\s+/)[0] as string).toLowerCase()}`;
    else {
      const named = (((/`([^`]+)`/.exec(cells[0] || '') || [])[1] || cells[0] || '').split(/[:#\s]/)[0] as string);
      if (named.includes('/') && !/[*?{[]/.test(named) && !fs.existsSync(path.join(ctx.ROOT, named))) stale = `${named} is gone`;
    }
    rows.push({ i, line, why, stale });
  });
  return { s, lines, header: header < 0 ? '' : (lines[header] as string), rows };
}
export function ceilings(ctx: DocsCtx, pruneRows?: boolean): CeilingsResult {
  const r = ceilingRows(ctx);
  if (!r) return { error: `no ${ctx.CEILINGS_REF} section - nothing to read` };
  const closed = r.rows.filter((x) => x.why);
  const stale = r.rows.filter((x) => x.stale);
  if (!pruneRows || !closed.length) return { closed, stale, total: r.rows.length, chars: r.s.ownChars };
  const drop = new Set(closed.map((x) => x.i));
  const res = set(ctx, ctx.CEILINGS_REF, r.lines.filter((_, i) => !drop.has(i)).join('\n'), sectionHash(r.s.text));
  if (res.error) return { error: res.error };
  // The history rows go through set() as well, so on a branch of a `local` install both halves land in that branch's
  // version and fold into mainline together; the file itself, an empty table, is made on mainline the first time.
  const hist = path.join(ctx.DOCS, 'history', CEILINGS_HISTORY);
  const day = new Date().toISOString().slice(0, 10);
  const rowsOut = closed.map((x) => `${x.line.trim().replace(/\s*\|?\s*$/, '')} | pruned ${day}: ${x.why} |`);
  if (!fs.existsSync(hist)) {
    const cols = tableCells(r.header).length + 1;
    fs.mkdirSync(path.dirname(hist), { recursive: true });
    fs.writeFileSync(hist, `# Known ceilings - closed rows\n\nRows \`docs.js ceilings --prune\` moved out of ${mapNames(mapDomain(ctx)).map}#${KNOWN_CEILINGS}, oldest first.\n\n## Closed rows\n<!-- id: closed-rows -->\n\n${r.header.trim().replace(/\s*\|?\s*$/, '')} | pruned |\n|${' --- |'.repeat(cols)}\n`);
  }
  const histRef = `${mapDomain(ctx)}/history/${CEILINGS_HISTORY}#closed-rows`;
  const cur = askRef(ctx, histRef);
  const curText = cur && allSections(ctx).find((x) => x.file === hist && x.id === `${key(hist)}#closed-rows`);
  if (!curText) return { error: `${shown(ctx, hist)} has no closed-rows section - the section was pruned but its rows are not filed: ${rowsOut.join(' ')}` };
  const h = set(ctx, histRef, `${norm(curText.text)}\n${rowsOut.join('\n')}`, cur.hash);
  if (h.error) return { error: `${h.error} - the section was pruned but its rows are not filed: ${rowsOut.join(' ')}` };
  return { closed, stale, total: r.rows.length, moved: closed.length, wrote: res.wrote, history: h.wrote };
}

// One section as the finish ask needs it: the heading a person would say it by, where it lives, its first sentence,
// and the hash a later `set --expect` refuses a stale rewrite against. Takes a ref (bare or <domain>/<file>#<id>),
// not a bare section id directly - a section's own id never carries a domain, so a domain-qualified ref must be
// routed through findFile like every other reader before it can be matched against one.
export function askRef(ctx: DocsCtx, ref: unknown) {
  const [fileKey, sec] = String(ref).split('#');
  if (!sec) return null;
  let file;
  try { file = findFile(ctx, fileKey); } catch { return null; }
  if (!file) return null;
  // Matched by x.file, not x.id alone: an id is basename-scoped (`patterns#users`), and every domain owns
  // a references/ folder, so two domains can hold a same-basename file with the same id - matching id
  // alone would let a watch.json entry resolve into the WRONG domain's section. x.file (set once by
  // parse(), never reassigned by sections()' overlay merge) is always the MAINLINE file findFile just
  // resolved, whatever domain owns it and whether this section is served from a branch override or not -
  // unlike x.from, which IS the overlay path for an overridden section and would wrongly refuse a section
  // this branch is actively serving.
  const s = allSections(ctx).find((x) => x.file === file && x.id === `${key(file)}#${sec}`);
  if (!s) return null;
  // A section that is a heading and nothing else has no sentence to quote, and a bare '""' in the ask reads like a
  // bug rather than like an empty section.
  return { id: String(ref), heading: s.heading, file: shown(ctx, s.from), first: firstSentence(s.text) || '(no text yet - this section is a heading only)', hash: sectionHash(s.text) };
}

// A section in a file the DOMAIN declares notOwned - askRef's opposite number: that file carries no
// parsed sections at all (notOwnedOf excludes it from domainFiles, which is the one mechanism that
// makes the write refusal hold at every path - see set() in docs-write.mts), so there is nothing for allSections()
// to have found. This reads the file directly, off mainline only, for QUOTING alone: nothing here is a
// write path, and a protected file is never served from a branch overlay (nothing here is allowed to
// write one - an overlay predating the notOwned declaration is the separate, already-handled orphan
// case lint and promote report on their own).
// Scoped to ONE domain, on purpose, not searched across every domain the way a bare ref otherwise is:
// the caller (docs-session-ledger.mts's sectionRefs) checks a watch hit's OWN domain here BEFORE any bare or
// cross-domain resolution runs, which is what keeps a hit from ever being answered by a different
// domain's same-named file once its own copy was made invisible by notOwned.
export function protectedRef(ctx: DocsCtx, domain: string, ref: unknown) {
  if (!domains(ctx).includes(domain)) return null;
  const s = String(ref);
  const slash = s.indexOf('/');
  const first = slash < 0 ? null : s.slice(0, slash);
  // A ref qualified for a DIFFERENT domain never names this domain's protected file - only a bare ref
  // or one qualified for THIS domain does, the two spellings a watch entry's own domain uses for its
  // own section.
  if (first && domains(ctx).includes(first) && first !== domain) return null;
  const bare = first && domains(ctx).includes(first) ? s.slice(slash + 1) : s;
  const [fileKeyRaw, sec] = bare.split('#');
  if (!sec) return null;
  const fileKey = stripMd(fileKeyRaw);
  const candidates = fileKey.includes('/') ? [fileKey] : [fileKey, `references/${fileKey}`, `history/${fileKey}`];
  const rel = candidates.find((c) => matches(notOwnedOf(ctx, domain), `${c}.md`));
  if (!rel) return null;
  const file = path.join(domainDir(ctx, domain), `${rel}.md`);
  if (!fs.existsSync(file)) return null;
  const hit = parse(ctx, file, fs.readFileSync(file, 'utf8')).find((x) => x.id === `${key(file)}#${sec}`);
  if (!hit) return null;
  return {
    id: `${domain}/${rel}#${sec}`,
    heading: hit.heading,
    file: shown(ctx, file),
    first: firstSentence(hit.text) || '(no text yet - this section is a heading only)',
  };
}

export function toc(ctx: DocsCtx, fileKey: unknown): string {
  let file;
  try { file = findFile(ctx, fileKey); } catch (e) { return messageOf(e); }
  if (!file) return `no such doc file: ${fileKey}. Known: ${docFiles(ctx).map((a) => knownKey(ctx, a)).join(', ')}`;
  const secs = sections(ctx, file);
  if (!secs.length) return `${key(file)} has no headings (${fs.readFileSync(file, 'utf8').length} chars)`;
  return secs.map((s) => `${s.id}  ${'  '.repeat(s.level - 2)}${s.heading} (${s.chars} chars)${s.overrideOf ? (s.conflict ? ' [this branch, CONFLICT]' : ' [this branch]') : ''}`).join('\n');
}

export function show(ctx: DocsCtx, ref: unknown): string {
  const [fileKey, sec] = String(ref).split('#');
  let file;
  try { file = findFile(ctx, fileKey); } catch (e) { return messageOf(e); }
  if (!file) return `no such doc file: ${fileKey}. Known: ${docFiles(ctx).map((a) => knownKey(ctx, a)).join(', ')}`;
  if (!sec) return toc(ctx, fileKey);
  const secs = sections(ctx, file);
  const hit = secs.find((s) => s.id === `${key(file)}#${sec}`) || secs.find((s) => slug(s.heading).startsWith(sec));
  if (!hit) return `no section ${sec} in ${fileKey}.\n${toc(ctx, fileKey)}`;
  const body = hit.chars > SHOW_CHARS ? `${hit.text.slice(0, SHOW_CHARS)}\n... (${hit.chars - SHOW_CHARS} more chars; open ${shown(ctx, hit.from)} for the rest)` : hit.text;
  const where = hit.overrideOf
    ? `${shown(ctx, hit.from)} (this branch's version of ${key(file)}#${hit.overrideOf}${hit.conflict ? ' - CONFLICT: mainline changed the same lines; `docs.js show ' + key(file) + '#' + hit.overrideOf + ' --conflict` shows both' : ''}${hit.orphan ? ' - mainline removed this section' : ''})`
    : `${shown(ctx, hit.from)} line ${hit.start + 1}`;
  const outgrown = outgrownFiles(ctx, hit);
  const warn = outgrown.length ? `\nOUTGROWN: ${outgrown.length} file(s) it covers changed since it was written (${outgrown.slice(0, 3).join(', ')}) - the code wins.` : '';
  return `${where}${warn}\n\n${body}`;
}
