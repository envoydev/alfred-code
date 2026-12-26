// The shapes of plan-time.js: the kit's plan file, a flag of a call, the answers of the pure steps and the places a call works in. Nothing here runs.
export type StepState = 'pending' | 'in_progress' | 'done' | 'skipped';

interface PlanStep
{
    id: string;
    title: string;
    status: StepState;
    estimateMin: number;
    startedAt?: string | null;
    doneAt?: string | null;
    [key: string]: unknown;
}

interface PlanChange { at: string; kind: string; source: string; step?: string; note?: string }

// The file `.alfred-mods/plans/<slug>.json`, in the format claude-kit's `solve-task` skill describes.
export interface PlanFile
{
    version: number;
    slug: string;
    title: string;
    updatedAt: string;
    steps: PlanStep[];
    changes: PlanChange[];
    [key: string]: unknown;
}

export type StepFlag = { kind: 'start' | 'done' | 'skip' | 'waited'; id: string };
export type Flag = StepFlag | { kind: 'estimate'; id: string; min: number } | { kind: 'add'; title: string; min: number };

// One call: the plan document as typed, its flags in the order given and the `--now` text (null when none).
export interface Call { plan: string; flags: Flag[]; now: string | null }

export type Parsed = { call: Call } | { refused: string };
export type Applied = { plan: PlanFile } | { refused: string };
export type Created = { plan: PlanFile } | { refused: string };
export type Checked = { plan: PlanFile } | { why: string };

// Where a call works: the document's real path, its plan file and that file's folder, and the project's real root.
export interface Spot { real: string; planFile: string; dir: string; top: string }
