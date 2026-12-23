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
import os from 'node:os';
import path from 'node:path';
import { shellWritesState } from './shell-writes-state.mts';
import { type CarriedList, type Cd, type Cmd, type GitCall, type GitRegion, type GitText, type Heredoc, MAX_ALL_TARGETS, MAX_TARGETS, nativePath, TOO_MANY_TARGETS, type Parsed, type Run, type ScannedScript, type ScanOpts, type SensitiveRuns, type ShellScan, type ShellVars, type Unread, type WriteTarget } from './shell-writes-constants.mts';
import { lexShell } from './shell-writes-lex.mts';
import { blankComments, blankHeredocs, dequote, heredocsOf, isVar, joinContinuations, quotedSpans, shellWords, spanTest, unquote } from './shell-writes-quote.mts';
import { MAX_NEST, parseShell, secondReadings, tooHeavy, type Tok } from './shell-writes-walk.mts';
import { anchorAt, anchorer, callWords, compiledAnchor, MAX_PATH } from './shell-writes-words.mts';
import { gitCallOf, gitCalls, gitMutates, isFileRedir, writesOf } from './shell-writes-rules.mts';
import { interpreterTargets, PS_FILE_CALL, psFilePaths, runtimeScriptsOf } from './shell-writes-interp.mts';
import { lateHere, newRun, normPath } from './shell-writes-carried.mts';
import { shellVars } from './shell-writes-vars.mts';
import { expandGitAliases } from './shell-writes-alias.mts';
import { enclosingEnd, failedRead, NAMES_GIT, namesGit } from './shell-writes-git.mts';
import { carriedOf } from './shell-writes-carried-of.mts';
import { arraysOf, followFeeds, MATCH } from './shell-writes-find.mts';
export { SHELL_TOOLS, isShellTool, MOUNT_RE, nativePath, resolveOn, homeDir, TOO_MANY_TARGETS, FOLLOWS_AND_WRITES } from './shell-writes-constants.mts';
export type { Span, Heredoc, Pending, Sub, LexResult, LexSnap, LexFrame, LexMemo, Redir, PFrame, Elem, Cmd, PatternState, Ctx, StackEntry, AssignEvent, Cd, Parsed, WrapperFlags, Pushed, AnchorFrame, AnchorState, NormFn, Anchor, WriteTarget, WritesOpts, PsRow, GitCall, FlagValue, TarPlan, UnzipPlan, CopyPlan, CommandWord, RuntimeScript, Budget, Unread, ScriptText, UnreadFile, ScriptRead, Run, RunOpts, EscapeRead, PrintRead, PackageRead, PackageUnread, PackageInfo, MakeRule, MakefileRead, MakefileUnread, MakefileInfo, ScriptCwd, ScanOpts, RunnerLine, SensitiveRun, SensitiveRuns, BlockMaps, LoopHead, Carried, CarriedList, Fetched, PosArgs, SetEntry, NameUnknown, NameKnown, NameValue, ElementsRead, Expanded, ExpPart, PutOpts, VarRegion, VarOpts, Pwd, ShellVars, PrintSpec, AliasErr, AliasOk, AliasTable, AliasPass, GitRegion, GitText, ScannedScript, ShellScan } from './shell-writes-constants.mts';
export { heredocsOf, heredocBody, heredocVerbatim, heredocSubstitutions, blankHeredocs, blankComments, quotedSpans, unquote, isVar, shellWords, dequote } from './shell-writes-quote.mts';
export { WRAPPERS, RUN_TOOLS, parseShell, groupsAsCuts } from './shell-writes-walk.mts';
export { commandIndex, anchorAt, callWords } from './shell-writes-words.mts';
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
  const text = joinContinuations(blankComments(blankHeredocs(command)));
  const parsed = !run.budget.over() ? parseShell(text) : null;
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
  // The second readings of a command with a function: each only adds. A git call a header hid joins the calls, and one
  // that cannot be read is a doubt.
  const others: NonNullable<GitText['others']> = [];
  let readings = parsed && !parsed.tooDeep && !parsed.cmds.some((cmd) => cmd.long) ? secondReadings(text) : [];
  if (readings.length && tooHeavy((parsed as Parsed).cmds)) { markUnread(0); readings = []; }
  for (const reading of readings) {
    try {
      if (!run.budget.take(text.length)) { markUnread(0); break; }
      const next = parseShell(text, { reading });
      if (next.tooDeep) { markUnread(0); continue; }
      others.push({ parsed: next, vars: shellVars(next, { cwd, regions }) });
      if (reading !== 'headers') continue;
      const have = new Set(calls.map((call) => call.at));
      const more = gitCalls(null, next).filter((call) => !have.has(call.at));
      if (more.length) { for (const call of more) calls.push(call); calls.sort((a, b) => a.at - b.at); }
    } catch { markUnread(0); }
  }
  return { command, parsed, calls, regions, unreadAt, callDir, literalAt, vars, orderOf, others };
}

// What a scan that asked for `finds` could not take as targets: a mark shell-writes-find.mts left among them, and whatever
// stands past `cap`. Both become unread, which the caller judges. With `once` (one command's targets, which all stand in
// one folder) a path named again is the same judgement and counts once.
function capTargets(targets: WriteTarget[], cap: number, unread: Unread[], path: string | null, once = false): void {
  const seen = new Set<string>();
  let kept = 0;
  let over = false;
  for (const t of targets) {
    if (t.unread) { unread.push({ at: t.index, why: t.unread, path }); continue; }
    if (once) {
      const key = `${t.verb}\0${t.what}\0${t.covers ? 1 : 0}\0${t.raw}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    if (kept < cap) targets[kept++] = t;
    else over = true;
  }
  targets.length = kept;
  if (over) unread.push({ at: 0, why: TOO_MANY_TARGETS, path });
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
  try {
    const first = scanShellIn(rawCommand, opts);
    // a chain past the bound is unread already, and a second reading could only say so again
    let readings = (first.cmds || []).some((cmd) => cmd.long) ? [] : first.second || [];
    if (readings.length && tooHeavy(first.cmds || [])) {
      first.unread.push({ at: 0, why: 'a command too long for a second reading of its functions', path: opts.path || null });
      readings = [];
    }
    for (const reading of readings) {
      try { addReading(first, scanShellIn(rawCommand, { ...opts, reading, run: undefined }), opts); }
      catch { first.unread.push({ at: 0, why: 'a second reading of its functions failed', path: opts.path || null }); }
    }
    return first;
  }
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
// A second reading only adds to the first. Each write it names that the first does not - another word, value or folder -
// is one more target, its word expanded and, where the folder differs, joined to it here, so every guard judges it with
// no reader of its own. What it could not read is the first one's doubt too.
function addReading(sure: ShellScan, loose: ShellScan, opts: ScanOpts): void {
  const known = new Set(sure.unread.map((u) => `${u.why}\0${u.path}`));
  for (const u of loose.unread) if (!known.has(`${u.why}\0${u.path}`)) sure.unread.push(u);
  const home = opts.home !== undefined ? opts.home : os.homedir();
  const norm = (t: string): string => nativePath(unquote(t).replace(/^~(?=$|[\\/])/, home));
  const sureAt = anchorer(sure.cds, opts.cwd || null, norm);
  const looseAt = anchorer(loose.cds, opts.cwd || null, norm);
  const key = (raw: string, dir: string | null, t: WriteTarget): string => `${dir}\0${raw}\0${t.verb}\0${t.what}`;
  const have = new Set(sure.targets.map((t) => key(sure.expandVars(t.raw, t.index), sureAt(t.index), t)));
  const more: WriteTarget[] = [];
  for (const t of loose.targets) {
    const raw = loose.expandVars(t.raw, t.index);
    const dir = looseAt(t.index);
    if (have.has(key(raw, dir, t))) continue;
    const moved = dir !== null && dir !== sureAt(t.index) && !/^["']?(?:[~$/\\]|[A-Za-z]:)/.test(raw);
    more.push({ ...t, raw: moved ? path.join(dir as string, unquote(raw)) : raw });
  }
  for (const at of loose.gitWrites) {
    const dir = looseAt(at);
    if (dir !== null && dir !== sureAt(at)) more.push({ raw: dir, index: at, what: 'a git write', verb: 'git', covers: true });
  }
  if (!more.length) return;
  for (const t of more) sure.targets.push(t);
  sure.targets.sort((a, b) => a.index - b.index);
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
  const P = parseShell(command, { reading: opts.reading });
  if (P.tooDeep) return empty(`subshells nested past ${MAX_NEST}`);
  if (P.cmds.some((cmd) => cmd.long)) run.unread.push({ at: 0, why: 'more command prefixes than the guard reads', path: opts.path || null });
  const assigns = P.assigns;
  // the second readings this command, or a script it runs, calls for
  const second = new Set(secondReadings(command));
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
    const own: WriteTarget[] = [];
    for (const r of cmd.redirs) {
      if (isFileRedir(r)) own.push({ raw: dequote(r.target.raw), index: r.at, what: 'a shell redirection', verb: '>' });
    }
    for (const c of cmd.cands) {
      writesOf(cmd, c, own, opts);
      if (c.name === 'git') {
        // a bare `git <mutating>` after a `cd` out of tree writes THAT checkout - the same event as `git -C <dir>`
        const call = gitCallOf(cmd, c);
        if (!call.dirs.length && call.sub && gitMutates(call.sub, call.argv)) gitWrites.push(call.at);
      }
    }
    if (opts.finds) capTargets(own, MAX_TARGETS, run.unread, opts.path || null, true);
    for (const t of own) targets.push(t);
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
      const inner = scanShell(sc.text, { cwd: sc.cwd || null, files, aliases: opts.aliases, landing: opts.landing, finds: opts.finds, depth: depth + 1, run, path: sc.path || null, reading: opts.reading });
      for (const reading of inner.second || []) second.add(reading);
      scanned.push({ at: sc.at, path: sc.path || null, cmds: inner.cmds || [], expandVars: inner.expandVars, cds: inner.cds, carried: inner.carried || [], runtimes: inner.runtimes || [] });
      for (let u = u0; u < run.unread.length; u++) run.unread[u] = { at: sc.at, why: (run.unread[u] as Unread).why, path: (run.unread[u] as Unread).path || sc.path || null };
      const verbatim = sc.mapped && inner.command.length === sc.text.length;
      const place = verbatim ? (i: number) => sc.at + i : (i: number) => sc.at + (i + 1) / (inner.command.length + 2);
      const closes = sc.sourced ? enclosingEnd(P, sc.at, closesOf) : sc.end;
      for (const t of inner.targets) { // the inner scan's own objects
        // a name the script itself set is read with the script's own reader, before the target leaves it - as a second
        // target, since the script may set it only where the outer command did not
        const own = opts.finds && t.raw.includes('$') ? inner.expandVars(t.raw, t.index) : t.raw;
        t.index = place(t.index);
        targets.push(t);
        if (own !== t.raw) targets.push({ ...t, raw: own });
      }
      for (const c of inner.cds) cds.push({ 0: c[0], 1: c[1], index: place(c.index), end: c.end === undefined ? closes : place(c.end), pushd: c.pushd, popd: c.popd });
      gitWrites.push(...inner.gitWrites.map(place));
    }
  }
  if (cds !== P.cds) cds.sort((a, b) => a.index - b.index);
  withBodyWords(P, command, targets, run, opts.path || null);
  if (opts.finds) followFeeds(P.cmds, command, targets, assigns);
  targets.sort((a, b) => a.index - b.index);
  if (opts.finds) capTargets(targets, MAX_ALL_TARGETS, run.unread, opts.path || null);
  if (depth === 0 && cds.length && !run.budget.over()) {
    const deep = compiledAnchor(cds, opts.cwd || '/', normPath).tooLong;
    if (deep >= 0) run.unread.push({ at: deep, why: `a directory past ${MAX_PATH} characters`, path: null });
  }
  // `cmds`, `carried` and `runtimes`: the parsed commands, the scans of the scripts a shell is handed and the scripts a runtime
  // is handed - what the cross-project guard's read half judges, with no second read or parse.
  return { command, quoted: P.spans, inQuotes: P.inQuotes, expandVars, cds, targets, gitWrites, aliasUnreadAt, unread: run.unread, cmds: P.cmds, carried: scanned, runtimes, second: [...second] };
}
// A write a function body makes to its own arguments, or an array's words, is a write to each word they can hold:
// `d() { rm -rf "$@"; }; d <dir>`, `a=(<file>); rm "${a[@]}"`. Each is one more target beside the word as written.
const ARRAY_WORD = /^\$\{([A-Za-z_]\w*)\[([@*]|\d+)\]\}$|^\$\{?([A-Za-z_]\w*)\}?$/;
function withBodyWords(P: Parsed, command: string, targets: WriteTarget[], run: Run, file: string | null): void {
  const arrayed = command.includes('=(') && targets.some((t) => t.raw.includes('$') && ARRAY_WORD.test(unquote(t.raw)));
  if (!arrayed && !P.bodies) return;
  // each array's distinct words in order, read once and only where a target names a variable
  const held = new Map<string, string[]>();
  const long = new Set<string>(); // the arrays not read to their end
  for (const x of arrayed ? arraysOf(command) : []) {
    if (x.words === MATCH) { if (x.long) long.add(x.name); continue; }
    const list = held.get(x.name) || [];
    for (const w of shellWords(x.words)) list.push(w);
    held.set(x.name, list);
  }
  const distinct = new Map<string, string[]>([...held].map(([name, list]) => [name, [...new Set(list)]]));
  const more: WriteTarget[] = [];
  let over = false;
  const add = (t: WriteTarget): void => { if (more.length < MAX_TARGETS) more.push(t); else over = true; };
  const seen = new Set<string>();
  for (const t of targets) {
    if (!t.raw.includes('$')) continue;
    const word = unquote(t.raw);
    const call = callWords(P, word, t.index);
    // a word judged once is not judged again in the same folder; with a cd about, each place is its own
    const once = `${t.verb}\0${t.what}\0${word}\0${P.cds.length || P.bodies ? t.index : ''}`;
    if (seen.has(once)) continue;
    seen.add(once);
    if (call) {
      for (const w of call.words) { if (over) break; add({ ...t, raw: w.raw, index: w.at }); }
      // a delete of what a call hands over, where the call cannot be read, is not judged by its words
      if (call.unread && t.verb === 'rm') run.unread.push({ at: t.index, why: 'a function deletes arguments its call does not spell out', path: file });
      if (call.cut) over = true;
    }
    const a = distinct.size || long.size ? ARRAY_WORD.exec(word) : null;
    const name = a ? a[1] || a[3] : undefined;
    if (name && long.delete(name)) run.unread.push({ at: t.index, why: 'an array past what the guard reads', path: file });
    const words = name ? distinct.get(name) : undefined;
    if (!a || !words) continue;
    if (a[2] !== undefined && /\d/.test(a[2])) { const one = (held.get(name as string) as string[])[Number(a[2])]; if (one !== undefined) add({ ...t, raw: one }); }
    else if (a[1]) for (const raw of words) { if (over) break; add({ ...t, raw }); }
    else add({ ...t, raw: words[0] as string });
  }
  if (over) run.unread.push({ at: 0, why: TOO_MANY_TARGETS, path: file });
  for (const t of more) targets.push(t);
}
