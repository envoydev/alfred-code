// tools-types.mts - the shapes tools-command.mts and its parts share: the tools doc, the inventory, the reach of a session and the hooks' loader.

export type Env = NodeJS.ProcessEnv;
export interface AdapterType
{
    stack: string[];
    version: string | null;
    hosts: string[];
    packages: string[];
    sources?: string[];
    tools: string[];
    edit: string[];
    jobs?: Record<string, string[]>;
}
interface AdapterJob
{
    purpose?: string;
    default?: string[];
}
export interface Adapters
{
    builtins?: string[];
    deferred?: string[];
    types: Record<string, AdapterType>;
    jobs?: Record<string, AdapterJob>;
}
export type Rank = { kind: 'builtin'; name: string } | { kind: 'server'; type: string; tools: string[] };
export type RankResult = { error: string; rank?: undefined } | { rank: Rank; error?: undefined };
export interface Deny
{
    type: string;
    tool: string | null;
}
export interface ToolsEntry
{
    id: string | null;
    heading: string;
    job: string | null;
    hasOrder: boolean;
    ranks: Rank[];
    purpose: string;
    held: string[];
    deny: Deny[];
    why: string;
    isDefault?: boolean;
}
export interface ToolsDoc
{
    text: string;
    abs: string;
    rel: string;
    skipped?: undefined;
    why?: undefined;
}
export interface SkippedDoc
{
    skipped: 'link' | 'not a file';
    why: string;
    abs: string;
    rel: string;
    text?: undefined;
}
export type FoundDoc = ToolsDoc | SkippedDoc;
export interface ToolMeta
{
    readOnly: boolean | null;
    destructive: boolean | null;
    target: string | null;
}
export interface InventoryEntry
{
    name: string;
    prefix: string;
    scope: string;
    plugin?: string;
    type: string;
    version: string | null;
    registration: string | null;
    listed: string;
    why?: string;
    tools: Record<string, ToolMeta>;
}
export interface Inventory
{
    version: number;
    captured: string;
    servers: Record<string, InventoryEntry>;
}
export interface ServerDef
{
    type?: unknown;
    command?: unknown;
    args?: unknown;
    url?: unknown;
}
export interface Registrations
{
    state: string;
    servers: Record<string, ServerDef | null>;
}
export interface RegistrationFile
{
    mcpServers?: unknown;
    disabledMcpServers?: unknown;
    projects?: Record<string, RegistrationFile | undefined> | null;
}
export interface PluginRow
{
    name: string;
    enabled: boolean;
    installPath: string | null;
    scope: string | null;
    projectPath: string | null;
    servers: Record<string, ServerDef | null>;
}
export interface PluginListEntry
{
    id?: unknown;
    name?: unknown;
    enabled?: unknown;
    installPath?: unknown;
    scope?: unknown;
    projectPath?: unknown;
    mcpServers?: unknown;
}
// A plugin's record in installed_plugins.json whose install folder a check has read.
export interface InstalledPlugin
{
    installPath: string;
    projectPath?: unknown;
    scope?: unknown;
}
export type PluginListing = { ok: true; out: string } | { ok: false };
export type ListPlugins = (projectRoot: string) => Promise<PluginListing> | PluginListing;
export interface Classification
{
    type: string | null;
    version: string | null;
    atPin: boolean;
}
export interface Candidate
{
    name: string;
    scope: string;
    plugin: string | null;
    pluginRoot: string | null;
    def: ServerDef;
}
export interface ReachServer
{
    prefix: string;
    tools: Set<string>;
}
export interface Reach
{
    builtins: Set<string>;
    servers: Map<string, ReachServer>;
    load: boolean;
    lspNone?: boolean;
    skipped?: Skipped[];
    parent?: Reach;
}
// What a ranked tool is held against: the shipped types, the machine's inventory and what the main session reaches.
export interface RankReads
{
    adapters: Adapters;
    inventory: Inventory | null;
    main: Pick<Reach, 'lspNone' | 'servers'>;
}
export interface ResolvedRank
{
    label: string;
    names: string[];
    builtin?: boolean;
}
export interface Skipped
{
    label: string;
    why: string;
}
export interface Job
{
    job: string;
    purpose: string;
    ranks: ResolvedRank[];
    skipped: Skipped[];
    isDefault: boolean;
    fellBack: boolean;
}
export interface Seat
{
    frontmatter: string;
}
export interface MemorySetting
{
    file: string;
    abs: string;
    value: unknown;
    project: boolean;
}
export interface Refusal
{
    text: string;
}
export interface Share
{
    member: string;
    dir: string;
}
export interface DocsState
{
    dir: string;
    shown: string;
    versioning: string;
    refusal: Refusal | null;
    setting: string | null;
    share: Share | null;
}
export interface Variables
{
    values: Record<string, string | undefined>;
    from: Record<string, string | undefined>;
}
interface SettingsOptions
{
    env?: Env;
    home?: string;
    platform?: string;
    managed?: unknown;
}
// The hook engine (hooks/layout.mts) as this script uses it: the members older copies lack are optional.
export interface Loader
{
    applyVariables(projectRoot: string): void;
    projectRootOf(cwd: string): { checkout: string };
    variablesOf(projectRoot: string, options: { env: Env; layers?: string }): Variables;
    realpathOrSelf?(p: string): string;
    memoryRowMatches?(value: unknown, hash: string | null): boolean;
    docsMemoryDir?(projectRoot: string, options: { env: Env }): string;
    docsMemoryRefusal(projectRoot: string, options: { wanted: string; tracked?: (file: string) => boolean; ours: (value: unknown) => boolean; home: string; platform?: string }): Refusal | null;
    memoryDirNamed?(value: string, home: string): string | null;
    memoryDirSetting(projectRoot: string, options: SettingsOptions): string | null;
    docsMemoryShare(projectRoot: string, options: SettingsOptions): Share | null;
    dirKey(dir: string): string;
    memoryDirsOf(projectRoot: string, options: { env: Env }): string[];
    defaultMemoryDirs(projectRoot: string, options: { env: Env }): string[];
    memoryFiles(dir: string): string[];
    mainCounterpart(projectRoot: string): string | null;
    gitTopOf(projectRoot: string, options: { home: string }): string | null;
    worktreeMain(top: string): unknown;
    localSettingsFile(projectRoot: string, options: { home: string; platform?: string }): string | null;
}
export interface SecretChain
{
    chainOf(projectRoot: string, options: { env: Env }): { values: Record<string, unknown> };
}
