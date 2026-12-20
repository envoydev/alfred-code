// The shapes the selection code passes around.
import type { ItemKind } from '../derive-state-command.mts';
import type { RouteFlags as Routes, IsOn, Logger } from './plugins-command.mts';
import { stackNames } from './manifest.mts';
import type { Layer, Picks as Lists, Graph, GraphNode } from '../stack-select-command.mts';
import type { Keys } from './docs.mts';

/** A row of `claude plugin list --json`, as brand.mts rowOn reads it. */
export type PluginRow = { name: string; marketplace?: string; version?: string; scope?: string; enabled?: boolean };
export type { Routes, IsOn, Logger, Layer, Lists, Graph, GraphNode, Keys, ItemKind };
export type FullLists = { [L in Layer]: string[] };
export type ClosureLayer = 'skills' | 'agents' | 'rules' | 'mcps' | 'plugins';
export type Manifest = Parameters<typeof stackNames>[0];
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
