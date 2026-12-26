// The shapes of the manifest and of what its loader returns (install/manifest.mts).
export interface SkillRow { repo: string; name: string; active?: boolean }
interface FileRow { file: string; active?: boolean }
export interface HookRow { file: string; matcher?: string; event?: string; active?: boolean }
interface PluginRow { id: string; active?: boolean }
export interface McpRow { name: string; args: string; active?: boolean }
export type Lists = { skills: string[]; agents: string[]; rules: string[]; hooks: string[]; plugins: string[]; mcps: string[] };

/** The shape of meta/stack-manifest.json as this loader reads it; every block may be missing. */
export interface RawManifest
{
    skills?: SkillRow[];
    agents?: FileRow[];
    rules?: FileRow[];
    hooks?: HookRow[];
    plugins?: PluginRow[];
    mcps?: McpRow[];
    retired?: Partial<Lists>;
    renamed?: { skills?: Record<string, string>; agents?: Record<string, string>; rules?: Record<string, string>; mcps?: Record<string, string>; hooks?: Record<string, string> };
    renamedTopics?: Record<string, string>;
    umbrellaParts?: Record<string, string[]>;
}

export interface Manifest extends Lists
{
    catalogs: { hooks: string[]; mcps: string[]; plugins: string[]; skills: string[] };
    retired: Lists;
    renamed: { skills: Record<string, string>; agents: Record<string, string>; rules: Record<string, string>; mcps: Record<string, string>; hooks: Record<string, string>; topics: Record<string, string>; parts: Record<string, string[]> };
    rows: RawManifest;
}

export type NameKind = 'skills' | 'agents' | 'rules' | 'hooks';
export interface StackNames
{
    skills: Set<string>;
    agents: Set<string>;
    rules: Set<string>;
    hooks: Set<string>;
    renamedSkills: Record<string, string>;
    renamedAgents: Record<string, string>;
}
