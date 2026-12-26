// shell-writes-scripts-effects.mts - what a command's reader asks the disk: the package.json above a folder, its workspaces, the work tree and a real path.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import fs from 'node:fs';
import path from 'node:path';
import type { PackageInfo, PackageRead, Run } from './shell-writes-types.mts';
import { GLOB_CHARS } from './shell-writes-constants.mts';
import { globMatch } from './shell-writes-carried.mts';
import { listDir, statOf } from './shell-writes-effects.mts';
import { MAX_PARENTS, MAX_WORKSPACE_DIRS } from './shell-writes-scripts-constants.mts';

// The nearest package.json at or above `dir`: { dir, file, scripts, name, workspaces }, { dir, file, unread, why } past the scan
// budget, or null.
export function packageAt(run: Run, dir: string): PackageInfo | null {
  const visited = []; // every directory walked through answers the same, cached for the next call
  let res: PackageInfo | null = null;
  for (let d = dir, i = 0; i < MAX_PARENTS; i++) {
    if (run.packages.has(d)) { res = run.packages.get(d) as PackageInfo | null; break; }
    visited.push(d);
    const file = path.join(d, 'package.json');
    const st = statOf(run, file);
    if (st && st.isFile()) {
      try {
        if (run.budget.take(st.size)) {
          const j = JSON.parse(fs.readFileSync(file, 'utf8'));
          res = { dir: d, file, scripts: j && typeof j.scripts === 'object' && j.scripts ? j.scripts : {}, name: j && j.name, workspaces: j && j.workspaces };
        } else res = { dir: d, file, unread: true, why: run.budget.why };
      } catch { res = { dir: d, file, scripts: {} }; }
      break;
    }
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  for (const v of visited) run.packages.set(v, res);
  return res;
}
// The workspace directories of a package: its `workspaces` (an array or { packages }) or a pnpm-workspace.yaml `packages:`
// list, each pattern a directory, `dir/*` or `dir/**` (one level, then one more). Past MAX_WORKSPACE_DIRS directories: null (unread).
export function workspaceDirs(run: Run, pkg: PackageRead): string[] | null {
  let pats: string[] | null = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : null);
  if (!pats) {
    try {
      const y = fs.readFileSync(path.join(pkg.dir, 'pnpm-workspace.yaml'), 'utf8');
      const lines = y.split(/\r?\n/);
      const at = lines.findIndex((l) => /^packages:[ \t]*$/.test(l));
      if (at >= 0) {
        pats = [];
        for (let i = at + 1; i < lines.length && /^[ \t]*-/.test(lines[i] as string); i++) pats.push((lines[i] as string).replace(/^[ \t]*-[ \t]*/, '').replace(/^['"]|['"]$/g, '').trim());
        pats = pats.filter(Boolean);
      }
    } catch { /* no pnpm workspace file */ }
  }
  if (!pats) return [];
  const out = [];
  for (const pat of pats) {
    if (pat.startsWith('!')) continue;
    const parts = pat.replace(/\/+$/, '').split('/');
    let dirs = [pkg.dir];
    for (const part of parts) {
      const next = [];
      for (const d of dirs) {
        if (part === '**') { next.push(d); for (const e of listDir(run, d) || []) next.push(path.join(d, e)); continue; }
        if (!GLOB_CHARS.test(part)) { next.push(path.join(d, part)); continue; }
        for (const e of listDir(run, d) || []) if (globMatch(part, e)) next.push(path.join(d, e));
      }
      dirs = next;
      if (dirs.length > MAX_WORKSPACE_DIRS) return null;
    }
    for (const d of dirs) { const names = listDir(run, d); if (names && names.has('package.json')) out.push(d); }
    if (out.length > MAX_WORKSPACE_DIRS) return null;
  }
  return out;
}
// The work tree holding `dir`: the nearest folder at or above it with a `.git` entry, or null.
export function workTreeOf(dir: string | null | undefined): string | null {
  for (let d = dir, n = 0; d && n < MAX_PARENTS; n++) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}
// The real path of a folder; one that cannot be resolved comes back as given (git reports the missing directory itself).
export function realFolder(dir: string): string {
  try { return fs.realpathSync.native(dir); } catch { return dir; }
}
