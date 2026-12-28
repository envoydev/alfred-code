// shell-writes-scripts-effects.mts - what a command's reader asks the disk: the package.json above a folder, its workspaces, the work tree and a real path.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import fs from 'node:fs';
import path from 'node:path';
import type { PackageInfo, PackageRead, Run, WorkspaceFolder } from './shell-writes-types.mts';
import { GLOB_CHARS } from './shell-writes-constants.mts';
import { globMatch } from './shell-writes-carried.mts';
import { listDir, statOf } from './shell-writes-effects.mts';
import { MAX_PARENTS, MAX_WORKSPACE_DIRS, PARENT_STEP, WS_FLOW, WS_HEAD,WS_HIDDEN_HEAD, WS_ITEM, WS_NEXT_KEY, WS_SKIPPED, WS_WALK_MAX } from './shell-writes-scripts-constants.mts';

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
// The patterns of a pnpm-workspace.yaml. `whole`: [] where it holds no `packages` key, null where the list has a line this
// reader does not know. Else the dash lines right under a bare `packages:`, what the released reader takes.
function pnpmList(text: string, whole: boolean, every: boolean): string[] | null {
  const lines = text.split(/\r?\n/);
  if (whole) return knownList(lines);
  if (every) {
    const flow = lines.map((l) => WS_FLOW.exec(l)).find(Boolean);
    const read = flow ? (flow[1] as string).split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : knownList(lines);
    if (read?.length) return read;
  }
  const head = lines.findIndex((l) => /^packages:[ \t]*$/.test(l));
  if (head < 0) return [];
  const taken: string[] = [];
  for (let i = head + 1; i < lines.length && /^[ \t]*-/.test(lines[i] as string); i++) taken.push((lines[i] as string).replace(/^[ \t]*-[ \t]*/, '').replace(/^['"]|['"]$/g, '').trim());
  return taken.filter(Boolean);
}
// The list in the lines this reader knows, comments and blank lines included.
function knownList(lines: string[]): string[] | null {
  const at = lines.findIndex((l) => WS_HEAD.test(l));
  if (at < 0) return lines.some((l) => WS_HIDDEN_HEAD.test(l)) ? null : [];
  const pats: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (WS_SKIPPED.test(line)) continue;
    if (WS_NEXT_KEY.test(line)) break;
    const item = WS_ITEM.exec(line);
    if (!item) return null;
    pats.push((item[1] ?? item[2] ?? item[3]) as string);
  }
  return pats;
}
// Whether a folder right below `dir` holds folders of its own, which `**` reaches and this walk does not.
function deeper(run: Run, dir: string): boolean {
  const below = (d: string): string[] => [...listDir(run, d) || []].filter((n) => n !== 'node_modules' && !n.startsWith('.')).map((n) => path.join(d, n));
  return below(dir).some((child) => below(child).some((grandchild) => listDir(run, grandchild) !== null));
}
// The folders right below `dir`, `node_modules` and dot folders aside. The listing is kept, so no folder is read twice.
function foldersIn(run: Run, dir: string, known: Map<string, WorkspaceFolder[]>): WorkspaceFolder[] {
  let folders = known.get(dir);
  if (folders) return folders;
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); run.listing.set(dir, new Set(entries.map((e) => e.name))); } catch { /* holds no folder */ }
  folders = entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && e.name !== 'node_modules' && !e.name.startsWith('.')).map((e) => ({ dir: path.join(dir, e.name), isLink: e.isSymbolicLink() }));
  known.set(dir, folders);
  return folders;
}
// Every folder at or below `dir`, as far as WS_WALK_MAX: what is past it is left unwalked, never reported unread. A
// linked folder counts and is not walked into.
function subtree(run: Run, dir: string, known: Map<string, WorkspaceFolder[]>): string[] {
  const found: WorkspaceFolder[] = [{ dir, isLink: false }];
  for (let i = 0; i < found.length && found.length < WS_WALK_MAX; i++) {
    const at = found[i] as WorkspaceFolder;
    if (!at.isLink) found.push(...foldersIn(run, at.dir, known));
  }
  return found.map((folder) => folder.dir);
}
// The workspace directories of a package: its `workspaces` (an array or { packages }) or a pnpm-workspace.yaml `packages:`
// list, each pattern a directory, `dir/*` or `dir/**` (one level, then one more). Null (unread): past MAX_WORKSPACE_DIRS
// directories. `whole` is for a call that stays unread unless the list is read in full: pnpm's own file comes first
// (`pnpm`), and a list line this reader does not know, a `**` that goes deeper than the walk or a pattern that matches
// no package is null too. `every` is for `pnpm -r`, which runs in all of them: a flow list is read and `**` walked to
// any depth, and neither leaves a call unread.
export function workspaceDirs(run: Run, pkg: PackageRead, { pnpm = false, whole = false, every = false }: { pnpm?: boolean, whole?: boolean, every?: boolean } = {}): string[] | null {
  let pats: string[] | null = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : null);
  if (!pats || pnpm) {
    try {
      const listed = pnpmList(fs.readFileSync(path.join(pkg.dir, 'pnpm-workspace.yaml'), 'utf8'), whole, every);
      if (!listed) return null;
      pats = listed;
    } catch (error) { if (whole && (error as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
  }
  if (!pats) return [];
  const out: string[] = [];
  const known = new Map<string, WorkspaceFolder[]>();
  for (const pat of pats) {
    if (typeof pat !== 'string') return null;
    if (pat.startsWith('!')) continue;
    const parts = pat.replace(/\/+$/, '').split('/');
    let dirs = [pkg.dir];
    const isDeep = every && !whole && parts.at(-1) === '**';
    for (const part of isDeep ? parts.slice(0, -1) : parts) {
      const next = [];
      for (const d of dirs) {
        if (part === '**') { if (whole && deeper(run, d)) return null; next.push(d); for (const e of listDir(run, d) || []) next.push(path.join(d, e)); continue; }
        if (!GLOB_CHARS.test(part)) { next.push(path.join(d, part)); continue; }
        for (const e of listDir(run, d) || []) if (globMatch(part, e)) next.push(path.join(d, e));
      }
      dirs = next;
      if (dirs.length > MAX_WORKSPACE_DIRS) return null;
    }
    if (isDeep) {
      const deep = dirs.flatMap((d) => subtree(run, d, known)).filter((d) => !out.includes(d) && listDir(run, d)?.has('package.json'));
      out.push(...deep.slice(0, MAX_WORKSPACE_DIRS - out.length));
      continue;
    }
    const found = dirs.filter((d) => listDir(run, d)?.has('package.json'));
    if (whole && !found.length) return null;
    for (const d of found) out.push(d);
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
// The folder `to` names from `from`, as `git -C` reads it: a link is followed before the `..` behind it, so such a path
// is resolved on disk and not folded as text. One that cannot be resolved keeps its `..`. Windows folds `..` first itself.
export function folderThrough(from: string, to: string): string {
  const joined = path.isAbsolute(to) ? to : `${from}${path.sep}${to}`;
  if (process.platform === 'win32' || !PARENT_STEP.test(joined)) return path.resolve(from, to);
  try { return fs.realpathSync.native(joined); } catch { return joined; }
}
// The real path of a folder; one that cannot be resolved comes back as given (git reports the missing directory itself).
export function realFolder(dir: string): string {
  try { return fs.realpathSync.native(dir); } catch { return dir; }
}
