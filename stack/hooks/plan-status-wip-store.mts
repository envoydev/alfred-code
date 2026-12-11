// The wip route's effects (stack-auto-run plan, task 4): the git reads, the start record a task leaves when it begins, the
// branch record a failed task leaves for the commit gate, and the lines `start` and `fail --wip-branch` print from them.
// The engine runs with no prelude, so every git spawn spells its fsmonitor and lock settings inline. A read that fails
// leaves no record and prints a line saying so: nothing is moved, and nothing is vouched for, on a guess.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import { WIP_GIT_BUFFER, WIP_GIT_TIMEOUT_MS, WIP_NOT_WORK } from './plan-status-model.mts';
import type { BranchRecord, Ctx, PathHashes, PlanRef, StartRecord, Status, Task, TaskSnap } from './plan-status-model.mts';
import { cardOf } from './plan-status-plan.mts';
import { WIP_BRANCH_RE, cardPaths, heldBy, isSecretName, pathsToMove, quotePath, sameSnap } from './plan-status-wip.mts';

interface GitOut { status: number | null; stdout: string }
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
export const topOf = (root: string): string => fs.realpathSync.native(must(root, ['rev-parse', '--show-toplevel']).trim());
// The tree the call works in: the repository of the working folder - a linked worktree is its own tree, whose files the engine's root
// (the main checkout, where the install record is) does not hold - else the root's own.
function treeOf(ctx: Ctx): string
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

// Every dirty path of the working tree - modified, staged, deleted or untracked - with the hash of its text, `git hash-object
// -w` keeping each blob so a mixed file's earlier text can be read back. A deleted file is null. A folder (a nested repository)
// is left out, and so is a file whose name says it holds credentials (never read, never hashed). `skip` are folders, relative to the top, and `skipFile` a path test, that are no work of a task (the hooks' own state).
export function dirtyHashes(top: string, skip: string[] = [], skipFile: (rel: string) => boolean = () => false): PathHashes
{
    const status = must(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
    const out: PathHashes = {};
    const batch: string[] = [];
    for (const entry of status.split('\0').filter(Boolean))
    {
        const rel = entry.slice(3);
        if (skip.some((s) => rel === s || rel.startsWith(`${s}/`)) || skipFile(rel) || isSecretName(rel)) continue;
        let st: fs.Stats;
        try { st = fs.lstatSync(path.join(top, rel)); }
        catch { out[rel] = null; continue; }
        if (st.isDirectory()) continue;
        if (st.isSymbolicLink()) out[rel] = must(top, ['hash-object', '-w', '--stdin'], fs.readlinkSync(path.join(top, rel))).trim();
        else if (rel.includes('\n')) out[rel] = must(top, ['hash-object', '-w', '--', rel]).trim();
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
// The dirty paths whose names say they hold credentials: only their names, never their text. `fail` names each for the hand list,
// since they are neither hashed at the start nor moved.
export function secretDirty(top: string, skip: string[] = [], skipFile: (rel: string) => boolean = () => false): string[]
{
    const status = must(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
    return status.split('\0').filter(Boolean).map((e) => e.slice(3))
        .filter((rel) => isSecretName(rel) && !skip.some((s) => rel === s || rel.startsWith(`${s}/`)) && !skipFile(rel)).sort();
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
// files) directly in any plan folder, since a second session may be running that plan. Another plan's other files are work.
const ENGINE_FILE_RE = /^(?:status|scoring)\.json(?:\.lock|\.\d+\.tmp)?$/;
function notWork(top: string, ctx: Ctx, plan: PlanRef): { folders: string[]; file: (rel: string) => boolean }
{
    const rel = (abs: string): string => path.relative(top, realOr(abs)).split(path.sep).join('/');
    const inside = (p: string): boolean => p !== '' && !p.startsWith('..') && !path.isAbsolute(p);
    const own = WIP_NOT_WORK.map((k) => path.resolve(ctx.root, layout.dataRoot(ctx.env), k));
    const roots = layout.planDirs(ctx.root, ctx.env);
    const folders = [...own, ...roots.map((dir) => path.join(dir, plan.id)), plan.dir].map(rel).filter(inside);
    const parents = new Set([...roots, path.dirname(plan.dir)].map(rel).filter(inside));
    const file = (p: string): boolean => { const at = p.split('/'); return at.length >= 3 && ENGINE_FILE_RE.test(at[at.length - 1] ?? '') && parents.has(at.slice(0, -2).join('/')); };
    return { folders: [...new Set(folders)], file };
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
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

// `start`: the record of the tree as the task begins, with a snapshot of the plan's other tasks at that moment (`tasks`).
// 'keep' leaves the record a blocked task already holds as it is, and stamps `resumedAt` on it. Where git cannot be read there is no record and no line: `fail`
// says there is none when it needs one. A record git could read but the disk would not take is said.
export function startLines(ctx: Ctx, plan: PlanRef, taskId: string, mode: 'write' | 'keep', tasks: Record<string, TaskSnap>): string[]
{
    const session = ctx.env.CLAUDE_CODE_SESSION_ID || '';
    if (!session) return [`!! no session id - no start record for task ${taskId}`];
    let rec: StartRecord;
    try
    {
        if (mode === 'keep')
        {
            const held = readStart(ctx, session, plan.id, taskId);
            if (held)
            {
                // the same attempt goes on: the record stays and a resume stamp joins it, since a resume changes no field of the snapshot
                try { writeStart(ctx, { ...held, resumedAt: ctx.at }); }
                catch
                {
                    // An unstamped record would read this task as idle. With no record a blocked task cannot be told from one that
                    // went on, so `fail` names it for the hand list: remove the record, and say so if even that fails.
                    let gone = false;
                    try { fs.rmSync(layout.taskStartFile(ctx.root, session, plan.id, taskId, ctx.env)); gone = true; } catch { /* said below */ }
                    return [gone ? `!! the resume of task ${taskId} is not recorded - a \`fail --wip-branch\` of another task will list task ${taskId}'s paths for the hand list`
                        : `!! the resume of task ${taskId} is not recorded and its old record stays - a \`fail --wip-branch\` of another task may list task ${taskId}'s resumed work as its own: read git status first`];
                }
                return [];
            }
        }
        const top = treeOf(ctx);
        const skip = notWork(top, ctx, plan);
        rec = { session, plan: plan.id, task: taskId, at: ctx.at, head: headOf(top), tasks, dirty: dirtyHashes(top, skip.folders, skip.file) };
    }
    catch { return []; /* no repository, or git did not answer */ }
    try { writeStart(ctx, rec); }
    catch { return [`!! the start record for task ${taskId} could not be written - \`fail --wip-branch\` will list no paths for it`]; }
    return [];
}

// A name `fail --wip-branch` refuses, or null: off the wip shape, not a branch name git takes, taken, or the failed task's other branch.
export function wipRefusal(ctx: Ctx, planId: string, t: Task, name: string): string | null
{
    if (!WIP_BRANCH_RE.test(name)) return `${name} is not a wip branch name - wip/<plan>-<step>`;
    try
    {
        const top = treeOf(ctx);
        if (!validBranch(top, name)) return `${name} is not a branch name git takes`;
        const session = ctx.env.CLAUDE_CODE_SESSION_ID || '';
        const mine = session ? readBranches(ctx, session).filter((r) => r.plan === planId && r.task === t.id) : [];
        // a branch that exists is asked again only by the session that recorded it for this task: the lines print once more
        if (branchExists(top, name) && !mine.some((r) => r.branch === name)) return `the branch ${name} exists - pick another name`;
        const other = t.status === 'failed' ? mine.find((r) => r.branch !== name) : undefined;
        return other ? `task ${t.id} is already failed with the wip branch ${other.branch}` : null;
    }
    catch { return 'git cannot read the branches here - the wip route needs a git repository'; }
}

// `fail --wip-branch`: the branch record, then what to move. The lines are the warnings, or the path lines and the branch line.
// Where no `move:` line prints and no `!!` line says the paths are for the hand list, nothing goes to a branch: no branch is
// recorded for the gate and no `wip-branch:` line is printed.
export function failLines(ctx: Ctx, plan: PlanRef, status: Status, t: Task, name: string): string[]
{
    const session = ctx.env.CLAUDE_CODE_SESSION_ID || '';
    const out: string[] = [];
    const record = (): void =>
    {
        if (!session) out.push(`!! no session id - the commit gate will not vouch for ${name}`);
        else if (!readBranches(ctx, session).some((r) => r.plan === plan.id && r.task === t.id && r.branch === name))
        {
            try { recordBranch(ctx, session, { branch: name, plan: plan.id, task: t.id, at: ctx.at }); }
            catch { out.push(`!! the branch record could not be written - the commit gate will not vouch for ${name}`); }
        }
    };
    const flying = status.tasks.filter((x) => x.id !== t.id && x.status === 'in_progress').map((x) => x.id);
    if (flying.length) { record(); return [...out, `!! the move waits: task ${flying.join(', ')} in_progress - run fail --task ${t.id} --wip-branch ${name} again once they end`]; }
    const start = session ? readStart(ctx, session, plan.id, t.id) : null;
    if (!start) { record(); return [...out, `!! no start record for task ${t.id} - list its paths from git status by hand`]; }
    try
    {
        const top = treeOf(ctx);
        const skip = notWork(top, ctx, plan);
        const now = dirtyHashes(top, skip.folders, skip.file);
        const held = heldPaths(ctx, plan, status, t, session, now, start);
        const lost = held.unresolved;
        if (lost.length) { record(); return [...out, ...lost.map((x) => `!! task ${x} ran beside task ${t.id} with no start record here - list the paths by hand`), `wip-branch: ${name}`]; }
        const moves = pathsToMove(start.dirty, now, held.held);
        const blob = (p: string): string | null => start.dirty[p] ?? null;
        if (moves.move.length) record();
        const secret = secretDirty(top, skip.folders, skip.file).map((p) => `!! ${quotePath(p)} - a credential file, never read or moved - list it under Left for you`);
        return [...out, ...secret, ...moves.move.map((p) => `move: ${quotePath(p)}`),
            ...moves.mixed.map((p) => (blob(p) ? `mixed: ${quotePath(p)} - dirty at the start; its earlier text is blob ${blob(p)} (git cat-file -p ${blob(p)})` : `mixed: ${quotePath(p)} - dirty at the start`)),
            ...moves.kept.map(([p, id]) => `kept: ${quotePath(p)} - task ${id} changed it`), ...(moves.move.length ? [`wip-branch: ${name}`] : [])];
    }
    catch { record(); return [...out, `!! git could not be read for task ${t.id} - list its paths from git status by hand`]; }
}

// What another task X of the plan holds, when this task T fails. T's start record snapshots every task. An X that still reads as
// the snapshot says, and whose own record is no newer than T's (a restart writes a new one, a resume stamps `resumedAt`), did nothing since T began. If it was
// done, failed or blocked then, it holds only a path its work left dirty at T's start, and its card holds nothing: the rest of the
// tree is T's own work. A todo one holds the paths its card names. Every other X that ran - the snapshot differs, it is not in the
// snapshot, or it was dropped since - holds each path it changed since its own start record. An overlapping X with no readable
// record here cannot be told from T, so it is named in `unresolved` and no path is listed. An X that never started is skipped:
// it holds the paths its card names, as a todo task does.
// The times are minute-granular: a restart, a reopen or a resume in T's own start minute reads as quiet.
interface Held { held: Map<string, string>; unresolved: string[] }
interface Peer { id: string; now: TaskSnap | null; droppedAt: string | null }
function heldPaths(ctx: Ctx, plan: PlanRef, status: Status, t: Task, session: string, now: PathHashes, start: StartRecord): Held
{
    const owners = new Map<string, string[]>();
    const unresolved: string[] = [];
    const early = new Set<string>();
    const others = status.tasks.filter((x) => x.id !== t.id);
    const peers: Peer[] = others.map((x) => ({ id: x.id, now: { status: x.status, startedAt: x.startedAt, doneAt: x.doneAt }, droppedAt: null }));
    for (const d of status.dropped) if (d.id !== t.id && !others.some((x) => x.id === d.id)) peers.push({ id: d.id, now: null, droppedAt: d.at });
    for (const x of peers)
    {
        const was = start.tasks[x.id];
        const rec = readStart(ctx, session, plan.id, x.id);
        // a restart writes a new record, so a task whose record is newer than T's began again since
        const restarted = rec !== null && (rec.at > start.at || (rec.resumedAt !== undefined && rec.resumedAt > start.at));
        // a task dropped before T began is quiet; one dropped since is quiet where it was failed when T began
        const quiet = !restarted && (x.now ? was !== undefined && sameSnap(was, x.now) : x.droppedAt !== null && (x.droppedAt <= start.at || was?.status === 'failed'));
        if (quiet && was?.status === 'todo') continue;
        // a blocked task whose record is gone cannot be told from one that went on: the hand list names it
        if (quiet && was?.status === 'blocked' && was.startedAt !== null && !rec) { unresolved.push(x.id); continue; }
        if (quiet) early.add(x.id);
        else if (!(x.now ? x.now.startedAt !== null : rec !== null || (was !== undefined && was.status !== 'todo'))) continue;
        else if (!rec) { unresolved.push(x.id); continue; }
        if (!rec) continue;
        const paths = quiet ? Object.keys(start.dirty).filter((p) => p in now && rec.dirty[p] !== start.dirty[p]) : Object.keys(now).filter((p) => rec.dirty[p] !== now[p]);
        for (const p of paths) owners.set(p, [...(owners.get(p) ?? []), x.id]);
    }
    const held = new Map<string, string>();
    for (const [p, ids] of owners) held.set(p, ids.join(', '));
    let md = '';
    try { md = fs.readFileSync(plan.md, 'utf8'); }
    catch { /* a card held on the task itself still counts */ }
    const cards = others.filter((x) => !early.has(x.id)).map((x) => ({ id: x.id, paths: cardPaths(x.card ?? cardOf(md, x.id)) }));
    for (const [p, id] of heldBy(Object.keys(now), cards)) if (!held.has(p)) held.set(p, id);
    return { held, unresolved };
}
