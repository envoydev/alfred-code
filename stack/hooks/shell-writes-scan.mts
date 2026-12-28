// shell-writes-scan.mts - what a command writes, with every script it hands to a shell (scanShell).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import os from 'node:os';
import path from 'node:path';
import { shellWritesState } from './shell-writes-state.mts';
import type { Cmd, ScannedScript, ScanOpts, ShellScan, ShellVars, Tok, Unread, WriteTarget } from './shell-writes-types.mts';
import { MAX_ALL_TARGETS, MAX_TARGETS, PS_FILE_CALL, nativePath } from './shell-writes-constants.mts';
import { blankComments, blankHeredocs, dequote, heredocsOf, joinContinuations, quotedSpans, spanTest, unquote } from './shell-writes-quote.mts';
import { parseShell } from './shell-writes-walk.mts';
import { secondReadings, tooHeavy } from './shell-writes-readings.mts';
import { anchorer, compiledAnchor } from './shell-writes-anchor.mts';
import { gitCallOf, gitMutates, isFileRedir, writesOf } from './shell-writes-rules.mts';
import { interpreterTargets, psFilePaths, runtimeScriptsOf } from './shell-writes-interp.mts';
import { lateHere } from './shell-writes-carried.mts';
import { newRun, normPath } from './shell-writes-effects.mts';
import { carriedBoth } from './shell-writes-carry.mts';
import { capTargets, withBodyWords } from './shell-writes-scan-targets.mts';
import { shellVars } from './shell-writes-vars.mts';
import { expandGitAliases } from './shell-writes-alias.mts';
import { enclosingEnd } from './shell-writes-git.mts';
import { followFeeds, readPwdRoots } from './shell-writes-find.mts';
import { MAX_NEST, MAX_PATH } from './shell-writes-words-constants.mts';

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
  for (const t of interpreterTargets(raw, P, heredocs, runtimes)) targets.push(t);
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
      for (const w of inner.gitWrites) gitWrites.push(place(w));
    }
  }
  if (cds !== P.cds) cds.sort((a, b) => a.index - b.index);
  withBodyWords(P, command, targets, run, opts.path || null);
  if (opts.finds) { readPwdRoots(command, targets, depth ? null : opts.cwd || null); followFeeds(P.cmds, command, targets, assigns); }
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
