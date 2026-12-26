// shell-writes-escapes.mts - the backslash escapes of echo, printf and `$'...'`, read as text.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import { shellWritesState } from './shell-writes-state.mts';
import type { EscapeRead } from './shell-writes-types.mts';
import { LETTER_ESCAPES } from './shell-writes-constants.mts';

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
export function escapesOut(s: string): { text: string; stop: boolean } {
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
// `$'...'`'s escapes as bash and zsh read them: the letters, \NNN octal, \xHH, \uHHHH, \UHHHHHHHH, \cX a control character,
// \' \" \? (review 14: `$'\x67\x69\x74' push` and `eval $'gi\x74 push'` ran a push read as no git)
export function unescapeAnsi(str: string): string {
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
}
// `$'...'`: bash's and zsh's C-style string, opening at `src[i]`, its escapes read (\c ends it): its text and the index of its closing quote
export function ansiC(src: string, i: number): { text: string; end: number } {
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
}
