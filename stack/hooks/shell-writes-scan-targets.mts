// shell-writes-scan-targets.mts - what a scan does to the targets it found: the caps (capTargets) and the words of a body or an array (withBodyWords).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Parsed, Run, Unread, WriteTarget } from './shell-writes-types.mts';
import { MAX_TARGETS, TOO_MANY_TARGETS } from './shell-writes-constants.mts';
import { shellWords, unquote } from './shell-writes-quote.mts';
import { callWords } from './shell-writes-bodies.mts';
import { arraysOf, MATCH } from './shell-writes-find.mts';
import { ARRAY_WORD } from './shell-writes-words-constants.mts';

// What a scan that asked for `finds` could not take as targets: a mark shell-writes-find.mts left among them, and whatever
// stands past `cap`. Both become unread, which the caller judges. With `once` (one command's targets, which all stand in
// one folder) a path named again is the same judgement and counts once.
export function capTargets(targets: WriteTarget[], cap: number, unread: Unread[], path: string | null, once = false): void {
  const seen = new Set<string>();
  let kept = 0;
  let over = false;
  for (const t of targets) {
    if (t.unread) { unread.push({ at: t.index, why: t.unread, path }); continue; }
    if (once) {
      // `beside` apart: the same word may stand for a backup of one action and for a wrapped move of another
      const key = `${t.verb}\0${t.what}\0${t.covers ? 1 : 0}\0${t.raw}\0${t.beside ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    if (kept < cap) targets[kept++] = t;
    else over = true;
  }
  targets.length = kept;
  if (over) unread.push({ at: 0, why: TOO_MANY_TARGETS, path });
}
// A write a function body makes to its own arguments, or an array's words, is a write to each word they can hold:
// `d() { rm -rf "$@"; }; d <dir>`, `a=(<file>); rm "${a[@]}"`. Each is one more target beside the word as written.
export function withBodyWords(P: Parsed, command: string, targets: WriteTarget[], run: Run, file: string | null): void {
  const arrayed = command.includes('=(') && targets.some((t) => t.raw.includes('$') && ARRAY_WORD.test(unquote(t.raw)));
  if (!arrayed && !P.bodies) return;
  // each array's distinct words in order, read once and only where a target names a variable
  const held = new Map<string, string[]>();
  const long = new Set<string>(); // the arrays not read to their end
  for (const x of arrayed ? arraysOf(command) : []) {
    if (x.words === MATCH) { if (x.long) long.add(x.name); continue; }
    const list = held.get(x.name) || [];
    for (const w of shellWords(x.words)) list.push(w);
    held.set(x.name, list);
  }
  const distinct = new Map<string, string[]>([...held].map(([name, list]) => [name, [...new Set(list)]]));
  const more: WriteTarget[] = [];
  let over = false;
  const add = (t: WriteTarget): void => { if (more.length < MAX_TARGETS) more.push(t); else over = true; };
  const seen = new Set<string>();
  for (const t of targets) {
    if (!t.raw.includes('$')) continue;
    const word = unquote(t.raw);
    const call = callWords(P, word, t.index);
    // a word judged once is not judged again in the same folder; with a cd about, each place is its own
    const once = `${t.verb}\0${t.what}\0${word}\0${P.cds.length || P.bodies ? t.index : ''}`;
    if (seen.has(once)) continue;
    seen.add(once);
    if (call) {
      for (const w of call.words) { if (over) break; add({ ...t, raw: w.raw, index: w.at }); }
      if (call.cut) over = true;
    }
    const a = distinct.size || long.size ? ARRAY_WORD.exec(word) : null;
    const name = a ? a[1] || a[3] : undefined;
    if (name && long.delete(name)) run.unread.push({ at: t.index, why: 'an array past what the guard reads', path: file });
    const words = name ? distinct.get(name) : undefined;
    if (!a || !words) continue;
    if (a[2] !== undefined && /\d/.test(a[2])) { const one = (held.get(name as string) as string[])[Number(a[2])]; if (one !== undefined) add({ ...t, raw: one }); }
    else if (a[1]) for (const raw of words) { if (over) break; add({ ...t, raw }); }
    else add({ ...t, raw: words[0] as string });
  }
  if (over) run.unread.push({ at: 0, why: TOO_MANY_TARGETS, path: file });
  for (const t of more) targets.push(t);
}
