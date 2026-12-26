// The shapes of the evidence scan and of the first-look scan.

export type Layer = 'skills' | 'mcps' | 'plugins';
/** A signal that is read out of a file's text; `label` is what a hit names in place of the pattern. */
interface ContentSignal { regex: string; label?: string }
/** A signal entry of meta/evidence.json. */
export interface Entry
{
    notFromTests?: boolean; packages?: string[]; files?: string[]; csprojContent?: ContentSignal[]; content?: (ContentSignal & { glob: string })[];
}
export type Catalog = Partial<Record<Layer, Record<string, Entry>>>;
/** The hits per layer: the item's name, and what in the project speaks for it. */
export type Found = Record<Layer, Record<string, string>>;

/** A package a manifest names. */
export interface Declared { pkg: string; rel: string; version?: unknown }
/** A row of the judgment catalog: guidance for `package` from the major `below` on. */
interface ConflictRule { item: string; package: string; below: string; conflict: unknown; survives: unknown }
export interface Judgment { versionConflicts?: ConflictRule[] }
export interface VersionConflict extends ConflictRule { version: unknown; rel: string }

/** `capped` is set when a file or folder past the depth cap was left out. */
export interface WalkReport { capped?: boolean }
export interface WalkOptions { exclude?: string[] | undefined; report?: WalkReport | null | undefined; pruneRepos?: boolean | undefined }
/** `exclude`: folders from the root whose files are dropped before anything is read. `files`: absolute paths already walked. */
export interface ScanOptions { exclude?: string[] | undefined; files?: string[] | null | undefined }

/** The project's files as the readers of manifests reach them, so those readers touch no disk themselves. */
export interface FileSource { read(file: string): string | null; exists(file: string): boolean }

/** One csproj as the scan reads it: `kind` is a word of `KIND` (scan-evidence-stacks/constants.mts). */
export interface ScannedProject { rel: string; dir: string; kind: string; tfms: string[]; runnable: boolean; entry: string | null }
/** One package.json with its declared commands and the entry files that exist. */
export interface NodePackage { dir: string; label: string; build: string | null; test: string | null; run: string | null; entries: string[] }
export interface BrowserExtension { dir: string; version: number; entries: string[] }
export interface NxProject { dir: string; name: string; type: string; targets: string[]; entry: string | null }
/** Every manifest the first-look scan reads; `solutions` are the topmost solution files. */
export interface Manifests
{
    projects: ScannedProject[]; packages: NodePackage[]; extensions: BrowserExtension[]; nx: { runner: string; projects: NxProject[] }; solutions: string[];
}
