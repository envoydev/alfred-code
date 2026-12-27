// shell-writes-carried-steps-2.mts - what carriedOf reads a word as: the text a command prints, a shell's stdin and a word's expansions; each takes the call's context first.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import { shellWritesState } from './shell-writes-state.mts';
import type { AssignEvent, Cand, Cmd, Elem, Expanded, ExpPart, Fetched, Heredoc, NameValue, PFrame, PosArgs, PutOpts, SetEntry, Tok } from './shell-writes-types.mts';
import { PRINT_DEPTH } from './shell-writes-constants.mts';
import { ansiC } from './shell-writes-escapes.mts';
import { lexShell } from './shell-writes-lex.mts';
import { blankComments, blankHeredocs, bodyOf, dequote, heredocsOf, joinContinuations, subsIn } from './shell-writes-quote.mts';
import { parseShell } from './shell-writes-walk.mts';
import { heredocOwners } from './shell-writes-interp.mts';
import { fieldWord, outsideSubs } from './shell-writes-carried.mts';
import { lineEnd, reaches } from './shell-writes-print.mts';
import { frameWithin, levelOf } from './shell-writes-blocks.mts';
import { shellVars } from './shell-writes-vars.mts';
import { gitWord } from './shell-writes-git.mts';
import type { CarriedContext } from './shell-writes-carried-context.mts';
import { fromFile, feedOf, producersAt, resetPrint, printText, boundIn, setsOf, elementsOf, elementSetBetween, binderGit, flagged } from './shell-writes-carried-steps.mts';

// What a list of commands prints into one stream, as far as the text shows it: echo, printf and a cat of a heredoc or
// here-string, joined as the shell writes them - echo ends its line, printf adds nothing (the eleventh review:
// `{ printf 'git '; echo push; } | sh` read as two scripts, `git` and `push`) - plus each file a cat prints, a script of its own
export const printedBy = (ctx: CarriedContext, cmds: Cmd[], at: number): Fetched[] => {
  let stream = '';
  let parts = 0;
  let only: Fetched | null = null; // a file that is all the stream holds stays whole, its own directory with it
  let markAt = -1; // an unread print is marked where it prints: the text after it is what a reader of the mark sees
  resetPrint(ctx);
  for (const k of cmds) {
    const c = k.cands && k.cands[k.cands.length - 1];
    if (!c || !reaches(k, ctx.P.command)) continue;
    if (c.name === 'echo' || c.name === 'printf') { stream += printText(ctx, c.name, printedWords(ctx, ctx.raw, k, c, 0)); parts++; }
    else if (c.name === 'cat') { // its heredoc, here-string and files, in the stream's own order (the twelfth review, 1)
      for (const h of ctx.docsOf.get(k) || []) { stream += lineEnd(bodyText(ctx, ctx.raw, h, 0)); parts++; }
      for (const r of k.redirs) if (r.op === '<<<' && r.target) { stream += `${hereString(ctx, ctx.raw, r.target, 0)}\n`; parts++; }
      for (const a of c.argv.filter((x: string) => !x.startsWith('-'))) { const t = fromFile(ctx, a, at); if (t) { stream += t.text; parts++; only = t; } }
    }
    if (markAt < 0 && (ctx.deepPrint || ctx.paramPrint || ctx.oddPrint)) markAt = (k.words[0] as Tok).s;
  }
  if (stream && !ctx.run.budget.take(stream.length)) { ctx.deepPrint = true; stream = ''; } // the twelfth review, 10
  flagged(ctx, markAt >= 0 ? markAt : at);
  return !stream ? [] : [parts === 1 && only ? only : { text: stream }];
};
// What a shell reading its stdin at `at` is fed: a heredoc anywhere in its pipeline, a here-string, a file on its
// stdin, the stage before its pipe (walked back past tee and bare cat), or a group, a subshell or a command piped in
export const stdinTexts = (ctx: CarriedContext, cmd: Cmd, el: Elem, at: number): Fetched[] => {
  const texts: Fetched[] = [];
  resetPrint(ctx);
  for (const h of ctx.docsByElem.get(el) || []) texts.push({ text: bodyText(ctx, ctx.raw, h, 0) });
  for (const r of cmd.redirs) {
    if (r.op === '<<<' && r.target) texts.push({ text: hereString(ctx, ctx.raw, r.target, 0) });
    if (r.op === '<' && r.target) { const t = fromFile(ctx, dequote(r.target.raw), at, false, r.target); if (t) texts.push(t); }
  }
  flagged(ctx, at);
  const stages = el.cmds;
  const me = stages.indexOf(cmd);
  for (let j = me - 1; j >= 0 && me - j <= 16; j--) {
    const prev = (stages[j] as Cmd).cands[(stages[j] as Cmd).cands.length - 1]; // the command past its wrappers (`time echo`)
    if (!prev) break;
    const pargs = prev.argv.filter((a: string) => !a.startsWith('-'));
    if (prev.name === 'tee' || (prev.name === 'cat' && !pargs.length)) continue;
    for (const text of printedBy(ctx, [(stages[j] as Cmd)], at)) texts.push(text);
    break;
  }
  const p = feedOf(ctx, cmd);
  if (p >= 0) for (const text of printedBy(ctx, producersAt(ctx, p), at)) texts.push(text);
  const seen = new Set<string>();
  return texts.filter((t) => !seen.has(t.text) && seen.add(t.text));
};
// What the substitution at [a, e) of `src` prints through echo, printf or a cat of a heredoc or here-string - the one
// stream its own commands write (never those of a substitution inside it, already in place), its trailing newlines
// removed as a substitution removes them: null when none prints. Prints nested past PRINT_DEPTH, or past the parser's
// nesting limit, are unread (`deepPrint`); each level parses its text once, and what it parses and makes is charged to the
// scan budget, so no nest of prints grows past it unread
const printOf = (ctx: CarriedContext, src: string, a: number, e: number, depth: number): string | null => {
  const bt = src[a] === '`';
  let inner = src.slice(a + (bt ? 1 : 2), e - 1);
  if (bt) inner = inner.replace(/\\([$`\\])/g, '$1');
  if (!ctx.run.budget.take(inner.length)) { ctx.deepPrint = true; return null; }
  const docs = heredocsOf(inner);
  const Q = parseShell(joinContinuations(blankComments(blankHeredocs(inner, docs))));
  if (Q.tooDeep) { ctx.deepPrint = true; return null; }
  const own = heredocOwners(Q, docs);
  const docsBy = new Map<Cmd, Heredoc[]>();
  for (const h of docs) { const o = own.get(h.index); if (o) { if (!docsBy.has(o)) docsBy.set(o, []); (docsBy.get(o) as Heredoc[]).push(h); } }
  let out = '';
  let any = false;
  for (const k of levelOf(Q, null, 0, Q.cmds.length)) {
    const c = k.cands && k.cands[k.cands.length - 1];
    if (!c) continue;
    if (!reaches(k, Q.command)) continue;
    if (c.name === 'echo' || c.name === 'printf') { out += printText(ctx, c.name, printedWords(ctx, inner, k, c, depth + 1)); any = true; }
    else if (c.name === 'cat') {
      for (const h of docsBy.get(k) || []) { out += lineEnd(bodyText(ctx, inner, h, depth + 1)); any = true; }
      for (const r of k.redirs) if (r.op === '<<<' && r.target) { out += `${hereString(ctx, inner, r.target, depth + 1)}\n`; any = true; }
    }
  }
  if (!any) return null;
  out = out.replace(/\n+$/, '');
  if (!ctx.run.budget.take(out.length)) { ctx.deepPrint = true; return null; }
  return out;
};
// A heredoc body as its command reads it: an unquoted one with each `$( )` and backtick replaced by what it prints, where
// that is an echo, printf or cat (the eleventh review: `sh <<E` holding `$(echo git push)` fed sh a push); another program's
// output stays as written
const bodyText = (ctx: CarriedContext, src: string, h: Heredoc, depth: number): string => {
  const body = bodyOf(src, h);
  if (h.quoted || !/[$`]/.test(body)) return body;
  if (depth > PRINT_DEPTH) { ctx.deepPrint = true; return body; }
  const vs = (t: string) => (src === ctx.raw ? boundIn(ctx, t, h.index) : t);
  let out = '';
  let last = 0;
  for (const sub of lexShell(body, true).subs) {
    if (sub.close >= body.length) break;
    const p = printOf(ctx, body, sub.open, sub.close + 1, depth);
    if (p === null) continue;
    out += vs(body.slice(last, sub.open)) + p;
    last = sub.close + 1;
  }
  return out + vs(body.slice(last));
};
// A here-string's text: its word expanded with no splitting, a substitution's output in place (the eleventh review:
// `bash <<<"$(echo git push)"` ran a push read as the text `$(echo git push)`)
const hereString = (ctx: CarriedContext, src: string, t: Tok, depth: number): string => {
  const p = /[$`]/.test(t.raw) ? subPrintIn(ctx, src, t, depth, true) : null;
  if (p !== null) return p;
  if (src === ctx.raw && /[$`]/.test(t.raw)) {
    const y = expandWord(ctx, t, t.s, null);
    if (y && y.fields) {
      // bash 3.2 splits an unquoted here-string's value and joins the fields; bash 5 and zsh keep it whole, newlines
      // and all (review 14, 4: `x="true<newline>git push"; bash <<< $x` pushes in zsh)
      const split = y.fields.join(' ');
      const w = expandWord(ctx, t, t.s, null, true);
      const whole = w && w.fields ? w.fields.join(' ') : split;
      if (whole !== split) shellWritesState.readingsDiffer = true;
      return shellWritesState.bashReading ? split : whole;
    }
  }
  return dequote(t.raw);
};
// A word holding substitutions (`"$(cat <<'EOF' ... EOF)"`, `"eval "$(echo x)""`, a backtick): its text with each one
// replaced by what it prints - null when any one is another program's, whose output does not exist until it runs
const subPrintIn = (ctx: CarriedContext, src: string, t: Tok | null | undefined, depth: number, whole?: boolean): string | null => {
  if (!t || !t.lex) return null;
  if (depth > PRINT_DEPTH) { ctx.deepPrint = true; return null; }
  const m = subsIn(t.lex, t.s, t.e);
  if (!m.size) return null;
  const outs: string[] = [];
  const mark = (k: number) => `\u0001${k}\u0001`;
  let word = '';
  let last = t.s;
  let dq = false; // inside double quotes where the scan stands: an unquoted substitution's output is split into words
  let braces = 0; // the `${` open there: a variable's value decides where an output inside one lands
  const scan = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const ch = src[i];
      if (ch === '\\') i++;
      else if (ch === "'" && !dq && !braces) { const j = src.indexOf("'", i + 1); i = j < 0 ? to : j; }
      else if (ch === '"') dq = !dq;
      else if (ch === '$' && src[i + 1] === '{') { braces++; i++; }
      else if (ch === '}' && braces) braces--;
    }
  };
  for (const [off, end] of [...m].sort((x, y) => x[0] - y[0])) {
    const p = printOf(ctx, src, t.s + off, t.s + end + 1, depth);
    if (p === null) return null;
    scan(last, t.s + off);
    if (braces) { ctx.paramPrint = true; return null; } // `${y:=$(echo a; git push)}` (the tenth fuzz pass)
    word += src.slice(last, t.s + off) + mark(outs.length);
    outs.push(dq || whole ? p : p.split(/[ \t\n]+/).filter(Boolean).join(' ')); // eval joins the words with blanks
    last = t.s + end + 1;
  }
  let text = dequote(word + src.slice(last, t.e));
  outs.forEach((p, k) => { text = text.split(mark(k)).join(p); });
  return text;
};
// echo's or printf's words with each substitution's output in place where it prints, else kept as written (the ninth
// fuzz pass: a printed `$(echo 'a')` kept whole held quotes the next shell never sees)
const printedWords = (ctx: CarriedContext, src: string, k: Cmd, c: Cand, depth: number) => k.words.slice(c.at + 1).map((t: Tok) => {
  const p = /[$`]/.test(t.raw) ? subPrintIn(ctx, src, t, depth) : null;
  return p !== null ? p : dequote(src.slice(t.s, t.e), process.platform, t.lex && /[$`]/.test(t.raw) ? subsIn(t.lex, t.s, t.e) : null);
});
export const subPrint = (ctx: CarriedContext, t: Tok): string | null => subPrintIn(ctx, ctx.raw, t, 0);
// A set's words, read oldest set first: a `"$@"` in one reads the set before it, already read, so a chain of
// `set -- "$@" a` costs one level of recursion, never one per set (review 14, 2: 2,000 sets overflowed the stack and
// every guard failed open)
const argsOf = (ctx: CarriedContext, st: SetEntry): PosArgs => {
  if (st.args) return st.args;
  const list = setsOf(ctx);
  for (; ctx.setsRead < (st.i as number); ctx.setsRead++) if (!(list[ctx.setsRead] as SetEntry).args) argsOne(ctx, list[ctx.setsRead] as SetEntry);
  return argsOne(ctx, st);
};
const argsOne = (ctx: CarriedContext, st: SetEntry): PosArgs => {
  if (st.args) return st.args;
  st.args = { unknown: true, git: false }; // while its own words are read
  const list: string[] = [];
  let unknown: { unknown: true; git: boolean } | null = null;
  for (const t of st.words) {
    if (!/[$`]/.test(t.raw)) { list.push(dequote(t.raw)); continue; }
    const y = expandWord(ctx, t, t.s, st.frame);
    if (y && y.fields) { for (const field of y.fields) list.push(field); }
    else if (y && y.unknown) { unknown = { unknown: true, git: y.git || gitWord(t.raw) }; break; }
    else list.push(dequote(t.raw));
  }
  st.args = unknown || { list };
  return st.args;
};
// the positional words at `at` in `frame`: the newest set before it that ended before it, in that frame or one around it
const positionalAt = (ctx: CarriedContext, at: number, frame: PFrame | null): PosArgs | null => {
  const list = setsOf(ctx);
  let lo = 0;
  let hi = list.length - 1;
  let i = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if ((list[mid] as SetEntry).at < at) { i = mid; lo = mid + 1; } else hi = mid - 1; }
  for (let n = 0; i >= 0 && n < 64; i--, n++) if ((list[i] as SetEntry).end <= at && frameWithin(frame, (list[i] as SetEntry).frame)) return argsOf(ctx, list[i] as SetEntry);
  return i >= 0 ? { unknown: true, git: true } : null; // past 64 sets in other frames: not read, so judged as naming git (review 14, 8)
};
const assignedPrint = (ctx: CarriedContext, ev: AssignEvent, name: string) => {
  const r = String(ev.raw);
  let a = ev.at + name.length + 1;
  if (ctx.raw.slice(a, a + r.length) !== r) return null;
  let e = a + r.length;
  if (r.length > 1 && r[0] === '"' && r[r.length - 1] === '"') { a++; e--; }
  const t = ctx.raw.slice(a, e);
  if (!/\b(?:echo|printf|cat)\b/.test(t) || !(t[0] === '`' || t.startsWith('$('))) return null;
  if (!(lexShell(t).subs || []).some((x) => x.open === 0 && x.close === t.length - 1)) return null;
  return printOf(ctx, ctx.raw, a, e, 0);
};
const nameValue = (ctx: CarriedContext, name: string, at: number): NameValue => {
  if (!ctx.vars) ctx.vars = shellVars(ctx.P, {});
  const ev = ctx.vars.eventOf(name, at);
  if (!ev) return { unknown: true, git: false, unset: true };
  if (ev.bound) return { unknown: true, git: binderGit(ctx, name) };
  const r = String(ev.raw !== undefined ? ev.raw : ev.value);
  if (r.length > 1 && r[0] === '(' && r[r.length - 1] === ')') {
    if (elementSetBetween(ctx, name, ev.at, at)) return { unknown: true, git: binderGit(ctx, name) };
    const x = elementsOf(ctx, ev);
    return x.els ? { v: x.els.join(' '), els: x.els } : x;
  }
  const lit = ctx.vars.literalOf(name, at);
  if (lit !== null) return { v: lit };
  const p = assignedPrint(ctx, ev, name);
  return p !== null ? { v: p } : { unknown: true, git: gitWord(r) };
};
// A command word's expansions, as the shell makes them into fields (the twelfth review, 4: `cmd=(git push); "${cmd[@]}"`,
// `set -- git push; "$@"`, `x=$(echo git push); $x`, `${x:-git push}`, zsh's `${=x}`, `IFS=,` and `$x$y` each ran a
// push read as one word, or as none). Read: a bound literal, an array `${a[@]}` / `${a[*]}` (`$a` as every element, as
// zsh), the positional words of the newest `set --`, a `:-` / `-` default, an assignment that is one print substitution
// and a print substitution in place. An unquoted part is split on IFS (its bound literal, else blanks), a double-quoted
// one is one field, `"${a[@]}"` and `"$@"` one per element. Returns { fields, plain, bound } - `plain` when the word
// is only quoted variables, which the command's own name already reads - or { unknown, git } when a part is another
// program's output or a value the command does not spell out, `git` when its binding or the word names git; null when
// the word expands nothing.
export const expandWord = (ctx: CarriedContext, tok: Tok, at: number, frame: PFrame | null, nosplit = false): Expanded | null => {
  const src = tok.raw;
  const subs: [number, number][] = tok.lex ? [...subsIn(tok.lex, tok.s, tok.e)].sort((x, y) => x[0] - y[0]) : [];
  const parts: ExpPart[] = [];
  let lit = null as string | null;
  let dq = false;
  let expanded = false;
  let plain = true;
  let printed = false;
  let anyVar = false;
  let unknown = null as { unknown: true; git: boolean } | null;
  const flush = () => { if (lit !== null) { parts.push({ text: lit }); lit = null; } };
  const miss = (git: boolean | undefined) => { if (!unknown) unknown = { unknown: true, git: false }; if (git) unknown.git = true; };
  const put = (v: string, o: PutOpts = {}) => {
    if (!ctx.run.budget.take(String(v).length)) { ctx.deepPrint = true; miss(false); return; } // the thirteenth review: 100 s
    flush();
    expanded = true;
    if (!dq || o.many || o.reread) plain = false;
    parts.push(o.many && dq ? { many: o.many } : { text: v, split: !dq });
  };
  const lookup = (name: string) => { const r = nameValue(ctx, name, at); if (r.unknown) { miss(r.git); return null; } anyVar = true; return r; };
  let si = 0;
  for (let i = 0; i < src.length; i++) {
    while (si < subs.length && (subs[si] as [number, number])[0] < i) si++;
    if (si < subs.length && (subs[si] as [number, number])[0] === i && (src[i] === '`' || src.startsWith('$(', i))) {
      const [off, end] = subs[si++] as [number, number];
      const p = /\b(?:echo|printf|cat)\b/.test(src.slice(off, end + 1)) ? printOf(ctx, ctx.raw, tok.s + off, tok.s + end + 1, 0) : null;
      if (p === null) miss(false);
      else { put(p); plain = false; printed = true; }
      i = end;
      continue;
    }
    const ch = src[i];
    if (ch === '\\') { lit = (lit || '') + (dq && !'$`"\\\n'.includes(src[i + 1] as string) ? ch : '') + (src[i + 1] || ''); i++; continue; }
    if (ch === "'" && !dq) { const j = src.indexOf("'", i + 1); lit = (lit || '') + src.slice(i + 1, j < 0 ? src.length : j); i = j < 0 ? src.length : j; continue; }
    if (ch === '"') { dq = !dq; lit = lit || ''; continue; }
    if (ch !== '$') { lit = (lit || '') + ch; continue; }
    if (src[i + 1] === "'" && !dq) { const q = ansiC(src, i); lit = (lit || '') + q.text; i = q.end; continue; }
    let body: string;
    if (src[i + 1] === '{') { // to its own `}`, past any `${...}` inside (`${x:-${y}}`)
      let j = i + 2;
      for (let d = 1; j < src.length; j++) {
        if (src[j] === '$' && src[j + 1] === '{') { d++; j++; } else if (src[j] === '}' && --d === 0) break;
      }
      if (j >= src.length) { miss(false); break; }
      body = src.slice(i + 2, j);
      i = j;
    }
    else { const m = /^(?:[A-Za-z_]\w*|[@*#?$!0-9-])/.exec(src.slice(i + 1, i + 256)); if (!m) { lit = (lit || '') + ch; continue; } body = m[0]; i += m[0].length; }
    let m: RegExpExecArray | null;
    if ((m = /^([@*1-9])$/.exec(body))) {
      const st = positionalAt(ctx, at, frame);
      if (!st || st.unknown) { miss(st ? st.git : false); continue; }
      anyVar = true;
      if (m[1] === '@' || m[1] === '*') put(st.list.join(' '), { many: m[1] === '@' ? st.list : null, reread: true });
      else put(st.list[Number(m[1]) - 1] || '', { reread: true });
    } else if ((m = /^([A-Za-z_]\w*)\[([@*])\]$/.exec(body))) {
      const r = lookup(m[1] as string);
      if (r) put(r.v, { many: m[2] === '@' ? (r.els || [r.v]) : null, reread: true });
    } else if ((m = /^([A-Za-z_]\w*)\[(\d{1,6})\]$/.exec(body))) {
      // one element: bash counts from 0, zsh from 1
      const r = lookup(m[1] as string);
      const n = Number(m[2]);
      if (r && r.els) {
        const bash = r.els[n] === undefined ? '' : r.els[n] as string;
        const zsh = n > 0 && r.els[n - 1] !== undefined ? r.els[n - 1] as string : '';
        if (bash !== zsh) shellWritesState.readingsDiffer = true;
        put(shellWritesState.bashReading ? bash : zsh, { reread: true });
      } else if (r) { if (n === 0) put(r.v, { reread: true }); else miss(false); }
    } else if ((m = /^=([A-Za-z_]\w*)$/.exec(body))) {
      const r = lookup(m[1] as string);
      if (r) put(r.v, { reread: true });
    } else if ((m = /^([A-Za-z_]\w*)(:?-)([\s\S]*)$/.exec(body))) {
      const r = nameValue(ctx, (m[1] as string), at);
      const named = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))$/.exec(m[3] as string);
      if (r.unknown && r.git) miss(true);
      else if (r.v !== undefined && (m[2] === '-' || r.v !== '')) { anyVar = true; put(r.v, { reread: true }); }
      else if (named) { const d = lookup((named[1] || named[2]) as string); if (d) put(d.v, { reread: true }); }
      else if (/[$`]/.test(m[3] as string)) miss(gitWord(m[3]));
      else put(dequote(m[3] as string), { reread: true });
    } else if ((m = /^([A-Za-z_]\w*)$/.exec(body))) {
      const r = lookup(m[1] as string);
      if (r) put(r.v);
    } else miss(false); // `$#`, `$?`, `${#x}`, `${x/a/b}`: not modelled
  }
  flush();
  if (unknown) return { unknown: true, git: unknown.git || gitWord(outsideSubs(tok)) };
  if (!expanded) return null;
  const ifsR = nameValue(ctx, 'IFS', at);
  const ifs = ifsR.v !== undefined ? ifsR.v : ' \t\n';
  const sep = ifs ? new RegExp(`[${ifs.replace(/[\]\\^-]/g, '\\$&')}]`) : null;
  const fields: string[] = [];
  let cur = null as string | null;
  for (const p of parts) {
    if (p.many) { p.many.forEach((w: string, n: number) => { if (n === 0) cur = (cur === null ? '' : cur) + w; else { fields.push(cur as string); cur = w; } }); continue; }
    if (!p.split || !sep || nosplit) { cur = (cur === null ? '' : cur) + p.text; continue; }
    p.text.split(sep).forEach((w: string, n: number) => {
      if (n > 0 && cur !== null) { fields.push(cur); cur = null; }
      if (w) cur = (cur === null ? '' : cur) + w;
    });
  }
  if (cur !== null) fields.push(cur);
  return { fields, plain, bound: anyVar && !printed };
};
// each later word expanded too, so a re-read line never meets a name it cannot see (`${cmd[0]} ${cmd[1]}`)
export const restOf = (ctx: CarriedContext, tok: Tok, c: Cand, cmd: Cmd): string => {
  let rest = '';
  let pos = tok.e;
  for (let w = c.at + 1; w < cmd.words.length; w++) {
    const t2 = cmd.words[w] as Tok;
    let txt = ctx.P.command.slice(t2.s, t2.e);
    if (/[$`]/.test(t2.raw)) { const y = expandWord(ctx, t2, t2.s, cmd.frame); if (y && y.fields) txt = y.fields.map(fieldWord).join(' '); }
    rest += ctx.P.command.slice(pos, t2.s) + txt;
    pos = t2.e;
  }
  return rest;
};
