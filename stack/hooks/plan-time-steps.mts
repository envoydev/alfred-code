// The pure part of plan-time.js: a superpowers plan's task headings, the kit's plan file, the flags of a call and the Status
// the `## Time` section is built from (`plan-status-time.mts` builds it - no rule of the section is written twice here).
// No file system, clock or process: `plan-time-command.mts` reads, writes and stamps.
import { newTask, outsideFences } from './plan-status-plan.mts';
import type { Status, Task } from './plan-status-model.mts';
import { emptyStatus } from './plan-status-store.mts';
import { TIME_HEADING, TIME_RULE, WAITED_MARK } from './plan-status-time.mts';
import {
    ADD_ARG, BAD_STEP_ID, CONTROL_CHARS, CREATED_KIND, CREATED_SOURCE, DATE_PREFIX, DOCUMENT_EXTENSION, ENGINE_COMMAND, ESTIMATE_ARG, MAX_ESTIMATE_MIN,
    MIN_ESTIMATE_MIN, PLAN_FILE_VERSION, STEP_FLAGS, STEP_ID, STEP_PREFIX, STEP_STATES, SUPERPOWERS_CARD, TITLE_LINE, USAGE, VALUE_FLAGS, WHY_NO_HEADING,
} from './plan-time-constants.mts';
import type { Applied, Call, Checked, Created, Flag, Parsed, PlanFile, PlanStep, StepFlag } from './plan-time-types.mts';

const LINE_BREAK = /\r?\n/;
const CELL_BAR = /(?<!\\)\|/;
const TOTAL_LABEL = 'Total';
const RANGE_WORDS = `minutes must be a whole number from ${MIN_ESTIMATE_MIN} to ${MAX_ESTIMATE_MIN}`;
const inRange = (min: number): boolean => Number.isInteger(min) && min >= MIN_ESTIMATE_MIN && min <= MAX_ESTIMATE_MIN;
const isStepFlag = (name: string): name is StepFlag['kind'] => (STEP_FLAGS as readonly string[]).includes(name);

// The task headings outside fences, in order: id `T<n>`, the heading's own text as the title.
export function stepsFromHeadings(text: string): { id: string; title: string }[]
{
    const lines = text.split(LINE_BREAK);
    const outside = outsideFences(lines);
    const steps: { id: string; title: string }[] = [];
    lines.forEach((line, i) =>
    {
        const found = outside[i] === true ? SUPERPOWERS_CARD.exec(line) : null;
        if (found) steps.push({ id: `${STEP_PREFIX}${found[1] ?? ''}`, title: (found[2] ?? '').trim() });
    });
    return steps;
}

// The plan's first `# ` title outside fences, else the slug.
export function titleOf(text: string, slug: string): string
{
    const lines = text.split(LINE_BREAK);
    const outside = outsideFences(lines);
    const at = lines.findIndex((line, i) => outside[i] === true && TITLE_LINE.test(line));
    return at < 0 ? slug : (TITLE_LINE.exec(lines[at] ?? '')?.[1] ?? slug).trim();
}

// The slug of a plan document: its name without a leading `YYYY-MM-DD-` and its extension (a name that is only a date stays whole).
export function slugOf(name: string): string
{
    const bare = name.endsWith(DOCUMENT_EXTENSION) ? name.slice(0, -DOCUMENT_EXTENSION.length) : name;
    const slug = bare.replace(DATE_PREFIX, '');
    return slug === '' ? bare : slug;
}

// The plan file of a first call: every step pending, its estimate from `estimates`, `changes` starting with `created`.
export function createPlan(text: string, slug: string, estimates: Map<string, number>, at: string): Created
{
    const found = stepsFromHeadings(text);
    if (found.length === 0) return { refused: WHY_NO_HEADING };
    const ids = found.map((s) => s.id);
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice !== undefined) return { refused: `two headings carry ${twice}` };
    const unknown = [...estimates.keys()].filter((id) => !ids.includes(id));
    if (unknown.length > 0) return { refused: `--estimate names ${unknown.join(', ')}, which ${unknown.length === 1 ? 'is' : 'are'} not in the plan` };
    const missing = ids.filter((id) => !estimates.has(id));
    if (missing.length > 0) return { refused: `the first call needs --estimate T<n>=<min> for each task; missing: ${missing.join(', ')}` };
    return { plan: {
        version: PLAN_FILE_VERSION, slug, title: titleOf(text, slug), updatedAt: at,
        steps: found.map((s) => ({ id: s.id, title: s.title, status: 'pending', estimateMin: estimates.get(s.id) ?? 0 })),
        changes: [{ at, kind: CREATED_KIND, source: CREATED_SOURCE }],
    } };
}

// A plan file read from disk: an object with a steps array whose steps the table can hold, or the reason it is no plan file.
export function checkPlanFile(value: unknown): Checked
{
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return { why: 'it is not an object' };
    const steps: unknown = (value as { steps?: unknown }).steps;
    if (!Array.isArray(steps)) return { why: 'it has no steps array' };
    const seen = new Set<string>();
    for (const step of steps as unknown[])
    {
        const s = (typeof step === 'object' && step !== null ? step : {}) as Record<string, unknown>;
        if (typeof s.id !== 'string' || s.id === '' || s.id === TOTAL_LABEL || BAD_STEP_ID.test(s.id)) return { why: 'a step has no usable id' };
        if (seen.has(s.id)) return { why: `${s.id} twice` };
        seen.add(s.id);
        if (typeof s.title !== 'string') return { why: `step ${s.id} has no title` };
        if (!STEP_STATES.some((state) => state === s.status)) return { why: `step ${s.id} has no known status` };
        if (typeof s.estimateMin !== 'number' || !inRange(s.estimateMin)) return { why: `step ${s.id} has no usable estimateMin` };
    }
    return { plan: value as PlanFile };
}

// The arguments of one call. Each flag keeps its place, since flags apply in the order given.
export function parseCall(argv: string[]): Parsed
{
    const flags: Flag[] = [];
    const plans: string[] = [];
    let now: string | null = null;
    for (let i = 0; i < argv.length; i++)
    {
        const arg = argv[i] ?? '';
        if (!arg.startsWith('--')) { plans.push(arg); continue; }
        const joined = arg.indexOf('=');
        const name = joined < 0 ? arg.slice(2) : arg.slice(2, joined);
        if (!VALUE_FLAGS.includes(name)) return { refused: `unknown flag ${arg} - usage: ${USAGE}` };
        const value = joined < 0 ? argv[++i] : arg.slice(joined + 1);
        if (value === undefined || value === '' || value.startsWith('--')) return { refused: `--${name} needs a value` };
        if (name === 'now')
        {
            if (Number.isNaN(Date.parse(value))) return { refused: `--now is not a time: ${value}` };
            now = value;
        }
        else if (isStepFlag(name))
        {
            if (!STEP_ID.test(value)) return { refused: `--${name} takes a step id T<n>, not '${value}'` };
            flags.push({ kind: name, id: value });
        }
        else if (name === 'estimate')
        {
            const found = ESTIMATE_ARG.exec(value);
            if (!found) return { refused: `--estimate takes T<n>=<minutes>, not '${value}'` };
            const min = Number(found[2]);
            if (!inRange(min)) return { refused: `--estimate ${value}: ${RANGE_WORDS}` };
            flags.push({ kind: 'estimate', id: found[1] ?? '', min });
        }
        else
        {
            const found = ADD_ARG.exec(value);
            if (!found) return { refused: `--add takes '<title>=<minutes>', not '${value}'` };
            const title = (found[1] ?? '').trim();
            const min = Number(found[2]);
            if (CONTROL_CHARS.test(title)) return { refused: '--add title has a control character' };
            if (!inRange(min)) return { refused: `--add '${value}': ${RANGE_WORDS}` };
            flags.push({ kind: 'add', title, min });
        }
    }
    if (plans.length === 0) return { refused: `no plan given - usage: ${USAGE}` };
    if (plans.length > 1) return { refused: `one plan at a time, not ${plans.length} - usage: ${USAGE}` };
    const call: Call = { plan: plans[0] ?? '', flags, now };
    return { call };
}

const NEEDS: Record<StepFlag['kind'] | 'estimate', string> = { start: 'pending', done: 'in_progress', skip: 'pending or in_progress', waited: 'in_progress or done', estimate: 'pending' };
const FITS: Record<keyof typeof NEEDS, (step: PlanStep) => boolean> = {
    start: (s) => s.status === 'pending',
    done: (s) => s.status === 'in_progress',
    skip: (s) => s.status === 'pending' || s.status === 'in_progress',
    waited: (s) => s.status === 'in_progress' || s.status === 'done',
    estimate: (s) => s.status === 'pending',
};

// The flags applied in order to a copy of the plan, each refused where it does not fit its step. `at` stamps what the clock stamps.
export function applyFlags(plan: PlanFile, flags: Flag[], at: string): Applied
{
    const next = structuredClone(plan);
    let moved = false;
    for (const flag of flags)
    {
        if (flag.kind === 'add')
        {
            const last = Math.max(0, ...next.steps.map((s) => (STEP_ID.test(s.id) ? Number(s.id.slice(STEP_PREFIX.length)) : 0)));
            next.steps.push({ id: `${STEP_PREFIX}${last + 1}`, title: flag.title, status: 'pending', estimateMin: flag.min });
            moved = true;
            continue;
        }
        const step = next.steps.find((s) => s.id === flag.id);
        if (step === undefined) return { refused: `--${flag.kind} ${flag.id}: unknown step ${flag.id}` };
        if (!FITS[flag.kind](step)) return { refused: `--${flag.kind} ${flag.id}: ${flag.id} is ${step.status}; it must be ${NEEDS[flag.kind]}` };
        if (flag.kind === 'waited') continue;
        if (flag.kind === 'start') { step.status = 'in_progress'; step.startedAt = at; }
        else if (flag.kind === 'done') { step.status = 'done'; step.doneAt = at; }
        else if (flag.kind === 'skip') step.status = 'skipped';
        else if (flag.kind === 'estimate') step.estimateMin = flag.min;
        moved = true;
    }
    if (moved) next.updatedAt = at;
    return { plan: next };
}

// The Status the section is built from: a step not skipped is a task, a skipped one a dropped task.
export function statusOf(plan: PlanFile, waited: Set<string>, at: string): Status
{
    const status = emptyStatus(typeof plan.title === 'string' ? plan.title : plan.slug, at);
    const tasks: Task[] = [];
    for (const step of plan.steps)
    {
        if (step.status === 'skipped') { status.dropped.push({ id: step.id, title: step.title, at, why: null }); continue; }
        tasks.push({ ...newTask(step.id, step.title, step.estimateMin), status: step.status === 'pending' ? 'todo' : step.status,
            startedAt: step.startedAt ?? null, doneAt: step.doneAt ?? null, waited: waited.has(step.id) });
    }
    status.tasks = tasks;
    return status;
}

// The ids whose row in the document's one Time section carries `(waited)`; a row outside the section or in a fence counts for none.
export function waitedIds(sectionText: string): Set<string>
{
    const lines = sectionText.split(LINE_BREAK);
    const outside = outsideFences(lines);
    const from = lines.findIndex((l, i) => outside[i] === true && l.trimEnd() === TIME_HEADING);
    const ids = new Set<string>();
    if (from < 0) return ids;
    for (let i = from + 1; i < lines.length; i++)
    {
        const line = (lines[i] ?? '').trimEnd();
        if (outside[i] !== true) continue;
        if (line === TIME_RULE) break;
        const cells = line.startsWith('|') ? line.split(CELL_BAR).slice(1, -1).map((c) => c.trim()) : [];
        const id = (cells[0] ?? '').split(' ')[0] ?? '';
        if (cells.length === 5 && id !== TOTAL_LABEL && (cells[2] ?? '').endsWith(WAITED_MARK)) ids.add(id);
    }
    return ids;
}

// One line of the answer for a flag.
export function flagLine(flag: Flag): string
{
    const what = flag.kind === 'add' ? `add '${flag.title}' (${flag.min}m)` : flag.kind === 'estimate' ? `estimate ${flag.id}=${flag.min}m` : `${flag.kind} ${flag.id}`;
    return `plan-time: ${what}`;
}

// The repair line of a call whose document write failed after the plan file was written.
export const repairLine = (why: string, plan: string): string =>
    `the Time section was not written (${why}); the plan file holds the new state; fix the section, then run: ${ENGINE_COMMAND} ${plan}`;
