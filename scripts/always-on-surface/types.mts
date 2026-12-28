// The shapes of the always-on measure (scripts/always-on-surface/).

// The folders and the rule file to measure; each left out is the stack's own.
export interface SurfaceOptions
{
    rulesDir?: string;
    agentsDir?: string;
    skillsDir?: string;
    capabilitiesDir?: string;
    canaryFile?: string;
}

// Characters sent, by part; `manualOnly` counts the skills whose description is not in context.
export interface Surface
{
    rules: number;
    agents: number;
    agentTools: number;
    skills: number;
    manualOnly: number;
    generated: number;
    total: number;
}
