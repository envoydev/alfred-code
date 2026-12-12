// The `## Time` section of a plan document, built from status.json (pure: no file system, no clock). `plan-status-mutate.mts`
// reads and writes the document; this module makes the section lines, the change lines and the spliced text.
// The arithmetic follows claude-kit's `plan-time.mjs`; this module adds the blocked and failed rows and the no-estimates line.
import { CARD_RE, outsideFences } from './plan-status-plan.mts';
import type { Status, Task, TaskState } from './plan-status-model.mts';

export const TIME_HEADING = '## Time';
export const TIME_RULE = '---';
export const TIME_COLUMNS = '| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |';
export const TIME_DIVIDER = '|---|---|---|---|---|';
// The ratio is live from this many counted done tasks.
export const CALIBRATION_MIN = 2;
export const WAITED_MARK = '(waited)';
const TASKS_HEADING = '## Tasks';
const MS_PER_MIN = 60000;
const SKIPPED = 'skipped';
// What the state column says for each task state.
export const STATE_WORDS: Record<TaskState, string> = { done: 'done', in_progress: 'in progress', todo: 'pending', blocked: 'blocked', failed: 'failed' };
// claude-kit's texts (`.claude/kit/plan-time.mjs`), and the no-estimates line.
export const RATIO_UNCALIBRATED = 'Ratio uncalibrated - estimates as written.';
export const RATIO_NO_ESTIMATES = 'Ratio uncalibrated - the plan carries no estimates.';
export const TIME_NOTE = 'Spent and Left are wall clock; the alfred-mods Plan tab shows working time.';
const ratioLive = (ratio: number, n: number): string => `Ratio ×${ratioText(ratio)} from ${n} done steps.`;
// A change line the section holds: `- <date> <time> <what>: total <before> → <after>`. No other bullet is the section's.
const CHANGE_LINE = /^- \d{4}-\d\d-\d\d \d\d:\d\d .*: total .* → /;
const HEADING_LINE = /^#{1,3} /;
const LINE_BREAK_RE = /\r?\n/;
const LINE_SPLIT_RE = /(\r?\n)/;
// Line breaks and tabs in a title become one space; any other control character goes.
const TITLE_BREAK_RE = /[\r\n\t\u2028\u2029]+/g;
const TITLE_CONTROL_RE = /[\x00-\x1f\x7f-\x9f]/g;
const BOM = '\uFEFF';
const WHY_TWO = 'two Time sections';
const WHY_NO_RULE = 'the Time section has no closing ---';

export type Splice = { ok: true; text: string } | { ok: false; why: string };

// `45m`, `1h 5m`, `1h`; under a minute `<1m`; each rounded to the nearest minute.
export function formatMinutes(minutes: number): string
{
    if (minutes < 1) return '<1m';
    const whole = Math.round(minutes);
    if (whole < 60) return `${whole}m`;
    const rest = whole % 60;
    return rest === 0 ? `${Math.floor(whole / 60)}h` : `${Math.floor(whole / 60)}h ${rest}m`;
}

// One decimal, or the first significant digit under 0.1, never '0.0'.
export const ratioText = (ratio: number): string => (ratio >= 0.1 ? ratio.toFixed(1) : ratio.toPrecision(1));

// `2026-12-12T14:22Z` as `2026-12-12 14:22`.
export const sectionStamp = (at: string): string => at.slice(0, 16).replace('T', ' ');

// The sum of the estimates; null when no task has one.
export function estimateTotal(tasks: Task[]): number | null
{
    const known = tasks.map((t) => t.estimateMin).filter((m): m is number => m !== null);
    return known.length === 0 ? null : known.reduce((sum, m) => sum + m, 0);
}

const minutesText = (minutes: number | null): string => (minutes === null ? '-' : formatMinutes(minutes));

// Minutes from one stamp to another, never under 0 (a clock behind startedAt); null when either is missing.
function minutesBetween(from: string | null, to: string | null): number | null
{
    if (from === null || to === null) return null;
    const span = (Date.parse(to) - Date.parse(from)) / MS_PER_MIN;
    return Number.isNaN(span) ? null : Math.max(0, span);
}

// Wall-clock minutes a task has taken: its own span when done, the span up to the write time while it runs or is blocked.
function spentOf(task: Task, at: string): number | null
{
    if (task.status === 'done') return minutesBetween(task.startedAt, task.doneAt);
    if (task.status === 'in_progress' || task.status === 'blocked') return minutesBetween(task.startedAt, at);
    return null;
}

const labelOf = (id: string, title: string): string =>
    `${id} ${title.replace(TITLE_BREAK_RE, ' ').replace(TITLE_CONTROL_RE, '').replaceAll('|', '\\|')}`.trimEnd();

// The section: its lines with no line end, `## Time` first and `---` last. `changes` is the change lines to keep, this call's new ones last.
export function timeSection(status: Status, at: string, changes: string[]): string[]
{
    const total = estimateTotal(status.tasks);
    const counted = status.tasks.filter((t) => t.status === 'done' && t.waited !== true && t.estimateMin !== null && spentOf(t, at) !== null);
    const countedEstimate = counted.reduce((sum, t) => sum + (t.estimateMin ?? 0), 0);
    const live = counted.length >= CALIBRATION_MIN && countedEstimate > 0;
    const ratio = live ? counted.reduce((sum, t) => sum + (spentOf(t, at) ?? 0), 0) / countedEstimate : 1;

    let spentTotal = 0;
    let anySpent = false;
    let leftTotal = 0;
    let anyLeft = false;
    const rows = status.tasks.map((task) =>
    {
        const spent = spentOf(task, at);
        if (spent !== null) { spentTotal += spent; anySpent = true; }
        const pending = task.status === 'todo' || (task.status === 'blocked' && task.startedAt === null);
        let left = '-';
        if (task.estimateMin !== null && (pending || task.status === 'in_progress'))
        {
            const remaining = task.estimateMin * ratio - (pending ? 0 : (spent ?? 0));
            if (remaining >= 0) { leftTotal += remaining; anyLeft = true; left = `≈${formatMinutes(remaining)}`; }
            else left = `over by ${formatMinutes(-remaining)}`;
        }
        const spentText = spent === null ? '-' : `${formatMinutes(spent)}${task.waited === true ? ` ${WAITED_MARK}` : ''}`;
        return `| ${labelOf(task.id, task.title)} | ${minutesText(task.estimateMin)} | ${spentText} | ${left} | ${STATE_WORDS[task.status]} |`;
    });
    const skipped = status.dropped.map((d) => `| ${labelOf(d.id, d.title)} | - | - | - | ${SKIPPED} |`);
    const done = status.tasks.filter((t) => t.status === 'done').length;
    const totalRow = `| Total | ${minutesText(total)} | ${anySpent ? formatMinutes(spentTotal) : '-'} | ${anyLeft ? `≈${formatMinutes(leftTotal)}` : '-'} | ${done}/${status.tasks.length} done |`;
    const ratioLine = live ? ratioLive(ratio, counted.length) : total === null ? RATIO_NO_ESTIMATES : RATIO_UNCALIBRATED;
    return [TIME_HEADING, '', TIME_COLUMNS, TIME_DIVIDER, ...rows, ...skipped, totalRow, '',
        `${ratioLine} ${TIME_NOTE} Updated ${sectionStamp(at)}.`, '', ...(changes.length > 0 ? [...changes, ''] : []), TIME_RULE];
}

// The change lines one call adds: drops first, then additions and re-estimates in `tasks` order. Each carries the call's Estimate Totals.
export function changeLines(before: Status | null, after: Status, at: string): string[]
{
    if (before === null) return [];
    const totals = `total ${minutesText(estimateTotal(before.tasks))} → ${minutesText(estimateTotal(after.tasks))}`;
    const line = (what: string): string => `- ${sectionStamp(at)} ${what}: ${totals}`;
    const oldDropped = new Set(before.dropped.map((d) => d.id));
    const oldTasks = new Map(before.tasks.map((t) => [t.id, t]));
    const lines = after.dropped.filter((d) => !oldDropped.has(d.id)).map((d) => line(`task ${d.id} dropped`));
    for (const task of after.tasks)
    {
        const old = oldTasks.get(task.id);
        if (old === undefined) lines.push(line(`task ${task.id} added`));
        else if (old.startedAt === null && old.estimateMin !== task.estimateMin)
            lines.push(line(`task ${task.id} re-estimated from ${minutesText(old.estimateMin)} to ${minutesText(task.estimateMin)}`));
    }
    return lines;
}

type Found = { kind: 'none' } | { kind: 'refused'; why: string } | { kind: 'found'; from: number; to: number };

// Where the one Time section sits in `lines`: its heading and its own closing rule, both outside fences.
function locate(lines: string[], outside: boolean[]): Found
{
    const heads: number[] = [];
    lines.forEach((l, i) => { if (outside[i] === true && l.trimEnd() === TIME_HEADING) heads.push(i); });
    const from = heads[0];
    if (from === undefined) return { kind: 'none' };
    if (heads.length > 1) return { kind: 'refused', why: WHY_TWO };
    for (let i = from + 1; i < lines.length; i += 1)
    {
        if (outside[i] !== true) continue;
        const line = lines[i] ?? '';
        if (HEADING_LINE.test(line)) break;
        if (line.trimEnd() === TIME_RULE) return { kind: 'found', from, to: i };
    }
    return { kind: 'refused', why: WHY_NO_RULE };
}

const withoutBom = (text: string): string => (text.startsWith(BOM) ? text.slice(BOM.length) : text);

// The change lines of the one section in `text`; [] with no section, a fenced one or one `spliceSection` refuses.
export function sectionChanges(text: string): string[]
{
    const lines = withoutBom(text).split(LINE_BREAK_RE);
    const found = locate(lines, outsideFences(lines));
    if (found.kind !== 'found') return [];
    return lines.slice(found.from, found.to).filter((l) => CHANGE_LINE.test(l)).map((l) => l.trimEnd());
}

// The text with the section written: a refresh replaces the span from `## Time` to its own `---`; a first write goes before
// the first line `firstBefore` matches when one is given and matches, else before `## Tasks`, else before the first card, else at
// the end. Every byte outside the span stays, line ends and BOM included.
export function spliceSection(text: string, lines: string[], firstBefore?: RegExp): Splice
{
    const bom = text.startsWith(BOM) ? BOM : '';
    const parts = withoutBom(text).split(LINE_SPLIT_RE);
    const doc: string[] = [];
    const seps: string[] = [];
    parts.forEach((p, i) => { if (i % 2 === 0) { doc.push(p); seps.push(parts[i + 1] ?? ''); } });
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const outside = outsideFences(doc);
    const found = locate(doc, outside);
    if (found.kind === 'refused') return { ok: false, why: found.why };

    const entries = (block: string[], lastSep: string): Array<[string, string]> => block.map((l, i) => [l, i === block.length - 1 ? lastSep : eol]);
    const pairs: Array<[string, string]> = doc.map((l, i) => [l, seps[i] ?? '']);
    let at: number;
    let drop = 0;
    let block = lines;
    let lastSep = eol;
    if (found.kind === 'found')
    {
        at = found.from;
        drop = found.to - found.from + 1;
        lastSep = seps[found.to] ?? '';
    }
    else
    {
        const anchor = doc.findIndex((l, i) => outside[i] === true && l.trimEnd() === TASKS_HEADING);
        const card = doc.findIndex((l, i) => outside[i] === true && CARD_RE.test(l));
        const chosen = firstBefore === undefined ? -1 : doc.findIndex((l, i) => outside[i] === true && firstBefore.test(l));
        const index = chosen >= 0 ? chosen : anchor >= 0 ? anchor : card;
        const open = doc.length > 0 && doc[doc.length - 1] === '' && seps[doc.length - 1] === '';
        const endAt = open ? doc.length - 1 : doc.length;
        at = index >= 0 ? index : endAt;
        const before = pairs[at - 1];
        const lead = before !== undefined && before[0].trim() !== '' ? [''] : [];
        if (index >= 0) block = [...lead, ...lines, ''];
        else if (open) block = [...lead, ...lines];
        else
        {
            // A last line with no line end gets one; the section's last line gets none.
            if (before !== undefined) before[1] = eol;
            block = [...lead, ...lines];
            lastSep = '';
        }
    }
    pairs.splice(at, drop, ...entries(block, lastSep));
    return { ok: true, text: bom + pairs.map(([l, s]) => l + s).join('') };
}

// The line printed when the document is left as it is.
export const notWritten = (id: string, why: string): string => `!! ${id}.md: ${why} - Time section not written`;
