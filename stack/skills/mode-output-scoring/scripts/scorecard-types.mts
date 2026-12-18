// scorecard-types.mts - the shapes scorecard-command.mts and its parts share: a call, a rubric, a grade, a round, rounds.log and a scoring.json.
// The hook modules this script loads by a computed path - layout.mts and the plan-status.js entry - and the members it calls on them.
export interface PlanOf
{
    shape: string;
    md: string;
    dir: string;
    id: string;
}
export interface Loader
{
    applyVariables(projectRoot: string): void;
    projectRootOf(start: string): { checkout: string };
    variablesOf(projectRoot: string, options: { env: NodeJS.ProcessEnv }): { values: NodeJS.ProcessEnv };
    planOf?: (target: string) => PlanOf | null;
    runBookKey?: (docsAbs: string) => string;
}
export interface PlanEngine
{
    writeWhole: (file: string, text: string) => void;
    stamp: (date: Date) => string;
}

// What the script reads from a call, a rubric, a score file, rounds.log and a scoring.json.
export interface Args
{
    _: string[];
    self?: boolean;
    auto?: boolean;
    rubric?: string;
    output?: string;
    root?: string;
    session?: string;
    slug?: string;
    target?: string;
    level?: string;
    rounds?: string;
    end?: string;
    stall?: string;
    floor?: boolean;
    spend?: string;
    choice?: string;
    'regrade-of'?: string;
    'retry-of'?: string;
    [flag: string]: string | boolean | string[] | undefined;
}
export interface RubricCheck
{
    points: number;
    na: string | null;
}
export interface Rubric
{
    output: unknown;
    checks: Record<string, RubricCheck>;
}
export interface CheckRow
{
    id: string;
    result: string;
    evidence: string;
}
export interface Finding
{
    id: string;
    severity: string;
    title: string;
    missing: string[];
    needs: string[];
    closable: boolean;
}
export interface FindingLine
{
    severity: string;
    title: string;
    disposition: string;
    needs: string[];
}
export interface DiscardedFinding
{
    id: string;
    severity: string;
    missing: string[];
}
export interface GradeBase
{
    exit: number;
    total: number | null;
    verdict: string | null;
    blockers: number;
    open: string[];
    fixable: string[];
    flipped: string[];
    ceiling: number | null;
    needs: string[];
    discarded: DiscardedFinding[];
    findings: FindingLine[];
}
export interface BadGrade extends GradeBase
{
    exit: 2 | 3;
    why: string;
    total: null;
    verdict: null;
    ceiling: null;
}
export interface OkGrade extends GradeBase
{
    exit: 0 | 1;
    total: number;
    verdict: 'pass' | 'fail';
    ceiling: number;
    blocked: string[];
    // a SELF grade whose uncapped total reached the level: it would have passed, and the cap holds it back
    selfHeld: boolean;
}
export type GradeResult = BadGrade | OkGrade;
export interface GradeInput
{
    scoreText: unknown;
    rubric: Rubric;
    level?: number;
    self?: boolean;
}
export interface GradeLine
{
    attempt: number;
    round: number;
    id: string;
    kind: string | null;
    of: string | null;
}
export interface RoundsLog
{
    output: string | null;
    target: string | null;
    grades: GradeLine[];
    released: string | null;
    accepted: boolean;
    final: string | null;
    bought: string[];
    offered: string[];
    fixing: { id: string; at: number } | null;
    newest: string;
}
export interface SlugContext
{
    root: string;
    slug: string;
    session: string;
    self: boolean;
    folder: string;
    logFile: string;
    dataRel: string;
}
export interface Round
{
    round: number;
    id: string;
    attempt: number;
    firstCounted: string | null;
    findings: FindingLine[];
    grades: GradeLine[];
    valid: OkGrade[];
    self: boolean;
    draft: string;
    value: number | null;
    ceiling: number | null;
    needs: string[];
    blocker: boolean;
    blocked: string[];
    open: string[];
    fixable: string[];
    discarded: string[];
    selfHeld: boolean;
}
export type GradedRound = Round & { value: number; ceiling: number };
export type FixOutcome = { incomplete: string; round?: never; line?: never } | { round: Round; line: string; incomplete?: never };
export interface ScoringEntry
{
    round: number;
    at: string | null;
    total: number | null;
    severities: { BLOCKER: number; MATERIAL: number; MINOR: number };
    id: string;
    attempt: number;
    self: boolean;
    accepted: boolean;
    rubric: string;
    level: number;
    findings: FindingLine[];
}
export interface ScoringRound
{
    id: string;
    attempt: number;
    self: boolean;
    value: number | null;
    findings: FindingLine[];
    at: string | null;
    rubric: string;
    level: number;
}
export interface ScoringDoc
{
    schema: number;
    scale: number;
    released: number | null;
    rounds: ScoringEntry[];
    output: string | null;
    releasedBefore: number | null;
    status: string;
}
export interface OutputSpec
{
    rubric: string;
    runs: 'rounds' | 1;
    automatic: boolean;
    skills: string[];
    seats: string[];
    docs: string[];
}
