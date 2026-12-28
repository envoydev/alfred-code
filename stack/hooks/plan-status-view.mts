// The verbs that only read: show and resume, page, check and list. No lock and no write; plan-status-store.mts reads the disk.
import path from 'node:path';
import { Refusal, fold, needPlan } from './plan-status-call.mts';
import {
    CARD_RE, DOCUMENT_EXTENSION_RE, EXIT_NOT_STATUS_FILE, EXIT_OK, EXIT_REFUSED, HEADER_NOTE_ROOM, RESUME_MAX_CHARS, SECTION_RE, TASKS_HEADING,
} from './plan-status-constants.mts';
import * as layout from './layout.mts';
import type { Ctx, Done, FolderPlan, PlanRef, Read, Status, Task } from './plan-status-model.mts';
import { counts, fileRel, outsideFences, relOf, resumeText, tasksLine } from './plan-status-plan.mts';
import { notSchema, validate } from './plan-status-shape.mts';
import { exists, isFile, modifiedAt, readStatus, statusFileOf, textOf } from './plan-status-store.mts';
import { takenMinutes } from './plan-status-time.mts';
import { approvedLine } from './plan-status-verbs.mts';

// The plan's status for a reading verb: { status } or a finished answer (no folder, no status yet, garbage).
function readFor(plan: PlanRef, verb: string): Read
{
    if (!exists(plan.dir)) throw new Refusal(EXIT_REFUSED, `no plan folder at ${plan.rel}`);
    const read = readStatus(plan.dir);
    if (read.ok) return { status: read.status };
    if (read.why === 'absent') return { answer: { code: EXIT_OK, out: [`plan-status: ${verb} - no status yet - run sync - plan ${plan.id} (${plan.rel})`] } };
    throw new Refusal(EXIT_NOT_STATUS_FILE, notSchema(read.detail));
}

function statusLines(st: Status): string[]
{
    const out: string[] = [];
    if (st.gate) out.push(`Gated: ${fold(st.gate.verdict)}`);
    if (st.approvedAt) out.push(approvedLine(st));
    if (st.conformance) out.push(`Conformance: ${fold(st.conformance.verdict)}`);
    if (st.completedAt) out.push(`Completed: ${st.completedAt}`);
    out.push(`Resume: ${resumeText(st)}`, tasksLine(st));
    return out;
}

// A labelled value, its later lines indented with it.
const field = (label: string, text: unknown): string[] => `  ${label}: ${String(text)}`.split('\n').map((l, i) => (i ? `  ${l}` : l));
const section = (title: string, body: string[]): string[] => [`## ${title}`, ...(body.length ? body : ['none']), ''];
// An added task's card as `### Task <id> - <title>`, then the card's text below its own first line.
const addedCard = (t: Task): string[] => [`### Task ${t.id} - ${t.title}`, ...(t.card ?? '').split('\n').slice(1)];

function fullLines(st: Status): string[]
{
    const tasks = st.tasks.flatMap((t) =>
    {
        const parts: string[] = [];
        if (t.estimateMin !== null) parts.push(`${t.estimateMin}m estimated`);
        if (t.status === 'done' && t.startedAt && t.doneAt) parts.push(`${takenMinutes(t.startedAt, t.doneAt)}m taken`);
        const head = `${t.id} ${t.status} - ${t.title}${parts.length ? ` - ${parts.join(', ')}` : ''}`;
        const extra = t.status === 'done' && t.result !== null ? field('result', t.result)
            : t.status === 'blocked' && t.needs !== null ? field('needs', t.needs)
                : t.status !== 'done' && t.status !== 'blocked' && t.why !== null ? field('why', t.why) : [];
        return [head, ...extra];
    });
    const entry = (e: Record<string, unknown> & { at: string; task: string | null }, labels: string[]): string[] => [`- ${e.task ? `task ${e.task}` : 'plan'} (${e.at})`,
        ...labels.flatMap((l) => (e[l] === null || e[l] === undefined ? [] : field(l, l === 'asked' ? `"${e[l]}"` : e[l])))];
    return [
        ...section('Tasks', tasks),
        ...section('Decisions', st.decisions.flatMap((e) => entry(e, ['choice', 'precedent']))),
        ...section('Deviations', st.deviations.flatMap((e) => entry(e, ['what', 'why', 'asked']))),
        ...section('Dropped', st.dropped.map((d) => `- ${d.id} - ${d.title}${d.why ? ` - ${fold(d.why)}` : ''}`)),
        ...section('Added cards', st.tasks.filter((t) => t.card !== null).flatMap(addedCard)),
    ];
}

export function verbShow(plan: PlanRef, ctx: Ctx): Done
{
    const r = readFor(plan, 'show');
    if (r.answer) return r.answer;
    const out = [`plan-status: show ok - plan ${plan.id} (${plan.rel})`, ...statusLines(r.status)];
    if (ctx.flags.full) out.push('', ...fullLines(r.status));
    return { code: EXIT_OK, out };
}

// Which lines are `##` or `###` headings outside a fenced block, so a quoted heading is never read as one.
function headingAt(lines: string[]): boolean[]
{
    const outside = outsideFences(lines);
    return lines.map((line, i) => outside[i] === true && SECTION_RE.test(line));
}

export function verbResume(plan: PlanRef): Done
{
    const r = readFor(plan, 'resume');
    if (r.answer) return r.answer;
    const st = r.status;
    const out = [`plan-status: resume ok - plan ${plan.id} (${plan.rel})`, ...statusLines(st), ''];
    const lines = textOf(plan.md)?.replace(/\r\n?/g, '\n').split('\n') ?? null;
    if (lines === null) out.push(`!! ${plan.id}.md is missing`);
    const heading = lines ? headingAt(lines) : [];
    let header: string[] = [];
    if (lines)
    {
        let end = lines.findIndex((l, i) => heading[i] && l.trimEnd() === TASKS_HEADING);
        if (end < 0) end = lines.findIndex((l, i) => heading[i] && CARD_RE.test(l));
        header = lines.slice(0, end < 0 ? lines.length : end);
    }
    // each open card; `fromMd` cards can be named for a Read, an added card lives only in the status file
    const cards: { fromMd: boolean; lines: string[] }[] = [];
    for (const t of st.tasks.filter((x) => x.status !== 'done'))
    {
        const at = lines ? lines.findIndex((l, i) => heading[i] && l.startsWith(`### Task ${t.id} - `)) : -1;
        if (lines && at >= 0)
        {
            let end = lines.findIndex((_, i) => i > at && heading[i]);
            if (end < 0) end = lines.length;
            cards.push({ fromMd: true, lines: lines.slice(at, end) });
        }
        else if (t.card !== null) cards.push({ fromMd: false, lines: addedCard(t) });
        else cards.push({ fromMd: false, lines: [`### Task ${t.id} - ${t.title}`, '(no card in the plan)'] });
    }
    const chars = (rows: string[]): number => rows.reduce((n, l) => n + l.length + 1, 0);
    const md = `${plan.rel}${plan.id}.md`;
    const big = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const cardLines = () => cards.flatMap((c) => c.lines);
    const over = (extra = 0): boolean => chars(out) + chars(header) + chars(cardLines()) + extra > RESUME_MAX_CHARS;
    const nameHeader = (): void => { header = [`Plan: ${md} - its header is ${big(chars(header))} characters, past what one shell result shows whole: Read the file.`, '']; };
    let cardNote: string[] = [];
    if (over())
    {
        // name the part that does not fit: the header when the cards fit without it, else the cards (then the header too, if still over)
        const cardsFit = chars(out) + chars(cardLines()) + HEADER_NOTE_ROOM <= RESUME_MAX_CHARS;
        if (cardsFit) nameHeader();
        else
        {
            const size = chars(cards.filter((c) => c.fromMd).flatMap((c) => c.lines));
            for (const c of cards) if (c.fromMd) c.lines = [c.lines[0] ?? '', ''];
            cardNote = ['', `Cards: the open cards above are ${big(size)} characters, past what one shell result shows whole: Read them in ${md}.`];
            if (over(chars(cardNote))) nameHeader();
        }
    }
    out.push(...header, ...cardLines(), ...cardNote);
    return { code: EXIT_OK, out };
}

// ---- page: is the plan's explanation page due (the switch, then two mtimes; no lock, no write) ----

const notPlan = (ref: string): Refusal => new Refusal(EXIT_REFUSED, `page - not a plan: '${ref}' - a plan is <plans>/<id>/<id>.md or <plans>/<id>.md`);

// The plan Markdown and the page beside it, from a ref: a bare id, a path to the folder or to either Markdown file.
function pageFiles(ctx: Ctx, ref: string): { md: string; page: string }
{
    const text = ref.replace(/\\/g, '/');
    const plansDir = layout.planDirs(ctx.root, ctx.env)[0] ?? '';
    if (!text.includes('/'))
    {
        if (DOCUMENT_EXTENSION_RE.test(text)) throw new Refusal(EXIT_REFUSED, 'page - a plan id carries no .md');
        if (!layout.planFolderId(text)) throw notPlan(ref);
        const folderMd = path.join(plansDir, text, `${text}.md`);
        if (isFile(folderMd)) return { md: folderMd, page: path.join(plansDir, text, `${text}.page.html`) };
        // PF1 flat plan - until 4.0.0: a single-file plan's page sits beside it
        const flatMd = path.join(plansDir, `${text}.md`);
        if (isFile(flatMd)) return { md: flatMd, page: path.join(plansDir, `${text}.page.html`) };
        throw notPlan(ref);
    }
    const found = layout.planOf(path.resolve(ctx.cwd, text));
    if (!found) throw notPlan(ref);
    if (!isFile(found.md)) throw new Refusal(EXIT_REFUSED, `page - no plan file at ${fileRel(ctx.root, found.md)}`);
    const base = found.shape === 'folder' ? found.dir : path.dirname(found.md);
    return { md: found.md, page: path.join(base, `${found.id}.page.html`) };
}

export function verbPage(ctx: Ctx): Done
{
    if (!layout.planPageOn(ctx.env)) return { code: EXIT_OK, out: ['Plan page: off (ALFRED_CODE_PLAN_PAGE=0)'] };
    const { md, page } = pageFiles(ctx, String(ctx.flags.plan));
    const where = fileRel(ctx.root, page);
    let pageAt: number | null = null;
    try { if (isFile(page)) pageAt = modifiedAt(page); } catch { /* no page yet: due */ }
    if (pageAt !== null && pageAt >= modifiedAt(md)) return { code: EXIT_OK, out: [`Plan page: current - ${where}`] };
    return { code: EXIT_OK, out: [`Plan page: due - write ${where} with habits-explain-topic's plan track, then put the approval ask`] };
}

// ---- check and list ----

const isFolder = (p: { shape: string }): p is FolderPlan => p.shape === 'folder';

// Every problem of one plan's status.json: [] when it has none, null when it is absent.
function problemsOf(dir: string): string[] | null
{
    const read = readStatus(dir);
    if (read.ok) return [];
    if (read.why === 'absent') return null;
    if (read.why === 'unreadable') return [`status.json unreadable - ${read.detail}`];
    try { return validate(JSON.parse(textOf(statusFileOf(dir)) ?? '')); }
    catch { return [read.detail]; }
}

export function verbCheck(ctx: Ctx): Done
{
    const found: string[] = [];
    let checked = 0;
    let head: string;
    if (ctx.flags.all)
    {
        for (const p of layout.planFiles(ctx.root, ctx.env).filter(isFolder))
        {
            const problems = problemsOf(p.dir);
            if (problems === null) continue;
            checked++;
            for (const pr of problems) found.push(`!! ${p.id}: ${pr}`);
        }
        head = `plan-status: check ok - ${checked} checked`;
    }
    else
    {
        const plan = needPlan(ctx);
        const problems = problemsOf(plan.dir);
        if (problems === null) return { code: EXIT_OK, out: [`plan-status: check - no status yet - run sync - plan ${plan.id} (${plan.rel})`] };
        for (const pr of problems) found.push(`!! ${plan.id}: ${pr}`);
        head = `plan-status: check ok - plan ${plan.id} (${plan.rel})`;
    }
    if (!found.length) return { code: EXIT_OK, out: [head] };
    return { code: EXIT_NOT_STATUS_FILE, out: found, err: `plan-status: check found ${found.length} problem${found.length === 1 ? '' : 's'}` };
}

function stampOf(status: Status): string
{
    if (status.completedAt) return `completed ${status.completedAt}`;
    if (status.reopenedAt) return `reopened ${status.reopenedAt}`;
    if (status.approvedAt) return `approved ${status.approvedAt}`;
    return 'not approved';
}

export function verbList(ctx: Ctx): Done
{
    const plans = layout.planFiles(ctx.root, ctx.env);
    const folders = plans.filter(isFolder).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // PF1 flat plan - until 4.0.0: list counts the single-file plans beside the folders
    const flat = plans.length - folders.length;
    const out = ['plan-status: list ok'];
    for (const p of folders)
    {
        const read = readStatus(p.dir);
        const state = read.ok ? `${stampOf(read.status)} - ${counts(read.status).done} of ${counts(read.status).total} done - ${read.status.resume.next ? `next task ${read.status.resume.next}` : 'no task left'}`
            : read.why === 'absent' ? 'not synced' : 'unreadable';
        out.push(`${p.id} - ${state} (${relOf(ctx.root, p.dir)})`);
    }
    if (flat) out.push(`flat: ${flat}`);
    if (!folders.length && !flat) out.push('no plan');
    return { code: EXIT_OK, out };
}
