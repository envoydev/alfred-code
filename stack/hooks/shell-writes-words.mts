// shell-writes-words.mts - the command words of a parsed command (Cand, commandWordsOf).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { AssignEvent, Cmd } from './shell-writes-types.mts';
import { dequote, subsIn } from './shell-writes-quote.mts';
import { normCmd, type Tok } from './shell-writes-tok.mts';
import { ASSIGN, ASSIGN_NAME, CHAIN_HEAD, CHAIN_MAX, CHAIN_TAIL, DATA_HEADS, DECLARERS, EXEC_ACTIONS, FINDS, KEYWORDS, LOOKUP_FLAG, NO_CHAIN, PACKAGE_RUNNERS, PACKAGE_VERBS, RUN_TOOLS, WRAPPERS } from './shell-writes-words-constants.mts';
// Handed on for shell-writes-find.mts, which reads it here.
export { commandIndex } from './shell-writes-command-index.mts';

// A variable assigned a LITERAL earlier in the same command is not unknowable (noteAssign) - `SP=/tmp/x` then `rm -rf "$SP"/*` is
// judgeable, and reading it as unjudgeable is how a real out-of-tree write would have walked through. Only literal
// values are taken - read as the shell reads the word (`G=g"i"t` is `git`, re-verify 3 R3-m6), before a command or
// after `export` / `local` / `declare` / `typeset` / `readonly`; anything carrying another expansion stays unresolved,
// and an unresolved variable is never judged.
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
// The command words of one simple command: { at (its index in words), name (normalised), word (dequoted), via (the
// wrapper before it, if any), args (the argument words that command reads: to the end of the simple command, or to
// an -exec action's `;` / `+`) }.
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
