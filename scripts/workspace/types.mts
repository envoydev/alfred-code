// The shapes the workspace verbs share.
import type * as ws from '../install/workspace.mts';

export type Out = (line: string) => void;
export type Verb = (out: Out) => void | Promise<void>;
export type IgnoreRow = ReturnType<typeof ws.readWorkspace>['view']['ignores'][number];
/** One project of the walk, the top one at depth 0. */
export type TreeRow = ReturnType<typeof ws.subtree>[number];
type Plan = NonNullable<ReturnType<typeof ws.readPlan>['plan']>;
/** A project's read-back through the installer's own --print-plan, or why there is none. */
export type BackRead = { file: string; plan: Plan; why?: undefined } | { why: string | undefined; file?: undefined; plan?: undefined };
/** One row of the plan, as `project:` prints it and the table repeats it. */
export interface PlanEntry { rel: string; scope: string; version: string; add: string; drop: string; asks: string[] }
/** A finished installer run, as its verdict is read. */
export interface UpdateRun { error?: Error | undefined; status: number | null; said: string }
// One row's outcome: its state, what is said before and after its line, and whether the rows below it are skipped.
export interface RowResult { state: string; before?: string[]; after?: string[]; blocks?: true }
export interface CascadeRun
{
    top: string;
    source: string;
    folder: string;
    out: Out;
    answers: Record<string, unknown>;
    skipped: Set<string>;
    byRel: Map<string, TreeRow>;
    /** The rels that have a row below them: their read-back is taken after their run. */
    parents: Set<string | null>;
    /** The plan file of each project whose read-back stands. */
    plans: Map<string, string>;
    blocked: Set<string>;
}
export interface Projection { source: string; snapshot: string; plans: Map<string, string>; parents: Set<string>; out: Out }
export type Carry = ReturnType<typeof ws.keepOnLeave>['carry'];
export type Chain = ReturnType<typeof ws.chain>;
export type Own = ReturnType<typeof ws.readWorkspace>;
