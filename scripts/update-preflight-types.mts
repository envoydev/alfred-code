// The shapes the update preflight reads and prints.
import { committedRoutesAt } from './install/plugins-command.mts';

export type Settings = import('./install/settings.mts').Settings;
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
export interface NewItemInput { root: string; claudeDir: string; snapshot: string; settings: Settings | null | undefined; stampFile: string; compareLines: string[]; routes: CommittedRoutes }
export interface ChangedItems { skills: Set<string>; agents: Set<string>; rules: Set<string>; hooks: Set<string>; template: boolean }
type CommittedRoutes = ReturnType<typeof committedRoutesAt>;
export interface ChangedHereInput { claudeDir: string; stampFile: string; settings: Settings | null | undefined; routes: CommittedRoutes }
export type ItemCategory = 'skill' | 'agent' | 'rule' | 'hook';
export type RenamedCategory = 'skill' | 'agent' | 'rule';
export type Renamed = Record<string, Record<string, string> | undefined>;
export interface AddedItem { category: ItemCategory; name: string; from?: string; oldOnDisk?: boolean }
