// shell-writes-make.mts - make recipes (makefileOf, makeRun) and the block and loop maps the carried-script reader shares.
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import fs from 'node:fs';
import path from 'node:path';
import type { BlockMaps, Cmd, LoopHead, MakefileInfo, MakeRule, Parsed, PFrame, Run, ScriptCwd, Span, UnreadFile } from './shell-writes-constants.mts';
import { dequote, isVar } from './shell-writes-quote.mts';
import { ASSIGN, type Tok } from './shell-writes-walk.mts';
import type { Cand } from './shell-writes-words.mts';
import { exists, normPath } from './shell-writes-carried.mts';

// A Makefile: its rules { targets -> { prereqs, recipe[] } }, its first target, and its simple variables. `include`
// lines are followed (literal paths, 3 deep); a file the budget cannot hold is unread.
function makefileOf(run: Run, file: string, depth = 0): MakefileInfo | null {
  if (run.makefiles.has(file)) return run.makefiles.get(file) as MakefileInfo | null;
  let res: MakefileInfo | null = null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) res = null;
    else if (!run.budget.take(st.size)) res = { unread: true, path: file, why: run.budget.why };
    else {
      const lines = fs.readFileSync(file, 'utf8').replace(/\\\r?\n/g, ' ').split(/\r?\n/);
      const rules = new Map();
      const vars = new Map();
      let first = null;
      let current = null;
      let includesUnread = false;
      for (const line of lines) {
        if (line.startsWith('\t')) { if (current) for (const r of current) r.recipe.push(line.slice(1)); continue; }
        const text = line.replace(/(^|[^\\])#.*$/, '$1');
        if (!text.trim()) continue;
        current = null;
        const inc = /^[ \t]*-?include[ \t]+(.+)$/.exec(text);
        if (inc) {
          for (const f of (inc[1] as string).trim().split(/[ \t]+/)) {
            if (/[$*?[]/.test(f) || depth >= 3) { includesUnread = true; continue; }
            const sub = makefileOf(run, path.resolve(path.dirname(file), f), depth + 1);
            if (!sub || sub.unread) { if (sub && sub.unread) includesUnread = true; continue; }
            for (const [t, r] of sub.rules) if (!rules.has(t)) rules.set(t, r);
            for (const [k, v] of sub.vars) if (!vars.has(k)) vars.set(k, v);
            if (!first) first = sub.first;
          }
          continue;
        }
        const v = /^[ \t]*(?:override[ \t]+|export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*(?:::=|:=|\?=|\+=|!=|=)[ \t]*(.*)$/.exec(text);
        if (v && !/^[^=]*:[^=]/.test(text.slice(0, text.indexOf('=')) + ' ')) { vars.set(v[1], (v[2] as string).trim()); continue; }
        const r = /^([^:=#\t][^:=#]*?)[ \t]*::?(?!=)(.*)$/.exec(text);
        if (!r) continue;
        const semi = (r[2] as string).indexOf(';');
        const prereqs = (semi < 0 ? (r[2] as string) : (r[2] as string).slice(0, semi)).trim().split(/[ \t]+/).filter(Boolean).filter((p) => p !== '|');
        current = [];
        for (const t of (r[1] as string).trim().split(/[ \t]+/)) {
          if (!t) continue;
          const rule = rules.get(t) || { prereqs: [], recipe: [] };
          rule.prereqs.push(...prereqs);
          if (semi >= 0) rule.recipe.push((r[2] as string).slice(semi + 1));
          rules.set(t, rule);
          current.push(rule);
          if (!first && !t.startsWith('.') && !t.includes('%')) first = t;
        }
      }
      res = { rules, vars, first, includesUnread, dir: path.dirname(file), path: file };
    }
  } catch { res = null; }
  run.makefiles.set(file, res);
  return res;
}
const FILE_VALUES: ReadonlyMap<string, string> = new Map(); // no variable given: the file's own values
// The shell text `make` runs: each recipe line in its own subshell, prerequisites first, `$(VAR)` read from the command
// line's `VAR=value` and from the file's simple variables, `$$` a dollar, `$@` / `$<` / `$^` the rule's own names. A
// recipe the two values read apart is given once for each. `make -n` runs nothing.
export function makeRun(run: Run, argv: string[], cwd: string): ScriptCwd[] | UnreadFile {
  let dir = cwd;
  let file = null;
  const goals = [];
  const set = new Map<string, string>(); // `make NAME=value`: the command line's value wins over the file's; the file's is judged too
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k] as string;
    if (a === '-C' || a === '--directory') { const v = argv[++k]; if (v && !isVar(v)) dir = path.resolve(dir, normPath(v)); continue; }
    if (a.startsWith('--directory=')) { dir = path.resolve(dir, normPath(a.slice(12))); continue; }
    if (a.startsWith('-C') && a.length > 2 && !a.startsWith('--')) { dir = path.resolve(dir, normPath(a.slice(2))); continue; }
    if (a === '-f' || a === '--file' || a === '--makefile') { file = argv[++k]; continue; }
    if (/^--(?:file|makefile)=/.test(a)) { file = a.slice(a.indexOf('=') + 1); continue; }
    if (/^-f./.test(a)) { file = a.slice(2); continue; }
    if (/^-[bBdeikLmpqrRsStvw]*n/.test(a) || /^--(?:just-print|dry-run|recon)$/.test(a)) return [];
    if (a === '-I' || a === '-o' || a === '-W' || a === '--include-dir' || a === '--old-file' || a === '--what-if') { k++; continue; }
    if (a === '-j' || a === '-l') { if (/^\d+$/.test(argv[k + 1] || '')) k++; continue; }
    if (a.startsWith('-')) continue;
    if (ASSIGN.test(a)) { const eq = a.indexOf('='); set.set(a.slice(0, eq).replace('+', ''), a.slice(eq + 1)); continue; }
    goals.push(a);
  }
  let mf = null;
  if (file) mf = makefileOf(run, path.resolve(dir, normPath(file)));
  else for (const f of ['GNUmakefile', 'makefile', 'Makefile']) if (exists(run, path.join(dir, f))) { mf = makefileOf(run, path.join(dir, f)); break; }
  if (!mf) return [];
  if (mf.unread) return { unread: true, path: mf.path, why: mf.why };
  if (!goals.length && mf.first) goals.push(mf.first);
  const lines: string[] = [];
  const seen = new Set();
  let missing = false;
  const expand = (text: string, target: string, rule: MakeRule, given: ReadonlyMap<string, string> = set): string => {
    let t = text.replace(/\$\$/g, '\u0000');
    for (let pass = 0; pass < 5 && /\$[({@<^]/.test(t); pass++) {
      t = t.replace(/\$@/g, target).replace(/\$</g, rule.prereqs[0] || '').replace(/\$\^/g, rule.prereqs.join(' '))
        .replace(/\$\(([A-Za-z_][\w.-]*)\)|\$\{([A-Za-z_][\w.-]*)\}/g, (m: string, a: string | undefined, b: string | undefined) => {
          const k = (a || b) as string;
          if (k === 'MAKE' || k === 'MAKE_COMMAND') return 'make';
          if (k === 'CURDIR') return mf.dir;
          if (given.has(k)) return given.get(k) as string;
          return mf.vars.has(k) ? (mf.vars.get(k) as string) : m;
        });
    }
    return t.replace(/\u0000/g, '$');
  };
  const walk = (target: string, d: number): void => {
    if (seen.has(target) || seen.size > 256 || d > 32) return;
    seen.add(target);
    const rule = mf.rules.get(target);
    if (!rule) { if (mf.includesUnread) missing = true; return; }
    for (const p of rule.prereqs) walk(p, d + 1);
    for (const line of rule.recipe) {
      const body = line.replace(/^[ \t@+-]+/, '');
      if (!body.trim()) continue;
      const run = expand(body, target, rule);
      lines.push(`( ${run} )`);
      const own = set.size ? expand(body, target, rule, FILE_VALUES) : run;
      if (own !== run) lines.push(`( ${own} )`);
    }
  };
  for (const g of goals) walk(g, 0);
  if (missing) return { unread: true, path: mf.path, why: 'a target from an include it could not read' };
  return lines.length ? [{ text: lines.join('\n'), cwd: mf.dir }] : [];
}

// The commands of `P` with an index in [from, to) that write where a command in `base` writes: in `base` itself or a subshell of
// it, never inside a substitution or a process substitution, whose output is their own (the eleventh review: the commands
// nested in a substitution were read as printing beside it, so `eval "$(echo "$(echo "git push")")"` read the push twice
// over, and a nested `echo '"'` opened a quote over it). A frame's commands are contiguous, so a skipped one is passed whole.
export function levelOf(P: Parsed, base: PFrame | null, from: number, to: number | undefined): Cmd[] {
  const out: Cmd[] = [];
  for (let i = from; to !== undefined && i < to; i++) {
    const c = P.cmds[i] as Cmd;
    let skip = null;
    for (let f = c.frame; f && f !== base; f = f.parent) if (f.kind !== '(') skip = f;
    if (skip) { if (skip.cmdTo !== undefined) i = Math.max(i, skip.cmdTo - 1); continue; }
    out.push(c);
  }
  return out;
}
// The words that open and close a block whose output is one stream: a group, a loop, an if, a case
const BLOCK_OPEN = new Map([['{', '{'], ['for', 'loop'], ['while', 'loop'], ['until', 'loop'], ['select', 'loop'], ['if', 'if'], ['case', 'case']]);
const BLOCK_CLOSE = new Map([['}', '{'], ['done', 'loop'], ['fi', 'if'], ['esac', 'case']]);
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
const QUAL_PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
export const QUAL_AFTER = /[^\s$<>=|&;()`{]/; // the character a qualifier list opens after: the end of a glob word
// zsh's `${(flags)name}`: the flags run matched once, never backtracked (the twelfth review: 30 s on an open run; the
// thirteenth: a bound of 32 missed a longer run)
export const PARAM_E = /\$\{\((?=([^()$]*))\1\)([A-Za-z_]\w*)/g;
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
// it in the same frame - once per parse (carriedOf's pipe producers, its loop reading and the force-push guard's held
// branches share it)
const BLOCK_MAPS = new WeakMap<Parsed, BlockMaps>();
export function blockMaps(P: Parsed): BlockMaps {
  let maps = BLOCK_MAPS.get(P);
  if (maps) return maps;
  maps = { byOpen: new Map(), byClose: new Map(), endAt: new Map(), opener: new Map() };
  for (const fr of P.frames) { maps.byOpen.set(fr.open, fr); if (fr.close !== undefined) maps.byClose.set(fr.close, fr); }
  const stacks = new Map();
  for (const c of P.cmds) {
    let e = c.words.length ? (c.words[c.words.length - 1] as Tok).e : -1;
    for (const r of c.redirs) if (r.target && r.target.e > e) e = r.target.e;
    if (e >= 0) maps.endAt.set(e, c);
    if (!c.words.length) continue;
    let st = stacks.get(c.frame);
    if (!st) stacks.set(c.frame, (st = new Map()));
    const shut = BLOCK_CLOSE.get((c.words[0] as Tok).raw);
    if (shut && st.has(shut) && st.get(shut).length) maps.opener.set(c, st.get(shut).pop());
    const lead = c.cands && c.cands.length ? (c.cands[c.cands.length - 1] as Cand).at : c.words.length - 1;
    for (let w = 0; w <= lead && w < c.words.length; w++) {
      const o = BLOCK_OPEN.get((c.words[w] as Tok).raw);
      if (o) { if (!st.has(o)) st.set(o, []); st.get(o).push(c); }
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
const HEADS_MAX = 1024;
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
  let best = null;
  for (const [open, h] of heads) if (open.index < cmd.index && cmd.index < h.close && frameWithin(cmd.frame, open.frame) && (!best || open.index > best.index)) best = open;
  if (!best) return null;
  const words = (heads.get(best) as LoopHead).list.slice();
  for (const [open, h] of heads) if (open.index > best.index && open.index < cmd.index) for (const w of h.list) words.push(w);
  return { best, words };
}
