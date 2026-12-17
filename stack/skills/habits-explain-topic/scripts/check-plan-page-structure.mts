// The checks that compare the page with its plan: the sections, the summary, and one step per task.
import { ATTRIBUTE, CLASS, REQUIRED_SECTIONS, SECTION, SECTION_IDS, SUMMARY_CLASSES } from './check-plan-page-constants.mts';
import { classesOf, decodeEntities } from './check-plan-page-html.mts';
import type { PageElement, PlanTask, Token } from './check-plan-page-types.mts';

// What sits inside an element, not counting the element itself.
const inside = (elements: PageElement[], outer: PageElement): PageElement[] => elements.filter((el) => el.openAt > outer.openAt && el.openAt < outer.closeAt);
const textOf = (tokens: Token[], el: PageElement): string => tokens.slice(el.openAt + 1, el.closeAt).filter((t) => t.kind === 'text').map((t) => t.text).join('');
const squash = (text: string): string => text.replace(/`/g, '').replace(/\s+/g, ' ').trim();
const firstById = (elements: PageElement[], id: string): PageElement | undefined => elements.find((el) => el.attrs.get('id') === id);

// A missing required section, then each section that sits out of place. The sections that stay in order are the
// longest rising run of SECTION_IDS positions; the rest are named against the run.
export function sectionProblems(elements: PageElement[]): string[]
{
    const out = REQUIRED_SECTIONS.filter((id) => !firstById(elements, id)).map((id) => `sections: '${id}' is missing`);
    const present = SECTION_IDS.flatMap((id, rank) => { const el = firstById(elements, id); return el ? [{ id, rank, at: el.openAt }] : []; }).sort((a, b) => a.at - b.at);
    const best = present.map(() => 1);
    const from = present.map(() => -1);
    present.forEach((item, i) => present.slice(0, i).forEach((earlier, j) =>
    {
        if (earlier.rank < item.rank && (best[j] ?? 0) + 1 > (best[i] ?? 0)) { best[i] = (best[j] ?? 0) + 1; from[i] = j; }
    }));
    let end = best.indexOf(Math.max(0, ...best));
    const kept = new Set<number>();
    for (; end >= 0; end = from[end] ?? -1) kept.add(end);
    present.forEach((item, i) =>
    {
        if (kept.has(i)) return;
        const after = present.slice(i + 1).find((other, k) => kept.has(i + 1 + k) && other.rank < item.rank);
        const before = present.slice(0, i).reverse().find((other, k) => kept.has(i - 1 - k) && other.rank > item.rank);
        if (after) out.push(`sections: '${after.id}' comes after '${item.id}'`);
        else if (before) out.push(`sections: '${item.id}' comes after '${before.id}'`);
    });
    return out;
}

export function summaryProblems(elements: PageElement[]): string[]
{
    const summary = firstById(elements, SECTION.summary);
    if (!summary) return [];
    const found = inside(elements, summary).filter((el) => el.name === 'p').flatMap(classesOf);
    return SUMMARY_CLASSES.filter((name) => !found.includes(name)).map((name) => `summary: no <p class="${name}">`);
}

export function procedureProblems(tokens: Token[], elements: PageElement[], tasks: PlanTask[]): string[]
{
    const procedure = firstById(elements, SECTION.procedure);
    if (!procedure) return [];
    const out: string[] = [];
    const steps = inside(elements, procedure).filter((el) => el.name === 'li' && classesOf(el).includes(CLASS.step));
    const known = new Set(tasks.map((task) => task.id));
    for (const task of tasks) if (!steps.some((step) => step.attrs.get(ATTRIBUTE.task) === task.id)) out.push(`procedure: task ${task.id} has no step`);
    let latest = -1;
    for (const step of steps)
    {
        const id = step.attrs.get(ATTRIBUTE.task) ?? '';
        const rank = tasks.findIndex((task) => task.id === id);
        if (!known.has(id)) { out.push(`procedure: step data-task="${id}" names no task in the plan`); continue; }
        if (rank <= latest) out.push(`procedure: the step for task ${id} is out of order`);
        latest = Math.max(latest, rank);
    }
    for (const step of steps)
    {
        const task = tasks.find((candidate) => candidate.id === step.attrs.get(ATTRIBUTE.task));
        if (task) out.push(...stepProblems(tokens, task, step, inside(elements, step)));
    }
    return out;
}

function stepProblems(tokens: Token[], task: PlanTask, step: PageElement, parts: PageElement[]): string[]
{
    const out: string[] = [];
    if (task.acceptance === null) out.push(`procedure: task ${task.id} - the plan card has no acceptance: line`);
    else
    {
        const quotes = parts.filter((el) => el.name === 'blockquote' && classesOf(el).includes(CLASS.plan) && classesOf(el).includes(CLASS.acceptance));
        if (!quotes.some((quote) => squash(decodeEntities(textOf(tokens, quote))) === squash(task.acceptance ?? ''))) out.push(`procedure: the step for task ${task.id} does not quote its acceptance: line`);
    }
    const time = parts.find((el) => el.name === 'p' && classesOf(el).includes(CLASS.time));
    const shown = time?.attrs.get(ATTRIBUTE.estimate);
    if (time && task.estimateMin === null) out.push(`procedure: the step for task ${task.id} shows a time, but its card has no estimate:`);
    else if (!time && task.estimateMin !== null) out.push(`procedure: the step for task ${task.id} has no time, but its card says ${task.estimateMin}m`);
    else if (time && task.estimateMin !== null && shown !== String(task.estimateMin)) out.push(`procedure: the step for task ${task.id} shows ${shown ?? ''}m, but its card says ${task.estimateMin}m`);
    return out;
}
