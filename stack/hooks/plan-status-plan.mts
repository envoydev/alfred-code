import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import type { Resolved, Status, Task, TaskState } from './plan-status-model.mts';

export type ParsedCards = ReturnType<typeof parseCards>;


// ---- the CLI frame (PF1 D7, D9; the plan's 'engine's rules') ----

export const VERBS = {
    write: ['sync', 'gate', 'approve', 'redesign', 'start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop', 'cursor',
        'decide', 'deviate', 'conformance', 'complete'],
    read: ['resume', 'show', 'list', 'check', 'page'],
};
export const TASK_VERBS = ['start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop'];
export const STDIN_VERBS = ['gate', 'approve', 'redesign', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop', 'cursor', 'decide',
    'deviate', 'conformance', 'complete'];
export const VALUE_FLAGS = ['plan', 'task', 'after', 'mode', 'wip-branch'];
// The one-line stdin labels each verb reads, also taken as `--<label> <text>` - the shape a run reaches for first (PF1
// A/B rep round, 2026-11-14: 3 of 3 auto-close runs wrote `complete --suite ...`, one never closed). The gate's block
// and add-task's card stay stdin only: each is many lines.
export const LABEL_FLAGS: Record<string, string[]> = {
    approve: ['words'], redesign: ['why'], done: ['result'], block: ['needs'], fail: ['why'], reopen: ['why'], drop: ['why'],
    cursor: ['note'], decide: ['choice', 'precedent'], deviate: ['what', 'why', 'asked'],
    conformance: ['verdict', 'reviewer', 'skipped'], complete: ['suite'],
};
export const BOOL_FLAGS = ['with-open', 'full', 'all', 'waited'];
// What each verb takes; `need` lists the flags it cannot run without. A verb the engine has no handler for yet is an
// unknown verb (plan-status-command.mts HANDLERS).
export const TAKES: Record<string, { flags: string[]; need: string[] }> = {
    sync: { flags: ['plan'], need: ['plan'] },
    gate: { flags: ['plan'], need: ['plan'] },
    approve: { flags: ['plan', 'mode'], need: ['plan'] },
    redesign: { flags: ['plan', 'task'], need: ['plan'] },
    start: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    done: { flags: ['plan', 'task', 'waited'], need: ['plan', 'task'] },
    block: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    fail: { flags: ['plan', 'task', 'wip-branch', 'waited'], need: ['plan', 'task'] },
    reopen: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    'add-task': { flags: ['plan', 'after'], need: ['plan'] },
    drop: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    cursor: { flags: ['plan'], need: ['plan'] },
    decide: { flags: ['plan', 'task'], need: ['plan'] },
    deviate: { flags: ['plan', 'task'], need: ['plan'] },
    conformance: { flags: ['plan'], need: ['plan'] },
    complete: { flags: ['plan', 'with-open'], need: ['plan'] },
    resume: { flags: ['plan'], need: ['plan'] },
    show: { flags: ['plan', 'full'], need: ['plan'] },
    list: { flags: [], need: [] },
    check: { flags: ['plan', 'all'], need: [] },
    page: { flags: ['plan'], need: ['plan'] },
};
export const LOCK_RETRY_MS = 20;
export const LOCK_WAIT_MS = 1500;
export const LOCK_STALE_MS = 5000;
export const HELD_CODES = new Set<unknown>(['EEXIST', 'EPERM', 'EBUSY']);

export class Refusal extends Error
{
    code: number;
    line: string;
    constructor(code: number, line: string) { super(line); this.code = code; this.line = line; }
}
export const fold = (text: unknown): string => String(text).replace(/\s*\r?\n\s*/g, ' ');
export const rootOf = (cwd: string, env: NodeJS.ProcessEnv): string => env.CLAUDE_PROJECT_DIR || layout.projectRootOf(cwd).project;
const slashed = (p: string): string => p.split(path.sep).join('/');
export function relOf(root: string, dir: string): string
{
    const rel = path.relative(root, dir);
    return `${slashed(!rel || rel.startsWith('..') || path.isAbsolute(rel) ? dir : rel)}/`;
}

// A file's path as a project-relative `/` form (no trailing slash); the absolute path where the file sits outside the root.
export function fileRel(root: string, file: string): string
{
    const rel = path.relative(root, file);
    return slashed(!rel || rel.startsWith('..') || path.isAbsolute(rel) ? file : rel);
}

// A plan ref - a bare id, the folder, its Markdown, either slash - to the plan folder. The folder need not exist.
export function resolvePlan(ref: unknown, { cwd = process.cwd(), env = process.env }: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Resolved
{
    const text = String(ref || '').replace(/\\/g, '/');
    if (!text) return { ok: false, why: 'no --plan given' };
    const root = rootOf(cwd, env);
    let id: string;
    let dir: string;
    if (!text.includes('/'))
    {
        if (/\.md$/i.test(text)) return { ok: false, why: 'a plan id carries no .md' };
        if (!layout.planFolderId(text)) return { ok: false, why: `'${text}' is not a plan id` };
        id = text;
        dir = path.join(layout.planDirs(root, env)[0] ?? '', text);
    }
    else
    {
        const found = layout.planOf(path.resolve(cwd, text));
        if (!found) return { ok: false, why: 'not a plan folder - a plan is <plans>/<id>/ holding <id>.md' };
        if (found.shape === 'flat') return { ok: false, why: 'a flat plan has no status.json' };
        id = found.id;
        dir = found.dir;
    }
    // Review Focus 4: on a case-folding disk the id is the folder's name as the disk spells it.
    try
    {
        const names = fs.readdirSync(path.dirname(dir));
        if (!names.includes(id))
        {
            const listed = names.find((n) => n.toLowerCase() === id.toLowerCase());
            if (listed) { id = listed; dir = path.join(path.dirname(dir), listed); }
        }
    }
    catch { /* no parent yet: the folder need not exist */ }
    return { ok: true, id, dir, md: path.join(dir, `${id}.md`), rel: relOf(root, dir), root };
}

// Spec 3's stdin rule: a label opening its line starts its value once; every other line continues the value above.
export function parseStdin(text: string, labels: string[]): Record<string, string>
{
    const values: Record<string, string[]> = {};
    let current: string | null = null;
    for (const line of String(text || '').replace(/\r/g, '').split('\n'))
    {
        const m = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/.exec(line);
        const [, label = '', value = ''] = m ?? [];
        if (m && labels.includes(label) && !(label in values)) { current = label; values[current] = [value]; }
        else if (current) values[current]?.push(line);
    }
    return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.join('\n').replace(/\s+$/, '')]));
}

interface Card { id: string; title: string; estimateMin: number | null; estimated?: boolean }
export const CARD_RE = /^### Task ([1-9]\d*) - (.+)$/;
const CARD_LIKE_RE = /^### Task(?: |$)/;
const ESTIMATE_RE = /^\s*-\s*estimate:\s*(\d+)\s*m\b/i;
// Per line, whether it sits outside every fenced block: a fence's own lines and the lines between them are inside. A block closes
// on a line of the character that opened it, at least as many and nothing after them.
export function outsideFences(lines: string[]): boolean[]
{
    let fence: string | null = null;
    return lines.map((line) =>
    {
        const marker = /^(`{3,}|~{3,})(.*)$/.exec(line);
        if (fence) { if (marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) fence = null; return false; }
        if (marker && !(marker[1]?.startsWith('`') && marker[2]?.includes('`'))) { fence = marker[1] ?? null; return false; }
        return true;
    });
}

// The title, the cards and their estimates from a plan's Markdown; a fenced block holds no heading and no estimate.
export function parseCards(markdown: string)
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
        if (title === null && /^# /.test(line)) title = line.slice(2).trim().replace(/ - plan$/, '');
        if (/^#{2,3} /.test(line)) card = null;
        const c = CARD_RE.exec(line);
        if (c) { const [, id = '', heading = ''] = c; card = { id, title: heading.trim(), estimateMin: null }; cards.push(card); return; }
        if (CARD_LIKE_RE.test(line)) { problems.push(`line ${i + 1} - a card with no whole-number id`); return; }
        const e = card && card.estimateMin === null && !card.estimated ? ESTIMATE_RE.exec(line) : null;
        if (card && e) { card.estimateMin = Number(e[1]); card.estimated = true; }
    });
    const seen = new Set();
    for (const c of cards)
    {
        if (seen.has(c.id) && !problems.includes(`task ${c.id} - two cards carry this id`)) problems.push(`task ${c.id} - two cards carry this id`);
        seen.add(c.id);
    }
    const bare = cards.find((c) => c.estimateMin === null);
    if (bare && cards.some((c) => c.estimateMin !== null)) problems.push(`estimates on some cards only (none on task ${bare.id})`);
    return { title, cards: cards.map(({ id, title: t, estimateMin }) => ({ id, title: t, estimateMin })), problems };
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
        if (from >= 0 && (CARD_RE.test(line) || /^#{1,3} /.test(line))) return lines.slice(from, i).filter((_, k) => outside[from + k]).join('\n');
        if (CARD_RE.exec(line)?.[1] === id) from = i;
    }
    return from >= 0 ? lines.slice(from).filter((_, k) => outside[from + k]).join('\n') : null;
}

export function counts(status: Status)
{
    const out: Record<'total' | TaskState, number> = { total: 0, done: 0, todo: 0, in_progress: 0, blocked: 0, failed: 0 };
    for (const t of status.tasks || []) { out.total++; if (t.status in out) out[t.status]++; }
    return out;
}
export function resumeText(status: Status): string
{
    const next = status.resume && status.resume.next ? `next task ${status.resume.next}` : 'no task left';
    const note = status.resume && status.resume.note;
    return note ? `${fold(note)} - ${next}` : next;
}
export const tasksLine = (status: Status, suffix = ''): string => { const c = counts(status); return `Tasks: ${c.done} of ${c.total} done${suffix}`; };

export const newTask = (id: string, title: string, estimateMin: number | null): Task => ({ id, title, status: 'todo', estimateMin, startedAt: null, doneAt: null,
    result: null, needs: null, why: null, card: null, by: null, waited: false });
