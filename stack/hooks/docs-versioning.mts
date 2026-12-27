// docs-versioning.mts - what a domain declares in its watch.json, how the docs are versioned, the doc files a domain holds and the section references. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import path from 'node:path';
import { BLOCK_KEYS, MAP_DOMAINS, MAP_KEYS, NOT_OWNED_DEFAULTS, WATCH_ROOTS } from './docs-constants.mts';
import { declaredVersioning, deepFreeze, key, matches, messageOf, overlayClash, parseJson, safe, shownFrom, stripMd } from './docs-base.mts';
import type { DomainWatch, NewModuleEntry, WatchEntry } from './docs-types.mts';
import fs from 'node:fs';
import type { DocsCtx } from './docs-ctx.mts';
import { branch, domainDir, domains, git, hasGit, isMainline, mapDomain } from './docs-repo.mts';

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
  const sourceRoots = (strings(j.sourceRoots, 'sourceRoots') || []).map((r) => r.replace(/\/+$/, '').replace(/^(?:\.\/+)+/, ''));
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
// The declared notOwned list, exactly as that domain's own watch.json states it - no default folded
// in, so a caller that wants the whole effective list (domainFiles, set) goes through notOwnedOf below.
export const unowned = (ctx: DocsCtx, domain: string) => watchOf(ctx, domain).notOwned;
export const notOwnedOf = (ctx: DocsCtx, domain: string) => (NOT_OWNED_DEFAULTS[domain] ? [...new Set([...NOT_OWNED_DEFAULTS[domain], ...unowned(ctx, domain)])] : unowned(ctx, domain));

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

export function tracked(ctx: DocsCtx) {
  if (ctx.TRACKED_CACHE === undefined) ctx.TRACKED_CACHE = durableDomains(ctx).some((d) => git(ctx, ['ls-files', '--error-unmatch', domainDir(ctx, d)]) !== null);
  return ctx.TRACKED_CACHE;
}
export const docsRel = (ctx: DocsCtx) => shownFrom(ctx.ROOT, ctx.DOCS_ROOT);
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
    return `Versioning mismatch: ${declared.key} declares 'local', but ${where} is tracked by git - the setting wins, so this branch's sections stay in the overlay under ${shownFrom(ctx.ROOT, ctx.BRANCHES)}/ until a promote folds them into the committed text.`;
  }
  return null;
}

export const overlayDir = (ctx: DocsCtx) => {
  const b = branch(ctx);
  if (!b || !hasGit(ctx) || gitVersioned(ctx) || isMainline(ctx, b)) return null;
  const dir = path.join(ctx.BRANCHES, safe(b));
  return overlayClash(dir, b) ? null : dir;
};

// One domain's own files - root, references/, history/ - the shape every domain is read from. A file
// the domain's own watch.json (or the map's orientation block, a default: NOT_OWNED_DEFAULTS in docs-constants.mts) lists
// under notOwned never counts as one of them: never sectioned, never overlaid, never a lint target.
export function domainFiles(ctx: DocsCtx, d: string) {
  const out: string[] = [];
  const skip = notOwnedOf(ctx, d);
  const add = (dir: string, prefix: string) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md') || f === 'BRANCH-DELTA.md') continue;
      if (skip.length && matches(skip, prefix ? `${prefix}/${f}` : f)) continue;
      out.push(path.join(dir, f));
    }
  };
  const dir = domainDir(ctx, d);
  add(dir, '');
  add(path.join(dir, 'references'), 'references');
  add(path.join(dir, 'history'), 'history');
  return out;
}
// Every domain's own files - domains() already grandfathers 'architecture' in, so this needs no
// special case of its own.
export function docFiles(ctx: DocsCtx) {
  const out = [];
  for (const d of domains(ctx)) out.push(...domainFiles(ctx, d));
  return out.sort();
}
// The domain a file belongs to - its own name, so relKey measures from the right base and a collision
// can name every domain that holds it. The 'architecture' fallback is defensive and no caller reaches it:
// every one passes a file that came from docFiles/domainFiles, from findFile, or composed under
// domainDir, so it is already inside a domain. Kept rather than deleted because the alternative for a
// file from somewhere else is relKey measuring from undefined - a wrong path instead of a legacy one.
const climbsOut = (rel: string): boolean => rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
export const fileDomain = (ctx: DocsCtx, file: string) => domains(ctx).find((d) => !climbsOut(path.relative(domainDir(ctx, d), file))) || mapDomain(ctx);
const fileDomainDir = (ctx: DocsCtx, file: string) => domainDir(ctx, fileDomain(ctx, file));
export const relKey = (ctx: DocsCtx, file: string) => path.relative(fileDomainDir(ctx, file), file).replace(/\.md$/, '').split(path.sep).join('/');
// The map's own files, at either home: the map, its ORIENTATION, the legacy BRANCH-DELTA and its references/ and history/.
// The run book, the related doc and the inventory share awareness/ and are never map files.
export const isMapFile = (ctx: DocsCtx, file: string) => {
  if (!MAP_DOMAINS.includes(fileDomain(ctx, file))) return false;
  const k = relKey(ctx, file);
  return MAP_KEYS.includes(k) || BLOCK_KEYS.includes(k) || k === 'BRANCH-DELTA' || /^(references|history)\//.test(k);
};
// The domain goes first: two domains can hold the same relKey (every domain owns a references/ folder, and a
// shared topic name there is ordinary), so without it their overrides, bases and conflict markers would land on
// the same path and the second write would silently erase the first.
export const overlayParts = (ctx: DocsCtx, file: string, id: string) => [fileDomain(ctx, file), ...relKey(ctx, file).split('/'), `${id}.md`];
// A file's key, qualified by its own domain - what a 'Known:' hint prints, so two domains holding the
// same basename read as two distinguishable names rather than one repeated twice.
export const knownKey = (ctx: DocsCtx, f: string) => `${fileDomain(ctx, f)}/${relKey(ctx, f)}`;
// A collision refuses rather than picks: docFiles() now spans every domain, and two domains can hold a
// same-relKey file (every domain owns a references/ subfolder, and a shared topic name there is
// ordinary) - a silent first-match would write a section into the wrong domain, the same failure
// parseRef exists to prevent. Delegating to parseRef - rather than a second, independently-tiered search
// - is what makes a <domain>/<file> prefix resolve here too, and keeps a bare key resolving exactly the
// same way under show/toc/conflictView as it already does under set: findFile's own tiering used to let
// an exact relKey match in one domain win outright, silently skipping a basename-only match in another,
// where parseRef's per-domain search counts both and refuses. One algorithm now, not two.
export const findFile = (ctx: DocsCtx, fileKey: unknown) => {
  const parsed = parseRef(ctx, fileKey);
  if (!parsed.domain) return undefined;
  const file = path.join(domainDir(ctx, parsed.domain), parsed.file);
  return domainFiles(ctx, parsed.domain).includes(file) ? file : undefined;
};
// A ref is <domain>/<file>#<id>. A leading segment names a domain only when domains() actually has it -
// so a domain's own references/ or history/ subfolder (and a typo of a real domain name) is never
// mistaken for one. Everything else is the BARE <file>#<id> - subfolder path and all - which keeps
// working while exactly one domain holds a file matching it, wherever that domain keeps it (root,
// references/ or history/): every doc, logged row and message written before domains existed uses this
// spelling. Ambiguity is an error naming every candidate; a slash that resolves to no domain at all is an
// error too - a silent pick, or a silent null, would write a section into the wrong domain (or into one
// that was never named).
// A filesystem path to a doc (`.alfred/docs/awareness/references/patterns.md`, absolute or project-relative) is the
// same ref with the docs root in front: the root is stripped first, so the domain segment it leaves resolves as usual
// (audit 2026-10-20 C27, 5e550093 / 5e550027: 5 of 6 seats' first call was refused, the hint repeating the wrong form).
function stripDocsRoot(ctx: DocsCtx, ref: unknown) {
  const s = path.sep === '\\' ? String(ref).replace(/\\/g, '/') : String(ref);
  const abs = ctx.DOCS_ROOT.split(path.sep).join('/');
  const rel = path.relative(ctx.ROOT, ctx.DOCS_ROOT).split(path.sep).join('/');
  for (const prefix of [`${abs}/`, ...(rel && rel !== '..' && !rel.startsWith('../') ? [`${rel}/`, `./${rel}/`] : [])]) {
    if (s.startsWith(prefix)) return s.slice(prefix.length);
  }
  return String(ref);
}
export function parseRef(ctx: DocsCtx, ref: unknown): { domain: string | null, file: string, id: string } {
  const s = stripDocsRoot(ctx, ref);
  const slash = s.indexOf('/');
  const first = slash < 0 ? null : s.slice(0, slash);
  const isDomain = Boolean(first) && domains(ctx).includes(first as string);
  const bare = isDomain ? s.slice(slash + 1) : s;
  // relKey and key are both already extension-stripped, so the lookup strips it here too, once, rather
  // than a second explicit tier the way findFile used to carry on its own.
  const fileKey = stripMd(bare.split('#')[0]);
  if (!fileKey) throw new Error(`not a section ref: ${JSON.stringify(ref)} - want <file>#<id> or <domain>/<file>#<id>`);
  const findIn = (d: string) => domainFiles(ctx, d).find((f) => relKey(ctx, f) === fileKey || key(f) === fileKey);
  if (isDomain) {
    const found = findIn(first as string);
    return { domain: first, file: found ? `${relKey(ctx, found)}.md` : `${fileKey}.md`, id: bare };
  }
  const matches = domains(ctx).map((d) => ({ d, f: findIn(d) })).filter((m) => m.f);
  if (matches.length > 1) throw new Error(`${bare} is in ${matches.map((m) => m.d).join(' and ')} - name one, as <domain>/${bare}`);
  if (!matches.length && first) throw new Error(`no domain or subfolder resolves ${bare} - name a file \`docs.js files\` lists, as <file>#<id> or <domain>/<file>#<id> (domains: ${domains(ctx).join(', ') || 'none'})`);
  const [hit] = matches;
  return { domain: hit ? hit.d : null, file: hit ? `${relKey(ctx, hit.f as string)}.md` : `${fileKey}.md`, id: bare };
}
// Whether a section ref names a recomputed domain's file; a ref nothing resolves is not one.
export const refRecomputed = (ctx: DocsCtx, ref: unknown) => { try { return recomputed(ctx, parseRef(ctx, ref).domain); } catch { return false; } };
