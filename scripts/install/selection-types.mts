// The shapes the selection code passes around.
import type { RouteFlags as Routes, IsOn, Logger } from './plugins-command.mts';
import type { stackNames } from './manifest.mts';
import type { Layer, Picks as Lists } from '../stack-select-command.mts';
import type { RENAMED_KIND } from './selection-constants.mts';

/** A row of `claude plugin list --json`, as brand.mts rowOn reads it. */
export type PluginRow = { name: string; marketplace?: string; version?: string; scope?: string; enabled?: boolean };
export type { Routes, Lists };
/** the category word of a selection line a rename can reach */
export type ItemWord = keyof typeof RENAMED_KIND;
export type FullLists = { [L in Layer]: string[] };
export type ClosureLayer = 'skills' | 'agents' | 'rules' | 'mcps' | 'plugins';
type Manifest = Parameters<typeof stackNames>[0];
export type StackNames = ReturnType<typeof stackNames>;
export type Dirent = import('node:fs').Dirent;
/** A stamp's picks, a list per kind. */
export type Picked = Record<string, string[] | undefined>;
/** The manifest's old -> new maps. */
export type Renamed = { skills?: Record<string, string> | undefined; agents?: Record<string, string> | undefined; rules?: Record<string, string> | undefined; mcps?: Record<string, string> | undefined; hooks?: Record<string, string> | undefined; topics?: Record<string, string> | undefined };
// `owed`: a caller that prunes the old file afterwards hands a map, so a rename is recorded and not logged - the prune or the flush says it once.
export type RenameOptions = { renamed?: Renamed | null | undefined; log?: Logger | undefined; said?: Set<string> | undefined; owed?: Map<string, string> | undefined };
export type DenyOptions = RenameOptions & { sharedOnly?: string[] | undefined };
export type Settings = { permissions?: { deny?: unknown } | undefined; env?: unknown; hooks?: unknown; [key: string]: unknown };
/** One line a re-spelling would change. */
export type PlanRow = { file: string; line: number; before: string; after: string; names: [string, string][] };
export type ReadBack = { lines: string[]; closeFrom: string[]; parked: string[]; deny: unknown[]; offCopies: string[]; installed: boolean; answered: { hooks: boolean; agents: boolean }; blind?: boolean };
/** what `readBack` takes, its comment says how each is read */
export type ReadBackOptions = {
    claudeDir: string;
    skillsDir?: string | undefined;
    agentsDir?: string | undefined;
    foreignSkill?: ((name: string) => boolean) | undefined;
    ownSkill?: ((name: string) => boolean) | undefined;
    keptUnpicked?: ((kind: string, name: string) => boolean) | undefined;
    listing?: PluginRow[] | undefined;
    stackListing?: PluginRow[] | undefined;
    settings?: Settings | null | undefined;
    routes?: Routes | undefined;
    manifest: Manifest;
    sourceDir?: string | undefined;
    stampHooks?: string[] | null | undefined;
    lastHooksRoute?: string | null | undefined;
    stampPicked?: Picked | null | undefined;
    always?: Record<string, string[] | undefined> | undefined;
    marketplace?: string | undefined;
    said?: Set<string> | undefined;
    owed?: Map<string, string> | undefined;
    sharedOnlyDeny?: string[] | undefined;
    inertSeats?: readonly (string | null)[] | undefined;
    scope?: string | undefined;
    isOn?: IsOn | undefined;
    seatsRoute?: string | null | undefined;
    ledgerSeats?: string[] | undefined;
    held?: string[] | undefined;
    workspaceRoot?: boolean | undefined;
    linked?: string[] | undefined;
    log?: Logger | undefined;
};
