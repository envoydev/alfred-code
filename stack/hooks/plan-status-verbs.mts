// The verbs that write: each reads its labelled values, then hands mutate() its own change of the status. The gate, the approval
// and the plan's rows first, the task verbs after them.
import { cut, fold, labelled, parseStdin, usage } from './plan-status-call.mts';
import { ADDED_HEADING_OPENS_RE, ADDED_HEADING_RE, CAPS, GATE_LABELS } from './plan-status-constants.mts';
import type { Approval, Ctx, Done, Move, PlanRef, Status, Task } from './plan-status-model.mts';
import { mutate, syncFromMarkdown } from './plan-status-mutate.mts';
import { newTask, parseCards, tasksLine } from './plan-status-plan.mts';
import { isApprovalMode } from './plan-status-shape.mts';
import { takenMinutes } from './plan-status-time.mts';
import { failLines, startLines, wipRefusal } from './plan-status-wip-route.mts';
import { snapOf } from './plan-status-wip.mts';

export function verbGate(plan: PlanRef, ctx: Ctx): Done
{
    const text = String(ctx.stdin).replace(/\r/g, '').replace(/\s+$/, '');
    const got = parseStdin(text, GATE_LABELS);
    return mutate(plan, 'gate', (status, c) =>
    {
        const missing = GATE_LABELS.find((l) => !(l in got));
        if (missing) return { refused: `no ${missing}: line` };
        const [gatedLine = ''] = (got.Gated ?? '').split('\n');
        // The verdict is the Gated: line's own value; anything after it (a blank line, a next step) stays in the block.
        status.gate = { at: c.at, verdict: cut(gatedLine.trim(), CAPS.field), block: cut(text, CAPS.gate) };
        return { lines: (st) => [`Gated: ${fold(st.gate && st.gate.verdict)}`] };
    }, ctx);
}

// The approval as a line: its mode, else the user's words.
export const approvedLine = (st: Status): string => `Approved: ${st.approvedAt} - ${st.approval?.mode ? `mode ${st.approval.mode}` : `"${fold(st.approval?.words || '')}"`}`;
export function verbApprove(plan: PlanRef, ctx: Ctx): Done
{
    const mode = ctx.flags.mode;
    if (mode !== undefined && !isApprovalMode(mode)) usage('--mode is session, agents or serial');
    const { words } = labelled(ctx.stdin, { words: CAPS.field });
    if (mode === undefined && words === undefined) usage('approve needs --mode session|agents|serial or a words: line');
    const approval: Approval = { mode: isApprovalMode(mode) ? mode : null, words: words || null };
    return mutate(plan, 'approve', (status, c) =>
    {
        if (c.created || status.approvedAt === null || status.reopenedAt !== null)
        {
            const refused = syncFromMarkdown(plan, status, c.at);
            if (refused) return { refused };
            if (!status.tasks.length) return { refused: 'no task' };
            status.approvedAt = c.at;
            status.reopenedAt = null;
        }
        status.approval = approval;     // R6: an approval already given only changes its mode or words
        return { lines: (st) => [approvedLine(st)] };
    }, { ...ctx, createIfAbsent: true });
}

export function verbRedesign(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    const named = ctx.flags.task;
    return mutate(plan, 'redesign', (status, c) =>
    {
        if (status.reopenedAt !== null) return { refused: 'the design is already reopened' };
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        const flying = status.tasks.filter((t) => t.status === 'in_progress');
        if (named !== undefined)
        {
            if (!flying.some((t) => t.id === named)) return { refused: `task ${named} is not in_progress` };
            const other = flying.find((t) => t.id !== named);
            if (other) return { refused: `task ${other.id} is in_progress - finish or block it first` };
        }
        else if (flying[0]) return { refused: `task ${flying[0].id} is in_progress - name it with --task` };
        status.reopens.push({ at: c.at, why: why || null, approvedAt: status.approvedAt, gate: status.gate, task: named || null });
        status.reopenedAt = c.at;
        status.gate = null;
        const target = status.tasks.find((t) => t.id === named);
        if (named !== undefined && target) Object.assign(target, { status: 'todo', why: why || null });
        return { lines: [] };
    }, ctx);
}

export function verbCursor(plan: PlanRef, ctx: Ctx): Done
{
    const { note } = labelled(ctx.stdin, { note: CAPS.field });
    if (note === undefined) usage('cursor needs a note: line');     // R8: never a cleared note
    return mutate(plan, 'cursor', (status) => { status.resume.note = note; return { lines: [] }; }, ctx);
}

export function verbDecide(plan: PlanRef, ctx: Ctx): Done
{
    const { choice, precedent } = labelled(ctx.stdin, { choice: CAPS.field, precedent: CAPS.field });
    if (choice === undefined) usage('decide needs a choice: line');
    if (precedent === undefined) usage('decide needs a precedent: line');
    return mutate(plan, 'decide', (status, c) =>
    {
        status.decisions.push({ at: c.at, task: ctx.flags.task || null, choice, precedent });
        return { lines: [] };
    }, ctx);
}

export function verbDeviate(plan: PlanRef, ctx: Ctx): Done
{
    const { what, why, asked } = labelled(ctx.stdin, { what: CAPS.field, why: CAPS.field, asked: CAPS.field });
    if (what === undefined) usage('deviate needs a what: line');
    if (why === undefined) usage('deviate needs a why: line');
    return mutate(plan, 'deviate', (status, c) =>
    {
        status.deviations.push({ at: c.at, task: ctx.flags.task || null, what, why, asked: asked || null });
        return { lines: [] };
    }, ctx);
}

export function verbConformance(plan: PlanRef, ctx: Ctx): Done
{
    const { verdict, reviewer, skipped } = labelled(ctx.stdin, { verdict: CAPS.field, reviewer: CAPS.field, skipped: CAPS.field });
    if (reviewer === undefined && skipped === undefined) usage('conformance needs a reviewer: or a skipped: line');
    if (reviewer !== undefined && verdict === undefined) usage('conformance needs a verdict: line');    // R20
    return mutate(plan, 'conformance', (status, c) =>
    {
        status.conformance = { at: c.at, verdict: verdict || 'skipped', reviewer: reviewer || null, skipped: skipped || null };
        return { lines: (st) => [`Conformance: ${fold(st.conformance && st.conformance.verdict)}`] };
    }, ctx);
}

export function verbComplete(plan: PlanRef, ctx: Ctx): Done
{
    const { suite } = labelled(ctx.stdin, { suite: CAPS.result });
    if (suite === undefined) usage('complete needs a suite: line');
    return mutate(plan, 'complete', (status, c) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        if (status.reopenedAt !== null) return { refused: 'the design is reopened - approve it again first' };     // R7
        const flying = status.tasks.find((t) => t.status === 'in_progress');
        if (flying) return { refused: `task ${flying.id} is in_progress` };
        const open = status.tasks.filter((t) => t.status !== 'done').map((t) => t.id);
        if (open.length && !ctx.flags['with-open'])
            return { refused: `${open.length === 1 ? `task ${open[0]} is` : `tasks ${open.join(', ')} are`} not done - finish or drop them, or pass --with-open` };
        status.completedAt = c.at;
        status.completion = { suite, open };
        status.resume.next = null;
        return { keepNext: true, lines: (st) => [`Completed: ${st.completedAt}`] };
    }, ctx);
}

// ---- the task verbs (spec 3's rows) ----

// `Tasks: <done> of <total> done - task <id> <word>`, and for done its estimate and the minutes taken.
function taskLine(st: Status, id: string | undefined, word: string): string
{
    const t = st.tasks.find((x) => x.id === id);
    let suffix = ` - task ${id} ${word}`;
    if (t && word === 'done')
    {
        if (t.estimateMin !== null) suffix += `, ${t.estimateMin}m estimated`;
        if (t.startedAt && t.doneAt) suffix += `, ${takenMinutes(t.startedAt, t.doneAt)}m taken`;
    }
    return tasksLine(st, suffix);
}

// A task verb: the approval rule, then the verb's own move on the task --task names.
function taskVerb(plan: PlanRef, ctx: Ctx, verb: string, move: (t: Task, c: Ctx, status: Status) => Move | null): Done
{
    const id = ctx.flags.task;
    return mutate(plan, verb, (status, c) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        const t = status.tasks.find((x) => x.id === id);
        if (!t) return { refused: `unknown task ${id}` };
        const r = move(t, c, status);
        if (r && r.refused) return r;
        return { lines: (st) => [taskLine(st, id, st.tasks.find((x) => x.id === id)?.status ?? ''), ...(r && r.warn ? r.warn : [])] };
    }, ctx);
}

export function verbStart(plan: PlanRef, ctx: Ctx): Done
{
    const session = ctx.env.CLAUDE_CODE_SESSION_ID || null;
    return taskVerb(plan, ctx, 'start', (t, c, status) =>
    {
        if (t.status === 'done') return { refused: `task ${t.id} is done - reopen it first` };
        if (t.status === 'in_progress')
            return { warn: t.by && session && t.by !== session ? [`!! task ${t.id} was started by another session (${t.by.slice(0, 8)})`] : [] };
        const was = t.status;
        t.status = 'in_progress';
        if (t.startedAt === null) t.startedAt = c.at;
        t.by = session;
        // a blocked task that goes on is the same attempt and keeps its record; a todo or a failed one begins again
        return { warn: startLines(c, plan, t.id, was === 'blocked' ? 'keep' : 'write', snapOf(status.tasks.filter((x) => x.id !== t.id))) };
    });
}

export function verbDone(plan: PlanRef, ctx: Ctx): Done
{
    const { result } = labelled(ctx.stdin, { result: CAPS.result });
    if (result === undefined) usage('done needs a result: line');
    return taskVerb(plan, ctx, 'done', (t, c) =>
    {
        if (t.status === 'done') return null;        // nothing to change: the stored result is kept
        if (t.status === 'todo' || t.status === 'failed') return { refused: `task ${t.id} is ${t.status} - start it first` };
        Object.assign(t, { status: 'done', doneAt: c.at, result });
        if (c.flags.waited) t.waited = true;
        return null;
    });
}

export function verbBlock(plan: PlanRef, ctx: Ctx): Done
{
    const { needs } = labelled(ctx.stdin, { needs: CAPS.field });
    return taskVerb(plan, ctx, 'block', (t) =>
    {
        if (t.status !== 'in_progress' && t.status !== 'todo') return { refused: `task ${t.id} is not in_progress or todo` };
        Object.assign(t, { status: 'blocked', needs: needs || null });
        if (t.startedAt !== null) t.waited = true;
        return null;
    });
}

export function verbFail(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    const wip = ctx.flags['wip-branch'];
    return taskVerb(plan, ctx, 'fail', (t, c, status) =>
    {
        // with a wip branch, a task already failed is asked again: its status stays and the lines print once more
        const again = wip !== undefined && t.status === 'failed';
        if (!again && t.status !== 'in_progress' && t.status !== 'blocked') return { refused: `task ${t.id} is not in_progress or blocked` };
        const refused = wip === undefined ? null : wipRefusal(c, plan.id, t, wip);
        if (refused) return { refused };
        if (!again) Object.assign(t, { status: 'failed', why: why || null });
        if (c.flags.waited) t.waited = true;
        return wip === undefined ? null : { warn: failLines(c, plan, status, t, wip) };
    });
}

export function verbReopen(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    return taskVerb(plan, ctx, 'reopen', (t) =>
    {
        if (t.status !== 'done') return { refused: `task ${t.id} is not done` };
        Object.assign(t, { status: 'in_progress', doneAt: null, why: why || null });
        return null;
    });
}

export function verbDrop(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    const id = ctx.flags.task;
    return mutate(plan, 'drop', (status, c) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        const t = status.tasks.find((x) => x.id === id);
        if (!t) return { refused: `unknown task ${id}` };
        if (t.status !== 'todo' && t.status !== 'failed') return { refused: `task ${id} is not todo or failed` };
        status.tasks = status.tasks.filter((x) => x !== t);
        status.dropped.push({ id: t.id, title: t.title, at: c.at, why: why || null });
        status.retiredIds.push(t.id);
        return { lines: (st) => [tasksLine(st, ` - task ${id} dropped`)] };
    }, ctx);
}

export function verbAddTask(plan: PlanRef, ctx: Ctx): Done
{
    const text = String(ctx.stdin).replace(/\r/g, '').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
    const heading = ADDED_HEADING_RE.exec(text.split('\n')[0] || '');
    return mutate(plan, 'add-task', (status) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        if (!heading) return { refused: "the heading is '### Task - <title>' - the script gives the id" };
        const parsed = parseCards(text.replace(ADDED_HEADING_OPENS_RE, '### Task 1 - '));
        const first = parsed.cards[0];
        const estimateMin = first ? first.estimateMin : null;
        if (estimateMin === null && status.tasks.some((t) => t.estimateMin !== null)) return { refused: 'the other tasks carry an estimate and this card has none' };
        const used = [...status.tasks.map((t) => t.id), ...status.retiredIds, ...status.dropped.map((d) => d.id)].map(Number);
        const id = String(used.length ? Math.max(...used) + 1 : 1);
        const added = { ...newTask(id, (heading[1] ?? '').trim(), estimateMin), card: cut(text, CAPS.card) };
        const after = ctx.flags.after === undefined ? -1 : status.tasks.findIndex((t) => t.id === ctx.flags.after);
        status.tasks.splice(after < 0 ? status.tasks.length : after + 1, 0, added);
        return { lines: (st) => [tasksLine(st, ` - task ${id} added`)] };
    }, ctx);
}
