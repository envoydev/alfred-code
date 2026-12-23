// shell-writes-carried-of.mts - carriedOf: the scripts one command hands to a shell, read from its words (the nested functions it used are in the -carried-steps parts).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import type { AssignEvent, Carried, Cmd, Elem, ElementsRead, Expanded, Heredoc, Parsed, PFrame, Run, ScanOpts } from './shell-writes-constants.mts';
import { lexShell } from './shell-writes-lex.mts';
import { dequote } from './shell-writes-quote.mts';
import type { Tok } from './shell-writes-walk.mts';
import { compiledAnchor } from './shell-writes-words.mts';
import { heredocOwners } from './shell-writes-interp.mts';
import { fieldWord, lateHere, normPath, SHELLS, STDIN_FILE } from './shell-writes-carried.mts';
import { packageRun, runnerLine, verbatimWord, writtenScripts } from './shell-writes-scripts.mts';
import { frameWithin, makeRun, PARAM_E, QUAL_AFTER, qualifierCode, singleQuoted } from './shell-writes-make.mts';
import { shellVars } from './shell-writes-vars.mts';
import type { CarriedContext } from './shell-writes-carried-context.mts';
import { unread, boundText, boundTok, fromFile, push, resetPrint, loopWordItems, flagged, procSub } from './shell-writes-carried-steps.mts';
import { printedBy, stdinTexts, subPrint, expandWord, restOf } from './shell-writes-carried-steps-2.mts';

export function carriedOf(P: Parsed, raw: string, heredocs: Heredoc[], opts: ScanOpts, run: Run): Carried[] {
  const ctx = {} as CarriedContext;
  ctx.P = P;
  ctx.raw = raw;
  ctx.run = run;
  const cwd = opts.cwd || null;
  ctx.files = opts.files !== undefined ? !!opts.files : !!cwd;
  ctx.anchor = cwd ? (at) => compiledAnchor(ctx.P.cds, cwd, normPath)(at) : () => null;
  let writtenMap: Map<string, { at: number; text: string }> | null = null; // read only when a script file is looked for: most commands run none
  ctx.written = { get: (abs: string) => { if (!writtenMap) writtenMap = ctx.files ? writtenScripts(ctx.P, ctx.raw, heredocs, ctx.anchor, ctx.run) : new Map(); return writtenMap.get(abs); } };
  // A shell-run string that is one `$NAME` / `${NAME}` the same command bound to a LITERAL before the use is carried as
  // that literal - the newest assignment, `shellVars` `literalOf` (final review 2026-10-30, FC: `C='rm -rf ~'; bash -c
  // "$C"` passed the rm guard, and so did `sh -c`, `eval` and the runner's line). The word is bare or double-quoted, so the
  // calling shell expands it; a bare one is read whole, which errs toward judging. A name bound to a substitution, or
  // never bound, stays out of model. Such a text is marked `bound`: it maps to no span of the command.
  ctx.vars = null;
  ctx.out = [];
  const heredocAt = heredocs.filter((h) => !ctx.P.inQuotes(h.index));
  const owners = heredocOwners(ctx.P, heredocAt);
  // The heredocs each command owns, and each pipeline's, read once
  ctx.docsOf = new Map<Cmd, Heredoc[]>();
  ctx.docsByElem = new Map<Elem, Heredoc[]>();
  for (const h of heredocAt) {
    const o = owners.get(h.index);
    if (!o) continue;
    if (!ctx.docsOf.has(o)) ctx.docsOf.set(o, []);
    (ctx.docsOf.get(o) as Heredoc[]).push(h);
    if (o.elem) { if (!ctx.docsByElem.has(o.elem)) ctx.docsByElem.set(o.elem, []); (ctx.docsByElem.get(o.elem) as Heredoc[]).push(h); }
  }
  // What the substitution at [a, e) of `src` prints through echo, printf or a cat of a heredoc or here-string - the one
  // stream its own commands write (never those of a substitution inside it, already in place), its trailing newlines
  // removed as a substitution removes them: null when none prints. Prints nested past PRINT_DEPTH, or past the parser's
  // nesting limit, are unread (`deepPrint`); each level parses its text once, and what it parses and makes is charged to the
  // scan budget, so no nest of prints grows past it unread
  ctx.deepPrint = false;
  ctx.paramPrint = false; // a print inside a parameter expansion: unread, as `deepPrint`
  ctx.oddPrint = false; // a printf conversion the reader does not model
  // A command word's expansions, as the shell makes them into fields (the twelfth review, 4: `cmd=(git push); "${cmd[@]}"`,
  // `set -- git push; "$@"`, `x=$(echo git push); $x`, `${x:-git push}`, zsh's `${=x}`, `IFS=,` and `$x$y` each ran a
  // push read as one word, or as none). Read: a bound literal, an array `${a[@]}` / `${a[*]}` (`$a` as every element, as
  // zsh), the positional words of the newest `set --`, a `:-` / `-` default, an assignment that is one print substitution
  // and a print substitution in place. An unquoted part is split on IFS (its bound literal, else blanks), a double-quoted
  // one is one field, `"${a[@]}"` and `"$@"` one per element. Returns { fields, plain, bound } - `plain` when the word
  // is only quoted variables, which the command's own name already reads - or { unknown, git } when a part is another
  // program's output or a value the command does not spell out, `git` when its binding or the word names git; null when
  // the word expands nothing.
  ctx.within = frameWithin;
  // Each `set` that sets the positional words: after `--` or `-`, or from its first word that is no option (`set -e --
  // git push`, `set - git push` - the thirteenth review), its words read lazily, each expanded as a command word is
  ctx.setsAt = null;
  // A set's words, read oldest set first: a `"$@"` in one reads the set before it, already read, so a chain of
  // `set -- "$@" a` costs one level of recursion, never one per set (review 14, 2: 2,000 sets overflowed the stack and
  // every guard failed open)
  ctx.setsRead = 0;
  ctx.arrays = new Map<AssignEvent, ElementsRead>();
  // `name[i]=...` / `name[i]+=...` between an array's assignment and its use: the elements are no longer the list's
  ctx.elemAt = null;
  // Whether anything binding `name` - a loop's word list, an assignment, an append, an element - names git as a word (the
  // thirteenth review: `for c in "git push"; do $c; done` and `cmd=(git); cmd+=(push); "${cmd[@]}"` ran unread)
  // Bounded (review 14, 6: `\([^)]*\)` rescanned to the end of the text at each `a=(`, 8.8 s on 200 KB): a loop list is read
  // to 1 KB - a longer one is judged as naming git - and an array to its first `)`, found once for every array after it.
  ctx.binders = new Map<string, boolean>();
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
  ctx.loopScan = null; // once per command: an assignment to a computed name anywhere, and each eval / source / `.`
  ctx.loopOk = new Map<string, boolean>();
  const unsureAt = lexShell(ctx.raw).unsure;
  if (unsureAt >= 0) unread(ctx, unsureAt, 'a heredoc with no terminator line inside a substitution, which bash 3.2 ends at its ) and bash 5 and zsh do not');
  if (lexShell(ctx.raw).doubt >= 0) unread(ctx, lexShell(ctx.raw).doubt, lexShell(ctx.raw).doubtWhy);
  // An unquoted heredoc's body is expanded before its command reads it, so each `$( )` and backtick in it runs, in a
  // subshell, where the command stands (the differential fuzzer against bash and zsh, 2026-11-05: `cat <<E` holding
  // `$(git push)` went unread by every guard). A backtick's `\``, `\$` and `\\` are undone first, as bash does.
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
  // zsh runs the code a glob qualifier names - `*(e:'git push':)`, `*(+fn)` - for each file the glob matches, and the `(e)` flag of
  // a parameter expansion expands its value again (the eleventh review: both went unread by every guard). A qualifier list
  // is a `( )` opened right after a word character, never an empty `()`; bash reads the same text as an extglob, which runs
  // nothing, so reading it as zsh errs toward judging. An `(e)` value the command bound to a literal is carried, any other
  // unread.
  // Each list is read at its own level, a nested `( )` a blank in it, so a nest is read once, not once per level (the
  // twelfth review, 6: `a(` nested 100,000 deep read its text 100,000 times)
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
    if (!ctx.run.budget.take(own.length)) { unread(ctx, fr.open, ctx.run.budget.why); break; }
    for (const code of qualifierCode(own)) push(ctx, { text: code, at: fr.open, end: fr.close + 1, mapped: false, cwd: ctx.anchor(fr.open) });
  }
  for (const m of ctx.P.command.matchAll(PARAM_E)) {
    if (!/e/.test((m[1] as string).replace(/[jslrZgI_](\W).*?\1/g, '')) || singleQuoted(ctx.P, m.index)) continue;
    if (!ctx.vars) ctx.vars = shellVars(ctx.P, {});
    const v = ctx.vars.literalOf(m[2] as string, m.index);
    if (v === null) unread(ctx, m.index, "zsh's (e) flag expands again a value the command does not spell out");
    else push(ctx, { text: v, at: m.index, end: m.index + m[0].length, mapped: false, cwd: ctx.anchor(m.index), bound: true });
  }
  for (let k = 0; k < ctx.P.cmds.length; k++) {
    const cmd = ctx.P.cmds[k] as Cmd;
    if (lateHere(ctx.run, k, cmd)) break;
    for (const c of cmd.cands) {
      const tok = cmd.words[c.at] as Tok;
      const at = tok.s;
      const el = cmd.elem || { from: at, to: ctx.P.command.length, cmds: [cmd] };
      const name = c.name;
      // A command word that is an unquoted substitution or variable: the shell splits what it expands to into words, the
      // first of them the command (beside the eleventh review: `$(echo git push)`, ``echo git` push`, `x="git push"; $x` and
      // `x="rm -rf /"; $x` each ran unread). The words are literal - `literalWords` - and a word quoted outside its
      // substitutions is one word, a command of that whole name. A variable is read from the literal the command bound it to,
      // never its name as a path (`rm -rf /` named nothing); another program's output is not known before it runs, and stays
      // as it was read. A word that names no print is not parsed again.
      if (/[$`]/.test(tok.raw)) {
        resetPrint(ctx);
        const x = expandWord(ctx, tok, at, cmd.frame);
        const items = x && x.unknown && x.git ? loopWordItems(ctx, tok, cmd) : null;
        if (items) {
          const rest = restOf(ctx, tok, c, cmd);
          flagged(ctx, at);
          for (const it of items) if (it.trim()) push(ctx, { text: it + rest, at, end: el.to, mapped: false, cwd: ctx.anchor(at) });
          continue;
        }
        if (x && x.unknown && x.git) unread(ctx, at, 'a command word built from a value the reader cannot know, whose binding names git', null, true);
        // a first field reading `NAME=...` is left to the parser, which already reads such a word both as a name and as an
        // assignment: a line re-read from it would count the command after it twice
        const words = x && x.fields && !x.plain && !/^[A-Za-z_]\w*=/.test(x.fields[0] || '') ? x.fields.map(fieldWord).join(' ') : '';
        if (words.trim()) {
          const rest = restOf(ctx, tok, c, cmd);
          flagged(ctx, at);
          push(ctx, { text: words + rest, at, end: el.to, mapped: false, cwd: ctx.anchor(at), ...((x as Extract<Expanded, { fields: string[] }>).bound ? { bound: true } : {}) });
          continue;
        }
        flagged(ctx, at);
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
          continue;
        }
        const inner = file >= 0 && !stdin ? procSub(ctx, args[file]) : null;
        if (inner) { for (const t of printedBy(ctx, inner, at)) push(ctx, { ...t, cwd: t.cwd !== undefined ? t.cwd : ctx.anchor(at), at, end: el.to, mapped: false }); continue; }
        if (file >= 0 && !stdin) {
          const t = fromFile(ctx, argv[file], at, false, args[file]);
          if (t) push(ctx, { ...t, at, end: el.to, mapped: false });
          continue;
        }
        const texts = stdinTexts(ctx, cmd, el, at);
        for (const t of texts) push(ctx, { ...t, cwd: t.cwd !== undefined ? t.cwd : ctx.anchor(at), at, end: el.to, mapped: false });
        continue;
      }
      if (name === 'eval') {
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
        continue;
      }
      if (name === 'env') { // `env -S '<line>'` splits the line into a command it runs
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
          const v = boundTok(ctx, c.args[k]);
          push(ctx, { text: v !== null ? v : action, at, end: el.to, mapped: false, sourced: true, atExit: true, cwd: ctx.anchor(at), ...(v !== null ? { bound: true } : {}) });
        }
        continue;
      }
      if (name === 'source' || name === '.') {
        const inner = procSub(ctx, c.args[0]);
        if (inner || STDIN_FILE.test(c.argv[0] || '')) {
          for (const t of inner ? printedBy(ctx, inner, at) : stdinTexts(ctx, cmd, el, at)) push(ctx, { ...t, cwd: t.cwd !== undefined ? t.cwd : ctx.anchor(at), at, end: el.to, mapped: false, sourced: true });
          continue;
        }
        const t = fromFile(ctx, c.argv[0], at, false, c.args[0]);
        if (t) push(ctx, { ...t, at, end: el.to, mapped: false, sourced: true });
        continue;
      }
      if (ctx.files && (name === 'make' || name === 'gmake' || name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun')) {
        const base = ctx.anchor(at);
        if (base === null) continue;
        const got = name === 'make' || name === 'gmake' ? makeRun(ctx.run, c.argv, base) : packageRun(ctx.run, name, c.argv, base);
        if (!Array.isArray(got)) { unread(ctx, at, got.why, got.path); continue; }
        for (const g of got) push(ctx, { text: g.text, cwd: g.cwd, at, end: el.to, mapped: false });
        continue;
      }
      // the sensitive runner: its command line runs through a shell (audit 2026-10-30 HK-01)
      const sr = runnerLine(c, ctx.P, (...a) => boundTok(ctx, ...a));
      if (sr) {
        push(ctx, { ...sr, at: sr.mapped ? sr.at as number : at, end: sr.mapped ? sr.end as number : el.to, cwd: ctx.anchor(at), runner: true });
        continue;
      }
      // a file run by its path: a word holding a `/`, no expansion
      if (c.word.includes('/') && !/[$`]/.test(c.word)) {
        const t = fromFile(ctx, c.word, at, true, tok);
        if (t) push(ctx, { ...t, at, end: el.to, mapped: false });
      }
    }
  }
  return ctx.out;
}
