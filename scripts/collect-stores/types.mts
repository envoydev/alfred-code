// The shapes of the store table and its rows.
export type Fsx = typeof import('node:fs');
/** The one call the path helpers make, so a caller may hand a narrower fs. */
export interface RealpathFs { realpathSync: { (path: string): string; native?: (path: string) => string } }
export type JsonObject = { [key: string]: unknown } | null;
export type StoreClass = 'meta' | 'text';
export interface Variables { values: Record<string, string | undefined>; from: Record<string, string | undefined> }
export interface PluginEntry { projectPath?: unknown; scope?: unknown; version?: unknown }
export interface StateEntries { dir: string; names: string[] }
/** The lines of a JSONL store a filter took, as written and as parsed, and how many did not parse. */
export interface KeptRows { kept: string[]; objs: JsonObject[]; torn: number }
interface Cache { variables?: Variables | undefined; docsLog?: KeptRows | null | undefined; states?: Map<string, StateEntries>; roots?: Map<string, string[]> }
export interface Ctx
{
    transcript: string;
    sid: string;
    project: string;
    env: Record<string, string | undefined>;
    stripped: Record<string, string | undefined>;
    fs: Fsx;
    cache: Cache;
    dataRoot: string;
    dataRootRel: string;
    docsRoot: string;
    configDir: string;
    out: string;
    now: number;
    lastMs: number;
    window: { fromMs: number; toMs: number };
    opts?: { text?: string | undefined } | undefined;
    tmpDirs: string[];
    written: string[];
}
export interface Item
{
    to: string;
    from?: string | undefined;
    body?: string | undefined;
    root?: string | undefined;
    rows?: number | undefined;
    cls?: StoreClass | undefined;
}
interface Found
{
    items: Item[];
    why?: string | undefined;
    status?: string | undefined;
    torn?: number | undefined;
    matched?: string | undefined;
    overlap?: number | undefined;
    overlapUnread?: number | undefined;
    filtered?: boolean | undefined;
    redirect?: string | undefined;
    root?: string | undefined;
    legacy?: boolean | undefined;
}
export interface StoreRow
{
    id: string;
    cls: StoreClass;
    match: string;
    kind?: string | undefined;
    prefix?: string | undefined;
    prefixes?: string[] | undefined;
    name?: string | undefined;
    sweeps?: boolean | undefined;
    prunes?: boolean | undefined;
    inData?: boolean | undefined;
    ledger?: boolean | undefined;
    content?: boolean | undefined;
    caps?: boolean | undefined;
    find: (ctx: Ctx) => Found;
    held: (ctx: Ctx) => string[];
}
