// shell-writes-carried.mts - shell text carried into a shell: what echo and printf print, script files, globs and where stdout ends up.
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import fs, { type Stats } from 'node:fs';
import { scanBudget } from './hook-prelude.mts';
import { shellWritesState } from './shell-writes-state.mts';
import { type Cmd, type EscapeRead, homeDir, nativePath, type PrintRead, type Redir, type Run, type RunOpts, type ScriptRead } from './shell-writes-constants.mts';
import { dequote, subsIn, unquote } from './shell-writes-quote.mts';
import type { Tok } from './shell-writes-walk.mts';
import { runnerQuote } from './shell-writes-scripts.mts';

// ---- shell text carried into a shell: the ONE home (review w24, re-verify N2 / N4, re-verify 2 R2-M5, re-verify 3 R3-m4)
// A LITERAL script handed to a shell runs as shell, and so does a script FILE a shell runs. Each carried script comes
// back as { text, at, end, mapped, cwd, sourced }: `mapped` when the text sits verbatim in the command at `at` (the -c
// form, read raw); otherwise it is derived or read from disk, `at` is the running word's own position and `end` where
// its list element ends. `cwd` is the directory the script runs from (the caller's cwd moved by every cd before it;
// null when no cwd was given or a cd cannot be followed). `sourced` marks a script run in the CURRENT shell (`.`,
// `source`, `eval`), whose cds outlive it. A script the reader CANNOT read is not dropped: it is named in the run's
// `unread` list ({ at, why, path }) and every caller judges it conservatively. The shapes:
//   - `sh -c '<script>'` (bash, zsh, dash, ksh, fish too), long options and `-o <name>` before the `-c`;
//   - `eval '<words>'`, its words joined;
//   - a shell with no -c and no script file, reading stdin: a heredoc, a here-string, `< <file>`, or the stage before
//     its pipe - an `echo`, a `printf` (its format cycled over its arguments, as the builtin does), a `cat <file>` -
//     past any `tee` or bare `cat` stage between them, which pass their input through;
//   - a script FILE: `bash <file>`, `. <file>` / `source <file>`, and a file run by its path (`./fix.sh`) whose first
//     line names a shell or no interpreter at all. A glob names the file it expands to first, as the shell does;
//   - `make [target]` (the target's recipe and those of its prerequisites, each line in a shell of its own, from the
//     Makefile's directory) and `npm run` / `npm test` / `pnpm` / `yarn` / `bun run` (the package.json script, with its
//     `pre` and `post` scripts, from the package's directory) - a script the command names by a name;
//   - a file the same command wrote first - a heredoc into it, an `echo` / `printf` / `cat` redirected to it, a `tee`
//     at the end of a pipe, a `cp` / `mv` / `install` of another script - is read from that text instead.
// A file is read only as a regular text file (a NUL in its first line is a binary the shell will not run; a NUL later
// is dropped, as bash drops it), resolved against a cwd unless its path is absolute. A shell told not to run its
// script (`-n`, `-o noexec`) and `make -n` carry none. What `echo`, `printf` and a `cat` of a heredoc, a here-string or a
// file print is read wherever it reaches a shell: a pipe from a group or a subshell, `/dev/stdin`, `<( )`, a substitution
// that is the whole script word of `-c` or `eval`, `env -S` (the tenth R015 review, 2026-11-05). What `curl` or any
// other program prints does not exist until it runs, so nothing here reads it (`eval "$(ssh-agent -s)"`).
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
// Does a `#!` line run a shell? Its interpreter word, or the word `env` runs past its own flags, names one.
function shebangShell(line: string): boolean {
  const words = line.slice(2).trim().split(/[ \t]+/);
  let k = 0;
  const base = (w: unknown) => String(w || '').slice(String(w || '').lastIndexOf('/') + 1);
  if (base(words[k]) === 'env') { k++; while (k < words.length && (words[k] as string).startsWith('-')) k++; }
  return SHELLS.has(base(words[k]));
}
export const normPath = (t: unknown): string => {
  const s = String(t);
  const c = s[0];
  if (c !== '~' && c !== '"' && c !== "'" && s[s.length - 1] !== '"' && s[s.length - 1] !== "'" && process.platform !== 'win32') return s;
  return nativePath(unquote(s).replace(/^~(?=\/|$)/, homeDir()));
};
export const GLOB_CHARS = /[*?[]/;
// Wildcard match of one path segment, two pointers - never a regex built from the pattern (a pattern of stars is the
// nested-quantifier shape this file removes). `*` and `?` never match a leading dot, `[...]` a class with ranges.
export function globMatch(pat: string, name: string): boolean {
  if (name.startsWith('.') && !pat.startsWith('.')) return false;
  let p = 0;
  let s = 0;
  let star = -1;
  let mark = 0;
  const cls = (at: number, ch: string): [boolean, number] => { // returns [matched, next index] for a class at pat[at] === '['
    let i = at + 1;
    const neg = pat[i] === '!' || pat[i] === '^';
    if (neg) i++;
    let hit = false;
    let first = true;
    for (; i < pat.length && (first || pat[i] !== ']'); i++, first = false) {
      if (pat[i + 1] === '-' && pat[i + 2] && pat[i + 2] !== ']') { if (ch >= (pat[i] as string) && ch <= (pat[i + 2] as string)) hit = true; i += 2; } else if (pat[i] === ch) hit = true;
    }
    return i < pat.length ? [hit !== neg, i + 1] : [pat[at] === ch, at + 1];
  };
  while (s < name.length) {
    if (p < pat.length && pat[p] === '*') { star = p++; mark = s; continue; }
    if (p < pat.length && pat[p] === '?') { p++; s++; continue; }
    if (p < pat.length && pat[p] === '[') { const [ok, next] = cls(p, (name[s] as string)); if (ok) { p = next; s++; continue; } }
    else if (p < pat.length && (pat[p] === '\\' ? pat[p + 1] === name[s] : pat[p] === name[s])) { p += pat[p] === '\\' ? 2 : 1; s++; continue; }
    if (star < 0) return false;
    p = star + 1;
    s = ++mark;
  }
  while (p < pat.length && pat[p] === '*') p++;
  return p === pat.length;
}

// Every pass over a parse's commands asks the budget each 1024 commands; past it, the commands from there on are
// unread (true when it stopped the pass).
const cmdAt = (cmd: Cmd): number => (cmd.words.length ? (cmd.words[0] as Tok).s : (cmd.redirs.length ? (cmd.redirs[0] as Redir).at : 0));
export function lateHere(run: Run, k: number, cmd: Cmd, where?: string | null): boolean {
  if ((k & 1023) !== 1023 || !run.budget.over()) return false;
  run.unread.push({ at: cmdAt(cmd), why: run.budget.why, path: where || null });
  return true;
}
// One scan RUN: the budget, the unread list, and the caches every nested scan and alias pass shares.
export function newRun(opts: RunOpts = {}): Run {
  return {
    budget: opts.budget || scanBudget(),
    unread: [],
    listing: new Map(),
    stats: new Map(),
    files: new Map(),
    aliasTables: new Map(),
    spawns: 0,
    packages: new Map(),
    makefiles: new Map(),
    real: new Map(),
    aliasAdded: 0,
  };
}
export const listDir = (run: Run, dir: string): Set<string> | null => {
  if (run.listing.has(dir)) return run.listing.get(dir) as Set<string> | null;
  let names: Set<string> | null = null;
  try { names = new Set(fs.readdirSync(dir)); } catch { names = null; }
  run.listing.set(dir, names);
  return names;
};
// A path's stat, once per run (null when it is not there) - a stat that does not throw, since a script naming
// thousands of paths that do not exist made each miss an exception, and listing a directory to answer it read the
// whole OS temp directory once per scan.
export const statOf = (run: Run, p: string): Stats | null => {
  if (run.stats.has(p)) return run.stats.get(p) as Stats | null;
  let st: Stats | null = null;
  try { st = fs.statSync(p, { throwIfNoEntry: false }) || null; } catch { st = null; }
  run.stats.set(p, st);
  return st;
};
export const exists = (run: Run, p: string): boolean => !!statOf(run, p);
export const isDir = (run: Run, p: string): boolean => { const st = statOf(run, p); return !!st && st.isDirectory(); };
// A file a shell would run: a regular text file, read whole under the scan budget. Run by its path, only one whose
// first line names a shell, or no interpreter at all (the calling shell runs it then). Returns { text }, { unread, path,
// why } or null (not a script: missing, a directory, a binary, another interpreter).
const SCRIPT_CHUNK = 64 * 1024;
export function readScript(run: Run, abs: string, direct?: boolean): ScriptRead | null {
  const key = `${direct ? 'x' : 'r'}${abs}`;
  if (run.files.has(key)) return run.files.get(key) as ScriptRead | null;
  let res: ScriptRead | null = null;
  let fd: number | undefined;
  try {
    const st = statOf(run, abs);
    if (st) {
      if (st.isFile()) {
        fd = fs.openSync(abs, 'r');
        const head = Buffer.alloc(Math.min(st.size, 4096));
        fs.readSync(fd, head, 0, head.length, 0);
        const nl = head.indexOf(10);
        const firstLine = head.subarray(0, nl < 0 ? head.length : nl);
        if (!firstLine.includes(0)) {
          const first = firstLine.toString('utf8');
          if (!(direct && first.startsWith('#!') && !shebangShell(first))) {
            // Read to the first NUL byte and charge what was read, once: a self-extracting installer is a shell head and
            // a binary payload, and the payload is no script text (2.1.6 re-verify 4 R4-m2).
            const chunks: Buffer[] = [];
            let over = false;
            for (let pos = 0; ; pos += SCRIPT_CHUNK) {
              const b = Buffer.alloc(SCRIPT_CHUNK);
              const n = fs.readSync(fd, b, 0, SCRIPT_CHUNK, pos);
              if (n <= 0) break;
              const nul = b.subarray(0, n).indexOf(0);
              const used = nul < 0 ? n : nul;
              if (!run.budget.take(used)) { over = true; break; }
              chunks.push(b.subarray(0, used));
              if (nul >= 0) break;
            }
            res = over ? { unread: true, path: abs, why: run.budget.why } : { text: Buffer.concat(chunks).toString('utf8') };
          }
        }
      }
    }
  } catch { res = null; } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ }
  }
  run.files.set(key, res);
  return res;
}
// What `echo` and `printf` print, read as the union of bash, dash and zsh so a guard sees what any of them runs. echo
// joins its words with blanks and ends the line (`-n` or `\c` leave it open); its escapes are always read, since dash's
// and zsh's echo read them unasked. printf cycles its format over its arguments until they run out, reading the format's
// escapes as it goes (`\045s` prints `%s`, never a conversion) and the conversions `%s %b %c %q %d %i %u %o %x %X %%` with
// their flags, width and precision; `%q` quotes its argument so a shell reads it back as one word. What the reader does
// not model - a `*` width, a float, an unknown conversion - is `odd`: the text then stays unread, never guessed (the
// eleventh review: `printf 'git\x20push\n' | sh`, `printf '%.3s push\n' gitx | sh` and `echo -e '\x67it push' | sh` each ran a
// push nobody read). `printf -v` prints nothing.
const LETTER_ESCAPES: Record<string, string> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\' };
// The escape at `s[i]`, a backslash: { text, len, stop }. `fmt` reads printf's format (`\NNN`, `\"`, `\'`, `\?`), else echo's
// and `%b`'s (`\0NNN` and `\NNN`). `\c` ends the output in both - zsh's printf ends at one in its format, where bash and dash
// print it (the twelfth review). Any other backslash prints as written.
export function escapeAt(s: string, i: number, fmt: boolean): EscapeRead {
  const d = s[i + 1];
  if (d === undefined) return { text: '\\', len: 1 };
  if (d === 'c') return { text: '', len: 2, stop: true };
  if (Object.prototype.hasOwnProperty.call(LETTER_ESCAPES, d)) return { text: LETTER_ESCAPES[d] as string, len: 2 };
  if (fmt && (d === '"' || d === "'" || d === '?')) return { text: d, len: 2 };
  const rest = s.slice(i + 1, i + 10);
  let m: RegExpExecArray | null = fmt ? null : /^0([0-7]{0,3})/.exec(rest);
  if (m) return { text: String.fromCharCode(parseInt(m[1] || '0', 8) & 255), len: 1 + m[0].length };
  if ((m = /^[0-7]{1,3}/.exec(rest))) return { text: String.fromCharCode(parseInt(m[0], 8) & 255), len: 1 + m[0].length };
  if ((m = /^x([0-9A-Fa-f]{1,2})/.exec(rest))) return { text: String.fromCharCode(parseInt((m[1] as string), 16)), len: 1 + m[0].length };
  if ((m = /^u([0-9A-Fa-f]{1,4})/.exec(rest) || /^U([0-9A-Fa-f]{1,8})/.exec(rest)) && parseInt((m[1] as string), 16) <= 0x10ffff) {
    return { text: String.fromCodePoint(parseInt((m[1] as string), 16)), len: 1 + m[0].length };
  }
  return { text: '\\', len: 1 };
}
function escapesOut(s: string): { text: string; stop: boolean } {
  let out = '';
  for (let i = 0; i < s.length;) {
    const j = s.indexOf('\\', i);
    if (j < 0) { out += s.slice(i); break; }
    out += s.slice(i, j);
    const e = escapeAt(s, j, false);
    if (e.stop) return { text: out, stop: true };
    out += e.text;
    i = j + e.len;
  }
  return { text: out, stop: false };
}
export function echoPrint(words: string[]): PrintRead {
  const w = words.slice();
  let line = true;
  let mode: string | null = null;
  while (w.length && /^-[neE]+$/.test(w[0] as string)) { for (const ch of (w[0] as string).slice(1)) { if (ch === 'n') line = false; else mode = ch; } w.shift(); }
  const said = w.join(' ');
  const r = escapesOut(said);
  const read = r.text + (line && !r.stop ? '\n' : '');
  const bash = mode === 'e' ? read : said + (line ? '\n' : '');
  if (bash !== read) shellWritesState.readingsDiffer = true;
  return { text: shellWritesState.bashReading ? bash : read, odd: false };
}
// A printf number: a leading quote is the next character's code, else C's decimal, octal and hex forms; null for any other
function printfNumber(a: string): number | null {
  if (a === '') return 0;
  if (a[0] === "'" || a[0] === '"') return a.length > 1 ? a.codePointAt(1) as number : 0;
  if (/^[+-]?0[xX][0-9A-Fa-f]+$/.test(a)) return parseInt(a, 16);
  if (/^[+-]?0[0-7]*$/.test(a)) return parseInt(a, 8);
  if (/^[+-]?\d+$/.test(a)) return parseInt(a, 10);
  return null;
}
const PRINT_CAP = 1 << 20;
const PRINTF_SPEC = /%([-+ #0]*)(\*|\d*)(?:\.(\*|\d*))?([A-Za-z%])/y;
export function printfPrint(words: string[]): PrintRead {
  const w = words.slice();
  if (w[0] === '--') w.shift();
  if (!w.length || w[0] === '-v') return { text: '', odd: false };
  const format = w[0] as string;
  const args = w.slice(1);
  const pad = (t: string, flags: string, width: string): string => {
    const n = Number(width) || 0;
    if (t.length >= n) return t;
    return flags.includes('-') ? t + ' '.repeat(n - t.length) : ' '.repeat(n - t.length) + t;
  };
  const cut = (t: string, prec: string | undefined): string => (prec === undefined ? t : t.slice(0, Number(prec) || 0));
  let out = '';
  let i = 0;
  for (let pass = 0; pass < 1000; pass++) {
    let used = false;
    for (let k = 0; k < format.length;) {
      const ch = format[k];
      if (ch === '\\') {
        const e = escapeAt(format, k, true);
        if (e.stop && shellWritesState.bashReading) { out += '\\c'; k += e.len; continue; } // bash, sh and dash print it and go on
        if (e.stop) { shellWritesState.readingsDiffer = true; return { text: out, odd: false }; }
        out += e.text;
        k += e.len;
        continue;
      }
      if (ch !== '%') { const j = format.slice(k).search(/[\\%]/); const end = j < 0 ? format.length : k + j; out += format.slice(k, end); k = end; continue; }
      PRINTF_SPEC.lastIndex = k;
      const m = PRINTF_SPEC.exec(format);
      if (!m) return { text: out, odd: true };
      k = PRINTF_SPEC.lastIndex;
      const [, flags = '', width = '', prec, conv = ''] = m;
      if (conv === '%') { out += '%'; continue; }
      if (width === '*' || prec === '*') return { text: out, odd: true };
      used = true;
      const a = i < args.length ? args[i++] as string : '';
      if (conv === 's') out += pad(cut(a, prec), flags, width);
      else if (conv === 'q') out += pad(runnerQuote(a), flags, width);
      else if (conv === 'b') {
        const r = escapesOut(a);
        out += pad(cut(r.text, prec), flags, width);
        if (r.stop) return { text: out, odd: false };
      } else if (conv === 'c') out += pad(a ? String.fromCodePoint(a.codePointAt(0) as number) : '', flags, width);
      else if ('diouxX'.includes(conv)) {
        const n = printfNumber(a);
        if (n === null || flags.includes('#') || (n < 0 && 'ouxX'.includes(conv))) return { text: out, odd: true };
        let digits = Math.abs(n).toString(conv === 'o' ? 8 : conv === 'x' || conv === 'X' ? 16 : 10);
        if (conv === 'X') digits = digits.toUpperCase();
        if (prec !== undefined) digits = digits.padStart(Number(prec) || 0, '0');
        const sign = n < 0 ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
        const n0 = Number(width) || 0;
        if (flags.includes('0') && !flags.includes('-') && prec === undefined) digits = digits.padStart(n0 - sign.length, '0');
        out += pad(sign + digits, flags, width);
      } else return { text: out, odd: true };
    }
    if (!used || i >= args.length) break;
    if (out.length > PRINT_CAP) return { text: '', odd: true }; // cycling a long format: not modelled (the twelfth review)
  }
  return { text: out, odd: false };
}
// Where a command's stdout ends up once its own redirects apply, in order: 'out' (its pipe, or the stream it prints into),
// 'err' or 'away'. A print sent to a file, /dev/null or stderr joins no stream a shell reads (the twelfth review: `{ printf
// 'git '; printf status >/dev/null; echo push; } | sh` ran a push read as `git status`).
const STDOUT_FILES = new Set(['/dev/stdout', '/dev/fd/1', '/proc/self/fd/1']);
const STDERR_FILES = new Set(['/dev/stderr', '/dev/fd/2', '/proc/self/fd/2']);
export function stdoutOf(cmd: Cmd, text: string): string {
  let fd1 = 'out';
  let fd2 = 'err';
  for (const r of cmd.redirs || []) {
    if (!r.target || !/^(?:>|>>|>\||>&|&>|&>>)$/.test(r.op)) continue;
    const t = dequote(r.target.raw);
    const to = STDOUT_FILES.has(t) ? fd1 : STDERR_FILES.has(t) ? fd2 : 'away';
    if (r.op === '&>' || r.op === '&>>') { fd1 = to; fd2 = to; continue; }
    let j = r.at;
    while (j > 0 && (text[j - 1] as string) >= '0' && (text[j - 1] as string) <= '9') j--;
    const fd = j < r.at && (j === 0 || /[\s;&|()]/.test(text[j - 1] as string)) ? text.slice(j, r.at) : null;
    let v = to;
    if (r.op === '>&') {
      if (/^\d+$/.test(t) || t === '-') v = t === '1' ? fd1 : t === '2' ? fd2 : 'away';
      else if (fd === null) { fd1 = to; fd2 = to; continue; } // bash's `>&file`: both
    }
    if ((fd || '1') === '1') fd1 = v;
    else if (fd === '2') fd2 = v;
  }
  return fd1;
}
export const echoOut = (words: string[]) => echoPrint(words).text;
export const printfOut = (words: string[]) => printfPrint(words).text;
// carriedOf's own constants and helpers that use nothing of the function (R7 of the file-splits plan), at module scope so a lift can reach them
export const NAME_WORD = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))$/;
// A word's text with its substitutions taken out: what quotes it as a whole, never a quote inside a substitution
export const outsideSubs = (t: Tok) => {
  if (!t.lex) return t.raw;
  let out = '';
  let last = 0;
  for (const [off, end] of [...subsIn(t.lex, t.s, t.e)].sort((x, y) => x[0] - y[0])) { out += t.raw.slice(last, off); last = end + 1; }
  return out + t.raw.slice(last);
};
// The words a shell splits an expansion into, as a line that reads back the same words: each is literal - no tilde,
// variable or quote in it is read again, and `;`, `|` or `&` is text - so any word holding one is quoted; a glob still
// expands on a split word, so `*`, `?` and `[ ]` stay bare
export const literalWords = (text: unknown) => String(text).split(/[ \t\n]+/).filter(Boolean).map((w) => (/^[\w@%+=:,./*?[\]-]+$/.test(w) ? w : runnerQuote(w))).join(' ');
export const reaches = (k: Cmd, text: string) => {
  if (stdoutOf(k, text) === 'out') return true;
  shellWritesState.readingsDiffer = true;
  return shellWritesState.bashReading;
};
export const PRINT_DEPTH = 8;
export const lineEnd = (t: string) => (!t || t.endsWith('\n') ? t : `${t}\n`);
export const LIST_MAX = 1024;
export const ASSIGNING = new Set(['read', 'readarray', 'mapfile', 'getopts', 'declare', 'typeset', 'local', 'export', 'readonly', 'unset', 'let', 'vared', 'coproc', 'zparseopts', 'zstyle', 'zformat', 'strftime', 'sysread', 'getln', 'zregexparse', 'pcre_match']);
export const SOURCING = new Set(['eval', 'source', '.']);
export const fieldWord = (w: string) => (/^[\w@%+=:,./*?[\]-]+$/.test(w) ? w : runnerQuote(w));
// `$'...'`: bash's and zsh's C-style string, its escapes read (\c ends it)
export const ansiC = (src: string, i: number) => {
  let j = i + 2;
  while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1;
  let text = '';
  for (let k = i + 2; k < Math.min(j, src.length);) {
    if (src[k] !== '\\') { text += src[k]; k++; continue; }
    const e = escapeAt(src, k, true);
    if (e.stop) break;
    text += e.text;
    k += e.len;
  }
  return { text, end: j };
};
export const DEEP_WHY = 'output printed through substitutions nested too deep to read, or inside a parameter expansion whose value decides where it lands';
export const ODD_WHY = 'a printf conversion the reader does not model (a * width, a float or an unknown one), printing text a shell then runs';
export const STDIN_FILE = /^\/(?:dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/;
