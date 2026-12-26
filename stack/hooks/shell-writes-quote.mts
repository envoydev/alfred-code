// shell-writes-quote.mts - the lexer's quote, heredoc and expansion helpers, and the word readers (dequote, stringEnd, heredocWord, ...).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import { shellWritesState } from './shell-writes-state.mts';
import type { Heredoc, LexResult, Span } from './shell-writes-constants.mts';
import { lexCore, lexShell, WORD_END } from './shell-writes-lex.mts';
import { escapeAt } from './shell-writes-carried.mts';

// An ANSI-C quote (`$'...'`) opens at a `'` after an odd run of `$` none of which is escaped (`$$'x'` is the PID, then a
// plain quote); inside it a backslash escapes the next character, the closing quote included.
export function ansiQuoteAt(text: string, i: number, escaped: number): boolean {
  let k = i - 1;
  while (k >= 0 && text[k] === '$' && k !== escaped) k--;
  return (i - 1 - k) % 2 === 1;
}
export function ansiCloseFrom(text: string, i: number): number {
  for (let j = i; j < text.length; j++) { if (text[j] === '\\') j++; else if (text[j] === "'") return j; }
  return -1;
}
// The next unescaped backtick after `j`, or the end of the text.
function backtickAfter(text: string, j: number): number {
  let k = text.indexOf('`', j + 1);
  while (k > 0 && text[k - 1] === '\\') k = text.indexOf('`', k + 1);
  return k < 0 ? text.length : k;
}
// Where a construct opened just before `from` ends, read as a string the way bash's parse_matched_pair reads one: `)`
// counts parens and `}` braces, quotes, escapes, backticks and nested `$( )` / `${ }` are skipped whole, and nothing is
// a comment or a heredoc. A `$((` that is no arithmetic is such a string first, so a heredoc in it ends with it (the
// tenth R015 review, 2026-11-05). The index of the closer, or the end of the text (`lim`).
export function stringEnd(text: string, from: number, closer: string, lim = text.length): number {
  const want = [closer];
  const depth = [0];
  for (let j = from; j < lim; j++) {
    const c = text[j];
    const top = want[want.length - 1];
    if (c === '\\') { j++; continue; }
    if (top === '"') {
      if (c === '"') { want.pop(); depth.pop(); } else if (c === '`') j = backtickAfter(text, j);
      else if (c === '$' && (text[j + 1] === '(' || text[j + 1] === '{')) { want.push(text[j + 1] === '(' ? ')' : '}'); depth.push(0); j++; }
      continue;
    }
    if (c === "'") { const e = text.indexOf("'", j + 1); if (e < 0) return lim; j = e; continue; }
    if (c === '"') { want.push('"'); depth.push(0); continue; }
    if (c === '`') { j = backtickAfter(text, j); continue; }
    if (c === '$' && (text[j + 1] === '(' || text[j + 1] === '{')) { want.push(text[j + 1] === '(' ? ')' : '}'); depth.push(0); j++; continue; }
    if (c === (top === ')' ? '(' : '{')) (depth[depth.length - 1] as number)++;
    else if (c === top) {
      if (depth[depth.length - 1]) (depth[depth.length - 1] as number)--;
      else { want.pop(); depth.pop(); if (!want.length) return j; }
    }
  }
  return lim;
}
// The heredoc delimiter WORD at `p`: its text with quotes and backslashes removed, whether any part was quoted, where it
// ends, and its quoted parts (spans). Any shell word is one: `$(x)`, `${E:-EOF}` and a backtick are read whole and kept
// as written. `lim` is where the backtick or string the opener stands in ends. Null when there is none.
export function heredocWord(text: string, p: number, lim = text.length): { delim: string; quoted: boolean; end: number; quotes: Span[] } | null {
  let j = p;
  let delim = '';
  let quoted = false;
  const quotes: Span[] = [];
  while (j < lim && !WORD_END.test(text[j] as string)) {
    const c = text[j];
    if (c === "'" || c === '"') {
      const e = text.indexOf(c, j + 1);
      if (e < 0 || e >= lim) return null;
      delim += text.slice(j + 1, e); quotes.push([j, e + 1]); quoted = true; j = e + 1;
      continue;
    }
    if (c === '\\') { if (j + 1 < lim) delim += text[j + 1]; quoted = true; j += 2; continue; }
    if ((c === '$' && (text[j + 1] === '(' || text[j + 1] === '{')) || c === '`') {
      const e = c === '`' ? backtickAfter(text, j) : stringEnd(text, j + 2, text[j + 1] === '(' ? ')' : '}', lim);
      if (e >= lim) return null;
      delim += text.slice(j, e + 1); j = e + 1;
      continue;
    }
    delim += c; j++;
  }
  return delim && !delim.includes('\n') ? { delim, quoted, end: Math.min(j, lim), quotes } : null;
}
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
// pattern), never a write of its own. The write TARGET may still be quoted - the write rules (-rules) dequote it - only the verb's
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
// `$'...'`'s escapes as bash and zsh read them: the letters, \NNN octal, \xHH, \uHHHH, \UHHHHHHHH, \cX a control character,
// \' \" \? (review 14: `$'\x67\x69\x74' push` and `eval $'gi\x74 push'` ran a push read as no git)
const unescape = (s: unknown): string => {
  const str = String(s);
  let out = '';
  for (let i = 0; i < str.length;) {
    const j = str.indexOf('\\', i);
    if (j < 0) { out += str.slice(i); break; }
    out += str.slice(i, j);
    if (str[j + 1] === 'c' && j + 2 < str.length) { out += String.fromCharCode(str.charCodeAt(j + 2) & 31); i = j + 3; continue; }
    const e = escapeAt(str, j, true);
    if (e.len === 1 && j + 1 < str.length) { // an escape neither knows: bash keeps the backslash, zsh drops it (`$'g\it'`)
      shellWritesState.readingsDiffer = true;
      if (!shellWritesState.bashReading) { i = j + 1; continue; }
    }
    out += e.text;
    i = j + e.len;
  }
  const nul = out.indexOf('\0');
  return nul < 0 ? out : out.slice(0, nul); // a NUL ends the word in every shell (review 15: `$'git\0x' push`)
};
const PLAIN_WORD = /^[^"'\\$]*$/;
// A Windows path written bare on Windows (`C:\Users\x\f.txt`, `\\server\share\f`, `if=C:\x`) is the path the session
// means, never bash's escape of each letter. Read as bash it collapsed to `C:Usersxf.txt`, a relative name, so every
// guard judged an out-of-project write, a `-C` into a sibling repo and a credential read as this project's own file
// (2.1.6 CI: the windows-2025 job red on 30 guard cases; the reader before the one-shell rewrite kept the backslashes).
const WIN_PATH_WORD = /^(?:[\w.-]*=)?(?:[A-Za-z]:\\|\\\\)[^"'$`]*$/;
// The outermost substitutions of the word at [s, e) of a lexed text, as word offsets: a binary search of the lex's
// `allSubs`, so a word nested 4,000 deep costs no lex of its own (the tenth review: each word's re-lex was quadratic).
export function subsIn(lex: LexResult, s: number, e: number): Map<number, number> {
  const a = lex.allSubs;
  const map = new Map();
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
      out += unescape(body);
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
// A sed/perl SCRIPT is not a path: `sed -i '' '/^DIVIDER$/d' <file>` had its address form read as
// an absolute path and denied (replayed: exit 2, while `'s/a/b/'` exit 0 - it is not explicit, so
// it never reached the check). A leading-slash token whose body carries a regex metacharacter and
// which ends in sed command letters is a script; `/abs/path` has no metacharacter and stays a path.
export const SED_SCRIPT = /^\/(?=[^/]*[\^$*+?\[\]\\.])[^/]*\/[a-zA-Z]*$/;
// The narrow form above only recognizes an address carrying a REGEX metacharacter, so a LITERAL
// address (`/ApPermissionGuard/d`), a substitution (`s/a/b/`) and a line address (`1,$d`) were all
// judged as out-of-project PATHS - 3 of 8 cross-write blocks in the audited corpus were sed scripts
// read that way. This form covers them, and it is applied ONLY to the sed/perl route: on the
// rm/chmod route those same tokens really are paths. The trailing command letter set is kept to
// the address commands (`d p q =`) so `/etc/passwd` and `/tmp/file.txt` still read as paths.
// Audit 2026-10-10 C13: a substitution with another delimiter (`s#a#b#g`, `s|a|b|`) and an address's text command
// (`/^Build waves/a\ X`, `3i\ line`, `$a text`) are scripts too - read as paths, they blocked in-project edits as
// cross-project writes (5e550039, 5e550042) and filled COMPACT-STATE with sed scripts (5e550045). The other delimiters
// are the ones scripts use; a `.`, `-` or `_` stays out, so `s.a.b.ts` is still a file.
const SED_ADDR = String.raw`(?:\/(?:[^/\\]|\\.)*\/|\$|\d+)(?:,(?:\/(?:[^/\\]|\\.)*\/|\$|\d+))?`;
export const SED_SCRIPT_ARG = new RegExp(String.raw`^(?:${SED_ADDR}[dpq=]|[sy]([/#|:,@!~+%^;])(?:(?!\1)[^\\]|\\.)*\1(?:(?!\1)[^\\]|\\.)*\1[a-zA-Z0-9]*|(?:${SED_ADDR})?[aic](?:\\|\s)[\s\S]*)$`);

// A `\`-newline continues the command on the next line: joined (to blanks of the same length) before any rule reads
// it, so `cp -r build \` + newline + `<outside>` is one command, as the shell runs it (2.1.6 review M3). An escaped
// backslash before the newline (`\\`) is a real line end.
export const joinContinuations = (command: string): string => command.replace(/(^|[^\\])((?:\\\\)*)\\(\r?\n)/g,
  (_m: string, lead: string, pairs: string, nl: string) => `${lead}${pairs} ${nl.replace(/./gs, ' ')}`);
