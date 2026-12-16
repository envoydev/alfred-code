import fs from 'node:fs';
import path from 'node:path';


export type ToolInput = Record<string, unknown>;
export type Edit = { old_string?: unknown, new_string?: unknown, replace_all?: unknown };
export type Resolver = (word: string | undefined) => string | null;

// A JSONC comment ends where the text says, never inside a string: a `"https://..."` value is no `//` comment.
export function stripJsonComments(s: string): string {
  let out = '';
  for (let i = 0, n = s.length; i < n;) {
    if (s[i] === '"') { let j = i + 1; while (j < n && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; out += s.slice(i, j + 1); i = j + 1; }
    else if (s[i] === '/' && s[i + 1] === '/') { while (i < n && s[i] !== '\n') i += 1; }
    else if (s[i] === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; }
    else { out += s[i]; i += 1; }
  }
  return out;
}

// JSONC's comments and trailing commas removed OUTSIDE strings. Two string-aware passes, so a `//` or `/*` inside a
// string (`"https://..."`) and a `,}` inside one stay text. A string ends at its closing quote or, unterminated, at
// the line's end (JSON allows no raw newline in one), so a torn string swallows no later line. The result may still not
// parse (a truncated file); the caller then reads the pairs.
export function stripJsonc(text: string): string {
  const stringEnd = (s: string, i: number): number => { let j = i + 1; while (j < s.length && s[j] !== '"' && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1; return Math.min(j + 1, s.length); };
  let bare = '';
  for (let i = 0; i < text.length;) {
    if (text[i] === '"') { const j = stringEnd(text, i); bare += text.slice(i, j); i = j; continue; }
    if (text.startsWith('//', i)) { const j = text.indexOf('\n', i); i = j < 0 ? text.length : j; continue; } // the newline stays
    if (text.startsWith('/*', i)) { const j = text.indexOf('*/', i + 2); bare += ' '; i = j < 0 ? text.length : j + 2; continue; }
    bare += text[i++];
  }
  let out = '';
  for (let i = 0; i < bare.length;) {
    if (bare[i] === '"') { const j = stringEnd(bare, i); out += bare.slice(i, j); i = j; continue; }
    // a comma whose next non-blank character closes an object or array is a trailing comma
    if (bare[i] === ',') {
      let j = i + 1;
      while (j < bare.length && /\s/.test(bare[j] as string)) j++;
      if (bare[j] === '}' || bare[j] === ']') { i++; continue; }
    }
    out += bare[i++];
  }
  return out;
}

// The text the call leaves. An edit is judged on the WHOLE file it leaves: a fragment can cut a setting in half
// (`<TreatWarningsAsErrors>` -> `<TreatWarningsAsErrors Condition="false">` names no closing tag, so neither side read a
// pair - audit 2026-10-08). An old_string the file does not hold falls back to the fragments (`applied: false`), the edit
// Claude Code will refuse anyway. null when the file cannot be read.
export function appliedChange(ti: ToolInput, abs: string): { before: string, after: string, applied: boolean } | null {
  const edits: Edit[] = Array.isArray(ti.edits) ? ti.edits : [{ old_string: ti.old_string, new_string: ti.new_string, replace_all: ti.replace_all }];
  const whole = typeof ti.content === 'string';
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch { return null; }
  let applied: string | null = whole ? (ti.content as string) : text;
  for (const e of whole ? [] : edits) {
    const o = e && typeof e.old_string === 'string' ? e.old_string : '';
    if (!o || !applied.includes(o)) { applied = null; break; }
    const n = e && typeof e.new_string === 'string' ? e.new_string : '';
    applied = e.replace_all ? applied.split(o).join(n) : applied.replace(o, () => n);
  }
  if (applied !== null) return { before: text, after: applied, applied: true };
  return { before: edits.map((e) => (e && e.old_string) || '').join('\n'), after: edits.map((e) => (e && e.new_string) || '').join('\n'), applied: false };
}
// The text every `s` script the command carries leaves of `before` ({ text, applied } - applied counts the scripts), or
// null when one cannot be compiled. The guard switch-off half (SYS-01) reads an in-place edit so.
export function sedApplied(command: string, before: string): { text: string, applied: number } | null {
  const ere = /(?:^|\s)-(?:[a-zA-Z]*[Er][a-zA-Z]*)\b/.test(command) || /\bperl\b/.test(command);
  const toJs = (re: string) => (ere ? re : re.replace(/\\([(){}+?|])|([(){}+?|])/g, (m, esc, bare) => (esc ? esc : `\\${bare}`)));
  const repl = (r: string) => r.replace(/\\(\d)|\\&|&|\$/g, (m, d) => (d ? `$${d}` : m === '\\&' ? '&' : m === '&' ? '$&' : '$$'));
  const addr = '(\\d+|\\$|\\/(?:[^/\\\\]|\\\\.)*\\/)';
  const SCRIPT = new RegExp(`^${addr}?(?:,${addr})?\\s*s([/|#,:@!])((?:(?!\\3)[^\\\\]|\\\\.)*)\\3((?:(?!\\3)[^\\\\]|\\\\.)*)\\3([gip0-9]*)$`);
  const words = (command.match(/'[^']*'|"(?:[^"\\]|\\.)*"|\S+/g) || []).map((w) => w.replace(/^['"]|['"]$/g, ''));
  let text = before;
  let applied = 0;
  for (const w of words) {
    for (const part of w.split(/;\s*/)) {
      const m = SCRIPT.exec(part.trim());
      if (!m) continue;
      let pat;
      let from: number | RegExp | null = null;
      let to: number | RegExp | null = null;
      try {
        pat = new RegExp(toJs(m[4] as string), `${(m[6] as string).includes('g') ? 'g' : ''}${/[iI]/.test(m[6] as string) ? 'i' : ''}`);
        const at = (a: string | undefined) => (a === undefined ? null : /^\d+$/.test(a) ? Number(a) : a === '$' ? Infinity : new RegExp(toJs(a.slice(1, -1))));
        from = at(m[1]); to = at(m[2]);
      } catch { return null; }
      const lines = text.split('\n');
      let inRange = false;
      const hit = (spec: number | RegExp, i: number, line: string) => (typeof spec === 'number' ? (spec === Infinity ? i === lines.length - 1 : i + 1 === spec) : spec.test(line));
      text = lines.map((line, i) => {
        let on;
        if (from === null) on = true;
        else if (to === null) on = hit(from, i, line);
        else { if (!inRange && hit(from, i, line)) { inRange = true; on = true; } else if (inRange) { on = true; if (hit(to, i, line)) inRange = false; } else on = false; }
        return on ? line.replace(pat, repl(m[5] as string)) : line;
      }).join('\n');
      applied += 1;
    }
  }
  return { text, applied };
}

// Both sides as REAL paths: the same file spelled through a symlinked root read as outside (audit 2026-10-08). A file not
// created yet resolves through its deepest existing folder, the rest re-attached: left as spelled, a short 8.3 parent
// (RUNNER~1) or a symlinked one read as outside a root that resolved long (3.6.0 CI).
export const real = (p: string): string => {
  const abs = path.resolve(p);
  const rest: string[] = [];
  for (let dir = abs; ;) {
    try { return path.join(fs.realpathSync.native(dir), ...rest); } catch { /* keep climbing */ }
    const up = path.dirname(dir);
    if (up === dir) return abs;
    rest.unshift(path.basename(dir));
    dir = up;
  }
};
// The key as envOf spells every stack setting: the prefix, then the suffix.
const HOOKS_OFF_SUFFIX = 'HOOKS_OFF';
export const HOOKS_OFF_KEY = `ALFRED_CODE_${HOOKS_OFF_SUFFIX}`;
export const foldCase = (p: unknown): string => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));
// The off-list key as the hooks read it: on win32 the environment is case-insensitive, so `alfred_code_hooks_off` is the
// same variable (review fix pass run B m8) - every spelling is read and their guards united.
export const offListText = (env: Record<string, unknown>): string => Object.keys(env).filter((k) => (process.platform === 'win32' ? k.toUpperCase() === HOOKS_OFF_KEY : k === HOOKS_OFF_KEY))
  .map((k) => (env[k] == null ? '' : String(env[k]))).join(',');
// ---- WHAT A COPY, MOVE, LINK, EXTRACT OR DOWNLOAD LANDS (review fix pass run B M1) ------------------------------------
// Only a target spelled `*.json` was judged, so a switch-off copied INTO a watched folder passed: `cp <f> .claude/`,
// `cp -t .claude <f>`, `cd .claude && cp <f> .`, `mv <f> .claude`, `rsync <dir>/ .claude/`, `ln -sf <f> .claude/`,
// `tar -C .claude -xf x.tar`, and `jq ... f | sponge f` (sponge was no known writer). Now every watched path - each
// settings file settingsAt reads, a managed drop-in, and while the plugin route is live each guarded hook's twin path -
// that a call would land is judged on what lands there: a copy by its source as the verb lays it out (a folder
// destination takes the source's last name, rsync's trailing slash and cp's `/.` its contents, `--parents` its path, a
// glob in the last name expanded, `ln -s` the file its link points at), an extract by the archive's own entry (tar,
// gzipped or not, and zip, read here - `--strip-components` followed, `-j` by last name), a move by its source. When
// the content CANNOT be read - a source the shell computes, a missing file no step of the command writes, an archive
// in another compressor, a link inside an archive, a download - the call asks. A source the command itself writes first
// is judged on what the command carries (carriedState), with whatever is on disk now.
export const ARCHIVE_MAX = 32 * 1024 * 1024;
// A source word as the shell hands it on: [abs, ...] (a glob in its last name expanded, dotfiles only for a pattern
// opening with a dot), or null when the shell computes it.
export function sourcesOf(word: string, resolveWord: Resolver): string[] | null {
  const abs = resolveWord(word);
  if (!abs) return null;
  if (!/[*?[]/.test(word)) return [abs];
  const dir = path.dirname(abs);
  if (/[*?[]/.test(dir)) return null;
  const pat = path.basename(abs);
  const re = new RegExp(`^${pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\\\[!/g, '[^').replace(/\\\[/g, '[')}$`);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const hits = names.filter((n) => (pat.startsWith('.') || !n.startsWith('.')) && re.test(n));
  return hits.length > 256 ? null : hits.map((n) => path.join(dir, n));
}
// An archive's entries as Map(key -> { type: 'file' | 'dir' | 'other', read() }), or null when it cannot be read.
export function archiveBytes(file: string): Buffer | null {
  let st = null;
  try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile() || st.size > ARCHIVE_MAX) return null;
  try { return fs.readFileSync(file); } catch { return null; }
}
// An entry's name as it lands under the destination ('/'-joined, `./` and a leading `/` dropped, `strip` leading parts
// cut), folded like the watched paths; null when the strip leaves nothing.
export function entryKey(name: unknown, strip: number, junk: unknown): string | null {
  let parts = String(name).replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (junk) parts = parts.slice(-1);
  if (strip > 0) { if (parts.length <= strip) return null; parts = parts.slice(strip); }
  return parts.length ? foldCase(parts.join('/')) : null;
}
const EXPAND_ARCHIVE_PARAMS = new Set(['path', 'literalpath', 'pspath', 'lp']);
const EXPAND_VALUE_PARAMS = new Set(['destinationpath']);
// Expand-Archive's words as the unzip argv extractLanded reads: its archive, from -Path / -LiteralPath or else its first
// positional word (learn.microsoft.com, Expand-Archive: [-Path] <String> [[-DestinationPath] <String>]); none when unnamed.
export function expandArchiveAsUnzip(argv: string[]): string[] {
  const positional: string[] = [];
  let archive = null;
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (!word) continue;
    if (!word.startsWith('-')) { positional.push(word); continue; }
    const colon = word.indexOf(':');
    const name = (colon === -1 ? word.slice(1) : word.slice(1, colon)).toLowerCase();
    const inline = colon === -1 ? null : word.slice(colon + 1);
    if (EXPAND_ARCHIVE_PARAMS.has(name)) { archive = inline !== null ? inline : argv[++i] || null; continue; }
    if (EXPAND_VALUE_PARAMS.has(name) && inline === null) i += 1;
  }
  const source = archive !== null ? archive : positional[0];
  return source ? [source] : [];
}
