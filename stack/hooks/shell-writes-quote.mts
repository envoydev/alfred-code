// shell-writes-quote.mts - heredoc bodies, comments and quoted spans blanked or found, and the word readers (dequote, shellWords, subsIn).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Heredoc, LexResult, Span } from './shell-writes-types.mts';
import { PLAIN_WORD, WIN_PATH_WORD } from './shell-writes-constants.mts';
import { unescapeAnsi } from './shell-writes-escapes.mts';
import { lexCore, lexShell } from './shell-writes-lex.mts';

export function heredocsOf(text: string): Heredoc[] {
  return lexShell(text).docs;
}
export const bodyOf = (text: string, h: Heredoc): string => text.slice(h.bodyStart, h.bodyEnd);
// A heredoc's body as the shell hands it over (no trailing newline), and whether the shell expands nothing in it: a quoted
// or backslashed tag (`<<'EOT'`, `<<"EOT"`, `<<\EOT`). The two guards that judge a body as code read it through these,
// so every opener spelling `heredocsOf` accepts is one spelling to them too (2.1.6 seam review M1).
export const heredocBody = (text: string, h: Heredoc): string => text.slice(h.bodyStart, Math.max(h.bodyStart, h.bodyEnd - 1));
export const heredocVerbatim = (text: string, h: Heredoc): boolean => /[\\'"]/.test(text.slice(h.index + 2, h.openEnd).replace(/^-/, ''));
// The `$( ... )` and backtick substitutions an UNQUOTED heredoc body has the shell expand, as { from, to } spans of each one's
// inner text (a heredoc body holds no quotes, so none is read; `$((` is arithmetic). The guards judge each as a command
// where the body is data: `cat <<EOF > f` / `key: $(cat .env)` / `EOF` reads the file (seam m5).
export function heredocSubstitutions(body: unknown): { from: number; to: number }[] { // lexShell's heredoc mode: one reader of a body's substitutions for every guard
  return lexShell(String(body || ''), true).subs.map((x) => ({ from: x.open + (x.kind === '$(' ? 2 : 1), to: x.close }));
}
// Blank every heredoc body (and its terminator line), keep the length. The opener's own line stays: `cat <<'EOF' >
// ../other/f.txt` carries its redirect THERE, and blanking the whole match let that classic shell write through.
export function blankHeredocs(rawCommand: unknown, known?: Heredoc[]): string {
  const text = String(rawCommand || '');
  const docs = known || heredocsOf(text);
  if (!docs.length) return text;
  const parts = [];
  let cursor = 0;
  for (const h of docs) {
    const from = Math.max(cursor, h.lineEnd);
    if (from > cursor) parts.push(text.slice(cursor, from));
    if (h.end > from) parts.push(text.slice(from, h.end).replace(/[^\n]/g, ' '));
    cursor = Math.max(cursor, h.end);
  }
  parts.push(text.slice(cursor));
  return parts.join('');
}

// A COMMENT is not shell either: bash ignores a word that starts with `#` to the end of its line, so nothing in one can
// write - and an apostrophe in one ('the model's') flipped every quoted span after it (the source-protocol snippet init
// runs, 2026-09-27). Blank each comment lexShell finds, keep the length and every newline.
export function blankComments(command: string): string {
  const spans = lexShell(command, false, false).comments;
  if (!spans.length) return command;
  const parts = [];
  let cursor = 0;
  for (const [from, to] of spans) {
    parts.push(command.slice(cursor, from), command.slice(from, to).replace(/[^\n]/g, ' '));
    cursor = to;
  }
  parts.push(command.slice(cursor));
  return parts.join('');
}

// Quoted spans: a `>` or a verb inside '...' / "..." is text an outer command carries (a commit message, an echo, a grep
// pattern), never a write of its own. The write TARGET may still be quoted - the write rules (shell-writes-rules.mts) dequote it - only the verb's
// own position is checked. A `$( ... )` or a backtick inside a double-quoted span is SHELL again, with its own quoting
// (`"$(grep -o 'Sdk="[^"]*"' f)"` once flipped every span after it - replayed at exit 2, ~112k tokens re-sent): lexShell
// pauses the outer span there and resumes it after the substitution.
export function quotedSpans(command: string): Span[] {
  return lexShell(command, false, false).spans;
}
// Is index `i` inside a quoted span (its quotes excluded)? The spans never overlap - a `$( ... )` pauses the one around
// it - so the last span opening before `i` is the only candidate: a binary search.
export const sortedByStart = (spans: Span[]): Span[] => {
  for (let i = 1; i < spans.length; i++) if ((spans[i] as Span)[0] < (spans[i - 1] as Span)[0]) return spans.slice().sort((x, y) => x[0] - y[0]);
  return spans;
};
export function spanTest(quoted: Span[]): (i: number) => boolean {
  const spans = sortedByStart(quoted);
  return (i: number): boolean => {
    let lo = 0;
    let hi = spans.length - 1;
    let hit = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((spans[mid] as Span)[0] < i) { hit = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return hit >= 0 && i < (spans[hit] as Span)[1];
  };
}
export const unquote = (s: string): string => s.replace(/^["']|["']$/g, '');
export const isVar = (s: string): boolean => /\$\{?[A-Za-z_]/.test(s);
// Split an argument list into SHELL WORDS, joining adjacent quoted and unquoted runs into one
// word before the quotes come off. A regex alternation of quoted-span-or-\S+ split
// `rm -f "$SP"/run*.log` into `"$SP"` and `/run*.log`, and that second fragment reads as an
// absolute path to the filesystem root - a session cleaning its OWN scratch was denied in 3
// bundles, while the identical command fully quoted or fully unquoted passed.
export function shellWords(text: string): string[] {
  const out = [];
  let cur = '';
  let q: string | null = null;
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === q) q = null; else cur += c;
      started = true;
      continue;
    }
    if (c === '"' || c === "'") { q = c; started = true; continue; }
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v') { if (started) { out.push(cur); cur = ''; started = false; } continue; }
    cur += c; started = true;
  }
  if (started) out.push(cur);
  return out;
}
// The outermost substitutions of the word at [s, e) of a lexed text, as word offsets: a binary search of the lex's
// `allSubs`, so a word nested 4,000 deep costs no lex of its own (the tenth review: each word's re-lex was quadratic).
export function subsIn(lex: LexResult, s: number, e: number): Map<number, number> {
  const a = lex.allSubs;
  const map = new Map<number, number>();
  const firstFrom = (lo: number, at: number): number => { let hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if ((a[m] as Span)[0] < at) lo = m + 1; else hi = m; } return lo; };
  for (let k = firstFrom(0, s); k < a.length && (a[k] as Span)[0] < e; k = firstFrom(k + 1, (a[k] as Span)[1] + 1)) map.set((a[k] as Span)[0] - s, Math.min((a[k] as Span)[1], e - 1) - s);
  return map;
}
// One shell word as the shell reads it: quotes removed, a backslash escape outside single quotes resolved (inside
// double quotes only before `$`, a backtick, `"`, `\` or a newline), `$'...'` read with its escapes.
export function dequote(raw: string, platform: string = process.platform, subsHint: Map<number, number> | null = null): string {
  if (PLAIN_WORD.test(raw)) return raw;
  if (platform === 'win32' && WIN_PATH_WORD.test(raw)) return raw;
  // a substitution is kept as written: bash removes no quote inside one (`"echo `echo '`"` hands on `echo `echo '``)
  const subAt = subsHint || (/\$\(|`/.test(raw) ? new Map(lexCore(raw, false).subs.map((x): [number, number] => [x.open, x.close])) : null);
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (subAt && subAt.has(i)) { out += raw.slice(i, (subAt.get(i) as number) + 1); i = subAt.get(i) as number; continue; }
    if (c === '$' && raw[i + 1] === "'") {
      let j = i + 2;
      let body = '';
      for (; j < raw.length && raw[j] !== "'"; j++) { if (raw[j] === '\\' && j + 1 < raw.length) body += raw[j++]; body += raw[j]; }
      out += unescapeAnsi(body);
      i = j;
      continue;
    }
    if (c === "'") {
      const end = raw.indexOf("'", i + 1);
      if (end < 0) { out += raw.slice(i + 1); break; }
      out += raw.slice(i + 1, end);
      i = end;
      continue;
    }
    if (c === '"') {
      for (i++; i < raw.length && raw[i] !== '"'; i++) {
        if (subAt && subAt.has(i)) { out += raw.slice(i, (subAt.get(i) as number) + 1); i = subAt.get(i) as number; continue; }
        if (raw[i] === '\\' && '$`"\\\n'.includes(raw[i + 1] || '')) i++;
        out += raw[i];
      }
      continue;
    }
    if (c === '\\' && i + 1 < raw.length) { out += raw[++i]; continue; }
    out += c;
  }
  return out;
}
// A word in single quotes, as a shell reads it back; and one quoted only where a shell would read it otherwise.
export const singleQuote = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;
export const runnerQuote = (w: string): string => (/^[\w@%+=:,./-]+$/.test(w) ? w : singleQuote(w));
// A `\`-newline continues the command on the next line: joined (to blanks of the same length) before any rule reads
// it, so `cp -r build \` + newline + `<outside>` is one command, as the shell runs it (2.1.6 review M3). An escaped
// backslash before the newline (`\\`) is a real line end.
export const joinContinuations = (command: string): string => command.replace(/(^|[^\\])((?:\\\\)*)\\(\r?\n)/g,
  (_m: string, lead: string, pairs: string, nl: string) => `${lead}${pairs} ${nl.replace(/./gs, ' ')}`);
