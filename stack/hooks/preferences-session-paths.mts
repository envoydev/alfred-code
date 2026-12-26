import fs from 'node:fs';
import os from 'os';
import path from 'path';
import { dataRootRel, docsRootRel, layout, prelude, shellReader } from './preferences-session-base.mts';
import type { Context, Prelude } from './preferences-session-types.mts';
import { PREFS } from './preferences-session-consts.mts';


export const isShell = (name: string | undefined) => (shellReader && typeof shellReader.isShellTool === 'function' ? shellReader.isShellTool(name) : /^(Bash|PowerShell|Monitor)$/.test(String(name)));
export const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
// A path as it sits on disk, resolved through the deepest folder that exists (macOS /var is /private/var).
export function real(p: string): string {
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
export const inside = (dir: string, p: string) => {
  const r = path.relative(fold(dir), fold(p));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};
export const posix = (p: string) => p.split(path.sep).join('/');
const under = (rel: string, dir: string | null | undefined) => !!dir && (fold(rel) === fold(dir) || fold(rel).startsWith(`${fold(dir)}/`));
export const safe = (s: unknown) => String(s || 'nosession').replace(/[^\w.-]/g, '_').slice(-80);
export const squash = (t: unknown) => String(t || '').replace(/\s+/g, ' ').trim();
// The docs engine's glob, the same spelling (docs-base.mts globRe): a bare `*` stops at one segment, `**` crosses them.
export const globRe = (g: string) => new RegExp(`^${g.replace(/\*{3,}/g, '**').replace(/(?:\*\*\/)+(?=\*\*)/g, '').split('**').map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('.*')}$`);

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
  // ones, audit 2026-10-21 Q-1) exists only in the main checkout, never in a linked worktree.
  const prefsDirs = [...new Set([home, ...roots].map(prefsAt))];
  let up: { dir: string, skip: Set<string> }[] | undefined;
  return {
    home, start: begin, bases, prefs: prefsAt(home), prefsDirs,
    // R4b: each linked workspace member's preferences, after the own ones - read on first use only, since this context is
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
  const P = real(abs);
  let best: string | null = null;
  for (const b of ctx.bases) if (inside(b, P) && (!best || b.length > best.length)) best = b;
  if (!best) return null;
  const rel = posix(path.relative(best, P));
  const wt = /^\.claude\/worktrees\/[^/]+\/(.+)$/.exec(rel);
  return wt ? (wt[1] as string) : rel;
}
// Scratch is never the project's code (usage audit 2026-11-03 U17), by the cross-project guard's rule: the OS temp dirs, the
// harness scratch root and the payload's `scratchpad_dir` count only when they hold no checkout of the project (one worked
// on from a temp dir); a project kept under the scratch root gets back only this session's `<root>/<segment>/<session id>`,
// never a folder that holds the project itself.
const UID = typeof process.getuid === 'function' ? process.getuid() : null;
function scratch(ctx: Context, abs: string) {
  const P = real(abs);
  const holdsProject = (dir: string) => ctx.bases.some((b) => inside(dir, b));
  const scratchRoots = UID == null ? [] : [`/tmp/claude-${UID}`, `/private/tmp/claude-${UID}`].map(real);
  const roots = [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', ctx.scratchpad || ''].filter(Boolean).map(real).concat(scratchRoots);
  if (roots.some((r) => inside(r, P) && !holdsProject(r))) return true;
  if (!ctx.sid || !/^[\w-]+$/.test(ctx.sid)) return false;
  return scratchRoots.some((s) => {
    if (!inside(s, P)) return false;
    const [segment, sid] = path.relative(s, P).split(path.sep);
    return Boolean(segment) && sid !== undefined && fold(sid) === fold(String(ctx.sid)) && !holdsProject(path.join(s, String(segment), sid));
  });
}
// Exempt from the code hold: outside the project, scratch (above), the data root and the docs root (the captures write
// there - bar the plan folders, whose plan carries code decisions), .claude/ and .git/.
export function exempt(ctx: Context, abs: string) {
  if (scratch(ctx, abs)) return true;
  const rel = relOf(ctx, abs);
  if (rel === null || rel === '' || rel.startsWith('..')) return true;
  if (ctx.plans.some((d) => under(rel, d))) return false;
  return [ctx.dataRel, ctx.docsRel, '.claude', '.git'].some((d) => !d.startsWith('..') && under(rel, d));
}
