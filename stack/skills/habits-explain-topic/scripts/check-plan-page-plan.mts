// What the check reads from the plan's Markdown: the task cards, each with its first acceptance line and estimate.
import { ACCEPTANCE_LINE, CONTINUATION_LINE, ESTIMATE_LINE, FENCE, SECTION_HEADING, TASK_HEADING } from './check-plan-page-constants.mts';
import type { PlanTask } from './check-plan-page-types.mts';

// Per line, whether it sits outside every fenced block (a fence opens on three or more backticks or tildes and closes on a
// line of the same character, at least as many and nothing after them). A copy of outsideFences in stack/hooks/plan-status-plan.mts, since a skill script cannot reach the hooks folder.
function outsideFences(lines: string[]): boolean[]
{
    let fence: string | null = null;
    return lines.map((line) =>
    {
        const marker = FENCE.exec(line);
        if (fence) { if (marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) fence = null; return false; }
        if (marker && !(marker[1]?.startsWith('`') && marker[2]?.includes('`'))) { fence = marker[1] ?? null; return false; }
        return true;
    });
}

// The '### Task <N> - <title>' headings outside fenced blocks, each card's first '- acceptance:' value and first '- estimate: <N>m'.
// An acceptance value that wraps reads whole: each next line that is indented, not blank and not a '- ' item joins it by one space.
export function planTasks(markdown: string): PlanTask[]
{
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const outside = outsideFences(lines);
    const tasks: PlanTask[] = [];
    let card: PlanTask | null = null;
    let open = false;
    lines.forEach((line, i) =>
    {
        if (!outside[i]) { open = false; return; }
        if (open && card && CONTINUATION_LINE.test(line)) { card.acceptance = `${card.acceptance ?? ''} ${line.trim()}`; return; }
        open = false;
        const heading = TASK_HEADING.exec(line);
        if (heading) { card = { id: heading[1] ?? '', acceptance: null, estimateMin: null }; tasks.push(card); return; }
        if (SECTION_HEADING.test(line)) { card = null; return; }
        if (!card) return;
        const acceptance = ACCEPTANCE_LINE.exec(line)?.[1]?.trim();
        if (acceptance && card.acceptance === null) { card.acceptance = acceptance; open = true; return; }
        const estimate = ESTIMATE_LINE.exec(line);
        if (estimate && card.estimateMin === null) card.estimateMin = Number(estimate[1]);
    });
    return tasks;
}
