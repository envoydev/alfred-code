// The shapes of the process edge (install/runtime.mts).
import type { ChildProcess, SpawnOptions, SpawnSyncOptions } from 'node:child_process';

export type Env = NodeJS.ProcessEnv;
export type CommandOptions = SpawnSyncOptions & SpawnOptions;
export type StringCommandOptions = CommandOptions & { encoding: BufferEncoding };
export interface CommandResult<Out extends string | Buffer = string | Buffer>
{
    status: number | null; signal?: NodeJS.Signals | null | undefined; stdout: Out; stderr: Out; error?: Error | undefined;
}
type Resolve = (cmd: string, env?: Env) => string;
type SpawnSeam = (cmd: string, args: readonly string[], opts: CommandOptions) => CommandResult;
type SpawnAsyncSeam = (cmd: string, args: readonly string[], opts: CommandOptions) => ChildProcess;
export interface PlanSeams { platform?: string | undefined; resolve?: Resolve | undefined }
export interface SpawnSeams extends PlanSeams { spawn?: SpawnSeam | undefined }
export interface SpawnAsyncSeams extends PlanSeams { spawn?: SpawnAsyncSeam | undefined }
export interface ToolOptions extends SpawnSeams { cwd?: string | undefined; env?: Env | undefined }
export interface LocateSeams extends PlanSeams { env?: Env | undefined }
export interface SourceOptions { repoUrl: string; tmpdir?: string }
export type CommandPlan =
    | { cmd: string; args: readonly string[]; opts: CommandOptions; why?: undefined }
    | { why: string; cmd?: undefined; args?: undefined; opts?: undefined };
