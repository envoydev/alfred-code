// The shapes the docs layer passes between its parts.

export type Log = (line: string) => void;
export type Git = { tracked: (dir: string) => boolean, ignored: (rel: string) => boolean, inRepo?: (() => boolean) | undefined };
export type Spawn = (command: string, args: string[], options: import('node:child_process').SpawnSyncOptionsWithStringEncoding) => { stdout?: unknown, status?: number | null | undefined, error?: (Error & { code?: string }) | undefined };
/** `[folder, file key]` pairs, an old home each */
export type Homes = [string, string][];
export type Keys = [string, Homes][];
export type KeyOptions = { keep?: ((spelled: string) => boolean) | null | undefined, strict?: boolean | undefined, refsOnly?: boolean | undefined, sub?: boolean | undefined, late?: boolean | undefined, paths?: boolean | undefined };
export type AdviceArguments = { projectRoot: string, docsPath?: string | null | undefined, git?: Git | null | undefined, scope?: string | undefined, child?: boolean | undefined, dataRoot?: string | undefined };
export type Advice = { value: string, reason: string, firm: boolean, noRepo?: boolean };
export type SeedEntry = { text: string, locked: string | null | undefined };
/** what a hand-edited watch.json may hold in its `watch` list */
export type WatchEntry = { kind?: unknown, sections?: unknown } | string | number | boolean | null | undefined;
export type WatchFile = { sourceRoots?: string[] | undefined, watch?: WatchEntry[] | undefined, notOwned?: string[] | undefined, recomputed?: unknown, [key: string]: unknown };
export type Section = { id?: string | null | undefined, heading?: string | undefined, title: string, locked?: string | null | undefined, fields: Record<string, string | undefined> };
export type SectionParser = (text: string) => Section[];
export type Span = { start: number, end: number };

export type EnvValues = Record<string, unknown>;
export type DocsKey = { file: string, value: string };
export type DocsMovePlan = { to: string, keys: DocsKey[], from: string | null, moves: string[], tracked: string[], untracked: string[], conflicts: string[], left: string[], shadowed: string[], ignored: boolean, handSet: boolean, unknown: string[], state: string, why?: string, ignoreFile?: string | null };
