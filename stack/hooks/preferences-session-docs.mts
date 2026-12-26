import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'path';
import type { CaptureReader, Context, Doc, DocDef, ParsedDoc, Section } from './preferences-session-types.mts';
import { globRe, inside, posix, real, squash } from './preferences-session-paths.mts';
import { DOC_READ_BYTES, PREFS, SEED } from './preferences-session-consts.mts';
const require = createRequire(import.meta.url);


// ---- the docs -----------------------------------------------------------------------------------------------------
// A doc is read only when it is a plain file: a link is refused whatever it points at (a cloned repo could carry one to a
// credential store, and this hook pastes what it reads), and so is a binary file.
export function readDoc(ctx: Context, d: DocDef): Doc | null {
  for (const dir of ctx.prefsDirs || [ctx.prefs]) {
    let st;
    try { st = fs.lstatSync(path.join(dir, d.file)); } catch { continue; }
    return st.isSymbolicLink() || !st.isFile() ? null : readFile(ctx, d, path.join(dir, d.file));
  }
  // R3: no own copy - the nearest linked member's, unless an `ignore doc` skips the file there. It is marked an ancestor's.
  for (const { dir, skip } of ctx.ancestorDirs || []) {
    if (skip.has(d.file)) continue;
    let st;
    try { st = fs.lstatSync(path.join(dir, d.file)); } catch { continue; }
    const doc = st.isSymbolicLink() || !st.isFile() ? null : readFile(ctx, d, path.join(dir, d.file));
    return doc && { ...doc, ancestor: true };
  }
  return null;
}
// The copy of a doc that applies here, as readDoc picks it, without reading it: an own copy first, else an ancestor's.
export function docPathOf(ctx: Context, d: DocDef): string | null {
  const has = (dir: string) => { try { fs.lstatSync(path.join(dir, d.file)); return true; } catch { return false; } };
  const own = (ctx.prefsDirs || [ctx.prefs]).find(has);
  if (own) return path.join(own, d.file);
  const up = (ctx.ancestorDirs || []).find((a) => !a.skip.has(d.file) && has(a.dir));
  return up ? path.join(up.dir, d.file) : null;
}
// Inside a preferences folder this session reads: its own, or - for a path under a folder named `preferences` alone, so
// the chain is read only then (R4b) - a linked member's.
export function inPrefs(ctx: Context, p: string) {
  const P = real(p);
  if (ctx.prefsDirs.some((dir) => inside(real(dir), P))) return true;
  if (!P.split(/[\\/]/).includes(PREFS)) return false;
  return (ctx.ancestorDirs || []).some((a) => inside(real(a.dir), P));
}
function readFile(ctx: Context, d: DocDef, file: string): Doc | null {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(fs.fstatSync(fd).size, DOC_READ_BYTES));
      fs.readSync(fd, buf, 0, buf.length, 0);
      if (buf.includes(0)) return null;
      return { ...d, path: file, rel: posix(inside(ctx.home, file) ? path.relative(ctx.home, file) : file), text: buf.toString('utf8').replace(/^\uFEFF/, '') };
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}
// A covers list as globs: docs-base.mts globList, which says how a space is read.
const globList = (s: unknown): string[] => String(s).split(',').flatMap((list) => {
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
// Per line, whether it stands in a fenced block, the fence lines included. A block closes on a line of the character that
// opened it, at least as many and nothing after them, so a four-backtick block can show a three-backtick one.
function fencedLines(lines: readonly string[]): boolean[] {
  let open = '';
  return lines.map((l) => {
    const [, marks = '', rest = ''] = /^\s*(`{3,}|~{3,})(.*)$/.exec(l) ?? [];
    if (open) { if (marks.startsWith(open) && !rest.trim()) open = ''; return true; }
    if (marks && !(marks.startsWith('`') && rest.includes('`'))) open = marks;
    return open !== '';
  });
}
// The text a model is handed: HTML comments out (one line or many, inline too), fenced blocks kept as written.
export function clean(t: unknown): string {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => { if (run.length) out.push(run.join('\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '')); run = []; };
  const lines = String(t).replace(/\r\n/g, '\n').split('\n');
  const fenced = fencedLines(lines);
  lines.forEach((l, i) => {
    if (!fenced[i]) { run.push(l); return; }
    flush();
    out.push(l);
  });
  flush();
  return out.join('\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// What an entry's Scope: reaches, as tests on a project path - read by the capture's own reader (preferences-parse.mts scopeOf,
// beside this hook in the plugin as the git seed is), so the two can no longer drift: a copy here split a `{ts,tsx}` glob on
// its comma as the script's did (review 2026-10-23). None when any part is a plain area ('every language', 'Node.js'), and
// such an entry is handed over for every edit - as every entry is where the script is absent (a copy route that did not
// pick the capture).
let captureReader: CaptureReader | null | undefined;
export function scopeOf(value: string): ((target: string) => boolean)[] {
  if (captureReader === undefined) {
    try { captureReader = require(path.join(import.meta.dirname, '..', 'skills', 'capture-preferences', 'scripts', 'preferences-command.mts')); } catch { captureReader = null; }
  }
  if (!captureReader || typeof captureReader.scopeOf !== 'function') return [];
  try { return captureReader.scopeOf(value).map((x) => x.test); } catch { return []; }
}
// The lines of a body outside its fenced blocks that `test` picks, or every line but those when `drop` is set.
function fieldLines(body: string[], test: (line: string) => boolean, drop: boolean): string[] {
  const fenced = fencedLines(body);
  return body.filter((l, i) => (fenced[i] ? drop : test(l) !== drop));
}
const CHECK_LINE = (l: string) => /^- Check:/.test(l);
const SCOPE_LINE = (l: string) => /^- Scope:/.test(l);
// `##` entries, their comment lines (id, covers, locked) read from just under the heading; a fenced block is text. An
// entry doc (the user's code and architecture docs) reaches by each entry's Scope: and is handed over without its Check:
// line - the script's data, never a rule the model follows - and without the title and stamp lines above its entries.
export function parseDoc(text: unknown, entries: boolean = false): ParsedDoc {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const heads: number[] = [];
  const fenced = fencedLines(lines);
  lines.forEach((l, i) => { if (!fenced[i] && /^##\s+\S/.test(l)) heads.push(i); });
  // a section's line span, 1-based as `sed -n` counts: its heading line to its last line holding text (shellMarks)
  const lastText = (from: number, to: number) => { for (let i = to - 1; i >= from; i--) if (/\S/.test(String(lines[i]))) return i + 1; return from + 1; };
  const sections = heads.map((h, k) => {
    const body = lines.slice(h, k + 1 < heads.length ? heads[k + 1] : lines.length);
    const meta = body.slice(1, 9).filter((l) => /^\s*<!--[\s\S]*?-->\s*$/.test(l)).join('\n');
    const heading = String(body[0]).replace(/^##\s+/, '').trim();
    const id = (/<!--\s*id:\s*([\w-]+)\s*-->/.exec(meta) || [])[1] || '';
    const covers = globList((/<!--\s*covers:\s*(.*?)\s*-->/.exec(meta) || [])[1] || '');
    return {
      heading, id, mark: id || heading.toLowerCase().replace(/\s+/g, '-'),
      from: h + 1, to: lastText(h, h + body.length),
      covers,
      reach: entries ? scopeOf((fieldLines(body, SCOPE_LINE, false)[0] || '').replace(/^- Scope:/, ''))
        : covers.map((g) => { const re = globRe(g); return (t: string) => re.test(t); }),
      locked: (/<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/.exec(meta) || [])[1] || '',
      text: clean((entries ? fieldLines(body, CHECK_LINE, true) : body).join('\n')),
      rules: squash(clean(body.slice(1).join('\n'))),
    };
  });
  const preamble = clean(lines.slice(0, heads.length ? heads[0] : lines.length).join('\n'));
  return { preamble: entries ? preamble.split('\n').filter((l) => l.trim() && !/^#\s|^(?:Updated|Retired|Captured):/.test(l.trim())).join('\n') : preamble, sections,
    lastLine: lastText(0, lines.length), lineCount: lines.length - (lines[lines.length - 1] === '' ? 1 : 0) };
}
// The seed's locked entries, key -> section, in the seed's order; null when the seed is not beside this hook.
let seedCache: Map<string, Section> | null | undefined;
export function seedLocked(): Map<string, Section> | null {
  if (seedCache !== undefined) return seedCache;
  try { seedCache = new Map(parseDoc(fs.readFileSync(SEED, 'utf8')).sections.filter((s) => s.locked).map((s) => [s.locked, s])); }
  catch { seedCache = null; }
  return seedCache;
}
// A section of the project doc not pasted: its show line where the engine can serve it, else the file to read.
export function refOf(ctx: Context, doc: Doc, s: Section): string {
  // R4: an ancestor's section is read where it sits - `docs.js show` resolves in this project's docs root.
  if (doc.ancestor) return `Read ${doc.path} ('${s.heading}')`;
  const engine = fs.existsSync(path.join(ctx.home, '.claude', 'hooks', 'docs.js')) && fs.existsSync(path.join(ctx.prefs, 'watch.json'));
  return engine && s.id ? `\`node .claude/hooks/docs.js show ${doc.file.replace(/\.md$/, '')}#${s.id}\`` : `${doc.rel} ('${s.heading}')`;
}
// The names of what was not pasted, themselves capped: past NAMED_CAP the rest is one count pointing at the doc.
export const NAMED_CAP = 700;
export function nameList(names: string[], rel: string): string {
  let text = '';
  let k = 0;
  for (const nm of names) {
    if (text && text.length + nm.length + 2 > NAMED_CAP) break;
    text += `${text ? ', ' : ''}${nm}`;
    k += 1;
  }
  return k < names.length ? `${text}, and ${names.length - k} more in ${rel}` : text;
}
export const cut = (text: string, room: number, rel: string): string => (text.length <= room ? text : `${text.slice(0, Math.max(room - 80, 0)).replace(/\s+\S*$/, '')}\n... (${text.length - Math.max(room - 80, 0)} more chars: Read ${rel})`);
