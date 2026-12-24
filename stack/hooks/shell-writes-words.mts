// shell-writes-words.mts - the command words of a parsed command (commandWordsOf, commandIndex) and the cd, pushd and popd anchors.
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import path from 'node:path';
import { type Anchor, type AnchorFrame, type AnchorState, type AssignEvent, type Body, type Cd, type Cmd, MAX_TARGETS, type NormFn, type Parsed, type Span, type WrapperFlags } from './shell-writes-constants.mts';
import { dequote, isVar, shellWords, subsIn, unquote } from './shell-writes-quote.mts';
import { ASSIGN, DATA_HEADS, EXEC_ACTIONS, KEYWORDS, NO_CHAIN, normCmd, PACKAGE_RUNNERS, PACKAGE_VERBS, RUN_TOOLS, type Tok, WRAPPERS } from './shell-writes-walk.mts';

// A variable assigned a LITERAL earlier in the same command is not unknowable (noteAssign) - `SP=/tmp/x` then `rm -rf "$SP"/*` is
// judgeable, and reading it as unjudgeable is how a real out-of-tree write would have walked through. Only literal
// values are taken - read as the shell reads the word (`G=g"i"t` is `git`, re-verify 3 R3-m6), before a command or
// after `export` / `local` / `declare` / `typeset` / `readonly`; anything carrying another expansion stays unresolved,
// and an unresolved variable is never judged.
const DECLARERS = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);
const ASSIGN_NAME = /^([A-Za-z_][A-Za-z0-9_]*)=/;
// Each assignment is also kept in order (`events`), for the alias lookup's view of what was set before a call.
// `until`: it stands in a function body, so past that body its value is no sure one and `assigns` keeps the outer one.
function noteAssign(assigns: Map<string, string>, events: AssignEvent[], tok: Tok, until?: number): boolean {
  const raw = tok.raw;
  const m = raw.indexOf('=') > 0 ? ASSIGN_NAME.exec(raw) : null;
  if (!m) return false;
  const v = raw.slice(m[0].length);
  // a `$'...'` part is quoting, no expansion (review 15: `x=$'git'; bash -c "$x push"` read no push)
  const d = /[$`]/.test(v.replace(/\$'(?:[^'\\]|\\[\s\S])*'/g, '')) ? '' : dequote(v);
  if (d && until === undefined) assigns.set((m[1] as string), d);
  // `raw` keeps the value as written (a single-quoted `'$HOME'` is text, never expanded - shellVars reads it)
  events.push({ at: tok.s, kind: 'set', name: m[1] as string, value: dequote(v), raw: v, ...(until === undefined ? {} : { until }) });
  return true;
}
// ---- function bodies ---------------------------------------------------------------------------------------------
// A body may never run, run later or run twice. The first reading takes it in place; the 'bodies' reading clips its cds
// and marks its assignments, and scanShell adds what that reading alone names.
// Every spelling of a header: `name() {`, `name () (`, `function name [name ...] [()] {`, zsh's `name() cmd` and
// `() {`, and PowerShell's `filter name {`; the brace may stand on a later line.
const HEADER = /(?<![^\s;&|(){}])(?:function|filter)(?=[ \t\\])|\([ \t\r\n\\]*\)/gi;
const BEFORE_KEYWORD = /(?:^|[;&|(){}\n]|(?<![\w-])(?:then|do|else|!|time|coproc))[ \t]*$/;
const NAME_STOP = ' \t\r\n;&|(){}<>';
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
  HEADER.lastIndex = 0;
  for (let m = HEADER.exec(text); m; m = HEADER.exec(text)) {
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
      HEADER.lastIndex = Math.max(HEADER.lastIndex, i);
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
// The words a body's positional parameter can name: one per call of its function, from the calls' own words. A word the
// shell makes (`d $(cat list)`) is handed on as written and judged as the inline form is. Null where `word` holds no
// positional or no body holds it.
const POSITIONAL = /\$\{?([@*]|[1-9])(?::?[-?=][^}]*)?\}?|\$args(?:\[(\d+)\])?/i;
interface Calls { byName: Map<string, { s: number; c: Cand; size: number }[]>; read: Map<Body, Map<string, CallWords | null>>; names: Map<Body, string[]>; work: number }
// `cut`: calls stand past a cap, read by no one.
// `split`: the call's own word holds a variable no quote covers, so the shell splits what fills it.
export interface CallWords { words: { raw: string; at: number; split: boolean }[]; cut: boolean }
const QUOTED = /'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]/g;
export const splitsUnquoted = (raw: string): boolean => raw.replace(QUOTED, '').includes('$');
// The calls of every defined name that hand it words (a header's own `d` hands none), listed once per command, and each
// word's answer kept: thousands of bodies and thousands of calls stay linear. Past CALL_WORK the rest is unread.
const CALL_WORK = 200_000;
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
    for (const { s, c, size } of calls.byName.get(name) as { s: number; c: Cand; size: number }[]) {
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
// The command words of one simple command: { at (its index in words), name (normalised), word (dequoted), via (the
// wrapper before it, if any), args (the argument words that command reads: to the end of the simple command, or to
// an -exec action's `;` / `+`) }.
const dqTok = (t: Tok): string => (t.dq === undefined ? (t.dq = dequote(t.raw, process.platform, t.lex && /[$`]/.test(t.raw) ? subsIn(t.lex, t.s, t.e) : null)) : t.dq);
// One command word: its `args` (the tokens it reads) and `argv` (those dequoted) are made on first use - most command
// words are never asked, and a megabyte of script is a hundred thousand of them.
export class Cand {
  cmd: Cmd; at: number; word: string; name: string; via: string | null; chain: readonly string[]; _args: Tok[] | null; _argv: string[] | null;
  constructor(cmd: Cmd, at: number, word: string, name: string, via: string | null, chain: readonly string[]) {
    this.cmd = cmd; this.at = at; this.word = word; this.name = name; this.via = via; this.chain = chain;
    this._args = null; this._argv = null;
  }
  get args(): Tok[] { return this._args || (this._args = this.cmd.words.slice(this.at + 1)); }
  set args(v: Tok[]) { this._args = v; this._argv = null; }
  get argv(): string[] { return this._argv || (this._argv = this.args.map(dqTok)); }
}
const FINDS = new Set(['find', 'gfind']);
const CHAIN_MAX = 100;
const CHAIN_TAIL = 20;
const CHAIN_HEAD = 4;
const LOOKUP_FLAG = /^-[pvV]*[vV][pvV]*$/; // `command -v`, `-V`, `-pv`: a lookup, no run
export function commandWordsOf(cmd: Cmd, assigns: Map<string, string>, events: AssignEvent[], headers = false, bodyEnd?: (at: number) => number | undefined): Cand[] {
  const w = cmd.words;
  let brace = -1; // the next `{` word, found once
  const braceAfter = (k: number): number => {
    if (brace <= k) { brace = k + 1; while (brace < w.length && (w[brace] as Tok).raw !== '{') brace++; }
    return brace < w.length ? brace : -1;
  };
  const assign = (tok: Tok): boolean => noteAssign(assigns, events, tok, bodyEnd?.(tok.s));
  const out: Cand[] = [];
  const dq = (k: number): string => dqTok(w[k] as Tok);
  let wrapper: string | null = null;
  let afterFlag = false;
  let lookup = false;
  let maybeValue = false; // the wrapper word just read may be the previous flag's value (`env -u command -v git push`)
  let k = 0;
  const chain: string[] = [];
  const make = (at: number, via: string | null): Cand => { const word = dq(at); return new Cand(cmd, at, word, normCmd(word, assigns), via, chain.length ? chain.slice() : NO_CHAIN); };
  const cand = (at: number, via: string | null): Cand => { const c = make(at, via); out.push(c); return c; };
  // Each command word holds the words after it, so a chain of prefixes costs their square. Past CHAIN_MAX the words are
  // walked and not held, but for the last few (the command behind the chain), and the command says it is too long to read.
  const late: [number, string | null][] = [];
  let prefixes = 0;
  // An `eval` is read again as a script of the words after it, so the ones inside are found there. The first and the last
  // are held (the first may be a flag's value); one between them that the first's script may not reach leaves it unread.
  let firstEval: Cand | null = null;
  let lastEval: Cand | null = null;
  let droppedAt = -1;
  const seen = (at: number, via: string | null): string => {
    const name = normCmd(dq(at), assigns);
    if (name === 'eval') {
      if (!firstEval) firstEval = make(at, via);
      else { if (lastEval) droppedAt = lastEval.at; lastEval = make(at, via); }
    } else if (out.length < CHAIN_MAX) cand(at, via); else late.push([at, via]);
    return name;
  };
  // Every word after the first `eval`, up to the last dropped one, is another `eval` or leads to the next
  const reached = (from: number, to: number): boolean => {
    for (let j = from + 1; j <= to; j++) {
      const word = dq(j);
      if (word !== '--' && !WRAPPERS.has(normCmd(word, assigns)) && !ASSIGN.test((w[j] as Tok).raw)) return false;
    }
    return true;
  };
  const prefix = (name: string): void => {
    wrapper = name;
    prefixes++;
    if (chain.length < CHAIN_MAX || !chain.includes(name)) chain.push(name);
  };
  const lead = events.length; // the leading assignments: a PREFIX of the command word after them (`H=/x rm $H` expands the old H)
  for (; k < w.length; k++) {
    const raw = (w[k] as Tok).raw;
    if (!wrapper) {
      if (ASSIGN.test(raw)) { assign(w[k] as Tok); continue; }
      if (KEYWORDS.has(raw)) continue;
      // a header's words are no command, so the body's first one is still read: `function a b {`, `function -T d {`,
      // PowerShell's `filter d {` and its `begin` / `process` / `end` blocks
      // (second readings alone: the first one keeps the header's words, as 3.28.0 did)
      if (headers && /^(?:function|filter)$/i.test(raw)) {
        const open = braceAfter(k);
        if (open >= 0) { k = open; continue; }
        if (raw === 'function') { k++; continue; }
      }
      if (headers && /^(?:begin|process|end)$/i.test(raw) && (w[k + 1] as Tok | undefined)?.raw === '{') continue;
      const name = seen(k, null);
      if (WRAPPERS.has(name)) { prefix(name); maybeValue = false; afterFlag = false; continue; }
      if (RUN_TOOLS.has(name) && w[k + 1] && dq(k + 1) === 'run') { prefix(name); afterFlag = false; k++; continue; }
      break;
    }
    const word = dq(k);
    // `time` is the shell's reserved word, not a program: it takes a whole pipeline, a keyword included (`time until
    // gh pr merge; do ...; done`, the seventh R015 review)
    if (wrapper === 'time' && KEYWORDS.has(raw)) continue;
    // `command -v` / `-V` looks the words after it up and runs none of them (the source-protocol snippet's PATH check,
    // `for T in git tr ...; do command -v "$T"`, read as an unknown git call once a loop name took its list)
    if (wrapper === 'command' && !maybeValue && LOOKUP_FLAG.test(word)) { lookup = true; break; }
    if (word.startsWith('-')) { afterFlag = true; continue; }
    if (/^\d[\w.]*$/.test(word) || ASSIGN.test(raw)) { afterFlag = false; continue; }
    const name = seen(k, wrapper);
    if (WRAPPERS.has(name)) { maybeValue = afterFlag; prefix(name); afterFlag = false; continue; }
    if (RUN_TOOLS.has(name) && w[k + 1] && dq(k + 1) === 'run') { prefix(name); afterFlag = false; k++; continue; }
    if (afterFlag) { afterFlag = false; continue; } // perhaps the flag's value: the next word may be the command
    break;
  }
  for (const [at, via] of late.slice(-CHAIN_TAIL)) cand(at, via);
  if (prefixes > CHAIN_MAX || late.length > CHAIN_TAIL) {
    cmd.long = true;
    // unread now, so only the first words and the last are held: each one is read over the whole command again
    if (out.length > CHAIN_HEAD + CHAIN_TAIL) out.splice(CHAIN_HEAD, out.length - CHAIN_HEAD - CHAIN_TAIL);
  }
  for (const held of [firstEval, lastEval] as (Cand | null)[]) {
    if (!held) continue;
    let i = out.length;
    while (i && (out[i - 1] as Cand).at > held.at) i--;
    out.splice(i, 0, held);
  }
  if (droppedAt >= 0 && !reached((firstEval as unknown as Cand).at, droppedAt)) cmd.long = true;
  // A runner the lists above do not name (`xcrun git push`, `bundle exec`, `op run --`, `direnv exec .`, `flock`,
  // `setsid`): a bare `git` word after a head that only prints, reads or edits data is the call, so a runner the
  // stack never heard of does not hide it (2.1.6 re-verify 4 R4-M2 - the base gated any word sequence that reached
  // git). A package runner counts only right after its run / exec verb: `npm run lint -- --fix git x` names a script
  // argument.
  if (out.length && k < w.length && !lookup) {
    const head = (out[out.length - 1] as Cand).name;
    if (head !== 'git' && !DATA_HEADS.has(head) && !DECLARERS.has(head) && !FINDS.has(head)) {
      const pkg = PACKAGE_RUNNERS.has(head);
      for (let j = k + 1; j < w.length; j++) {
        if (pkg && !(PACKAGE_VERBS.has(dq(k + 1)) && (j === k + 2 || (j === k + 3 && dq(k + 2) === '--')))) continue;
        const word = dq(j);
        if ((word === 'git' || /^\/.*\/git$/.test(word)) && j + 1 < w.length && /^[A-Za-z-]/.test(dq(j + 1))) { cand(j, 'runner'); break; }
      }
    }
  }
  if (out.length) for (let e = lead; e < events.length; e++) (events[e] as AssignEvent).prefix = true;
  // `export G=git`: the declarer's assignments count like the leading ones
  if (out.length && DECLARERS.has((out[out.length - 1] as Cand).name)) for (let j = k + 1; j < w.length; j++) assign(w[j] as Tok);
  // every command word reads the words after it (its lazy `args`); a `find` -exec action's reads to its `;` / `+`
  if (!out.length || !FINDS.has((out[out.length - 1] as Cand).name)) return out;
  for (let j = k + 1; j < w.length; j++) {
    if (!EXEC_ACTIONS.has(dq(j)) || j + 1 >= w.length) continue;
    const c = cand(j + 1, 'find');
    let e = j + 2;
    while (e < w.length && dq(e) !== ';' && dq(e) !== '+') e++;
    c.args = w.slice(j + 2, e);
    j = e;
  }
  return out;
}

// The index of the command word in an already-split word list (`words`, tokens as written): past `NAME=value` prefixes and
// every WRAPPERS word (and `uv run` / `poetry run` ...) with its own flags, their values and its operands - the ONE list
// the secret and read guards walk as well (2.1.6 seam review M2: the secret guard's own ten-row table missed doas, caffeinate,
// npx, `uv run`, xargs). `flagValues` names the one-letter flags of a wrapper that take a value; a wrapper with no row takes
// none, and a bare number is an operand (`caffeinate -t 5`). `eval` and `coproc` run their words as text, not as a command
// word, so a caller that reads them by name keeps them. `tokenize` splits an `env -S` string, spliced in place. At most 16
// wrappers, each word read once.
const WRAPPER_FLAGS: Record<string, WrapperFlags> = {
  timeout: { value: 'sk', long: /^--(?:signal|kill-after)$/, operands: 1 },
  gtimeout: { value: 'sk', long: /^--(?:signal|kill-after)$/, operands: 1 },
  env: { value: 'uCS', long: /^--(?:unset|chdir|split-string)$/, assigns: true, split: 'S' },
  nice: { value: 'n', long: /^--adjustment$/ },
  sudo: { value: 'ugCDhprtTU', long: /^--(?:user|group|close-from|chdir|host|prompt|role|type|command-timeout|other-user)$/, assigns: true },
  doas: { value: 'uC' },
  stdbuf: { value: 'ioe', long: /^--(?:input|output|error)$/ },
  ionice: { value: 'cnp', long: /^--(?:class|classdata|pid)$/ },
  time: { value: 'fo', long: /^--(?:format|output)$/ },
  exec: { value: 'a' },
  caffeinate: { value: 'tw' },
  xargs: { value: 'adEIiLnPsJ', long: /^--(?:arg-file|delimiter|eof|replace|max-lines|max-args|max-procs|max-chars)$/ },
  npx: { value: 'p', long: /^--(?:package|call)$/ },
};
const NOT_A_PREFIX = new Set(['eval', 'coproc']);
// The words that open a body or a group and run the command after them: a compound command's keywords, `!`, `{`, `(`.
const OPENERS = /^(?:if|then|elif|else|do|while|until|!|[({]+)$/;
// The index of the command word in `words`: past assignments, a body's keyword or a group's opener (seam delta 1: a
// subshell hid its commands from every guard - `groupsAsCuts` reads its parens as cuts for the guards that segment first),
// and every wrapper.
export function commandIndex(words: string[], tokenize: (text: string) => string[] = shellWords): number {
  const wordOf = (t: unknown): string => dequote(String(t == null ? '' : t));
  let k = 0;
  for (let n = 0; n < 16 && k < words.length; n++) {
    const w = wordOf(words[k]);
    if (OPENERS.test(w) || ASSIGN.test(w)) { k++; n--; continue; }
    // a function's header: its body's first word is the command (no guard judges a header word, so none is lost)
    if (/^(?:function|filter)$/i.test(w)) {
      const open = words.indexOf('{', k);
      if (open >= 0) { k = open + 1; n--; continue; }
    }
    if (/^(?:begin|process|end)$/i.test(w) && words[k + 1] === '{') { k += 2; n--; continue; }
    const name = w.replace(/^.*[\\/]/, '');
    const run = RUN_TOOLS.has(name) && wordOf(words[k + 1]) === 'run';
    if (!run && (!WRAPPERS.has(name) || NOT_A_PREFIX.has(name))) break;
    const row: WrapperFlags = WRAPPER_FLAGS[name] || { value: '' };
    const at = k;
    if (run) k++;
    for (k++; k < words.length; k++) {
      const a = wordOf(words[k]);
      if (name === 'command' && LOOKUP_FLAG.test(a)) return at; // a lookup: `command` is the command
      if (a === '--') { k++; break; }
      if (row.assigns && ASSIGN.test(a)) continue;
      if (!/^-./.test(a)) break;
      let val: string | null = null;
      if (a.startsWith('--')) {
        const eq = a.indexOf('=');
        const flag = eq < 0 ? a : a.slice(0, eq);
        if (eq >= 0) val = a.slice(eq + 1); else if (row.long && row.long.test(flag)) val = wordOf(words[++k]);
        if (row.split && flag === '--split-string' && val !== null) words.splice(k + 1, 0, ...tokenize(val));
        continue;
      }
      for (let i = 1; i < a.length; i++) {
        if (!row.value.includes(a[i] as string)) continue;
        val = i + 1 < a.length ? a.slice(i + 1) : wordOf(words[++k]);
        if (row.split === a[i]) words.splice(k + 1, 0, ...tokenize(val));
        break;
      }
    }
    k += row.operands || 0;
    while (k < words.length && /^\d[\w.]*$/.test(wordOf(words[k]))) k++; // a duration or count the wrapper reads
  }
  return k;
}

// ---- cd, pushd, popd: where each later write lands ---------------------------------------------------------------
// `cd` / `pushd` earlier in the command move the anchor for everything after them. A target that cannot be followed
// (`cd -`, `cd $DIR`, a relative cd from an unknown place) makes the anchor unknown, and an unknown anchor judges
// nothing relative - never guess. PowerShell spells the same move Set-Location (sl, chdir) or Push-Location, a -Path /
// -LiteralPath name optional. The verbs are found as command words (the walker above), never by a regex scan from
// every separator: the old `(?:^|&&|...)\s*(?:cd|...)` crossed newlines, so a comment block rescanned to its end from
// every line (re-verify 3 R3-M3).
const CD_VERB = 'set-location|push-location|chdir|pushd|cd|sl';
const CD_VERBS = new Set(CD_VERB.split('|'));
const POPD_VERBS = new Set(['popd', 'pop-location']);
// The cds of a parsed command, in order: { 1: the target as written, dequoted; index; end: where the subshell it runs
// in closes (undefined at the top); pushd }, and a `popd` as { index, popd, end } (2.1.6 review m4).
export function cdsOf(P: Parsed): Cd[] {
  const cds: Cd[] = [];
  for (const cmd of P.cmds) {
    // in the reading where no body ran, a cd in one moves no more than a subshell's would
    const endOf = (at: number): number | undefined => {
      const body = P.bodyEnd?.(at);
      return body === undefined || (cmd.end !== undefined && cmd.end <= body) ? cmd.end : body;
    };
    for (const c of cmd.cands) {
      const verb = c.name.toLowerCase();
      if (POPD_VERBS.has(verb)) { cds.push({ index: (cmd.words[c.at] as Tok).s, popd: true, end: endOf((cmd.words[c.at] as Tok).s) }); continue; }
      if (!CD_VERBS.has(verb)) continue;
      let a = 0;
      while (a < c.argv.length && /^-[LPe@]+$/.test(c.argv[a] as string)) a++; // `cd -P <dir>`
      if (a < c.argv.length && /^-(?:literal)?path$/i.test(c.argv[a] as string)) a++;
      if (a >= c.argv.length) continue;
      cds.push({ 0: (c.args[a] as Tok).raw, 1: c.argv[a], index: (cmd.words[c.at] as Tok).s, end: endOf((cmd.words[c.at] as Tok).s), pushd: verb === 'pushd' || verb === 'push-location' });
    }
  }
  return cds;
}
// The directory a path written at `index` resolves from: `root` moved by every cd before it, or null once a cd cannot
// be followed. `norm` turns a cd's target into a path (the guard adds its tilde and Git Bash mount spellings). A cd
// whose subshell - `( ... )`, `$( ... )`, a backtick pair - closed before `index` moved only that subshell, and a
// `popd` returns to the directory its `pushd` left (2.1.6 review m4). Compiled once per command (`anchorer`): the cds
// are folded in order with a stack of the subshells they run in, each state saved, so a query is a binary search plus
// the subshells that closed since - a fold per write made nested `cd sub && touch f` lines quadratic (R3-M3). A directory
// past MAX_PATH characters is no place a write can land (the kernel refuses the path) and resolving it again per `cd`
// is quadratic in the path itself: it becomes unknown, and `tooLong` names the cd that got there, which scanShell
// reports as unread.
export const MAX_PATH = 4096;
const SIMPLE_DIR = /^[A-Za-z0-9_][A-Za-z0-9_.@+-]*$/; // one plain path component: joined without a resolve
export function anchorer(cds: Cd[], root: string | null, norm: NormFn = unquote) {
  const at: number[] = [];
  const states: AnchorState[] = [];
  let tooLong = -1;
  let st: AnchorState = { cwd: root, pushed: null, frames: null };
  const popTo = (q: number, s: AnchorState): AnchorState => {
    if (!s.frames || s.frames.end >= q) return s; // nothing closed since: the saved state stands
    let { cwd, pushed } = s;
    let frames: AnchorFrame | null = s.frames;
    while (frames && frames.end < q) { cwd = frames.cwd; pushed = frames.pushed; frames = frames.rest; }
    return { cwd, pushed, frames };
  };
  for (const c of cds) {
    st = popTo(c.index, st);
    let { cwd, pushed, frames } = st;
    if (c.end !== undefined && (!frames || frames.end !== c.end)) frames = { end: c.end, cwd, pushed, rest: frames };
    if (c.popd) {
      if (pushed) { cwd = pushed.dir; pushed = pushed.rest; }
    } else {
      if (c.pushd) pushed = { dir: cwd, rest: pushed };
      const t = norm(c[1] as string);
      if (t === '-' || isVar(t) || (cwd === null && !path.isAbsolute(t))) cwd = null;
      else if (SIMPLE_DIR.test(t) && path.isAbsolute(cwd as string)) cwd = (cwd as string).endsWith(path.sep) ? (cwd as string) + t : (cwd as string) + path.sep + t;
      else if (t === '..' && path.isAbsolute(cwd as string)) cwd = path.dirname(cwd as string);
      else cwd = path.isAbsolute(t) ? path.resolve(t) : path.resolve(cwd as string, t);
      if (cwd !== null && cwd.length > MAX_PATH) { cwd = null; if (tooLong < 0) tooLong = c.index; }
    }
    st = { cwd, pushed, frames };
    at.push(c.index);
    states.push(st);
  }
  const f = (index: number): string | null => {
    let lo = 0;
    let hi = at.length - 1;
    let k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if ((at[mid] as number) < index) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    return k < 0 ? root : popTo(index, (states[k] as AnchorState)).cwd;
  };
  f.tooLong = tooLong;
  return f;
}
// anchorAt(cds, index, root, norm) - the same answer through a compiled anchorer, cached per (cds, norm, root): the
// callers query it once per write.
const anchorCache = new WeakMap<Cd[], Map<NormFn, Map<string | null, Anchor>>>();
export function compiledAnchor(cds: Cd[], root: string | null, norm: NormFn = unquote): Anchor {
  let byNorm = anchorCache.get(cds);
  if (!byNorm) anchorCache.set(cds, (byNorm = new Map()));
  let byRoot = byNorm.get(norm);
  if (!byRoot) byNorm.set(norm, (byRoot = new Map()));
  let f = byRoot.get(root);
  if (!f) byRoot.set(root, (f = anchorer(cds, root, norm)));
  return f;
}
export function anchorAt(cds: Cd[], index: number, root: string | null, norm: NormFn = unquote): string | null {
  return compiledAnchor(cds, root, norm)(index);
}
