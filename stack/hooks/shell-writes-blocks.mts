// shell-writes-blocks.mts - the blocks, loops and frames of a parse, and the code a zsh glob qualifier names.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { BlockMaps, Cand, Cmd, LoopHead, Parsed, PFrame, Span, Tok } from './shell-writes-types.mts';
import { BLOCK_CLOSE, BLOCK_OPEN, HEADS_MAX, QUAL_PAIRS } from './shell-writes-constants.mts';
import { dequote } from './shell-writes-quote.mts';

// The commands of `P` with an index in [from, to) that write where a command in `base` writes: in `base` itself or a subshell of
// it, never inside a substitution or a process substitution, whose output is their own (the eleventh review: the commands
// nested in a substitution were read as printing beside it, so `eval "$(echo "$(echo "git push")")"` read the push twice
// over, and a nested `echo '"'` opened a quote over it). A frame's commands are contiguous, so a skipped one is passed whole.
export function levelOf(P: Parsed, base: PFrame | null, from: number, to: number | undefined): Cmd[] {
  const out: Cmd[] = [];
  for (let i = from; to !== undefined && i < to; i++) {
    const c = P.cmds[i] as Cmd;
    let skip: PFrame | null = null;
    for (let f = c.frame; f && f !== base; f = f.parent) if (f.kind !== '(') skip = f;
    if (skip) { if (skip.cmdTo !== undefined) i = Math.max(i, skip.cmdTo - 1); continue; }
    out.push(c);
  }
  return out;
}
// Whether offset `i` of the parsed command stands in a single-quoted (or `$'...'`) span, where nothing expands
export function singleQuoted(P: Parsed, i: number): boolean {
  const sp = P.spans;
  let lo = 0;
  let hi = sp.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if ((sp[m] as Span)[0] <= i) lo = m + 1; else hi = m; }
  const q = sp[lo - 1];
  return !!q && i < q[1] && (P.command[q[0]] === "'" || (P.command[q[0]] === '$' && P.command[q[0] + 1] === "'"));
}
// The code a zsh glob qualifier list runs for each file the glob matches (`*(e:'git push':)`, `*(.oe{...})`, `*(+fn)`): each `e`
// string, dequoted as zsh reads it, and each `+` command name. `u`, `g`, `f` and `P` take a delimited argument, skipped.
export function qualifierCode(q: string): string[] {
  const out: string[] = [];
  const closeOf = (from: number, d: string) => {
    const end = QUAL_PAIRS[d] || d;
    for (let j = from; j < q.length; j++) {
      if (q[j] === '\\') { j++; continue; }
      if (q[j] === end) return j;
      if (q[j] === "'" || q[j] === '"') { const c = q.indexOf((q[j] as string), j + 1); if (c < 0) return -1; j = c; }
    }
    return -1;
  };
  for (let i = 0; i < q.length; i++) {
    const ch = q[i] as string;
    const d = q[i + 1];
    if ('eugfP'.includes(ch) && d !== undefined && !/[\w\s]/.test(d)) {
      const c = closeOf(i + 2, d);
      if (c < 0) break;
      if (ch === 'e') out.push(dequote(q.slice(i + 2, c)));
      i = c;
    } else if (ch === '[') {
      const c = q.indexOf(']', i);
      if (c < 0) break;
      i = c;
    } else if (ch === '+' && d !== undefined && /[A-Za-z_]/.test(d)) {
      const m = /^[A-Za-z_][\w:.-]*/.exec(q.slice(i + 1)) as RegExpExecArray;
      out.push(m[0]);
      i += m[0].length;
    }
  }
  return out.filter((t) => t.trim());
}

// Frames by open and close, each command by where it ends, and each `}`, `done`, `fi` or `esac` by the command that opened
// it in the same frame - once per parse (carriedOf's pipe producers and its loop reading share it)
const BLOCK_MAPS = new WeakMap<Parsed, BlockMaps>();
export function blockMaps(P: Parsed): BlockMaps {
  let maps = BLOCK_MAPS.get(P);
  if (maps) return maps;
  maps = { byOpen: new Map(), byClose: new Map(), endAt: new Map(), opener: new Map() };
  for (const fr of P.frames) { maps.byOpen.set(fr.open, fr); if (fr.close !== undefined) maps.byClose.set(fr.close, fr); }
  const stacks = new Map<PFrame | null, Map<string, Cmd[]>>();
  for (const c of P.cmds) {
    let e = c.words.length ? (c.words[c.words.length - 1] as Tok).e : -1;
    for (const r of c.redirs) if (r.target && r.target.e > e) e = r.target.e;
    if (e >= 0) maps.endAt.set(e, c);
    if (!c.words.length) continue;
    let st = stacks.get(c.frame);
    if (!st) stacks.set(c.frame, (st = new Map()));
    const shut = BLOCK_CLOSE.get((c.words[0] as Tok).raw);
    const opener = shut === undefined ? undefined : st.get(shut)?.pop();
    if (opener) maps.opener.set(c, opener);
    const lead = c.cands && c.cands.length ? (c.cands[c.cands.length - 1] as Cand).at : c.words.length - 1;
    for (let w = 0; w <= lead && w < c.words.length; w++) {
      const o = BLOCK_OPEN.get((c.words[w] as Tok).raw);
      if (!o) continue;
      const opened = st.get(o);
      if (opened) opened.push(c); else st.set(o, [c]);
    }
  }
  BLOCK_MAPS.set(P, maps);
  return maps;
}
// A frame is `outer` or inside it: a set in a subshell or a substitution ends with it
export function frameWithin(inner: PFrame | null, outer: PFrame | null): boolean {
  for (let fr = inner, n = 0; n < 64; fr = fr.parent, n++) { if (fr === outer) return true; if (!fr) return false; }
  return false;
}
// The loops binding each name: name -> Map(head command -> { close: index of its `done`, list: its words, nameAt }), a
// head counted where the parser opens its block (`do for t in ...`, `then for ...`) - once per parse
const LOOP_HEADS = new WeakMap<Parsed, Map<string, Map<Cmd, LoopHead>>>();
export function loopHeadsIn(P: Parsed): Map<string, Map<Cmd, LoopHead>> {
  let heads = LOOP_HEADS.get(P);
  if (heads) return heads;
  heads = new Map();
  for (const [close, open] of blockMaps(P).opener) {
    if ((close.words[0] as Tok).raw !== 'done') continue;
    const w = open.words;
    const lead = open.cands && open.cands.length ? (open.cands[open.cands.length - 1] as Cand).at : w.length - 1;
    let k = 0;
    while (k <= lead && k < w.length && (w[k] as Tok).raw !== 'for' && (w[k] as Tok).raw !== 'select') k++;
    if (k + 2 >= w.length || k > lead || (w[k + 2] as Tok).raw !== 'in') continue;
    const nm = (w[k + 1] as Tok).raw;
    if (!heads.has(nm)) heads.set(nm, new Map());
    const m = heads.get(nm) as Map<Cmd, LoopHead>;
    const h = m.get(open);
    if (!h) m.set(open, { close: close.index, list: w.slice(k + 3), nameAt: (w[k + 1] as Tok).s });
    else if (close.index < h.close) h.close = close.index;
  }
  LOOP_HEADS.set(P, heads);
  return heads;
}
// The loop words `name` holds at `cmd`: its innermost enclosing `for` / `select` binding the name, and each same-name
// loop that opened inside that body before `cmd` - { best, words } (tokens), or null outside any such body
export function loopAt(P: Parsed, name: string, cmd: Cmd | null | undefined): { best: Cmd; words: Tok[] } | null {
  const heads = loopHeadsIn(P).get(name);
  if (!heads || heads.size > HEADS_MAX || !cmd) return null;
  let best: Cmd | null = null;
  for (const [open, h] of heads) if (open.index < cmd.index && cmd.index < h.close && frameWithin(cmd.frame, open.frame) && (!best || open.index > best.index)) best = open;
  if (!best) return null;
  const words = (heads.get(best) as LoopHead).list.slice();
  for (const [open, h] of heads) if (open.index > best.index && open.index < cmd.index) for (const w of h.list) words.push(w);
  return { best, words };
}
