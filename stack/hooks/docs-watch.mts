// docs-watch.mts - the watch.json of each domain: its read, its merge, the integrity check and the seed of section ids. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import fs from 'node:fs';
import { COVERLESS_DOMAINS, ID, NOT_OWNED_DEFAULTS, RESERVED_DOMAIN_NAMES, WATCH_ROOTS, deepFreeze, docLines, keepEol, key, matches, messageOf, parseJson, slug, stripMd } from './docs-base.mts';
import type { DomainWatch, NewModuleEntry, Section, WatchEntry } from './docs-base.mts';
import { fencer, metaUnder } from './docs-sections.mts';
import path from 'node:path';
import type { DocsCtx } from './docs-ctx.mts';
import { docFiles, domainFiles, parseRef, relKey } from './docs-versioning.mts';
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
    if (/^(<{7}|>{7})( |$)/m.test(raw)) problems.push(`merge conflict markers in ${relKey(ctx, f)} - resolve them before any reader trusts this file`);
    const seen = new Map();
    for (const s of parse(ctx, f, raw)) {
      if (!s.declaredId) continue;
      if (seen.has(s.declaredId)) problems.push(`duplicate id ${key(f)}#${s.declaredId} (lines ${seen.get(s.declaredId) + 1} and ${s.start + 1})`);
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
export function watchOf(ctx: DocsCtx, domain: string): DomainWatch {
  if (!ctx.WATCH_CACHE) ctx.WATCH_CACHE = new Map();
  if (ctx.WATCH_CACHE.has(domain)) return (ctx.WATCH_CACHE.get(domain) as DomainWatch);
  const result = deepFreeze(watchOfUncached(ctx, domain));
  ctx.WATCH_CACHE.set(domain, result);
  return result;
}
function watchOfUncached(ctx: DocsCtx, domain: string): DomainWatch {
  // sourceRoots empty, not WATCH_ROOTS: a domain that declares none contributes none. The default belongs to
  // the UNION in loadWatch (nothing declared anywhere -> WATCH_ROOTS), and having it here as well made a
  // domain's silence widen every other domain's declaration - the shipped `{}` watch.json, documented as
  // declaring nothing, turned a project whose source root is 'app' into 'app,src,tests', so the first-change
  // gate held changes under src/ and tests/ that no domain documents and `where` had nothing to hand over.
  // A single-domain install is unchanged: its empty union still falls back to WATCH_ROOTS.
  const empty: Omit<DomainWatch, 'problems' | 'missing'> = { sourceRoots: [], watch: [], newModule: null, notOwned: [], recomputed: false };
  const file = path.join(domainDir(ctx, domain), 'watch.json');
  if (!fs.existsSync(file)) return { ...empty, problems: [], missing: true };
  let j;
  try { j = parseJson(fs.readFileSync(file, 'utf8')); } catch (e) { return { ...empty, problems: [`${domain}/watch.json is not valid JSON: ${messageOf(e)}`] }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ...empty, problems: [`${domain}/watch.json must be an object with sourceRoots, watch, newModule and notOwned`] };
  const problems = [];
  const strings = (v: unknown, what: string, required?: boolean): string[] | null => {
    if (v === undefined) { if (required) problems.push(`${domain}/watch.json ${what} is missing`); return null; }
    if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !x)) { problems.push(`${domain}/watch.json ${what} must be a non-empty list of strings`); return null; }
    return v;
  };
  const sourceRoots = (strings(j.sourceRoots, 'sourceRoots') || []).map((r) => r.replace(/\/+$/, ''));
  const watch: WatchEntry[] = [];
  if (j.watch !== undefined && !Array.isArray(j.watch)) problems.push(`${domain}/watch.json watch must be a list`);
  for (const [i, e] of (Array.isArray(j.watch) ? j.watch : []).entries()) {
    const globs = strings(e && e.globs, `watch[${i}].globs`, true);
    const secs = strings(e && e.sections, `watch[${i}].sections`, true);
    if (globs && secs) watch.push({ kind: typeof e.kind === 'string' && e.kind ? e.kind : `watch[${i}]`, globs, sections: secs, domain });
  }
  let newModule: NewModuleEntry | null = null;
  if (j.newModule !== undefined) {
    const globs = strings(j.newModule && j.newModule.globs, 'newModule.globs', true);
    const secs = strings(j.newModule && j.newModule.sections, 'newModule.sections', true);
    if (globs && secs) newModule = { globs: globs.map((g) => (g.endsWith('/') ? g : `${g}/`)), sections: secs, domain };
  }
  let notOwned: string[] = [];
  if (j.notOwned !== undefined) {
    if (!Array.isArray(j.notOwned) || j.notOwned.some((x: unknown) => typeof x !== 'string' || !x)) problems.push(`${domain}/watch.json notOwned must be a list of strings`);
    else notOwned = j.notOwned;
  }
  // A RECOMPUTED domain (quality/: a capture rewrites it whole from the code) is watched like any other, but its text
  // is never a branch's to keep apart, never a vote on how the docs are versioned and never a durable section's rival
  // (the docs-watch-every-domain spec of 2026-10-27, D1). Anything but a boolean reads as false - today's behaviour.
  if (j.recomputed !== undefined && typeof j.recomputed !== 'boolean') problems.push(`${domain}/watch.json recomputed must be true or false`);
  return { sourceRoots, watch, newModule, notOwned, recomputed: j.recomputed === true, problems };
}
export const recomputed = (ctx: DocsCtx, domain: string | null | undefined) => Boolean(domain) && watchOf(ctx, domain as string).recomputed === true;
// The domains whose text is written to last: every domain but a recomputed one.
export const durableDomains = (ctx: DocsCtx) => domains(ctx).filter((d) => !recomputed(ctx, d));
// Whether a section ref names a recomputed domain's file; a ref nothing resolves is not one.
export const refRecomputed = (ctx: DocsCtx, ref: unknown) => { try { return recomputed(ctx, parseRef(ctx, ref).domain); } catch { return false; } };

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
// The declared notOwned list, exactly as that domain's own watch.json states it - no default folded
// in, so a caller that wants the whole effective list (domainFiles, set) goes through notOwnedOf below.
export const unowned = (ctx: DocsCtx, domain: string) => watchOf(ctx, domain).notOwned;
export const notOwnedOf = (ctx: DocsCtx, domain: string) => (NOT_OWNED_DEFAULTS[domain] ? [...new Set([...NOT_OWNED_DEFAULTS[domain], ...unowned(ctx, domain)])] : unowned(ctx, domain));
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

// Every domain's own watch.json, read on its own and merged: a malformed or missing one never blinds
// another domain's watch. sourceRoots union (the 'first change under a source root' gate reads every
// domain's own roots at once); watch and newModule concatenate, each entry still carrying which domain
// it came from so a hit can be attributed and the section resolved without guessing.
// WATCH_ROOTS is the fallback HERE and nowhere else: a union of DECLARED roots, defaulted once when no
// domain declared any (a pre-watch.json install, or one whose only watch.json is empty). Per-domain
// defaulting would let one domain's silence widen another's declaration.
export function loadWatch(ctx: DocsCtx) {
  const per = domains(ctx).map((d) => ({ d, w: watchOf(ctx, d) }));
  const present = per.filter((p) => !p.w.missing);
  const sourceRoots = [...new Set(present.flatMap((p) => p.w.sourceRoots))];
  return {
    sourceRoots: sourceRoots.length ? sourceRoots : WATCH_ROOTS,
    watch: present.flatMap((p) => p.w.watch),
    newModule: present.flatMap((p) => (p.w.newModule ? [p.w.newModule] : [])),
    problems: per.flatMap((p) => p.w.problems),
    missing: present.length === 0,
  };
}

// Whether any section can answer the first-change gate's line 'read the section covering the file' (audit 2026-11-03
// SYS-04: a fresh install's preferences seed alone printed it, pointing at no section): a durable section declaring a
// cover, or a watch / newModule entry, whose glob can reach a source root. Coverless domains (preferences/, handed over
// by preferences-session.js) and recomputed ones are no answer, as the hold reads them. A glob reaches a root when its
// literal head - the text before its first wildcard - and `<root>/` share a prefix either way.
export function watchesSourceRoot(ctx: DocsCtx) {
  const w = loadWatch(ctx);
  const roots = w.sourceRoots.map((r) => `${String(r).replace(/^\.\//, '').replace(/\/+$/, '')}/`);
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
