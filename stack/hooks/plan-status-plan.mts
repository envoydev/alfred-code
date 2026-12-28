// A plan's Markdown and the lines its status is told in: the cards and their estimates, one card's text, the merge of the cards
// into the tasks, the counts and the resume line. Pure: the text and the status come in.
import path from 'node:path';
import { CARD_LIKE_RE, CARD_RE, ESTIMATE_RE, FENCE_LINE_RE, HEADING_LINE, SECTION_RE, TITLE_RE, TITLE_TAIL_RE } from './plan-status-constants.mts';
import { fold } from './plan-status-call.mts';
import type { Card, Counts, ParsedCards, Status, Task } from './plan-status-model.mts';

const slashed = (p: string): string => p.split(path.sep).join('/');
export function relOf(root: string, dir: string): string
{
    const rel = path.relative(root, dir);
    return `${slashed(!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? dir : rel)}/`;
}

// A file's path as a project-relative `/` form (no trailing slash); the absolute path where the file sits outside the root.
export function fileRel(root: string, file: string): string
{
    const rel = path.relative(root, file);
    return slashed(!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? file : rel);
}

// Per line, whether it sits outside every fenced block: a fence's own lines and the lines between them are inside. A block closes
// on a line of the character that opened it, at least as many and nothing after them.
export function outsideFences(lines: string[]): boolean[]
{
    let fence: string | null = null;
    return lines.map((line) =>
    {
        const marker = FENCE_LINE_RE.exec(line);
        if (fence) { if (marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) fence = null; return false; }
        if (marker && !(marker[1]?.startsWith('`') && marker[2]?.includes('`'))) { fence = marker[1] ?? null; return false; }
        return true;
    });
}

// The title, the cards and their estimates from a plan's Markdown; a fenced block holds no heading and no estimate.
export function parseCards(markdown: string): ParsedCards
{
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    let title: string | null = null;
    const cards: Card[] = [];
    const problems: string[] = [];
    let card: Card | null = null;
    const outside = outsideFences(lines);
    lines.forEach((line, i) =>
    {
        if (!outside[i]) return;
        if (title === null && TITLE_RE.test(line)) title = line.slice(2).trim().replace(TITLE_TAIL_RE, '');
        if (SECTION_RE.test(line)) card = null;
        const c = CARD_RE.exec(line);
        if (c) { const [, id = '', heading = ''] = c; card = { id, title: heading.trim(), estimateMin: null }; cards.push(card); return; }
        if (CARD_LIKE_RE.test(line)) { problems.push(`line ${i + 1} - a card with no whole-number id`); return; }
        // a card's first estimate line counts
        const e = card && card.estimateMin === null ? ESTIMATE_RE.exec(line) : null;
        if (card && e) card.estimateMin = Number(e[1]);
    });
    const seen = new Set();
    for (const c of cards)
    {
        if (seen.has(c.id) && !problems.includes(`task ${c.id} - two cards carry this id`)) problems.push(`task ${c.id} - two cards carry this id`);
        seen.add(c.id);
    }
    const bare = cards.find((c) => c.estimateMin === null);
    if (bare && cards.some((c) => c.estimateMin !== null)) problems.push(`estimates on some cards only (none on task ${bare.id})`);
    return { title, cards, problems };
}

// The text of one task's card in a plan's Markdown, from its heading to the next heading, outside the fenced blocks; null where no card has the id.
export function cardOf(markdown: string, id: string): string | null
{
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const outside = outsideFences(lines);
    let from = -1;
    for (let i = 0; i < lines.length; i++)
    {
        if (!outside[i]) continue;
        const line = lines[i] ?? '';
        if (from >= 0 && HEADING_LINE.test(line)) return lines.slice(from, i).filter((_, k) => outside[from + k]).join('\n');
        if (CARD_RE.exec(line)?.[1] === id) from = i;
    }
    return from >= 0 ? lines.slice(from).filter((_, k) => outside[from + k]).join('\n') : null;
}

// The tasks by state, and their total.
export function counts(status: Status): Counts
{
    const out: Counts = { total: 0, done: 0, todo: 0, in_progress: 0, blocked: 0, failed: 0 };
    for (const t of status.tasks || []) { out.total++; if (t.status in out) out[t.status]++; }
    return out;
}

// The note and the next task, on one line.
export function resumeText(status: Status): string
{
    const next = status.resume && status.resume.next ? `next task ${status.resume.next}` : 'no task left';
    const note = status.resume && status.resume.note;
    return note ? `${fold(note)} - ${next}` : next;
}
export const tasksLine = (status: Status, suffix = ''): string => { const c = counts(status); return `Tasks: ${c.done} of ${c.total} done${suffix}`; };

export const newTask = (id: string, title: string, estimateMin: number | null): Task => ({ id, title, status: 'todo', estimateMin, startedAt: null, doneAt: null,
    result: null, needs: null, why: null, card: null, by: null, waited: false });

// Sync's merge of the Markdown's cards into the tasks (spec 3's sync row and its order rule). Returns a refusal or
// null; the status is changed in place.
export function syncTasks(status: Status, parsed: ParsedCards, at: string): string | null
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
