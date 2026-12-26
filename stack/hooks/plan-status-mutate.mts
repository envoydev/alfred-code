import fs from 'node:fs';
import path from 'node:path';
import { KEYS, MAX_BYTES, TASK_KEYS } from './plan-status-model.mts';
import type { Change, Ctx, Done, PlanRef, Status } from './plan-status-model.mts';
import { HELD_CODES, LOCK_RETRY_MS, LOCK_STALE_MS, LOCK_WAIT_MS, Refusal, TASK_VERBS, newTask, parseCards, parseStdin, resumeText, tasksLine } from './plan-status-plan.mts';
import type { ParsedCards } from './plan-status-plan.mts';
import { codeOf, emptyStatus, readStatus, removeQuiet, sleep, validate, writeWhole } from './plan-status-store.mts';
import { changeLines, notWritten, sectionChanges, spliceSection, timeSection } from './plan-status-time.mts';


// Sync's merge of the Markdown's cards into the tasks (spec 3's sync row and its order rule). Returns a refusal or
// null; the status is changed in place.
function syncTasks(status: Status, parsed: ParsedCards, at: string): string | null
{
    if (parsed.problems.length) return parsed.problems[0] ?? null;
    const retired = new Set(status.retiredIds);
    const old = status.tasks;
    const byId = new Map(old.map((t) => [t.id, t]));
    for (const c of parsed.cards)
    {
        if (retired.has(c.id)) return `task ${c.id} - a retired id`;
        const held = byId.get(c.id);
        if (held && held.card !== null) return `task ${c.id} - an added task holds this id`;
    }
    const next = parsed.cards.map((c) =>
    {
        const t = byId.get(c.id);
        if (!t) return newTask(c.id, c.title, c.estimateMin);
        if (t.status === 'todo') t.title = c.title;
        if (t.startedAt === null) t.estimateMin = c.estimateMin;
        return t;
    });
    const carded = new Set(parsed.cards.map((c) => c.id));
    old.forEach((t, i) =>
    {
        if (carded.has(t.id)) return;
        if (t.card === null && t.status === 'todo')
        {
            status.dropped.push({ id: t.id, title: t.title, at, why: 'card removed from the plan' });
            status.retiredIds.push(t.id);
            return;
        }
        let place = 0;
        for (let j = i - 1; j >= 0; j--)
        {
            const prior = old[j];
            const k = prior ? next.indexOf(prior) : -1;
            if (k >= 0) { place = k + 1; break; }
        }
        next.splice(place, 0, t);
    });
    status.tasks = next;
    if (parsed.title !== null) status.title = parsed.title;
    return null;
}

// Known keys in file order, then any the engine does not know (R10).
function ordered<T extends Record<string, unknown>>(obj: T, keys: string[]): T
{
    const out: Record<string, unknown> = {};
    for (const k of keys) if (k in obj) out[k] = obj[k];
    for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k];
    return out as T;
}
const inFileOrder = (status: Status): Status => ordered({ ...status, tasks: status.tasks.map((t) => ordered(t, TASK_KEYS)) }, KEYS);
const sameBut = (a: Status, b: Status, skip: string): boolean => JSON.stringify({ ...a, [skip]: null }) === JSON.stringify({ ...b, [skip]: null });

// The lock at `lock`, taken by an exclusive create; `where` names the folder in the refusal for a write that cannot be made there.
// One writer at a time: plan-status.js passes its `status.json.lock`, plan-time.js its plan file's lock.
export function takeLock(lock: string, where: string = path.dirname(lock)): string
{
    const start = Date.now();
    let denied = 0;
    for (;;)
    {
        try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return lock; }
        catch (e)
        {
            const code = codeOf(e);
            if (!HELD_CODES.has(code)) throw new Refusal(4, `cannot write in ${where}: ${code || e}`);
            let age: number | null = null;
            try { age = Date.now() - fs.statSync(lock).mtimeMs; }
            catch
            {
                // No lock on disk: EEXIST means it was just let go, so the create runs again; EPERM or EBUSY twice
                // with no lock is the folder refusing the write (a deny-write ACL, an immutable folder) - exit 4.
                if (code !== 'EEXIST' && ++denied >= 2) throw new Refusal(4, `cannot write in ${where}: ${code}`);
            }
            if (age !== null && age > LOCK_STALE_MS)
            {
                removeQuiet(lock);
                if (!fs.existsSync(lock)) continue;   // one that cannot go is waited on, then refused
            }
            if (Date.now() - start >= LOCK_WAIT_MS) throw new Refusal(4, `${path.basename(lock)} is held - run the call again`);
            if (age !== null || code !== 'EEXIST') sleep(LOCK_RETRY_MS);
        }
    }
}

export const NOT_SCHEMA = (detail: string): string => `status.json is not a schema 1 status file: ${detail} - the user's to repair (the docs hook refuses a model's edit): ask them to fix the file, or to delete it and run sync (it rebuilds the tasks at todo)`;

// The plan document's `## Time` section after a status write, under the status lock. `before` is the status as the call found it
// (null when the call made the file). Returns [] or one `!!` line, and never throws: a document the engine cannot write is
// left as it is and the status write stands.
function writeTimeSection(plan: PlanRef, before: Status | null, after: Status, at: string): string[]
{
    if (!after.tasks.some((t) => t.startedAt !== null)) return [];
    const warn = (why: string): string[] => [notWritten(plan.id, why)];
    try
    {
        try
        {
            if (fs.lstatSync(plan.md).isSymbolicLink()) return warn('a symbolic link');
        }
        catch (e)
        {
            const code = codeOf(e);
            return warn(code === 'ENOENT' ? 'missing' : `cannot read (${code || e})`);
        }
        try { fs.accessSync(plan.md, fs.constants.W_OK); }
        catch { return warn('read-only'); }
        let old: string;
        try { old = fs.readFileSync(plan.md, 'utf8'); }
        catch (e) { return warn(`cannot read (${codeOf(e) || e})`); }
        const spliced = spliceSection(old, timeSection(after, at, [...sectionChanges(old), ...changeLines(before, after, at)]));
        if (!spliced.ok) return warn(spliced.why);
        if (spliced.text === old) return [];
        try { writeWhole(plan.md, spliced.text); }
        catch (e) { return warn(`cannot write (${codeOf(e) || e})`); }
        return [];
    }
    catch (e) { return warn(`cannot write (${codeOf(e) || e})`); }
}

// Steps 3 to 10 of the order of checks: the lock, the read, the common rules, the verb's change on a copy, the write.
// change(status, ctx) returns { refused } or { lines } (a list, or a function of the status); ctx.created is true
// when sync made the file.
export function mutate(plan: PlanRef, verb: string, change: (status: Status, ctx: Ctx) => Change, ctx: Ctx): Done
{
    const refuse = (why: string): never => { throw new Refusal(2, `${verb} refused: ${why}`); };
    if (!fs.existsSync(plan.dir))
    {
        if (verb === 'sync' || verb === 'approve') refuse(`no ${plan.id}.md in the plan folder`);
        throw new Refusal(2, 'no status yet - run sync');
    }
    const lock = takeLock(path.join(plan.dir, 'status.json.lock'), plan.rel);
    try
    {
        const read = readStatus(plan.dir);
        let before: Status | null = null;
        let status: Status;
        if (read.ok) { before = read.status; status = structuredClone(read.status); }
        else if (read.why === 'absent')
        {
            if (!ctx.createIfAbsent) throw new Refusal(2, 'no status yet - run sync');
            status = emptyStatus(plan.id, ctx.at);
        }
        else throw new Refusal(3, NOT_SCHEMA(read.detail));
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
            return { code: 0, out: [`plan-status: ${verb} - nothing to change - plan ${plan.id} (${plan.rel})`, ...linesOf(before), `Resume: ${resumeText(before)}`] };
        after.updatedAt = ctx.at;
        const problems = validate(after);
        if (problems.length) throw new Refusal(4, `the result is not a valid status file: ${problems[0]}`);
        const text = `${JSON.stringify(after, null, 2)}\n`;
        // readStatus refuses a file over 1 MB, so writing one would leave a file no verb can read: the last good one stays.
        if (Buffer.byteLength(text) > MAX_BYTES) refuse('status.json would pass 1 MB - complete this plan and start a new one for the rest');
        try { writeWhole(path.join(plan.dir, 'status.json'), text); }
        catch (e) { throw new Refusal(4, `cannot write in ${plan.rel}: ${codeOf(e) || e}`); }
        const timeLines = writeTimeSection(plan, before, after, ctx.at);
        return { code: 0, out: [`plan-status: ${verb} ok - plan ${plan.id} (${plan.rel})`, ...linesOf(after), ...timeLines, `Resume: ${resumeText(after)}`] };
    }
    finally { removeQuiet(lock); }
}

// ---- the verbs ----

// R4: a value longer than its cap keeps its first cap - 3 characters and ends in '...'.
export const cut = (value: string, cap: number): string => (value.length > cap ? `${value.slice(0, cap - 3)}...` : value);
// The labelled values a verb reads from stdin, each cut at its cap; a label met with an empty value is missing.
export function labelled<K extends string>(stdin: string, caps: Record<K, number>): Partial<Record<K, string>>
{
    const got = parseStdin(stdin, Object.keys(caps));
    return Object.fromEntries(Object.entries(got).filter(([, v]) => v !== '').map(([k, v]) => [k, cut(v, caps[k as K])])) as Partial<Record<K, string>>;
}
export const usage: (line: string) => never = (line) => { throw new Refusal(2, line); };

// Sync's Markdown read and merge, shared with approve; a refusal text or null.
export function syncFromMarkdown(plan: PlanRef, status: Status, at: string): string | null
{
    if (fs.existsSync(path.join(path.dirname(plan.dir), `${plan.id}.md`))) return `a flat ${plan.id}.md holds this id`;
    let md: string;
    try { md = fs.readFileSync(plan.md, 'utf8'); }
    catch { return `no ${plan.id}.md in the plan folder`; }
    return syncTasks(status, parseCards(md), at);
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
