// One node of the graph from one item's text. Pure.
import { DOC_MENTION_SKILLS, RULE_MENTION_EXCLUDES } from './constants.mts';
import { backtickedTokens, bodyAfterFrontmatter, categorize, frontmatterOf, pluginFromToken } from './mentions.mts';
import type { AgentNode, Catalogs, RuleNode, SkillNode } from './types.mts';

/** A skill's servers and plugins, over its SKILL.md and its references. */
export function skillNode(name: string, texts: string[], cat: Catalogs): SkillNode
{
    if (DOC_MENTION_SKILLS.has(name)) return { mcps: [], plugins: [] };
    const { mcps, plugins } = categorize(new Set(texts.flatMap((text) => [...backtickedTokens(text)])), cat);
    return { mcps, plugins };
}

export function agentNode(name: string, text: string, cat: Catalogs): AgentNode
{
    const declared = frontmatterOf(text)?.skills;
    const preloads: unknown[] | null = Array.isArray(declared) ? declared : null;
    // From Phase 3 a house preload carries its plugin prefix (`alfred-code:csharp`),
    // computed from the placement, which is itself computed from THIS graph. So the prefix
    // is stripped back off here: the graph's nodes are bare skill names and stay that way,
    // or the two would define each other. A foreign cite (`superpowers:...`) is a plugin
    // token, never a skill node, and pluginFromToken below is what reads it.
    const bare = (preloads ?? []).map((s) => (/^alfred-code(-[a-z0-9-]+)?:/.test(String(s)) ? String(s).split(':').slice(1).join(':') : s));
    const cited = (preloads ?? []).flatMap((s) => pluginFromToken(String(s), cat.plugins) ?? []);
    const body = categorize(backtickedTokens(bodyAfterFrontmatter(text)), cat);
    // A skill mentioned only in the BODY is a conditional load ('load X when the failure
    // touches Y') - an OPTION, not a requirement. Hard skill edges come solely from the
    // declared frontmatter skills (a preload must exist on disk), and an OPTION produces
    // NO edge at all: an agent must never put a skill into a project's install because its
    // own prose or frontmatter names one. That was the `suggests:` mechanism, removed - it
    // shipped `dotnet-aspire` to a devops project with no Aspire in it and `angular-security`
    // to a WinForms one. What a project actually uses is proven by meta/evidence.json against
    // the project's own manifests; what its stack always needs is a recommendations.json seed.
    return {
        skills: bare.filter((s): s is string => typeof s === 'string' && cat.skills.has(s)).sort(),
        skillsSource: preloads ? 'frontmatter' : body.skills.length ? 'body' : 'none',
        agents: body.agents.filter((a) => a !== name),
        mcps: body.mcps,
        plugins: [...new Set([...cited, ...body.plugins])].sort(),
    };
}

export function ruleNode(name: string, text: string, cat: Catalogs): RuleNode
{
    const paths = frontmatterOf(text)?.paths;
    const body = categorize(backtickedTokens(bodyAfterFrontmatter(text)), cat);
    const excluded = RULE_MENTION_EXCLUDES[name];
    return { skills: excluded ? body.skills.filter((t) => !excluded.has(t)) : body.skills, agents: body.agents, mcps: body.mcps, plugins: body.plugins, paths: Array.isArray(paths) ? paths : [] };
}
