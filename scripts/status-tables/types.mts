import type { Runner } from '../variables-env.mts';

interface Reply { status: number | null; out: string; err: string; why: string }
export interface PluginRow { id: string; name: string; market: string; version: string; scope: string; enabled: boolean; errors: string[]; details: string[]; installPath: string }
export interface WorkspaceView { child: boolean; inWorkspace: boolean; own: Set<string>; ignored: string[]; ruleLines: string[]; lines: string[] }

export interface Ctx
{
    root: string;
    pluginRoot: string;
    env: NodeJS.ProcessEnv;
    /** A node script or `claude` call, bounded: `bound` caps the child, the time left caps `bound`. `why` is `timed out` when it never finished or never started. */
    go(argv: string[], bound?: number): Reply;
    /** The stdout of a child that must exit 0, else the area is unavailable. */
    must(argv: string[], bound?: number): string;
    script(rel: string, ...args: string[]): string[];
    /** The listing of `claude plugin list --json` for this project, or null without a usable CLI. Read once. */
    plugins(): PluginRow[] | null;
    workspace(): WorkspaceView;
    /** The core entry's marketplace key and whether the core row is enabled. */
    core(): { key: string; on: boolean };
    carried(): { skills: string[]; agents: string[] };
    /** The ms left of the whole call's 100 s. */
    left(): number;
}

/** What makes one run's context: the folders, the environment, the runner of its children and its clock. */
export interface CtxOptions { root: string; pluginRoot: string; run: Runner; env: NodeJS.ProcessEnv; now: () => number }

/** A hook table as settings and plugins write it: per event its groups, each with a matcher and its hooks. */
export type HookTable = Record<string, HookGroup[]>;
interface HookGroup { matcher?: string; hooks?: { type?: string; command?: string }[] }

/** What `library-check.js --json` prints. */
export interface LibraryCheck
{
    version?: string;
    sourceVersion?: string;
    rows?: { kind: string; name: string; state: string; mode?: string }[];
    invalid?: number;
    stale?: boolean;
    blocked?: { skill: string; mode: string; rules: string[] }[];
    unrecorded?: string[];
}

/** Where a generated doc's `captured` cell comes from: its stamp, its coverage bar, or the files of a folder. */
export type CapturedFrom = 'stamp' | 'bar' | 'dir';

/** The parsed `--areas` value. */
export interface Areas { general: boolean; areas: number[] }

// The values step 2 reads, as plain data: general.mts gathers them, general-rows.mts turns them into the table.
export type PluginRead =
    | { state: 'no-cli' }
    | { state: 'not-listed' }
    | { state: 'listed'; version: string; market: string; scope: string; enabled: boolean };

export type WorkspaceRead =
    | { state: 'ok'; lines: string[]; own: number; ignored: number; gone: number; /** Why `children` gave no count, when it failed. */ goneWhy?: string }
    | { state: 'unavailable'; why: string };

export type PlansRead =
    | { state: 'no-engine' }
    | { state: 'unavailable'; why: string }
    | { state: 'ok'; list: string[]; problems: string[] };

export interface GeneralInput
{
    /** The text of the install stamp, or null where there is none. */
    stamp: string | null;
    plugin: PluginRead;
    /** The stack view of the settings `env`: settings.json with settings.local.json laid over it. */
    env: Record<string, string>;
    workspace: WorkspaceRead;
    plans: PlansRead;
}
