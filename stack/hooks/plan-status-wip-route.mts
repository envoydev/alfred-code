// The wip route put together (stack-auto-run plan, task 4): the lines `start` and `fail --wip-branch` print from the tree, the start
// records and the branch record. A read that fails leaves no record and prints a line saying so: nothing is moved, and nothing
// is vouched for, on a guess.
import { WIP_BRANCH_RE } from './plan-status-constants.mts';
import type { Ctx, PlanRef, StartRecord, Status, Task, TaskSnap } from './plan-status-model.mts';
import { textOf } from './plan-status-store.mts';
import { branchExists, dirtyPaths, hashesOf, headOf, notWork, readBranches, readStart, recordBranch, treeOf, validBranch, writeStart } from './plan-status-wip-store.mts';
import { heldPaths, isSecretName, pathsToMove, quotePath } from './plan-status-wip.mts';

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
                catch { return [`!! the resume stamp of task ${taskId} could not be written - a \`fail --wip-branch\` of another task may list task ${taskId}'s resumed work as its own: read git status first`]; }
                return [];
            }
        }
        const top = treeOf(ctx);
        rec = { session, plan: plan.id, task: taskId, at: ctx.at, head: headOf(top), tasks, dirty: hashesOf(top, dirtyPaths(top, notWork(top, ctx, plan))) };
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
        const dirty = dirtyPaths(top, notWork(top, ctx, plan));
        const now = hashesOf(top, dirty);
        // with no plan document, a card held on the task itself still counts
        const held = heldPaths(status, textOf(plan.md) ?? '', t, now, start, (id) => readStart(ctx, session, plan.id, id));
        const lost = held.unresolved;
        if (lost.length) { record(); return [...out, ...lost.map((x) => `!! task ${x} ran beside task ${t.id} with no start record here - list the paths by hand`), `wip-branch: ${name}`]; }
        const moves = pathsToMove(start.dirty, now, held.held);
        const blob = (p: string): string | null => start.dirty[p] ?? null;
        if (moves.move.length) record();
        // a credential file is named for the hand list, since it is neither hashed at the start nor moved
        const secret = dirty.filter(isSecretName).sort().map((p) => `!! ${quotePath(p)} - a credential file, never read or moved - list it under Left for you`);
        return [...out, ...secret, ...moves.move.map((p) => `move: ${quotePath(p)}`),
            ...moves.mixed.map((p) => (blob(p) ? `mixed: ${quotePath(p)} - dirty at the start; its earlier text is blob ${blob(p)} (git cat-file -p ${blob(p)})` : `mixed: ${quotePath(p)} - dirty at the start`)),
            ...moves.kept.map(([p, id]) => `kept: ${quotePath(p)} - task ${id} changed it`), ...(moves.move.length ? [`wip-branch: ${name}`] : [])];
    }
    catch { record(); return [...out, `!! git could not be read for task ${t.id} - list its paths from git status by hand`]; }
}
