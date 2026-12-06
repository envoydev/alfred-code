// THE USAGE SCOPE (workspace W2, D7 to D13): which projects a usage audit reads from where it is invoked, the
// transcript folders that hold their sessions, and what is left out. At a workspace root: the root and every project
// joined below it; in a joined child, a standalone project or with the switch off: that project alone. Built on the
// installer's own walkers (`chain`, `subtree`) and W3's one rule for an ignored project (`ignoredBy`) - no walker here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from '../stack/hooks/layout.mts';
import * as workspace from './install/workspace.mts';

interface WalkRow { root: string; rel: string; parentRel: string | null; state: string }
interface IgnoredBy { ignored?: boolean; root: string }
interface WorkspaceApi
{
    readWorkspace(root: string): { state: string; view: { ignoredChildren: string[] } };
    chain(root: string, opts?: { maxDepth?: number }): { members: { root: string }[] };
    realKey(p: string): string;
    ignoredBy(folder: string, opts: { env: NodeJS.ProcessEnv }): IgnoredBy | null;
    workspaceOn(opts: { env: NodeJS.ProcessEnv; projectRoot: string }): boolean;
    subtree(top: string, opts: { env: NodeJS.ProcessEnv; log: (line: string) => void }): WalkRow[];
}
export interface UsageScope
{
    projects: { rel: string; root: string; dirs: string[] }[];
    leftOut: { rel: string; why: string }[];
    notes: string[];
}

const ws = workspace as WorkspaceApi;

// Review finding 10: the project's own transcripts folder, `<config>/projects/<name>`. Claude Code names it from the
// NATIVE path, every non-alphanumeric character a '-' (the documented rule), so on Windows 'C:\\Users\\me\\repo' is
// 'C--Users-me-repo'. Derived from the analyzer's own cwd, never in a command body: a shell's `pwd | sed` gets
// '-c-Users-me-repo' under Git Bash.
export function sessionsDirOf(cwd: unknown, configDir: string): string {
  return path.join(configDir, 'projects', String(cwd).replace(/[^a-zA-Z0-9]/g, '-'));
}

const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const realOf = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const posix = (p: string): string => p.split(path.sep).join('/');

// The transcript folders of one project: the folder its own path names (and, for the start project, the folder the
// path as given names - Claude Code keeps the cwd as typed), then, where the project is its own git top or in no
// repository, the folder Claude Code names past 200 characters (`defaultMemoryDirs`' parent). Existing folders only.
function dirsOf(root: string, given: string[], { env, configDir, rel, notes }: { env: NodeJS.ProcessEnv; configDir: string; rel: string; notes: string[] }): string[]
{
  const dirs: string[] = [];
  const add = (d: string) => { if (isDir(d) && !dirs.some((o) => layout.pathKey(o) === layout.pathKey(d))) dirs.push(d); };
  for (const p of given) add(sessionsDirOf(p, configDir));
  const top = layout.gitTopOf(root);
  if (!top || layout.pathKey(top) === layout.pathKey(root)) for (const m of layout.defaultMemoryDirs(root, { env })) add(path.dirname(m));
  else if (String(root).replace(/[^a-zA-Z0-9]/g, '-').length > layout.MEMORY_NAME_MAX)
    notes.push(`${rel}: a path past 200 characters inside another repository - its transcript folder is not looked up`);
  return dirs;
}

// A walked row whose own record reads and whose chain's first member is not the row above it in the walk.
function namesAnother(row: WalkRow, parentRow: WalkRow): boolean
{
  if (ws.readWorkspace(row.root).state === 'garbage') return false;
  const first = ws.chain(row.root, { maxDepth: 1 }).members[0];
  return !first || ws.realKey(first.root) !== ws.realKey(parentRow.root);
}

// The project a start belongs to. In a repository, layout.projectRootOf's; in none (where it answers the start alone), the
// nearest folder at or above the start holding the install record (3.12 #2) - the climb memberOf makes - stopping
// below the home folder, whose .claude is the account's; with no record, the start.
function projectOf(given: string, env: NodeJS.ProcessEnv): string
{
  const own = layout.projectRootOf(given).project;
  if (layout.gitTopOf(given)) return own;
  const homes = new Set([env.HOME, env.USERPROFILE, os.homedir()].filter((h): h is string => Boolean(h)).map((h) => layout.dirKey(h)));
  for (let at = given; !homes.has(layout.dirKey(at)); at = path.dirname(at))
  {
    if (layout.holdsRecord(at)) return at;
    if (path.dirname(at) === at) break;
  }
  return own;
}

// Whether `p` holds `folder` and its mark there stands (W3's one rule: ignoredBy names that holder, `ignored` true).
function ignoredHere(folder: string, p: WalkRow, env: NodeJS.ProcessEnv): boolean
{
  const by = ws.ignoredBy(folder, { env });
  return Boolean(by && by.ignored && ws.realKey(by.root) === ws.realKey(p.root));
}

// { projects: [{ rel, root, dirs }], leftOut: [{ rel, why }], notes: [string] } - `rel` from the start project, `.` for
// it, always first. A left-out row is named once and never beside a counted project (D20 through `ignoredBy`).
export function usageScope(start: string, { env = process.env }: { env?: NodeJS.ProcessEnv } = {}): UsageScope
{
  const notes: string[] = [];
  const given = path.resolve(start);
  const top = projectOf(given, env);
  if (layout.pathKey(top) !== layout.pathKey(given))
    notes.push(`scope: started in ${posix(path.relative(top, given))} - the sessions read are those started at the project root`);
  const whole = ws.workspaceOn({ env, projectRoot: top }) && ws.chain(top).members.length === 0;
  const rows = whole ? ws.subtree(top, { env, log: (l) => notes.push(l) }) : [{ root: realOf(top), rel: '.', parentRel: null, state: 'ok' }];
  const byRel = new Map(rows.map((r) => [r.rel, r]));
  const left = new Map();
  const projects = [];
  for (const row of rows)
  {
    if (row.parentRel !== null)
    {
      const why = left.has(row.parentRel) ? `under ${row.parentRel}`
        : row.state === 'gone' ? 'gone'
          : (ws.ignoredBy(row.root, { env }) || {}).ignored ? 'ignored'
            // @ts-expect-error - Map.get may be undefined; a parent row always precedes its children in the walk, and a guard would change what a missing one does
            : namesAnother(row, byRel.get(row.parentRel)) ? 'names another parent' : null;
      if (why) { left.set(row.rel, why); continue; }
    }
    projects.push(row);
  }
  // What the walk could not see: an ignored path is out of `children` already (W3), so each project's own list names it
  // - only where that project is the entry's holder and the mark stands (a folder of its own repository is no mark).
  if (whole) for (const p of projects)
  {
    const read = ws.readWorkspace(p.root);
    if (read.state === 'garbage') continue;
    for (const entry of read.view.ignoredChildren)
    {
      const rel = p.rel === '.' ? entry : `${p.rel}/${entry}`;
      if (left.has(rel) || projects.some((q) => q.rel === rel)) continue;
      if (ignoredHere(path.join(p.root, ...entry.split('/')), p, env)) left.set(rel, 'ignored');
    }
  }
  const configDir = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), '.claude');
  return {
    projects: projects.map((p) => ({
      rel: p.rel, root: p.root, dirs: dirsOf(p.root, p.rel === '.' ? [top, p.root] : [p.root], { env, configDir, rel: p.rel, notes }),
    })),
    leftOut: [...left].map(([rel, why]) => ({ rel, why })),
    notes,
  };
}
