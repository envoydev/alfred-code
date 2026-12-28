// guard-cross-project-write-roots.mts - where the guard's boundaries lie: the real-path memo, the git top and worktree tests, the workspace top and the memory folders.
// Every value it reads is a field of the per-run cell (guard-cross-project-write-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import path from 'node:path';
import { fold, layout, real } from './guard-cross-project-write-base.mts';
import { withoutDataAlias } from './layout-data-volume.mts';
import { HOME, untrackedLocal } from './guard-cross-project-write-helpers.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { MemberMemory, MemoryDirs } from './guard-cross-project-write-types.mts';

// The climb reads the cache first and touches the disk top-down from the deepest folder it already knows: a folder
// that does not exist has no children, so `cd pkg9 && cp a b9` costs one existsSync, never one per level.
export function realish(p: string): string {
  const key = String(p);
  // The place of a link that ONE target only removes or replaces (command.mts seedLinkAt): read first, held for that target alone, never cached.
  const here = guardCrossProjectWriteState.linkHere.get(key);
  if (here !== undefined) return here;
  if (guardCrossProjectWriteState.realishSeen.has(key)) return (guardCrossProjectWriteState.realishSeen.get(key) as string);
  // `/` from a C: project is C:\, whatever drive this hook process started on (shell-writes.mts resolveOn)
  const abs = guardCrossProjectWriteState.resolveOn ? guardCrossProjectWriteState.resolveOn(p, guardCrossProjectWriteState.ROOT) : path.resolve(guardCrossProjectWriteState.nativePath(p));
  const chain = [abs]; // abs, its parent, ... up to the deepest folder the cache knows EXISTS, or the filesystem root
  const knownReal = (d: string) => guardCrossProjectWriteState.realExisting.has(d) && guardCrossProjectWriteState.realExisting.get(d) !== null;
  for (let i = 0; i < 64 && !knownReal((chain[chain.length - 1] as string)); i++) {
    const up = path.dirname((chain[chain.length - 1] as string));
    if (up === chain[chain.length - 1]) break;
    chain.push(up);
  }
  let out = null;
  let known = -1; // the index in `chain` of the deepest folder found to exist
  for (let i = chain.length - 1; i >= 0; i--) {
    const dir = (chain[i] as string);
    if (!guardCrossProjectWriteState.realExisting.has(dir)) guardCrossProjectWriteState.realExisting.set(dir, fs.existsSync(dir) ? real(dir) : null);
    if (guardCrossProjectWriteState.realExisting.get(dir) === null) {
      for (let j = i - 1; j >= 0; j--) guardCrossProjectWriteState.realExisting.set((chain[j] as string), null); // below a missing folder nothing exists
      break;
    }
    known = i;
  }
  if (known >= 0) out = path.join((guardCrossProjectWriteState.realExisting.get((chain[known] as string)) as string), ...chain.slice(0, known).reverse().map((d) => path.basename(d)));
  out = withoutDataAlias(out ?? abs);
  guardCrossProjectWriteState.realishSeen.set(key, out);
  return out;
}
export function inside(target: string, dir: string): boolean {
  const t = fold(withoutDataAlias(realish(target)));
  const d = fold(withoutDataAlias(dir));
  return t === d || t.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
}
export function sessionScratchAllowed(target: string): boolean {
  if (!guardCrossProjectWriteState.SESSION_ID) return false;
  const t = realish(target);
  return guardCrossProjectWriteState.droppedScratch.some((s) => {
    if (!inside(t, s)) return false;
    const [segment, sid] = path.relative(s, t).split(path.sep);
    if (!segment || sid === undefined || fold(sid) !== fold(guardCrossProjectWriteState.SESSION_ID)) return false;
    return !inside(guardCrossProjectWriteState.ROOT, path.join(s, segment, sid));
  });
}
// A LINKED WORKTREE of this project's own repository is the project (audit 2026-10-11 SD16, session 5e550020: two Edits
// in a `git worktree add` sibling the session had just made were blocked as another project, and the ask that followed
// ended in the worktree's removal - 569.1k). Judged from the files git itself writes, no git call: the nearest folder
// holding `.git` above the target, its `.git` FILE's `gitdir:` line, and that gitdir's `commondir` - the common git dir
// must be this ROOT's own.
function commonGitDir(dir: string): string | null {
  try {
    const dotGit = path.join(dir, '.git');
    const st = fs.statSync(dotGit);
    if (st.isDirectory()) return fold(real(dotGit));
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    if (!m) return null;
    const gitdir = path.resolve(dir, guardCrossProjectWriteState.nativePath(m[1]));
    let common = gitdir;
    try { common = path.resolve(gitdir, guardCrossProjectWriteState.nativePath(fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim())); } catch { /* a gitdir with no commondir is its own */ }
    return fold(real(common));
  } catch { return null; }
}
// The home folder is never a repository top for this check, as layout's gitTopOf and projectRootOf read it: a dotfiles repository in HOME would make every folder under
// HOME 'the same repository' as the project, and a write or read to any of them would pass.
function gitTopOf(p: string): string | null {
  let dir = p;
  const home = HOME ? fold(real(HOME)) : null;
  for (let i = 0; i < 64; i++) {
    if (home !== null && fold(real(dir)) === home) return null;
    if (holdsGit(dir)) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}
export function sameRepoWorktree(t: string): boolean {
  if (guardCrossProjectWriteState.rootCommon === undefined) { const top = gitTopOf(guardCrossProjectWriteState.ROOT); guardCrossProjectWriteState.rootCommon = top ? commonGitDir(top) : null; }
  if (!guardCrossProjectWriteState.rootCommon) return false;
  const top = gitTopOf(t);
  return !!top && commonGitDir(top) === guardCrossProjectWriteState.rootCommon;
}
export function memoryOf(): MemoryDirs {
  if (guardCrossProjectWriteState.memoryDirs !== undefined) return guardCrossProjectWriteState.memoryDirs;
  guardCrossProjectWriteState.memoryDirs = { members: [], own: [] };
  try {
    if (!layout || typeof layout.memoryDirsOf !== 'function' || !layout.workspaceOn({ env: process.env, projectRoot: guardCrossProjectWriteState.ROOT })) return guardCrossProjectWriteState.memoryDirs;
    const own = layout.memoryDirsOf(guardCrossProjectWriteState.ROOT).map(realish);
    const ownKeys = new Set(own.map(fold));
    const members: MemberMemory[] = [];
    for (const m of layout.workspaceChain(layout.chainProjectOf(guardCrossProjectWriteState.ROOT)).members) {
      for (const d of layout.memoryDirsOf(m.root)) {
        const dir = realish(d);
        // A folder holding this project is no member memory to it (a deny there would bar its own files).
        if (!ownKeys.has(fold(dir)) && !inside(guardCrossProjectWriteState.ROOT, dir)) members.push({ dir, root: m.root });
      }
    }
    guardCrossProjectWriteState.memoryDirs = { members, own };
  } catch { /* fail open: no member memory to guard */ }
  return guardCrossProjectWriteState.memoryDirs;
}
export function workspaceTop(): string | null {
  if (guardCrossProjectWriteState.boundary !== undefined) return guardCrossProjectWriteState.boundary;
  guardCrossProjectWriteState.boundary = null;
  try {
    if (!layout || typeof layout.workspaceChain !== 'function' || !layout.workspaceOn({ env: process.env, projectRoot: guardCrossProjectWriteState.ROOT })) return guardCrossProjectWriteState.boundary;
    const { members } = layout.workspaceChain(layout.chainProjectOf(guardCrossProjectWriteState.ROOT));
    const top = members.length ? realish((members[members.length - 1] as { root: string }).root) : null;
    if (top && !(HOME && inside(HOME, top))) guardCrossProjectWriteState.boundary = top; // a top holding the home folder opens nothing
  } catch { guardCrossProjectWriteState.boundary = null; }
  return guardCrossProjectWriteState.boundary;
}
// Member memory is compared case-folded on darwin too (R071): realish fixes the case only of a folder that exists, and
// APFS opens either spelling, so `-ROOT/memory` reached a member's folder not made yet. Only this deny side folds there -
// an allowance folded on a case-sensitive volume would open a sibling.
export const memFold = (p: unknown): string => (process.platform === 'win32' || process.platform === 'darwin' ? String(p).toLowerCase() : String(p));
const memInside = (target: string, dir: string): boolean => {
  const t = memFold(realish(target));
  const d = memFold(dir);
  return t === d || t.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
};
// A target holding a glob (R072) is a member's memory when it CAN expand into one: its segments match the folder's in
// order (`*` and `?` within a segment, a `[...]` class) until the folder's run out, the rest anything - and a `**`
// segment (bash globstar) matches any number of folders, none included (final review m5: it counted as one).
const GLOB_CHAR = /[*?[]/;
const segGlob = (seg: string): RegExp => new RegExp(`^${seg.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^')}$`, 's');
function globReaches(target: string, dir: string): boolean {
  const t = memFold(realish(target)).split(path.sep);
  const d = memFold(dir).split(path.sep);
  const seen: Map<number, boolean> = new Map();
  const segMatch = (pat: string, seg: string): boolean => {
    if (!GLOB_CHAR.test(pat)) return pat === seg;
    try { return segGlob(pat).test(seg); } catch { return true; }
  };
  const reach = (i: number, j: number): boolean => {
    if (j === d.length) return true;
    if (i === t.length) return false;
    const key = i * (d.length + 1) + j;
    if (seen.has(key)) return (seen.get(key) as boolean);
    const ok = t[i] === '**' ? reach(i + 1, j) || reach(i, j + 1) : segMatch((t[i] as string), (d[j] as string)) && reach(i + 1, j + 1);
    seen.set(key, ok);
    return ok;
  };
  return reach(0, 0);
}
export function memberMemory(t: string): MemberMemory | null {
  const { members, own } = memoryOf();
  const hit = members.find((m) => memInside(t, m.dir)) || (GLOB_CHAR.test(String(t)) && members.find((m) => globReaches(t, m.dir)));
  return hit && !own.some((o) => memInside(o, hit.dir) && memInside(t, o)) ? hit : null;
}
// The memory folder the user's own settings name outside the account dir (the managed or account settings.json, or a
// settings.local.json git does not track - never a file a clone can carry), whatever the switch says - unless it holds
// the project or the home folder, which would swallow the gate (`ownMemory` below tests that).
export function trustedMemoryFolder(): string | null {
  if (guardCrossProjectWriteState.memoryFolder === undefined) {
    guardCrossProjectWriteState.memoryFolder = null;
    try {
      const dir = layout && typeof layout.trustedMemoryDir === 'function' ? layout.trustedMemoryDir(guardCrossProjectWriteState.ROOT, { untracked: untrackedLocal }) : null;
      if (dir) guardCrossProjectWriteState.memoryFolder = realish(dir);
    } catch { /* fail closed: no allowance */ }
  }
  return guardCrossProjectWriteState.memoryFolder;
}
export function ownMemory(t: string): boolean {
  const dir = trustedMemoryFolder();
  return dir !== null && !inside(guardCrossProjectWriteState.ROOT, dir) && !(HOME && inside(HOME, dir)) && inside(t, dir);
}
export const holdsGit = (dir: string): boolean => { if (!guardCrossProjectWriteState.gitAt.has(dir)) guardCrossProjectWriteState.gitAt.set(dir, fs.existsSync(path.join(dir, '.git'))); return (guardCrossProjectWriteState.gitAt.get(dir) as boolean); };
