// docs-base.mts - the docs engine's helpers that read no state: the glob matcher, the slug and safe-name helpers, the map names, the overlay's owner. Part of the docs engine, copied beside docs-command.mts (HOOK_ENGINES); docs-command.mts re-exports only the names its callers read.
import fs from 'node:fs';
import path from 'node:path';
import { VERSIONING_KEYS } from './docs-constants.mts';
import type { Meta } from './docs-types.mts';

// The two file names of the map and its orientation block at either home (MAP_DOMAINS in docs-constants.mts).
export const mapNames = (domain: string): { map: string, block: string } => (domain === 'architecture'
  ? { map: 'ARCHITECTURE.md', block: 'ORIENTATION.md' } // the legacy home
  : { map: 'ARCHITECTURE-AWARENESS.md', block: 'ARCHITECTURE-ORIENTATION-AWARENESS.md' });
export const norm = (t: unknown) => String(t).replace(/\r\n/g, '\n').replace(/\n+$/, '');
// A doc checked out on Windows ends its lines in CRLF. Its lines are read without the '\r', which hid a fence and a blank
// line from every reader below, and a rewrite keeps the line end the file's first line has.
export const docLines = (raw: string): string[] => raw.split(/\r?\n/);
export const keepEol = (raw: string, text: string): string => (/^[^\n]*\r\n/.test(raw) ? text.replace(/\r?\n/g, '\r\n') : text);
// JSON a Windows tool wrote can open with a byte order mark, which JSON.parse refuses.
export const parseJson = (text: string) => JSON.parse(text.replace(/^\uFEFF/, ''));
// The message of a caught value: every caller here catches an Error, but `catch` binds unknown.
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// Whether a caught git failure is its timeout: the budget's cut, or the call's own.
export const timedOut = (e: unknown): boolean => e instanceof Error && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));

export const safe = (b: unknown) => String(b).replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '') || 'detached';
// '.' and '..' name the overlay folder itself and the docs root above it, never a branch: git allows neither name.
export const dotName = (b: unknown) => /^\.\.?$/.test(safe(b));

export const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// A covers list is parted by commas and spaces. A space after a word that ends no glob - it has a '/', and no '*', '/' or file extension
// at its end - may belong to a folder's name, so the joined name counts beside its words: 'src/My App/**', 'bin/run bin/build'.
export const globList = (s: unknown): string[] => String(s).split(',').flatMap((list) => {
  const globs: string[] = [];
  let open: string[] = [];
  const close = () => { if (open.length > 1) globs.push(open.join(' ')); open = []; };
  for (const word of list.split(/\s+/).filter(Boolean)) {
    globs.push(word);
    open.push(word);
    if (!open.some((w) => w.includes('/')) || /(?:[*/]|\.\w+)$/.test(word)) close();
  }
  close();
  return globs;
});
// glob -> regex: '**' spans directories, '*' stops at one. A run of `**/` or of stars is one:
// each part of its own would backtrack through every split of the path.
export const globRe = (g: string) => new RegExp(`^${g.replace(/\*{3,}/g, '**').replace(/(?:\*\*\/)+(?=\*\*)/g, '').split('**').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('.*')}$`);
export const matches = (globs: string[], p: string) => globs.some((g) => globRe(g).test(p));

const walkFiles = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
  .flatMap((e) => (e.isDirectory() ? walkFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  .filter((f) => f.endsWith('.md'));
// How the docs are versioned is an install-time DECISION, not a guess: 'git' = committed docs, git versions them per
// branch (no overlay, ever); 'local' = the overlay model. An absent or unrecognised value falls back to
// keptOutOfGit() (docs-versioning.mts).
export const declaredVersioning = () => {
  for (const key of VERSIONING_KEYS) {
    const v = String(process.env[key] || '').trim().toLowerCase();
    if (v === 'git' || v === 'local') return { mode: v, key };
  }
  return null;
};
// safe() folds 'feature/login' and 'feature-login' onto ONE directory name, so two branches can land on one
// overlay: the second would read the first's decisions as its own, overwrite them, and have them promoted under
// its name. BASE.json records the branch the overlay was written for, and that record decides who owns it - a
// branch that is not the owner reads mainline and is refused every write here.
export const overlayOwner = (dir: string) => { const m = readMetaAt(dir); return m && typeof m.branch === 'string' && m.branch ? m.branch : null; };
export const overlayClash = (dir: string, b: string | null) => { const owner = overlayOwner(dir); return Boolean(owner && owner !== b); };
export const key = (file: string) => path.basename(file, '.md');
// A trailing '.md' is one of the three spellings docs-session.js documents to users as equivalent
// ('patterns#orders', 'references/patterns#orders', 'patterns.md#orders') - stripped once, here, so every
// caller that peels a '.md' off a file key agrees on what counts rather than each carrying its own idea
// (a '.md' peeled in one place and not another has already shipped a regression the whole suite missed).
export const stripMd = (s: unknown) => String(s).replace(/\.md$/, '');
export const safeRead = (file: string) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// Every path this engine PRINTS is project-relative and '/'-separated on every platform - the form the covers globs,
// the watch roots and git itself use, so an answer read on Windows can be pasted back into a ref or a glob. Only the
// platform's OWN separator is translated: on posix a backslash is a legal character in a file name.
export const shownFrom = (root: string, p: string, P: typeof path = path) => P.relative(root, p).split(P.sep).join('/');
export function readMetaAt(dir: string): Meta | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'BASE.json'), 'utf8')); } catch { return null; }
}
export const overrideFiles = (dir: string) => walkFiles(dir).filter((f) => {
  const parts = path.relative(dir, f).split(path.sep);
  return !parts.includes('.base') && !parts.includes('.conflict');
});

// The newest mtime of any file under a directory - a fallback clock for an overlay whose BASE.json cannot
// say when it was last touched (missing, unreadable, or written before 'updated' existed).
export function newestFileMs(dir: string) {
  let max = fs.statSync(dir).mtimeMs;
  const walk = (d: string) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else max = Math.max(max, fs.statSync(p).mtimeMs);
    }
  };
  walk(dir);
  return max;
}

// One domain's own watch.json - sourceRoots, watch[] of {kind, globs, sections}, newModule and notOwned,
// exactly the shape every shipped watch.json already uses. A sections entry may be bare or
// domain-qualified; both are resolved by the reader (askRef, via parseRef) rather than here, so nothing
// about this shape changes for an existing file.
// watchOf is exported, and so is unowned (one of its own arrays) - loadWatch is exported too, and while it
// builds a fresh outer object, the watch/newModule entries inside it are the very same nested objects this
// cache holds. Whatever any of them hand back IS the cached value, not a view of it, so a caller that
// sorts, pushes or splices into it would corrupt every later read of this domain for the rest of the
// process - including the notOwned refusal (docs-versioning.mts notOwnedOf). Frozen once here, at cache-write time rather than once
// per read, so a mutation attempt throws instead of landing, without paying an allocation on every
// domainFiles/notOwnedOf call the way a copy-per-read would - the cache (docs-versioning.mts watchOf) exists precisely to keep
// that call cheap. Generic over the shape rather than naming sourceRoots/watch/newModule/notOwned one by
// one, so it keeps covering every field without needing a matching edit here when one is added.
export const deepFreeze = <T,>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.values(v).forEach(deepFreeze);
  }
  return v;
};
