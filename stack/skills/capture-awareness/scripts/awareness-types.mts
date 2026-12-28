// awareness-types.mts - the shapes awareness-state-command.mts and its parts share: a skill row, a plugin row, the facts of the inventory and a doc's state.

export type Say = (label: string, value: string) => unknown;
export interface DirEntry
{
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
}
export interface SkillRow
{
    name: string;
    slashOnly: boolean;
    byDesign: boolean;
    clause: string;
    unreadable: string | null;
}
export interface RuleRow
{
    name: string;
    globs: string[];
    pathScoped: boolean;
}
export type Frontmatter = { ok: true; keys: Record<string, string>; bodyFrom: number } | { ok: false; error: string };
export interface ManifestEntry
{
    name?: unknown;
    skills?: unknown;
    agents?: unknown;
    commands?: unknown;
}
export interface PluginState
{
    state: string;
    installPath?: string | null;
    enabled?: unknown;
    servers?: string[] | null;
    scope?: string | null;
    projectPath?: string | null;
    skipped?: number;
}
export interface PluginRow extends PluginState
{
    name: string;
}
export interface PluginSetting
{
    on: boolean;
    file: string;
    own: boolean;
}
export type ClaudeProbe = { ok: true; out: string } | { ok: false; reason: string };
export interface McpRow
{
    name: string;
    state: string;
}
export interface ListedPlugin
{
    id?: unknown;
    name?: unknown;
    projectPath?: unknown;
    mcpServers?: unknown;
    enabled?: unknown;
    installPath?: unknown;
    scope?: unknown;
}
export interface RoutingEntry
{
    keys: string[];
    head: string | null;
    text: string;
}
export type RoutingMap = Map<string, RoutingEntry>;
export interface Slots
{
    dataRoot?: string;
    docsRoot?: unknown;
}
export interface ServerRef
{
    name: string;
    plugin?: string;
}
export interface SettingsFile
{
    enabledPlugins?: unknown;
    env?: Record<string, string>;
    permissions?: { deny?: unknown };
}
// A watch.json as parsed: any keys, each read only where its value has the shape asked for.
export type WatchMap = Record<string, unknown>;
export interface PrecheckHit
{
    path: string;
    mtime: number;
}
export interface Precheck
{
    first: boolean;
    hits: PrecheckHit[];
    captured?: string;
    stampSame?: string;
}
export interface PolicyBlock
{
    rev: string | null | undefined;
    lines: string[];
}
export interface Facts
{
    captured: string;
    docs: string;
    rulePath: string;
    docRel: string;
    ruleText: string | null;
    pre: Precheck;
    noSource?: boolean;
    orchestrationRows: string[];
    seatsLine: string;
    routingRows: string[];
    pluginsLine: string | null;
    inventoryLine: string;
}
export interface VerifyResult
{
    verdict?: string;
}
// One line of the verify report.
export interface VerifyRow
{
    label: string;
    ok: boolean;
    detail: string;
}
// The Plugins line a doc is checked against: from a listing that answered, or why there is none.
export type FreshPlugins = { ok: true; line: string } | { ok: false; reason: string };
export interface ComposeInput
{
    projectRoot: string;
    docs?: unknown;
    skillText?: string | null;
}
export interface ComposedRule
{
    text: string | null;
    imports: string[];
    mapLine: boolean;
    error: string | null;
}
export type MapHome = 'awareness' | 'architecture';
export type DocKind = 'current' | 'stale' | 'unstamped' | 'absent';
export interface DocState
{
    rel: string;
    kind: DocKind;
    stamp?: string | null;
    n?: number;
}
