// reading a shell command for the docs files it reads or writes.

import path from 'node:path';
import { loadManifest } from '../install/manifest.mts';
import { DOC_READ_VERB, DOCS_PROMOTE_ROW, DOCS_SEED_ROW, DOCS_WHERE_ROW, docsPrefixes, GREP_HEAD_RE, GREP_VALUE_LONG, GREP_VALUE_SHORT, HEAD_PREFIX_RE, HEAD_PREFIX_ROUNDS, INTERP_RE } from './constants.mts';
import type { Block } from './types.mts';

// ---------- generated-docs consumption ----------
// The capture skills' whole value claim is that seats READ these docs instead of
// re-deriving the project - so consumption is a first-class signal, not a grep afterthought.
// Style delivery is counted via stable marker phrases: the generated project-code-style
// rule's heading (current mechanism - see the skill's code-style-rule template) and the
// retired inject-code-style hook's injected preamble (legacy sessions).

// A rule or preamble names the skill the capture ran under then: every name the manifest's `renamedTopics` maps to the
// project-code-style part (capture-awareness took the capture in as that part, 2026-10-29), read rather than spelled
// here - and capture-awareness itself, which an update's respell writes over an old name.
let styleMarkers: { rule: string[]; inject: string[] } | null = null;
export function styleMarkersOf(): { rule: string[]; inject: string[] } {
  if (!styleMarkers) {
    const names = [...new Set([...Object.entries(loadManifest(path.join(import.meta.dirname, '..', '..')).renamed.topics)
      .filter(([, part]) => part === 'project-code-style').map(([old]) => old)]), 'capture-awareness'];
    styleMarkers = { rule: names.map((n) => `the ${n} skill owns this rule`), inject: names.map((n) => `maintained by the ${n}`) };
  }
  return styleMarkers;
}
// The same roots, `--docs-root` included, spelled for the BASH route: no leading separator, because a command names the
// path relative or absolute and the match anchors on a shell boundary instead.
export const bashDocRoots = () => docsPrefixes.map((p) => p.replace(/^\//, ''));

// A path under a docs root, relative to that root, else null. The prefix list is in one spelling, forward slashes, and a
// Windows session writes backslashes, so the separator is normalized before the match.
export function docRelPath(filePath: unknown): string | null {
  const norm = String(filePath).replace(/\\/g, '/');
  for (const p of docsPrefixes) {
    const i = norm.indexOf(p);
    if (i >= 0) return norm.slice(i + p.length);
  }
  return null;
}
// A docs path that belongs to ANOTHER project: one that climbs out of the cwd (`../<sibling>/.alfred/docs/...`), or an
// absolute one whose project folder is neither the session's cwd, an ancestor of it (a worktree under the project
// still reads its own project's docs) nor under it (a worktree or package the session reached by `cd`).
export function foreignDocPath(p: unknown, cwd: unknown): boolean {
  const norm = String(p).replace(/\\/g, '/');
  if (!/^(?:\/|[A-Za-z]:\/)/.test(norm)) return path.posix.normalize(norm).startsWith('../');
  if (!cwd) return false;
  let owner = null;
  for (const pre of docsPrefixes) { const i = norm.indexOf(pre.startsWith('/') ? pre : `/${pre}`); if (i >= 0) { owner = norm.slice(0, i); break; } }
  if (owner == null) return false;
  const c = String(cwd).replace(/\\/g, '/').replace(/\/+$/, '');
  const fold = (x: string): string => (/^[A-Za-z]:\//.test(x) ? x.toLowerCase() : x);
  const [a, b] = [fold(c), fold(owner)];
  return !(a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`));
}
// A touched path as the project sees it: relative to the session's cwd, or null when it sits OUTSIDE the project (the
// plugin cache, the temp dir, a sibling repo). A path-scoped rule's glob is the project's, so a file outside it attaches
// nothing - the proxy scored `markdown-docs.md` used from two plugin-cache Reads (audit 2026-10-11, sessions 5e550055
// and 5e550052). Windows spellings compare as one: backslashes, a drive letter in any case, Git Bash's `/c/...`. With no
// cwd on record an absolute path is judged as written, the reading before this check.
export function projectRelPath(p: unknown, cwd: unknown): string | null {
  const winRoot = /^[A-Za-z]:[\\/]/.test(String(cwd || ''));
  const norm = (x: unknown): string => {
    let q = String(x || '').replace(/\\/g, '/');
    if (winRoot) { const gb = /^\/([A-Za-z])(?=\/|$)/.exec(q); if (gb) q = `${gb[1]}:${q.slice(2) || '/'}`; }
    return q;
  };
  const q = path.posix.normalize(norm(p));
  if (!/^(?:\/|[A-Za-z]:\/)/.test(q)) return q === '..' || q.startsWith('../') ? null : q.replace(/^\.\//, '');
  if (!cwd) return q;
  const root = path.posix.normalize(norm(cwd)).replace(/\/+$/, '');
  const fold = (x: string): string => (winRoot ? x.toLowerCase() : x);
  if (fold(q) === fold(root)) return '';
  return fold(q).startsWith(`${fold(root)}/`) ? q.slice(root.length + 1) : null;
}
// The command word of one segment, past the same env assignments, keywords and wrappers the check classifier strips.
export function segmentHead(seg: unknown): string {
  let s = String(seg);
  for (let i = 0; i < HEAD_PREFIX_ROUNDS; i += 1) {
    const m = HEAD_PREFIX_RE.exec(s);
    if (!m || !m[0]) break;
    s = s.slice(m[0].length);
  }
  return s;
}
// `for p in <paths>; do [ -e "$p" ] ...; done` names each path and reads none: a loop whose body never hands its
// variable to a reading verb is a probe list.
export function loopOnlyProbes(seg: string, cmd: string): boolean {
  const m = /^\s*for\s+([A-Za-z_]\w*)\s+in\s/.exec(seg);
  if (!m) return false;
  const at = String(cmd).indexOf(seg);
  const rest = at >= 0 ? String(cmd).slice(at + seg.length) : String(cmd);
  const body = (/\bdo\b([\s\S]*?)\bdone\b/.exec(rest) || [])[1] || '';
  const v = m[1];
  return !new RegExp(`\\b${DOC_READ_VERB}\\b[^;&|\\n]*\\$\\{?${v}\\b`).test(body);
}
// Where a grep-family command's PATTERN operands sit in its text, as [start, end) offsets: every `-e` / `--regexp`
// value, else the first operand that is no option and no option's value. A `-f FILE` value is a file the command reads,
// so it is no pattern. Words are read quote-aware, up to the first unquoted pipe or separator.
export function grepPatternSpans(head: unknown): [number, number][] {
  const h = String(head || '');
  const hm = GREP_HEAD_RE.exec(h);
  if (!hm) return [];
  const valueShort = GREP_VALUE_SHORT[hm[1] === 'rg' ? 'rg' : hm[1] ? 'grep' : 'git'];
  const words: { start: number; end: number; val: string }[] = [];
  let i = hm[0].length;
  while (i < h.length) {
    while (i < h.length && /\s/.test(h.charAt(i))) i += 1;
    if (i >= h.length || /[|;&]/.test(h.charAt(i))) break;
    const start = i;
    let val = '';
    while (i < h.length && !/[\s|;&]/.test(h.charAt(i))) {
      const c = h.charAt(i);
      if (c === "'") { const j = h.indexOf("'", i + 1); const e = j < 0 ? h.length : j; val += h.slice(i + 1, e); i = e + 1; }
      else if (c === '"') { let j = i + 1; while (j < h.length && h[j] !== '"') j += h[j] === '\\' ? 2 : 1; val += h.slice(i + 1, Math.min(j, h.length)); i = j + 1; }
      else if (c === '\\') { val += h[i + 1] || ''; i += 2; }
      else { val += c; i += 1; }
    }
    words.push({ start, end: Math.min(i, h.length), val });
  }
  const spans: [number, number][] = [];
  const take = (k: number): void => { const w = words[k]; if (w) spans.push([w.start, w.end]); };
  let positional: { start: number; end: number; val: string } | null = null, endOpts = false, explicit = false;
  for (let k = 0; k < words.length; k += 1) {
    const v = words[k]?.val ?? '';
    if (/^\d*[<>]/.test(v)) { if (/^\d*(?:[<>]+|>&)$/.test(v)) k += 1; continue; }   // a redirection and its target
    if (!endOpts && v === '--') { endOpts = true; continue; }
    if (!endOpts && v.startsWith('--')) {
      const eq = v.indexOf('=');
      const name = eq >= 0 ? v.slice(0, eq) : v;
      if (name === '--regexp') { explicit = true; if (eq >= 0) take(k); else { take(k + 1); k += 1; } }
      else if (eq < 0 && GREP_VALUE_LONG.test(name)) k += 1;
      continue;
    }
    if (!endOpts && v.length > 1 && v.startsWith('-')) {
      const letters = v.slice(1);
      for (let x = 0; x < letters.length; x += 1) {
        if (!valueShort.includes(letters.charAt(x))) continue;
        const attached = x + 1 < letters.length;
        if (letters[x] === 'e') { explicit = true; if (attached) take(k); else { take(k + 1); k += 1; } }
        else if (!attached) k += 1;
        break;
      }
      continue;
    }
    if (!positional) positional = words[k] ?? null;
  }
  if (!explicit && positional) spans.push([positional.start, positional.end]);
  return spans;
}
// The pipe stages of one segment, quote-aware, each as [offset, text].
export function pipeStages(seg: unknown): [number, string][] {
  const s = String(seg || '');
  const out: [number, string][] = [];
  let from = 0, q: string | null = null;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charAt(i);
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') i += 1; continue; }
    if (c === "'" || c === '"') q = c;
    else if (c === '\\') i += 1;
    else if (c === '|' && s[i + 1] !== '|' && s[i - 1] !== '|') { out.push([from, s.slice(from, i)]); from = i + 1; }
  }
  out.push([from, s.slice(from)]);
  return out;
}
// A tool result as the text the model read: a string, or the text blocks of a block array.
export function plainResult(c: Block | null | undefined): string {
  if (!c) return '';
  if (typeof c.content === 'string') return c.content;
  if (Array.isArray(c.content)) return c.content.filter((b) => b && b.type === 'text').map((b) => String(b.text || '')).join('\n');
  return '';
}
// A read whose result says the file - or a folder above it, down to the docs root - is not there read nothing:
// `ls .alfred/docs/<dir>/ 2>&1; grep ... <dir>/<doc>.md 2>/dev/null` names only the missing folder (audit 2026-10-10,
// 5e550033).
export function missingInResult(text: string | null | undefined, p: unknown): boolean {
  if (!text || !p) return false;
  const parts = String(p).replace(/\\/g, '/').split('/');
  const rootDepth = parts.findIndex((x, i) => docsPrefixes.some((pre) => parts.slice(0, i + 1).join('/').endsWith(pre.replace(/\/+$/, ''))));
  for (let n = parts.length; n > Math.max(rootDepth, 0); n -= 1) {
    const esc = parts.slice(0, n).join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tail = n < parts.length ? '/?' : '';
    if (new RegExp(`${esc}${tail}['"\`]?:?\\s*(?:No such file|not found|does not exist)|(?:cannot access|cannot open|can't open|No such file or directory:?)\\s*['"\`]?${esc}${tail}['"\`]?(?![\\w./-])`, 'i').test(text)) return true;
  }
  return false;
}
// A path as seen from where a segment runs: an absolute one as written, a relative one joined to the anchor (a
// POSIX or a drive-letter cwd). With no anchor, or a `cd` the analyzer cannot follow (`~`, `-`), there is none.
export function resolveAt(anchor: string | null | undefined, p: unknown): string | null {
  const q = String(p).replace(/\\/g, '/');
  if (/^(?:\/|[A-Za-z]:\/)/.test(q)) return q;
  if (!anchor || /^[~-]/.test(q)) return null;
  if (/^[A-Za-z]:\//.test(anchor)) return path.win32.resolve(anchor, q).replace(/\\/g, '/');
  return anchor.startsWith('/') ? path.posix.resolve(anchor, q) : null;
}
// What a docs.js call read or wrote, from its own output: `show` / `toc` print `<docs path>.md line N` (or a branch
// version's path) above each section, `set` prints `wrote <ref> into <path>` or `wrote <path> (base kept ...)`, and
// `where` lists the covering sections - one orientation lookup row. A show of a ref that resolves to nothing prints no
// path and counts nothing, as docs-session.js reads it.
export function docsJsTouches(text: unknown, verbs: Set<string>): [string, 'bashReads' | 'bashWrites'][] {
  const out: [string, 'bashReads' | 'bashWrites'][] = [];
  const seen = new Set<string>();
  const rel = (p: unknown): string | null => docRelPath(`/${String(p).replace(/^\.?\//, '')}`) || docRelPath(p);
  if (verbs.has('show') || verbs.has('toc')) {
    for (const m of String(text).matchAll(/(?:^|\n)\s*(\S+\.md) (?:line \d+|\(this branch)/g)) {
      const r = rel(m[1]);
      if (r && !seen.has(`r:${r}`)) { seen.add(`r:${r}`); out.push([r, 'bashReads']); }
    }
  }
  if (verbs.has('set')) {
    for (const m of String(text).matchAll(/\bwrote \S+ into (\S+\.md)|\bwrote (\S+\.md) \(base kept/g)) {
      const r = rel(m[1] || m[2]);
      if (r && !seen.has(`w:${r}`)) { seen.add(`w:${r}`); out.push([r, 'bashWrites']); }
    }
  }
  if (verbs.has('where') && /^\S+#\S+ - /m.test(String(text))) out.push([DOCS_WHERE_ROW, 'bashReads']);
  // The verbs that REWRITE docs without a `set` (audit 2026-10-11, session 5e550057: `seed-ids` added 13 section ids to
  // two docs and the table printed 0 writes). `adr new` names each file it created or rewrote; `seed-ids` names a file
  // only on a per-file `ids added: <path> (+N)` line, else the run is one row of its own, as a `promote` that folded
  // sections into mainline is (its result lines name a section, never a path).
  const write = (r: string | null): void => { if (r && !seen.has(`w:${r}`)) { seen.add(`w:${r}`); out.push([r, 'bashWrites']); } };
  if (verbs.has('adr')) for (const m of String(text).matchAll(/^(?:created|index rewritten:|seeded) (\S+\.md)\b/gm)) write(rel(m[1]));
  if (verbs.has('seed-ids')) {
    const named = [...String(text).matchAll(/^ids added: (\S+\.md) \(\+\d+\)/gm)];
    for (const m of named) write(rel(m[1]));
    if (!named.length && /^([1-9]\d*) ids added$/m.test(String(text))) write(DOCS_SEED_ROW);
  }
  if (verbs.has('promote') && /^\S+#\S+: (?:added|merged)\b/m.test(String(text))) write(DOCS_PROMOTE_ROW);
  return out;
}
// A literal inside PROSE - a heredoc body, a quoted string - is no invocation: read as one, it made `git commits 12` for a
// session that made none, and phantom doc writes. A heredoc body is DATA when it goes to `cat > file` and CODE when it is
// fed to an interpreter, so only the first kind is masked - blanking both would erase the python doc writes that reach a
// file from inside a heredoc.
export function maskHeredocs(cmd: unknown): string {
  return String(cmd).replace(
    /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[\s\S]*?^[ \t]*\2[ \t\r]*$/gm,
    (m: string, _q: string, _tag: string, off: number, whole: string) => {
      const header = whole.slice(whole.lastIndexOf('\n', off) + 1, off);
      if (INTERP_RE.test(header)) return m;               // an inline script - real code
      const nl = m.indexOf('\n');
      return nl === -1 ? m : m.slice(0, nl) + m.slice(nl).replace(/[^\n]/g, ' ');
    },
  );
}
// Length-preserving and NON-space, so a masked span stays one opaque argument token rather than
// dissolving the command around it (that is what un-gated `git -C "<dir>" commit` in the guard).
export const maskQuoted = (cmd: unknown): string => String(cmd)
  .replace(/'[^'\n]*'/g, (m) => m.replace(/[^\n]/g, 'x'))
  .replace(/"[^"\n]*"/g, (m) => m.replace(/[^\n]/g, 'x'));
// The check classifier's masker: a quote-state walk, so a quoted span that crosses lines (a `perl -0pi -e '...'`
// script whose replacement text says `npx nx test <project>`) is text, and a `#` comment is text too - an apostrophe
// in it never opens a quote. Same length, newlines kept. An unterminated quote leaves the rest as written.
export function maskQuotedShell(cmd: unknown): string {
  const s = String(cmd);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i);
    if (c === '\\' && i + 1 < s.length) { out += s.slice(i, i + 2); i += 2; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(s.charAt(i - 1)))) {
      const nl = s.indexOf('\n', i);
      const end = nl < 0 ? s.length : nl;
      out += 'x'.repeat(end - i);
      i = end;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1;
      if (j >= s.length) { out += s.slice(i); break; }
      out += s.slice(i, j + 1).replace(/[^\n]/g, 'x');
      i = j + 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}
