import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import { RESUME_MAX_CHARS } from './plan-status-model.mts';
import type { Ctx, Done, PlanRef, Status, Task } from './plan-status-model.mts';
import { CARD_RE, Refusal, VERBS, counts, fileRel, fold, outsideFences, relOf, resumeText, tasksLine } from './plan-status-plan.mts';
import { readStatus, validate } from './plan-status-store.mts';
import { NOT_SCHEMA } from './plan-status-mutate.mts';
import { approvedLine, minutesBetween } from './plan-status-verbs.mts';


// ---- the reading verbs (no lock, no write) ----

// The plan's status for a reading verb: { status } or a finished answer (no folder, no status yet, garbage).
type Read = { status: Status; answer?: undefined } | { answer: Done; status?: undefined };
function readFor(plan: PlanRef, verb: string): Read
{
    if (!fs.existsSync(plan.dir)) throw new Refusal(2, `no plan folder at ${plan.rel}`);
    const read = readStatus(plan.dir);
    if (read.ok) return { status: read.status };
    if (read.why === 'absent') return { answer: { code: 0, out: [`plan-status: ${verb} - no status yet - run sync - plan ${plan.id} (${plan.rel})`] } };
    throw new Refusal(3, NOT_SCHEMA(read.detail));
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
        if (t.status === 'done' && t.startedAt && t.doneAt) parts.push(`${minutesBetween(t.startedAt, t.doneAt)}m taken`);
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
    return { code: 0, out };
}

// Which lines are `##` or `###` headings outside a fenced block, so a quoted heading is never read as one.
function headingAt(lines: string[]): boolean[]
{
    const outside = outsideFences(lines);
    return lines.map((line, i) => outside[i] === true && /^#{2,3} /.test(line));
}

export function verbResume(plan: PlanRef, ctx: Ctx): Done
{
    const r = readFor(plan, 'resume');
    if (r.answer) return r.answer;
    const st = r.status;
    const out = [`plan-status: resume ok - plan ${plan.id} (${plan.rel})`, ...statusLines(st), ''];
    let lines: string[] | null = null;
    try { lines = fs.readFileSync(plan.md, 'utf8').replace(/\r\n?/g, '\n').split('\n'); }
    catch { out.push(`!! ${plan.id}.md is missing`); }
    const heading = lines ? headingAt(lines) : [];
    let header: string[] = [];
    if (lines)
    {
        let end = lines.findIndex((l, i) => heading[i] && /^## Tasks\s*$/.test(l));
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
            let end = lines.findIndex((l, i) => i > at && heading[i]);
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
        const cardsFit = chars(out) + chars(cardLines()) + 200 <= RESUME_MAX_CHARS;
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
    return { code: 0, out };
}

// ---- page: is the plan's explanation page due (the switch, then two mtimes; no lock, no write) ----

const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const notPlan = (ref: string): Refusal => new Refusal(2, `page - not a plan: '${ref}' - a plan is <plans>/<id>/<id>.md or <plans>/<id>.md`);

// The plan Markdown and the page beside it, from a ref: a bare id, a path to the folder or to either Markdown file.
function pageFiles(ctx: Ctx, ref: string): { md: string; page: string }
{
    const text = ref.replace(/\\/g, '/');
    const plansDir = layout.planDirs(ctx.root, ctx.env)[0] ?? '';
    if (!text.includes('/'))
    {
        if (/\.md$/i.test(text)) throw new Refusal(2, 'page - a plan id carries no .md');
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
    if (!isFile(found.md)) throw new Refusal(2, `page - no plan file at ${fileRel(ctx.root, found.md)}`);
    const base = found.shape === 'folder' ? found.dir : path.dirname(found.md);
    return { md: found.md, page: path.join(base, `${found.id}.page.html`) };
}

export function verbPage(ctx: Ctx): Done
{
    if (!layout.planPageOn(ctx.env)) return { code: 0, out: ['Plan page: off (ALFRED_CODE_PLAN_PAGE=0)'] };
    const { md, page } = pageFiles(ctx, String(ctx.flags.plan));
    const where = fileRel(ctx.root, page);
    let pageAt: number | null = null;
    try { if (isFile(page)) pageAt = fs.statSync(page).mtimeMs; } catch { /* no page yet: due */ }
    if (pageAt !== null && pageAt >= fs.statSync(md).mtimeMs) return { code: 0, out: [`Plan page: current - ${where}`] };
    return { code: 0, out: [`Plan page: due - write ${where} with habits-explain-topic's plan track, then put the approval ask`] };
}

// ---- parseCall: a plan-status call in a shell command's text (the hooks' one reader of the call) ----

const CALL_RE = /(?:^|[\s;&|(])node\s+(?:"([^"\n]*plan-status\.js)"|'([^'\n]*plan-status\.js)'|([^\s'";&|()<>]*plan-status\.js))(?=\s|$)/;
// The words of a command line up to its first |, ;, &, < or > outside quotes, each with its quotes removed.
function wordsOf(text: string): string[]
{
    const words: string[] = [];
    let word: string | null = null;
    let quote: string | null = null;
    for (const ch of text)
    {
        if (quote) { if (ch === quote) quote = null; else word = (word === null ? '' : word) + ch; continue; }
        if (ch === '"' || ch === "'") { quote = ch; word = word === null ? '' : word; continue; }
        if (ch === '\n' || '|;&<>'.includes(ch)) break;
        if (/\s/.test(ch)) { if (word !== null) words.push(word); word = null; continue; }
        word = (word === null ? '' : word) + ch;
    }
    if (word !== null) words.push(word);
    return words;
}

// A line carried on to the next: Bash's backslash, PowerShell's backtick after a blank.
const LINE_JOIN_RE = /(?:\\|(?<=[ \t])`)\r?\n/g;

export function parseCall(command: unknown): { verb: string; plan: string | null; task: string | null } | null
{
    if (typeof command !== 'string' || !command) return null;
    const text = command.replace(LINE_JOIN_RE, '');
    const m = CALL_RE.exec(text);
    if (!m) return null;
    const words = wordsOf(text.slice(m.index + m[0].length));
    const verb = words[0];
    if (verb === undefined || ![...VERBS.write, ...VERBS.read].includes(verb)) return null;
    const valueOf = (flag: string): string | null =>
    {
        const i = words.findIndex((w) => w === flag || w.startsWith(`${flag}=`));
        if (i < 0) return null;
        return (words[i] === flag ? words[i + 1] : words[i]?.slice(flag.length + 1)) ?? null;
    };
    const plan = valueOf('--plan');
    if (plan !== null && /[$`]/.test(plan)) return null;
    const namesNone = verb === 'list' || (verb === 'check' && words.includes('--all'));
    if (!namesNone && plan === null) return null;
    return { verb, plan, task: valueOf('--task') };
}

// A plan folder as layout.planFiles lists it; a flat plan has no dir.
interface FolderPlan { id: string; shape: 'folder'; md: string; dir: string; mtimeMs: number }
const isFolder = (p: { shape: string }): p is FolderPlan => p.shape === 'folder';

// Every problem of one plan's status.json: [] when it has none, null when it is absent.
function problemsOf(dir: string): string[] | null
{
    const read = readStatus(dir);
    if (read.ok) return [];
    if (read.why === 'absent') return null;
    if (read.why === 'unreadable') return [`status.json unreadable - ${read.detail}`];
    try { return validate(JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'))); }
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
        if (problems === null) return { code: 0, out: [`plan-status: check - no status yet - run sync - plan ${plan.id} (${plan.rel})`] };
        for (const pr of problems) found.push(`!! ${plan.id}: ${pr}`);
        head = `plan-status: check ok - plan ${plan.id} (${plan.rel})`;
    }
    if (!found.length) return { code: 0, out: [head] };
    return { code: 3, out: found, err: `plan-status: check found ${found.length} problem${found.length === 1 ? '' : 's'}` };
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
    return { code: 0, out };
}

// The plan a verb that takes --plan works on: run() resolves it for each of them (TAKES lists the flag as needed).
export function needPlan(ctx: Ctx): PlanRef
{
    if (ctx.plan === undefined) throw new Refusal(2, `${ctx.verb} needs --plan <ref>`);
    return ctx.plan;
}
