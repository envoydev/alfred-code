// shell-writes-ends.mts - where a quote, a nested string and a heredoc's delimiter word end: the readers the lexer and the word readers share.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Span } from './shell-writes-types.mts';
import { WORD_END } from './shell-writes-constants.mts';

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
