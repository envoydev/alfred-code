// The shapes the source snapshot uses (install/source.mts).
/** the reader of the plugins root, as the installer loads it */
export type PluginsRootReader = typeof import('../../stack/skills/capture-preferences/scripts/plugins-root.mts');
export type Env = NodeJS.ProcessEnv;
/** what a snapshot is: a commit or a version tag, and the ref it came from */
export interface Revision { sha: string; ref: string }
/** the one source of a run: its folder, whether the run made it (and so removes it), and the route it came by */
export interface Snapshot
{
    dir: string; owned: boolean; route: 'provided' | 'plugin-cache' | 'release-archive' | 'clone'; sha: string; ref: string; repoUrl: string | undefined;
}
/** what createSource takes: the two outward routes are handed in, so a test can count them */
export interface SourceOptions
{
    configDir: string; sourceDir?: string | undefined; repoUrl: string; env?: Env | undefined;
    log?: ((line: string) => void) | undefined; note?: ((line: string) => void) | undefined;
    fetchArchive?: (() => string | null) | undefined;
    clone?: (() => { dir: string; sha?: string; ref?: string } | null) | undefined;
    gitRevision?: ((dir: string) => { sha: string; ref: string; remote: string } | null) | undefined;
}
