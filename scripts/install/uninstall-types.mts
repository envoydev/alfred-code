// The shapes the uninstall passes between its steps.
export type StatusModule = typeof import('../../stack/hooks/session-status.mts');
export type Log = (line: string) => void;
export type LedgerFiles = Record<string, string>;
export interface Library { skills?: Record<string, string>; agents?: Record<string, string>; rules?: Record<string, string> }
export interface PluginRow { name: string; marketplace: string; version?: string | undefined; scope?: string | undefined }
export type ClaudeCli = (argv: string[], options: { quiet: boolean; expect: string }) => boolean;
export interface ScopedRegistrations { state?: string; file?: string; servers: Record<string, unknown> }
// A thing the ledger names: its kind, its name, where it sits and the hash it was written with.
export type ItemRow = [kind: string, name: string, at: string, hash: string];
export interface SeedRow { row: string; at: string; held: string }
export type StatusDeps = NonNullable<Parameters<StatusModule['removeStatus']>[1]>;
// The one member of awareness-state-command.mts (the entry awareness-state.js loads) the uninstall calls.
export interface AwarenessState { composeAwarenessRule(options: { projectRoot: string; docs: string }): { text: string } }
