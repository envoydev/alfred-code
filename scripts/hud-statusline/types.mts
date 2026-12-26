// The shapes the status line's plan and its apply pass between them.
import type { backupOnce, planFor, readDoc } from '../plugin-settings-command.mts';
import type { ITEM, LINE, WHERE } from './constants.mts';

export type Env = Record<string, string | undefined>;
export type Exists = (file: string) => boolean;
export type JsonObject = Record<string, unknown>;
export type Platform = NodeJS.Platform;
export type CatalogEntry = Parameters<typeof planFor>[0];
export type PlannedTarget = ReturnType<typeof planFor>[number];
type SettingsRead = ReturnType<typeof readDoc>;
/** One run's backup state; `now` and `copy` are for tests. */
export type BackupRun = NonNullable<Parameters<typeof backupOnce>[1]>;

export interface Launcher { file: string; wrapper: string }
/** What a platform's line should be, and the facts a line on disk is judged by. */
export interface Expected { shell: 'bash' | 'cmd'; command: string; launcher: Launcher | null; hudDir: string; rootMoved: boolean }
export interface ExpectedInput { platform: Platform; configDir: string; runtime: string; env: Env; exists: Exists; bash: boolean }
/** The verdict on the line on disk; a foreign line has a label. */
export interface Classified { state: (typeof LINE)[keyof typeof LINE]; label?: string }

export interface CachedVersion { version: string; dir: string }
export type Scope = 'user' | 'project';
export interface RegisteredIds { userIds: string[]; projectIds: string[] }
export type HudInstall = { ok: false; why: string } | { ok: true; scope: Scope; newest: CachedVersion };

/** A runtime under claude-hud's floor, or one that could not be checked: the line the run prints and the note init's plan carries. */
export interface RuntimeMiss { line: string; note: string }
interface StatusLinePlan extends Classified { command: string; launcher: Launcher | null }
export interface PlanItem { state: (typeof ITEM)[keyof typeof ITEM]; detail: string | null; note?: string }

/** Everything a run would do. A skipped or a blocked plan holds an empty line, no targets and no writes. */
export interface HudPlan
{
    configDir: string;
    platform: Platform;
    settingsFile: string;
    settings: SettingsRead;
    where: (typeof WHERE)[keyof typeof WHERE];
    account: boolean;
    install: HudInstall;
    /** Said first when the saved ALFRED_CODE_AGENTS is malformed: the plan reads it as both agents. */
    agentsNote?: string;
    /** Why a blocked run writes nothing. */
    error?: string;
    statusLine: StatusLinePlan;
    entry: CatalogEntry;
    writesLine: boolean;
    refreshesLauncher: boolean;
    writesLauncher: boolean;
    runtimeMiss: RuntimeMiss | null;
    targets: PlannedTarget[];
    changes: number;
    item: PlanItem;
}

export interface PlanOptions
{
    configDir: string;
    project?: string | undefined;
    platform?: Platform;
    env?: Env;
    runtime?: string;
    exists?: Exists;
    cwd?: string;
    catalog?: JsonObject | null | undefined;
    runtimeVersion?: (runtime: string) => string | null;
}
export interface Applied { code: number; lines: string[] }
