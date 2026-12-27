// history-find-match.mts - how `history.js find` reads its words and ranks what it found. Pure: texts in. The words are data:
// they are looked up with indexOf, never put into a regular expression. Part of the history engine (HOOK_ENGINES).

import { FIND_ROWS, FIND_TERMS_MAX, STOP_WORDS } from './history-constants.mts';

// A word: letters and digits in any script, with an apostrophe between letters kept inside it.
const WORD = /[\p{L}\p{N}\p{M}]+(?:'[\p{L}\p{M}]+)*/gu;
const WORD_END = /[\p{L}\p{N}\p{M}]$/u;

export const fold = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[’ʼ]/g, "'");

export function terms(words: string[]): string[] {
  const found = (fold(words.join(' ')).match(WORD) || []).map((word) => word.replace(/'s$/, ''));
  return [...new Set(found.filter((word) => [...word].length > 1 && !STOP_WORDS.has(word)))].slice(0, FIND_TERMS_MAX);
}

// Whether a folded text holds a word that is the term or starts with it.
export function holds(text: string, term: string): boolean {
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    if (at === 0 || !WORD_END.test(text.slice(Math.max(0, at - 2), at))) return true;
  }
  return false;
}

// The label that holds the most of the terms, the first one on a tie; count 0 when none holds any.
export function best(labels: string[], wanted: string[]): { label: string, count: number } {
  let top = { label: '', count: 0 };
  for (const label of labels) {
    const folded = fold(label);
    const count = wanted.filter((term) => holds(folded, term)).length;
    if (count > top.count) top = { label, count };
  }
  return top;
}

// A label longer than `cap`, cut so that its first matching word shows.
export function around(label: string, wanted: string[], cap: number): string {
  if (label.length <= cap) return label;
  const folded = fold(label);
  const at = Math.min(...wanted.filter((term) => holds(folded, term)).map((term) => folded.indexOf(term)));
  return Number.isFinite(at) ? label.slice(Math.max(0, at - Math.floor(cap / 2))) : label;
}

// One thing found: `words` the terms it holds anywhere, `titled` the terms in its best title or heading (or its path).
// `name` is the saved path or session, and `shown` makes the row's text: both are masked only for a row that is printed.
export interface Hit { name: string, shown: () => string, words: number, titled: number, time: number }

// The best first: more of the words, then more of them in a title or heading, then newer.
export function ranked(hits: Hit[]): Hit[] {
  return [...hits].sort((a, b) => b.words - a.words || b.titled - a.titled || b.time - a.time || (a.name < b.name ? -1 : 1)).slice(0, FIND_ROWS);
}
