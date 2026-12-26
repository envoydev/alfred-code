export interface Catalogs
{
    skills: Set<string>;
    agents: Set<string>;
    mcps: Set<string>;
    mcpEdges?: Set<string>;
    plugins: Set<string>;
    dependencyPlugins: string[];
    hooks: string[];
}
export interface Categories { skills: string[]; agents: string[]; mcps: string[]; plugins: string[] }
export interface AgentNode
{
    skills: string[];
    skillsSource: string;
    agents: string[];
    mcps: string[];
    plugins: string[];
    /** The removed `suggests:` mechanism: no node carries it, and a test holds that. */
    suggests?: undefined;
}
export interface SkillNode { mcps: string[]; plugins: string[] }
export interface RuleNode { skills: string[]; agents: string[]; mcps: string[]; plugins: string[]; paths: unknown[] }
export interface StackGraph
{
    generatedBy: string;
    skills: Record<string, SkillNode>;
    agents: Record<string, AgentNode>;
    rules: Record<string, RuleNode>;
    catalog: { mcps: string[]; plugins: string[]; dependencyPlugins: string[]; hooks: string[] };
    mcps: Record<string, { skills: string[] }>;
}
