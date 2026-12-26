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
/** one unit of an entry's body: a line, or a whole fenced block */
export type Unit = { at: number, text: string, fenced: boolean, gap: boolean };
export type Wraps = { fields: Section['fields'], released: Set<number>, whole: Section['fields'], edited: Set<number> };
export type ShippedEntry = { text: string, sec: Section };
export type CarriedEntries = { text: string, retired: string[], removed: string[], locked: (string | null | undefined)[], unlocked: (string | undefined)[] };

export type EnvValues = Record<string, unknown>;
export type DocsKey = { file: string, value: string };
export type DocsMovePlan = { to: string, keys: DocsKey[], from: string | null, moves: string[], tracked: string[], untracked: string[], conflicts: string[], left: string[], shadowed: string[], ignored: boolean, handSet: boolean, unknown: string[], state: string, why?: string, ignoreFile?: string | null };

/** a nested `.gitignore` an earlier release wrote: under the docs root or the data root, with its exact text */
export type NestedIgnore = { at: 'docs' | 'data', rel: string, text: string };
/** answers whether a hit in that file stays as written */
export type KeepFor = (file: string) => (spelled: string) => boolean;

/** one move of the 2.8.0 layout, logged as one line: its source, its destination folder and the file pairs */
export type LayoutGroup = { from: string, to: string, pairs: [string, string][], data?: boolean, raw?: boolean };
export type LayoutPlan = { groups: LayoutGroup[], sources: string[], notFolders: [string, string][], notMapped: string[] };
/** a finished step of the layout move, with what puts it back */
export type LayoutDone = ['fs' | 'git', string, string] | ['restore', string, string, Buffer, Buffer];
export type LayoutResult = { moved: string[], kept: string[], removed: string[], merged: string[], untrackTold?: string[] };

/** `cannot`: a rule the call may not edit still ignores the docs, or git could not answer (`reason`); `unrestored` names a file that could not be put back */
export interface TrackDocsResult
{
    result: 'stack' | 'written' | 'cannot';
    source?: string | undefined;
    line?: number | undefined;
    reason?: string | undefined;
    unrestored?: string[] | undefined;
}
