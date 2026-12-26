// The shapes of a seeded run.

/** What a step's `env` entry adds to the run's environment: a name set to a value, or to undefined to remove it. */
export type EnvOverrides = Record<string, string | undefined>;
/** A step's flags: a list, or a function of (repo, work) for flags built from an earlier step. */
export type StepArgs = string[] | ((repo: string, work: string) => string[]);
/** What a case asks of `seedRun`, which says what each option does. */
export interface SeedRunOptions<Result, Step>
{
    plugins?: string;
    env?: EnvOverrides | EnvOverrides[];
    tools?: Record<string, string | null>;
    source?: string | null | (string | null)[];
    seed?: string | string[];
    args?: string[] | StepArgs[];
    cwds?: string[];
    prepare?: (repo: string, work: string) => void;
    inspect?: (repo: string) => Result;
    each?: (repo: string, step: number) => Step;
    failOk?: boolean;
    account?: boolean;
    scopeDefault?: string;
}
/** What a run answered: `out`, `code` and `err` are the last step's, `outs`, `codes`, `errs` and `steps` every step's. */
export interface SeedRunResult<Result, Step>
{
    calls: string[]; out: string; outs: string[]; steps: Step[]; codes: number[]; errs: string[]; result: Result; code: number; err: string;
}
/** What a failed `execFileSync` carries. */
export interface ExecFailure { stdout?: unknown; stderr?: unknown; status?: number | null }
