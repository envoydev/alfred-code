// plan-status.js - THE ONE WRITER OF A PLAN FOLDER'S status.json (PF1 D7, D8, D10; an engine copied beside layout.mts,
// not wired). A plan is a folder `<docs root>/work/plans/<id>/` holding `<id>.md`; this engine keeps `status.json`
// beside it - the gate, the approval and the build's progress - so a reader never parses the Markdown for them.
//   node .claude/hooks/plan-status.js <verb> --plan <id or path> [flags]    labelled values on stdin (a heredoc)
// Exit codes: 0 written or nothing to change; 2 refused (usage, a rule, an unknown task); 3 the file on disk is not a
// schema 1 status file; 4 the write could not be made. Never 1: an unexpected throw is exit 4. The whole file goes to
// a temp file in the same folder, then a rename over status.json, under a lock (D8). The contract it writes to is
// docs/plan-folder-contract.md; scripts/plan-contract.test.mts holds the two together.
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as layout from './layout.mts';
const ENTRY_FILE = fileURLToPath(new URL('./plan-status.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const SCHEMA = 1;
export const MAX_BYTES = 1048576;
// What `resume` prints at most. Claude Code reads back 30,000 characters of a shell result by default
// (BASH_MAX_OUTPUT_LENGTH, code.claude.com/docs/en/env-vars); past it the session gets a file and a preview, and the
// PF1 A/B (2026-11-14) saw a 60KB plan header reach it as a preview it never read. Past this, the long part is named
// for a Read instead of printed.
export const RESUME_MAX_CHARS = 24000;
export const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
const TASK_STATES = ['todo', 'in_progress', 'blocked', 'done', 'failed'] as const;
type TaskState = (typeof TASK_STATES)[number];
export const STATUSES: readonly string[] = TASK_STATES;
export const KEYS = ['schema', 'title', 'updatedAt', 'approvedAt', 'completedAt', 'tasks', 'reopenedAt', 'reopens',
    'retiredIds', 'dropped', 'gate', 'approval', 'resume', 'decisions', 'deviations', 'conformance', 'completion'];
export const TASK_KEYS = ['id', 'title', 'status', 'estimateMin', 'startedAt', 'doneAt', 'result', 'needs', 'why', 'card', 'by'];
export const CAPS = { result: 2000, field: 1000, card: 6000, gate: 4000 };
// The build mode an approval records. `serial` is serial seats: one implementer seat at a time in the shared tree, so a resume never reads it as the parallel `agents`.
const APPROVAL_MODES = ['session', 'agents', 'serial'] as const;
type ApprovalMode = typeof APPROVAL_MODES[number];
const isApprovalMode = (v: unknown): v is ApprovalMode => APPROVAL_MODES.some((m) => m === v);
const TASK_ID = /^[1-9]\d*$/;
const LISTS = ['reopens', 'retiredIds', 'dropped', 'decisions', 'deviations'];
const TEMP_STALE_MS = 60000;
const RENAME_RETRIES = 5;
const RENAME_RETRY_MS = 20;

export interface Task
{
    id: string;
    title: string;
    status: TaskState;
    estimateMin: number | null;
    startedAt: string | null;
    doneAt: string | null;
    result: string | null;
    needs: string | null;
    why: string | null;
    card: string | null;
    by: string | null;
    [key: string]: unknown;
}
export type Gate = { at: string; verdict: string; block: string };
export type Approval = { mode: ApprovalMode | null; words: string | null };
export type Resume = { note: string | null; next: string | null; at: string };
export type Conformance = { at: string; verdict: string; reviewer: string | null; skipped: string | null };
export type Completion = { suite: string | null; open: string[] };
export type Reopen = { at: string; why: string | null; approvedAt: string | null; gate: Gate | null; task: string | null };
export type Dropped = { id: string; title: string; at: string; why: string | null };
export type Decision = { at: string; task: string | null; choice: string; precedent: string };
type Deviation = { at: string; task: string | null; what: string; why: string; asked: string | null };
export interface Status
{
    schema: number;
    title: string;
    updatedAt: string;
    approvedAt: string | null;
    completedAt: string | null;
    tasks: Task[];
    reopenedAt: string | null;
    reopens: Reopen[];
    retiredIds: string[];
    dropped: Dropped[];
    gate: Gate | null;
    approval: Approval | null;
    resume: Resume;
    decisions: Decision[];
    deviations: Deviation[];
    conformance: Conformance | null;
    completion: Completion | null;
    [key: string]: unknown;
}
export type ReadResult = { ok: false; why: 'absent' | 'unreadable' | 'shape'; detail: string } | { ok: true; status: Status };
export interface PlanRef { ok: true; id: string; dir: string; md: string; rel: string; root: string }
export type Resolved = PlanRef | { ok: false; why: string };
export interface Flags
{
    plan?: string;
    task?: string;
    after?: string;
    mode?: string;
    'with-open'?: boolean;
    full?: boolean;
    all?: boolean;
    [flag: string]: string | boolean | undefined;
}
export interface Ctx
{
    verb: string;
    flags: Flags;
    stdin: string;
    cwd: string;
    env: NodeJS.ProcessEnv;
    at: string;
    root: string;
    plan?: PlanRef;
    createIfAbsent?: boolean;
    created?: boolean;
}
export interface Done { code: number; out: string[]; err?: string }
export interface Change { refused?: string; keepNext?: boolean; lines?: string[] | ((status: Status) => string[]) }
export interface Result { code: number; out: string; err: string }
type Handler = (ctx: Ctx) => Done;
type ParsedCards = ReturnType<typeof parseCards>;

// The code and the message of a thrown value of any kind.
const codeOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined);
const messageOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'message' in e ? e.message : undefined);

// UTC to the minute: YYYY-MM-DDTHH:MMZ.
export const stamp = (date = new Date()): string => `${date.toISOString().slice(0, 16)}Z`;

export function emptyStatus(title: string, at: string): Status
{
    return {
        schema: SCHEMA, title, updatedAt: at, approvedAt: null, completedAt: null, tasks: [], reopenedAt: null,
        reopens: [], retiredIds: [], dropped: [], gate: null, approval: null, resume: { note: null, next: null, at },
        decisions: [], deviations: [], conformance: null, completion: null,
    };
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTime = (v: unknown): boolean => typeof v === 'string' && TIME_RE.test(v);
const strOrNull = (v: unknown): boolean => v === null || typeof v === 'string';

// Every problem as '<field> - <why>', in file order; empty when valid. Types only: no cap is checked, and a key this
// engine does not know is no problem (R10 - an older engine copy must not refuse a newer release's added key).
export function validate(status: unknown): string[]
{
    if (!isObject(status)) return ['status - not a JSON object'];
    const out: string[] = [];
    const need = (ok: boolean, field: string, why: string): void => { if (!ok) out.push(`${field} - ${why}`); };
    const time = (v: unknown, field: string): void => need(isTime(v), field, 'not a YYYY-MM-DDTHH:MMZ time');
    const timeOrNull = (v: unknown, field: string): void => need(v === null || isTime(v), field, 'not a YYYY-MM-DDTHH:MMZ time or null');
    const text = (v: unknown, field: string): void => need(strOrNull(v), field, 'not a string or null');
    // An object value whose keys are each checked; a missing key is one problem and its type is not checked.
    const shape = (v: unknown, field: string, keys: string[], check: (key: string, value: unknown, path: string) => void): void =>
    {
        if (!isObject(v)) { out.push(`${field} - not an object`); return; }
        for (const k of keys) if (!(k in v)) out.push(`${field}.${k} - missing`); else check(k, v[k], `${field}.${k}`);
    };
    const present = KEYS.filter((k) => { if (k in status) return true; out.push(`${k} - missing`); return false; });
    const has = new Set(present);
    if (has.has('schema')) need(status.schema === SCHEMA, 'schema', `not ${SCHEMA}`);
    if (has.has('title')) need(typeof status.title === 'string', 'title', 'not a string');
    if (has.has('updatedAt')) time(status.updatedAt, 'updatedAt');
    for (const k of ['approvedAt', 'completedAt', 'reopenedAt']) if (has.has(k)) timeOrNull(status[k], k);
    for (const k of LISTS) if (has.has(k)) need(Array.isArray(status[k]), k, 'not an array');
    const retired = new Set(Array.isArray(status.retiredIds) ? status.retiredIds : []);
    if (Array.isArray(status.retiredIds))
        status.retiredIds.forEach((id, i) => need(typeof id === 'string' && TASK_ID.test(id), `retiredIds[${i}]`, 'not a task id'));
    if (has.has('tasks'))
    {
        if (!Array.isArray(status.tasks)) out.push('tasks - not an array');
        else
        {
            const seen = new Set();
            status.tasks.forEach((t, i) => shape(t, `tasks[${i}]`, TASK_KEYS, (k, v, field) =>
            {
                if (k === 'id')
                {
                    if (typeof v !== 'string' || !TASK_ID.test(v)) out.push(`${field} - not a whole number above 0, as a string`);
                    else if (seen.has(v)) out.push(`${field} - '${v}' is used twice`);
                    else if (retired.has(v)) out.push(`${field} - '${v}' is a retired id`);
                    if (typeof v === 'string') seen.add(v);
                }
                else if (k === 'title') need(typeof v === 'string', field, 'not a string');
                else if (k === 'status') need(typeof v === 'string' && STATUSES.includes(v), field, `not one of ${STATUSES.join(', ')}`);
                else if (k === 'estimateMin') need(v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0), field, 'not a whole number of 0 or more, or null');
                else if (k === 'startedAt' || k === 'doneAt') timeOrNull(v, field);
                else text(v, field);
            }));
        }
    }
    if (has.has('gate') && status.gate !== null)
        shape(status.gate, 'gate', ['at', 'verdict', 'block'], (k, v, field) => (k === 'at' ? time(v, field) : need(typeof v === 'string', field, 'not a string')));
    if (has.has('approval') && status.approval !== null)
        shape(status.approval, 'approval', ['mode', 'words'], (k, v, field) =>
            (k === 'mode' ? need(v === null || isApprovalMode(v), field, 'not session, agents, serial or null') : text(v, field)));
    if (has.has('resume'))
        shape(status.resume, 'resume', ['note', 'next', 'at'], (k, v, field) => (k === 'at' ? time(v, field) : text(v, field)));
    for (const k of ['reopens', 'dropped', 'decisions', 'deviations'])
        if (Array.isArray(status[k])) status[k].forEach((e, i) => shape(e, `${k}[${i}]`, ['at'], (_, v, field) => time(v, field)));
    if (has.has('conformance') && status.conformance !== null)
        shape(status.conformance, 'conformance', ['at', 'verdict', 'reviewer', 'skipped'], (k, v, field) =>
            (k === 'at' ? time(v, field) : k === 'verdict' ? need(typeof v === 'string', field, 'not a string') : text(v, field)));
    if (has.has('completion') && status.completion !== null)
        shape(status.completion, 'completion', ['suite', 'open'], (k, v, field) =>
            (k === 'suite' ? text(v, field) : need(Array.isArray(v) && v.every((id) => typeof id === 'string'), field, 'not a list of task ids')));
    return out;
}

// <dir>/status.json, read and checked; never throws.
export function readStatus(dir: string): ReadResult
{
    const file = path.join(dir, 'status.json');
    let st;
    try { st = fs.statSync(file); }
    catch (e) { return codeOf(e) === 'ENOENT' ? { ok: false, why: 'absent', detail: 'no status.json' } : { ok: false, why: 'unreadable', detail: String(codeOf(e) || e) }; }
    if (!st.isFile()) return { ok: false, why: 'unreadable', detail: 'not a file' };
    if (st.size > MAX_BYTES) return { ok: false, why: 'unreadable', detail: 'over 1 MB' };
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { return { ok: false, why: 'unreadable', detail: String(codeOf(e) || e) }; }
    if (!text) return { ok: false, why: 'unreadable', detail: 'empty' };
    let status: unknown;
    try { status = JSON.parse(text); }
    catch { return { ok: false, why: 'unreadable', detail: 'not JSON' }; }
    const problems = validate(status);
    return problems.length ? { ok: false, why: 'shape', detail: problems[0] ?? '' } : { ok: true, status: status as Status };
}

const sleep = (ms: number): 'ok' | 'not-equal' | 'timed-out' => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const removeQuiet = (file: string): void => { try { fs.rmSync(file, { force: true }); } catch { /* gone or held */ } };
const RETRY_CODES = new Set<unknown>(['EPERM', 'EBUSY', 'EACCES']);

// The whole text to <file>.<pid>.tmp, then a rename over <file> (D8). A rename a scanner refuses is retried; a temp
// left by a crashed call over a minute ago is swept. No lock here - the verbs take it.
export function writeWhole(file: string, text: string, { rename = fs.renameSync }: { rename?: (from: string, to: string) => void } = {}): void
{
    const dir = path.dirname(file);
    const base = path.basename(file);
    const own = `${file}.${process.pid}.tmp`;
    const isTemp = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d+\\.tmp$`);
    let names: string[] = [];
    try { names = fs.readdirSync(dir); }
    catch { /* the write below reports it */ }
    const now = Date.now();
    for (const name of names.filter((n) => isTemp.test(n)))
    {
        const full = path.join(dir, name);
        try { if (full === own || now - fs.statSync(full).mtimeMs > TEMP_STALE_MS) fs.rmSync(full, { force: true }); }
        catch { /* another call's, or gone */ }
    }
    fs.writeFileSync(own, text, { flag: 'wx' });
    for (let attempt = 0; ; attempt++)
    {
        try { rename(own, file); return; }
        catch (e)
        {
            if (attempt < RENAME_RETRIES && RETRY_CODES.has(codeOf(e))) { sleep(RENAME_RETRY_MS); continue; }
            removeQuiet(own);
            throw e;
        }
    }
}


// ---- the CLI frame (PF1 D7, D9; the plan's 'engine's rules') ----

export const VERBS = {
    write: ['sync', 'gate', 'approve', 'redesign', 'start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop', 'cursor',
        'decide', 'deviate', 'conformance', 'complete'],
    read: ['resume', 'show', 'list', 'check'],
};
const TASK_VERBS = ['start', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop'];
const STDIN_VERBS = ['gate', 'approve', 'redesign', 'done', 'block', 'fail', 'reopen', 'add-task', 'drop', 'cursor', 'decide',
    'deviate', 'conformance', 'complete'];
const VALUE_FLAGS = ['plan', 'task', 'after', 'mode'];
// The one-line stdin labels each verb reads, also taken as `--<label> <text>` - the shape a run reaches for first (PF1
// A/B rep round, 2026-11-14: 3 of 3 auto-close runs wrote `complete --suite ...`, one never closed). The gate's block
// and add-task's card stay stdin only: each is many lines.
const LABEL_FLAGS: Record<string, string[]> = {
    approve: ['words'], redesign: ['why'], done: ['result'], block: ['needs'], fail: ['why'], reopen: ['why'], drop: ['why'],
    cursor: ['note'], decide: ['choice', 'precedent'], deviate: ['what', 'why', 'asked'],
    conformance: ['verdict', 'reviewer', 'skipped'], complete: ['suite'],
};
const BOOL_FLAGS = ['with-open', 'full', 'all'];
// What each verb takes; `need` lists the flags it cannot run without. A verb the engine has no handler for yet is an
// unknown verb (HANDLERS below).
const TAKES: Record<string, { flags: string[]; need: string[] }> = {
    sync: { flags: ['plan'], need: ['plan'] },
    gate: { flags: ['plan'], need: ['plan'] },
    approve: { flags: ['plan', 'mode'], need: ['plan'] },
    redesign: { flags: ['plan', 'task'], need: ['plan'] },
    start: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    done: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    block: { flags: ['plan', 'task'], need: ['plan', 'task'] },
    fail: { flags: ['plan', 'task'], need: ['plan', 'task'] },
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
};
const LOCK_RETRY_MS = 20;
const LOCK_WAIT_MS = 1500;
const LOCK_STALE_MS = 5000;
const HELD_CODES = new Set<unknown>(['EEXIST', 'EPERM', 'EBUSY']);

export class Refusal extends Error
{
    code: number;
    line: string;
    constructor(code: number, line: string) { super(line); this.code = code; this.line = line; }
}
const fold = (text: unknown): string => String(text).replace(/\s*\r?\n\s*/g, ' ');
const rootOf = (cwd: string, env: NodeJS.ProcessEnv): string => env.CLAUDE_PROJECT_DIR || layout.projectRootOf(cwd).project;
const slashed = (p: string): string => p.split(path.sep).join('/');
function relOf(root: string, dir: string): string
{
    const rel = path.relative(root, dir);
    return `${slashed(!rel || rel.startsWith('..') || path.isAbsolute(rel) ? dir : rel)}/`;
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
const CARD_RE = /^### Task ([1-9]\d*) - (.+)$/;
const CARD_LIKE_RE = /^### Task(?: |$)/;
const ESTIMATE_RE = /^\s*-\s*estimate:\s*(\d+)\s*m\b/i;
// Per line, whether it sits outside every fenced block: a fence's own lines and the lines between them are inside.
function outsideFences(lines: string[]): boolean[]
{
    let fence: string | null = null;
    return lines.map((line) =>
    {
        const marker = /^(`{3,}|~{3,})/.exec(line);
        if (fence) { if (marker && marker[1]?.[0] === fence) fence = null; return false; }
        if (marker) { fence = marker[1]?.[0] ?? null; return false; }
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
const tasksLine = (status: Status, suffix = ''): string => { const c = counts(status); return `Tasks: ${c.done} of ${c.total} done${suffix}`; };

const newTask = (id: string, title: string, estimateMin: number | null): Task => ({ id, title, status: 'todo', estimateMin, startedAt: null, doneAt: null,
    result: null, needs: null, why: null, card: null, by: null });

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

function takeLock(plan: PlanRef): string
{
    const lock = path.join(plan.dir, 'status.json.lock');
    const start = Date.now();
    let denied = 0;
    for (;;)
    {
        try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return lock; }
        catch (e)
        {
            const code = codeOf(e);
            if (!HELD_CODES.has(code)) throw new Refusal(4, `cannot write in ${plan.rel}: ${code || e}`);
            let age: number | null = null;
            try { age = Date.now() - fs.statSync(lock).mtimeMs; }
            catch
            {
                // No lock on disk: EEXIST means it was just let go, so the create runs again; EPERM or EBUSY twice
                // with no lock is the folder refusing the write (a deny-write ACL, an immutable folder) - exit 4.
                if (code !== 'EEXIST' && ++denied >= 2) throw new Refusal(4, `cannot write in ${plan.rel}: ${code}`);
            }
            if (age !== null && age > LOCK_STALE_MS) { removeQuiet(lock); continue; }
            if (Date.now() - start >= LOCK_WAIT_MS) throw new Refusal(4, 'status.json.lock is held - run the call again');
            if (age !== null || code !== 'EEXIST') sleep(LOCK_RETRY_MS);
        }
    }
}

const NOT_SCHEMA = (detail: string): string => `status.json is not a schema 1 status file: ${detail} - the user's to repair (the docs hook refuses a model's edit): ask them to fix the file, or to delete it and run sync (it rebuilds the tasks at todo)`;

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
    const lock = takeLock(plan);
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
        return { code: 0, out: [`plan-status: ${verb} ok - plan ${plan.id} (${plan.rel})`, ...linesOf(after), `Resume: ${resumeText(after)}`] };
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
function syncFromMarkdown(plan: PlanRef, status: Status, at: string): string | null
{
    if (fs.existsSync(path.join(path.dirname(plan.dir), `${plan.id}.md`))) return `a flat ${plan.id}.md holds this id`;
    let md: string;
    try { md = fs.readFileSync(plan.md, 'utf8'); }
    catch { return `no ${plan.id}.md in the plan folder`; }
    return syncTasks(status, parseCards(md), at);
}

function verbSync(plan: PlanRef, ctx: Ctx): Done
{
    return mutate(plan, 'sync', (status, c) =>
    {
        if (!c.created && status.approvedAt !== null && status.reopenedAt === null) return { refused: 'the plan is approved - redesign reopens it' };
        const refused = syncFromMarkdown(plan, status, c.at);
        return refused ? { refused } : { lines: (st) => [tasksLine(st)] };
    }, { ...ctx, createIfAbsent: true });
}

const GATE_LABELS = ['Oriented', 'Asked', 'Decisions', 'Scope', 'Existence', 'Passes', 'Findings', 'Gated'];
function verbGate(plan: PlanRef, ctx: Ctx): Done
{
    const text = String(ctx.stdin).replace(/\r/g, '').replace(/\s+$/, '');
    const got = parseStdin(text, GATE_LABELS);
    return mutate(plan, 'gate', (status, c) =>
    {
        const missing = GATE_LABELS.find((l) => !(l in got));
        if (missing) return { refused: `no ${missing}: line` };
        const [gatedLine = ''] = (got.Gated ?? '').split('\n');
        // The verdict is the Gated: line's own value; anything after it (a blank line, a next step) stays in the block.
        status.gate = { at: c.at, verdict: cut(gatedLine.trim(), CAPS.field), block: cut(text, CAPS.gate) };
        return { lines: (st) => [`Gated: ${fold(st.gate && st.gate.verdict)}`] };
    }, ctx);
}

const approvedLine = (st: Status): string => `Approved: ${st.approvedAt} - ${st.approval && st.approval.mode ? `mode ${st.approval.mode}` : `"${fold(st.approval && st.approval.words || '')}"`}`;
function verbApprove(plan: PlanRef, ctx: Ctx): Done
{
    const mode = ctx.flags.mode;
    if (mode !== undefined && !isApprovalMode(mode)) usage('--mode is session, agents or serial');
    const { words } = labelled(ctx.stdin, { words: CAPS.field });
    if (mode === undefined && words === undefined) usage('approve needs --mode session|agents|serial or a words: line');
    const approval: Approval = { mode: isApprovalMode(mode) ? mode : null, words: words || null };
    return mutate(plan, 'approve', (status, c) =>
    {
        if (c.created || status.approvedAt === null || status.reopenedAt !== null)
        {
            const refused = syncFromMarkdown(plan, status, c.at);
            if (refused) return { refused };
            if (!status.tasks.length) return { refused: 'no task' };
            status.approvedAt = c.at;
            status.reopenedAt = null;
        }
        status.approval = approval;     // R6: an approval already given only changes its mode or words
        return { lines: (st) => [approvedLine(st)] };
    }, { ...ctx, createIfAbsent: true });
}

function verbRedesign(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    const named = ctx.flags.task;
    return mutate(plan, 'redesign', (status, c) =>
    {
        if (status.reopenedAt !== null) return { refused: 'the design is already reopened' };
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        const flying = status.tasks.filter((t) => t.status === 'in_progress');
        if (named !== undefined)
        {
            if (!flying.some((t) => t.id === named)) return { refused: `task ${named} is not in_progress` };
            const other = flying.find((t) => t.id !== named);
            if (other) return { refused: `task ${other.id} is in_progress - finish or block it first` };
        }
        else if (flying[0]) return { refused: `task ${flying[0].id} is in_progress - name it with --task` };
        status.reopens.push({ at: c.at, why: why || null, approvedAt: status.approvedAt, gate: status.gate, task: named || null });
        status.reopenedAt = c.at;
        status.gate = null;
        const target = status.tasks.find((t) => t.id === named);
        if (named !== undefined && target) Object.assign(target, { status: 'todo', why: why || null });
        return { lines: [] };
    }, ctx);
}

function verbCursor(plan: PlanRef, ctx: Ctx): Done
{
    const { note } = labelled(ctx.stdin, { note: CAPS.field });
    if (note === undefined) usage('cursor needs a note: line');     // R8: never a cleared note
    return mutate(plan, 'cursor', (status) => { status.resume.note = note; return { lines: [] }; }, ctx);
}

function verbDecide(plan: PlanRef, ctx: Ctx): Done
{
    const { choice, precedent } = labelled(ctx.stdin, { choice: CAPS.field, precedent: CAPS.field });
    if (choice === undefined) usage('decide needs a choice: line');
    if (precedent === undefined) usage('decide needs a precedent: line');
    return mutate(plan, 'decide', (status, c) =>
    {
        status.decisions.push({ at: c.at, task: ctx.flags.task || null, choice, precedent });
        return { lines: [] };
    }, ctx);
}

function verbDeviate(plan: PlanRef, ctx: Ctx): Done
{
    const { what, why, asked } = labelled(ctx.stdin, { what: CAPS.field, why: CAPS.field, asked: CAPS.field });
    if (what === undefined) usage('deviate needs a what: line');
    if (why === undefined) usage('deviate needs a why: line');
    return mutate(plan, 'deviate', (status, c) =>
    {
        status.deviations.push({ at: c.at, task: ctx.flags.task || null, what, why, asked: asked || null });
        return { lines: [] };
    }, ctx);
}

function verbConformance(plan: PlanRef, ctx: Ctx): Done
{
    const { verdict, reviewer, skipped } = labelled(ctx.stdin, { verdict: CAPS.field, reviewer: CAPS.field, skipped: CAPS.field });
    if (reviewer === undefined && skipped === undefined) usage('conformance needs a reviewer: or a skipped: line');
    if (reviewer !== undefined && verdict === undefined) usage('conformance needs a verdict: line');    // R20
    return mutate(plan, 'conformance', (status, c) =>
    {
        status.conformance = { at: c.at, verdict: verdict || 'skipped', reviewer: reviewer || null, skipped: skipped || null };
        return { lines: (st) => [`Conformance: ${fold(st.conformance && st.conformance.verdict)}`] };
    }, ctx);
}

function verbComplete(plan: PlanRef, ctx: Ctx): Done
{
    const { suite } = labelled(ctx.stdin, { suite: CAPS.result });
    if (suite === undefined) usage('complete needs a suite: line');
    return mutate(plan, 'complete', (status, c) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        if (status.reopenedAt !== null) return { refused: 'the design is reopened - approve it again first' };     // R7
        const flying = status.tasks.find((t) => t.status === 'in_progress');
        if (flying) return { refused: `task ${flying.id} is in_progress` };
        const open = status.tasks.filter((t) => t.status !== 'done').map((t) => t.id);
        if (open.length && !ctx.flags['with-open'])
            return { refused: `${open.length === 1 ? `task ${open[0]} is` : `tasks ${open.join(', ')} are`} not done - finish or drop them, or pass --with-open` };
        status.completedAt = c.at;
        status.completion = { suite, open };
        status.resume.next = null;
        return { keepNext: true, lines: (st) => [`Completed: ${st.completedAt}`] };
    }, ctx);
}

// ---- the task verbs (spec 3's rows; the plan's Task 5) ----

const minutesBetween = (from: string, to: string): number => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));
// `Tasks: <done> of <total> done - task <id> <word>`, and for done its estimate and the minutes taken.
function taskLine(st: Status, id: string | undefined, word: string): string
{
    const t = st.tasks.find((x) => x.id === id);
    let suffix = ` - task ${id} ${word}`;
    if (t && word === 'done')
    {
        if (t.estimateMin !== null) suffix += `, ${t.estimateMin}m estimated`;
        if (t.startedAt && t.doneAt) suffix += `, ${minutesBetween(t.startedAt, t.doneAt)}m taken`;
    }
    return tasksLine(st, suffix);
}

// A task verb: the approval rule, then the verb's own move on the task --task names.
interface Move { refused?: string; warn?: string[] }
function taskVerb(plan: PlanRef, ctx: Ctx, verb: string, move: (t: Task, c: Ctx, status: Status) => Move | null): Done
{
    const id = ctx.flags.task;
    return mutate(plan, verb, (status, c) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        const t = status.tasks.find((x) => x.id === id);
        if (!t) return { refused: `unknown task ${id}` };
        const r = move(t, c, status);
        if (r && r.refused) return r;
        return { lines: (st) => [taskLine(st, id, st.tasks.find((x) => x.id === id)?.status ?? ''), ...(r && r.warn ? r.warn : [])] };
    }, ctx);
}

function verbStart(plan: PlanRef, ctx: Ctx): Done
{
    const session = ctx.env.CLAUDE_CODE_SESSION_ID || null;
    return taskVerb(plan, ctx, 'start', (t, c) =>
    {
        if (t.status === 'done') return { refused: `task ${t.id} is done - reopen it first` };
        if (t.status === 'in_progress')
            return { warn: t.by && session && t.by !== session ? [`!! task ${t.id} was started by another session (${t.by.slice(0, 8)})`] : [] };
        t.status = 'in_progress';
        if (t.startedAt === null) t.startedAt = c.at;
        t.by = session;
        return null;
    });
}

function verbDone(plan: PlanRef, ctx: Ctx): Done
{
    const { result } = labelled(ctx.stdin, { result: CAPS.result });
    if (result === undefined) usage('done needs a result: line');
    return taskVerb(plan, ctx, 'done', (t, c) =>
    {
        if (t.status === 'done') return null;        // nothing to change: the stored result is kept
        if (t.status === 'todo' || t.status === 'failed') return { refused: `task ${t.id} is ${t.status} - start it first` };
        Object.assign(t, { status: 'done', doneAt: c.at, result });
        return null;
    });
}

function verbBlock(plan: PlanRef, ctx: Ctx): Done
{
    const { needs } = labelled(ctx.stdin, { needs: CAPS.field });
    return taskVerb(plan, ctx, 'block', (t) =>
    {
        if (t.status !== 'in_progress') return { refused: `task ${t.id} is not in_progress` };
        Object.assign(t, { status: 'blocked', needs: needs || null });
        return null;
    });
}

function verbFail(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    return taskVerb(plan, ctx, 'fail', (t) =>
    {
        if (t.status !== 'in_progress' && t.status !== 'blocked') return { refused: `task ${t.id} is not in_progress or blocked` };
        Object.assign(t, { status: 'failed', why: why || null });
        return null;
    });
}

function verbReopen(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    return taskVerb(plan, ctx, 'reopen', (t) =>
    {
        if (t.status !== 'done') return { refused: `task ${t.id} is not done` };
        Object.assign(t, { status: 'in_progress', doneAt: null, why: why || null });
        return null;
    });
}

function verbDrop(plan: PlanRef, ctx: Ctx): Done
{
    const { why } = labelled(ctx.stdin, { why: CAPS.field });
    const id = ctx.flags.task;
    return mutate(plan, 'drop', (status, c) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        const t = status.tasks.find((x) => x.id === id);
        if (!t) return { refused: `unknown task ${id}` };
        if (t.status !== 'todo' && t.status !== 'failed') return { refused: `task ${id} is not todo or failed` };
        status.tasks = status.tasks.filter((x) => x !== t);
        status.dropped.push({ id: t.id, title: t.title, at: c.at, why: why || null });
        status.retiredIds.push(t.id);
        return { lines: (st) => [tasksLine(st, ` - task ${id} dropped`)] };
    }, ctx);
}

const ADDED_HEADING_RE = /^### Task - (.+)$/;
function verbAddTask(plan: PlanRef, ctx: Ctx): Done
{
    const text = String(ctx.stdin).replace(/\r/g, '').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
    const heading = ADDED_HEADING_RE.exec(text.split('\n')[0] || '');
    return mutate(plan, 'add-task', (status) =>
    {
        if (status.approvedAt === null) return { refused: 'the plan is not approved' };
        if (!heading) return { refused: "the heading is '### Task - <title>' - the script gives the id" };
        const parsed = parseCards(text.replace(/^### Task - /, '### Task 1 - '));
        const first = parsed.cards[0];
        const estimateMin = first ? first.estimateMin : null;
        if (estimateMin === null && status.tasks.some((t) => t.estimateMin !== null)) return { refused: 'the other tasks carry an estimate and this card has none' };
        const used = [...status.tasks.map((t) => t.id), ...status.retiredIds, ...status.dropped.map((d) => d.id)].map(Number);
        const id = String(used.length ? Math.max(...used) + 1 : 1);
        const added = { ...newTask(id, (heading[1] ?? '').trim(), estimateMin), card: cut(text, CAPS.card) };
        const after = ctx.flags.after === undefined ? -1 : status.tasks.findIndex((t) => t.id === ctx.flags.after);
        status.tasks.splice(after < 0 ? status.tasks.length : after + 1, 0, added);
        return { lines: (st) => [tasksLine(st, ` - task ${id} added`)] };
    }, ctx);
}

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

function verbShow(plan: PlanRef, ctx: Ctx): Done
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

function verbResume(plan: PlanRef, ctx: Ctx): Done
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

export function parseCall(command: unknown): { verb: string; plan: string | null; task: string | null } | null
{
    if (typeof command !== 'string' || !command) return null;
    const m = CALL_RE.exec(command);
    if (!m) return null;
    const words = wordsOf(command.slice(m.index + m[0].length));
    const verb = words[0];
    if (verb === undefined || ![...VERBS.write, ...VERBS.read].includes(verb)) return null;
    const valueOf = (flag: string): string | null => { const i = words.indexOf(flag); return i >= 0 && i + 1 < words.length ? words[i + 1] ?? null : null; };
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

function verbCheck(ctx: Ctx): Done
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

function verbList(ctx: Ctx): Done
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
function needPlan(ctx: Ctx): PlanRef
{
    if (ctx.plan === undefined) throw new Refusal(2, `${ctx.verb} needs --plan <ref>`);
    return ctx.plan;
}

// The verbs this engine answers, each by its handler.
const HANDLERS: Record<string, Handler> = {
    sync: (ctx) => verbSync(needPlan(ctx), ctx),
    gate: (ctx) => verbGate(needPlan(ctx), ctx),
    approve: (ctx) => verbApprove(needPlan(ctx), ctx),
    redesign: (ctx) => verbRedesign(needPlan(ctx), ctx),
    cursor: (ctx) => verbCursor(needPlan(ctx), ctx),
    decide: (ctx) => verbDecide(needPlan(ctx), ctx),
    deviate: (ctx) => verbDeviate(needPlan(ctx), ctx),
    conformance: (ctx) => verbConformance(needPlan(ctx), ctx),
    complete: (ctx) => verbComplete(needPlan(ctx), ctx),
    start: (ctx) => verbStart(needPlan(ctx), ctx),
    done: (ctx) => verbDone(needPlan(ctx), ctx),
    block: (ctx) => verbBlock(needPlan(ctx), ctx),
    fail: (ctx) => verbFail(needPlan(ctx), ctx),
    reopen: (ctx) => verbReopen(needPlan(ctx), ctx),
    'add-task': (ctx) => verbAddTask(needPlan(ctx), ctx),
    drop: (ctx) => verbDrop(needPlan(ctx), ctx),
    show: (ctx) => verbShow(needPlan(ctx), ctx),
    resume: (ctx) => verbResume(needPlan(ctx), ctx),
    check: (ctx) => verbCheck(ctx),
    list: (ctx) => verbList(ctx),
};

function parseArgs(argv: string[]): { flags: Flags; rest: string[] }
{
    const flags: Flags = {};
    const rest: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i] ?? '';
        if (!a.startsWith('--')) { rest.push(a); continue; }
        const name = a.slice(2);
        if (VALUE_FLAGS.includes(name))
        {
            const v = argv[i + 1];
            if (v === undefined || v.startsWith('--')) throw new Refusal(2, `--${name} needs a value`);
            flags[name] = v;
            i++;
        }
        else if (BOOL_FLAGS.includes(name)) flags[name] = true;
        else throw new Refusal(2, `unknown flag ${a}`);
    }
    return { flags, rest };
}

// A verb's label flags taken out of its arguments and added to its stdin as `label: text` lines, after what stdin
// carries; a label given both ways is refused, never merged.
function labelFlags(verb: string, args: string[], stdin: string): { args: string[]; stdin: string }
{
    const labels = LABEL_FLAGS[verb] || [];
    const kept: string[] = [];
    const given: string[] = [];
    for (let i = 0; i < args.length; i++)
    {
        const arg = args[i] ?? '';
        const m = /^--([A-Za-z][\w-]*)(?:=([\s\S]*))?$/.exec(arg);
        const name = m && labels.includes(m[1] ?? '') ? m[1] : null;
        if (!m || !name) { kept.push(arg); continue; }
        const v = m[2] !== undefined ? m[2] : args[i + 1];   // --note x, or --note=x
        if (m[2] === undefined) { if (v === undefined || v.startsWith('--')) throw new Refusal(2, `--${name} needs a value`); i++; }
        if (given.some((g) => g.startsWith(`${name}: `))) throw new Refusal(2, `${name}: given twice - as --${name} twice`);
        if (name in parseStdin(stdin, [name])) throw new Refusal(2, `${name}: given twice - as --${name} and on stdin`);
        // a line of the value opening another label would start that label (parseStdin) - refused, never stored half
        const opens = String(v).split(/\r?\n/).slice(1).map((l) => (/^([A-Za-z][\w-]*):/.exec(l) || [])[1]).find((l) => l !== undefined && labels.includes(l));
        if (opens) throw new Refusal(2, `--${name} holds a line opening ${opens}: - pass it as its own label`);
        given.push(`${name}: ${v}`);
    }
    if (!given.length) return { args: kept, stdin };
    const head = String(stdin || '');
    return { args: kept, stdin: `${head}${head && !head.endsWith('\n') ? '\n' : ''}${given.join('\n')}\n` };
}

// The engine as a function: never throws, never exits.
export function run(argv: string[], { now = () => new Date(), stdin = '', cwd = process.cwd(), env = process.env }: { now?: () => Date; stdin?: string; cwd?: string; env?: NodeJS.ProcessEnv } = {}): Result
{
    const lines = (out: string[] | undefined): string => (out && out.length ? `${out.join('\n')}\n` : '');
    try
    {
        const [verb, ...args] = argv;
        const all = [...VERBS.write, ...VERBS.read];
        if (!verb) throw new Refusal(2, `no verb - one of ${all.join(', ')}`);
        if (!HANDLERS[verb]) throw new Refusal(2, `unknown verb '${verb}'`);
        const taken = labelFlags(verb, args, stdin);
        const { flags, rest } = parseArgs(taken.args);
        if (rest.length)
        {
            const m = /^([A-Za-z][\w-]*):/.exec(rest[0] ?? '');
            const hint = m && (LABEL_FLAGS[verb] || []).includes(m[1] ?? '') ? ` - pass ${m[1]}: on stdin or as --${m[1]} <text>` : '';
            throw new Refusal(2, `${verb} takes no argument '${rest[0]}'${hint}`);
        }
        const takes = TAKES[verb];
        if (!takes) throw new Refusal(2, `unknown verb '${verb}'`);
        for (const f of Object.keys(flags)) if (!takes.flags.includes(f)) throw new Refusal(2, `${verb} takes no --${f}`);
        if (verb === 'check' && Boolean(flags.plan) === Boolean(flags.all)) throw new Refusal(2, 'check needs --plan <ref> or --all');
        for (const f of takes.need) if (flags[f] === undefined) throw new Refusal(2, `${verb} needs --${f} <${f === 'plan' ? 'ref' : 'id'}>`);
        const ctx: Ctx = { verb, flags, stdin: taken.stdin, cwd, env, at: stamp(now()), root: rootOf(cwd, env) };
        if (flags.plan !== undefined)
        {
            const plan = resolvePlan(flags.plan, { cwd, env });
            if (!plan.ok) throw new Refusal(2, plan.why);
            ctx.plan = plan;
        }
        const r = HANDLERS[verb](ctx);
        return { code: r.code, out: lines(r.out), err: r.err ? `${r.err}\n` : '' };
    }
    catch (e)
    {
        if (e instanceof Refusal) return { code: e.code, out: '', err: `plan-status: ${fold(e.line)}\n` };
        return { code: 4, out: '', err: `plan-status: ${fold(messageOf(e) || e)}\n` };
    }
}

// What the CLI hands a verb as stdin: a pipe or a file for a verb that reads one, never a terminal - a read of a
// terminal waits for Ctrl-D, and approve --mode or block are valid with nothing piped.
export function stdinFor(argv: string[], { isTTY, read }: { isTTY: boolean | undefined; read: () => string }): string
{
    if (argv[0] === undefined || !STDIN_VERBS.includes(argv[0]) || isTTY) return '';
    try { return read(); }
    catch { return ''; }
}

if (IS_MAIN)
{
    const argv = process.argv.slice(2);
    const stdin = stdinFor(argv, { isTTY: process.stdin.isTTY, read: () => fs.readFileSync(0, 'utf8') });
    try { layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout); }
    catch { /* the defaults stand */ }
    const r = run(argv, { stdin });
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
}
