import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { CaptureReader, Context, Doc, DocDef, ParsedDoc, Reach, Section, ToolInput } from './preferences-session-types.mts';
import { ALL_DOCS, DOC_READ_BYTES, PREFS } from './preferences-session-consts.mts';
import { parseText } from './preferences-session-docs.mts';
import { fold, inside, real, relOf } from './preferences-session-paths.mts';
import { posix } from './preferences-session-text.mts';

const require = createRequire(import.meta.url);
const CAPTURE_SKILL = path.join(import.meta.dirname, '..', 'skills', 'capture-preferences');
const SEED = path.join(CAPTURE_SKILL, 'references', 'git-seed.md');
const CAPTURE_READER = path.join(CAPTURE_SKILL, 'scripts', 'preferences-command.mts');

// The first bytes of a file, at most `bytes` from `from` on. Throws where it cannot be read.
export function readBytes(file: string, bytes: number, from = 0): Buffer {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(Math.max(fs.fstatSync(fd).size - from, 0), bytes));
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from));
  } finally { fs.closeSync(fd); }
}

// A doc is read only when it is a plain file: a link is refused whatever it points at (a cloned repo could carry one to a
// credential store, and this hook pastes what it reads), and so is a binary file.
function readPlain(ctx: Context, d: DocDef, dir: string): { found: boolean; doc: Doc | null } {
  const file = path.join(dir, d.file);
  let st;
  try { st = fs.lstatSync(file); } catch { return { found: false, doc: null }; }
  if (st.isSymbolicLink() || !st.isFile()) return { found: true, doc: null };
  try {
    const bytes = readBytes(file, DOC_READ_BYTES);
    if (bytes.includes(0)) return { found: true, doc: null };
    return { found: true, doc: { ...d, path: file, rel: posix(inside(ctx.home, file) ? path.relative(ctx.home, file) : file), text: bytes.toString('utf8').replace(/^\uFEFF/, '') } };
  } catch { return { found: true, doc: null }; }
}
// The copy of a doc that applies here: the own folders' first one, else the nearest linked member's, unless an `ignore doc`
// skips the file there. That one is marked an ancestor's.
export function readDoc(ctx: Context, d: DocDef): Doc | null {
  for (const dir of ctx.prefsDirs) {
    const { found, doc } = readPlain(ctx, d, dir);
    if (found) return doc;
  }
  for (const { dir, skip } of ctx.ancestorDirs) {
    if (skip.has(d.file)) continue;
    const { found, doc } = readPlain(ctx, d, dir);
    if (found) return doc && { ...doc, ancestor: true };
  }
  return null;
}
export const readDocs = (ctx: Context, defs: readonly DocDef[]): Doc[] => defs.map((d) => readDoc(ctx, d)).filter((doc) => doc !== null);
// The path of the copy readDoc picks, without reading it.
function docPathOf(ctx: Context, d: DocDef): string | null {
  const has = (dir: string): boolean => { try { fs.lstatSync(path.join(dir, d.file)); return true; } catch { return false; } };
  const own = ctx.prefsDirs.find(has);
  if (own) return path.join(own, d.file);
  const up = ctx.ancestorDirs.find((a) => !a.skip.has(d.file) && has(a.dir));
  return up ? path.join(up.dir, d.file) : null;
}
// Inside a preferences folder this session reads: its own, or - for a path under a folder named `preferences` alone, so
// the chain is read only then - a linked member's.
export function inPrefs(ctx: Context, p: string): boolean {
  const at = real(p);
  if (ctx.prefsDirs.some((dir) => inside(real(dir), at))) return true;
  if (!at.split(/[\\/]/).includes(PREFS)) return false;
  return ctx.ancestorDirs.some((a) => inside(real(a.dir), at));
}
export function docOfPath(ctx: Context, abs: string): DocDef | null {
  const at = fold(real(abs));
  const rel = relOf(ctx, abs);
  const own = ALL_DOCS.find((d) => ctx.prefsDirs.some((dir) => fold(real(path.join(dir, d.file))) === at)
    || (rel !== null && fold(rel) === fold(`${ctx.docsRel}/${PREFS}/${d.file}`)));
  if (own) return own;
  // An ancestor's copy marks a doc only where it is the copy that applies - this project holds none of its own.
  const base = path.basename(at);
  return ALL_DOCS.find((d) => {
    if (fold(d.file) !== base) return false;
    const applies = docPathOf(ctx, d);
    return applies !== null && fold(real(applies)) === at;
  }) ?? null;
}
// What a Read marks: the doc when the read reaches all of it (no range, or a range from line 1 past its last line).
export function readMarks(ctx: Context, t: ToolInput, cwd: string): string[] {
  const d = typeof t.file_path === 'string' && t.file_path ? docOfPath(ctx, path.resolve(cwd, t.file_path)) : null;
  if (!d) return [];
  const offset = Number(t.offset) || 0;
  if (offset > 1) return [];
  if (t.limit === undefined || t.limit === null) return [d.key];
  const doc = readDoc(ctx, d);
  return doc && Number(t.limit) >= doc.text.split('\n').length ? [d.key] : [];
}

// What an entry's Scope: reaches, as tests on a project path - read by the capture's own reader (preferences-parse.mts scopeOf,
// beside this hook in the plugin as the git seed is), so the two cannot drift. None when any part is a plain area ('every
// language', 'Node.js'), and such an entry is handed over for every edit - as every entry is where the script is absent (a
// copy route that did not pick the capture).
let captureReader: CaptureReader | null | undefined;
export function scopeOf(value: string): Reach[] {
  if (captureReader === undefined) {
    try { captureReader = require(CAPTURE_READER) as CaptureReader; } catch { captureReader = null; }
  }
  if (!captureReader || typeof captureReader.scopeOf !== 'function') return [];
  try { return captureReader.scopeOf(value).map((x) => x.test); } catch { return []; }
}
export const parseDoc = (text: unknown, entries = false): ParsedDoc => parseText(text, entries ? scopeOf : undefined);
// The seed's locked entries, key -> section, in the seed's order; null when the seed is not beside this hook.
let seedCache: Map<string, Section> | null | undefined;
export function seedLocked(): Map<string, Section> | null {
  if (seedCache !== undefined) return seedCache;
  try { seedCache = new Map(parseDoc(fs.readFileSync(SEED, 'utf8')).sections.filter((s) => s.locked).map((s) => [s.locked, s])); }
  catch { seedCache = null; }
  return seedCache;
}
// A section of the project doc not pasted: its show line where the engine can serve it, else the file to read. An ancestor's
// section is read where it sits - `docs.js show` resolves in this project's docs root.
export function refOf(ctx: Context, doc: Doc, s: Section): string {
  if (doc.ancestor) return `Read ${doc.path} ('${s.heading}')`;
  const engine = fs.existsSync(path.join(ctx.home, '.claude', 'hooks', 'docs.js')) && fs.existsSync(path.join(ctx.prefs, 'watch.json'));
  return engine && s.id ? `\`node .claude/hooks/docs.js show ${doc.file.replace(/\.md$/, '')}#${s.id}\`` : `${doc.rel} ('${s.heading}')`;
}
