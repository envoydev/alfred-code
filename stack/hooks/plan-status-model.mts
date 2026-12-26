// The shapes of the plan-status engine: status.json as docs/plan-folder-contract.md gives it, a call and its answer, a plan's
// cards, the Time section and the wip route's records. Nothing here runs. A member of `Status` is a `type`, not an interface:
// the file-order pass takes it as a Record, and an interface has no index signature.

export type TaskState = 'todo' | 'in_progress' | 'blocked' | 'done' | 'failed';
// The build mode an approval records. `serial` is serial seats: one implementer seat at a time in the shared tree, so a resume never reads it as the parallel `agents`.
export type ApprovalMode = 'session' | 'agents' | 'serial';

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
    waited: boolean;
    [key: string]: unknown;
}
type Gate = { at: string; verdict: string; block: string };
export type Approval = { mode: ApprovalMode | null; words: string | null };
type Resume = { note: string | null; next: string | null; at: string };
type Conformance = { at: string; verdict: string; reviewer: string | null; skipped: string | null };
type Completion = { suite: string | null; open: string[] };
type Reopen = { at: string; why: string | null; approvedAt: string | null; gate: Gate | null; task: string | null };
type Dropped = { id: string; title: string; at: string; why: string | null };
type Decision = { at: string; task: string | null; choice: string; precedent: string };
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
    'wip-branch'?: string;
    waited?: boolean;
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
// What a verb needs: its flags, and the ones it cannot run without.
export interface VerbTakes { flags: string[]; need: string[] }
export interface Done { code: number; out: string[]; err?: string }
export interface Change { refused?: string; keepNext?: boolean; lines?: string[] | ((status: Status) => string[]) }
// What a task verb's own move says: a refusal, or lines to print after the write.
export interface Move { refused?: string; warn?: string[] }
export interface Result { code: number; out: string; err: string }
export type Handler = (ctx: Ctx) => Done;

// A plan's status for a verb that only reads, or its finished answer.
export type Read = { status: Status; answer?: undefined } | { answer: Done; status?: undefined };
// A plan folder as layout.planFiles lists it; a flat plan has no dir.
export interface FolderPlan { id: string; shape: 'folder'; md: string; dir: string; mtimeMs: number }
// A plan-status call as the hooks read it out of a shell command's text.
export interface ParsedCall { verb: string; plan: string | null; task: string | null }

// A card of a plan's Markdown, and what the reader makes of the whole document.
export interface Card { id: string; title: string; estimateMin: number | null }
export interface ParsedCards { title: string | null; cards: Card[]; problems: string[] }
export type Counts = Record<'total' | TaskState, number>;

// A document with its Time section written, or why it was left; and where the one section sits in a document's lines.
export type Splice = { ok: true; text: string } | { ok: false; why: string };
export type Found = { kind: 'none' } | { kind: 'refused'; why: string } | { kind: 'found'; from: number; to: number };
// The plan document as the engine may write it, or why it may not.
export type DocumentRead = { ok: true; text: string } | { ok: false; why: string };

// The wip route (stack-auto-run plan, task 4). A path to the hash of its text in the working tree; null where the file is gone.
export type PathHashes = Record<string, string | null>;
export interface MovePlan { move: string[]; mixed: string[]; kept: Array<[string, string]> }
// What the tree held when a task started, and one branch a session's `fail --wip-branch` vouched for.
// `tasks` snapshots every other task of the plan as the record was taken: its status, startedAt and doneAt. A task whose snapshot
// still reads the same at `fail` did nothing since; any other, and a task the snapshot lacks, overlapped the task. A task that resumes after a block keeps the record and stamps `resumedAt`: a resume changes none of the snapshot's fields.
export interface TaskSnap { status: string; startedAt: string | null; doneAt: string | null }
export interface StartRecord { session: string; plan: string; task: string; at: string; head: string; tasks: Record<string, TaskSnap>; dirty: PathHashes; resumedAt?: string }
export interface BranchRecord { branch: string; plan: string; task: string; at: string }
export interface GitOut { status: number | null; stdout: string }
// What the other tasks of a plan hold of the changed paths (path -> their ids), and the ones that cannot be told from the failed task.
export interface Held { held: Map<string, string>; unresolved: string[] }
export interface Peer { id: string; now: TaskSnap | null; droppedAt: string | null }
