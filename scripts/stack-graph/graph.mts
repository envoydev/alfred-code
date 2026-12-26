// The dependency graph of the stack, and its committed form.
import { agentText, bringsSkills, catalogs, ruleNames, ruleText, skillTexts } from './effects.mts';
import { agentNode, ruleNode, skillNode } from './nodes.mts';
import type { StackGraph } from './types.mts';

export function buildStackGraph(): StackGraph
{
    const cat = catalogs();
    const nodes = <T,>(names: Iterable<string>, nodeOf: (name: string) => T): Record<string, T> => Object.fromEntries([...names].sort().map((name) => [name, nodeOf(name)]));
    return {
        generatedBy: 'stack-graph',
        skills: nodes(cat.skills, (name) => skillNode(name, skillTexts(name), cat)),
        agents: nodes(cat.agents, (name) => agentNode(name, agentText(name), cat)),
        rules: nodes(ruleNames(), (name) => ruleNode(name, ruleText(name), cat)),
        catalog: { mcps: [...cat.mcps].sort(), plugins: [...cat.plugins].sort(), dependencyPlugins: cat.dependencyPlugins, hooks: cat.hooks },
        // server -> the skill it brings: the one edge that points
        // back at a skill, so the skill arrives wherever the server does.
        mcps: bringsSkills(cat),
    };
}

export function serialize(graph: StackGraph): string
{
    return JSON.stringify(graph, null, 2) + '\n';
}
