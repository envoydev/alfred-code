// layout-plans.mts - the top of layout.mts: the shared types, the data and docs roots, the stats and plan paths, the plan files, the
// move map and the project-root readers. Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports every name.
import fs, { type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type Env = NodeJS.ProcessEnv;
export interface IgnoreEntry { category: string; name: string }
interface PlanFile { id: string; shape: 'folder' | 'flat'; md: string; dir: string | null; mtimeMs: number }
// A row of LAYOUT_MOVES: a split of flow/, a move of one folder or file, or a folder removed where it is empty.
export interface FlowMove { from: string; base: 'data'; split: 'flow'; to?: undefined; file?: undefined; rename?: undefined; lintOnly?: boolean | undefined; removeIfEmpty?: undefined }
export interface FolderMove { from: string; base: 'data' | 'docs'; to: string; split?: undefined; file?: true | undefined; rename?: Record<string, string> | undefined; lintOnly?: boolean | undefined; removeIfEmpty?: undefined }
export interface EmptyMove { from: string; removeIfEmpty: true; base?: undefined; to?: undefined; split?: undefined; file?: undefined; rename?: undefined; lintOnly?: boolean | undefined }
export type LayoutMove = FlowMove | FolderMove | EmptyMove;
// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
export function envOf(env: Record<string, string | undefined>, suffix: string): string | undefined
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
}
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
export const dataRoot = (env: Env = process.env): string => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const docsRoot = (env: Env = process.env): string => envOf(env, 'DOCS_PATH') || `${dataRoot(env)}/docs`;
// A receipt the user's yes writes (the approval, the commit and push gates, every *-ALLOW) is an approval; every
// other file the hooks kept in the old flow/ is session scratch.
const APPROVAL_NAME = /^(?:APPROVAL|COMMIT-GATE|PUSH-GATE|[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-ALLOW)$/;
export const flowKind = (name: unknown): 'approvals' | 'sessions' => (APPROVAL_NAME.test(String(name)) ? 'approvals' : 'sessions');
// B16: whether `target` (a path as written, resolved against `root`) sits inside the data root - the plugin's own state, which is
// no project file: it draws no docs hold and no path rule.
const under = (folder: string, root: string, target: unknown): boolean =>
{
    const rel = path.relative(path.resolve(root, folder), path.resolve(root, String(target)));
    return !!rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
export const underDataRoot = (root: string, target: unknown, env: Env = process.env): boolean => under(dataRoot(env), root, target);
// The same for the plugin's own state apart from the docs root: `.alfred/docs/` holds the user's own docs, a project file in this respect.
export const underStateOnly = (root: string, target: unknown, env: Env = process.env): boolean => underDataRoot(root, target, env) && !under(docsRoot(env), root, target);
export const statsPath = (root: string, parts: string[], env: Env = process.env): string => path.resolve(root, dataRoot(env), 'statistics', ...parts);
export const legacyStatsPath = (root: string, parts: string[], env: Env = process.env): string => path.resolve(root, docsRoot(env), ...parts);
export const exists = (file: string) =>
{
    try { return fs.existsSync(file); }
    catch { return false; }
};
// The new path when it exists, else the old one when IT exists, else the new path (where a write would go).
export const pick = (fresh: string, legacy: string): string => (exists(fresh) || !exists(legacy) ? fresh : legacy);
export const findStats = (root: string, parts: string[], env: Env = process.env): string => pick(statsPath(root, parts, env), legacyStatsPath(root, parts, env));
// Where a plan file lives: work/plans/, and the pre-2.8.0 plans/ for the 2.x line.
export const planDirs = (root: string, env: Env = process.env): [string, string] => [path.resolve(root, docsRoot(env), 'work', 'plans'), path.resolve(root, docsRoot(env), 'plans')];
// PER-PLAN APPROVALS (2026-10-20): an implementer brief names its plan on a `plan: <id>` line, and only that plan's
// stamp, <data root>/state/approvals/<id>/APPROVAL, passes it - one APPROVAL for the project let a second session's plan
// dispatch on the first one's yes. The id is the plan file's name without `.md`, or a run's own id; a path or a file
// name on the line is reduced to it. undefined: no line (a pre-2.8.0 brief); null: a line holding no valid id.
export const PLAN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export function planIdOf(text: unknown): string | null | undefined
{
    const line = /^plan:[ \t]*(.*)$/m.exec(String(text || ''));
    if (!line) return undefined;
    const value = (line[1] as string).trim();
    // PF1 F1: a plan folder named with a trailing slash reads as its id.
    const name = ((value.replace(/[\\/]+$/, '').split(/[\\/]/).pop()) as string).replace(/\.md$/i, '');
    return value && !/\s/.test(value) && PLAN_ID.test(name) ? name : null;
}
// PF1 D1: a plan is a folder `plans/<id>/` holding `<id>.md` (and its status.json / scoring.json), or a flat
// `plans/<name>.md` of an older release. A folder id is a plan id that is no Windows device name and does not end in a
// dot, so a folder made on one OS opens on the other.
export const PLAN_DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?$/i;
export const planFolderId = (name: unknown): boolean => typeof name === 'string' && PLAN_ID.test(name) && !PLAN_DEVICE.test(name) && !name.endsWith('.');
const statOf = (file: string): Stats | null => { try { return fs.statSync(file); } catch { return null; } };
// Every plan under each plan dir, in planDirs order, ids ascending inside a dir; a link is followed. Never throws.
export function planFiles(root: string, env: Env = process.env): PlanFile[]
{
    const out: PlanFile[] = [];
    for (const dir of planDirs(root, env))
    {
        let names: string[] = [];
        try { names = fs.readdirSync(dir); }
        catch { continue; }
        const found: PlanFile[] = [];
        for (const name of names)
        {
            const full = path.join(dir, name);
            const st = statOf(full);
            if (!st) continue;
            if (st.isDirectory())
            {
                if (!planFolderId(name)) continue;
                const md = path.join(full, `${name}.md`);
                const mdSt = statOf(md);
                if (!mdSt || !mdSt.isFile()) continue;
                const statusSt = statOf(path.join(full, 'status.json'));
                const mtimeMs = Math.max(mdSt.mtimeMs, statusSt && statusSt.isFile() ? statusSt.mtimeMs : 0);
                found.push({ id: name, shape: 'folder', md, dir: full, mtimeMs });
            }
            // PF1 flat plan - until 4.0.0: a single-file plan is listed beside the folders
            else if (st.isFile() && /\.md$/i.test(name))
                found.push({ id: name.replace(/\.md$/i, ''), shape: 'flat', md: full, dir: null, mtimeMs: st.mtimeMs });
        }
        found.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : x.shape === y.shape ? 0 : x.shape === 'folder' ? -1 : 1));
        out.push(...found);
    }
    return out;
}
// The plan a path belongs to, by the path's text alone (either slash), or null. PF1 D1.
export function planOf(file: unknown): { id: string, shape: 'folder', dir: string, md: string } | { id: string, shape: 'flat', dir: null, md: string } | null
{
    if (typeof file !== 'string' || !file) return null;
    const text = file.replace(/[\\/]+$/, '');
    const segs = text.split(/[\\/]/);
    const n = segs.length;
    const folder = (id: string, dir: string): { id: string, shape: 'folder', dir: string, md: string } => ({ id, shape: 'folder', dir, md: `${dir}${dir.charAt(dir.length - id.length - 1)}${id}.md` });
    if (n >= 3 && segs[n - 3] === 'plans' && planFolderId(segs[n - 2]) && [`${segs[n - 2]}.md`, 'status.json', 'scoring.json'].includes((segs[n - 1] as string)))
        return folder((segs[n - 2] as string), text.slice(0, text.length - (segs[n - 1] as string).length - 1));
    if (n >= 2 && segs[n - 2] === 'plans' && /\.md$/i.test((segs[n - 1] as string)))
        return { id: (segs[n - 1] as string).replace(/\.md$/i, ''), shape: 'flat', dir: null, md: file };
    if (n >= 2 && segs[n - 2] === 'plans' && planFolderId(segs[n - 1]))
        return folder((segs[n - 1] as string), text);
    return null;
}
// The move map, `from` relative to the docs root; `to` relative to `base` - the data root or the docs root.
const COVERAGE_RENAME = Object.freeze({ 'COVERAGE.md': 'COVERAGE-QUALITY.md', raw: 'coverage-raw' });
// The architecture map's home since the capture-awareness merge (2026-10-29): the map and its ORIENTATION take awareness
// names, the rest keep theirs; watch.json is no entry, so the mover merges it into awareness's on its own.
export const ARCH_RENAME = Object.freeze({
    'ARCHITECTURE.md': 'ARCHITECTURE-AWARENESS.md', 'ORIENTATION.md': 'ARCHITECTURE-ORIENTATION-AWARENESS.md', 'BRANCH-DELTA.md': 'BRANCH-DELTA.md',
    references: 'references', history: 'history',
});
// Which file is the project's run book (the project split, 2026-10-29): the new name, else the old one an install not
// yet updated holds, else the new name (nothing captured yet). One home for the code's readers; layout.mts
// re-exports it, and capture-awareness's awareness-constants.mts keeps its own two-name list, held to this one by a test.
export function runBookKey(docsDir: string): string
{
    const has = (key: string) => exists(path.join(docsDir, 'awareness', `${key}.md`));
    return has('RUN-AND-DEBUG-AWARENESS') || !has('PROJECT-AWARENESS') ? 'RUN-AND-DEBUG-AWARENESS' : 'PROJECT-AWARENESS';
}
export const LAYOUT_MOVES: readonly Readonly<LayoutMove>[] = Object.freeze(([
    { from: 'flow', base: 'data', split: 'flow' },
    { from: 'history', base: 'data', to: 'state/history' },
    { from: 'hook-blocks', base: 'data', to: 'statistics/hook-blocks' },
    { from: 'tools-usage', base: 'data', to: 'statistics/tools-usage' },
    { from: 'usage-report', base: 'data', to: 'statistics/usage-report' },
    { from: 'docs-log.jsonl', base: 'data', to: 'statistics/docs-log.jsonl', file: true },
    { from: 'plans', base: 'docs', to: 'work/plans' },
    { from: 'specs', base: 'docs', to: 'work/specs' },
    { from: 'diagnoses', base: 'docs', to: 'work/diagnoses' },
    { from: 'cross-project-tasks', base: 'docs', to: 'work/cross-project-tasks' },
    { from: 'related-context', base: 'docs', to: 'work/cross-project-tasks' },
    // The coverage doc's home since capture-quality (2026-10-29): a 2.8+ install moves from quality/test-coverage/, an
    // older one straight from test-coverage/ - the 2.8 row first, so its doc wins where both homes exist. `rename` maps
    // the first segment under `from` to its name under `to`; an entry it does not name stays, named in the log.
    { from: 'quality/test-coverage', base: 'docs', to: 'quality', rename: COVERAGE_RENAME },
    { from: 'test-coverage', base: 'docs', to: 'quality', rename: COVERAGE_RENAME },
    { from: 'loops', base: 'docs', to: 'quality/loops' },
    { from: 'tutorial', base: 'docs', to: 'explanations' },   // the explainer's folder (item 6, 2026-10-25)
    // The architecture map's home since the capture-awareness merge (2026-10-29). LINT ONLY: lint 65 names the old home
    // with its renames, migrateLayout skips the row, and docs.migrateArchitecture moves the folder with its watch merge,
    // overlays and refs - one mover.
    { from: 'architecture', base: 'docs', to: 'awareness', rename: ARCH_RENAME, lintOnly: true },
    { from: '.branches', removeIfEmpty: true },
] satisfies LayoutMove[]).map((row) => Object.freeze(row)));
// THE PROJECT A FOLDER BELONGS TO (moved here from the retired memory engine, 2026-10-24). The launch directory of a
// command or a seat's Bash, bounded the way hook-prelude's set-up gate reads a folder: the checkout is the git top level
// (gitTopOf), or the nearest folder between the start and that top level holding the install record; with no git it is
// the start alone. Nothing above the checkout's top level is read - a record planted in a shared ancestor would redirect
// the state (T1). A home directory is never passed: its .claude/ is the account dir.
//   checkout  the folder the session works in.
//   project   the install the checkout belongs to - in a linked worktree the main checkout whenever that one holds a record,
//             so a seat in a worktree writes the state the main session and the next seat read.
const INSTALL_RECORDS = [['alfred-code.stamp'], ['hooks', 'docs.js']];
export const holdsRecord = (dir: string): boolean => INSTALL_RECORDS.some((r) => fs.existsSync(path.join(dir, '.claude', ...r)));
// THE SESSION'S ROOT, the cross-project guard's (the config guard keeps `CLAUDE_PROJECT_DIR || cwd` and also watches this root's files in settingsAt): CLAUDE_PROJECT_DIR, which the harness
// sets for every hook; else the nearest folder at or above `cwd` holding a `.git` entry, since `cwd` may be a sub-folder the session moved into; else `cwd` itself.
// The climb stops at the home folder, as gitTopOf's does: a `.git` in the home (a dotfiles repository) makes no project of every folder under it, and a home is never a root.
export function sessionRoot(cwd: string, env: Env = process.env): string
{
    if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
    const home = dirKey(os.homedir());
    let dir = path.resolve(cwd);
    for (let i = 0; i < 64; i++)
    {
        if (dirKey(dir) === home) break;
        if (fs.existsSync(path.join(dir, '.git'))) return dir;
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return cwd;
}
export function realpathOrSelf(p: string): string
{
    try { return fs.realpathSync.native(p); } catch { /* not there */ }
    try { return fs.realpathSync(p); } catch { /* not there */ }
    // Not created yet: its deepest existing folder resolved natively, the rest re-attached (an 8.3 parent kept short
    // while its project resolved long - 2.1.7, the windows-2025 job).
    const abs = path.resolve(p);
    const rest: string[] = [];
    for (let dir = abs; ;)
    {
        const up = path.dirname(dir);
        if (up === dir) return abs;
        rest.unshift(path.basename(dir));
        dir = up;
        try { return path.join(fs.realpathSync.native(dir), ...rest); } catch { /* keep climbing */ }
    }
}
// The form two directory spellings are compared in: folded on Windows, where names are case-insensitive.
export const dirKey = (p: string): string => { const r = realpathOrSelf(p); return path.sep === '\\' ? r.toLowerCase() : r; };
// The main checkout of a linked worktree (a `.git` FILE naming `<main>/.git/worktrees/<n>`), read from the files alone.
export function worktreeMain(top: string): string | null
{
    try
    {
        // A `.git` folder is a main checkout: no read (a hook start pays for the throw).
        if (!fs.statSync(path.join(top, '.git'), { throwIfNoEntry: false })?.isFile()) return null;
        const line = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(path.join(top, '.git'), 'utf8'));
        if (!line) return null;
        const gitdir = path.resolve(top, (line[1] as string));
        let common: string | null = null;
        try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); }
        catch { if (path.basename(path.dirname(gitdir)) === 'worktrees') common = path.dirname(path.dirname(gitdir)); }
        return common && path.basename(common) === '.git' ? path.dirname(common) : null;
    }
    catch { return null; }
}
// The checkout's git top level: the first folder at or above `from` holding a `.git`, '' when a home or '/' comes first.
// A `.git` another user owns is no repository (git(1) SECURITY, safe.directory). `uid` is null where the platform has none.
const ownUid = () => (typeof process.getuid === 'function' ? process.getuid() : null);
export function gitTopOf(from: string, { home = os.homedir(), uid = ownUid() }: { home?: string | undefined, uid?: number | null | undefined } = {}): string
{
    const homeKey = dirKey(home);
    for (let at = from; ;)
    {
        if (dirKey(at) === homeKey) return '';
        let git: Stats | null = null;
        try { git = fs.statSync(path.join(at, '.git'), { throwIfNoEntry: false }) || null; } catch { /* not this level */ }
        if (git) return uid === null || git.uid === uid ? at : '';
        const up = path.dirname(at);
        if (up === at) return '';
        at = up;
    }
}
export function projectRootOf(start: string | undefined, { home = os.homedir() }: { home?: string | undefined } = {}): { checkout: string, project: string }
{
    const from = path.resolve(start || process.cwd());
    const top = gitTopOf(from, { home });
    if (!top) return { checkout: from, project: from };
    let checkout = top;
    for (let at = from; at !== top; at = path.dirname(at)) if (holdsRecord(at)) { checkout = at; break; }
    const main = worktreeMain(top);
    if (main) for (const at of [path.join(main, path.relative(top, checkout)), main]) if (holdsRecord(at)) return { checkout, project: at };
    return { checkout, project: checkout };
}
