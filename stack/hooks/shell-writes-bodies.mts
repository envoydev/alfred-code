// shell-writes-bodies.mts - function bodies: where each stands (bodiesOf, bodyLookup) and the words its calls hand it (callWords).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Body, Parsed, Span, Tok } from './shell-writes-types.mts';
import { MAX_TARGETS } from './shell-writes-constants.mts';
import type { BodyCall, Calls, CallWords } from './shell-writes-words-types.mts';
import { BEFORE_KEYWORD, BODY_HEADER, CALL_WORK, NAME_STOP, POSITIONAL, QUOTED } from './shell-writes-words-constants.mts';

// ---- function bodies ---------------------------------------------------------------------------------------------
// A body may never run, run later or run twice. The first reading takes it in place; the 'bodies' reading clips its cds
// and marks its assignments, and scanShell adds what that reading alone names.
export function bodiesOf(command: string, masked: Span[]): Body[] {
  if (!/\)|function|filter/i.test(command)) return [];
  // quoted spans and comments as filler: a brace or a header inside them is text
  let text = '';
  let done = 0;
  for (const [a, b] of [...masked].sort((x, y) => x[0] - y[0])) {
    if (b <= done) continue;
    const from = Math.max(a, done);
    text += command.slice(done, from) + 'q'.repeat(b - from);
    done = b;
  }
  text += command.slice(done);
  const n = text.length;
  const closes = new Map<number, number>();
  const braces: number[] = [];
  const parens: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === '{') braces.push(i);
    else if (c === '(') parens.push(i);
    else if (c === '}' && braces.length) closes.set(braces.pop() as number, i);
    else if (c === ')' && parens.length) closes.set(parens.pop() as number, i);
  }
  const blank = (i: number): number => {
    while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || (text[i] === '\\' && text[i + 1] === '\n'))) i += text[i] === '\\' ? 2 : 1;
    return i;
  };
  // past blanks, newlines and `()` pairs: where a body's opener would stand. The last stretch walked is kept: a run of
  // pairs asks from each of them, and walking it each time was quadratic.
  let walkedFrom = -1;
  let walkedTo = -1;
  const toOpener = (from: number): number => {
    if (walkedFrom >= 0 && from >= walkedFrom && from <= walkedTo) return walkedTo;
    let i = from;
    for (;;) {
      i = blank(i);
      if (text[i] === '\n') { i++; continue; }
      if (text[i] === '(') { const j = blank(i + 1); if (text[j] === ')') { i = j + 1; continue; } }
      walkedFrom = from;
      walkedTo = i;
      return i;
    }
  };
  const bodies: Body[] = [];
  const take = (names: string[], opener: number): boolean => {
    if (text[opener] !== '{' && text[opener] !== '(') return false;
    const close = closes.get(opener);
    bodies.push({ from: opener, to: close === undefined ? n : close, names });
    return true;
  };
  let line = 0; // the next `;` or newline, found once per stretch
  BODY_HEADER.lastIndex = 0;
  for (let m = BODY_HEADER.exec(text); m; m = BODY_HEADER.exec(text)) {
    let i = m.index + m[0].length;
    if (m[0][0] !== '(') {
      if (!BEFORE_KEYWORD.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
      const names: string[] = [];
      for (;;) {
        i = blank(i);
        let j = i;
        while (j < n && !NAME_STOP.includes(text[j] as string)) j++;
        if (j === i) break;
        if (text[i] !== '-') names.push(command.slice(i, j));
        i = j;
      }
      const taken = take(names, toOpener(i));
      // `function d if ...; fi`: no brace to close, so the body is taken to run to the end
      if (!taken && m[0].toLowerCase() === 'function' && names.length) bodies.push({ from: i, to: n, names });
      BODY_HEADER.lastIndex = Math.max(BODY_HEADER.lastIndex, i);
      continue;
    }
    let p = m.index - 1;
    while (p >= 0 && (text[p] === ' ' || text[p] === '\t' || text[p] === '\\' || (text[p] === '\n' && text[p - 1] === '\\'))) p--;
    if (p >= 0 && '$=<>'.includes(text[p] as string)) continue;
    const names: string[] = [];
    while (p >= 0 && !NAME_STOP.includes(text[p] as string) && text[p] !== '\\') {
      let q = p;
      while (q >= 0 && !NAME_STOP.includes(text[q] as string)) q--;
      names.push(command.slice(q + 1, p + 1));
      p = q;
      while (p >= 0 && (text[p] === ' ' || text[p] === '\t')) p--;
    }
    const opener = toOpener(i);
    if (take(names, opener) || !names.length) continue;
    // zsh's bare body (`d() rm "$1"`): to the end of its line or command
    if (line < opener) line = opener;
    while (line < n && text[line] !== ';' && text[line] !== '\n') line++;
    bodies.push({ from: opener, to: line, names });
  }
  return bodies;
}
// The innermost body holding a position, undefined outside every body; each body knows the one around it (`outer`).
export function bodyLookup(bodies: Body[]): (at: number) => Body | undefined {
  const from: number[] = [0];
  const held: (Body | undefined)[] = [undefined];
  const open: Body[] = [];
  const closeTo = (q: number): void => {
    while (open.length && (open[open.length - 1] as Body).to <= q) { const b = open.pop() as Body; from.push(b.to); held.push(open[open.length - 1]); }
  };
  for (const b of [...bodies].sort((x, y) => x.from - y.from)) { closeTo(b.from); b.outer = open[open.length - 1]; b.named = b.names.length ? b : b.outer?.named; open.push(b); from.push(b.from); held.push(b); }
  closeTo(Infinity);
  return (at) => {
    let lo = 0;
    let hi = from.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((from[mid] as number) <= at) lo = mid; else hi = mid - 1; }
    return held[lo];
  };
}
export const splitsUnquoted = (raw: string): boolean => raw.replace(QUOTED, '').includes('$');
// The calls of every defined name that hand it words (a header's own `d` hands none), listed once per command, and each
// word's answer kept: thousands of bodies and thousands of calls stay linear. Past CALL_WORK the rest is unread.
const callCache = new WeakMap<Parsed, Calls>();
function callsOf(P: Parsed): Calls {
  let calls = callCache.get(P);
  if (calls) return calls;
  calls = { byName: new Map(), read: new Map(), names: new Map(), work: 0 };
  for (const b of P.bodies as Body[]) for (const name of b.names) calls.byName.set(name.toLowerCase(), []);
  for (const cmd of P.cmds) for (const c of cmd.cands) if (c.at + 1 < cmd.words.length) calls.byName.get(c.word.toLowerCase())?.push({ s: (cmd.words[c.at] as Tok).s, c, size: cmd.words.length - c.at });
  callCache.set(P, calls);
  return calls;
}
// The words a body's positional parameter can name: one per call of its function, from the calls' own words. A word the
// shell makes (`d $(cat list)`) is handed on as written and judged as the inline form is. Null where `word` holds no
// positional or no body holds it.
export function callWords(P: Parsed, word: string, at: number): CallWords | null {
  const m = P.bodyAt ? POSITIONAL.exec(word) : null;
  if (!m) return null;
  const body = (P.bodyAt as (at: number) => Body | undefined)(at)?.named;
  if (!body) return null;
  const calls = callsOf(P);
  let read = calls.read.get(body);
  if (!read) calls.read.set(body, (read = new Map()));
  let out = read.get(word);
  if (out !== undefined) return out;
  let names = calls.names.get(body);
  if (!names) calls.names.set(body, (names = [...new Set(body.names.map((n) => n.toLowerCase()))]));
  const which = m[1] !== undefined ? (/\d/.test(m[1]) ? Number(m[1]) - 1 : -1) : (m[2] !== undefined ? Number(m[2]) : -1);
  // each word is judged where its call stands: that folder, those values, the loop that feeds it
  const words: CallWords['words'] = [];
  const seen = new Set<string>();
  let cut = false;
  for (const name of names) {
    if (cut || ++calls.work > CALL_WORK) { cut = true; break; }
    for (const { s, c, size } of calls.byName.get(name) as BodyCall[]) {
      // the work is the call's own words and the word each of them is put into
      calls.work += size + (word.length >> 6);
      if (words.length >= MAX_TARGETS || calls.work > CALL_WORK) { cut = true; break; }
      const first = which < 0 ? 0 : which;
      for (let k = first; k < (which < 0 ? c.argv.length : Math.min(which + 1, c.argv.length)); k++) {
        const a = c.argv[k] as string;
        const raw = word.slice(0, m.index) + a + word.slice(m.index + m[0].length);
        // with no cd and no expansion, one spelling is one judgement wherever it is called
        if (!P.cds.length && !a.includes('$')) { if (seen.has(raw)) continue; seen.add(raw); }
        if (words.length < MAX_TARGETS) words.push({ raw, at: s, split: a.includes('$') && splitsUnquoted((c.args[k] as Tok).raw) }); else cut = true;
      }
    }
  }
  out = words.length || cut ? { words, cut } : null;
  read.set(word, out);
  return out;
}
