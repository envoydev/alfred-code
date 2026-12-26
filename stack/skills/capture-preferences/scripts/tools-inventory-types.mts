// tools-inventory-types.mts - what a capture and a refresh of the inventory are given, and what a refresh makes of one entry.
import type { listServer } from './mcp-client.mts';
import type { Adapters, Env, Inventory, InventoryEntry, ListPlugins, ServerDef } from './tools-types.mts';

export interface RefreshOptions
{
    projectRoot: string;
    env?: Env;
    adapters?: Adapters;
    list?: typeof listServer;
    listPlugins?: ListPlugins;
}
export interface TakeOptions extends RefreshOptions
{
    sessionTools?: unknown[];
    now?: () => string;
    previous?: Inventory | null;
    labels?: Record<string, string>;
}
export type RefreshStep = { kind: 'keep'; failed?: string } | { kind: 'gone' } | { kind: 'entry'; entry: InventoryEntry; how: 'table' | 'exchange' };
// The current launch of an entry: a def, 'gone', or 'unread' (its scope or the plugin listing could not be read).
export type CurrentLaunch = 'unread' | 'gone' | { def: ServerDef; pluginRoot: string | null };
