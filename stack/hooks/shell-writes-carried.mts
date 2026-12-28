// shell-writes-carried.mts - the small readers the -carried parts share: a glob match, a budget stop and a word spelled back for a shell.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Cmd, Redir, Run, Tok } from './shell-writes-types.mts';
import { runnerQuote, subsIn } from './shell-writes-quote.mts';
// Handed on for shell-writes-find.mts, which reads it here.
export { SHELLS } from './shell-writes-constants.mts';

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
// A word's text with its substitutions taken out: what quotes it as a whole, never a quote inside a substitution
export const outsideSubs = (t: Tok): string => {
  if (!t.lex) return t.raw;
  let out = '';
  let last = 0;
  for (const [off, end] of [...subsIn(t.lex, t.s, t.e)].sort((x, y) => x[0] - y[0])) { out += t.raw.slice(last, off); last = end + 1; }
  return out + t.raw.slice(last);
};
// One of the words a shell splits an expansion into, spelled so a line reads back the same word: it is literal - no tilde,
// variable or quote in it is read again, and `;`, `|` or `&` is text - so a word holding one is quoted; a glob still
// expands on a split word, so `*`, `?` and `[ ]` stay bare
export const fieldWord = (w: string): string => (/^[\w@%+=:,./*?[\]-]+$/.test(w) ? w : runnerQuote(w));
