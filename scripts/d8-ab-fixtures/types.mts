// One generated file: `kind` names the generator, the rest are its arguments.
export interface GeneratorSpec { kind: string; path: string; seed: number; lines: number }
// A fixtures/d8-ab/<id>/task.json after `from` inheritance and the defaults.
export interface Task
{
    id: string;
    from: string | null;
    profile: string;
    base: string | null;
    also: string[];
    skills: string[];
    model: string;
    size: string | null;
    first: string | null;
    second: string | null;
    prompt: string;
    suite: string;
    rest: string;
    acceptance: string;
    acceptanceCount: number;
    oracle: string[];
    trigger: { text: string; files?: number; grep?: string };
    generate: GeneratorSpec | GeneratorSpec[] | null;
    rows: number[];
    expect: { A: Record<string, string>; B: Record<string, string>; notSeparatedIfSeat: number[] };
    estimate: number;
    cap: number;
    rubric: string[];
}
export interface Layer { layer: 'base' | 'files' | 'reference'; from: string; rel: string }
export interface RunOptions { cwd: string; env: NodeJS.ProcessEnv; log?: string | undefined }
export interface RunResult { status: number; output: string }
export interface CheckLine { ok: boolean; name: string; detail: string }
export interface Built { project: string; account: string; home: string; base: string; task: Task }
