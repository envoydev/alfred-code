// The shapes the update preflight reads and prints.
import type { committedRoutesAt } from '../install/plugins-command.mts';

export type Settings = import('../install/settings.mts').Settings;
interface Detect
{
    file_exists?: string;
    settings_env_key?: string;
    settings_env_value?: { key: string; equals: unknown };
    settings_env_all?: { keys?: string[]; equals: unknown };
    settings_hook_wired?: string;
}
export interface Migration
{
    id?: string;
    detect?: Detect;
    why?: string;
    then?: string;
    remove?: string[];
    unwire_settings_hook?: string;
    rename_settings_env?: { from: string; to: string };
    remove_settings_env?: { key: string };
    clear_settings_env?: { key: string; when_value: string; to: string };
    fold_settings_env?: { key: string; when_value: string; into: string; entry: string };
    off_settings_env?: { key: string; when_value?: string[]; to: string; with?: string[] };
}
export interface Inventory { [category: string]: unknown }
export interface Always { [kind: string]: string[] | undefined }
// Where an install root keeps its files.
export interface InstallPaths { accountDir: boolean; claudeDir: string; stampFile: string }
export interface NewItemInput { root: string; claudeDir: string; snapshot: string; settings: Settings | null | undefined; stampFile: string; compareLines: string[]; routes: CommittedRoutes }
export interface ChangedItems { skills: Set<string>; agents: Set<string>; rules: Set<string>; hooks: Set<string>; template: boolean }
type CommittedRoutes = ReturnType<typeof committedRoutesAt>;
export interface ChangedHereInput { claudeDir: string; stampFile: string; settings: Settings | null | undefined; routes: CommittedRoutes }
export type ItemCategory = 'skill' | 'agent' | 'rule' | 'hook';
export type RenamedCategory = 'skill' | 'agent' | 'rule';
export type Renamed = Record<string, Record<string, string> | undefined>;
export interface AddedItem { category: ItemCategory; name: string; from?: string; oldOnDisk?: boolean }
// One row of the classifier's answer, as the `new:` lines print it.
export interface NewItemRow { category: string; name: string; verdict: string; entry?: string | null; recommend?: string | null; enables?: string[]; copies?: string[]; from?: string; oldOnDisk?: boolean; wasOff?: boolean }
// What `--log` reads its verdicts from: the log's text (null: it could not be read, `why`) and what the call says of the session.
export interface LogInput { file: string; text: string | null; why: string; hooks: number; running: string; snapshot: string; pluginRoute: boolean }
export type FileProbe = (relative: string) => boolean;
// The settings each kind of rule reads. Every rule reads `settings`; the other three are null where the run has none.
export interface DetectViews
{
    settings: Settings | null;
    /** The two settings files laid together: a wiring or a deny may sit in either (settings.json alone first, so a wiring the local file's hooks shadow still fires). */
    layered: Settings | null;
    /** R99: the STACK keys settings.local.json holds, which a project or user run migrates too. */
    localStack: Settings | null;
    /** The stack's variables of the project's own files (spec D5), so a key only variables.json holds still fires its migration. */
    loaded: Settings | null;
}
export type OldCopyProbe = (category: ItemCategory, name: string) => boolean;
export interface ProjectPlace { root: string; claudeDir: string; stampFile: string }
