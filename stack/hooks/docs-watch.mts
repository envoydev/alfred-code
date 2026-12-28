// docs-watch.mts - the checks and the writers over each domain's watch.json: the integrity check, the seed of section ids, the merge, the files a domain does not own and the watch hits (its read is watchOf in docs-versioning.mts). Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import fs from 'node:fs';
import { CONFLICT_MARKERS, COVERLESS_DOMAINS, ID, RESERVED_DOMAIN_NAMES } from './docs-constants.mts';
import { docLines, keepEol, key, matches, messageOf, parseJson, slug, stripMd } from './docs-base.mts';
import type { Section } from './docs-types.mts';
import { conflictRow, duplicateRow, fencer, metaUnder } from './docs-sections.mts';
import path from 'node:path';
import type { DocsCtx } from './docs-ctx.mts';
import { docFiles, domainFiles, durableDomains, loadWatch, notOwnedOf, recomputed, relKey } from './docs-versioning.mts';
import { parse, sections } from './docs-read.mts';
import { domainDir, domains, resetDomains } from './docs-repo.mts';

// The two breakages that make a doc untrustworthy to read - merge conflict markers and a duplicate id - and nothing else:
// lint's own wording for each, one read and one parse per file. The SessionStart block reads this, never the whole lint,
// which re-parsed every doc per watch id (audit 2026-10-08).
export function integrity(ctx: DocsCtx): string[] {
  const problems = [];
  for (const f of docFiles(ctx)) {
    let raw;
    try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (CONFLICT_MARKERS.test(raw)) problems.push(conflictRow(relKey(ctx, f)));
    const seen = new Map<string, number>();
    for (const s of parse(ctx, f, raw)) {
      if (!s.declaredId) continue;
      if (seen.has(s.declaredId)) problems.push(duplicateRow(key(f), s.declaredId, seen.get(s.declaredId) as number, s.start));
      else seen.set(s.declaredId, s.start);
    }
  }
  return problems;
}

// `onFile(file, n)` hears each file it rewrote (audit 2026-10-11, session 5e550057: the CLI printed only a total, so
// the usage analyzer could not name the 13 ids it wrote into two files).
export function seedIds(ctx: DocsCtx, onFile: (file: string, count: number) => void = () => {}): number {
  let added = 0;
  for (const f of docFiles(ctx)) {
    const raw = fs.readFileSync(f, 'utf8');
    const lines = docLines(raw);
    const used = new Set(parse(ctx, f, lines.join('\n')).map((s) => s.declaredId).filter(Boolean));
    const out = [];
    const inFence = fencer();
    let here = 0;
    for (let i = 0; i < lines.length; i++) {
      out.push(lines[i]);
      if (inFence(lines[i] as string)) continue;
      const m = (/^(#{2,4})\s+(.+?)\s*$/.exec(lines[i] as string) as [string, string, string] | null);
      if (!m || ID.test(metaUnder(lines, i))) continue;
      const baseId = slug(m[2].replace(/[`*]/g, '')) || 'section';
      let id = baseId;
      for (let n = 2; used.has(id); n++) id = `${baseId}-${n}`;
      used.add(id);
      out.push(`<!-- id: ${id} -->`);
      here++;
    }
    if (here) { fs.writeFileSync(f, keepEol(raw, out.join('\n'))); onFile(f, here); }
    added += here;
  }
  return added;
}
// The ONE writer of model-written watch entries (D2): a part of a capture replaces only the entries in its SCOPE - the
// union of `kinds` (a kind prefix), `kind` (an exact kind) and `doc` (every section ref in that doc) - so a second
// writer's entries and a hand-added one keep their place. Every stdin entry must fall in the scope by its own kind.
// `seed` adds each top-level key the file lacks and never changes one it holds - but a key `own` names, which the
// caller owns (the architecture part's sourceRoots and newModule in the domain it shares), is replaced by the seed's.
// Returns { error } and writes nothing, or { kept, replaced, added, file }.
export function watchMerge(ctx: DocsCtx, domain: string | undefined, input: string, { kinds = [], kind = [], doc = [], seed = null, own = [] }: { kinds?: string[], kind?: string[], doc?: string[], seed?: string | null, own?: string[] } = {}): { error?: string, kept?: number, replaced?: number, added?: number, file?: string } {
  if (domain === undefined || !/^[A-Za-z0-9][\w-]*$/.test(domain) || RESERVED_DOMAIN_NAMES.has(domain)) return { error: `not a domain name: ${JSON.stringify(domain)}` };
  if (!kinds.length && !kind.length && !doc.length) return { error: 'name the scope: --kinds <prefix>..., --kind <exact>... or --doc <DOC>' };
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
  if (own.some((k) => k === 'watch' || UNSAFE.has(k))) return { error: '--own may not name watch: the entries come on stdin' };
  let seeded = null;
  if (seed !== null) {
    try { seeded = JSON.parse(seed); } catch (e) { return { error: `--seed is not valid JSON: ${messageOf(e)}` }; }
    if (!seeded || typeof seeded !== 'object' || Array.isArray(seeded)) return { error: '--seed must be a JSON object' };
    if (Object.keys(seeded).some((k) => k === 'watch' || UNSAFE.has(k))) return { error: '--seed may not name watch: the entries come on stdin' };
  }
  let entries;
  try { entries = parseJson(input); } catch (e) { return { error: `stdin is not valid JSON: ${messageOf(e)}` }; }
  if (!Array.isArray(entries)) return { error: 'stdin must be a JSON array of watch entries' };
  const strings = (v: unknown) => Array.isArray(v) && v.length && v.every((x) => typeof x === 'string' && x);
  const byKind = (e: { kind: string }) => typeof e.kind === 'string' && (kinds.some((p) => e.kind.startsWith(p)) || kind.includes(e.kind));
  const docOf = (ref: unknown) => (String(ref).split('#')[0] as string).replace(/\.md$/, '');
  // A --doc merge takes in an older capture's free-text entries for that doc ONCE: the doc goes into `docAdopted`, and a
  // later merge leaves every entry outside its kinds alone, a hand-added one included (R082).
  let adopting = doc;
  const byDoc = (e: { sections: string[] }) => adopting.length > 0 && strings(e.sections) && e.sections.every((r) => adopting.some((d) => docOf(r) === d || docOf(r) === `${domain}/${d}`));
  for (const [i, e] of entries.entries()) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || !strings(e.globs) || !strings(e.sections)) return { error: `stdin entry ${i} needs a kind, a non-empty globs list and a non-empty sections list` };
    if (!byKind(e)) return { error: `stdin entry ${i} (${JSON.stringify(e.kind)}) is outside the scope this merge names - nothing written` };
  }
  const file = path.join(domainDir(ctx, domain), 'watch.json');
  let j: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try { j = parseJson(fs.readFileSync(file, 'utf8')); } catch (e) { return { error: `${domain}/watch.json is not valid JSON (${messageOf(e)}) - fix it by hand; nothing written` }; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { error: `${domain}/watch.json is not an object - fix it by hand; nothing written` };
    if (j.watch !== undefined && !Array.isArray(j.watch)) return { error: `${domain}/watch.json watch is not a list - fix it by hand; nothing written` };
  }
  // No prototype: a file's own `__proto__` key stays a key it holds, never a setter call.
  const out = Object.create(null);
  for (const [k, v] of Object.entries(seeded || {})) if (!Object.prototype.hasOwnProperty.call(j, k)) out[k] = v;
  for (const [k, v] of Object.entries(j)) out[k] = v;
  for (const k of own) if (seeded && Object.prototype.hasOwnProperty.call(seeded, k)) out[k] = seeded[k];
  const adopted = Array.isArray(j.docAdopted) ? j.docAdopted.filter((d) => typeof d === 'string') : [];
  adopting = doc.filter((d) => !adopted.includes(d));
  if (doc.length) out.docAdopted = [...new Set([...adopted, ...doc])];
  const list = Array.isArray(j.watch) ? j.watch : [];
  const merged = [];
  let replaced = 0;
  for (const e of list) {
    if (e && typeof e === 'object' && (byKind(e) || byDoc(e))) {
      if (!replaced++) merged.push(...entries);
      continue;
    }
    merged.push(e);
  }
  if (!replaced) merged.push(...entries);
  out.watch = merged;
  const text = `${JSON.stringify(out, null, 2)}\n`;
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
    const tmp = `${file}.tmp-${process.pid}`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      return { error: `cannot write ${domain}/watch.json: ${messageOf(e)}` };
    }
    resetDomains(ctx);
  } else {
    // The same entries still mark a capture that ran: the close skips a recomputed hit the capture saw by this file's
    // time (docs-session-finish.mts captureSaw), and a recompute that changed nothing saw the change all the same (final review I1).
    try { const now = new Date(); fs.utimesSync(file, now, now); } catch {}
  }
  return { kept: list.length - replaced, replaced, added: entries.length, file };
}
// A bare ref (no <domain>/ prefix) to a notOwned file resolves no domain at all: parseRef's own domain
// search runs over domainFiles, which has already excluded the file, so 'no such doc file' is what a bare
// spelling gets today even though the domain-qualified spelling of the SAME file gets the true refusal.
// Checked across every domain's notOwnedOf, in the layouts domainFiles itself reads a file under (root,
// references/, history/) when fileKey names no subfolder of its own. fileKey arrives exactly as set()
// split it off the ref - '.md' and all when the caller typed it - so it is stripped with the same stripMd
// parseRef uses before a '.md' is appended back on below; without that, 'NOTES.md' built the candidate
// 'NOTES.md.md', which never matches the declared 'NOTES.md'.
// The file must also EXIST - the same check protectedRef makes, for the same reason. A notOwned list
// is a GLOB list, and a domain is free to declare a catch-all: `decisions/watch.json` ships
// `notOwned: ["**.md"]`, because ADR filenames are unbounded and a name-by-name list goes stale. A
// glob that broad matches any name at all, so without this check every bare ref that resolved no
// domain - a typo of a real doc, a file that was never written - came back 'is maintained by another
// skill' instead of 'no such doc file', from the FIRST domain whose glob happened to match. Measured
// on a temp project: with a decisions domain present, `set ARCHITECTUR#modules` (one letter short of a
// real doc) reported the doc protected while `show` on the same name reported it missing - two answers
// to one question, and the wrong one tells an agent to stop rather than retry the spelling. The
// domain-QUALIFIED spelling deliberately keeps claiming a file that does not exist (set's first
// branch): there the caller named the protected domain itself, so 'this engine does not write it' is
// the true answer to 'create an ADR here', not a diagnosis of a missing file.
export function notOwnedMatch(ctx: DocsCtx, fileKey: unknown) {
  const stripped = stripMd(fileKey);
  const candidates = stripped.includes('/') ? [stripped] : [stripped, `references/${stripped}`, `history/${stripped}`];
  for (const d of domains(ctx)) {
    for (const c of candidates) {
      const target = `${c}.md`;
      if (matches(notOwnedOf(ctx, d), target) && fs.existsSync(path.join(domainDir(ctx, d), target))) return { domain: d, file: target };
    }
  }
  return null;
}
// An override file whose section belongs to a file its own domain has since declared notOwned. The
// domain and the file both still exist - this is not 'stranded' for any of promoteLocked's other
// reasons (no matching file, a moved domain, nesting too deep) - so promote can never fold it and
// 'move the text under the right domain by hand, then promote again' cannot work either: the domain has
// said it will never own this file again, however many times promote runs. Read once per override
// file, not cached - both callers (promoteLocked, lint) run it over a handful of overlay files at most,
// never the domainFiles/parseRef hot path watchOf's own cache exists for.
export function notOwnedOverride(ctx: DocsCtx, dir: string, over: string) {
  const rel = path.relative(dir, over).split(path.sep);
  rel.pop();
  const [domain, ...relParts] = rel;
  if (!domain || !domains(ctx).includes(domain) || !relParts.length) return null;
  const target = `${relParts.join('/')}.md`;
  const mainline = `${path.join(domainDir(ctx, domain), ...relParts)}.md`;
  return fs.existsSync(mainline) && matches(notOwnedOf(ctx, domain), target) ? { domain, target } : null;
}

// Whether any section can answer the first-change gate's line 'read the section covering the file' (audit 2026-11-03
// SYS-04: a fresh install's preferences seed alone printed it, pointing at no section): a durable section declaring a
// cover, or a watch / newModule entry, whose glob can reach a source root. Coverless domains (preferences/, handed over
// by preferences-session.js) and recomputed ones are no answer, as the hold reads them. A glob reaches a root when its
// literal head - the text before its first wildcard - and `<root>/` share a prefix either way.
export function watchesSourceRoot(ctx: DocsCtx) {
  const w = loadWatch(ctx);
  const roots = w.sourceRoots.map((r) => String(r).replace(/\/+$/, '').replace(/^(?:\.\/+)+/, '')).map((r) => (r === '.' ? '' : `${r}/`)); // '.' is the whole project
  const reaches = (g: unknown) => { const head = (String(g).replace(/^\.\//, '').split(/[*?[{]/)[0] as string); return roots.some((r) => head.startsWith(r) || r.startsWith(head)); };
  const answers = (d: string) => !COVERLESS_DOMAINS.has(d) && !recomputed(ctx, d);
  if ([...w.watch, ...w.newModule].some((e) => answers(e.domain) && e.globs.some(reaches))) return true;
  for (const d of durableDomains(ctx).filter(answers)) {
    for (const f of domainFiles(ctx, d)) {
      let secs: Section[] = [];
      try { secs = sections(ctx, f); } catch { secs = []; }
      if (secs.some((s) => !s.history && s.covers.some(reaches))) return true;
    }
  }
  return false;
}

export function watchHits(ctx: DocsCtx, files: string[], dirs: string[] = []) {
  const w = loadWatch(ctx);
  const hits: { kind: string, files: string[], sections: string[], domain: string }[] = [];
  for (const e of w.watch) {
    const hit = files.filter((f) => matches(e.globs, f));
    if (hit.length) hits.push({ kind: e.kind, files: hit, sections: e.sections, domain: e.domain });
  }
  for (const nm of w.newModule) {
    const hit = dirs.map((d) => `${d.replace(/\/+$/, '')}/`).filter((d) => matches(nm.globs, d));
    if (hit.length) hits.push({ kind: 'new module', files: hit, sections: nm.sections, domain: nm.domain });
  }
  return hits;
}
