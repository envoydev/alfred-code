// The shapes the gate passes around.
import { LEG_TIMEOUT_MS } from './constants.mts';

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
// One record of `prlctl list -i -j`: the members this file reads.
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
// The leg's own RESULT line (gate-leg.mts verdict).
export interface LegResult
{
    ok?: boolean;
    reasons?: string[];
    node?: string;
    ms?: number;
    tests?: { tests: number; fail: number; skipped: number };
    missing?: string[];
    failed?: string[];
}
export interface LegRun
{
    reasons?: string[];
    note?: string;
    code?: number | null;
    result?: LegResult | null;
    timedOut?: boolean;
    limitMs?: number;
}
export interface Verdict { leg: string; ok: boolean; reasons: string[]; note: string; result?: LegResult | undefined }
interface LegConfig { gateRef: string; mainRef: string | null | undefined; branch: string; name: string; keep: boolean; tests: string[] | null; concurrency: number }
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
    legCfg: LegConfig;
}
export type LegRunner = (ctx: Context) => Promise<LegRun>;
