import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataRootRel, docsRootRel, layout, prelude, shellReader } from './preferences-session-base.mts';
import type { AncestorDir, Context, Prelude } from './preferences-session-types.mts';
import { PREFS, SHELL_TOOLS } from './preferences-session-consts.mts';
import { posix } from './preferences-session-text.mts';

export const isShell = (name: string | undefined): boolean => (shellReader && typeof shellReader.isShellTool === 'function' ? shellReader.isShellTool(name) : SHELL_TOOLS.test(String(name)));
export const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
// A path as it sits on disk, resolved through the deepest folder that exists (macOS /var is /private/var).
function climbed(p: string): string {
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch { /* not there yet: one folder up */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.unshift(path.basename(cur));
    cur = up;
  }
}
// Each path is asked of the disk once: a hook process judges one call, nothing moves under it, and one long command can
// name the same path in every word.
const resolved = new Map<string, string>();
export function real(p: string): string {
  const abs = path.resolve(p);
  let out = resolved.get(abs);
  if (out === undefined) resolved.set(abs, (out = climbed(abs)));
  return out;
}
export const inside = (dir: string, p: string): boolean => {
  const r = path.relative(fold(dir), fold(p));
  return r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r);
};
const under = (rel: string, dir: string | null | undefined): boolean => !!dir && (fold(rel) === fold(dir) || fold(rel).startsWith(`${fold(dir)}/`));

// ---- where the docs are -------------------------------------------------------------------------------------------
// The session's folder, its checkouts up to the git top level and, for a linked worktree, the main checkout: the docs are
// the first of them holding the preferences folder (`home`); a target is judged against the deepest checkout holding it.
export function contextOf(start: string): Context {
  const begin = real(start);
  let roots = [begin];
  try { roots = (prelude() as Prelude).checkoutsOf(begin).map(real); } catch { /* no prelude: the session folder alone */ }
  const prefsAt = (at: string) => path.resolve(at, docsRootRel(), PREFS);
  const home = roots.find((at) => { try { return fs.statSync(prefsAt(at)).isDirectory(); } catch { return false; } }) || begin;
  const checkouts = roots.filter((at) => fs.existsSync(path.join(at, '.git')));
  const bases = [...new Set([home, ...checkouts])];
  const relTo = (abs: string) => posix(path.relative(home, path.resolve(home, abs)));
  // Each doc is read where it first sits: the home's folder, then the other checkouts' - a doc git keeps out (the personal
  // ones) exists only in the main checkout, never in a linked worktree.
  const prefsDirs = [...new Set([home, ...roots].map(prefsAt))];
  let up: AncestorDir[] | undefined;
  return {
    home, start: begin, bases, prefs: prefsAt(home), prefsDirs,
    // Each linked workspace member's preferences, after the own ones - read on first use only, since this context is
    // built on every hook call.
    get ancestorDirs() {
      if (up === undefined) { try { up = layout && layout.ancestorPrefsDirs ? layout.ancestorPrefsDirs(home) : []; } catch { up = []; } }
      return up;
    },
    dataRel: relTo(dataRootRel()), docsRel: relTo(docsRootRel()),
    plans: (layout ? layout.planDirs(home) : [path.resolve(home, docsRootRel(), 'work', 'plans'), path.resolve(home, docsRootRel(), 'plans')]).map(relTo),
  };
}
// The project path of a target, or null outside every base. A seat's worktree under `.claude/worktrees/<n>/` mirrors the
// project, so its lead is dropped.
export function relOf(ctx: Context, abs: string): string | null {
  const at = real(abs);
  let best: string | null = null;
  for (const base of ctx.bases) if (inside(base, at) && (!best || base.length > best.length)) best = base;
  if (!best) return null;
  const rel = posix(path.relative(best, at));
  return /^\.claude\/worktrees\/[^/]+\/(.+)$/.exec(rel)?.[1] ?? rel;
}
// Scratch is never the project's code, by the cross-project guard's rule: the OS temp dirs, the
// harness scratch root and the payload's `scratchpad_dir` count only when they hold no checkout of the project (one worked
// on from a temp dir); a project kept under the scratch root gets back only this session's `<root>/<segment>/<session id>`,
// never a folder that holds the project itself.
const UID = typeof process.getuid === 'function' ? process.getuid() : null;
function isScratch(ctx: Context, abs: string): boolean {
  const at = real(abs);
  const holdsProject = (dir: string): boolean => ctx.bases.some((b) => inside(dir, b));
  const scratchRoots = UID == null ? [] : [`/tmp/claude-${UID}`, `/private/tmp/claude-${UID}`].map(real);
  const roots = [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', ctx.scratchpad || ''].filter(Boolean).map(real).concat(scratchRoots);
  if (roots.some((r) => inside(r, at) && !holdsProject(r))) return true;
  if (!ctx.sid || !/^[\w-]+$/.test(ctx.sid)) return false;
  return scratchRoots.some((s) => {
    if (!inside(s, at)) return false;
    const [segment, sid] = path.relative(s, at).split(path.sep);
    return Boolean(segment) && sid !== undefined && fold(sid) === fold(String(ctx.sid)) && !holdsProject(path.join(s, String(segment), sid));
  });
}
// Exempt from the code hold: outside the project, scratch (above), the data root and the docs root (the captures write
// there - bar the plan folders, whose plan carries code decisions), .claude/ and .git/.
export function exempt(ctx: Context, abs: string): boolean {
  if (isScratch(ctx, abs)) return true;
  const rel = relOf(ctx, abs);
  const climbsOut = (p: string): boolean => p === '..' || p.startsWith('../');
  if (rel === null || rel === '' || climbsOut(rel)) return true;
  if (ctx.plans.some((d) => under(rel, d))) return false;
  return [ctx.dataRel, ctx.docsRel, '.claude', '.git'].some((d) => !climbsOut(d) && under(rel, d));
}
// The checkout the session runs in: the nearest folder from its start up to the git top holding an install record, else
// the top (layout.mts projectRootOf) - never a plain sub-folder, whose own docs root is no place of the project's.
export function sessionCheckout(ctx: Context): string {
  try { return layout && ctx.start ? layout.projectRootOf(ctx.start).checkout : ctx.home; } catch { return ctx.home; }
}
