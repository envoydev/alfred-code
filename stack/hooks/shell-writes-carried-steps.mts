// shell-writes-carried-steps.mts - the readers carriedOf is built of: bound words, script files, pipes, `set` lists, arrays and loops; each takes the call's context first.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import path from 'node:path';
import type { AssignEvent, Carried, Cmd, ElementsRead, Fetched, LoopHead, Redir, SetEntry, Tok } from './shell-writes-types.mts';
import { ASSIGNING, DEEP_WHY, GLOB_CHARS, LIST_MAX, NAME_WORD, ODD_WHY, SOURCING } from './shell-writes-constants.mts';
import { dequote, isVar } from './shell-writes-quote.mts';
import { parseShell } from './shell-writes-walk.mts';
import { fieldWord, globMatch } from './shell-writes-carried.mts';
import { listDir, normPath, readScript } from './shell-writes-effects.mts';
import { echoPrint, printfPrint } from './shell-writes-print.mts';
import { blockMaps, levelOf, loopAt, loopHeadsIn } from './shell-writes-blocks.mts';
import { shellVars } from './shell-writes-vars.mts';
import { gitWord } from './shell-writes-git.mts';
import type { CarriedContext } from './shell-writes-carried-context.mts';

// Names a place the reader stopped at; `force` marks it unread whatever its text names.
export const unread = (ctx: CarriedContext, at: number, why: string, path?: string | null, force?: boolean): void => { ctx.run.unread.push({ at, why, path: path || null, ...(force ? { force: true } : {}) }); };
// A shell-run string that is one `$NAME` / `${NAME}` the same command bound to a LITERAL before the use is carried as
// that literal - the newest assignment, `shellVars` `literalOf` (final review 2026-10-30, FC: `C='rm -rf ~'; bash -c
// "$C"` passed the rm guard, and so did `sh -c`, `eval` and the runner's line). The word is bare or double-quoted, so the
// calling shell expands it; a bare one is read whole, which errs toward judging. A name bound to a substitution, or
// never bound, stays out of model. Such a text is marked `bound`: it maps to no span of the command.
export const boundText = (ctx: CarriedContext, word: unknown, at: number): string | null => {
  const m = NAME_WORD.exec(String(word));
  if (!m) return null;
  if (!ctx.vars) ctx.vars = shellVars(ctx.P, {});
  return ctx.vars.literalOf((m[1] || m[2]) as string, at);
};
export const boundTok = (ctx: CarriedContext, t: Tok | null | undefined): string | null => {
  if (!t || t.raw[0] === "'") return null;
  const inner = t.raw[0] === '"' ? (t.raw.length > 1 && t.raw.endsWith('"') ? t.raw.slice(1, -1) : null) : t.raw;
  return inner === null ? null : boundText(ctx, inner, t.s);
};
// A script file named by `word` (its token `tok`, for a glob) at `at`: { text, cwd } | null, noting an unread one.
export const fromFile = (ctx: CarriedContext, word: string | null | undefined, at: number, direct?: boolean, tok?: Tok): Fetched | null => {
  if (!ctx.files || !word) return null;
  const base = ctx.anchor(at);
  let p = normPath(word);
  if (isVar(p) || (!path.isAbsolute(p) && base === null)) return null;
  let abs = path.resolve(base || '/', p);
  if (tok && GLOB_CHARS.test(word) && !/['"\\]/.test(tok.raw)) {
    const dir = path.dirname(abs);
    if (GLOB_CHARS.test(path.relative(base || '/', dir)) || GLOB_CHARS.test(dir)) { unread(ctx, at, 'a glob in a directory name', abs); return null; }
    const names = [...(listDir(ctx.run, dir) || [])].filter((e) => globMatch(path.basename(abs), e)).sort();
    if (!names.length) return null; // no match: the shell passes the pattern as written, and no such file runs
    abs = path.join(dir, (names[0] as string));
  }
  const w = ctx.written.get(abs);
  if (w && w.at < at) return { text: w.text, cwd: base, path: abs };
  const r = readScript(ctx.run, abs, direct);
  if (r && r.unread) { unread(ctx, at, r.why, r.path); return null; }
  return r && { text: r.text, cwd: base, path: abs };
};
export const push = (ctx: CarriedContext, s: Carried): void => { if (typeof s.text === 'string' && s.text.trim()) ctx.out.push(s); };
const blankAt = (ctx: CarriedContext, k: number) => ctx.P.command[k] === ' ' || ctx.P.command[k] === '\t';
// The `|` (or `|&`) that feeds the command at `pos`, through the `(` / `{` it stands first in: -1 for none
const pipeBefore = (ctx: CarriedContext, pos: number) => {
  let k = pos - 1;
  for (;;) {
    while (k >= 0 && blankAt(ctx, k)) k--;
    if (k >= 0 && (ctx.P.command[k] === '(' || (ctx.P.command[k] === '{' && (k === 0 || blankAt(ctx, k - 1) || ctx.P.command[k - 1] === '|')))) { k--; continue; }
    break;
  }
  if (k >= 1 && ctx.P.command[k] === '&' && ctx.P.command[k - 1] === '|') k--;
  return k >= 0 && ctx.P.command[k] === '|' && ctx.P.command[k - 1] !== '|' ? k : -1;
};
// ... or that feeds a subshell it runs in (`printf x | (cd d && sh)`)
export const feedOf = (ctx: CarriedContext, cmd: Cmd): number => {
  if (!cmd.words.length) return -1;
  let p = pipeBefore(ctx, (cmd.words[0] as Tok).s);
  for (let fr = cmd.frame, n = 0; p < 0 && fr && n < 8; fr = fr.parent, n++) if (fr.kind === '(') p = pipeBefore(ctx, fr.open);
  return p;
};
// Lookups built once, so a pipe, a block or a process substitution costs no walk of the whole command (the eleventh
// review: `{ echo a; } | sh;` repeated ran near 10 s at 400,000 characters): frames by open and close, each command by
// where it ends, and each `}`, `done`, `fi` or `esac` by the command that opened it in the same frame - an opener counted among a
// command's words up to its last command word (`{ echo`, `if true`, `do for b`), never in its arguments
const mapsOf = (ctx: CarriedContext) => blockMaps(ctx.P);
// The commands that write into the pipe at `p`, at its level: a subshell, a group, a loop, an if or a case closing right
// before it - a redirect after it too (the eleventh review: `{ echo git push; } 2>/dev/null | sh` and `for ...; done | sh`
// were read as feeding nothing) - else the one command ending there
export const producersAt = (ctx: CarriedContext, p: number): Cmd[] => {
  const M = mapsOf(ctx);
  let k = p - 1;
  while (k >= 0 && blankAt(ctx, k)) k--;
  if (k < 0) return [];
  const subshell = (close: number) => { const fr = M.byClose.get(close); return fr && fr.kind === '(' ? levelOf(ctx.P, fr, fr.cmdFrom, fr.cmdTo) : null; };
  if (ctx.P.command[k] === ')') { const sub = subshell(k); if (sub) return sub; }
  const c = M.endAt.get(k + 1);
  if (!c) return [];
  if (!c.words.length) { // `( ... ) 2>/dev/null`: the redirect is a command of its own, after the subshell
    let j = (c.redirs[0] as Redir).at - 1;
    while (j >= 0 && (blankAt(ctx, j) || /[0-9&]/.test(ctx.P.command[j] as string))) j--;
    return (j >= 0 && ctx.P.command[j] === ')' && subshell(j)) || [];
  }
  const o = M.opener.get(c);
  return o ? levelOf(ctx.P, c.frame, o.index, c.index) : [c];
};
export const resetPrint = (ctx: CarriedContext): void => { ctx.deepPrint = false; ctx.paramPrint = false; ctx.oddPrint = false; };
export const printText = (ctx: CarriedContext, name: string, words: string[]): string => { const r = name === 'echo' ? echoPrint(words) : printfPrint(words); if (r.odd) ctx.oddPrint = true; return r.text; };
// `$NAME` / `${NAME}` in text the shell expands, as the literal the command bound it to - an escaped one, or one
// bound to anything else, stays as written (the twelfth review, 3: `x="git push"; sh <<<"$x"` ran a push read as `$x`)
export const boundIn = (ctx: CarriedContext, text: string, at: number): string => {
  if (!text.includes('$')) return text;
  const re = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let k = m.index;
    while (k > 0 && text[k - 1] === '\\') k--;
    if ((m.index - k) % 2) continue; // an escaped `$` (the thirteenth review: a backslash run backtracked 23 s)
    if (!ctx.vars) ctx.vars = shellVars(ctx.P, {});
    const v = ctx.vars.literalOf((m[1] || m[2]) as string, at);
    if (v === null) continue;
    if (!ctx.run.budget.take(v.length)) { ctx.deepPrint = true; return text; } // the thirteenth review: 3 GB unread
    out += text.slice(last, m.index) + v;
    last = re.lastIndex;
  }
  return out + text.slice(last);
};
// Each `set` that sets the positional words: after `--` or `-`, or from its first word that is no option (`set -e --
// git push`, `set - git push` - the thirteenth review), its words read lazily, each expanded as a command word is
export const setsOf = (ctx: CarriedContext): SetEntry[] => {
  if (ctx.setsAt) return ctx.setsAt;
  ctx.setsAt = [];
  for (const k of ctx.P.cmds) {
    for (const c of k.cands) {
      if (c.name !== 'set') continue;
      let w = c.at + 1;
      let list = false;
      for (; w < k.words.length; w++) {
        const a = dequote((k.words[w] as Tok).raw);
        if (a === '--' || a === '-') { w++; list = true; break; }
        if (/^[-+][A-Za-z]*o$/.test(a)) { w++; continue; } // `-o name`, and a cluster ending in o (`-euo pipefail`)
        if (/^[-+]/.test(a)) continue;
        list = true;
        break;
      }
      if (list) ctx.setsAt.push({ at: (k.words[c.at] as Tok).s, end: (k.words[k.words.length - 1] as Tok).e, frame: k.frame, words: k.words.slice(w), args: null });
    }
  }
  ctx.setsAt.sort((x, y) => x.at - y.at);
  ctx.setsAt.forEach((st, i) => { st.i = i; });
  return ctx.setsAt;
};
export const elementsOf = (ctx: CarriedContext, ev: AssignEvent): ElementsRead => {
  if (ctx.arrays.has(ev)) return ctx.arrays.get(ev) as ElementsRead;
  const inner = String(ev.raw).slice(1, -1);
  const r: ElementsRead = /[$`]/.test(inner) || !ctx.run.budget.take(inner.length) ? { unknown: true, git: gitWord(inner) }
    : { els: parseShell(inner).cmds.flatMap((k) => k.words.map((w) => dequote(w.raw))) };
  ctx.arrays.set(ev, r);
  return r;
};
export const elementSetBetween = (ctx: CarriedContext, name: string, from: number, to: number): boolean => {
  if (!ctx.elemAt) {
    ctx.elemAt = new Map();
    for (const m of ctx.P.command.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)\[[^\]\n]{0,64}\]\+?=/g)) {
      if (!ctx.elemAt.has(m[1] as string)) ctx.elemAt.set((m[1] as string), []);
      (ctx.elemAt.get(m[1] as string) as number[]).push(m.index);
    }
  }
  const ps = ctx.elemAt.get(name);
  if (!ps) return false;
  let lo = 0;
  let hi = ps.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((ps[mid] as number) <= from) lo = mid + 1; else hi = mid; }
  return lo < ps.length && (ps[lo] as number) < to;
};
// Whether anything binding `name` - a loop's word list, an assignment, an append, an element - names git as a word (the
// thirteenth review: `for c in "git push"; do $c; done` and `cmd=(git); cmd+=(push); "${cmd[@]}"` ran unread)
// Bounded (review 14, 6: `\([^)]*\)` rescanned to the end of the text at each `a=(`, 8.8 s on 200 KB): a loop list is read
// to 1 KB - a longer one is judged as naming git - and an array to its first `)`, found once for every array after it.
export const binderGit = (ctx: CarriedContext, name: string): boolean => {
  if (ctx.binders.has(name)) return ctx.binders.get(name) as boolean;
  let v = false;
  const src = ctx.P.command;
  if (ctx.run.budget.take(src.length)) {
    for (const m of src.matchAll(new RegExp(`\\b(?:for|select)\\s+${name}\\s+in\\b([^;\\n]{0,${LIST_MAX}})`, 'g'))) {
      if ((m[1] as string).length >= LIST_MAX || gitWord(m[1])) { v = true; break; }
    }
    let close = -2;
    for (const m of v ? [] : src.matchAll(new RegExp(`\\b${name}(?:\\[[^\\]\\n]{0,64}\\])?\\+?=`, 'g'))) {
      const p = m.index + m[0].length;
      let val = (/^[^\s;&|]{0,1024}/.exec(src.slice(p, p + 1024)) as RegExpExecArray)[0];
      let cut = val.length >= 1024; // a value past 1 KB is judged as naming git, as a list past it is (review 15, 3)
      if (src[p] === '(') {
        if (close !== -1 && close < p) close = src.indexOf(')', p);
        if (close >= 0) {
          val = src.slice(p, close + 1);
          cut = false;
          if (!ctx.run.budget.take(val.length)) { ctx.deepPrint = true; v = true; break; }
        }
      }
      if (cut || gitWord(val)) { v = true; break; }
    }
  } else ctx.deepPrint = true;
  ctx.binders.set(name, v);
  return v;
};
const loopScanOf = (ctx: CarriedContext) => {
  if (ctx.loopScan) return ctx.loopScan;
  ctx.loopScan = { computed: false, sourcing: [] };
  const named = (r: string) => !/[$`]/.test(r) || /^-/.test(r) || /^[A-Za-z_]\w*(?:\[[^\]\n]{0,64}\])?\+?=/.test(r);
  for (const c of ctx.P.cmds) {
    for (const k of c.cands || []) {
      if (SOURCING.has(k.name)) { ctx.loopScan.sourcing.push(c); continue; }
      const flag = k.name === 'printf' || k.name === 'print' ? 'v' : k.name === 'wait' ? 'p' : null;
      for (let w = k.at + 1; w < c.words.length; w++) {
        const r = (c.words[w] as Tok).raw;
        // printf / print bind only after -v, wait only after -p; the others bind their name words
        if (flag) {
          if (r === `-${flag}` && w + 1 < c.words.length && !named((c.words[w + 1] as Tok).raw)) ctx.loopScan.computed = true;
          else if (r.startsWith(`-${flag}`) && r.length > 2 && /[$`]/.test(r)) ctx.loopScan.computed = true;
        } else if (ASSIGNING.has(k.name) && !named(r)) ctx.loopScan.computed = true;
      }
    }
  }
  return ctx.loopScan;
};
const ifsBlank = (ctx: CarriedContext) => { // every IFS the command sets is blanks (`IFS=$'\n'`), and nothing else names IFS but a read
  if (ctx.ifsState !== undefined) return ctx.ifsState;
  const src = ctx.P.command;
  const sets = new Map<number, AssignEvent>();
  for (const e of ctx.P.assignEvents || []) if (e.name === 'IFS') sets.set(e.at, e);
  ctx.ifsState = true;
  for (const m of src.matchAll(/\bIFS\b/g)) {
    const i = m.index;
    if (src[i - 1] === '$' || (src[i - 1] === '{' && src[i - 2] === '$' && src[i + 3] === '}')) continue;
    const e = sets.get(i);
    if (e && /^[ \t\n]*$/.test(String(e.value))) continue;
    ctx.ifsState = false;
    break;
  }
  return ctx.ifsState;
};
const loopNameOk = (ctx: CarriedContext, name: string, heads: Map<Cmd, LoopHead>) => {
  if (ctx.loopOk.has(name)) return ctx.loopOk.get(name);
  const ok = (() => {
    if (loopScanOf(ctx).computed || !ifsBlank(ctx)) return false;
    for (const h of heads.values()) for (const w of h.list) if (w.raw.length > 1024 || /[$`*?[\]{}~\\'"()<>=]/.test(w.raw)) return false;
    const src = ctx.P.command;
    // binderGit already charged this name's scan (review 15, 6: a second charge halved the padding that drops every call)
    if (!ctx.binders.has(name) && !ctx.run.budget.take(src.length)) { ctx.deepPrint = true; return false; }
    const headAt = new Set([...heads.values()].map((h) => h.nameAt));
    for (const m of src.matchAll(new RegExp(`\\b${name}\\b`, 'g'))) {
      const i = m.index;
      if (headAt.has(i) || src[i - 1] === '$' || (src[i - 1] === '{' && src[i - 2] === '$' && src[i + name.length] === '}')) continue;
      return false;
    }
    return true;
  })();
  ctx.loopOk.set(name, ok);
  return ok;
};
// The words a loop runs a name through (review 14, 5: `for t in git node; do $t --version; done` read as an unknown git
// command): a use INSIDE the body of a `for` / `select` binding the name over plain words reads the words of its
// innermost such loop - and of each same-name loop that opened inside that body before the use - as the command in
// turn. Review 15, 1: after the loop, or in a script a parent's assignment reaches, the name holds what the reader cannot
// see (`(for t in git; do :; done); $t`), so only a body counts, by the parser's `for` / `done` pairs; and only when the
// name appears nowhere but those heads and plain uses (`${t:=...}`), every IFS set is blanks, no builtin assigns a name
// the command computes (`read "$v"`), and no eval, source or `.` runs in the body before the use. Review 16: those are
// read as command words, never as text (`find . -name`, `cd .` and `export FOO=1` kept nothing from being read), a head
// counts where the parser opens its block (`do for t in ...`, `then for ...`), and a use reads its own loop's words, not
// every same-name loop's (1,000 repeated loops pushed a million calls). Anything else gives null - the conservative
// reading stands.
const loopItems = (ctx: CarriedContext, name: string, cmd: Cmd) => {
  const at = loopAt(ctx.P, name, cmd);
  if (!at || !loopNameOk(ctx, name, loopHeadsIn(ctx.P).get(name) as Map<Cmd, LoopHead>)) return null;
  for (const c of loopScanOf(ctx).sourcing) if (c.index > at.best.index && c.index < cmd.index) return null;
  return [...new Set(at.words.map((w) => w.raw))];
};
// A command word that is one loop name, bare or quoted: the commands it runs, one a list word (null: not such a word)
export const loopWordItems = (ctx: CarriedContext, tok: Tok, cmd: Cmd): string[] | null => {
  const m = /^(")?\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))(")?$/.exec(tok.raw);
  if (!m || !m[1] !== !m[4]) return null;
  const items = loopItems(ctx, (m[2] || m[3]) as string, cmd);
  if (!items) return null;
  return items.map((it) => (m[1] ? fieldWord(it) : it.split(/[ \t\n]+/).filter(Boolean).map(fieldWord).join(' ')));
};
// an odd printf is unread whatever its text names: what it prints is not known (the twelfth review, 8)
export const flagged = (ctx: CarriedContext, at: number): void => { if (ctx.oddPrint) unread(ctx, at, ODD_WHY, null, true); else if (ctx.deepPrint || ctx.paramPrint) unread(ctx, at, DEEP_WHY); };
// A `<( )` word: the commands inside it
export const procSub = (ctx: CarriedContext, t: Tok | null | undefined): Cmd[] | null => {
  if (!t || !t.raw.startsWith('<(')) return null;
  const fr = mapsOf(ctx).byOpen.get(t.s);
  return fr && fr.kind === '<(' ? levelOf(ctx.P, fr, fr.cmdFrom, fr.cmdTo) : null;
};
