// docs-versioning.mts - the doc files of each domain and the section references. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// Every function that reads the instance's state takes it as its first parameter (ctx): this part holds no state of its own.
import path from 'node:path';
import { BLOCK_KEYS, MAP_DOMAINS, MAP_KEYS, key, matches, overlayClash, safe, stripMd } from './docs-base.mts';
import fs from 'node:fs';
import type { DocsCtx } from './docs-ctx.mts';
import { branch, domainDir, domains, gitVersioned, hasGit, isMainline, mapDomain } from './docs-repo.mts';
import { notOwnedOf } from './docs-watch.mts';

export const overlayDir = (ctx: DocsCtx) => {
  const b = branch(ctx);
  if (!b || !hasGit(ctx) || gitVersioned(ctx) || isMainline(ctx, b)) return null;
  const dir = path.join(ctx.BRANCHES, safe(b));
  return overlayClash(dir, b) ? null : dir;
};

// One domain's own files - root, references/, history/ - the shape every domain is read from. A file
// the domain's own watch.json (or the map's orientation block, a default: NOT_OWNED_DEFAULTS in docs-base.mts) lists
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
export const fileDomain = (ctx: DocsCtx, file: string) => domains(ctx).find((d) => !path.relative(domainDir(ctx, d), file).startsWith('..')) || mapDomain(ctx);
const fileDomainDir = (ctx: DocsCtx, file: string) => domainDir(ctx, fileDomain(ctx, file));
export const relKey = (ctx: DocsCtx, file: string) => path.relative(fileDomainDir(ctx, file), file).replace(/\.md$/, '').split(path.sep).join('/');
// The map's own files, at either home: the map, its ORIENTATION, the legacy BRANCH-DELTA and its references/ and history/.
// The run book, the related doc and the inventory share awareness/ and are never map files.
export const isMapFile = (ctx: DocsCtx, file: string) => {
  if (!MAP_DOMAINS.includes(fileDomain(ctx, file))) return false;
  const k = relKey(ctx, file);
  return MAP_KEYS.includes(k) || BLOCK_KEYS.includes(k) || k === 'BRANCH-DELTA' || /^(references|history)\//.test(k);
};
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
  for (const prefix of [`${abs}/`, ...(rel && !rel.startsWith('..') ? [`${rel}/`, `./${rel}/`] : [])]) {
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
