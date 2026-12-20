// The shapes the status line plan and its apply pass between them.
import { planFor, backupOnce, readDoc } from './plugin-settings-command.mts';

export type Env = Record<string, string | undefined>;
export type Exists = (file: string) => boolean;
export type JsonObject = Record<string, unknown>;
export type CatalogEntry = Parameters<typeof planFor>[0];
export type PlannedTarget = ReturnType<typeof planFor>[number];
type SettingsRead = ReturnType<typeof readDoc>;
export type BackupRun = NonNullable<Parameters<typeof backupOnce>[1]>;
export type Platform = NodeJS.Platform;

// What the status line plan and its apply pass between them: the line a platform expects, the verdict on the line on disk,
// the claude-hud versions the account's cache holds, and the plan itself.
interface Launcher { file: string; wrapper: string }
export interface Expected { shell: 'bash' | 'cmd'; command: string; launcher: Launcher | null; hudDir: string; rootMoved: boolean }
export interface Classified { state: 'absent' | 'current' | 'stale' | 'foreign'; label?: string }
export interface CachedVersion { version: string; dir: string }
export type HudInstall = { ok: false; why: string } | { ok: true; scope: 'user' | 'project'; newest: CachedVersion };
export interface RuntimeMiss { line: string; note: string }
interface StatusLinePlan extends Classified { command: string; launcher: Launcher | null }
interface PlanItem { state: string; detail: string | null; note?: string }
// What every plan holds, a skipped one included.
export interface HudPlanBase
{
    configDir: string;
    platform: Platform;
    settingsFile: string;
    settings: SettingsRead;
    where: string;
    account: boolean;
    changes: number;
    install: HudInstall;
    // Said first when the saved ALFRED_CODE_AGENTS is malformed: the plan reads it as both agents.
    agentsNote?: string;
}
export interface HudPlan extends HudPlanBase
{
    error?: string;
    statusLine: StatusLinePlan;
    entry: CatalogEntry;
    writesLine: boolean;
    refreshesLauncher: boolean;
    writesLauncher: boolean;
    runtimeMiss: RuntimeMiss | null;
    targets: PlannedTarget[];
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
    read?: (file: string) => string | Buffer;
}
