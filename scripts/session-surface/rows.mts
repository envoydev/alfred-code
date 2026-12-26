// The rows and flags of an install that need no hook run: memory, rules, the two listings, the dispatches and the servers. Pure.
import path from 'node:path';
import { injectedRuleText, listedTools } from '../always-on-surface.mts';
import { frontmatterOf, frontmatterValue } from '../core/frontmatter.mts';
import { GENERATED, PROJECT } from './constants.mts';
import { groupsOf } from './groups.mts';
import { grantedServers, parseList } from './texts.mts';
import type { Flag, Injection, Install, Part, Row, SkillEntry } from './types.mts';

const partOf = (rows: Row[], flags: Flag[] = [], notMeasured: string[] = []): Part => ({ rows, flags, notMeasured });

/** The memory files, sent at session start. The stack seeds AGENTS.md from its template and the project writes its top; CLAUDE.md is the project's own. */
export function memoryRows({ memory }: Install): Row[]
{
    return memory.map((file) => ({ loadPoint: 'session-start', owner: path.basename(file.source) === 'AGENTS.md' ? GENERATED : PROJECT, source: file.source, chars: file.chars, note: file.note }));
}

/** The rules: a pathless one is sent at session start, a path-scoped one waits for a matching read and names the skills it cites. */
export function ruleRows({ rules, skills }: Install): Row[]
{
    const names = [...new Set(skills.map((skill) => skill.name))];
    return rules.map(({ owner, source, text, loader }): Row =>
    {
        const sent = injectedRuleText(text);
        const globs = parseList(frontmatterOf(text), 'paths');
        if (!globs.length) return { loadPoint: 'session-start', owner, source, chars: sent.length, note: 'pathless rule', ...(loader ? { loader } : {}) };
        const named = names.filter((name) => sent.includes(`\`${name}\``));
        return { loadPoint: 'path-scoped', owner, source, chars: sent.length, note: `paths ${globs.join(', ')}${named.length ? ` - names ${named.join(', ')}` : ''}` };
    });
}

/** The texts a session is sent before any hook runs, each with the place it comes from. */
export function standingTexts({ memory, rules }: Install): Injection[]
{
    return [
        ...memory.flatMap((file) => (file.text ? [{ path: `memory:${file.source}`, text: file.text }] : [])),
        ...rules.filter(({ text }) => !parseList(frontmatterOf(text), 'paths').length).map(({ source, text, loader }) => ({ path: `rule:${source}`, text: injectedRuleText(text), loader })),
    ];
}

// A bare name beside a namespaced one shadows it; two namespaces sharing a bare name only overlap - `/setup` then names
// two commands, and the user has to know which plugin's they mean.
function nameFlags(what: 'skill' | 'agent', entries: readonly { name: string; owner: string; listed: string }[]): Flag[]
{
    return [...groupsOf(entries, (entry) => entry.name)].filter(([, homes]) => homes.length > 1).map(([name, homes]) => ({
        kind: homes.every((home) => home.listed.includes(':')) ? 'name-overlap' : 'name-shadow',
        detail: `${what} '${name}' is ${what === 'skill' ? 'listed' : 'defined'} by ${homes.map((home) => `${home.owner} ${home.listed}`).join(' and ')}`,
    }));
}

/** The skill listing: description plus when_to_use, truncated per entry; a manual-only skill is not in it and is counted apart. */
export function skillListing({ skills, settings }: Install): Part & { manualOnly: number }
{
    const overrideOf = (skill: SkillEntry): string => String(settings.overrides[skill.name] || '');
    const isManual = (skill: SkillEntry): boolean => /^true$/i.test(frontmatterValue(skill.fm, 'disable-model-invocation')) || ['off', 'user-invocable-only'].includes(overrideOf(skill));
    const listed = skills.filter((skill) => !isManual(skill));
    const rows = listed.map((skill): Row =>
    {
        const description = frontmatterValue(skill.fm, 'description') + frontmatterValue(skill.fm, 'when_to_use');
        const shown = overrideOf(skill) === 'name-only' ? 0 : Math.min(description.length, settings.maxDesc);
        const cut = description.length > settings.maxDesc ? ` (truncated from ${description.length})` : '';
        return { loadPoint: 'session-start', owner: skill.owner, source: skill.source, chars: shown + skill.listed.length, note: `skill listing ${skill.listed}${cut}`, listing: 'skill' };
    });
    return { ...partOf(rows, nameFlags('skill', skills)), manualOnly: skills.length - listed.length };
}

/**
 * The agent listing: `<name>: <description> (Tools: ...)`; a denied seat leaves it (spike S3, docs/plugin-migration-evidence.md).
 * Its body and preloaded skills are paid at dispatch, in a row of their own. A seat's grant of a server this install does not
 * run is a dangling cite: the grant reaches nothing, and its `(Tools: ...)` listing still spells the server out.
 */
export function agentListing({ agents, skills, servers, hiddenServerTools, settings }: Install): Part & { denied: number }
{
    const serverTools = new Set([...servers.map((server) => server.tool), ...hiddenServerTools]);
    const enabled = agents.filter((agent) => !settings.deniedAgents.has(agent.listed) && !settings.deniedAgents.has(agent.name));
    const part = partOf([]);
    for (const agent of enabled)
    {
        const chars = agent.listed.length + frontmatterValue(agent.fm, 'description').length + listedTools(agent.fm).length;
        part.rows.push({ loadPoint: 'session-start', owner: agent.owner, source: agent.listed, chars, note: 'agent listing', listing: 'agent' });
        const absent = grantedServers(agent.fm).filter((tool) => !serverTools.has(tool));
        if (absent.length) part.flags.push({ kind: 'dangling', detail: `seat ${agent.listed} is granted ${absent.join(', ')} - no such server in this install` });
        const preload = parseList(agent.fm, 'skills');
        const preloaded = preload.reduce((sum, cite) => sum + (skills.find((skill) => skill.name === cite.split(':').pop())?.body ?? '').length, 0);
        const body = agent.body.trim().length;
        part.rows.push({ loadPoint: 'seat-dispatch', owner: agent.owner, source: agent.listed, chars: body + preloaded, note: `seat body ${body}${preload.length ? ` + preloaded ${preload.join(', ')} ${preloaded}` : ''}`, seat: true });
    }
    for (const flag of nameFlags('agent', agents)) part.flags.push(flag);
    const denied = agents.length - enabled.length;
    if (denied) part.notMeasured.push(`${denied} denied seat(s) left out of the agent listing`);
    return { ...part, denied };
}

/** The MCP servers: the tool schemas are deferred behind tool search, and a server's instructions arrive at runtime. */
export function serverPart({ servers }: Install): Part
{
    const keyed = servers.map((server) =>
    {
        const spec = server.spec || {};
        const expand = (value: unknown): string => String(value).replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, server.pluginRoot || '');
        return { key: spec.url ? `url ${spec.url}` : `cmd ${[spec.command, ...(spec.args || [])].map(expand).join(' ')}`, named: `${server.name} (${server.scope})` };
    });
    const shared = [...groupsOf(keyed, ({ key }) => key)].filter(([, homes]) => homes.length > 1);
    return partOf([],
        shared.map(([key, homes]) => ({ kind: 'mcp-endpoint', detail: `${homes.map(({ named }) => named).join(' and ')} launch one endpoint (${key}) - the lower-ranked registration's tools never load` })),
        servers.map((server) => `MCP server ${server.name} (${server.owner}, ${server.scope}) - its instructions and deferred tool names arrive at runtime${server.note ? `; ${server.note}` : ''}`));
}
