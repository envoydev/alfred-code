// shell-writes-walk.mts - the command walker: one pass over a command into its words and operators (parseShell, groupsAsCuts).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import type { AssignEvent, Body, Cmd, Ctx, Elem,LexResult, Parsed, PFrame, Reading, Redir, Span, StackEntry } from './shell-writes-constants.mts';
import { lexShell } from './shell-writes-lex.mts';
import { quotedSpans, sortedByStart, spanTest } from './shell-writes-quote.mts';
import { bodiesOf, bodyLookup, cdsOf, commandWordsOf } from './shell-writes-words.mts';

// ---- the command walker ------------------------------------------------------------------------------------------
// ONE pass over a command (heredoc bodies and comments blanked, continuations joined) into its words and operators,
// grouped into SIMPLE COMMANDS (the words between `;`, `&&`, `||`, `&`, `|`, a newline or a paren) and LIST ELEMENTS
// (a pipeline: simple commands joined by `|`). A quoted span is part of the word it sits in; `$( ... )`, a backtick
// pair and `<( ... )` / `>( ... )` are commands of their own inside the word that holds them; `$(( ... ))` and
// `${ ... }` are part of the word. Each simple command knows its words, its redirections ({ op, at, target }), its list
// element, its pipeline stage and the subshell it runs in (`end`: where that subshell closes, undefined at the top).
// Its COMMAND WORDS are found after the fact: the first word past assignments and the keywords that open a body
// (`then`, `do`, `!`, `{`, ...), and past each wrapper that runs the next word as the command (`sudo`, `env`, `nice`,
// `timeout`, `xargs`, `command`, `exec`, `eval`, `uv run`, ...) - with its flags, and a flag's value word, which is
// taken as a command word as well, since the text alone cannot say which it is (`sudo -u root rm x`) - and the word
// after `find`'s `-exec` / `-execdir` / `-ok`. A command word may be spelled by path (`/bin/rm`), escaped (`\cp`),
// quoted (`'git'`), split (`gi""t`), with `.exe`, or through a variable assigned a literal earlier in the same command
// (`GIT=git; $GIT commit`); on macOS and Windows, whose file systems fold case, `Git` runs git (re-verify 3 R3-m6).
export const WRAPPERS = new Set(['sudo', 'doas', 'env', 'xargs', 'time', 'nohup', 'nice', 'ionice', 'stdbuf', 'timeout', 'gtimeout', 'caffeinate',
  'command', 'exec', 'builtin', 'eval', 'coproc', 'npx', 'bunx', 'chronic', 'unbuffer', 'setsid', 'busybox', 'toybox']);
export const RUN_TOOLS = new Set(['uv', 'poetry', 'pipenv', 'pdm', 'hatch', 'rye']);
// Heads whose later words are data or files, never a command they run: `echo git push`, `grep git log`, `man git x`.
export const DATA_HEADS = new Set(['echo', 'printf', 'cat', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'ls', 'll', 'man', 'which', 'whereis', 'type',
  'sed', 'awk', 'gawk', 'head', 'tail', 'less', 'more', 'diff', 'wc', 'tee', 'touch', 'mkdir', 'rm', 'cp', 'mv', 'ln', 'open', 'code', 'vim', 'vi',
  'nano', 'emacs', 'jq', 'gh', 'node', 'python', 'python3', 'ruby', 'perl', 'curl', 'wget', 'cd', 'pushd', 'test', 'true', 'false', 'read', 'set',
  'unset', 'alias', 'source', 'sort', 'uniq', 'cut', 'tr', 'stat', 'file', 'basename', 'dirname', 'realpath', 'readlink', 'chmod', 'chown',
  'tig', 'lazygit', 'make', 'cmake', 'tar', 'zip', 'unzip', 'ssh', 'scp', 'rsync', 'docker', 'kubectl', 'dotnet', 'cargo', 'go']);
export const PACKAGE_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
export const PACKAGE_VERBS = new Set(['run', 'exec', 'dlx', 'x']);
export const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'fi', 'done', 'esac']);
export const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
export const EXEC_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir']);
export const FOLDS_CASE = process.platform === 'darwin' || process.platform === 'win32';
const VAR_WORD = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/;
export const NO_CHAIN: readonly string[] = Object.freeze([]);
const NO_REDIRS = Object.freeze([]) as unknown as Redir[];
// One word of a parsed command: where it stands, its text as written (`raw`, cut on first use) and dequoted (`dq`).
export class Tok {
  src: string; s: number; e: number; lex: LexResult | null; dq: string | undefined; _raw: string | undefined;
  constructor(src: string, s: number, e: number, lex?: LexResult | null) { this.src = src; this.s = s; this.e = e; this.lex = lex || null; this.dq = undefined; this._raw = undefined; }
  get raw() { return this._raw === undefined ? (this._raw = this.src.slice(this.s, this.e)) : this._raw; }
}
// The walker's character classes: 0 a plain word character, 1 a blank (never a newline, which ends a list element),
// 2 a character the walker reads one at a time (quotes, escapes, operators, parens, `$`, backtick, redirections).
const CHAR_CLASS = new Uint8Array(128);
for (const ch of ' \t\r\f\v') CHAR_CLASS[ch.charCodeAt(0)] = 1;
for (const ch of '\n;&|()`$<>"\'\\') CHAR_CLASS[ch.charCodeAt(0)] = 2;
export const MAX_NEST = 256; // subshells nested deeper than this are unread - no real command opens 256 parens

export function normCmd(word: string, assigns?: Map<string, string> | null): string {
  let w = word;
  const v = assigns && VAR_WORD.exec(w);
  if (v && assigns.has(v[1] as string)) w = assigns.get(v[1] as string) as string;
  let base = w.slice(w.lastIndexOf('/') + 1);
  if (process.platform === 'win32') base = base.slice(base.lastIndexOf('\\') + 1);
  if (/\.exe$/i.test(base)) base = base.slice(0, -4);
  return FOLDS_CASE ? base.toLowerCase() : base;
}

// With no `reading` the command is read as release 3.28.0 read it, a function body in place: the first reading, for every
// caller. A second reading, asked for by name, may only ADD a target or a doubt to it: 'headers' reads the words behind a
// function's header, and 'bodies' does too and takes no body as run.
const PARENS = /\([ \t\r\n\\]*\)/;
const HEADED = /(?<![\w-])(?:function|filter)(?=[ \t\\])|(?<![\w-])(?:begin|process|end)[ \t\r\n]*\{|(?:^|[;&|(\n]|(?<![\w-])(?:then|do|else))[ \t]*\{[^ \t\r\n}]/i;
export function secondReadings(command: string): Reading[] {
  if (HEADED.test(command)) return ['headers', 'bodies'];
  return PARENS.test(command) ? ['bodies'] : [];
}
// Each command word holds the words after it, so a long run of wrappers costs their square, and a second reading
// would hold all of it again: past this it is not read, and its caller says so.
const HEAVY = 10_000_000;
export function tooHeavy(cmds: Cmd[]): boolean {
  let held = 0;
  for (const cmd of cmds) held += cmd.cands.length * cmd.words.length;
  return held > HEAVY;
}
// A plain `{ }` body whose one name is called by the next command, and written nowhere else, did run: the first reading is
// the true one for it. No call is resolved - the name counts as a word wherever it stands, a quoted one too.
// Not plain: a part of it may not run, or what it sets may not outlive it.
const NOT_PLAIN = /(?<![\w./-])(?:local|declare|typeset|integer|float|private|set|exec|alias|return|exit|if|case|while|until|for|select)(?![\w./-])|\||(?<!&)&(?!&)|[({]|&&[^;\n]*(?:=|\b(?:cd|pushd|popd)\b)/;
// a command word that is quoted or an expansion may be any of those (`$r`, `ret"urn"`)
const HIDDEN_WORD = /(?:^|[;\n]|&&)[ \t\r]*[^\s;=&]*["'$`\\]/;
// A definition is a command of its own at the top level only where nothing before it opens a frame or decides whether it
// runs: no group, substitution, pipe, `&`, redirection to a heredoc, comment or branch. Plain quoted strings are blanked,
// and so are `${NAME}` and a `$( )` of plain words: each is closed where it stands.
const QUOTED = /'[^'\n]*'|"[^"\\$`\n]*"|\$\{\w+\}|\$\([\w./ -]*\)/g;
const UNSURE = /["'`(){}|&#\\]|<<|(?<![\w./-])(?:if|while|until|for|case|select|then|do|set|exec|alias|return|exit|eval|source|trap|unset|readonly|shopt|setopt)(?![\w./-])/;
const HEADER = /(?:^|[;\n])[ \t\r\n]*(?:function[ \t]+)?[\w-]+[ \t]*(?:\([ \t]*\))?[ \t\r\n]*$/;
const HEADER_SPAN = 200;
const RESERVED = /^(?:time|if|then|else|elif|fi|do|done|case|esac|for|select|while|until|function|coproc|command|builtin|eval|exec|exit|return|test)$/;
const PLAIN_SPAN = 500; // a longer body is not looked through: nested ones would cost their square
const NEXT_COMMAND = /[ \t\r]*[;\n][ \t\r\n]*/y;
const PLAIN_ARG = /[ \t]+[\w./-]+/y;
const COMMAND_END = /[ \t\r]*(?:;|\n|&&|$)/y;
function markRan(command: string, bodies: Body[]): void {
  const uses = new Map<string, number>();
  for (const [word] of command.matchAll(/[^\s;&|(){}<>"'`$=]+/g)) uses.set(word, (uses.get(word) || 0) + 1);
  const blanked = command.replace(QUOTED, (quoted) => ' '.repeat(quoted.length));
  const found = blanked.search(UNSURE);
  const unsure = found < 0 ? command.length : found;
  for (const body of bodies) {
    const name = body.names.length === 1 ? body.names[0] as string : '';
    if (!name || command[body.from] !== '{' || uses.get(name) !== 2 || body.to - body.from > PLAIN_SPAN || RESERVED.test(name)) continue;
    const inside = command.slice(body.from + 1, body.to);
    if (NOT_PLAIN.test(inside) || HIDDEN_WORD.test(inside)) continue;
    const start = Math.max(0, body.from - HEADER_SPAN);
    const header = HEADER.exec(command.slice(start, body.from));
    if (!header || (start > 0 && header.index === 0) || start + header.index > unsure) continue;
    NEXT_COMMAND.lastIndex = body.to + 1;
    if (!NEXT_COMMAND.test(command) || !command.startsWith(name, NEXT_COMMAND.lastIndex)) continue;
    let at = NEXT_COMMAND.lastIndex + name.length;
    for (PLAIN_ARG.lastIndex = at; PLAIN_ARG.test(command);) at = PLAIN_ARG.lastIndex;
    COMMAND_END.lastIndex = at;
    body.ran = COMMAND_END.test(command);
  }
}
export function parseShell(command: string, opts: { assigns?: Map<string, string>; reading?: Reading | undefined } = {}): Parsed {
  const headers = !!opts.reading;
  const n = command.length;
  const lex = lexShell(command, false, false); // the caller blanked its heredoc bodies
  const spans = sortedByStart(lex.spans);
  // a `${ }`, `$(( ))` or `$[ ]` region (lexShell's `regions`) is part of its word: its text is data, but a `$( )` or a
  // backtick inside it still runs - each region on this stack ends at its last char
  let region: number[] = [];
  const inQuotes = spanTest(spans);
  const cmds: Cmd[] = [];
  const elems: Elem[] = [];
  const frames: PFrame[] = [];
  let depth = 0;
  let tooDeep = false;
  const newCtx = (from: number, frame: PFrame | null): Ctx => ({ cmd: null, from, cmds: [], frame, stage: 0, kwOnly: false, pattern: null, cases: 0, caseAt: null });
  let ctx = newCtx(0, null);
  const stack: StackEntry[] = [];
  let wStart = -1;
  let redir: Redir | null = null;
  const cmdOf = () => {
    if (!ctx.cmd) {
      ctx.cmd = { words: [], redirs: NO_REDIRS, frame: ctx.frame, stage: ctx.stage, elem: null, cands: [], index: cmds.length, end: undefined };
      ctx.kwOnly = true; // every word of the command so far is a keyword (`if`, `then`, `!`...)
      cmds.push(ctx.cmd);
      ctx.cmds.push(ctx.cmd);
    }
    return ctx.cmd;
  };
  let glued = 0; // zsh braces glued to a word (`{rm a}`) that are still open
  const endWord = (i: number): void => {
    if (wStart < 0) return;
    // zsh runs `{rm a}` as a group: the glued brace is a word of its own, and its closer is no part of the last one
    if (headers && !redir && command[wStart] === '{' && i - wStart > 1 && (!ctx.cmd || ctx.kwOnly || ctx.cmd.words[0]?.raw === 'function')) {
      const rest = command.slice(wStart + 1, i);
      if (rest[0] !== '}' && !rest.includes(',') && !rest.includes('..')) { cmdOf().words.push(new Tok(command, wStart, wStart + 1, lex)); wStart++; glued++; }
    }
    if (glued && command[i - 1] === '}') {
      // looked for in this word alone: a search to the next brace anywhere made a run of such words quadratic
      if (!command.slice(wStart, i - 1).includes('{')) { glued--; i--; if (i <= wStart) { wStart = -1; return; } }
    }
    const t = new Tok(command, wStart, i, lex);
    wStart = -1;
    if (redir) { redir.target = t; const cmd = cmdOf(); if (cmd.redirs === NO_REDIRS) cmd.redirs = []; cmd.redirs.push(redir); redir = null; return; }
    const own = cmdOf();
    own.words.push(t);
    const lead = ctx.kwOnly;
    if (!KEYWORDS.has(t.raw)) ctx.kwOnly = false; // a flag, not a walk of the words: a long command stays linear
    // `case` as a command word opens arms whose `)` close nothing; `esac` closes it wherever it stands (`case a in esac`)
    // in a pattern, `esac` ends the case only as its first word with no `(` before it (`(esac)` is a pattern)
    const endsCase = !ctx.pattern || (!ctx.pattern.seen && !ctx.pattern.paren);
    if (ctx.pattern) ctx.pattern.seen = true;
    if (t.raw === 'case' && lead && !ctx.pattern) { ctx.cases = (ctx.cases || 0) + 1; ctx.caseAt = { cmd: own, at: own.words.length }; }
    else if (t.raw === 'esac' && ctx.cases > 0 && endsCase) { ctx.cases--; ctx.pattern = null; ctx.caseAt = null; }
    else if (t.raw === 'in' && ctx.caseAt && ctx.caseAt.cmd === ctx.cmd && ctx.cmd.words.length === ctx.caseAt.at + 2) {
      ctx.caseAt = null;
      patternStarts(ctx.cmd.words.length);
    }
  };
  // A case arm's pattern - from `case WORD in` or `;;` to its `)` - is matched, never run: its words are no command
  // (`[/])` read as a script run by its path, `git)` as a git call). `from` is where they start in the `case` command.
  const patternStarts = (from: number): void => { ctx.pattern = { cmd: ctx.cmd, from, cmdFrom: cmds.length, seen: false }; };
  const patternBroken = (newline: boolean): void => { if (ctx.pattern && (!newline || ctx.pattern.seen)) ctx.pattern = null; };
  const patternEnds = () => {
    const p = ctx.pattern;
    if (!p) return;
    ctx.pattern = null;
    if (p.cmd) p.cmd.words.splice(p.from);
    // a `$( )` in a pattern runs, so only this level's commands are cleared
    for (let k = p.cmdFrom; k < cmds.length; k++) if ((cmds[k] as Cmd).frame === ctx.frame) (cmds[k] as Cmd).words = [];
  };
  const endCmd = () => { ctx.cmd = null; };
  const endElem = (at: number, next: number): void => {
    endCmd();
    redir = null;
    if (ctx.cmds.length) {
      const el = { from: ctx.from, to: at, cmds: ctx.cmds };
      for (const c of ctx.cmds) c.elem = el;
      elems.push(el);
    }
    ctx.cmds = [];
    ctx.from = next;
    ctx.stage = 0;
  };
  const open = (kind: string, i: number, len: number): PFrame => {
    // the commands made while a frame is open are its own, a contiguous run of indexes [cmdFrom, cmdTo)
    const frame = { kind, open: i, close: undefined, parent: ctx.frame, cmdFrom: cmds.length, cmdTo: undefined };
    frames.push(frame);
    if (++depth > MAX_NEST) tooDeep = true;
    stack.push({ frame, ctx, wStart, redir, region });
    region = [];
    if (kind === '(') { endElem(i, i + len); (stack[stack.length - 1] as StackEntry).ctx = ctx; }
    ctx = newCtx(i + len, frame);
    wStart = -1;
    redir = null;
    return frame;
  };
  // Past MAX_NEST a substitution is word text to the lexer's close of it: the reading is unread anyway (`tooDeep`), and
  // building every deeper command made a 48,000-character nest quadratic (the tenth review). -1 below the cap.
  let subClose: Map<number, number> | null = null;
  const deepSkip = (i: number): number => {
    if (depth < MAX_NEST) return -1;
    if (!subClose) subClose = new Map(lex.allSubs);
    const e = subClose.get(i);
    if (e === undefined) return -1;
    tooDeep = true;
    if (wStart < 0) wStart = i;
    return e;
  };
  const close = (i: number): void => {
    const top = stack.pop() as StackEntry;
    depth--;
    endWord(i);
    endElem(i, i + 1);
    top.frame.close = i;
    top.frame.cmdTo = cmds.length;
    ctx = top.ctx;
    region = top.region || [];
    if (top.frame.kind === '(') { ctx.from = i + 1; wStart = -1; redir = top.redir; return; }
    // a substitution is part of the word that holds it: that word runs on past the closing mark
    wStart = top.wStart >= 0 ? top.wStart : top.frame.open;
    redir = top.redir;
  };
  let sp = 0;
  for (let i = 0; i < n; i++) {
    while (region.length && i > (region[region.length - 1] as number)) region.pop();
    if (region.length) {
      if (i === region[region.length - 1]) { region.pop(); continue; } // the region's last char
      while (sp < spans.length && (spans[sp] as Span)[0] < i) sp++;
      if (sp < spans.length && (spans[sp] as Span)[0] === i) { i = Math.max(i, (spans[sp] as Span)[1] - 1); sp++; continue; }
      const r = command[i];
      if (r === '\\') { i++; continue; }
      if (r === '$' && (command[i + 1] === '(' || command[i + 1] === '{' || command[i + 1] === '[')) {
        const e = lex.regions.get(i);
        if (e !== undefined) { region.push(e); i++; continue; }
        if (command[i + 1] === '(') { const e = deepSkip(i); if (e >= 0) i = e; else { open('$(', i, 2); i++; } }
        continue;
      }
      if (r === '`') {
        if (stack.length && (stack[stack.length - 1] as StackEntry).frame.kind === '`') close(i);
        else { const e = deepSkip(i); if (e >= 0) i = e; else open('`', i, 1); }
      }
      continue;
    }
    // a quoted span first: one resuming after a substitution starts on any character (`"$(date) is; now"`), and the
    // runs below read past it (the fuzzer's fourth pass)
    while (sp < spans.length && (spans[sp] as Span)[0] < i) sp++;
    if (sp < spans.length && (spans[sp] as Span)[0] === i) { // a quoted span: part of the word, whatever it holds
      if (wStart < 0) wStart = i;
      i = Math.max(i, (spans[sp] as Span)[1] - 1);
      sp++;
      continue;
    }
    const code = command.charCodeAt(i);
    const cls = code < 128 ? CHAR_CLASS[code] : 0;
    const next = sp < spans.length ? (spans[sp] as Span)[0] : n; // a run stops where the next span starts
    if (cls === 0) { // a run of plain word characters
      if (wStart < 0) wStart = i;
      let j = i + 1;
      while (j < next) { const k = command.charCodeAt(j); if (k < 128 && CHAR_CLASS[k] !== 0) break; j++; }
      i = j - 1;
      continue;
    }
    if (cls === 1) { // a run of blanks
      endWord(i);
      let j = i + 1;
      while (j < next && CHAR_CLASS[command.charCodeAt(j)] === 1) j++;
      i = j - 1;
      continue;
    }
    const c = command[i];
    if (c === '\\') { if (wStart < 0) wStart = i; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { endWord(i); continue; }
    if (c === ';' && ctx.cases > 0 && (command[i + 1] === ';' || command[i + 1] === '&')) { // `;;`, `;&`, `;;&` end an arm
      endWord(i);
      const len = command[i + 1] === ';' && command[i + 2] === '&' ? 3 : 2;
      endElem(i, i + len);
      i += len - 1;
      patternStarts(0);
      continue;
    }
    if (c === '\n' || c === ';') { endWord(i); patternBroken(c === '\n'); endElem(i, i + 1); continue; }
    if (c === '&') {
      endWord(i);
      if (command[i + 1] !== '>') patternBroken(false);
      if (command[i + 1] === '&') { endElem(i, i + 2); i++; continue; }
      if (command[i + 1] === '>') { // `&>` / `&>>` - both streams to a file
        const two = command[i + 2] === '>';
        redir = { op: two ? '&>>' : '&>', at: i + 1, target: null };
        i += two ? 2 : 1;
        continue;
      }
      endElem(i, i + 1);
      continue;
    }
    if (c === '|') {
      endWord(i);
      if (command[i + 1] === '|') { patternBroken(false); endElem(i, i + 2); i++; continue; }
      if (command[i + 1] === '&') i++;
      endCmd();
      redir = null;
      ctx.stage++;
      continue;
    }
    if (c === '(') {
      // a case pattern's own `(` (`(a) ...`) opens nothing
      if (ctx.pattern && !ctx.pattern.seen && wStart < 0 && (!ctx.cmd || (ctx.cmd === ctx.pattern.cmd && ctx.cmd.words.length === ctx.pattern.from))) { ctx.pattern.paren = true; continue; }
      // `NAME=( ... )` / `NAME+=( ... )` is an ARRAY assignment, never a subshell: `LIVE=(<file>.md)` ran the file as a
      // script and blocked a read-only scan as a write to '/' (audit 2026-10-10, session 5e550036).
      if (wStart >= 0 && /^[A-Za-z_]\w*\+?=$/.test(command.slice(wStart, i))) {
        let lvl = 0; let j = i; let q = sp;
        for (; j < n; j++) {
          while (q < spans.length && (spans[q] as Span)[0] < j) q++;
          if (q < spans.length && (spans[q] as Span)[0] === j) { j = Math.max(j, (spans[q] as Span)[1] - 1); q++; continue; }
          if (command[j] === '\\') { j++; continue; }
          if (command[j] === '(') lvl++;
          else if (command[j] === ')' && --lvl === 0) break;
        }
        i = Math.min(j, n - 1);
        continue;
      }
      endWord(i); open('(', i, 1); continue;
    }
    if (c === ')') {
      endWord(i);
      // a `case` arm's `)` - at the top, or inside a substitution whose `case` is open - ends its pattern: a command
      // starts after it; any other closes the context it is in
      if (stack.length && !(ctx.cases > 0)) { close(i); continue; }
      patternEnds();
      endElem(i, i + 1);
      continue;
    }
    if (c === '`') {
      if (stack.length && (stack[stack.length - 1] as StackEntry).frame.kind === '`') { close(i); continue; }
      const e = deepSkip(i);
      if (e >= 0) { i = e; continue; }
      open('`', i, 1);
      continue;
    }
    if (c === '$') {
      const d = command[i + 1];
      if (d === '(' || d === '{' || d === '[') { // `$((` arithmetic, `${ }`, `$[ ]`: part of the word, as lexShell reads it
        const e = lex.regions.get(i);
        if (e !== undefined || d === '{') {
          if (wStart < 0) wStart = i;
          region.push(e !== undefined ? e : n - 1);
          i++;
          continue;
        }
      }
      if (d === '(') { const e = deepSkip(i); if (e >= 0) { i = e; continue; } open('$(', i, 2); i++; continue; }
      if (wStart < 0) wStart = i;
      continue;
    }
    if (c === '<' || c === '>') {
      if (wStart >= 0) {
        let digits = true;
        for (let k = wStart; k < i; k++) if ((command[k] as string) < '0' || (command[k] as string) > '9') { digits = false; break; }
        if (digits && i - wStart <= 4) wStart = -1; else endWord(i); // a short digit word is the redirect's fd
      }
      const d = command[i + 1];
      if (d === '(') { open(c === '<' ? '<(' : '>(', i, 2); i++; continue; } // a process substitution
      let op = c;
      if (c === '>') {
        if (d === '>') op = '>>'; else if (d === '|') op = '>|'; else if (d === '&') op = '>&';
      } else if (d === '<') {
        op = command[i + 2] === '<' ? '<<<' : (command[i + 2] === '-' ? '<<-' : '<<');
      } else if (d === '>') op = '<>'; else if (d === '&') op = '<&';
      redir = { op, at: i, target: null };
      i += op.length - 1;
      continue;
    }
    if (wStart < 0) wStart = i;
  }
  endWord(n);
  while (stack.length) { // an unclosed substitution or subshell: what it holds is still read, in no subshell
    const top = stack.pop() as StackEntry;
    endElem(n, n);
    top.frame.cmdTo = cmds.length;
    ctx = top.ctx;
  }
  endElem(n, n);
  const assigns = opts.assigns || new Map<string, string>();
  const assignEvents: AssignEvent[] = [];
  const bodies = opts.reading === 'bodies' ? bodiesOf(command, spans.concat(lex.comments)) : [];
  const bodyAt = bodies.length ? bodyLookup(bodies) : undefined;
  if (bodyAt) markRan(command, bodies);
  // the end of the innermost body around `at` that is not sure to have run
  const bodyEnd = bodyAt ? (at: number): number | undefined => {
    let body = bodyAt(at);
    while (body?.ran) body = body.outer;
    return body?.to;
  } : undefined;
  for (let k = 0; k < cmds.length; k++) {
    const c = cmds[k] as Cmd;
    c.end = c.frame ? c.frame.close : undefined;
    c.cands = commandWordsOf(c, assigns, assignEvents, headers, bodyEnd);
  }
  const P: Parsed = { command, spans, inQuotes, cmds, elems, frames, tooDeep, assigns, assignEvents, cds: [] };
  if (bodyEnd) { P.bodies = bodies; P.bodyAt = bodyAt; P.bodyEnd = bodyEnd; }
  P.cds = cdsOf(P);
  // The first reading also names the command words behind a header, after its own and after the cds and values were read:
  // a word more for every guard to judge, and nothing 3.28.0 read is changed by it.
  if (!headers && HEADED.test(command)) {
    for (const c of cmds) {
      const own = new Set(c.cands.map((x) => x.at));
      for (const more of commandWordsOf(c, new Map(assigns), [], true)) if (!own.has(more.at)) c.cands.push(more);
    }
  }
  return P;
}
// A subshell or a group's own parens read as `;`, the same width: `(cd d && rm -rf x)` is `;cd d && rm -rf x;`, so a
// guard that cuts a command at its separators sees each command as a segment of its own, with no `(` glued to the
// first word and no `)` glued to the last (seam delta 1: a subshell hid its commands from every guard). A paren that
// belongs to a substitution (`$(`, `<(`, `>(`), an array assignment (`a=(`), an escape (`\(` of find) or a quoted span is
// text and stays, and so is the `)` that closes one. One pass, linear; a `)` with no `(` (a case pattern) reads as a cut.
export function groupsAsCuts(text: string): string {
  if (!/[()]/.test(text)) return text;
  const quoted = new Uint8Array(text.length);
  for (const [a, b] of quotedSpans(text)) quoted.fill(1, a, Math.min(b, text.length));
  const stack: boolean[] = [];
  let out = null as string[] | null;
  const cut = (i: number): void => { if (out === null) out = text.split(''); out[i] = ';'; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (quoted[i]) continue;
    if (c === '(') {
      const kept = i > 0 && '$<>='.includes(text[i - 1] as string);
      stack.push(kept);
      if (!kept) cut(i);
    } else if (c === ')') {
      if (!stack.pop()) cut(i);
    }
  }
  return out === null ? text : out.join('');
}
