// shell-writes.mts - what a shell command WRITES, read from its literal text. Shared by every hook that reads a shell
// command - the shell guards and their dispatcher, the session hooks, and guard-stop-contract's done gate (which
// counts a target inside the project as a source edit). A module, copied beside the hooks on the copy route and never
// wired (the fresh-session.mts pattern): each reader loads it from its own directory, so the plugin cache and a copied
// install find it the same way.
// It only PARSES - it never resolves a path against a root or decides anything. The targets come
// back in the order the command runs them.
//
// EVERY PARSER HERE IS LINEAR (2.1.6 re-verify 3 R3-M3, R3-M4). The text is walked ONCE into words and operators
// (parseShell), and each rule reads the words of the command it belongs to - no regex scans from a command position,
// and no regex holds a quantified group with another unbounded quantifier inside it (scripts/shell-writes.test.mts
// checks every literal). The regexes this replaced were quadratic on shapes real scripts carry - a comment block, a
// `$((y<<shift))`, a heredoc opener with no terminator, nested `cd`s, a run of redirects - and the git option regexes
// backtracked exponentially: 36 x ' -c' before a push took 67s, 24 x ' --git-dir' timed out, and on a hook timeout
// the call is never judged. What is read is also bounded: the scan budget (hook-prelude.mts, the one home) caps the
// bytes a scan reads - a count of work, never time - and the depth of scripts nested in scripts; past it the rest is
// UNREAD, and every caller judges unread text conservatively - the cross-project guard asks, the commit guard gates.
import './hook-prelude.mts';
import fs from 'node:fs';
import path from 'node:path';
import { shellWritesState } from './shell-writes-state.mts';
import { type AssignEvent, type Carried, type CarriedList, type Cd, type Cmd, type Elem, type ElementsRead, type Expanded, type ExpPart, type Fetched, type GitCall, type GitRegion, type GitText, type Heredoc, type LoopHead, type NameValue, nativePath, type Parsed, type PFrame, type PosArgs, type PutOpts, type Redir, type Run, type ScannedScript, type ScanOpts, type SensitiveRuns, type SetEntry, type ShellScan, type ShellVars, type Unread, type WriteTarget } from './shell-writes-constants.mts';
import { lexShell } from './shell-writes-lex.mts';
import { blankComments, blankHeredocs, bodyOf, dequote, heredocsOf, isVar, joinContinuations, quotedSpans, spanTest, subsIn, unquote } from './shell-writes-quote.mts';
import { MAX_NEST, parseShell, type Tok } from './shell-writes-walk.mts';
import { anchorAt, anchorer, type Cand, compiledAnchor, MAX_PATH } from './shell-writes-words.mts';
import { gitCallOf, gitCalls, gitMutates, isFileRedir, writesOf } from './shell-writes-rules.mts';
import { heredocOwners, interpreterTargets, PS_FILE_CALL, psFilePaths, runtimeScriptsOf } from './shell-writes-interp.mts';
import { echoPrint, escapeAt, GLOB_CHARS, globMatch, lateHere, listDir, newRun, normPath, printfPrint, readScript, SHELLS, stdoutOf } from './shell-writes-carried.mts';
import { packageRun, runnerLine, runnerQuote, verbatimWord, writtenScripts } from './shell-writes-scripts.mts';
import { blockMaps, frameWithin, levelOf, loopAt, loopHeadsIn, makeRun, PARAM_E, QUAL_AFTER, qualifierCode, singleQuoted } from './shell-writes-make.mts';
import { shellVars } from './shell-writes-vars.mts';
import { expandGitAliases } from './shell-writes-alias.mts';
import { enclosingEnd, failedRead, gitWord, NAMES_GIT, namesGit } from './shell-writes-git.mts';
export { SHELL_TOOLS, isShellTool, MOUNT_RE, nativePath, resolveOn, homeDir } from './shell-writes-constants.mts';
export type { Span, Heredoc, Pending, Sub, LexResult, LexSnap, LexFrame, LexMemo, Redir, PFrame, Elem, Cmd, PatternState, Ctx, StackEntry, AssignEvent, Cd, Parsed, WrapperFlags, Pushed, AnchorFrame, AnchorState, NormFn, Anchor, WriteTarget, WritesOpts, PsRow, GitCall, FlagValue, TarPlan, UnzipPlan, CopyPlan, CommandWord, RuntimeScript, Budget, Unread, ScriptText, UnreadFile, ScriptRead, Run, RunOpts, EscapeRead, PrintRead, PackageRead, PackageUnread, PackageInfo, MakeRule, MakefileRead, MakefileUnread, MakefileInfo, ScriptCwd, ScanOpts, RunnerLine, SensitiveRun, SensitiveRuns, BlockMaps, LoopHead, Carried, CarriedList, Fetched, PosArgs, SetEntry, NameUnknown, NameKnown, NameValue, ElementsRead, Expanded, ExpPart, PutOpts, VarRegion, VarOpts, Pwd, ShellVars, PrintSpec, AliasErr, AliasOk, AliasTable, AliasPass, GitRegion, GitText, ScannedScript, ShellScan } from './shell-writes-constants.mts';
export { heredocsOf, heredocBody, heredocVerbatim, heredocSubstitutions, blankHeredocs, blankComments, quotedSpans, unquote, isVar, shellWords, dequote } from './shell-writes-quote.mts';
export { WRAPPERS, RUN_TOOLS, parseShell, groupsAsCuts } from './shell-writes-walk.mts';
export { commandIndex, anchorAt } from './shell-writes-words.mts';
export { gitMutates, gitCalls, commandWords } from './shell-writes-rules.mts';
export { tarPlan, unzipPlan, copyPlan, PS_COPY, psCopyPlan } from './shell-writes-verbs.mts';
export { UNKNOWN_WRITE, codeStrings, runtimeScripts, PRINT_VERBS, printedFiles } from './shell-writes-interp.mts';
export { newRun } from './shell-writes-carried.mts';
export { shellVars } from './shell-writes-vars.mts';
export { expandGitAliases } from './shell-writes-alias.mts';
export { failedRead } from './shell-writes-git.mts';
// Every command is read two ways where the shells part (the twelfth gate, the thirteenth review). The first reading is
// zsh's and sh's: echo reads its escapes whatever -e / -E says (sh and dash print `-E` and still read them), a printf
// format ends at `\c`, and a print whose stdout goes to a file or stderr joins no stream. The second is bash's: echo
// reads escapes only after -e (the last of -e / -E decides), a printf format prints `\c` and goes on, and every print
// joins the stream - zsh's multios sends a pipe stage's redirected output down the pipe too, and an enclosing `2>&1`,
// `|&` or `exec` sends stderr there. A pass sets `readingsDiffer` when one of these met a text where the two part, and
// carriedScripts then reads the command again with `bashReading` on.
shellWritesState.bashReading = false;
shellWritesState.readingsDiffer = false;
// sensitiveRuns(raw, opts) - the command lines a command hands the sensitive runner, through every carried script (3 deep):
// [{ text, cwd }]. The shell dispatcher judges each one again with the guards that keep a reader of their own. The array's
// `unread` is true when a text naming the runner was left unwalked - past the depth or the scan budget - so the caller
// judges conservatively (final review 2026-10-30, FB: nothing stops judging silently at a count).
export function sensitiveRuns(raw: unknown, opts: ScanOpts = {}): SensitiveRuns {
  const run = opts.run || newRun(opts);
  const out: SensitiveRuns = [];
  out.unread = false;
  const walk = (text: string, cwd: string | null | undefined, depth: number): void => {
    // a line read from no file names the runner in its own text; one reading script files is walked whole
    if (!opts.files && !/with-sensitive/.test(text)) return;
    if (depth > 3 || run.budget.over()) { if (/with-sensitive/.test(text)) out.unread = true; return; }
    for (const sc of carriedScripts(text, { cwd: cwd || undefined, files: opts.files, run })) {
      if (sc.runner) out.push({ text: sc.text, cwd: sc.cwd || cwd || null });
      walk(sc.text, sc.cwd || cwd, depth + 1);
    }
  };
  walk(String(raw || ''), opts.cwd || null, 0);
  return out;
}
function carriedOf(P: Parsed, raw: string, heredocs: Heredoc[], opts: ScanOpts, run: Run): Carried[] {
  const cwd = opts.cwd || null;
  const files = opts.files !== undefined ? !!opts.files : !!cwd;
  const anchor: (at: number) => string | null = cwd ? (at) => compiledAnchor(P.cds, cwd, normPath)(at) : () => null;
  let writtenMap: Map<string, { at: number; text: string }> | null = null; // read only when a script file is looked for: most commands run none
  const written = { get: (abs: string) => { if (!writtenMap) writtenMap = files ? writtenScripts(P, raw, heredocs, anchor, run) : new Map(); return writtenMap.get(abs); } };
  const unread = (at: number, why: string, p?: string | null | undefined, force?: boolean | undefined) => run.unread.push({ at, why, path: p || null, ...(force ? { force: true } : {}) });
  // A shell-run string that is one `$NAME` / `${NAME}` the same command bound to a LITERAL before the use is carried as
  // that literal - the newest assignment, `shellVars` `literalOf` (final review 2026-10-30, FC: `C='rm -rf ~'; bash -c
  // "$C"` passed the rm guard, and so did `sh -c`, `eval` and the runner's line). The word is bare or double-quoted, so the
  // calling shell expands it; a bare one is read whole, which errs toward judging. A name bound to a substitution, or
  // never bound, stays out of model. Such a text is marked `bound`: it maps to no span of the command.
  let vars: ReturnType<typeof shellVars> | null = null;
  const NAME_WORD = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))$/;
  const boundText = (word: unknown, at: number) => {
    const m = NAME_WORD.exec(String(word));
    if (!m) return null;
    if (!vars) vars = shellVars(P, {});
    return vars.literalOf((m[1] || m[2]) as string, at);
  };
  const boundTok = (t: Tok | null | undefined) => {
    if (!t || t.raw[0] === "'") return null;
    const inner = t.raw[0] === '"' ? (t.raw.length > 1 && t.raw.endsWith('"') ? t.raw.slice(1, -1) : null) : t.raw;
    return inner === null ? null : boundText(inner, t.s);
  };
  // A word's text with its substitutions taken out: what quotes it as a whole, never a quote inside a substitution
  const outsideSubs = (t: Tok) => {
    if (!t.lex) return t.raw;
    let out = '';
    let last = 0;
    for (const [off, end] of [...subsIn(t.lex, t.s, t.e)].sort((x, y) => x[0] - y[0])) { out += t.raw.slice(last, off); last = end + 1; }
    return out + t.raw.slice(last);
  };
  // The words a shell splits an expansion into, as a line that reads back the same words: each is literal - no tilde,
  // variable or quote in it is read again, and `;`, `|` or `&` is text - so any word holding one is quoted; a glob still
  // expands on a split word, so `*`, `?` and `[ ]` stay bare
  const literalWords = (text: unknown) => String(text).split(/[ \t\n]+/).filter(Boolean).map((w) => (/^[\w@%+=:,./*?[\]-]+$/.test(w) ? w : runnerQuote(w))).join(' ');
  // A script file named by `word` (its token `tok`, for a glob) at `at`: { text, cwd } | null, noting an unread one.
  const fromFile = (word: string | null | undefined, at: number, direct?: boolean | undefined, tok?: Tok | undefined) => {
    if (!files || !word) return null;
    const base = anchor(at);
    let p = normPath(word);
    if (isVar(p) || (!path.isAbsolute(p) && base === null)) return null;
    let abs = path.resolve(base || '/', p);
    if (tok && GLOB_CHARS.test(word) && !/['"\\]/.test(tok.raw)) {
      const dir = path.dirname(abs);
      if (GLOB_CHARS.test(path.relative(base || '/', dir)) || GLOB_CHARS.test(dir)) { unread(at, 'a glob in a directory name', abs); return null; }
      const names = [...(listDir(run, dir) || [])].filter((e) => globMatch(path.basename(abs), e)).sort();
      if (!names.length) return null; // no match: the shell passes the pattern as written, and no such file runs
      abs = path.join(dir, (names[0] as string));
    }
    const w = written.get(abs);
    if (w && w.at < at) return { text: w.text, cwd: base, path: abs };
    const r = readScript(run, abs, direct);
    if (r && r.unread) { unread(at, r.why, r.path); return null; }
    return r && { text: r.text, cwd: base, path: abs };
  };
  const out: Carried[] = [];
  const push = (s: Carried) => { if (typeof s.text === 'string' && s.text.trim()) out.push(s); };
  const heredocAt = heredocs.filter((h) => !P.inQuotes(h.index));
  const owners = heredocOwners(P, heredocAt);
  // The heredocs each command owns, and each pipeline's, read once
  const docsOf = new Map<Cmd, Heredoc[]>();
  const docsByElem = new Map<Elem, Heredoc[]>();
  for (const h of heredocAt) {
    const o = owners.get(h.index);
    if (!o) continue;
    if (!docsOf.has(o)) docsOf.set(o, []);
    (docsOf.get(o) as Heredoc[]).push(h);
    if (o.elem) { if (!docsByElem.has(o.elem)) docsByElem.set(o.elem, []); (docsByElem.get(o.elem) as Heredoc[]).push(h); }
  }
  // What a list of commands prints into one stream, as far as the text shows it: echo, printf and a cat of a heredoc or
  // here-string, joined as the shell writes them - echo ends its line, printf adds nothing (the eleventh review:
  // `{ printf 'git '; echo push; } | sh` read as two scripts, `git` and `push`) - plus each file a cat prints, a script of its own
  const reaches = (k: Cmd, text: string) => {
    if (stdoutOf(k, text) === 'out') return true;
    shellWritesState.readingsDiffer = true;
    return shellWritesState.bashReading;
  };
  const printedBy = (cmds: Cmd[], at: number) => {
    let stream = '';
    let parts = 0;
    let only: Fetched | null = null; // a file that is all the stream holds stays whole, its own directory with it
    let markAt = -1; // an unread print is marked where it prints: the text after it is what a reader of the mark sees
    resetPrint();
    for (const k of cmds) {
      const c = k.cands && k.cands[k.cands.length - 1];
      if (!c || !reaches(k, P.command)) continue;
      if (c.name === 'echo' || c.name === 'printf') { stream += printText(c.name, printedWords(raw, k, c, 0)); parts++; }
      else if (c.name === 'cat') { // its heredoc, here-string and files, in the stream's own order (the twelfth review, 1)
        for (const h of docsOf.get(k) || []) { stream += lineEnd(bodyText(raw, h, 0)); parts++; }
        for (const r of k.redirs) if (r.op === '<<<' && r.target) { stream += `${hereString(raw, r.target, 0)}\n`; parts++; }
        for (const a of c.argv.filter((x: string) => !x.startsWith('-'))) { const t = fromFile(a, at); if (t) { stream += t.text; parts++; only = t; } }
      }
      if (markAt < 0 && (deepPrint || paramPrint || oddPrint)) markAt = (k.words[0] as Tok).s;
    }
    if (stream && !run.budget.take(stream.length)) { deepPrint = true; stream = ''; } // the twelfth review, 10
    flagged(markAt >= 0 ? markAt : at);
    return !stream ? [] : [parts === 1 && only ? only : { text: stream }];
  };
  const blankAt = (k: number) => P.command[k] === ' ' || P.command[k] === '\t';
  // The `|` (or `|&`) that feeds the command at `pos`, through the `(` / `{` it stands first in: -1 for none
  const pipeBefore = (pos: number) => {
    let k = pos - 1;
    for (;;) {
      while (k >= 0 && blankAt(k)) k--;
      if (k >= 0 && (P.command[k] === '(' || (P.command[k] === '{' && (k === 0 || blankAt(k - 1) || P.command[k - 1] === '|')))) { k--; continue; }
      break;
    }
    if (k >= 1 && P.command[k] === '&' && P.command[k - 1] === '|') k--;
    return k >= 0 && P.command[k] === '|' && P.command[k - 1] !== '|' ? k : -1;
  };
  // ... or that feeds a subshell it runs in (`printf x | (cd d && sh)`)
  const feedOf = (cmd: Cmd) => {
    if (!cmd.words.length) return -1;
    let p = pipeBefore((cmd.words[0] as Tok).s);
    for (let fr = cmd.frame, n = 0; p < 0 && fr && n < 8; fr = fr.parent, n++) if (fr.kind === '(') p = pipeBefore(fr.open);
    return p;
  };
  // Lookups built once, so a pipe, a block or a process substitution costs no walk of the whole command (the eleventh
  // review: `{ echo a; } | sh;` repeated ran near 10 s at 400,000 characters): frames by open and close, each command by
  // where it ends, and each `}`, `done`, `fi` or `esac` by the command that opened it in the same frame - an opener counted among a
  // command's words up to its last command word (`{ echo`, `if true`, `do for b`), never in its arguments
  const mapsOf = () => blockMaps(P);
  // The commands that write into the pipe at `p`, at its level: a subshell, a group, a loop, an if or a case closing right
  // before it - a redirect after it too (the eleventh review: `{ echo git push; } 2>/dev/null | sh` and `for ...; done | sh`
  // were read as feeding nothing) - else the one command ending there
  const producersAt = (p: number) => {
    const M = mapsOf();
    let k = p - 1;
    while (k >= 0 && blankAt(k)) k--;
    if (k < 0) return [];
    const subshell = (close: number) => { const fr = M.byClose.get(close); return fr && fr.kind === '(' ? levelOf(P, fr, fr.cmdFrom, fr.cmdTo) : null; };
    if (P.command[k] === ')') { const sub = subshell(k); if (sub) return sub; }
    const c = M.endAt.get(k + 1);
    if (!c) return [];
    if (!c.words.length) { // `( ... ) 2>/dev/null`: the redirect is a command of its own, after the subshell
      let j = (c.redirs[0] as Redir).at - 1;
      while (j >= 0 && (blankAt(j) || /[0-9&]/.test(P.command[j] as string))) j--;
      return (j >= 0 && P.command[j] === ')' && subshell(j)) || [];
    }
    const o = M.opener.get(c);
    return o ? levelOf(P, c.frame, o.index, c.index) : [c];
  };
  // What a shell reading its stdin at `at` is fed: a heredoc anywhere in its pipeline, a here-string, a file on its
  // stdin, the stage before its pipe (walked back past tee and bare cat), or a group, a subshell or a command piped in
  const stdinTexts = (cmd: Cmd, el: Elem, at: number) => {
    const texts: Fetched[] = [];
    resetPrint();
    for (const h of docsByElem.get(el) || []) texts.push({ text: bodyText(raw, h, 0) });
    for (const r of cmd.redirs) {
      if (r.op === '<<<' && r.target) texts.push({ text: hereString(raw, r.target, 0) });
      if (r.op === '<' && r.target) { const t = fromFile(dequote(r.target.raw), at, false, r.target); if (t) texts.push(t); }
    }
    flagged(at);
    const stages = el.cmds;
    const me = stages.indexOf(cmd);
    for (let j = me - 1; j >= 0 && me - j <= 16; j--) {
      const prev = (stages[j] as Cmd).cands[(stages[j] as Cmd).cands.length - 1]; // the command past its wrappers (`time echo`)
      if (!prev) break;
      const pargs = prev.argv.filter((a: string) => !a.startsWith('-'));
      if (prev.name === 'tee' || (prev.name === 'cat' && !pargs.length)) continue;
      texts.push(...printedBy([(stages[j] as Cmd)], at));
      break;
    }
    const p = feedOf(cmd);
    if (p >= 0) texts.push(...printedBy(producersAt(p), at));
    const seen = new Set<string>();
    return texts.filter((t) => !seen.has(t.text) && seen.add(t.text));
  };
  // What the substitution at [a, e) of `src` prints through echo, printf or a cat of a heredoc or here-string - the one
  // stream its own commands write (never those of a substitution inside it, already in place), its trailing newlines
  // removed as a substitution removes them: null when none prints. Prints nested past PRINT_DEPTH, or past the parser's
  // nesting limit, are unread (`deepPrint`); each level parses its text once, and what it parses and makes is charged to the
  // scan budget, so no nest of prints grows past it unread
  let deepPrint = false;
  let paramPrint = false; // a print inside a parameter expansion: unread, as `deepPrint`
  let oddPrint = false; // a printf conversion the reader does not model
  const resetPrint = () => { deepPrint = false; paramPrint = false; oddPrint = false; };
  const PRINT_DEPTH = 8;
  const printText = (name: string, words: string[]) => { const r = name === 'echo' ? echoPrint(words) : printfPrint(words); if (r.odd) oddPrint = true; return r.text; };
  const lineEnd = (t: string) => (!t || t.endsWith('\n') ? t : `${t}\n`);
  const printOf = (src: string, a: number, e: number, depth: number) => {
    const bt = src[a] === '`';
    let inner = src.slice(a + (bt ? 1 : 2), e - 1);
    if (bt) inner = inner.replace(/\\([$`\\])/g, '$1');
    if (!run.budget.take(inner.length)) { deepPrint = true; return null; }
    const docs = heredocsOf(inner);
    const Q = parseShell(joinContinuations(blankComments(blankHeredocs(inner, docs))));
    if (Q.tooDeep) { deepPrint = true; return null; }
    const own = heredocOwners(Q, docs);
    const docsBy = new Map<Cmd, Heredoc[]>();
    for (const h of docs) { const o = own.get(h.index); if (o) { if (!docsBy.has(o)) docsBy.set(o, []); (docsBy.get(o) as Heredoc[]).push(h); } }
    let out = '';
    let any = false;
    for (const k of levelOf(Q, null, 0, Q.cmds.length)) {
      const c = k.cands && k.cands[k.cands.length - 1];
      if (!c) continue;
      if (!reaches(k, Q.command)) continue;
      if (c.name === 'echo' || c.name === 'printf') { out += printText(c.name, printedWords(inner, k, c, depth + 1)); any = true; }
      else if (c.name === 'cat') {
        for (const h of docsBy.get(k) || []) { out += lineEnd(bodyText(inner, h, depth + 1)); any = true; }
        for (const r of k.redirs) if (r.op === '<<<' && r.target) { out += `${hereString(inner, r.target, depth + 1)}\n`; any = true; }
      }
    }
    if (!any) return null;
    out = out.replace(/\n+$/, '');
    if (!run.budget.take(out.length)) { deepPrint = true; return null; }
    return out;
  };
  // A heredoc body as its command reads it: an unquoted one with each `$( )` and backtick replaced by what it prints, where
  // that is an echo, printf or cat (the eleventh review: `sh <<E` holding `$(echo git push)` fed sh a push); another program's
  // output stays as written
  // `$NAME` / `${NAME}` in text the shell expands, as the literal the command bound it to - an escaped one, or one
  // bound to anything else, stays as written (the twelfth review, 3: `x="git push"; sh <<<"$x"` ran a push read as `$x`)
  const boundIn = (text: string, at: number) => {
    if (!text.includes('$')) return text;
    const re = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      let k = m.index;
      while (k > 0 && text[k - 1] === '\\') k--;
      if ((m.index - k) % 2) continue; // an escaped `$` (the thirteenth review: a backslash run backtracked 23 s)
      if (!vars) vars = shellVars(P, {});
      const v = vars.literalOf((m[1] || m[2]) as string, at);
      if (v === null) continue;
      if (!run.budget.take(v.length)) { deepPrint = true; return text; } // the thirteenth review: 3 GB unread
      out += text.slice(last, m.index) + v;
      last = re.lastIndex;
    }
    return out + text.slice(last);
  };
  const bodyText = (src: string, h: Heredoc, depth: number) => {
    const body = bodyOf(src, h);
    if (h.quoted || !/[$`]/.test(body)) return body;
    if (depth > PRINT_DEPTH) { deepPrint = true; return body; }
    const vs = (t: string) => (src === raw ? boundIn(t, h.index) : t);
    let out = '';
    let last = 0;
    for (const sub of lexShell(body, true).subs) {
      if (sub.close >= body.length) break;
      const p = printOf(body, sub.open, sub.close + 1, depth);
      if (p === null) continue;
      out += vs(body.slice(last, sub.open)) + p;
      last = sub.close + 1;
    }
    return out + vs(body.slice(last));
  };
  // A here-string's text: its word expanded with no splitting, a substitution's output in place (the eleventh review:
  // `bash <<<"$(echo git push)"` ran a push read as the text `$(echo git push)`)
  const hereString = (src: string, t: Tok, depth: number) => {
    const p = /[$`]/.test(t.raw) ? subPrintIn(src, t, depth, true) : null;
    if (p !== null) return p;
    if (src === raw && /[$`]/.test(t.raw)) {
      const y = expandWord(t, t.s, null);
      if (y && y.fields) {
        // bash 3.2 splits an unquoted here-string's value and joins the fields; bash 5 and zsh keep it whole, newlines
        // and all (review 14, 4: `x="true<newline>git push"; bash <<< $x` pushes in zsh)
        const split = y.fields.join(' ');
        const w = expandWord(t, t.s, null, true);
        const whole = w && w.fields ? w.fields.join(' ') : split;
        if (whole !== split) shellWritesState.readingsDiffer = true;
        return shellWritesState.bashReading ? split : whole;
      }
    }
    return dequote(t.raw);
  };
  // A word holding substitutions (`"$(cat <<'EOF' ... EOF)"`, `"eval "$(echo x)""`, a backtick): its text with each one
  // replaced by what it prints - null when any one is another program's, whose output does not exist until it runs
  const subPrintIn = (src: string, t: Tok | null | undefined, depth: number, whole?: boolean | undefined) => {
    if (!t || !t.lex) return null;
    if (depth > PRINT_DEPTH) { deepPrint = true; return null; }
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
      const p = printOf(src, t.s + off, t.s + end + 1, depth);
      if (p === null) return null;
      scan(last, t.s + off);
      if (braces) { paramPrint = true; return null; } // `${y:=$(echo a; git push)}` (the tenth fuzz pass)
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
  const printedWords = (src: string, k: Cmd, c: Cand, depth: number) => k.words.slice(c.at + 1).map((t: Tok) => {
    const p = /[$`]/.test(t.raw) ? subPrintIn(src, t, depth) : null;
    return p !== null ? p : dequote(src.slice(t.s, t.e), process.platform, t.lex && /[$`]/.test(t.raw) ? subsIn(t.lex, t.s, t.e) : null);
  });
  const subPrint = (t: Tok) => subPrintIn(raw, t, 0);
  // A command word's expansions, as the shell makes them into fields (the twelfth review, 4: `cmd=(git push); "${cmd[@]}"`,
  // `set -- git push; "$@"`, `x=$(echo git push); $x`, `${x:-git push}`, zsh's `${=x}`, `IFS=,` and `$x$y` each ran a
  // push read as one word, or as none). Read: a bound literal, an array `${a[@]}` / `${a[*]}` (`$a` as every element, as
  // zsh), the positional words of the newest `set --`, a `:-` / `-` default, an assignment that is one print substitution
  // and a print substitution in place. An unquoted part is split on IFS (its bound literal, else blanks), a double-quoted
  // one is one field, `"${a[@]}"` and `"$@"` one per element. Returns { fields, plain, bound } - `plain` when the word
  // is only quoted variables, which the command's own name already reads - or { unknown, git } when a part is another
  // program's output or a value the command does not spell out, `git` when its binding or the word names git; null when
  // the word expands nothing.
  const within = frameWithin;
  // Each `set` that sets the positional words: after `--` or `-`, or from its first word that is no option (`set -e --
  // git push`, `set - git push` - the thirteenth review), its words read lazily, each expanded as a command word is
  let setsAt: SetEntry[] | null = null;
  const setsOf = () => {
    if (setsAt) return setsAt;
    setsAt = [];
    for (const k of P.cmds) {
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
        if (list) setsAt.push({ at: (k.words[c.at] as Tok).s, end: (k.words[k.words.length - 1] as Tok).e, frame: k.frame, words: k.words.slice(w), args: null });
      }
    }
    setsAt.sort((x, y) => x.at - y.at);
    setsAt.forEach((st, i) => { st.i = i; });
    return setsAt;
  };
  // A set's words, read oldest set first: a `"$@"` in one reads the set before it, already read, so a chain of
  // `set -- "$@" a` costs one level of recursion, never one per set (review 14, 2: 2,000 sets overflowed the stack and
  // every guard failed open)
  let setsRead = 0;
  const argsOf = (st: SetEntry): PosArgs => {
    if (st.args) return st.args;
    const list = setsOf();
    for (; setsRead < (st.i as number); setsRead++) if (!(list[setsRead] as SetEntry).args) argsOne(list[setsRead] as SetEntry);
    return argsOne(st);
  };
  const argsOne = (st: SetEntry): PosArgs => {
    if (st.args) return st.args;
    st.args = { unknown: true, git: false }; // while its own words are read
    const list: string[] = [];
    let unknown: { unknown: true; git: boolean } | null = null;
    for (const t of st.words) {
      if (!/[$`]/.test(t.raw)) { list.push(dequote(t.raw)); continue; }
      const y = expandWord(t, t.s, st.frame);
      if (y && y.fields) list.push(...y.fields);
      else if (y && y.unknown) { unknown = { unknown: true, git: y.git || gitWord(t.raw) }; break; }
      else list.push(dequote(t.raw));
    }
    st.args = unknown || { list };
    return st.args;
  };
  // the positional words at `at` in `frame`: the newest set before it that ended before it, in that frame or one around it
  const positionalAt = (at: number, frame: PFrame | null): PosArgs | null => {
    const list = setsOf();
    let lo = 0;
    let hi = list.length - 1;
    let i = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if ((list[mid] as SetEntry).at < at) { i = mid; lo = mid + 1; } else hi = mid - 1; }
    for (let n = 0; i >= 0 && n < 64; i--, n++) if ((list[i] as SetEntry).end <= at && within(frame, (list[i] as SetEntry).frame)) return argsOf(list[i] as SetEntry);
    return i >= 0 ? { unknown: true, git: true } : null; // past 64 sets in other frames: not read, so judged as naming git (review 14, 8)
  };
  const arrays = new Map<AssignEvent, ElementsRead>();
  const elementsOf = (ev: AssignEvent): ElementsRead => {
    if (arrays.has(ev)) return arrays.get(ev) as ElementsRead;
    const inner = String(ev.raw).slice(1, -1);
    const r: ElementsRead = /[$`]/.test(inner) || !run.budget.take(inner.length) ? { unknown: true, git: gitWord(inner) }
      : { els: parseShell(inner).cmds.flatMap((k) => k.words.map((w) => dequote(w.raw))) };
    arrays.set(ev, r);
    return r;
  };
  // `name[i]=...` / `name[i]+=...` between an array's assignment and its use: the elements are no longer the list's
  let elemAt: Map<string, number[]> | null = null;
  const elementSetBetween = (name: string, from: number, to: number) => {
    if (!elemAt) {
      elemAt = new Map();
      for (const m of P.command.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)\[[^\]\n]{0,64}\]\+?=/g)) {
        if (!elemAt.has(m[1] as string)) elemAt.set((m[1] as string), []);
        (elemAt.get(m[1] as string) as number[]).push(m.index);
      }
    }
    const ps = elemAt.get(name);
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
  const LIST_MAX = 1024;
  const binders = new Map<string, boolean>();
  const binderGit = (name: string): boolean => {
    if (binders.has(name)) return binders.get(name) as boolean;
    let v = false;
    const src = P.command;
    if (run.budget.take(src.length)) {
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
            if (!run.budget.take(val.length)) { deepPrint = true; v = true; break; }
          }
        }
        if (cut || gitWord(val)) { v = true; break; }
      }
    } else deepPrint = true;
    binders.set(name, v);
    return v;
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
  const ASSIGNING = new Set(['read', 'readarray', 'mapfile', 'getopts', 'declare', 'typeset', 'local', 'export', 'readonly', 'unset', 'let', 'vared', 'coproc', 'zparseopts', 'zstyle', 'zformat', 'strftime', 'sysread', 'getln', 'zregexparse', 'pcre_match']);
  const SOURCING = new Set(['eval', 'source', '.']);
  let loopScan: { computed: boolean; sourcing: Cmd[] } | null = null; // once per command: an assignment to a computed name anywhere, and each eval / source / `.`
  const loopScanOf = () => {
    if (loopScan) return loopScan;
    loopScan = { computed: false, sourcing: [] };
    const named = (r: string) => !/[$`]/.test(r) || /^-/.test(r) || /^[A-Za-z_]\w*(?:\[[^\]\n]{0,64}\])?\+?=/.test(r);
    for (const c of P.cmds) {
      for (const k of c.cands || []) {
        if (SOURCING.has(k.name)) { loopScan.sourcing.push(c); continue; }
        const flag = k.name === 'printf' || k.name === 'print' ? 'v' : k.name === 'wait' ? 'p' : null;
        for (let w = k.at + 1; w < c.words.length; w++) {
          const r = (c.words[w] as Tok).raw;
          // printf / print bind only after -v, wait only after -p; the others bind their name words
          if (flag) {
            if (r === `-${flag}` && w + 1 < c.words.length && !named((c.words[w + 1] as Tok).raw)) loopScan.computed = true;
            else if (r.startsWith(`-${flag}`) && r.length > 2 && /[$`]/.test(r)) loopScan.computed = true;
          } else if (ASSIGNING.has(k.name) && !named(r)) loopScan.computed = true;
        }
      }
    }
    return loopScan;
  };
  let ifsState: boolean | undefined;
  const ifsBlank = () => { // every IFS the command sets is blanks (`IFS=$'\n'`), and nothing else names IFS but a read
    if (ifsState !== undefined) return ifsState;
    const src = P.command;
    const sets = new Map<number, AssignEvent>();
    for (const e of P.assignEvents || []) if (e.name === 'IFS') sets.set(e.at, e);
    ifsState = true;
    for (const m of src.matchAll(/\bIFS\b/g)) {
      const i = m.index;
      if (src[i - 1] === '$' || (src[i - 1] === '{' && src[i - 2] === '$' && src[i + 3] === '}')) continue;
      const e = sets.get(i);
      if (e && /^[ \t\n]*$/.test(String(e.value))) continue;
      ifsState = false;
      break;
    }
    return ifsState;
  };
  const loopOk = new Map<string, boolean>();
  const loopNameOk = (name: string, heads: Map<Cmd, LoopHead>) => {
    if (loopOk.has(name)) return loopOk.get(name);
    const ok = (() => {
      if (loopScanOf().computed || !ifsBlank()) return false;
      for (const h of heads.values()) for (const w of h.list) if (w.raw.length > 1024 || /[$`*?[\]{}~\\'"()<>=]/.test(w.raw)) return false;
      const src = P.command;
      // binderGit already charged this name's scan (review 15, 6: a second charge halved the padding that drops every call)
      if (!binders.has(name) && !run.budget.take(src.length)) { deepPrint = true; return false; }
      const headAt = new Set([...heads.values()].map((h) => h.nameAt));
      for (const m of src.matchAll(new RegExp(`\\b${name}\\b`, 'g'))) {
        const i = m.index;
        if (headAt.has(i) || src[i - 1] === '$' || (src[i - 1] === '{' && src[i - 2] === '$' && src[i + name.length] === '}')) continue;
        return false;
      }
      return true;
    })();
    loopOk.set(name, ok);
    return ok;
  };
  const loopItems = (name: string, cmd: Cmd) => {
    const at = loopAt(P, name, cmd);
    if (!at || !loopNameOk(name, loopHeadsIn(P).get(name) as Map<Cmd, LoopHead>)) return null;
    for (const c of loopScanOf().sourcing) if (c.index > at.best.index && c.index < cmd.index) return null;
    return [...new Set(at.words.map((w) => w.raw))];
  };
  // A command word that is one loop name, bare or quoted: the commands it runs, one a list word (null: not such a word)
  const loopWordItems = (tok: Tok, cmd: Cmd) => {
    const m = /^(")?\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))(")?$/.exec(tok.raw);
    if (!m || !m[1] !== !m[4]) return null;
    const items = loopItems((m[2] || m[3]) as string, cmd);
    if (!items) return null;
    return items.map((it) => (m[1] ? fieldWord(it) : it.split(/[ \t\n]+/).filter(Boolean).map(fieldWord).join(' ')));
  };
  const assignedPrint = (ev: AssignEvent, name: string) => {
    const r = String(ev.raw);
    let a = ev.at + name.length + 1;
    if (raw.slice(a, a + r.length) !== r) return null;
    let e = a + r.length;
    if (r.length > 1 && r[0] === '"' && r[r.length - 1] === '"') { a++; e--; }
    const t = raw.slice(a, e);
    if (!/\b(?:echo|printf|cat)\b/.test(t) || !(t[0] === '`' || t.startsWith('$('))) return null;
    if (!(lexShell(t).subs || []).some((x) => x.open === 0 && x.close === t.length - 1)) return null;
    return printOf(raw, a, e, 0);
  };
  const nameValue = (name: string, at: number): NameValue => {
    if (!vars) vars = shellVars(P, {});
    const ev = vars.eventOf(name, at);
    if (!ev) return { unknown: true, git: false, unset: true };
    if (ev.bound) return { unknown: true, git: binderGit(name) };
    const r = String(ev.raw !== undefined ? ev.raw : ev.value);
    if (r.length > 1 && r[0] === '(' && r[r.length - 1] === ')') {
      if (elementSetBetween(name, ev.at, at)) return { unknown: true, git: binderGit(name) };
      const x = elementsOf(ev);
      return x.els ? { v: x.els.join(' '), els: x.els } : x;
    }
    const lit = vars.literalOf(name, at);
    if (lit !== null) return { v: lit };
    const p = assignedPrint(ev, name);
    return p !== null ? { v: p } : { unknown: true, git: gitWord(r) };
  };
  const fieldWord = (w: string) => (/^[\w@%+=:,./*?[\]-]+$/.test(w) ? w : runnerQuote(w));
  // `$'...'`: bash's and zsh's C-style string, its escapes read (\c ends it)
  const ansiC = (src: string, i: number) => {
    let j = i + 2;
    while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1;
    let text = '';
    for (let k = i + 2; k < Math.min(j, src.length);) {
      if (src[k] !== '\\') { text += src[k]; k++; continue; }
      const e = escapeAt(src, k, true);
      if (e.stop) break;
      text += e.text;
      k += e.len;
    }
    return { text, end: j };
  };
  const expandWord = (tok: Tok, at: number, frame: PFrame | null, nosplit = false): Expanded | null => {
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
      if (!run.budget.take(String(v).length)) { deepPrint = true; miss(false); return; } // the thirteenth review: 100 s
      flush();
      expanded = true;
      if (!dq || o.many || o.reread) plain = false;
      parts.push(o.many && dq ? { many: o.many } : { text: v, split: !dq });
    };
    const lookup = (name: string) => { const r = nameValue(name, at); if (r.unknown) { miss(r.git); return null; } anyVar = true; return r; };
    let si = 0;
    for (let i = 0; i < src.length; i++) {
      while (si < subs.length && (subs[si] as [number, number])[0] < i) si++;
      if (si < subs.length && (subs[si] as [number, number])[0] === i && (src[i] === '`' || src.startsWith('$(', i))) {
        const [off, end] = subs[si++] as [number, number];
        const p = /\b(?:echo|printf|cat)\b/.test(src.slice(off, end + 1)) ? printOf(raw, tok.s + off, tok.s + end + 1, 0) : null;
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
      let body;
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
      let m;
      if ((m = /^([@*1-9])$/.exec(body))) {
        const st = positionalAt(at, frame);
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
        const r = nameValue((m[1] as string), at);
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
    const ifsR = nameValue('IFS', at);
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
  const DEEP_WHY = 'output printed through substitutions nested too deep to read, or inside a parameter expansion whose value decides where it lands';
  const ODD_WHY = 'a printf conversion the reader does not model (a * width, a float or an unknown one), printing text a shell then runs';
  // an odd printf is unread whatever its text names: what it prints is not known (the twelfth review, 8)
  const flagged = (at: number) => { if (oddPrint) unread(at, ODD_WHY, null, true); else if (deepPrint || paramPrint) unread(at, DEEP_WHY); };
  // A `<( )` word: the commands inside it
  const procSub = (t: Tok | null | undefined) => {
    if (!t || !t.raw.startsWith('<(')) return null;
    const fr = mapsOf().byOpen.get(t.s);
    return fr && fr.kind === '<(' ? levelOf(P, fr, fr.cmdFrom, fr.cmdTo) : null;
  };
  const STDIN_FILE = /^\/(?:dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/;
  const unsureAt = lexShell(raw).unsure;
  if (unsureAt >= 0) unread(unsureAt, 'a heredoc with no terminator line inside a substitution, which bash 3.2 ends at its ) and bash 5 and zsh do not');
  if (lexShell(raw).doubt >= 0) unread(lexShell(raw).doubt, lexShell(raw).doubtWhy);
  // An unquoted heredoc's body is expanded before its command reads it, so each `$( )` and backtick in it runs, in a
  // subshell, where the command stands (the differential fuzzer against bash and zsh, 2026-11-05: `cat <<E` holding
  // `$(git push)` went unread by every guard). A backtick's `\``, `\$` and `\\` are undone first, as bash does.
  for (const h of heredocAt) {
    if (h.quoted) continue;
    const body = raw.slice(h.bodyStart, h.bodyEnd);
    if (!/[$`]/.test(body)) continue;
    for (const sub of lexShell(body, true).subs) {
      // dash parses a substitution in the body as it reads it, on past the terminator line; bash ends the body there
      if (sub.close >= body.length) unread(h.bodyStart + sub.open, 'a substitution its heredoc body leaves open: dash reads on past the terminator line, bash ends the body there');
      const at = h.bodyStart + sub.open;
      const end = h.bodyStart + sub.close;
      if (sub.kind === '$(') push({ text: body.slice(sub.open + 2, sub.close), at: at + 2, end, mapped: true, cwd: anchor(h.index) });
      else push({ text: body.slice(sub.open + 1, sub.close).replace(/\\([$`\\])/g, '$1'), at, end, mapped: false, cwd: anchor(h.index) });
    }
  }
  // zsh runs the code a glob qualifier names - `*(e:'git push':)`, `*(+fn)` - for each file the glob matches, and the `(e)` flag of
  // a parameter expansion expands its value again (the eleventh review: both went unread by every guard). A qualifier list
  // is a `( )` opened right after a word character, never an empty `()`; bash reads the same text as an extglob, which runs
  // nothing, so reading it as zsh errs toward judging. An `(e)` value the command bound to a literal is carried, any other
  // unread.
  // Each list is read at its own level, a nested `( )` a blank in it, so a nest is read once, not once per level (the
  // twelfth review, 6: `a(` nested 100,000 deep read its text 100,000 times)
  const kids = new Map<PFrame, PFrame[]>();
  for (const fr of P.frames) if (fr.parent) { if (!kids.has(fr.parent)) kids.set(fr.parent, []); (kids.get(fr.parent) as PFrame[]).push(fr); }
  for (const fr of P.frames) {
    if (fr.kind !== '(' || fr.close === undefined || fr.close === fr.open + 1 || fr.open === 0 || !QUAL_AFTER.test(P.command[fr.open - 1] as string)) continue;
    let own = '';
    let last = fr.open + 1;
    for (const k of kids.get(fr) || []) { // a substitution in the list stays: zsh runs it (the thirteenth review)
      if (k.kind !== '(') continue;
      if (k.close === undefined || k.open < last) break;
      own += `${P.command.slice(last, k.open)} `;
      last = k.close + 1;
    }
    own += P.command.slice(last, fr.close);
    if (!run.budget.take(own.length)) { unread(fr.open, run.budget.why); break; }
    for (const code of qualifierCode(own)) push({ text: code, at: fr.open, end: fr.close + 1, mapped: false, cwd: anchor(fr.open) });
  }
  for (const m of P.command.matchAll(PARAM_E)) {
    if (!/e/.test((m[1] as string).replace(/[jslrZgI_](\W).*?\1/g, '')) || singleQuoted(P, m.index)) continue;
    if (!vars) vars = shellVars(P, {});
    const v = vars.literalOf(m[2] as string, m.index);
    if (v === null) unread(m.index, "zsh's (e) flag expands again a value the command does not spell out");
    else push({ text: v, at: m.index, end: m.index + m[0].length, mapped: false, cwd: anchor(m.index), bound: true });
  }
  for (let k = 0; k < P.cmds.length; k++) {
    const cmd = P.cmds[k] as Cmd;
    if (lateHere(run, k, cmd)) break;
    for (const c of cmd.cands) {
      const tok = cmd.words[c.at] as Tok;
      const at = tok.s;
      const el = cmd.elem || { from: at, to: P.command.length, cmds: [cmd] };
      const name = c.name;
      // A command word that is an unquoted substitution or variable: the shell splits what it expands to into words, the
      // first of them the command (beside the eleventh review: `$(echo git push)`, ``echo git` push`, `x="git push"; $x` and
      // `x="rm -rf /"; $x` each ran unread). The words are literal - `literalWords` - and a word quoted outside its
      // substitutions is one word, a command of that whole name. A variable is read from the literal the command bound it to,
      // never its name as a path (`rm -rf /` named nothing); another program's output is not known before it runs, and stays
      // as it was read. A word that names no print is not parsed again.
      if (/[$`]/.test(tok.raw)) {
        resetPrint();
        const x = expandWord(tok, at, cmd.frame);
        // each later word expanded too, so a re-read line never meets a name it cannot see (`${cmd[0]} ${cmd[1]}`)
        const restOf = () => {
          let rest = '';
          let pos = tok.e;
          for (let w = c.at + 1; w < cmd.words.length; w++) {
            const t2 = cmd.words[w] as Tok;
            let txt = P.command.slice(t2.s, t2.e);
            if (/[$`]/.test(t2.raw)) { const y = expandWord(t2, t2.s, cmd.frame); if (y && y.fields) txt = y.fields.map(fieldWord).join(' '); }
            rest += P.command.slice(pos, t2.s) + txt;
            pos = t2.e;
          }
          return rest;
        };
        const items = x && x.unknown && x.git ? loopWordItems(tok, cmd) : null;
        if (items) {
          const rest = restOf();
          flagged(at);
          for (const it of items) if (it.trim()) push({ text: it + rest, at, end: el.to, mapped: false, cwd: anchor(at) });
          continue;
        }
        if (x && x.unknown && x.git) unread(at, 'a command word built from a value the reader cannot know, whose binding names git', null, true);
        // a first field reading `NAME=...` is left to the parser, which already reads such a word both as a name and as an
        // assignment: a line re-read from it would count the command after it twice
        const words = x && x.fields && !x.plain && !/^[A-Za-z_]\w*=/.test(x.fields[0] || '') ? x.fields.map(fieldWord).join(' ') : '';
        if (words.trim()) {
          const rest = restOf();
          flagged(at);
          push({ text: words + rest, at, end: el.to, mapped: false, cwd: anchor(at), ...((x as Extract<Expanded, { fields: string[] }>).bound ? { bound: true } : {}) });
          continue;
        }
        flagged(at);
      }
      if (SHELLS.has(name)) {
        const args = c.args;
        const argv = c.argv;
        let cform = -1;
        let noexec = false;
        let stdin = false;
        let file = -1;
        for (let k = 0; k < argv.length; k++) {
          const w = argv[k] as string;
          if (w === '--' || w === '-') { if (w === '--' && k + 1 < argv.length) file = k + 1; stdin = stdin || w === '-'; break; }
          if (w.startsWith('--')) { if (w === '--rcfile' || w === '--init-file') k++; continue; }
          if (/^[-+][A-Za-z]+$/.test(w)) {
            if (w[0] === '-' && w.includes('n')) noexec = true;
            if (w[0] === '-' && w.includes('c')) { cform = k + 1; break; }
            if (w[0] === '-' && w.includes('s')) stdin = true;
            if (w.includes('o')) { if (argv[k + 1] === 'noexec' && w[0] === '-') noexec = true; k++; }
            continue;
          }
          file = k;
          if (STDIN_FILE.test(w)) stdin = true;
          break;
        }
        if (noexec) continue;
        if (cform >= 0) {
          if (cform >= args.length) continue;
          const t = args[cform] as Tok;
          const named = boundTok(t);
          // a word whose substitutions print through echo, printf or cat is the script with their output in place; their
          // own commands run where this command stands, and are read there
          resetPrint();
          const printed = named === null ? subPrint(t) : null;
          flagged(at);
          if (named !== null) push({ text: named, at, end: el.to, mapped: false, cwd: anchor(at), bound: true });
          else if (printed !== null) push({ text: printed, at, end: el.to, mapped: false, cwd: anchor(at) });
          else if (verbatimWord(t, P)) push({ text: t.raw.slice(1, -1), at: t.s + 1, end: t.e - 1, mapped: true, cwd: anchor(at) });
          else push({ text: argv[cform] as string, at, end: el.to, mapped: false, cwd: anchor(at) });
          continue;
        }
        const inner = file >= 0 && !stdin ? procSub(args[file]) : null;
        if (inner) { for (const t of printedBy(inner, at)) push({ ...t, cwd: t.cwd !== undefined ? t.cwd : anchor(at), at, end: el.to, mapped: false }); continue; }
        if (file >= 0 && !stdin) {
          const t = fromFile(argv[file], at, false, args[file]);
          if (t) push({ ...t, at, end: el.to, mapped: false });
          continue;
        }
        const texts = stdinTexts(cmd, el, at);
        for (const t of texts) push({ ...t, cwd: t.cwd !== undefined ? t.cwd : anchor(at), at, end: el.to, mapped: false });
        continue;
      }
      if (name === 'eval') {
        // eval parses its words again, so a `$NAME` word runs its value whatever the quoting; its words are the parser's
        // own, ending where the command ends (a backtick round it too) with each substitution kept whole
        let bound = false;
        resetPrint();
        const words = c.argv.map((w, k) => {
          const v = boundText(w, at);
          if (v === null) { const p = subPrint(c.args[k] as Tok); return p === null ? w : p; } // as for `-c` above
          bound = true;
          return v;
        });
        flagged(at);
        push({ text: words.join(' '), at, end: el.to, mapped: false, sourced: true, cwd: anchor(at), ...(bound ? { bound } : {}) });
        continue;
      }
      if (name === 'env') { // `env -S '<line>'` splits the line into a command it runs
        for (let k = 0; k < c.argv.length; k++) {
          const w = c.argv[k] as string;
          const v = w === '-S' || w === '--split-string' ? c.argv[k + 1] : /^-S./.test(w) ? w.slice(2) : w.startsWith('--split-string=') ? w.slice(15) : null;
          if (v) {
            push({ text: v, at, end: el.to, mapped: false, cwd: anchor(at) });
            // BSD env (macOS) keeps a backslash-newline's line break, which a shell would join (the seventh fuzz pass);
            // the parser's words have it joined already, so it is read from the word as written
            const own = w === '-S' || w === '--split-string';
            const t = own ? c.args[k + 1] : c.args[k];
            const r = t ? dequote(raw.slice(t.s, t.e)) : '';
            const rv = own ? r : r.slice(w.length - v.length);
            if (/\\\n/.test(rv)) push({ text: rv.replace(/\\\n/g, '\n'), at, end: el.to, mapped: false, cwd: anchor(at) });
            break;
          }
          if (!w.startsWith('-')) break;
        }
        continue;
      }
      if (name === 'trap') {
        // trap's action is a script the shell runs when the signal comes - EXIT at the end of this very command (the
        // eighth R015 review: `trap 'git push --force origin main' EXIT` went unread by every guard); `-l` / `-p` print,
        // `-` resets and an empty action ignores
        let k = 0;
        while (k < c.argv.length && /^-[lp]+$/.test(c.argv[k] as string)) k++;
        if (c.argv[k] === '--') k++;
        const action = c.argv[k];
        if (action && action !== '-') {
          const v = boundTok(c.args[k]);
          push({ text: v !== null ? v : action, at, end: el.to, mapped: false, sourced: true, atExit: true, cwd: anchor(at), ...(v !== null ? { bound: true } : {}) });
        }
        continue;
      }
      if (name === 'source' || name === '.') {
        const inner = procSub(c.args[0]);
        if (inner || STDIN_FILE.test(c.argv[0] || '')) {
          for (const t of inner ? printedBy(inner, at) : stdinTexts(cmd, el, at)) push({ ...t, cwd: t.cwd !== undefined ? t.cwd : anchor(at), at, end: el.to, mapped: false, sourced: true });
          continue;
        }
        const t = fromFile(c.argv[0], at, false, c.args[0]);
        if (t) push({ ...t, at, end: el.to, mapped: false, sourced: true });
        continue;
      }
      if (files && (name === 'make' || name === 'gmake' || name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun')) {
        const base = anchor(at);
        if (base === null) continue;
        const got = name === 'make' || name === 'gmake' ? makeRun(run, c.argv, base) : packageRun(run, name, c.argv, base);
        if (!Array.isArray(got)) { unread(at, got.why, got.path); continue; }
        for (const g of got) push({ text: g.text, cwd: g.cwd, at, end: el.to, mapped: false });
        continue;
      }
      // the sensitive runner: its command line runs through a shell (audit 2026-10-30 HK-01)
      const sr = runnerLine(c, P, boundTok);
      if (sr) {
        push({ ...sr, at: sr.mapped ? sr.at as number : at, end: sr.mapped ? sr.end as number : el.to, cwd: anchor(at), runner: true });
        continue;
      }
      // a file run by its path: a word holding a `/`, no expansion
      if (c.word.includes('/') && !/[$`]/.test(c.word)) {
        const t = fromFile(c.word, at, true, tok);
        if (t) push({ ...t, at, end: el.to, mapped: false });
      }
    }
  }
  return out;
}
// carriedScripts(raw, opts): the scripts a command hands to a shell, parsed the way scanShell parses it. `opts.cwd`
// resolves a script file (without one only an absolute path is read, and only when `files` is true); `opts.run` shares a
// scan run. Scripts it could not read are in `opts.run.unread` (the returned array's `unread` too).
export function carriedScripts(raw: unknown, opts: ScanOpts = {}): CarriedList {
  try { return carriedScriptsIn(raw, opts); }
  catch (e) {
    shellWritesState.bashReading = false;
    shellWritesState.readingsDiffer = false;
    const none: CarriedList = [];
    none.unread = opts.run ? opts.run.unread : [];
    none.unread.push({ at: 0, why: `the reader failed on this command (${(e && (e as { name?: string }).name) || 'error'})`, path: null, force: true });
    return none;
  }
}
function carriedScriptsIn(raw: unknown, opts: ScanOpts = {}): CarriedList {
  const text = String(raw || '');
  const run = opts.run || newRun(opts);
  if (run.budget.over()) { run.unread.push({ at: 0, why: run.budget.why, path: null }); const none: CarriedList = []; none.unread = run.unread; return none; }
  const heredocs = heredocsOf(text);
  const command = joinContinuations(blankComments(blankHeredocs(text, heredocs)));
  const P = parseShell(command);
  const out = carriedBoth(P, text, heredocs, opts, run);
  out.unread = run.unread;
  return out;
}
// carriedBoth: carriedOf, read again with `bashReading` on when the shells part on this command - bash's reading's
// scripts join the first's. The one home for carriedScripts and scanShell (gate 13: scanShell read the first alone, so a
// write only bash's echo carried - a Windows path's backslashes, the text after a `\c` - passed the cross-project guard).
function carriedBoth(P: Parsed, raw: string, heredocs: Heredoc[], opts: ScanOpts, run: Run): CarriedList {
  const outer = shellWritesState.readingsDiffer;
  shellWritesState.readingsDiffer = false;
  const out: CarriedList = carriedOf(P, raw, heredocs, opts, run);
  if (shellWritesState.readingsDiffer && !shellWritesState.bashReading) {
    shellWritesState.bashReading = true;
    try {
      const seen = new Set<string>(out.map((sc) => `${sc.at}\0${sc.text}`));
      for (const sc of carriedOf(P, raw, heredocs, opts, run)) if (!seen.has(`${sc.at}\0${sc.text}`)) out.push(sc);
    } finally { shellWritesState.bashReading = false; }
  }
  shellWritesState.readingsDiffer = outer || shellWritesState.readingsDiffer;
  return out;
}
// A reader that throws fails CLOSED: the whole command is unread, which every gate judges as the act it guards (review 14,
// 2: a stack overflow failed the force-push, rm, commit and cross-project guards open).
export function gitText(raw: unknown, cwd: string): GitText {
  try { return gitTextIn(raw, cwd); }
  catch (e) { return failedRead(raw, cwd, e); }
}
function gitTextIn(raw: unknown, cwd: string): GitText {
  const run = newRun();
  const aliased = expandGitAliases(String(raw || ''), { cwd, run });
  let unreadAt = aliased.unreadAt;
  const markUnread = (at: number): void => { if (unreadAt < 0 || at < unreadAt) unreadAt = at; };
  // Where each piece of the final text runs from: the command from the shell's cwd, each carried script from the
  // directory it runs in - a cd inside one moves what follows it there. `base` is where `text` starts in the final text.
  // `trail` is where each carrying word sits in the text around it, outermost first: a carried script is appended AFTER
  // the command, so its calls run where its carrier stands, never at their place in the joined text (`orderOf`).
  const regions: GitRegion[] = [];
  function withCarried(text: string, dir0: string, base: number, depth: number, trail: number[] = []): string {
    regions.push({ from: base, to: base + text.length, cwd: dir0, trail });
    const u0 = run.unread.length;
    const scripts = carriedScripts(text, { cwd: dir0, files: true, run });
    for (const u of run.unread.slice(u0)) if (u.force || (u.path ? namesGit(u.path) : NAMES_GIT.test(text.slice(u.at)))) markUnread(base + u.at);
    // what the text leaves open is shut first - in a carried script always, since another may be joined after it
    let out = scripts.length || depth > 0 ? text + lexShell(text).close : text;
    for (const sc of scripts) {
      if (run.budget.deep(depth) || run.budget.over()) { if (NAMES_GIT.test(sc.text)) markUnread(base + sc.at); continue; }
      const dir = sc.cwd || dir0;
      const inner = expandGitAliases(sc.text, { cwd: dir, run });
      const at = base + out.length + 1;
      if (inner.unreadAt >= 0) markUnread(at + inner.unreadAt);
      // a trap's action runs as its shell exits, after every other call in it (review 21, F2: `git checkout main; trap 'git
      // checkout "$ORIG"' EXIT; git push -f` replayed the trap's checkout before the push, and passed)
      out += `\n${withCarried(inner.text, dir, at, depth + 1, trail.concat(sc.atExit ? base + text.length : base + sc.at))}`;
    }
    return out;
  }
  // Every byte is charged once, where it comes from: the command here, a script file as it is read (`readScript`).
  // Past the budget the text is not parsed, and unread.
  run.budget.take(aliased.text.length);
  const command = withCarried(aliased.text, cwd, 0, 0);
  const parsed = !run.budget.over() ? parseShell(joinContinuations(blankComments(blankHeredocs(command)))) : null;
  if ((!parsed || parsed.tooDeep) && NAMES_GIT.test(command)) markUnread(0);
  const calls = parsed ? gitCalls(null, parsed) : [];
  const regionCds = new Map<number, Cd[]>();
  const cdTarget = (t: string) => nativePath(unquote(t));
  // A `cd "$WT"` whose variable the same command assigned a LITERAL before it is followed (audit 2026-10-11 SD16, session
  // 5e550009: `WT=<scratch>; git worktree add --detach "$WT" ... && cd "$WT" && git commit` was judged in the project's
  // tree, whose 39-file diff demanded a receipt). The newest literal set before the cd wins; anything else stays unread.
  const events = (parsed && parsed.assignEvents) || [];
  const literalAt = (name: string, at: number): string | null => {
    let v = null;
    for (const e of events) if (e.kind === 'set' && !e.prefix && e.name === name && e.at < at) v = /[$`]/.test(String(e.value)) ? null : e.value;
    return v;
  };
  const resolveCd = (c: Cd): Cd => {
    const t = unquote(String(c[1] || ''));
    if (!/\$/.test(t)) return c;
    const out = t.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m, br, bare) => { const v = literalAt(br || bare, c.index); return v === null ? m : v; });
    if (out === t) return c;
    const copy = Object.assign([], c);
    copy[1] = out;
    return copy;
  };
  // `$(git rev-parse --show-toplevel)` is the work tree holding the directory the shell stands in (review 21, F3: `cd
  // "$(git rev-parse --show-toplevel)" && git push -f` on main went to a folder of that name, and passed); any other
  // substitution is read as before
  const GIT_TOP = /^(?:\$\(\s*git\s+rev-parse\s+--show-toplevel(?:\s+2>\s*\/dev\/null)?\s*\)|`\s*git\s+rev-parse\s+--show-toplevel(?:\s+2>\s*\/dev\/null)?\s*`)$/;
  const workTreeOf = (dir: string | null | undefined): string | null => {
    for (let d = dir, n = 0; d && n < 64; n++) {
      if (fs.existsSync(path.join(d, '.git'))) return d;
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
    return null;
  };
  const regionAt = (at: number): number => {
    let k = regions.length - 1;
    while (k > 0 && (regions[k] as GitRegion).from > at) k--;
    return k;
  };
  // Run order of two positions in the joined text: < 0 when `a` runs first. A call in a carried script runs where its
  // carrier stands (`bash -c 'git switch main' && git push -f` switches before the push), then in its own script's order.
  function orderOf(a: number, b: number): number {
    const ka = (regions[regionAt(a)] as GitRegion).trail.concat(a);
    const kb = (regions[regionAt(b)] as GitRegion).trail.concat(b);
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) if (ka[i] !== kb[i]) return (ka[i] as number) - (kb[i] as number);
    return ka.length - kb.length;
  }
  function callDir(call: GitCall): string {
    const k = regionAt(call.at);
    const r = regions[k] as GitRegion;
    if (!regionCds.has(k)) {
      const own: Cd[] = [];
      for (const c of (parsed ? parsed.cds : []).filter((x) => x.index >= r.from && x.index < r.to)) {
        const top = !c.popd && GIT_TOP.test(unquote(String(c[1] || '')).trim()) ? workTreeOf(anchorer(own, r.cwd, cdTarget)(c.index) || r.cwd) : null;
        if (top) { const copy = Object.assign([], c); copy[1] = top; own.push(copy); } else own.push(resolveCd(c));
      }
      regionCds.set(k, own);
    }
    let dir = anchorAt(regionCds.get(k) as Cd[], call.at, r.cwd, cdTarget) || r.cwd;
    for (const d of call.dirs) if (GIT_TOP.test(String(d).trim())) dir = workTreeOf(dir) || dir; else if (!isVar(d)) dir = path.resolve(dir, nativePath(d));
    try { dir = fs.realpathSync.native(dir); } catch { /* git reports the missing directory itself */ }
    return dir;
  }
  // the one expander, each carried script starting from its own directory (audit 2026-10-30 a0)
  let vars: ShellVars | null = null;
  try { vars = parsed && !parsed.tooDeep ? shellVars(parsed, { cwd, regions }) : null; } catch { vars = null; }
  return { command, parsed, calls, regions, unreadAt, callDir, literalAt, vars, orderOf };
}

// Read a command's writes. `opts` (all optional): `cwd` resolves a script file a shell runs (without one only an
// absolute path is read, and only when `files` is true); `files` false reads no file at all; `aliases` expands git
// aliases first (their lookups run git), `aliasUnreadAt` naming a call whose alias could not be read; `run` shares a
// scan run (its budget and caches) with the caller. `unread` lists what the reader could not read - a script past the
// budget, a fourth level of scripts nested in scripts, a glob in a directory name, a workspace it cannot resolve - as
// { at, why, path }: the caller judges each conservatively.
// A script a shell is handed is read with these same rules: its targets, cds and git writes moved to where it sits in
// this command. A child shell's cds end with it; a sourced script's (`.`, `source`, `eval`) outlive it, up to the end of
// the subshell it runs in. A derived or file script has no place of its own in the command, so its positions are spread
// in order inside the running word's own (below one), which keeps its cds before its writes and every later command
// after them. Nested scripts are read 3 deep; a script at a fourth level is unread.
export function scanShell(rawCommand: unknown, opts: ScanOpts = {}): ShellScan {
  if (opts.depth) return scanShellIn(rawCommand, opts);
  try { return scanShellIn(rawCommand, opts); }
  catch (e) {
    shellWritesState.bashReading = false;
    shellWritesState.readingsDiffer = false;
    let command = '';
    try { command = String(rawCommand || ''); } catch { /* an unprintable value */ }
    const unread = opts.run ? opts.run.unread : [];
    unread.push({ at: 0, why: `the reader failed on this command (${(e && (e as { name?: string }).name) || 'error'})`, path: opts.path || null });
    return { command, quoted: [], inQuotes: () => false, expandVars: (t) => t, cds: [], targets: [], gitWrites: [], aliasUnreadAt: -1, unread };
  }
}
function scanShellIn(rawCommand: unknown, opts: ScanOpts = {}): ShellScan {
  const run = opts.run || newRun(opts);
  let raw = String(rawCommand || '');
  let aliasUnreadAt = -1;
  if (opts.aliases) ({ text: raw, unreadAt: aliasUnreadAt } = expandGitAliases(raw, { cwd: opts.cwd || undefined, run }));
  const empty = (why: string): ShellScan => {
    run.unread.push({ at: 0, why, path: opts.path || null });
    const command = raw;
    const quoted = quotedSpans(command);
    return { command, quoted, inQuotes: spanTest(quoted), expandVars: (t) => t, cds: [], targets: [], gitWrites: [], aliasUnreadAt, unread: run.unread };
  };
  // Every byte is charged once, where it comes from: the command here at the top, a script file as it is read
  // (`readScript`); passes over text already charged cost nothing more (2.1.6 re-verify 4 R4-m2).
  if (!(opts.depth ? !run.budget.over() : run.budget.take(raw.length))) return empty(run.budget.why);
  const heredocs = heredocsOf(raw);
  const command = joinContinuations(blankComments(blankHeredocs(raw, heredocs)));
  const P = parseShell(command);
  if (P.tooDeep) return empty(`subshells nested past ${MAX_NEST}`);
  const assigns = P.assigns;
  // A target word as the shell expands it where it stands (`at`, its index; none reads the command's end): the one
  // expander first - `$HOME` / `${HOME}` / `~` / `$USERPROFILE` / `$env:USERPROFILE`, `$PWD` after a followed cd,
  // `$CLAUDE_PROJECT_DIR`, a name the command assigned, `$(echo ...)` (audit 2026-10-30 HK-13: every `$HOME` spelling was
  // an unexpanded variable to the cross-project guard) - then any literal the command assigned the name, as before.
  let vars: ShellVars | null | undefined;
  const expandVars = (t: unknown, at?: number): string => {
    let s = String(t);
    if (/[$`~%]/.test(s)) {
      if (vars === undefined) {
        try {
          vars = shellVars(P, { cwd: opts.cwd || null, home: opts.home, project: opts.project !== undefined ? opts.project : (process.env.CLAUDE_PROJECT_DIR || null) });
        } catch { vars = null; }
      }
      if (vars) s = vars.expand(s, at === undefined ? Infinity : at);
    }
    return s.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m: string, br: string | undefined, bare: string | undefined) => (assigns.has((br || bare) as string) ? assigns.get((br || bare) as string) as string : m));
  };
  const targets: WriteTarget[] = [];
  const gitWrites: number[] = [];
  for (let k = 0; k < P.cmds.length; k++) {
    const cmd = P.cmds[k] as Cmd;
    if (lateHere(run, k, cmd, opts.path)) break;
    for (const r of cmd.redirs) {
      if (isFileRedir(r)) targets.push({ raw: dequote(r.target.raw), index: r.at, what: 'a shell redirection', verb: '>' });
    }
    for (const c of cmd.cands) {
      writesOf(cmd, c, targets, opts);
      if (c.name === 'git') {
        // a bare `git <mutating>` after a `cd` out of tree writes THAT checkout - the same event as `git -C <dir>`
        const call = gitCallOf(cmd, c);
        if (!call.dirs.length && call.sub && gitMutates(call.sub, call.argv)) gitWrites.push(call.at);
      }
    }
  }
  const runtimes = runtimeScriptsOf(raw, P, heredocs);
  targets.push(...interpreterTargets(raw, P, heredocs, runtimes));
  // the PowerShell tool's own command calling .NET's file API (a quoted one is text, or a runtime's script read above)
  if (/IO\.(?:File|Directory)\]::/i.test(command)) {
    for (const m of command.matchAll(PS_FILE_CALL)) {
      if (P.inQuotes(m.index)) continue;
      for (const p of psFilePaths(m)) targets.push({ raw: p, index: m.index, what: 'a .NET file write', verb: /^delete$/i.test(m[1] as string) ? 'rm' : 'interpreter' });
    }
  }
  const files = opts.files !== undefined ? !!opts.files : !!opts.cwd;
  const depth = opts.depth || 0;
  let scanned: ScannedScript[] = [];
  const carried = carriedBoth(P, raw, heredocs, { cwd: opts.cwd || null, files }, run);
  const cds = carried.length ? P.cds.slice() : P.cds;
  if (carried.length && run.budget.deep(depth)) {
    for (const sc of carried) run.unread.push({ at: sc.at, why: `a script nested ${depth + 1} deep`, path: null });
  } else {
    const closesOf = new Map<number, number | undefined>(P.cmds.map((c): [number, number | undefined] => [c.words.length ? (c.words[0] as Tok).s : -1, c.end]));
    // each carried script's own scan is kept (`scanned`) for the cross-project guard's read half: one read of each script, one budget; `carried` and `runtimes` are the scripts and bodies of that script in turn, down to the scan depth
    for (const sc of carried) {
      if (run.budget.over()) { run.unread.push({ at: sc.at, why: run.budget.why, path: null }); continue; }
      const u0 = run.unread.length;
      const inner = scanShell(sc.text, { cwd: sc.cwd || null, files, aliases: opts.aliases, landing: opts.landing, depth: depth + 1, run, path: sc.path || null });
      scanned.push({ at: sc.at, path: sc.path || null, cmds: inner.cmds || [], expandVars: inner.expandVars, cds: inner.cds, carried: inner.carried || [], runtimes: inner.runtimes || [] });
      for (let u = u0; u < run.unread.length; u++) run.unread[u] = { at: sc.at, why: (run.unread[u] as Unread).why, path: (run.unread[u] as Unread).path || sc.path || null };
      const verbatim = sc.mapped && inner.command.length === sc.text.length;
      const place = verbatim ? (i: number) => sc.at + i : (i: number) => sc.at + (i + 1) / (inner.command.length + 2);
      const closes = sc.sourced ? enclosingEnd(P, sc.at, closesOf) : sc.end;
      for (const t of inner.targets) { t.index = place(t.index); targets.push(t); } // the inner scan's own objects
      for (const c of inner.cds) cds.push({ 0: c[0], 1: c[1], index: place(c.index), end: c.end === undefined ? closes : place(c.end), pushd: c.pushd, popd: c.popd });
      gitWrites.push(...inner.gitWrites.map(place));
    }
  }
  if (cds !== P.cds) cds.sort((a, b) => a.index - b.index);
  targets.sort((a, b) => a.index - b.index);
  if (depth === 0 && cds.length && !run.budget.over()) {
    const deep = compiledAnchor(cds, opts.cwd || '/', normPath).tooLong;
    if (deep >= 0) run.unread.push({ at: deep, why: `a directory past ${MAX_PATH} characters`, path: null });
  }
  // `cmds`, `carried` and `runtimes`: the parsed commands, the scans of the scripts a shell is handed and the scripts a runtime
  // is handed - what the cross-project guard's read half judges, with no second read or parse.
  return { command, quoted: P.spans, inQuotes: P.inQuotes, expandVars, cds, targets, gitWrites, aliasUnreadAt, unread: run.unread, cmds: P.cmds, carried: scanned, runtimes };
}
