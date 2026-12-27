// The shapes of the apply chain (scripts/apply-plan/): the options of each mode, as the command line gives them.
import type { Detected } from '../stack-select-command.mts';
import type { MODE, REPORT_PATTERNS } from './constants.mts';

/** The walk's answers the installer call rests on, one flag of `plan` each. */
export interface Answers
{
    keepPins: boolean; scopeOf: string[]; docsVersioning?: string; instructionsFile?: string; instructionsAt?: string;
    memory?: string; memoryCopy: boolean; seatsRoute?: string; agents?: string; agentsMine?: string; keptForChild: string[]; otherChanges: number;
}
export interface CheckOptions { repo: string; selection: string; hooksAnswered: boolean; graph?: string; detected?: Detected; grouped?: boolean }
export type ReportKind = keyof typeof REPORT_PATTERNS;
export interface ReportOptions { log: string; delta: string; for: ReportKind }
export interface FinalOptions { installed: string; accepted: string; out: string; graph?: string }
export interface PlanOptions { repo: string; installed: string; selectionTxt: string; picked: string; scope: string; root?: string; deltaOut: string; answers: Answers }
export type Parsed = ({ mode: typeof MODE.check } & CheckOptions) | ({ mode: typeof MODE.plan } & PlanOptions) | ({ mode: typeof MODE.report } & ReportOptions) | ({ mode: typeof MODE.final } & FinalOptions);

/** What changes the install and what the run leaves off, as `derive-state --delta` derives it. */
export interface Delta { add: string[]; drop: string[]; keptOff: string[]; keepParked: string[] }
/** Whether each instructions answer differs from what the project has. */
export interface InstructionsChange { name: boolean; place: boolean }
