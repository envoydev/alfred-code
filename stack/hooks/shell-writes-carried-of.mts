// shell-writes-carried-of.mts - carriedOf: the scripts one command hands to a shell, read from its words, one reader per kind of command word.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Cand, Carried, Cmd, Elem, Expanded, Heredoc, Parsed, PFrame, Run, ScanOpts, Tok } from './shell-writes-types.mts';
import { MAKES, PACKAGE_MANAGERS, PARAM_E, QUAL_AFTER, SHELLS, STDIN_FILE } from './shell-writes-constants.mts';
import { lexShell } from './shell-writes-lex.mts';
import { dequote } from './shell-writes-quote.mts';
import { compiledAnchor } from './shell-writes-anchor.mts';
import { heredocOwners } from './shell-writes-interp.mts';
import { normPath } from './shell-writes-effects.mts';
import { fieldWord, lateHere } from './shell-writes-carried.mts';
import { writtenScripts } from './shell-writes-scripts.mts';
import { packageRun } from './shell-writes-packages.mts';
import { runnerLine, verbatimWord } from './shell-writes-runner.mts';
import { makeRun } from './shell-writes-make.mts';
import { qualifierCode, singleQuoted } from './shell-writes-blocks.mts';
import { shellVars } from './shell-writes-vars.mts';
import type { CarriedContext } from './shell-writes-carried-context.mts';
import { unread, boundText, boundTok, fromFile, push, resetPrint, loopWordItems, flagged, procSub } from './shell-writes-carried-steps.mts';
import { printedBy, stdinTexts, subPrint, expandWord, restOf } from './shell-writes-carried-steps-2.mts';

// The context of one call: the parse, the heredocs by command and by pipeline, and the caches its readers fill.
// `heredocAt` is `heredocs` without those whose opener stands in quotes.
function contextOf(P: Parsed, raw: string, heredocs: Heredoc[], heredocAt: Heredoc[], opts: ScanOpts, run: Run): CarriedContext {
  const cwd = opts.cwd || null;
  const files = opts.files !== undefined ? !!opts.files : !!cwd;
  const anchor = cwd ? (at: number): string | null => compiledAnchor(P.cds, cwd, normPath)(at) : (): null => null;
  let writtenMap: Map<string, { at: number; text: string }> | null = null; // read only when a script file is looked for: most commands run none
  const written = { get: (abs: string) => { if (!writtenMap) writtenMap = files ? writtenScripts(P, raw, heredocs, anchor, run) : new Map<string, { at: number; text: string }>(); return writtenMap.get(abs); } };
  const owners = heredocOwners(P, heredocAt);
  const docsOf = new Map<Cmd, Heredoc[]>();
  const docsByElem = new Map<Elem, Heredoc[]>();
  for (const h of heredocAt) {
    const o = owners.get(h.index);
    if (!o) continue;
    if (!docsOf.has(o)) docsOf.set(o, []);
    (docsOf.get(o) as Heredoc[]).push(h);
    if (o.elem) { if (!docsByElem.has(o.elem)) docsByElem.set(o.elem, []); (docsByElem.get(o.elem) as Heredoc[]).push(h); }
  }
  return {
    P, raw, run, vars: null, files, anchor, written, out: [], docsOf, docsByElem, deepPrint: false, paramPrint: false, oddPrint: false,
    setsAt: null, setsRead: 0, arrays: new Map(), elemAt: null, binders: new Map(), loopScan: null, ifsState: undefined, loopOk: new Map(),
  };
}
// An unquoted heredoc's body is expanded before its command reads it, so each `$( )` and backtick in it runs, in a
// subshell, where the command stands (the differential fuzzer against bash and zsh, 2026-11-05: `cat <<E` holding
// `$(git push)` went unread by every guard). A backtick's `\``, `\$` and `\\` are undone first, as bash does.
function carryBodySubstitutions(ctx: CarriedContext, heredocAt: Heredoc[]): void {
  for (const h of heredocAt) {
    if (h.quoted) continue;
    const body = ctx.raw.slice(h.bodyStart, h.bodyEnd);
    if (!/[$`]/.test(body)) continue;
    for (const sub of lexShell(body, true).subs) {
      // dash parses a substitution in the body as it reads it, on past the terminator line; bash ends the body there
      if (sub.close >= body.length) unread(ctx, h.bodyStart + sub.open, 'a substitution its heredoc body leaves open: dash reads on past the terminator line, bash ends the body there');
      const at = h.bodyStart + sub.open;
      const end = h.bodyStart + sub.close;
      if (sub.kind === '$(') push(ctx, { text: body.slice(sub.open + 2, sub.close), at: at + 2, end, mapped: true, cwd: ctx.anchor(h.index) });
      else push(ctx, { text: body.slice(sub.open + 1, sub.close).replace(/\\([$`\\])/g, '$1'), at, end, mapped: false, cwd: ctx.anchor(h.index) });
    }
  }
}
// zsh runs the code a glob qualifier names - `*(e:'git push':)`, `*(+fn)` - for each file the glob matches, and the `(e)` flag of
// a parameter expansion expands its value again (the eleventh review: both went unread by every guard). A qualifier list
// is a `( )` opened right after a word character, never an empty `()`; bash reads the same text as an extglob, which runs
// nothing, so reading it as zsh errs toward judging. An `(e)` value the command bound to a literal is carried, any other
// unread.
// Each list is read at its own level, a nested `( )` a blank in it, so a nest is read once, not once per level (the
// twelfth review, 6: `a(` nested 100,000 deep read its text 100,000 times)
function carryQualifiers(ctx: CarriedContext): void {
  const kids = new Map<PFrame, PFrame[]>();
  for (const fr of ctx.P.frames) if (fr.parent) { if (!kids.has(fr.parent)) kids.set(fr.parent, []); (kids.get(fr.parent) as PFrame[]).push(fr); }
  for (const fr of ctx.P.frames) {
    if (fr.kind !== '(' || fr.close === undefined || fr.close === fr.open + 1 || fr.open === 0 || !QUAL_AFTER.test(ctx.P.command[fr.open - 1] as string)) continue;
    let own = '';
    let last = fr.open + 1;
    for (const k of kids.get(fr) || []) { // a substitution in the list stays: zsh runs it (the thirteenth review)
      if (k.kind !== '(') continue;
      if (k.close === undefined || k.open < last) break;
      own += `${ctx.P.command.slice(last, k.open)} `;
      last = k.close + 1;
    }
    own += ctx.P.command.slice(last, fr.close);
    if (!ctx.run.budget.take(own.length)) { unread(ctx, fr.open, ctx.run.budget.why); return; }
    for (const code of qualifierCode(own)) push(ctx, { text: code, at: fr.open, end: fr.close + 1, mapped: false, cwd: ctx.anchor(fr.open) });
  }
}
// The value each `${(e)name}` expands again, where the command bound the name to a literal; unread where it did not.
function carryExpandedValues(ctx: CarriedContext): void {
  for (const m of ctx.P.command.matchAll(PARAM_E)) {
    if (!/e/.test((m[1] as string).replace(/[jslrZgI_](\W).*?\1/g, '')) || singleQuoted(ctx.P, m.index)) continue;
    if (!ctx.vars) ctx.vars = shellVars(ctx.P, {});
    const v = ctx.vars.literalOf(m[2] as string, m.index);
    if (v === null) unread(ctx, m.index, "zsh's (e) flag expands again a value the command does not spell out");
    else push(ctx, { text: v, at: m.index, end: m.index + m[0].length, mapped: false, cwd: ctx.anchor(m.index), bound: true });
  }
}
// A command word that is an unquoted substitution or variable: the shell splits what it expands to into words, the
// first of them the command (beside the eleventh review: `$(echo git push)`, ``echo git` push`, `x="git push"; $x` and
// `x="rm -rf /"; $x` each ran unread). The words are literal - `fieldWord` - and a word quoted outside its
// substitutions is one word, a command of that whole name. A variable is read from the literal the command bound it to,
// never its name as a path (`rm -rf /` named nothing); another program's output is not known before it runs, and stays
// as it was read. A word that names no print is not parsed again.
// True when the word's own commands are carried, so nothing else reads it. `end` is where its list element ends.
function carryExpandedWord(ctx: CarriedContext, cmd: Cmd, c: Cand, tok: Tok, end: number): boolean {
  const at = tok.s;
  resetPrint(ctx);
  const x = expandWord(ctx, tok, at, cmd.frame);
  const items = x && x.unknown && x.git ? loopWordItems(ctx, tok, cmd) : null;
  if (items) {
    const rest = restOf(ctx, tok, c, cmd);
    flagged(ctx, at);
    for (const it of items) if (it.trim()) push(ctx, { text: it + rest, at, end, mapped: false, cwd: ctx.anchor(at) });
    return true;
  }
  if (x && x.unknown && x.git) unread(ctx, at, 'a command word built from a value the reader cannot know, whose binding names git', null, true);
  // a first field reading `NAME=...` is left to the parser, which already reads such a word both as a name and as an
  // assignment: a line re-read from it would count the command after it twice
  const words = x && x.fields && !x.plain && !/^[A-Za-z_]\w*=/.test(x.fields[0] || '') ? x.fields.map(fieldWord).join(' ') : '';
  if (words.trim()) {
    const rest = restOf(ctx, tok, c, cmd);
    flagged(ctx, at);
    push(ctx, { text: words + rest, at, end, mapped: false, cwd: ctx.anchor(at), ...((x as Extract<Expanded, { fields: string[] }>).bound ? { bound: true } : {}) });
    return true;
  }
  flagged(ctx, at);
  return false;
}
// How a shell's own words are read: `-c` was given (`script`) and where its script stands (`cform`), told to run nothing (`noexec`), reading
// its stdin, and where a script file stands. An index is into `argv`, -1 for none.
function shellCall(name: string, argv: string[]): { script: boolean; cform: number; noexec: boolean; stdin: boolean; file: number } {
  let script = false; // `-c` was given: its script is the first word that is no option, not always the next one
  let cform = -1;
  let noexec = false;
  let stdin = false;
  let file = -1;
  for (let k = 0; k < argv.length; k++) {
    const w = argv[k] as string;
    if (w === '--' || w === '-') {
      if (script) cform = k + 1;
      else { if (w === '--' && k + 1 < argv.length) file = k + 1; stdin = stdin || w === '-'; }
      break;
    }
    if (w.startsWith('--')) { if (w === '--rcfile' || w === '--init-file') k++; continue; }
    if (/^[-+][A-Za-z]+$/.test(w)) {
      if (w[0] === '-' && w.includes('n')) noexec = true;
      if (w[0] === '-' && w.includes('c')) script = true;
      if (w[0] === '-' && w.includes('s')) stdin = true;
      // `-o <name>` and bash's `-O <shopt>` take the next word: read as a script file it hid the -c after it. zsh's `-O` takes none
      if (w.includes('o') || (w.includes('O') && name !== 'zsh')) { if (argv[k + 1] === 'noexec' && w[0] === '-') noexec = true; k++; }
      continue;
    }
    if (script) { cform = k; break; }
    file = k;
    if (STDIN_FILE.test(w)) stdin = true;
    break;
  }
  return { script, cform, noexec, stdin, file };
}
// A shell: the script of its `-c`, else its script file or process substitution, else what its stdin is fed.
function carryShell(ctx: CarriedContext, cmd: Cmd, c: Cand, at: number, el: Elem): void {
  const { args, argv } = c;
  const { script, cform, noexec, stdin, file } = shellCall(c.name, argv);
  if (noexec || (script && cform < 0)) return;
  if (cform >= 0) {
    if (cform >= args.length) return;
    const t = args[cform] as Tok;
    const named = boundTok(ctx, t);
    // a word whose substitutions print through echo, printf or cat is the script with their output in place; their
    // own commands run where this command stands, and are read there
    resetPrint(ctx);
    const printed = named === null ? subPrint(ctx, t) : null;
    flagged(ctx, at);
    if (named !== null) push(ctx, { text: named, at, end: el.to, mapped: false, cwd: ctx.anchor(at), bound: true });
    else if (printed !== null) push(ctx, { text: printed, at, end: el.to, mapped: false, cwd: ctx.anchor(at) });
    else if (verbatimWord(t, ctx.P)) push(ctx, { text: t.raw.slice(1, -1), at: t.s + 1, end: t.e - 1, mapped: true, cwd: ctx.anchor(at) });
    else push(ctx, { text: argv[cform] as string, at, end: el.to, mapped: false, cwd: ctx.anchor(at) });
    return;
  }
  const inner = file >= 0 && !stdin ? procSub(ctx, args[file]) : null;
  if (inner) { for (const t of printedBy(ctx, inner, at)) push(ctx, { ...t, cwd: t.cwd !== undefined ? t.cwd : ctx.anchor(at), at, end: el.to, mapped: false }); return; }
  if (file >= 0 && !stdin) {
    const t = fromFile(ctx, argv[file], at, false, args[file]);
    if (t) push(ctx, { ...t, at, end: el.to, mapped: false });
    return;
  }
  const texts = stdinTexts(ctx, cmd, el, at);
  for (const t of texts) push(ctx, { ...t, cwd: t.cwd !== undefined ? t.cwd : ctx.anchor(at), at, end: el.to, mapped: false });
}
function carryEval(ctx: CarriedContext, c: Cand, at: number, el: Elem): void {
  // eval parses its words again, so a `$NAME` word runs its value whatever the quoting; its words are the parser's
  // own, ending where the command ends (a backtick round it too) with each substitution kept whole
  let bound = false;
  resetPrint(ctx);
  const words = c.argv.map((w, k) => {
    const v = boundText(ctx, w, at);
    if (v === null) { const p = subPrint(ctx, c.args[k] as Tok); return p === null ? w : p; } // as for `-c` above
    bound = true;
    return v;
  });
  flagged(ctx, at);
  if (words[0] === '--') words.shift(); // `eval -- 'rm x'` ends the flags there and runs the rest
  push(ctx, { text: words.join(' '), at, end: el.to, mapped: false, sourced: true, cwd: ctx.anchor(at), ...(bound ? { bound } : {}) });
}
// `env -S '<line>'` splits the line into a command it runs.
function carryEnv(ctx: CarriedContext, c: Cand, at: number, el: Elem): void {
  for (let k = 0; k < c.argv.length; k++) {
    const w = c.argv[k] as string;
    const v = w === '-S' || w === '--split-string' ? c.argv[k + 1] : /^-S./.test(w) ? w.slice(2) : w.startsWith('--split-string=') ? w.slice(15) : null;
    if (v) {
      push(ctx, { text: v, at, end: el.to, mapped: false, cwd: ctx.anchor(at) });
      // BSD env (macOS) keeps a backslash-newline's line break, which a shell would join (the seventh fuzz pass);
      // the parser's words have it joined already, so it is read from the word as written
      const own = w === '-S' || w === '--split-string';
      const t = own ? c.args[k + 1] : c.args[k];
      const r = t ? dequote(ctx.raw.slice(t.s, t.e)) : '';
      const rv = own ? r : r.slice(w.length - v.length);
      if (/\\\n/.test(rv)) push(ctx, { text: rv.replace(/\\\n/g, '\n'), at, end: el.to, mapped: false, cwd: ctx.anchor(at) });
      break;
    }
    if (!w.startsWith('-')) break;
  }
}
function carryTrap(ctx: CarriedContext, c: Cand, at: number, el: Elem): void {
  // trap's action is a script the shell runs when the signal comes - EXIT at the end of this very command (the
  // eighth R015 review: `trap 'git push --force origin main' EXIT` went unread by every guard); `-l` / `-p` print,
  // `-` resets and an empty action ignores
  let k = 0;
  while (k < c.argv.length && /^-[lp]+$/.test(c.argv[k] as string)) k++;
  if (c.argv[k] === '--') k++;
  const action = c.argv[k];
  if (action && action !== '-') {
    const v = boundTok(ctx, c.args[k]);
    push(ctx, { text: v !== null ? v : action, at, end: el.to, mapped: false, sourced: true, atExit: true, cwd: ctx.anchor(at), ...(v !== null ? { bound: true } : {}) });
  }
}
// `source` and `.`: a file, a process substitution or the stdin, run in this shell.
function carrySource(ctx: CarriedContext, cmd: Cmd, c: Cand, at: number, el: Elem): void {
  const inner = procSub(ctx, c.args[0]);
  if (inner || STDIN_FILE.test(c.argv[0] || '')) {
    for (const t of inner ? printedBy(ctx, inner, at) : stdinTexts(ctx, cmd, el, at)) push(ctx, { ...t, cwd: t.cwd !== undefined ? t.cwd : ctx.anchor(at), at, end: el.to, mapped: false, sourced: true });
    return;
  }
  const t = fromFile(ctx, c.argv[0], at, false, c.args[0]);
  if (t) push(ctx, { ...t, at, end: el.to, mapped: false, sourced: true });
}
// `make`, `npm run` and their like: the recipe or the package script the call names.
function carryProjectScript(ctx: CarriedContext, c: Cand, at: number, el: Elem): void {
  const name = c.name;
  const base = ctx.anchor(at);
  if (base === null) return;
  const got = MAKES.has(name) ? makeRun(ctx.run, c.argv, base) : packageRun(ctx.run, name, c.argv, base);
  if (!Array.isArray(got)) { unread(ctx, at, got.why, got.path); return; }
  for (const g of got) push(ctx, { text: g.text, cwd: g.cwd, at, end: el.to, mapped: false });
}
// Any other word: the sensitive runner's line, or a file run by its path.
function carryRunnerOrFile(ctx: CarriedContext, c: Cand, tok: Tok, at: number, el: Elem): void {
  // the sensitive runner: its command line runs through a shell (audit 2026-10-30 HK-01)
  const sr = runnerLine(c, ctx.P, (...a) => boundTok(ctx, ...a));
  if (sr) {
    push(ctx, { ...sr, at: sr.mapped ? sr.at as number : at, end: sr.mapped ? sr.end as number : el.to, cwd: ctx.anchor(at), runner: true });
    return;
  }
  // a file run by its path: a word holding a `/`, no expansion
  if (c.word.includes('/') && !/[$`]/.test(c.word)) {
    const t = fromFile(ctx, c.word, at, true, tok);
    if (t) push(ctx, { ...t, at, end: el.to, mapped: false });
  }
}
function carryWord(ctx: CarriedContext, cmd: Cmd, c: Cand): void {
  const tok = cmd.words[c.at] as Tok;
  const at = tok.s;
  const el = cmd.elem || { from: at, to: ctx.P.command.length, cmds: [cmd] };
  if (/[$`]/.test(tok.raw) && carryExpandedWord(ctx, cmd, c, tok, el.to)) return;
  const name = c.name;
  if (SHELLS.has(name)) carryShell(ctx, cmd, c, at, el);
  else if (name === 'eval') carryEval(ctx, c, at, el);
  else if (name === 'env') carryEnv(ctx, c, at, el);
  else if (name === 'trap') carryTrap(ctx, c, at, el);
  else if (name === 'source' || name === '.') carrySource(ctx, cmd, c, at, el);
  else if (ctx.files && (MAKES.has(name) || PACKAGE_MANAGERS.has(name))) carryProjectScript(ctx, c, at, el);
  else carryRunnerOrFile(ctx, c, tok, at, el);
}

// ---- shell text carried into a shell: the ONE home (review w24, re-verify N2 / N4, re-verify 2 R2-M5, re-verify 3 R3-m4)
// A LITERAL script handed to a shell runs as shell, and so does a script FILE a shell runs. Each carried script comes
// back as { text, at, end, mapped, cwd, sourced }: `mapped` when the text sits verbatim in the command at `at` (the -c
// form, read raw); otherwise it is derived or read from disk, `at` is the running word's own position and `end` where
// its list element ends. `cwd` is the directory the script runs from (the caller's cwd moved by every cd before it;
// null when no cwd was given or a cd cannot be followed). `sourced` marks a script run in the CURRENT shell (`.`,
// `source`, `eval`), whose cds outlive it. A script the reader CANNOT read is not dropped: it is named in the run's
// `unread` list ({ at, why, path }) and every caller judges it conservatively. The shapes:
//   - `sh -c '<script>'` (bash, zsh, dash, ksh, fish too), long options, `-o <name>` and bash's `-O <shopt>` before the `-c`;
//   - `eval '<words>'`, its words joined;
//   - a shell with no -c and no script file, reading stdin: a heredoc, a here-string, `< <file>`, or the stage before
//     its pipe - an `echo`, a `printf` (its format cycled over its arguments, as the builtin does), a `cat <file>` -
//     past any `tee` or bare `cat` stage between them, which pass their input through;
//   - a script FILE: `bash <file>`, `. <file>` / `source <file>`, and a file run by its path (`./fix.sh`) whose first
//     line names a shell or no interpreter at all. A glob names the file it expands to first, as the shell does;
//   - `make [target]` (the target's recipe and those of its prerequisites, each line in a shell of its own, from the
//     Makefile's directory) and `npm run` / `npm test` / `pnpm` / `yarn` / `bun run` (the package.json script, with its
//     `pre` and `post` scripts, from the package's directory) - a script the command names by a name;
//   - a file the same command wrote first - a heredoc into it, an `echo` / `printf` / `cat` redirected to it, a `tee`
//     at the end of a pipe, a `cp` / `mv` / `install` of another script - is read from that text instead.
// A file is read only as a regular text file (a NUL in its first line is a binary the shell will not run; a NUL later
// is dropped, as bash drops it), resolved against a cwd unless its path is absolute. A shell told not to run its
// script (`-n`, `-o noexec`) and `make -n` carry none. What `echo`, `printf` and a `cat` of a heredoc, a here-string or a
// file print is read wherever it reaches a shell: a pipe from a group or a subshell, `/dev/stdin`, `<( )`, a substitution
// that is the whole script word of `-c` or `eval`, `env -S` (the tenth R015 review, 2026-11-05). What `curl` or any
// other program prints does not exist until it runs, so nothing here reads it (`eval "$(ssh-agent -s)"`).
export function carriedOf(P: Parsed, raw: string, heredocs: Heredoc[], opts: ScanOpts, run: Run): Carried[] {
  const heredocAt = heredocs.filter((h) => !P.inQuotes(h.index));
  const ctx = contextOf(P, raw, heredocs, heredocAt, opts, run);
  const { unsure, doubt, doubtWhy } = lexShell(raw);
  if (unsure >= 0) unread(ctx, unsure, 'a heredoc with no terminator line inside a substitution, which bash 3.2 ends at its ) and bash 5 and zsh do not');
  if (doubt >= 0) unread(ctx, doubt, doubtWhy);
  carryBodySubstitutions(ctx, heredocAt);
  carryQualifiers(ctx);
  carryExpandedValues(ctx);
  for (let k = 0; k < P.cmds.length; k++) {
    const cmd = P.cmds[k] as Cmd;
    if (lateHere(run, k, cmd)) break;
    for (const c of cmd.cands) carryWord(ctx, cmd, c);
  }
  return ctx.out;
}
