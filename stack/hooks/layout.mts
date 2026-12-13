// layout.mts - THE ONE HOME of the 2.8.0 data-root layout (the user's rulings of 2026-10-20). The data root holds
// three things, grouped by who writes them and whether they are committed:
//   <data root>/docs/         what the project is - committed when ALFRED_CODE_DOCS_VERSIONING is git
//   <data root>/state/        the hooks' live state - approvals/ (what the user said yes to), sessions/ (scratch
//                             for running sessions) and history/ (one record per session); never committed
//   <data root>/statistics/   the ledgers - hook-blocks/, tools-usage/, usage-report/, docs-log.jsonl; never committed
// Before 2.8.0 all of it sat under the docs root. The core plugin updates its hooks itself, while the folders move
// only when /alfred-code:update runs, so a hook WRITES the new path and READS the new path first, the old one second
// (findState / findStats / planDirs), while an install that was never updated still holds the old one. LAYOUT_MOVES is
// the move map the installer applies (scripts/install/docs.mts migrateLayout). Only Node's own modules are imported (fs,
// path, os, crypto) plus ./workspace-file.mts, the workspace record's one reader - itself an engine: the engines copy
// both beside themselves (HOOK_ENGINES) and load them with no prelude.
import { createHash } from 'node:crypto';
import fs, { type Dirent, type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as workspaceFile from './workspace-file.mts';

type Env = NodeJS.ProcessEnv;
interface IgnoreEntry { category: string; name: string }
interface Member { root: string; rel: string; dataRoot: string; ignores: IgnoreEntry[]; kept: string[] }
interface PlanFile { id: string; shape: 'folder' | 'flat'; md: string; dir: string | null; mtimeMs: number }
interface InheritedMode { value: string; from: string; file: string }
interface MemoryOpts { env?: Env | undefined; home?: string | undefined; managed?: string | undefined; platform?: string | undefined }
interface Dotenv { values: Record<string, string>; bad: number[] }
// A row of LAYOUT_MOVES: a split of flow/, a move of one folder or file, or a folder removed where it is empty.
export interface FlowMove { from: string; base: 'data'; split: 'flow'; to?: undefined; file?: undefined; rename?: undefined; lintOnly?: boolean | undefined; removeIfEmpty?: undefined }
export interface FolderMove { from: string; base: 'data' | 'docs'; to: string; split?: undefined; file?: true | undefined; rename?: Record<string, string> | undefined; lintOnly?: boolean | undefined; removeIfEmpty?: undefined }
export interface EmptyMove { from: string; removeIfEmpty: true; base?: undefined; to?: undefined; split?: undefined; file?: undefined; rename?: undefined; lintOnly?: boolean | undefined }
export type LayoutMove = FlowMove | FolderMove | EmptyMove;

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
function envOf(env: Record<string, string | undefined>, suffix: string): string | undefined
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

const STATE_KINDS = new Set(['approvals', 'sessions', 'history', 'handoff']);
const kindOf = (kind: string): string =>
{
    if (!STATE_KINDS.has(kind)) throw new Error(`layout: unknown state kind '${kind}'`);
    return kind;
};

export const statePath = (root: string, kind: string, name: string, env: Env = process.env): string => path.resolve(root, dataRoot(env), 'state', kindOf(kind), name);
// The wip route's two state files, both in sessions/ (stack-auto-run plan, task 4). Each id in a name is cut to letters, digits,
// dash and underscore - any other character becomes an underscore - so no id moves a file out of the folder, and a reader
// opens the exact name it computes, never a prefix scan. A name that joins ids joins them with a dot, which no id holds, so
// two sets of ids never make one name.
const nameId = (id: unknown): string => String(id).replace(/[^A-Za-z0-9_-]/g, '_') || '_';
// The branches a session's `plan-status.js fail --wip-branch` vouched for, one JSON line each: { branch, plan, task, at }.
export const wipBranchesFile = (root: string, sessionId: string, env: Env = process.env): string => statePath(root, 'sessions', `wip-branches-${nameId(sessionId)}.jsonl`, env);
// What the working tree held when a task started: { session, plan, task, at, head, dirty }.
export const taskStartFile = (root: string, sessionId: string, planId: string, taskId: string, env: Env = process.env): string =>
    statePath(root, 'sessions', `task-start-${nameId(sessionId)}.${nameId(planId)}.${nameId(taskId)}.json`, env);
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
export const legacyStatePath = (root: string, kind: string, name: string, env: Env = process.env): string =>
    path.resolve(root, docsRoot(env), kindOf(kind) === 'history' ? 'history' : 'flow', name);
export const legacyStatsPath = (root: string, parts: string[], env: Env = process.env): string => path.resolve(root, docsRoot(env), ...parts);

const exists = (file: string) =>
{
    try { return fs.existsSync(file); }
    catch { return false; }
};
// The new path when it exists, else the old one when IT exists, else the new path (where a write would go).
const pick = (fresh: string, legacy: string): string => (exists(fresh) || !exists(legacy) ? fresh : legacy);
export const findState = (root: string, kind: string, name: string, env: Env = process.env): string => pick(statePath(root, kind, name, env), legacyStatePath(root, kind, name, env));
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
export const approvalPath = (root: string, planId: unknown, env: Env = process.env): string =>
{
    if (planId === undefined || planId === null || planId === '') return statePath(root, 'approvals', 'APPROVAL', env);
    if (!PLAN_ID.test(String(planId))) throw new Error(`layout: '${planId}' is no plan id (${PLAN_ID.source})`);
    return statePath(root, 'approvals', path.join(String(planId), 'APPROVAL'), env);
};
// The root stamp and every plan's, the ones that exist, root first then by plan id.
export function approvalStamps(root: string, env: Env = process.env): string[]
{
    const dir = statePath(root, 'approvals', '', env);
    const out: string[] = [];
    if (exists(path.join(dir, 'APPROVAL'))) out.push(path.join(dir, 'APPROVAL'));
    let entries: Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return out; }
    for (const e of entries.filter((d) => d.isDirectory() && PLAN_ID.test(d.name)).map((d) => d.name).sort())
    {
        const file = path.join(dir, e, 'APPROVAL');
        if (exists(file)) out.push(file);
    }
    return out;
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
// yet updated holds, else the new name (nothing captured yet). One home for the code's readers; docs-command.mts
// re-exports it, and awareness-state-command.mts keeps its own two-name list, held to this one by a test.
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

// ---- the workspace chain (workspace layering, release 2) -------------------------------------------------------------
// The hook-side twin of scripts/install/workspace.mts chain(): the hooks cannot require the installer, so the same files
// are read here with Node's own modules alone. tests/layout-workspace.test.mts holds the two equal on every tree, and
// the reader below is a byte-for-byte copy of stack/mcp/data-root.mts's (data-path-setting in meta/shared-rules.json).

// One ALFRED_CODE_<suffix> setting as a script outside a session sees it: the shell env, then this machine's file before
// the shared one, then the account's.
export function settingFrom({ env, projectDir, suffix }: { env: Record<string, string | undefined>, projectDir?: string | undefined, suffix: string }): string
{
    const read = (e: Record<string, string | undefined>) => envOf(e, suffix);
    const own = String(read(env) || '').trim();
    if (own || !projectDir) return own;
    const account = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    for (const file of [
        path.join(projectDir, '.claude', 'settings.local.json'),
        path.join(projectDir, '.claude', 'settings.json'),
        path.join(account, 'settings.json'),
    ])
    {
        try
        {
            const value = String(read((JSON.parse(fs.readFileSync(file, 'utf8')) || {}).env || {}) || '').trim();
            if (value) return value;
        }
        catch { /* absent, unreadable or malformed: the next file answers */ }
    }
    return '';
}

// The data root of a folder: always .alfred. The callers keep their call; nothing is read.
export const dataRootOf: (root?: string, options?: { env?: Env | undefined }) => string = () => '.alfred';

// The workspace record a data-root folder holds, through the one reader: { file, state, view } - `view` the installer's
// { parent, children, ignores }; a garbage or absent record reads as an empty view, and `file` is the path it was read from.
function wsRead(dir: string)
{
    const read = workspaceFile.readRecord(dir);
    return { file: read.file, state: read.state, view: workspaceFile.viewOf(read.state === 'ok' ? read.record : workspaceFile.emptyRecord()) };
}
const wsDir = (root: string, env: Env): string => path.join(root, ...dataRootOf(root, { env }).split('/'));
const wsReal = (p: string): string =>
{
    try { return fs.realpathSync.native(p); }
    catch { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
};
// THE TREE KEY (scripts/install/workspace.mts realKey is this): one spelling per folder for every compare of the folders the installer
// and the hooks walk - the real path (macOS /tmp is /private/tmp, a Windows 8.3 name expanded), `/` separated, case-folded
// where the disk folds case by default. A path that does not exist keys as its resolved spelling. The plugin listing's
// projectPath is compared by another rule, the listing key (scripts/install/plugins-command.mts projectKey): the CLI keeps that case.
// path-key: the real path, '/' separated, case-folded on darwin, win32 and any drive-letter path - one rule for every compare of the walked folders (bug 5 of the complexity audit).
export function pathKey(p: unknown, platform: string = process.platform): string
{
    const s = String(p);
    const drive = /^[A-Za-z]:[\\/]/.test(s);
    const real = drive ? path.win32.resolve(platform === 'win32' ? wsReal(s) : s) : wsReal(s);
    const key = drive || platform === 'win32' ? real.replace(/\\/g, '/') : real.split(path.sep).join('/');
    return drive || platform === 'win32' || platform === 'darwin' ? key.toLowerCase() : key;
}
const wsRel = (from: string, to: string): string => path.relative(from, to).split(path.sep).join('/');
const wsIsDir = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };

// The switch, ALFRED_CODE_WORKSPACE: on by default since 3.0.0, off only at `0` - a launch `0` freezes it, else the
// loader's steps 2 to 4 (settings.local.json, the project's .variables, the settings env over the launch env), so a file
// `0` beats a launch `1`; never a member's file.
// install/workspace.mts workspaceOn calls this one.
export function workspaceOn({ env = {}, projectRoot }: { env?: Env | undefined, projectRoot: string }): boolean
{
    if (String(env.ALFRED_CODE_WORKSPACE) === '0') return false;
    return switchValueOn(ownLayers(projectRoot, env).values[SWITCH_KEY]);
}

// The project's own workspace record: its parent and its ignores.
export function ownWorkspace(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): { parent: string | null, ignores: IgnoreEntry[] }
{
    const { view } = wsRead(wsDir(wsReal(projectRoot), env));
    return { parent: view.parent, ignores: view.ignores };
}

// The linked members above a project, nearest first: { members: [{ root, rel, dataRoot, ignores, kept }], notes, ignores, garbage } -
// a member's `kept` the lines it keeps for the holder just below it (its record's `keptFor` for that child); `ignores` the project's own workspace record's, read once for the loader; `garbage` each record the walk read as not
// valid JSON, its file relative to the start, the start's own first (docs-session says each at session start); `startData`
// the start's data root when the caller already read it. A hop needs
// a strict ancestor holding a stamp whose workspace record lists this folder as a child (scripts/install/workspace.mts chain()); a note
// names the file the refused record was read from. An ancestor's record is its `.alfred`'s. The kill switch is the
// caller's to apply: this reads the chain whatever it says.
export function workspaceChain(projectRoot: string, { env = process.env, maxDepth = 8, startData }: { env?: Env | undefined, maxDepth?: number | undefined, startData?: string | undefined } = {}): { members: Member[], notes: string[], ignores: IgnoreEntry[], garbage: string[], ignoredBy: string | null }
{
    // Each folder's real path and key once per walk: a hop's parent is the next hop's current, and the realpath call is
    // most of a hop's cost (the loader walks this on every hook start).
    const reals = new Map<string, string>();
    const realOf = (p: string): string => { let real = reals.get(p); if (real === undefined) { real = wsReal(p); reals.set(p, real); } return real; };
    const keyOf = (p: string) =>
    {
        const key = realOf(p).split(path.sep).join('/');
        return process.platform === 'win32' || process.platform === 'darwin' ? key.toLowerCase() : key;
    };
    const start = realOf(projectRoot);
    const members: Member[] = [];
    const notes: string[] = [];
    const seen = new Set([keyOf(start)]);
    let current = start;
    const garbage: string[] = [];
    let { file, state, view } = wsRead(startData ? path.join(start, ...startData.split('/')) : wsDir(start, env));
    if (state === 'garbage') garbage.push(wsRel(start, file));
    const startIgnores = view.ignores;
    let ignoredBy: string | null = null;
    while (members.length < maxDepth && view.parent)
    {
        const value = view.parent;
        const refuse = (why: string) => notes.push(`!! workspace: parent ${value} in ${wsRel(start, file)} ignored - ${why}`);
        const parent = path.resolve(current, ...value.split('/'));
        const label = wsRel(start, parent) || '.';
        if (!wsIsDir(parent)) { refuse(`${label} is missing`); break; }
        const up = path.relative(keyOf(parent), keyOf(current));
        if (!up || up.startsWith('..') || path.isAbsolute(up)) { refuse(`${label} is not a folder above this one`); break; }
        if (!fs.existsSync(path.join(parent, '.claude', 'alfred-code.stamp'))) { refuse(`${label} holds no Alfred install`); break; }
        const parentData = dataRootOf(parent);
        const { file: parentFile, state: parentState, view: parentView } = wsRead(path.join(parent, ...parentData.split('/')));
        // A garbage parent record is named, never read as 'does not list this folder' - its children are unknown.
        if (parentState === 'garbage')
        {
            garbage.push(wsRel(start, parentFile));
            refuse(`${wsRel(start, parentFile)} is not valid JSON`);
            break;
        }
        // W3: a folder at or below a path the parent's record ignores takes nothing from it - the walk ends, unsaid.
        if (workspaceFile.covered(parentView.ignoredChildren, keyOf(parent), keyOf(current))) { ignoredBy = label; break; }
        const listed = parentView.children.find((c) => keyOf(path.join(parent, ...c.split('/'))) === keyOf(current));
        if (listed === undefined)
        {
            refuse(`${label} does not list this folder as a child`);
            break;
        }
        const key = keyOf(parent);
        if (seen.has(key)) { refuse(`${label} is already in the chain`); break; }
        seen.add(key);
        members.push({ root: realOf(parent), rel: label, dataRoot: parentData, ignores: parentView.ignores, kept: workspaceFile.keptLinesFor(parentView, listed) });
        current = parent;
        file = parentFile;
        view = parentView;
    }
    return { members, notes, ignores: startIgnores, garbage, ignoredBy };
}

// ---- the stack's variables (workspace roles and variables, D3 / D4) --------------------------------------------------
// `<data root>/.variables` holds the stack's ALFRED_CODE_* values, one KEY=value per line, read in ONE nearest-wins order:
// a launch `0` of the switch, the project's settings.local.json (a machine-local value kept from 2.x), the project's own
// file, the process env, then each linked member's file while the switch is on. applyVariables sets each winner on the
// process env once, so every envOf copy reads it unchanged.

// The catalog keys a `.variables` line may set: meta/environment.json's rows but the hook switch-offs (D7: they stay in
// the settings Claude Code protects). Inline because meta/ never ships into a project; layout-variables.test.mts holds
// it to the catalog.
export const VARIABLE_KEYS = Object.freeze([
    'ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_INSTRUMENT', 'ALFRED_CODE_CORRECTION_NUDGE', 'ALFRED_CODE_TURN_CHECK',
    'ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_OUTPUTS', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL',
    'ALFRED_CODE_HISTORY', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K',
    'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', 'ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', 'ALFRED_CODE_AUTO_COMPACT',
    'ALFRED_CODE_MAXIMUM_RUN_AGENTS', 'ALFRED_CODE_MEMORY', 'ALFRED_CODE_FRESH_SESSION_AFTER_HOURS',
    'ALFRED_CODE_FRESH_SESSION_PAYBACK', 'ALFRED_CODE_WORKSPACE', 'ALFRED_CODE_ROOT_SKILLS', 'ALFRED_CODE_GUARD_ASK',
    'ALFRED_CODE_GUARD_LEVEL',
]);
const VARIABLE_SET = new Set(VARIABLE_KEYS);
// The auto-run mode key, no variable (the loader never reads it) - the one home of its name in this file and in mode-settings.mts.
export const AUTO_RUN_KEY = 'ALFRED_CODE_AUTO_RUN';
// The eight keys the mode commands switch, kept in the mode file (modeFile).
export const MODE_KEYS = Object.freeze([AUTO_RUN_KEY, 'ALFRED_CODE_AUTO_COMPACT', 'ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_GUARD_LEVEL']);
const MODE_SET = new Set(MODE_KEYS);
// until 4.0.0: the four keys 3.11.0 renamed are read as their new key wherever that key has no value in the same file
// (a tracked file a teammate has not updated yet); new key -> old key.
export const OLD_KEYS: Readonly<Record<string, string>> = Object.freeze({
    ALFRED_CODE_SCORING: 'ALFRED_CODE_SCORER', ALFRED_CODE_SCORING_LEVEL: 'ALFRED_CODE_SCORER_LEVEL',
    ALFRED_CODE_SCORING_OUTPUTS: 'ALFRED_CODE_SCORER_OUTPUTS', ALFRED_CODE_SCORING_ROUNDS: 'ALFRED_CODE_SCORER_ROUNDS',
});
// Never taken from a member: the chain cannot decide the switch that gates it. The docs mode left this set when a child
// began to inherit it from its workspace root (workspace versioning, D1).
export const MEMBER_NEVER = new Set(['ALFRED_CODE_WORKSPACE']);
// Read through the chain like any key, yet no join or W1 prune removes a child's own value of it (D3): the value decides
// whether the child's docs files are tracked, so only an `ignore env` line may take the inheritance away.
export const CHAIN_PRUNE_NEVER = new Set(['ALFRED_CODE_DOCS_VERSIONING']);
const HOOKS_OFF_KEY = 'ALFRED_CODE_HOOKS_OFF';
const SWITCH_KEY = 'ALFRED_CODE_WORKSPACE';
// The switch's value as read: off only at `0`, unset included as on (D9).
const switchValueOn = (value: unknown) => String(value) !== '0';

// The dotenv reader of the `.secrets` grammar (secret-chain.mts reads its stores through it; guard-sensitive-data.test.mts
// holds the guard, data-root.mts and this to one fixture): optional `export`, quotes stripped, `#` / `;` comments.
export const DOTENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
export const unquote = (v: string): string => v.trim().replace(/^(["'])(.*)\1$/, '$2');
const DOTENV_LINES = /\r?\n/;
export const COMMENT_LINE = /^\s*(?:[#;]|$)/;
const swap16 = (buf: Buffer) => Buffer.from(buf.subarray(0, buf.length - (buf.length % 2))).swap16();
// A file is text in the encoding its writer chose: a BOM decides it; without one, NUL bytes on every other position of
// the first 64 bytes and none on the rest decide UTF-16.
export function readText(file: string): string
{
    const buf = fs.readFileSync(file);
    if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
    if (buf[0] === 0xfe && buf[1] === 0xff) return swap16(buf.subarray(2)).toString('utf16le');
    const head = buf.subarray(0, 64);
    if (head.length >= 4)
    {
        let even = 0;
        let odd = 0;
        for (let i = 0; i < head.length; i++) if (head[i] === 0) { if (i % 2) odd++; else even++; }
        const half = head.length >> 1;
        if (even === 0 && odd >= half * 0.9) return buf.toString('utf16le');
        if (odd === 0 && even >= half * 0.9) return swap16(buf).toString('utf16le');
    }
    return buf.toString('utf8').replace(/^\uFEFF/, '');
}
// { values, bad } of one dotenv file - `bad` the line numbers that are no KEY=value line; null for no file, a folder or
// a file that cannot be read.
export function readDotenv(file: string): Dotenv | null
{
    let text = '';
    try
    {
        const stat = fs.statSync(file, { throwIfNoEntry: false });
        if (!stat || !stat.isFile()) return null;
        text = readText(file);
    }
    catch { return null; }
    const values: Record<string, string> = {};
    const bad: number[] = [];
    text.split(DOTENV_LINES).forEach((line, i) =>
    {
        if (COMMENT_LINE.test(line)) return;
        const m = line.match(DOTENV_LINE);
        if (m) values[(m[1] as string)] = unquote((m[2] as string));
        else bad.push(i + 1);
    });
    return { values, bad };
}

// A JSON object as parsed: no array and no null.
const { isPlainObject } = workspaceFile;
// A settings file's `env` object, or null when it is absent, unparseable or holds none.
function settingsEnv(file: string): Record<string, unknown> | null
{
    try
    {
        if (!fs.statSync(file, { throwIfNoEntry: false })) return null;
        // A Windows editor's BOM is no reason to drop the file's values (Claude Code reads it).
        const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        return isPlainObject(data) && isPlainObject(data.env) ? data.env : null;
    }
    catch { return null; }
}
// A set value as envOf reads one: '' (and null) is unset; anything else as text.
// One lookup per key: on process.env each read is a getenv.
export const valueIn = (from: Record<string, unknown> | null | undefined, key: string): string | undefined =>
{
    const value = from && Object.hasOwn(from, key) ? from[key] : undefined;
    if ((value === '' || value === null || value === undefined) && OLD_KEYS[key]) return valueIn(from, OLD_KEYS[key]);
    return value === '' || value === null || value === undefined ? undefined : String(value);
};
const csvOf = (v: unknown): string[] => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// Keys whose value is a credential - the SAME string as meta/environment.json `secret_key_pattern` (lint check 31 holds
// the copies equal): a file holding one is a credential file to the secret guard, so its note points to the store.
const SECRET_KEY_SOURCE = '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$';
const SECRET_KEY_RE = new RegExp(SECRET_KEY_SOURCE, 'i');

// What one `.variables` file says beyond its values: each line that is no pair, each key named like a credential (with
// the `.secrets` beside it), and each other ALFRED_CODE_ key the loader never reads from a file (D7). Never a value.
function fileNotes(read: Dotenv | null, label: string, secrets: string): string[]
{
    if (!read) return [];
    const notes = read.bad.map((n) => `!! variables: ${label} line ${n} is not a KEY=value line - not read`);
    for (const key of Object.keys(read.values))
    {
        if (VARIABLE_SET.has(key) || Object.values(OLD_KEYS).includes(key)) continue;
        if (SECRET_KEY_RE.test(key)) { notes.push(`!! variables: ${key} in ${label} looks like a credential - keep it in ${secrets}`); continue; }
        if (!/^ALFRED_CODE_[A-Za-z0-9_]+$/.test(key)) continue;
        notes.push(key === HOOKS_OFF_KEY
            ? `!! variables: ${HOOKS_OFF_KEY} in ${label} is not read - it lives in .claude/settings.local.json`
            : `!! variables: ${key} in ${label} is not read - only the stack's variables are; a guard switch stays in .claude/settings.json`);
    }
    return notes;
}

// The main worktree's counterpart of a folder in a linked worktree, or null - the store's fallback (secret-chain.mts).
export function mainCounterpart(checkout: string): string | null
{
    try
    {
        const top = gitTopOf(checkout);
        const main = top && worktreeMain(top);
        return main ? path.join(main, path.relative(top, checkout)) : null;
    }
    catch { return null; }
}
// The project's own file: the checkout's, else the main worktree's (a gitignored file a new worktree lacks).
function ownVariables(checkout: string, env: Env, mainOf: () => string | null, checkoutData: string | undefined)
{
    const fileAt = (place: string, data: string = dataRootOf(place, { env })) => path.join(place, ...data.split('/'), '.variables');
    const file = fileAt(checkout, checkoutData);
    const read = readDotenv(file);
    if (read) return { file, read, place: checkout };
    const main = mainOf();
    if (main && dirKey(main) !== dirKey(checkout))
    {
        const other = fileAt(main);
        const otherRead = readDotenv(other);
        if (otherRead) return { file: other, read: otherRead, place: main };
    }
    return { file, read: null, place: checkout };
}

// Steps 1 to 4 for every key - the project alone, what the switch is read from. Step 4 outside a session reads what a
// session lays over its launch env: the project's settings.json, then the account's (in a hook the two agree).
// `layers` 'files' reads the project's own three files alone, 'team' its two shared ones (see variablesOf). `dataRoot` is
// the checkout's folder when the installer side names one (variablesOf); a hook never does.
function ownLayers(projectRoot: string, env: Env, layers: string = 'all', dataRoot: string | undefined = '.alfred', launchRoot: string = projectRoot)
{
    const checkout = path.resolve(projectRoot);
    // The folder the session started in: Claude Code reads its mode file (a sub-folder's own file on Windows).
    const modeRoot = path.resolve(launchRoot);
    const claude = path.join(checkout, '.claude');
    const all = layers === 'all';
    const local = layers === 'team' ? null : settingsEnv(path.join(claude, 'settings.local.json'));
    // A same-repository child reads the modes from the file Claude Code keeps at the top (modeFile), over its own.
    const modeAt = layers === 'team' ? null : modeFile(modeRoot);
    const mode = modeAt && pathKey(modeAt) !== pathKey(path.join(claude, 'settings.local.json')) ? settingsEnv(modeAt) : null;
    const shared = settingsEnv(path.join(claude, 'settings.json'));
    const account = all ? settingsEnv(path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json')) : null;
    let main: string | null | undefined;
    const mainOf = () => (main === undefined ? (main = mainCounterpart(checkout)) : main);
    const own = ownVariables(checkout, env, mainOf, dataRoot);
    const values: Record<string, string> = {};
    const from: Record<string, string> = {};
    const notes = fileNotes(own.read, own.place === checkout ? '.variables' : '.variables of the main worktree', `${dataRoot}/.secrets`);
    for (const key of VARIABLE_KEYS)
    {
        if (all && key === SWITCH_KEY && String(env[key]) === '0') { values[key] = '0'; from[key] = 'env'; continue; }
        let value = valueIn(MODE_SET.has(key) ? mode : null, key) ?? valueIn(local, key);
        if (value !== undefined)
        {
            values[key] = value;
            from[key] = 'settings.local.json';
            notes.push(`variables: ${key} set in .claude/settings.local.json (it overrides .variables here)`);
            continue;
        }
        value = own.read ? valueIn(own.read.values, key) : undefined;
        if (value !== undefined) { values[key] = value; from[key] = 'own'; continue; }
        value = valueIn(shared, key) ?? valueIn(account, key) ?? (all ? valueIn(env, key) : undefined);
        if (value !== undefined) { values[key] = value; from[key] = 'env'; }
    }
    return { checkout, modeRoot, main: mainOf, dataRoot, local, shared, values, from, notes };
}

// The whole read: every key's winner, where it came from, the notes, and the merged HOOKS_OFF csv (D4): the project's
// entries (settings.local.json over settings.json, R99) plus each member's `<hook>:<part>` entries - a member's
// whole-hook entry never reaches a child (release 1) - up to an `ignore env ALFRED_CODE_HOOKS_OFF`.
function resolveVariables(projectRoot: string, env: Env, which: string = 'all', dataRoot: string | undefined = undefined, launchRoot: string = projectRoot)
{
    const layers = ownLayers(projectRoot, env, which, dataRoot, launchRoot);
    const { values, from, notes } = layers;
    const hooksOffAt = (local: Record<string, unknown> | null, shared: Record<string, unknown> | null) => csvOf(local && Object.hasOwn(local, HOOKS_OFF_KEY) ? local[HOOKS_OFF_KEY] : (shared || {})[HOOKS_OFF_KEY]);
    const hooksOff = hooksOffAt(layers.local, layers.shared);
    const modeFrom: Set<string> = new Set();
    const inherited: Record<string, InheritedMode> = {};
    if (which === 'all' && switchValueOn(values[SWITCH_KEY]))
    {
        const project = layers.main() || layers.checkout;
        const chain = workspaceChain(project, { env, startData: project === layers.checkout ? layers.dataRoot : undefined });
        const skip = new Set(chain.ignores.filter((i) => i.category === 'env').map((i) => i.name));
        // The launch folder's own mode file wins first (a sub-folder's on Windows), then the owning project's own file, as at its root.
        const ownAutoRunUnset = valueIn(settingsEnv(modeFile(layers.modeRoot)), AUTO_RUN_KEY) === undefined
            && valueIn(layers.local, AUTO_RUN_KEY) === undefined;
        for (const member of chain.members)
        {
            const file = path.join(member.root, ...member.dataRoot.split('/'), '.variables');
            const read = readDotenv(file);
            notes.push(...fileNotes(read, `.variables of ${member.rel}`, `${member.rel}/${member.dataRoot}/.secrets`));
            // A member's mode file (the local file Claude Code reads there) is read once, ahead of its .variables, for the
            // mode keys - only when the member owns it. One inside a repository above it (or a linked worktree) reads that
            // other file, which the member holding it hands on instead.
            const modeAt = modeFile(member.root);
            const ownsModeFile = pathKey(path.dirname(modeAt)) === pathKey(path.join(member.root, '.claude'));
            const memberModes = ownsModeFile ? settingsEnv(modeAt) : null;
            for (const key of VARIABLE_KEYS)
            {
                if (values[key] !== undefined || MEMBER_NEVER.has(key) || skip.has(key)) continue;
                const fromMode = MODE_SET.has(key) ? valueIn(memberModes, key) : undefined;
                const value = fromMode ?? (read ? valueIn(read.values, key) : undefined);
                if (value === undefined) continue;
                values[key] = value;
                from[key] = member.rel;
                if (fromMode !== undefined) { modeFrom.add(key); inherited[key] = { value, from: member.rel, file: modeAt }; }
            }
            // AUTO_RUN sits in no VARIABLE_KEYS row, so it is recorded for the standing-run reader and never set.
            if (ownAutoRunUnset && inherited[AUTO_RUN_KEY] === undefined && !skip.has(AUTO_RUN_KEY))
            {
                const value = valueIn(memberModes, AUTO_RUN_KEY);
                if (value !== undefined) inherited[AUTO_RUN_KEY] = { value, from: member.rel, file: modeAt };
            }
            if (!skip.has(HOOKS_OFF_KEY))
            {
                const claude = path.join(member.root, '.claude');
                hooksOff.push(...hooksOffAt(settingsEnv(path.join(claude, 'settings.local.json')), settingsEnv(path.join(claude, 'settings.json'))).filter((e) => e.includes(':')));
            }
            for (const i of member.ignores) if (i.category === 'env') skip.add(i.name);
        }
    }
    return { values, from, notes, hooksOff: [...new Set(hooksOff)].join(','), modeFrom, inherited, root: layers.checkout };
}

// `layers`: 'all' (the D4 order, what a hook reads), 'files' (the project's settings.local.json, .variables and
// settings.json - no account file, process env or member: a session's env carries settings.local.json's values, so a
// script deciding what a file holds reads the files) or 'team' (the two files a teammate shares, no settings.local.json).
// `dataRoot`: the checkout's data folder in place of .alfred - the installer side's way to read an older install's
// unmoved folder through this loader (stack/mcp/data-root.mts dataRootOf names it). A hook never passes it.
export function variablesOf(projectRoot: string, { env = process.env, layers = 'all', dataRoot }: { env?: Env | undefined, layers?: string | undefined, dataRoot?: string | undefined } = {})
{
    const { values, from, notes, modeFrom } = resolveVariables(projectRoot, env, layers, dataRoot);
    return { values, from, notes, modeFrom };
}
export const hooksOffOf = (projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): string => resolveVariables(projectRoot, env).hooksOff;

// Each winner set on `env` once per env object (a second call returns []); the HOOKS_OFF csv becomes the union of what
// `env` holds (a launch or account switch-off) and the merge - an entry is only ever added. Returns the keys set.
const APPLIED = new WeakSet();
// The launch value of each key applyVariables wrote over, per env object: `launchEnv(env)` hands the env as launched
// (W1: a run's own layer is what it was started with, never the project's winner the prelude wrote into it).
const LAUNCH: WeakMap<object, Record<string, string | undefined>> = new WeakMap();
// What each env object took from a workspace member's mode file, with the root it was resolved for (D1): { root, modes }.
const INHERITED: WeakMap<object, { root: string | null, modes: Record<string, InheritedMode> }> = new WeakMap();
const NO_INHERITED: { root: string | null, modes: Record<string, InheritedMode> } = Object.freeze({ root: null, modes: Object.freeze({}) });
export const inheritedModes = (env: Env = process.env) => INHERITED.get(env) || NO_INHERITED;
export const launchEnv = (env: Env = process.env) =>
{
    const out = { ...env };
    for (const [key, value] of Object.entries(LAUNCH.get(env) || {})) if (value === undefined) delete out[key]; else out[key] = value;
    return out;
};
// The project that owns a folder: the nearest folder at or above it holding the install record, up to the git top; the
// folder itself where none does. A session in `<child>/src` is the child's session, so it reads the child's chain.
function owningProject(start: string): string
{
    const from = path.resolve(start);
    const { checkout } = projectRootOf(from);
    return holdsRecord(checkout) ? checkout : from;
}
export function applyVariables(projectRoot: string, env: Env = process.env): string[]
{
    if (APPLIED.has(env)) return [];
    APPLIED.add(env);
    const { values, hooksOff, inherited, root } = resolveVariables(owningProject(projectRoot), env, 'all', undefined, projectRoot);
    INHERITED.set(env, { root, modes: inherited });
    const set: string[] = [];
    const launch: Record<string, string | undefined> = {};
    LAUNCH.set(env, launch);
    for (const [key, value] of Object.entries(values)) if (env[key] !== value) { launch[key] = env[key]; env[key] = value; set.push(key); }
    const held = csvOf(env[HOOKS_OFF_KEY]);
    const union = [...new Set([...held, ...csvOf(hooksOff)])];
    if (union.length > held.length) { env[HOOKS_OFF_KEY] = union.join(','); set.push(HOOKS_OFF_KEY); }
    return set;
}

// ---- release 3: an ancestor's memory folder and docs root, fs/path only ----------------------------------------------
// The managed settings file per OS (https://code.claude.com/docs/en/managed-settings, 'Deploy a managed settings file') - the one definition; scripts/install/workspace.mts re-exports it.
export function managedSettingsFile(platform: string = process.platform, env: Env = process.env): string
{
    if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
    if (platform === 'win32') return path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json');
    return '/etc/claude-code/managed-settings.json';
}
const readObject = (file: string): Record<string, unknown> | null =>
{
    try { const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8')); return isPlainObject(data) ? data : null; }
    catch { return null; }
};
// R6: `autoMemoryDirectory` where Claude Code reads it first - the managed drop-ins (merged after the file in alphabetical
// order, so the last wins), the managed file, the member's settings.local.json, its settings.json, the account's.
// `trusted` reads only the files a cloned repo cannot ship - the managed ones, the account's, and the settings.local.json
// Claude Code reads (localSettingsFile) when `untracked(file)` vouches for it. The untrusted read takes that same file
// first, then a leftover in the start folder, then settings.json (E-batch 300-memdirs: a session started in a sub-folder
// read the start folder's file alone, while Claude Code reads the repo root's - the main checkout's for a worktree).
function autoMemorySetting(root: string, { account, home, managed, trusted = false, untracked = () => false, platform = process.platform }: { account: string, home: string, managed: string, trusted?: boolean | undefined, untracked?: ((file: string) => boolean) | undefined, platform?: string | undefined }): string | null
{
    const dropDir = path.join(path.dirname(managed), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().reverse().map((n) => path.join(dropDir, n)); }
    catch { /* no drop-in folder */ }
    const local = trusted ? localSettingsFile(root, { home, platform }) : path.join(root, '.claude', 'settings.local.json');
    const rootLocal = trusted ? null : localSettingsFile(root, { home, platform });
    const isPath = (file: string | null): file is string => file !== null;
    const project = trusted ? (local ? [local] : []) : [...new Set([rootLocal, local].filter(isPath)), path.join(root, '.claude', 'settings.json')];
    for (const file of [...drops, managed, ...project, path.join(account, 'settings.json')])
    {
        const value = (readObject(file) || {}).autoMemoryDirectory;
        if (typeof value !== 'string' || !value.trim()) continue;
        const v = value.trim();
        // Claude Code takes an absolute path or one starting `~/` alone (memory docs): any other value is no setting.
        const dir = /^~[\\/]/.test(v) ? path.join(home, v.slice(2)) : path.isAbsolute(v) ? path.resolve(v) : null;
        if (!dir || (trusted && file === local && !untracked(local))) continue;
        return dir;
    }
    return null;
}
// The folder Claude Code keeps a project's auto memory in (A5, docs/workspace-layering-evidence.md): the setting, else
// `<account>/projects/<name>/memory`, `<name>` the git top (a worktree's main checkout) with every character outside
// [A-Za-z0-9] as `-`. Past 200 characters Claude Code keeps the first 200 and appends `-<hash>` (memoryNameHash).
// [] when CLAUDE_CODE_PROJECT_DIR_NAME renames the folder and no setting names it.
export const MEMORY_NAME_MAX = 200;
// The `<hash>` (R068, read from Claude Code 2.1.318's own code): base 36 of the absolute Java string hash of the git top
// as Claude Code spells it - UTF-16 code units, 32-bit wrap. One folder per project, so a sibling sharing the first 200
// characters is never taken for it.
function memoryNameHash(p: string): string
{
    let h = 0;
    for (let i = 0; i < p.length; i++) h = ((h << 5) - h + p.charCodeAt(i)) | 0;
    return Math.abs(h).toString(36);
}
// Claude Code's own rule for that name (code.claude.com/docs/en/sessions, 'Name the project directory yourself', read
// 2026-11-04): only beside CLAUDE_CONFIG_DIR, and only 1-64 letters, digits, - or _ that spell no Windows device name;
// any other value keeps the derived folder (R069).
const WIN_DEVICE_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const projectDirNamed = (env: Env) => Boolean(env.CLAUDE_CONFIG_DIR) && /^[A-Za-z0-9_-]{1,64}$/.test(String(env.CLAUDE_CODE_PROJECT_DIR_NAME || '')) && !WIN_DEVICE_RE.test(String(env.CLAUDE_CODE_PROJECT_DIR_NAME));
// The `autoMemoryDirectory` Claude Code applies here, or null: the first read memoryDirsOf makes, with no trust filter.
export function memoryDirSetting(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): string | null
{
    return autoMemorySetting(root, { account: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), home, managed, platform });
}
export function memoryDirsOf(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): string[]
{
    const set = memoryDirSetting(root, { env, home, managed, platform });
    return set ? [set] : defaultMemoryDirs(root, { env, home, platform });
}
// The link checks Claude Code 2.1.318 runs before it keys a worktree by its main checkout (G2, read from its own code):
// `ra` refuses a path by its class, `p_` walks it from the root. Not mirrored: its darwin automount check, which reads
// the machine's automount map. Its folding: '' and '.' skipped, '..' pops; its names compared with invisible format
// characters dropped and in lower case.
const LINK_INVISIBLE = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
const LINK_LINKS_MAX = 40;
const linkBare = (s: string) => s.replace(LINK_INVISIBLE, '').toLowerCase();
function linkFolded(p: string, each: (parts: string[], entry: string) => boolean = () => false): string[] | null
{
    const n: string[] = [];
    for (const e of p.split('/'))
    {
        if (e === '' || e === '.') continue;
        if (e === '..') { n.pop(); continue; }
        n.push(e);
        if (each(n, e)) return null;
    }
    return n;
}
// `/net/<host>` or `/network/servers/<host>`: the host in lower case, else null.
function linkNetHost(p: string): string | null
{
    if (!p.startsWith('/')) return null;
    let host: string | null = null;
    linkFolded(p, (n, e) => ((n.length === 2 && linkBare((n[0] as string)) === 'net') || (n.length === 3 && linkBare((n[0] as string)) === 'network' && linkBare((n[1] as string)) === 'servers')) && (host = e.toLowerCase()) !== null);
    return host;
}
// A first component that is ever `test`'s while the path folds, so `/network/../x` counts as Claude Code counts it.
const linkEverFirst = (p: string, test: (entry: string) => boolean): boolean => p.startsWith('/') && linkFolded(p, (n, e) => n.length === 1 && test(e)) === null;
const linkUncServer = (p: string): string | null => (/^[\\/]{2}[?.][\\/](?!unc[\\/])/i.test(p) ? null : p.match(/^[\\/]{2}(?:[?.][\\/]unc[\\/])?([^\\/]+)/i)?.[1]?.toLowerCase() ?? null);
// A UNC path: refused as a device form, with a '.' or '..' part, or on a server other than the base's.
function linkUncRefused(p: string, base: string): boolean
{
    if (!/^[\\/]{2}/.test(p) && !/^[\\/]\?\?[\\/]/.test(p)) return false;
    if (/^[\\/]{2}[?.][\\/]/.test(p) || /^[\\/]\?\?[\\/]/.test(p) || /(^|[\\/])\.{1,2}[. ]*([\\/]|$)/.test(p)) return true;
    const server = linkUncServer(p);
    return server === null || server !== linkUncServer(base);
}
// What the walk checks at each step: a refused first component, or a `/net` host other than the root's.
function linkClassRefused(o: string, root: string): boolean
{
    if (linkEverFirst(o, (e) => /^\.(?:vol|file|nofollow|resolve)$/i.test(e)) || linkEverFirst(o, (e) => e.toLowerCase() === 'network')) return true;
    const host = linkNetHost(o);
    return host !== null && host !== linkNetHost(root);
}
// Claude Code's `ra`: `p` and `p` resolved against `base`, each by its class.
export function unsafeLinkPath(p: string, base: string): boolean
{
    const e = path.resolve(base, p);
    if (linkUncRefused(p, base) || linkUncRefused(e, base)) return true;
    for (const o of [p, e])
    {
        if (linkClassRefused(o, base) || /^[\\/](GLOBAL\?\?|GLOBALROOT|DosDevices|Device)[\\/]/i.test(o)) return true;
        const folded = o.startsWith('/') ? linkFolded(o) : null;
        if (folded && folded.length === 1 && (folded[0] as string).toLowerCase() === 'net') return true;
    }
    return false;
}
// Claude Code's `p_`: `p` resolved against `base`, walked from the root a part at a time, each partial path lstat'ed.
// Refused: a partial `linkClassRefused` refuses (host against `root`), an entry neither file, folder nor link, an lstat
// error other than ENOENT / ENOTDIR (absent goes on), a link whose text `unsafeLinkPath` refuses, past 40 links.
export function unsafeLinkWalk(p: string, base: string, root: string = base): boolean
{
    let links = 0;
    let target = path.resolve(base, p);
    let at = path.parse(target).root;
    let rest = target.slice(at.length).split(/[\\/]+/).filter(Boolean);
    while (rest.length)
    {
        const partial = path.join(at, ((rest.shift()) as string));
        if (linkClassRefused(partial, root)) return true;
        let st;
        try { st = fs.lstatSync(partial); }
        catch (err)
        {
            const code = err instanceof Error && 'code' in err ? err.code : undefined;
            if (code === 'ENOENT' || code === 'ENOTDIR') { at = partial; continue; }
            return true;
        }
        if (st.isSymbolicLink())
        {
            if (++links > LINK_LINKS_MAX) return true;
            let text;
            try { text = fs.readlinkSync(partial); }
            catch { return true; }
            if (unsafeLinkPath(text, path.dirname(partial))) return true;
            target = path.resolve(path.dirname(partial), text);
            const top = path.parse(target).root;
            rest = [...target.slice(top.length).split(/[\\/]+/).filter(Boolean), ...rest];
            at = top;
            continue;
        }
        if (!st.isFile() && !st.isDirectory()) return true;
        at = partial;
    }
    return false;
}
// The folder Claude Code keys a git top's memory by (2.1.318's own rule, R068's review): a linked worktree's main
// checkout only when the worktree's admin folder links back to this `.git` (a worktree moved without `git worktree
// repair` keys by itself), and a bare repository's worktree by the bare folder. Any doubt keys by the top itself, and
// so does a `.git` value, `commondir` text or back-link the link checks above refuse (G2).
function memoryKeyOf(top: string): string
{
    try
    {
        const dotGit = path.join(top, '.git');
        if (!fs.lstatSync(dotGit, { throwIfNoEntry: false })?.isFile()) return top;
        const text = fs.readFileSync(dotGit, 'utf8').trim();
        if (!text.startsWith('gitdir:')) return top;
        const regular = (f: string) => fs.lstatSync(f, { throwIfNoEntry: false })?.isFile();
        const value = text.slice(7).trim();
        if (unsafeLinkPath(value, top) || unsafeLinkWalk(value, top)) return top;
        const admin = path.resolve(top, value);
        if (!regular(path.join(admin, 'commondir'))) return top;
        const shared = fs.readFileSync(path.join(admin, 'commondir'), 'utf8').trim();
        if (unsafeLinkPath(shared, admin) || unsafeLinkWalk(shared, admin)) return top;
        const common = path.resolve(admin, shared);
        if (path.resolve(path.dirname(admin)) !== path.join(common, 'worktrees')) return top;
        if (!regular(path.join(admin, 'gitdir'))) return top;
        const back = fs.readFileSync(path.join(admin, 'gitdir'), 'utf8').trim();
        if (unsafeLinkPath(back, top) || unsafeLinkWalk(back, admin, top)) return top;
        if (path.sep === '/' && [top, admin, back, common].some((p) => p.includes('\\'))) return top;
        if (fs.realpathSync(path.resolve(admin, back)) !== path.join(fs.realpathSync(top), '.git')) return top;
        if (path.basename(common) !== '.git') return fs.existsSync(path.join(common, '.git')) ? top : common;
        return path.dirname(common);
    }
    catch { return top; }
}
// The default place alone, whatever a setting names: what docs mode's switch back to default would use (memory P3).
export function defaultMemoryDirs(root: string, { env = process.env, home = os.homedir(), platform = process.platform }: MemoryOpts = {}): string[]
{
    const account = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    if (projectDirNamed(env)) return [];
    const top = gitTopOf(root, { home });
    const spelled = realpathOrSelf(top ? memoryKeyOf(top) : root).normalize('NFC');
    const name = spelled.replace(/[^A-Za-z0-9]/g, '-');
    const projects = path.join(account, 'projects');
    if (name.length <= MEMORY_NAME_MAX) return [path.join(projects, name, 'memory')];
    const head = `${name.slice(0, MEMORY_NAME_MAX)}-`;
    const exact = path.join(projects, `${head}${memoryNameHash(spelled)}`, 'memory');
    if (platform !== 'win32') return [exact];
    // Claude Code names the folder from the cwd as TYPED, and on Windows that case need not be the real one (probe A5),
    // so neither the name's case nor its hash is known there: every `<first 200>-*` folder is listed, case ignored - but
    // an ancestor's own computed folder, which a workspace child shares the first 200 with, is never this project's.
    const ancestors = new Set();
    for (let up = path.dirname(spelled); up !== path.dirname(up); up = path.dirname(up))
    {
        if (up.replace(/[^A-Za-z0-9]/g, '-').length <= MEMORY_NAME_MAX) break;
        ancestors.add(`${head}${memoryNameHash(up)}`.toLowerCase());
    }
    let names: string[] = [];
    try { names = fs.readdirSync(projects).filter((n) => n.toLowerCase().startsWith(head.toLowerCase()) && n.length > head.length && !ancestors.has(n.toLowerCase())); }
    catch { /* no projects folder yet */ }
    const listed = names.sort().map((n) => path.join(projects, n, 'memory'));
    return listed.some((d) => d.toLowerCase() === exact.toLowerCase()) ? listed : [exact, ...listed];
}
// The settings.local.json Claude Code reads in a git repository (settings docs, 'Where Claude Code keeps the local file
// in a git repository', v2.1.211): the repository root's - a linked worktree's main checkout's - for every sub-folder;
// on Windows the start folder's. Null where no file is vouched for: no repository, one rooted at home (gitTopOf gives
// ''), and a start folder below the top on Windows - a file there may be an archive's, dropped into the repository.
export function localSettingsFile(root: string, { home = os.homedir(), platform = process.platform }: { home?: string | undefined, platform?: string | undefined } = {}): string | null
{
    const top = gitTopOf(root, { home });
    if (!top) return null;
    if (platform === 'win32') return dirKey(top) === dirKey(root) ? path.join(root, '.claude', 'settings.local.json') : null;
    return path.join(worktreeMain(top) || top, '.claude', 'settings.local.json');
}
// The mode file: the local file Claude Code reads for this folder, else the folder's own (no repository, Windows below the top).
export const modeFile = (root: string, opts?: { home?: string | undefined, platform?: string | undefined }): string => localSettingsFile(root, opts) || path.join(path.resolve(root), '.claude', 'settings.local.json');
// R171: a start folder's settings.local.json that Claude Code 2.1.211+ no longer keeps there (it keeps the file at the
// repository root, localSettingsFile) and that sets autoMemoryDirectory: { file, dir, rootFile }, else null. Claude Code
// still reads the older file while the root one sets no key, but the write guard trusts only the root file, so the
// install, the audit and the guard name the move. Windows keeps the start folder's file: never one there. `dir` is taken
// as autoMemorySetting takes it - absolute or `~/`, a relative value is no setting.
// R171's review: a file the repository supplies - under a symlinked .claude, or one `tracked(file)` (the caller's git check;
// this file spawns nothing) says git tracks - is never offered as a move into the trusted root file, nor a folder that
// holds the project or the home folder, which the write guard never opens. `rootSets`: the root file sets its own key,
// so Claude Code ignores this one and the advice is to remove it.
export function staleLocalMemory(root: string, { platform = process.platform, home = os.homedir(), tracked = () => false }: { platform?: string | undefined, home?: string | undefined, tracked?: ((file: string) => boolean) | undefined } = {}): { file: string, dir: string, rootFile: string, rootSets: boolean } | null
{
    try
    {
        if (platform === 'win32') return null;
        const rootFile = localSettingsFile(root, { home, platform });
        if (!rootFile || dirKey(path.dirname(path.dirname(rootFile))) === dirKey(root)) return null;
        const file = path.join(root, '.claude', 'settings.local.json');
        if (fs.lstatSync(path.join(root, '.claude'), { throwIfNoEntry: false })?.isSymbolicLink()) return null;
        const valueOf = (f: string) =>
        {
            const data: unknown = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
            const value = isPlainObject(data) ? data.autoMemoryDirectory : null;
            if (typeof value !== 'string' || !value.trim()) return null;
            const v = value.trim();
            return /^~[\\/]/.test(v) ? path.join(home, v.slice(2)) : path.isAbsolute(v) ? path.resolve(v) : null;
        };
        const dir = valueOf(file);
        if (!dir) return null;
        const holds = (inner: string) => { const rel = path.relative(realpathOrSelf(dir), realpathOrSelf(inner)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
        if (holds(root) || holds(home) || tracked(file)) return null;
        let rootSets = false;
        try { rootSets = !!valueOf(rootFile); } catch { rootSets = false; }
        return { file, dir, rootFile, rootSets };
    }
    catch { return null; }
}
// Every such file below `top`: a breadth-first walk that enters no .git, no node_modules and no dot-folder but .claude,
// at most `maxDepth` folders down, counting every entry it reads - past `maxEntries` it stops with `cut`.
export function staleLocalMemoryFiles(top: string, { maxEntries = 20000, maxDepth = 6, platform = process.platform, home = os.homedir(), tracked = () => false }: { maxEntries?: number | undefined, maxDepth?: number | undefined, platform?: string | undefined, home?: string | undefined, tracked?: ((file: string) => boolean) | undefined } = {}): { found: NonNullable<ReturnType<typeof staleLocalMemory>>[], cut: boolean }
{
    const found: NonNullable<ReturnType<typeof staleLocalMemory>>[] = [];
    if (platform === 'win32') return { found, cut: false };
    let seen = 0;
    const queue: [string, number][] = [[top, 0]];
    for (let q = 0; q < queue.length; q++)
    {
        const [dir, depth] = (queue[q] as [string, number]);
        if (depth > 0 && fs.existsSync(path.join(dir, '.claude', 'settings.local.json')))
        {
            const hit = staleLocalMemory(dir, { platform, home, tracked });
            if (hit) found.push(hit);
        }
        if (depth >= maxDepth) continue;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries)
        {
            if (++seen > maxEntries) return { found, cut: true };
            if (!e.isDirectory() || e.name === '.git' || e.name === 'node_modules' || (e.name.startsWith('.') && e.name !== '.claude')) continue;
            queue.push([path.join(dir, e.name), depth + 1]);
        }
    }
    return { found, cut: false };
}
// The autoMemoryDirectory set where no repo can ship it (the managed settings, the account's, a settings.local.json
// `untracked` vouches for), or null: the folder the write guard may open for the project's own memory. A project's
// settings.json, or a settings.local.json git tracks, can arrive in a clone and name any folder (~/.ssh, a sibling
// repo), so neither is trusted to widen a gate. `untracked` is the caller's: this file spawns nothing.
export function trustedMemoryDir(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), untracked, platform = process.platform }: MemoryOpts & { untracked?: ((file: string) => boolean) | undefined } = {}): string | null
{
    return autoMemorySetting(root, { account: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), home, managed, trusted: true, untracked, platform });
}
// The directories the user granted Claude Code (`permissions.additionalDirectories`) in the account's settings.json - the one
// file no repo can ship and the model cannot write inside a project. A project's settings.json or settings.local.json (the
// model can write an untracked one itself, and a clone can carry the rest) opens nothing. An entry is absolute, `~/`-rooted
// or relative to the project root, as Claude Code reads it.
export function trustedAdditionalDirs(root: string, { env = process.env, home = os.homedir() }: { env?: Env | undefined, home?: string | undefined } = {}): string[]
{
    const permissions = readObject(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'))?.permissions;
    const list = isPlainObject(permissions) ? permissions.additionalDirectories : undefined;
    const entries = Array.isArray(list) ? list.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : [];
    return entries.map((v) => (/^~([\\/]|$)/.test(v) ? path.join(home, v.slice(1)) : path.resolve(root, v)));
}
// R2: an ancestor's docs root from its own settings (a leftover ALFRED_CODE_DOCS_PATH, settings.local.json first), never
// the child's env, else `<its data root>/docs` - absolute.
export function docsRootOf(root: string, { env = process.env, dataRoot }: { env?: Env | undefined, dataRoot?: string | undefined } = {}): string
{
    for (const file of [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json')])
    {
        const block = readObject(file)?.env;
        const value = isPlainObject(block) ? block.ALFRED_CODE_DOCS_PATH : undefined;
        if (typeof value === 'string' && value.trim()) return path.resolve(root, value.trim());
    }
    const data = dataRoot || dataRootOf(root, { env: { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR } });
    return path.resolve(root, ...data.split('/'), 'docs');
}

// ---- memory P3: Claude Code's own memory in the docs root (ALFRED_CODE_MEMORY=docs) ----------------------------------
// The installer (scripts/install/memory-dir.mts), the capture-preferences tools-command.mts and the session start read the place, the setting and the
// refusal from here alone, so the three never disagree. Nothing here spawns: the git tracked check is the caller's.

// `<docs root>/memory` of the MAIN checkout, absolute and real: one folder for a checkout and each linked worktree.
export function docsMemoryDir(root: string, { env = process.env }: { env?: Env | undefined } = {}): string
{
    return realpathOrSelf(path.join(docsRootOf(mainCounterpart(path.resolve(root)) || path.resolve(root), { env }), 'memory'));
}

// Why docs mode cannot be written here, verbatim in the installer's `!!` line, the plan line and the validate row.
export const DOCS_MEMORY_REFUSAL = Object.freeze({
    symlink: '.claude is a symlink, so Claude Code reads its settings.local.json as the repository\'s',
    elsewhere: 'this project is below its repository root: Claude Code reads this project\'s .claude/settings.local.json only as a leftover beside the root\'s, for sessions started here, and the root\'s value wins - docs mode is written at a repository root only',
    tracked: '.claude/settings.local.json is tracked in git, so Claude Code reads it as the repository\'s - untrack it (git rm --cached .claude/settings.local.json, then add it to .gitignore) to allow docs mode',
    garbage: '.claude/settings.local.json is not valid JSON - fix it, then run /alfred-code:update again',
    unreadable: '.claude/settings.local.json cannot be read - give it read access, then run /alfred-code:update again',
    own: '.claude/settings.local.json sets its own autoMemoryDirectory - yours, so it stays',
});

// R4 and the plan's two more causes (D2), first match wins: a symlinked `.claude`; a project below its repository root
// outside Windows (Claude Code reads the root's file, and this one only as a leftover the root's value outranks); the
// file tracked (`tracked(file)`, the caller's git check, asked whether or not the file is on disk); not a JSON object; an `autoMemoryDirectory` of the user's own -
// one equal to `wanted` is accepted (D3), and one `ours(value)` vouches for is the stack's. Null: docs mode can be written.
export function docsMemoryRefusal(root: string, { wanted, tracked = () => false, ours = () => false, home = os.homedir(), platform = process.platform }: { wanted?: string | undefined, tracked?: ((file: string) => boolean) | undefined, ours?: ((value: unknown) => boolean) | undefined, home?: string | undefined, platform?: string | undefined } = {}): { why: keyof typeof DOCS_MEMORY_REFUSAL, text: string } | null
{
    const at = path.resolve(root);
    const claude = path.join(at, '.claude');
    const file = path.join(claude, 'settings.local.json');
    const refuse = (why: keyof typeof DOCS_MEMORY_REFUSAL) => ({ why, text: DOCS_MEMORY_REFUSAL[why] });
    let link = false;
    try { link = fs.lstatSync(claude).isSymbolicLink(); } catch { /* no .claude yet */ }
    if (link) return refuse('symlink');
    const read = localSettingsFile(at, { home, platform });
    if (read)
    {
        const counterpart = mainCounterpart(at);
        const allowed = [file, ...(counterpart ? [path.join(counterpart, '.claude', 'settings.local.json')] : [])].map(dirKey);
        if (!allowed.includes(dirKey(read))) return refuse('elsewhere');
    }
    // Asked before the file is read: one git still indexes after the update removed it is tracked too (D11).
    if (tracked(file)) return refuse('tracked');
    if (!fs.existsSync(file)) return null;
    // An empty file reads as {} (settings.mts readSettings, the 2026-10-20 ruling); one that cannot be read is no JSON error.
    let text;
    try { text = readText(file); } catch { return refuse('unreadable'); }
    if (!text.trim()) return null;
    let data: unknown;
    try { data = JSON.parse(text); } catch { return refuse('garbage'); }
    if (!isPlainObject(data)) return refuse('garbage');
    if (!Object.hasOwn(data, 'autoMemoryDirectory')) return null;
    const value = data.autoMemoryDirectory;
    if (ours(value)) return null;
    if (typeof value === 'string' && wanted)
    {
        const v = value.trim();
        const dir = /^~[\\/]/.test(v) ? path.join(home, v.slice(2)) : path.isAbsolute(v) ? path.resolve(v) : null;
        if (dir && dirKey(dir) === dirKey(wanted)) return null;
    }
    return refuse('own');
}

// The stamp's row for the stack's own `autoMemoryDirectory`: the folder named by its place under the project
// (`<project>/.alfred/docs/memory`), never by this machine's absolute path - a stamp committed with `.claude/` reaches
// teammates whose checkouts sit elsewhere, and an absolute hash read their stack-written value as their own (P3 review,
// finding 1). A folder outside the project keeps its absolute form. `root` is the checkout the value was computed from.
const memoryRowText = (form: unknown) => createHash('sha256').update(JSON.stringify(form)).digest('hex');
export function memoryRowHash(value: unknown, root: string): string
{
    const v = String(value);
    const rel = path.relative(realpathOrSelf(path.resolve(root)), realpathOrSelf(path.resolve(v)));
    return memoryRowText(rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `<project>/${rel.split(path.sep).join('/')}` : v);
}
// Whether a value is the one a row was recorded for: its absolute form (a row outside the project, or one an earlier
// build recorded), else any trailing part of it as a place under the project - so a moved folder, a data-root move
// and another machine's checkout all still read as the stack's.
const MEMORY_ROW_DEPTH = 12;
export function memoryRowMatches(value: unknown, hash: unknown): boolean
{
    if (typeof value !== 'string' || !value.trim() || typeof hash !== 'string' || !hash) return false;
    if (memoryRowText(value) === hash) return true;
    const parts = value.trim().split(/[\\/]+/).filter(Boolean);
    for (let n = 1; n <= Math.min(parts.length, MEMORY_ROW_DEPTH); n++)
        if (memoryRowText(`<project>/${parts.slice(-n).join('/')}`) === hash) return true;
    return false;
}

// The top-level `.md` files of a memory folder, sorted; [] when it is absent or cannot be read.
export function memoryFiles(dir: string): string[]
{
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && /\.md$/.test(e.name)).map((e) => e.name).sort(); }
    catch { return []; }
}

// OD5: a workspace child in the same repository that reads `docs` from a member, and whose effective setting is already
// that member's docs memory (Claude Code reads the repository root's settings.local.json, the member's row): it shares
// it, so nothing is written here. { member: <rel>, dir } or null. The chain starts where variablesOf starts it, and the
// mode's source is read from the files and the members alone: a hook's or a script's loader has already applied the
// members' values to its process env (applyVariables), where they would read as a launch value of the child's own.
export function docsMemoryShare(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): { member: string, dir: string } | null
{
    const at = path.resolve(root);
    const chainEnv = Object.fromEntries(['CLAUDE_CONFIG_DIR', SWITCH_KEY].filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
    const { values, from } = variablesOf(at, { env: chainEnv });
    if (values.ALFRED_CODE_MEMORY !== 'docs') return null;
    const member = workspaceChain(mainCounterpart(at) || at, { env: chainEnv }).members.find((m) => m.rel === from.ALFRED_CODE_MEMORY);
    if (!member) return null;
    const setting = memoryDirSetting(at, { env, home, managed, platform });
    const dir = docsMemoryDir(member.root, { env });
    return setting && dirKey(setting) === dirKey(dir) ? { member: member.rel, dir } : null;
}
// The folder a checkout's workspace chain is read from: a linked worktree's main counterpart, whose workspace file the
// worktree lacks (it is gitignored), as resolveVariables reads it.
export const chainProjectOf = (projectRoot: string): string => mainCounterpart(projectRoot) || projectRoot;
// The joined member a touched file belongs to when it is outside the start's own chain: { root, rel, key, chain } - `chain`
// its own members the start's chain lacks, top first, itself last, each { root, rel, key }; else null (workspace stage 5).
export function memberOf(file: string, start: string, { env = process.env }: { env?: Env | undefined } = {}): { root: string, rel: string, key: string, chain: { root: string, rel: string, key: string }[] } | null
{
    const from = chainProjectOf(realpathOrSelf(start));
    if (!workspaceOn({ env, projectRoot: from })) return null;
    const own = [from, ...workspaceChain(from, { env }).members.map((m) => m.root)].map(dirKey);
    const top = (own[own.length - 1] as string);
    let at = path.dirname(path.resolve(file));
    at = realpathOrSelf(mainCounterpart(at) || at);
    for (; ; at = path.dirname(at))
    {
        const rel = path.relative(top, dirKey(at));
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
        if (holdsRecord(at)) break;
    }
    if (own.includes(dirKey(at))) return null;
    const up = [at, ...workspaceChain(at, { env }).members.map((m) => m.root)];
    const meet = up.findIndex((r, i) => i > 0 && own.includes(dirKey(r)));
    if (meet < 0 || dirKey((up[up.length - 1] as string)) !== top) return null;
    const hash = (rel: string) => createHash('sha256').update(rel).digest('hex').slice(0, 12);
    const chain = up.slice(0, meet).reverse().map((root) => { const rel = wsRel(top, dirKey(root)); return { root, rel, key: hash(rel) }; });
    return { ...(chain[chain.length - 1] as { root: string, rel: string, key: string }), chain };
}
// Stage 6: whether the start's chain lists a member outside it - the test made before memberOf, never its verdict. A start
// whose own record names no parent and no child costs that one read; any throw is false.
export function hasMembers(start: string, { env = process.env }: { env?: Env | undefined } = {}): boolean
{
    try
    {
        const from = chainProjectOf(realpathOrSelf(start));
        const { view } = wsRead(wsDir(wsReal(from), env));
        if (!view.parent && !view.children.length) return false;
        if (!workspaceOn({ env, projectRoot: from })) return false;
        const roots = [from, ...workspaceChain(from, { env }).members.map((m) => m.root)];
        const own = new Set(roots.map(dirKey));
        return roots.some((r) => wsRead(wsDir(r, env)).view.children.some((c) => !own.has(dirKey(path.join(r, ...c.split('/'))))));
    }
    catch { return false; }
}
// Stage 6: the env a member's hold reads - its docs root and its off-list after the session's; undo() puts both back.
export function enterMember(root: string, env: Env = process.env): () => void
{
    const keys = ['ALFRED_CODE_DOCS_PATH', 'ALFRED_CODE_HOOKS_OFF'];
    const was = keys.map((key): [string, boolean, string | undefined] => [key, Object.hasOwn(env, key), env[key]]);
    const off = [...new Set([...csvOf(env.ALFRED_CODE_HOOKS_OFF), ...csvOf(hooksOffOf(root, { env }))])].join(',');
    env.ALFRED_CODE_DOCS_PATH = docsRootOf(root, { env });
    if (off) env.ALFRED_CODE_HOOKS_OFF = off;
    return () => { for (const [k, had, v] of was) { if (had) env[k] = v; else delete env[k]; } };
}
// R3: each linked member's preferences folder, nearest first, read-only, while the switch is on. `skip` holds the files an
// `ignore doc <file>` here or in a nearer member drops for THAT member (R0); `ignore docs root` drops the member and every
// one past it, as it drops their docs roots.
export function ancestorPrefsDirs(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): { dir: string, skip: Set<string>, role: string }[]
{
    if (!workspaceOn({ env, projectRoot })) return [];
    const chain = workspaceChain(chainProjectOf(projectRoot), { env });
    const skip = new Set<string>();
    let dropped = false;
    const take = (ignores: IgnoreEntry[] | undefined) =>
    {
        for (const i of ignores || [])
        {
            if (i.category === 'doc') { skip.add(i.name); if (i.name.startsWith('preferences/')) skip.add(i.name.slice('preferences/'.length)); }
            else if (i.category === 'docs' && i.name === 'root') dropped = true;
        }
    };
    take(chain.ignores);
    const out: { dir: string, skip: Set<string>, role: string }[] = [];
    // F25: each entry names its member's role - the chain's last member is the workspace root, its first the parent.
    const top = chain.members.length - 1;
    chain.members.forEach((m, i) =>
    {
        if (dropped) return;
        const role = i === top ? 'root' : i === 0 ? 'parent' : 'ancestor';
        out.push({ dir: path.join(docsRootOf(m.root, { env, dataRoot: m.dataRoot }), 'preferences'), skip: new Set(skip), role });
        take(m.ignores);
    });
    return out;
}
// The workspace root (D3's 'root'): the chain's last linked member, null with no parent. The switch is the caller's.
export function topMember(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): Member | null
{
    const { members } = workspaceChain(chainProjectOf(projectRoot), { env });
    return members.length ? (members[members.length - 1] as Member) : null;
}

// R6: the workspace root's (the top member's) memory folder, read-only to a child. Null at a root or with the switch at 0,
// past an `ignore memory root` here or in a nearer member (R0), and unless exactly one of the root's folders is not one of
// the child's own (a shared account-level value is the child's own memory, not the root's to show).
export function workspaceMemoryOf(projectRoot: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): string | null
{
    if (!workspaceOn({ env, projectRoot })) return null;
    const chain = workspaceChain(chainProjectOf(projectRoot), { env });
    const { members } = chain;
    if (!members.length) return null;
    const ignored = (ignores: IgnoreEntry[] | undefined) => (ignores || []).some((i) => i.category === 'memory' && i.name === 'root');
    if (ignored(chain.ignores) || members.slice(0, -1).some((m) => ignored(m.ignores))) return null;
    // The child's own folders come off first: on Windows past 200 the root's listing holds the child's folder too.
    const own = new Set(memoryDirsOf(projectRoot, { env, home, managed, platform }).map(dirKey));
    const found = memoryDirsOf((members[members.length - 1] as Member).root, { env, home, managed, platform }).filter((d) => !own.has(dirKey(d)));
    return found.length === 1 ? (found[0] as string) : null;
}
