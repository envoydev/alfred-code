// The shapes of a run, its windows, the claims and their results.
import type { Grader, Mark } from '../skill-comply.mts';
import type { CLOSES, STATE_SOURCES } from './constants.mts';

export type StateSource = keyof typeof STATE_SOURCES;

export interface RunEvent { tool: string; input: { skill?: unknown; text?: string } & Record<string, unknown>; ts?: number | null }
export interface Run { events: RunEvent[]; marks: Mark[]; bad: number; users?: string[]; lastMessage?: string | undefined }
export interface Window { from: number; to: number; mark?: number; end?: number; at?: number; partial?: boolean }
export type FormName = keyof typeof CLOSES;
export type Conditions = Record<string, string>;
export interface Opens
{
    session?: true; turn?: true; skill?: unknown; event?: unknown; seat?: string;
    from?: unknown; lookback?: number | 'session'; first?: boolean; when?: Conditions; unless?: Conditions;
}
export interface WindowSpec { opens?: 'session' | 'turn' | Opens | undefined; closes?: string }
export interface Step
{
    id: string; type?: string; graders?: Grader[] | undefined; session?: false | { said?: string };
    from_expect?: string; step?: string; source?: StateSource; match?: Conditions;
    before?: unknown; perEvent?: unknown; keeps?: number; tie?: { row: string; open: string; capture: string };
    [grader: string]: unknown;
}
export interface GradedStep
{
    id: string; verdict: string;
    results: { name?: string; type?: string; skipped?: boolean; explanation?: string | null | undefined }[];
}
export interface GradeResult { steps: GradedStep[]; skipped: number }
export interface StateStep extends Step { source: StateSource; match: Conditions }
export interface Claim
{
    id: string; area: string; claim: string; source: { file: string; marker: string };
    window: WindowSpec; steps: Step[]; matchers?: Record<string, unknown>;
}
// meta/conformance.json as it is read, before a claim of it is checked.
export interface ClaimsFile { matchers?: Record<string, unknown>; claims?: Claim[] }
// What a grader or the lint reads of a claim: a claim built by hand may leave the rest out.
export type GradedClaim = Pick<Claim, 'id' | 'area' | 'window' | 'steps' | 'matchers'>;
export type CitedClaim = Pick<Claim, 'id' | 'source'>;
export interface Expectation { steps: Step[]; matchers?: Record<string, unknown>; window?: string; skill?: unknown }
export interface StateRow { ts?: number | null | undefined; [field: string]: unknown }
export interface BundleState { history: StateRow[] | null; scoring: StateRow[] | null; ledger: StateRow[] | null; missing: Record<string, string> }
export interface Seat { agentType: string | null; run: Run }
export interface Bundle { sid?: string; dataRoot?: string | null; session: { main: Run; seats?: Seat[] }; state?: BundleState }
export interface ClaimResult
{
    id: string; area: string; applied: number; held: number; violated: number; notVisible: number; partial: number;
    missing: string; locators: string[];
}
export type Bad = (why: string) => never;
