// One write to a plan's status.json: the lock, the read, the rules every verb shares, the verb's change on a copy, the write and
// the document's `## Time` section after it. plan-status-store.mts touches the disk.
import path from 'node:path';
import { Refusal, codeOf } from './plan-status-call.mts';
import { EXIT_NOT_STATUS_FILE, EXIT_OK, EXIT_REFUSED, EXIT_WRITE_FAILED, LOCK_SUFFIX, MAX_BYTES, TASK_VERBS } from './plan-status-constants.mts';
import type { Change, Ctx, Done, PlanRef, Status } from './plan-status-model.mts';
import { parseCards, resumeText, syncTasks, tasksLine } from './plan-status-plan.mts';
import { emptyStatus, inFileOrder, notSchema, ordered, sameBut, validate } from './plan-status-shape.mts';
import { exists, readDocument, readStatus, removeQuiet, statusFileOf, takeLock, textOf, writeWhole } from './plan-status-store.mts';
import { changeLines, notWritten, sectionChanges, spliceSection, timeSection } from './plan-status-time.mts';

// The plan document's `## Time` section after a status write, under the status lock. `before` is the status as the call found it
// (null when the call made the file). Returns [] or one `!!` line, and never throws: a document the engine cannot write is
// left as it is and the status write stands.
function writeTimeSection(plan: PlanRef, before: Status | null, after: Status, at: string): string[]
{
    if (!after.tasks.some((t) => t.startedAt !== null)) return [];
    const warn = (why: string): string[] => [notWritten(plan.id, why)];
    try
    {
        const read = readDocument(plan.md);
        if (!read.ok) return warn(read.why);
        const spliced = spliceSection(read.text, timeSection(after, at, [...sectionChanges(read.text), ...changeLines(before, after, at)]));
        if (!spliced.ok) return warn(spliced.why);
        if (spliced.text !== read.text) writeWhole(plan.md, spliced.text);
        return [];
    }
    catch (e) { return warn(`cannot write (${codeOf(e) || e})`); }
}

// Steps 3 to 10 of the order of checks: the lock, the read, the common rules, the verb's change on a copy, the write.
// change(status, ctx) returns { refused } or { lines } (a list, or a function of the status); ctx.created is true
// when sync made the file.
export function mutate(plan: PlanRef, verb: string, change: (status: Status, ctx: Ctx) => Change, ctx: Ctx): Done
{
    const refuse = (why: string): never => { throw new Refusal(EXIT_REFUSED, `${verb} refused: ${why}`); };
    if (!exists(plan.dir))
    {
        if (verb === 'sync' || verb === 'approve') refuse(`no ${plan.id}.md in the plan folder`);
        throw new Refusal(EXIT_REFUSED, 'no status yet - run sync');
    }
    const lock = takeLock(`${statusFileOf(plan.dir)}${LOCK_SUFFIX}`, plan.rel);
    try
    {
        const read = readStatus(plan.dir);
        let before: Status | null = null;
        let status: Status;
        if (read.ok) { before = read.status; status = structuredClone(read.status); }
        else if (read.why === 'absent')
        {
            if (!ctx.createIfAbsent) throw new Refusal(EXIT_REFUSED, 'no status yet - run sync');
            status = emptyStatus(plan.id, ctx.at);
        }
        else throw new Refusal(EXIT_NOT_STATUS_FILE, notSchema(read.detail));
        if (before && status.completedAt !== null) refuse('new scope is a new plan');
        if (before && status.reopenedAt !== null && TASK_VERBS.includes(verb)) refuse('approve the design again first');
        for (const id of [ctx.flags.task, ctx.flags.after])
            if (id !== undefined && !status.tasks.some((t) => t.id === id)) refuse(`unknown task ${id}`);
        const result = change(status, { ...ctx, created: !before });
        if (result.refused) refuse(result.refused);
        const firstOpen = status.tasks.find((t) => t.status !== 'done');
        const next = result.keepNext ? status.resume.next : (firstOpen ? firstOpen.id : null);
        if (!before || next !== before.resume.next || status.resume.note !== before.resume.note) status.resume = { ...status.resume, next, at: ctx.at };
        status.resume = ordered(status.resume, ['note', 'next', 'at']);
        const after = inFileOrder(status);
        // A verb's middle lines: a list, or a function of the status as written (or as it stands, with nothing to change).
        const linesOf = (st: Status): string[] => (typeof result.lines === 'function' ? result.lines(st) : result.lines || []);
        if (before && sameBut(after, inFileOrder(before), 'updatedAt'))
            return { code: EXIT_OK, out: [`plan-status: ${verb} - nothing to change - plan ${plan.id} (${plan.rel})`, ...linesOf(before), `Resume: ${resumeText(before)}`] };
        after.updatedAt = ctx.at;
        const problems = validate(after);
        if (problems.length) throw new Refusal(EXIT_WRITE_FAILED, `the result is not a valid status file: ${problems[0]}`);
        const text = `${JSON.stringify(after, null, 2)}\n`;
        // readStatus refuses a file over 1 MB, so writing one would leave a file no verb can read: the last good one stays.
        if (Buffer.byteLength(text) > MAX_BYTES) refuse('status.json would pass 1 MB - complete this plan and start a new one for the rest');
        try { writeWhole(statusFileOf(plan.dir), text); }
        catch (e) { throw new Refusal(EXIT_WRITE_FAILED, `cannot write in ${plan.rel}: ${codeOf(e) || e}`); }
        const timeLines = writeTimeSection(plan, before, after, ctx.at);
        return { code: EXIT_OK, out: [`plan-status: ${verb} ok - plan ${plan.id} (${plan.rel})`, ...linesOf(after), ...timeLines, `Resume: ${resumeText(after)}`] };
    }
    finally { removeQuiet(lock); }
}

// Sync's Markdown read and merge, shared with approve; a refusal text or null.
export function syncFromMarkdown(plan: PlanRef, status: Status, at: string): string | null
{
    if (exists(path.join(path.dirname(plan.dir), `${plan.id}.md`))) return `a flat ${plan.id}.md holds this id`;
    const md = textOf(plan.md);
    return md === null ? `no ${plan.id}.md in the plan folder` : syncTasks(status, parseCards(md), at);
}

export function verbSync(plan: PlanRef, ctx: Ctx): Done
{
    return mutate(plan, 'sync', (status, c) =>
    {
        if (!c.created && status.approvedAt !== null && status.reopenedAt === null) return { refused: 'the plan is approved - redesign reopens it' };
        const refused = syncFromMarkdown(plan, status, c.at);
        return refused ? { refused } : { lines: (st) => [tasksLine(st)] };
    }, { ...ctx, createIfAbsent: true });
}
