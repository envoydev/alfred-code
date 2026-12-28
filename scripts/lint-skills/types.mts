// The lint's shapes: the manifest, catalog and file rows its checks read, and the values one run of its main hands from check to check.

export interface SkillRow { name: string; repo: string; active?: boolean }
export interface FileRow { file: string; active?: boolean }
interface PluginRow { id: string; active?: boolean }
interface McpRow { name: string; skills?: string[]; active?: boolean }
export interface StackManifest { skills?: SkillRow[]; agents?: FileRow[]; rules?: FileRow[]; hooks?: FileRow[]; plugins?: PluginRow[]; mcps?: McpRow[] }

export type Layer = 'skills' | 'mcps' | 'plugins';
type EvidenceSignal = string | { label?: unknown; [field: string]: unknown };
type EvidenceEntry = Record<string, EvidenceSignal[] | string | undefined>;
type EvidenceLayer = Record<string, EvidenceEntry>;
export interface EvidenceCatalog { _comment?: string; skills?: EvidenceLayer; mcps?: EvidenceLayer; plugins?: EvidenceLayer; [layer: string]: unknown }
export interface JudgmentCatalog
{
    overlaps?: { items?: string[]; shared?: unknown; gaps?: Record<string, unknown> }[];
    versionConflicts?: { item: string; package?: unknown; conflict?: unknown; survives?: unknown; below?: unknown }[];
    occasionBound?: Record<string, unknown>;
}
interface PluginSettingsTarget { file?: string; settings?: unknown; why?: Record<string, unknown>; on_platform?: unknown }
export interface PluginSettingsCatalog { _comment?: string; plugins?: Record<string, { verified?: unknown; targets?: PluginSettingsTarget[] }>; [key: string]: unknown }
interface SharedRuleCopy { file: string; marker?: unknown }
export interface SharedRules { rules?: Record<string, { owner?: SharedRuleCopy; sites?: SharedRuleCopy[] }> }
export interface Seed { skills?: string[]; agents?: string[]; rules?: string[] }
export interface Recommendations { always?: Seed; stacks?: Record<string, Seed> }
interface GraphNode { skills?: string[] }
export interface SeedGraph { agents?: Record<string, GraphNode>; rules?: Record<string, GraphNode>; [kind: string]: Record<string, GraphNode> | undefined }
export type ClosureKind = 'skills' | 'agents' | 'rules';
export type Closure = Record<ClosureKind, Set<string>>;

export interface CiteOptions { agents?: Set<string>; self?: string | null; absentIn?: (name: string, layer: 'agents' | 'skills') => string[]; citerKind?: string }
export interface AskFile { skill?: string; file: string; text: string }
export interface HtmlRows { house: Set<string>; houseManual: Set<string>; houseModelOnly: Set<string>; repoSkills: Set<string>; plugins: Set<string>; mcps: Set<string>; hooks: Set<string> }

export type Placement = ReturnType<typeof import('../plugin-placement.mts').placement>;
export interface TextFile { file: string; text: string }
/** Shipped text as the capability sweep names it. */
export interface SourceText { path: string; text: string }
/** A markdown file of a skill: the skill's folder name, the file's absolute path and its text. */
export interface SkillText { skill: string; file: string; text: string }
/** The names a check resolves a backticked token against, and the words its finding uses for them. */
export interface KnownNames { known: ReadonlySet<string>; kinds: string; casing: string }
/** A manifest list as names: the rows an install seeds and the rows shipped but switched off. */
export interface NameRows { active: Set<string>; commented: Set<string> }
export interface SeatPin { model?: unknown; effort?: unknown; maxTurns?: unknown }
export interface RetiredMap { renamedSkills?: Record<string, string>; renamedTopics?: Record<string, string>; umbrellaParts?: Record<string, string[]> }
export interface Umbrella { name: string; routerText?: string; parts: string[]; topics?: Readonly<Record<string, readonly string[]>> }
export interface JsonString { value: string; at: unknown[]; line: number }
export interface JsonFrame { arr: boolean; key: unknown; index: number }
export interface EnvCatalog { env?: unknown; [key: string]: unknown }
export interface EnvMigrations { migrations?: { id?: string; rename_settings_env?: { from: string; to: string } }[] }

/** One inline script of a page: its body and the offset the body starts at. */
export interface InlineScript { body: string; at: number }

/** What one run of main hands from check to check: each run reads the fields an earlier one filled. */
export interface LintContext
{
    dirs: string[];
    raw: StackManifest;
    primary: { active: Map<string, string>; commented: Map<string, string> };
    HOUSE_REPO: string;
    manualSkills: Set<string>;
    modelOnlySkills: Set<string>;
    known: Set<string>;
    matchedNonSkill: Set<string>;
    html: HtmlRows;
    pluginsManifest: NameRows;
    mcpsManifest: NameRows;
    rulesChecked: number;
    agentsChecked: number;
    stackGraph: typeof import('../stack-graph.mts');
    sharedRules: SharedRules | null;
    sharedRuleCount: number;
    sharedRuleCopies: number;
}
