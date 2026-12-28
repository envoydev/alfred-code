// The wip route's effects (stack-auto-run plan, task 4): the git reads, the start record a task leaves when it begins and the
// branch record a failed task leaves for the commit gate. A read that fails throws, or gives null where a record is absent.
// The engine runs with no prelude, so every git spawn spells its fsmonitor and lock settings inline.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import { DOC_TEMP_RE, ENGINE_FILE_RE, UNLISTED_PATH_RE, WIP_GIT_BUFFER, WIP_GIT_TIMEOUT_MS, WIP_NOT_WORK } from './plan-status-constants.mts';
import type { BranchRecord, Ctx, GitOut, PathHashes, PlanRef, StartRecord, TaskSnap } from './plan-status-model.mts';
import { isObject } from './plan-status-shape.mts';
import { isSecretName } from './plan-status-wip.mts';

function git(cwd: string, args: string[], input?: string): GitOut
{
    const r = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd, input, encoding: 'utf8', timeout: WIP_GIT_TIMEOUT_MS, maxBuffer: WIP_GIT_BUFFER, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
    if (r.error) throw r.error;
    return { status: r.status, stdout: String(r.stdout ?? '') };
}
const must = (cwd: string, args: string[], input?: string): string =>
{
    const r = git(cwd, args, input);
    if (r.status !== 0) throw new Error(`git ${args[0]} exited ${r.status}`);
    return r.stdout;
};

// The repository's top folder, as the disk spells it.
const topOf = (root: string): string => fs.realpathSync.native(must(root, ['rev-parse', '--show-toplevel']).trim());
// The tree the call works in: the repository of the working folder - a linked worktree is its own tree, whose files the engine's root
// (the main checkout, where the install record is) does not hold - else the root's own.
export function treeOf(ctx: Ctx): string
{
    try { return topOf(ctx.cwd); }
    catch { return topOf(ctx.root); }
}
export const headOf = (top: string): string => { const r = git(top, ['rev-parse', '--verify', '-q', 'HEAD']); return r.status === 0 ? r.stdout.trim() : ''; };
// Whether refs/heads/<name> exists: exit 1 of `show-ref` is no, any other failure throws.
export function branchExists(top: string, name: string): boolean
{
    const r = git(top, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
    if (r.status === 0) return true;
    if (r.status === 1) return false;
    throw new Error(`git show-ref exited ${r.status}`);
}
export const validBranch = (top: string, name: string): boolean => git(top, ['check-ref-format', '--branch', name]).status === 0;

// The dirty paths of the working tree - modified, staged, deleted or untracked - but for the ones `skip` names, which are no work of a
// task (the hooks' own state).
export function dirtyPaths(top: string, skip: (rel: string) => boolean): string[]
{
    const status = must(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
    return status.split('\0').filter(Boolean).map((entry) => entry.slice(3)).filter((rel) => !skip(rel));
}
// Each of the paths with the hash of its text, `git hash-object -w` keeping each blob so a mixed file's earlier text can be read
// back. A deleted file is null. A folder (a nested repository) is left out, and so is a file whose name says it holds
// credentials (never read, never hashed).
export function hashesOf(top: string, paths: string[]): PathHashes
{
    const out: PathHashes = {};
    const batch: string[] = [];
    for (const rel of paths)
    {
        if (isSecretName(rel)) continue;
        let st: fs.Stats;
        try { st = fs.lstatSync(path.join(top, rel)); }
        catch { out[rel] = null; continue; }
        if (st.isDirectory()) continue;
        if (st.isSymbolicLink()) out[rel] = must(top, ['hash-object', '-w', '--stdin'], fs.readlinkSync(path.join(top, rel))).trim();
        else if (UNLISTED_PATH_RE.test(rel)) out[rel] = must(top, ['hash-object', '-w', '--', rel]).trim();
        else batch.push(rel);
    }
    if (batch.length)
    {
        const hashes = must(top, ['hash-object', '-w', '--stdin-paths'], `${batch.join('\n')}\n`).trim().split('\n');
        if (hashes.length !== batch.length) throw new Error('git hash-object answered a different count');
        batch.forEach((rel, i) => { out[rel] = hashes[i] ?? null; });
    }
    return out;
}

// A path as the disk spells it: the real path of its nearest existing parent, the rest kept - the engine's root may be a link
// (macOS /tmp) where git's top folder is real.
function realOr(abs: string): string
{
    const rest: string[] = [];
    let at = path.resolve(abs);
    for (;;)
    {
        try { return path.join(fs.realpathSync.native(at), ...rest.reverse()); }
        catch
        {
            const up = path.dirname(at);
            if (up === at) return path.resolve(abs);
            rest.push(path.basename(at));
            at = up;
        }
    }
}

// What under the top is no work of a task: the data root's own state, this plan's own folder - it holds the status file and lock
// this engine writes itself - where they sit inside the repository, and the engine files (status, scoring, their lock and temp
// files) and the plan document (`<id>.md` in folder `<id>`, and its `.<pid>.tmp` file) directly in any plan folder, since a second session may be running
// that plan and its engine rewrites both. Another plan's other files are work.
export function notWork(top: string, ctx: Ctx, plan: PlanRef): (rel: string) => boolean
{
    const rel = (abs: string): string => path.relative(top, realOr(abs)).split(path.sep).join('/');
    const inside = (p: string): boolean => p !== '' && p !== '..' && !p.startsWith('../') && !path.isAbsolute(p);
    const own = WIP_NOT_WORK.map((k) => path.resolve(ctx.root, layout.dataRoot(ctx.env), k));
    const roots = layout.planDirs(ctx.root, ctx.env);
    const folders = [...own, ...roots.map((dir) => path.join(dir, plan.id)), plan.dir].map(rel).filter(inside);
    const parents = new Set([...roots, path.dirname(plan.dir)].map(rel).filter(inside));
    return (p) =>
    {
        if (folders.some((f) => p === f || p.startsWith(`${f}/`))) return true;
        const at = p.split('/');
        const name = at[at.length - 1] ?? '';
        const doc = `${at[at.length - 2]}.md`;
        const engine = ENGINE_FILE_RE.test(name) || name === doc || (name.startsWith(`${doc}.`) && DOC_TEMP_RE.test(name.slice(doc.length)));
        return at.length >= 3 && engine && parents.has(at.slice(0, -2).join('/'));
    };
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isTime = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isSnap = (v: unknown): v is TaskSnap => isObject(v) && typeof v.status === 'string' && isTime(v.startedAt) && isTime(v.doneAt);
export function writeStart(ctx: Ctx, rec: StartRecord): void
{
    const file = layout.taskStartFile(ctx.root, rec.session, rec.plan, rec.task, ctx.env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(rec, null, 2)}\n`);
}
// The record of one task, or null where the file is absent, unreadable or names another session, plan or task.
export function readStart(ctx: Ctx, session: string, planId: string, taskId: string): StartRecord | null
{
    try
    {
        const rec: unknown = JSON.parse(fs.readFileSync(layout.taskStartFile(ctx.root, session, planId, taskId, ctx.env), 'utf8'));
        if (!isObject(rec) || rec.session !== session || rec.plan !== planId || rec.task !== taskId || !isText(rec.at) || typeof rec.head !== 'string' || !isObject(rec.tasks) || !isObject(rec.dirty)) return null;
        if (!Object.values(rec.dirty).every((h) => h === null || typeof h === 'string')) return null;
        if (!Object.values(rec.tasks).every(isSnap)) return null;
        const out: StartRecord = { session, plan: planId, task: taskId, at: rec.at, head: rec.head, tasks: rec.tasks as Record<string, TaskSnap>, dirty: rec.dirty as PathHashes };
        if (isText(rec.resumedAt)) out.resumedAt = rec.resumedAt;
        return out;
    }
    catch { return null; }
}
export function readBranches(ctx: Ctx, session: string): BranchRecord[]
{
    let text = '';
    try { text = fs.readFileSync(layout.wipBranchesFile(ctx.root, session, ctx.env), 'utf8'); }
    catch { return []; }
    const rows: BranchRecord[] = [];
    for (const line of text.split('\n'))
    {
        try
        {
            const row: unknown = JSON.parse(line);
            if (isObject(row) && isText(row.branch) && isText(row.plan) && isText(row.task) && isText(row.at)) rows.push({ branch: row.branch, plan: row.plan, task: row.task, at: row.at });
        }
        catch { /* a blank or torn line */ }
    }
    return rows;
}
export function recordBranch(ctx: Ctx, session: string, rec: BranchRecord): void
{
    const file = layout.wipBranchesFile(ctx.root, session, ctx.env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(rec)}\n`);
}
