// shell-writes-print.mts - what `echo` and `printf` print, and whether a command's stdout reaches the stream it prints into.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import { shellWritesState } from './shell-writes-state.mts';
import type { Cmd, PrintRead } from './shell-writes-types.mts';
import { PRINT_CAP, PRINTF_PASSES, PRINTF_SPEC, STDERR_FILES, STDOUT_FILES } from './shell-writes-constants.mts';
import { escapeAt, escapesOut } from './shell-writes-escapes.mts';
import { dequote, runnerQuote } from './shell-writes-quote.mts';

// What `echo` and `printf` print, read as the union of bash, dash and zsh so a guard sees what any of them runs. echo
// joins its words with blanks and ends the line (`-n` or `\c` leave it open); its escapes are always read, since dash's
// and zsh's echo read them unasked. printf cycles its format over its arguments until they run out, reading the format's
// escapes as it goes (`\045s` prints `%s`, never a conversion) and the conversions `%s %b %c %q %d %i %u %o %x %X %%` with
// their flags, width and precision; `%q` quotes its argument so a shell reads it back as one word. What the reader does
// not model - a `*` width, a float, an unknown conversion - is `odd`: the text then stays unread, never guessed (the
// eleventh review: `printf 'git\x20push\n' | sh`, `printf '%.3s push\n' gitx | sh` and `echo -e '\x67it push' | sh` each ran a
// push nobody read). `printf -v` prints nothing.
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
  for (let pass = 0; pass < PRINTF_PASSES; pass++) {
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
    if (!used || i >= args.length) return { text: out, odd: false };
    if (out.length > PRINT_CAP) return { text: '', odd: true }; // cycling a long format: not modelled (the twelfth review)
  }
  return { text: out, odd: true }; // arguments are left that this did not print
}
export const echoOut = (words: string[]): string => echoPrint(words).text;
export const printfOut = (words: string[]): string => printfPrint(words).text;
// Where a command's stdout ends up once its own redirects apply, in order: 'out' (its pipe, or the stream it prints into),
// 'err' or 'away'. A print sent to a file, /dev/null or stderr joins no stream a shell reads (the twelfth review: `{ printf
// 'git '; printf status >/dev/null; echo push; } | sh` ran a push read as `git status`).
function stdoutOf(cmd: Cmd, text: string): string {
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
// Does what `cmd` prints join the stream a shell reads? Bash joins every print (`bashReading`), zsh and sh only stdout.
export const reaches = (cmd: Cmd, text: string): boolean => {
  if (stdoutOf(cmd, text) === 'out') return true;
  shellWritesState.readingsDiffer = true;
  return shellWritesState.bashReading;
};
// A print as its command ends it: closed by a newline, unless it is empty.
export const lineEnd = (t: string): string => (!t || t.endsWith('\n') ? t : `${t}\n`);
