// shell-writes-git-text.mts - a command with its aliases and carried scripts joined, its git calls and where each one runs (gitText).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { Cd, GitCall, GitRegion, GitText, Parsed, ShellVars } from './shell-writes-types.mts';
import { NAMES_GIT, nativePath } from './shell-writes-constants.mts';
import { lexShell } from './shell-writes-lex.mts';
import { blankComments, blankHeredocs, isVar, joinContinuations, unquote } from './shell-writes-quote.mts';
import { parseShell } from './shell-writes-walk.mts';
import { secondReadings, tooHeavy } from './shell-writes-readings.mts';
import { anchorAt, anchorer } from './shell-writes-anchor.mts';
import { gitCalls } from './shell-writes-rules.mts';
import { namesGit, newRun } from './shell-writes-effects.mts';
import { carriedScripts } from './shell-writes-carry.mts';
import { realFolder, workTreeOf } from './shell-writes-scripts-effects.mts';
import { shellVars } from './shell-writes-vars.mts';
import { expandGitAliases } from './shell-writes-alias.mts';
import { failedRead } from './shell-writes-git.mts';
import { GIT_TOP } from './shell-writes-words-constants.mts';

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
    // git follows a link before the `..` behind it, so such a `-C` path is resolved on disk; Windows folds `..` first itself
    const through = (from: string, to: string): string => { try { if (process.platform !== 'win32' && /(?:^|\/)\.\.(?:\/|$)/.test(to)) return realpathSync.native(path.isAbsolute(to) ? to : `${from}/${to}`); } catch { /* git reports the missing folder */ } return path.resolve(from, to); };
    for (const d of call.dirs) if (GIT_TOP.test(String(d).trim())) dir = workTreeOf(dir) || dir; else if (!isVar(d)) dir = through(dir, nativePath(d));
    return realFolder(dir);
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
