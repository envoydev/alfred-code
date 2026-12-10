


export const SCHEMA = 1;
export const MAX_BYTES = 1048576;
// What `resume` prints at most. Claude Code reads back 30,000 characters of a shell result by default
// (BASH_MAX_OUTPUT_LENGTH, code.claude.com/docs/en/env-vars); past it the session gets a file and a preview, and the
// PF1 A/B (2026-11-14) saw a 60KB plan header reach it as a preview it never read. Past this, the long part is named
// for a Read instead of printed.
export const RESUME_MAX_CHARS = 24000;
export const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
const TASK_STATES = ['todo', 'in_progress', 'blocked', 'done', 'failed'] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const STATUSES: readonly string[] = TASK_STATES;
export const KEYS = ['schema', 'title', 'updatedAt', 'approvedAt', 'completedAt', 'tasks', 'reopenedAt', 'reopens',
    'retiredIds', 'dropped', 'gate', 'approval', 'resume', 'decisions', 'deviations', 'conformance', 'completion'];
export const TASK_KEYS = ['id', 'title', 'status', 'estimateMin', 'startedAt', 'doneAt', 'result', 'needs', 'why', 'card', 'by'];
export const CAPS = { result: 2000, field: 1000, card: 6000, gate: 4000 };
// The build mode an approval records. `serial` is serial seats: one implementer seat at a time in the shared tree, so a resume never reads it as the parallel `agents`.
const APPROVAL_MODES = ['session', 'agents', 'serial'] as const;
type ApprovalMode = typeof APPROVAL_MODES[number];
export const isApprovalMode = (v: unknown): v is ApprovalMode => APPROVAL_MODES.some((m) => m === v);
export const TASK_ID = /^[1-9]\d*$/;
export const LISTS = ['reopens', 'retiredIds', 'dropped', 'decisions', 'deviations'];
export const TEMP_STALE_MS = 60000;
export const RENAME_RETRIES = 5;
export const RENAME_RETRY_MS = 20;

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
export type Handler = (ctx: Ctx) => Done;
