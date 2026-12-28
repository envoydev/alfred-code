// The shapes the gate passes around.
import type { LegConfig, LegResult } from '../gate-leg.mts';
import type { LEG_TIMEOUT_MS } from './constants.mts';

export type Env = NodeJS.ProcessEnv;
export type LegName = keyof typeof LEG_TIMEOUT_MS;
export interface Options
{
    legs: string[] | null;
    ref: string;
    force: boolean;
    keep: boolean;
    prePush: boolean;
    installHook: boolean;
    uninstallHook: boolean;
    tests: string[] | null;
    rest: string[];
}
interface SharedFolder { enabled?: boolean; mode?: string; path?: string }
// One record of `prlctl list -i -j`: the members the gate reads.
export interface VmInfo
{
    State?: string;
    Home?: string;
    Hardware?: { cpu?: { cpus?: number } };
    'Host Shared Folders'?: { enabled?: boolean; [name: string]: SharedFolder | boolean | undefined };
}
export interface FindNodeSeams
{
    current?: string;
    version?: string;
    env?: Env;
    home?: string;
    exists?: (file: string) => boolean;
    list?: (dir: string) => string[];
}
export interface RestoreSeams
{
    timeoutMs?: number;
    run?: (args: string[], opts?: { timeout?: number }) => string;
    info?: (vm: string) => VmInfo;
    sleep?: (ms: number) => unknown;
    now?: () => number;
}
export interface DownProbes
{
    state?: (vm: string) => string;
    ready?: (vm: string) => Promise<boolean>;
    boot?: (vm: string) => Promise<string>;
}
export interface Share { name: string; hostPath: string; guestPath: string }
// The leg's own RESULT line, as another process wrote it: any member may be missing.
export type LegSaid = Partial<LegResult>;
export interface LegRun
{
    reasons?: string[];
    note?: string;
    code?: number | null;
    result?: LegSaid | null;
    timedOut?: boolean;
    limitMs?: number;
}
export interface Verdict { leg: string; ok: boolean; reasons: string[]; note: string; result?: LegSaid | undefined }
// What every leg's config carries; a leg adds its own bundle, work dir and temp dir.
type SharedConfig = Omit<LegConfig, 'bundle' | 'work' | 'tempDir'>;
export interface Context
{
    id: string;
    root: string;
    runDir: string;
    cleanups: (() => void)[];
    cleanEnv: (env: Env) => Env;
    legs: string[];
    othersDone: (leg: string) => Promise<unknown>;
    winWorkers: number;
    nodeMajor: number | null;
    legScript: string;
    bundle: string;
    log: (leg: string) => string;
    legCfg: SharedConfig;
}
export type LegRunner = (ctx: Context) => Promise<LegRun>;
// One run of the gate: `branch` is what the clone checks out (a tag push gets a placeholder); `label` is what the run prints.
export interface RunOptions { root: string; sha: string; branch: string; label?: string; legs: string[]; force: boolean; keep: boolean; tests?: string[] | null }
// What runAfterOthers takes: the leg that waits, the legs it waits for, how to wait for them, how to start the leg and
// where to say that it waits. `T` is what the leg's run resolves to.
export interface AfterOthers<T>
{
    leg: string;
    others: string[];
    finished: () => Promise<unknown>;
    start: () => Promise<T>;
    say: (line: string) => void;
}
