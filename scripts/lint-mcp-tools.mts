// THE MCP NAME CHECKS - 54, 59 and 67 of the parity lint (scripts/lint-skills.mts runs and re-exports them); their parts are in
// lint-mcp-tools/.
// 54 and 59 read every text file under stack/, setup-plugin/, meta/, scripts/ and tests/, 67 the shipped bodies, line by line. A
// line that spells a name the stack does not ship ON PURPOSE (a test fixture, an old spelling a re-speller maps, a
// third-party plugin in a usage sample) carries the whole word `mcp-fixture` in a comment and is skipped by all three.
import { BODY_FILE, BODY_ROOTS, CONCRETE_SPELLING, PLUGIN_TOOL_SPELLING, RELEASE_RECORD } from './lint-mcp-tools/constants.mts';
import { oldServers, retiredPlugins, shippedEntries, shippedTextFiles } from './lint-mcp-tools/effects.mts';
import { bareSpelling, eachLine, isSeatGrantLine, retiredServerIds, serverInProse, serversByPlugin, withoutSeatGrants } from './lint-mcp-tools/lines.mts';
import type { PluginEntry, SweepFile } from './lint-mcp-tools/types.mts';
import { navigationGrants } from './seat-tools/effects.mts';

export { shippedTextFiles };

const notRun = (source: string, sweep: string, err: unknown): string[] => [`${source} could not be read, so the ${sweep} sweep did not run: ${err instanceof Error ? err.message : String(err)}`];

// 54. No server name the stack ever shipped is spelled bare, `mcp__<server>__<tool>`: since 2026-10-24 the stack ships
// no server at all, and a body naming one of its old names names a tool that resolves to nothing (a `tools:`
// allowlist silently drops it, a `ToolSearch select:` line silently finds none). The names are read from the
// manifest, never typed here - every name the stack renamed or retired (M31), today's included.
export function lintMcpToolNames({ files, names, grants }: { files?: SweepFile[]; names?: string[]; grants?: string[] } = {}): string[]
{
    let bareNames = names;
    let allowed = grants;
    try { allowed ??= navigationGrants(); }
    catch (err) { return notRun('meta/tool-adapters.json', 'tool-name', err); }
    if (!bareNames)
    {
        try
        {
            const { renamed, retired } = oldServers();
            bareNames = [...renamed, ...retired];
        }
        catch (err) { return notRun('the manifest', 'tool-name', err); }
    }
    const bare = bareSpelling(bareNames);
    const out: string[] = [];
    eachLine(files || shippedTextFiles(), (file, n, line, inFrontmatter) =>
    {
        const found = withoutSeatGrants(file, line, allowed, inFrontmatter).match(bare);
        if (found) out.push(`${file}:${n} names an MCP tool by its bare server spelling (\`${found[0]}\`) - a plugin server's tools are \`mcp__plugin_<plugin>_<server>__<tool>\`, so the bare form resolves to nothing. A deliberate fixture line carries \`mcp-fixture\` in a comment.`);
    });
    return out;
}

// 59. Every PLUGIN tool spelling names a server the marketplace ships - none since 2026-10-24, so every plugin
// spelling outside a fixture is stale. Check 54 bans the bare form; this one
// catches the plugin form outliving its plugin - a renamed server (serena -> navigation) leaves
// `mcp__plugin_<old>_<old>__` in every allowlist and ToolSearch line, and each resolves to nothing, silently.
// Through 2.2.0 one window was deliberate (M35): the renamed ids were LISTED as aliases and the seats granted their
// old spellings on a `tools:` / `disallowedTools:` line. 2.2.1 unlisted the aliases, so no old spelling passes.
export function lintStaleMcpToolNames({ files, entries, aliases }: { files?: SweepFile[]; entries?: PluginEntry[]; aliases?: PluginEntry[] } = {}): string[]
{
    let shipped = entries;
    try { shipped ??= shippedEntries(); }
    catch (err) { return notRun('the plugin manifest', 'stale tool-name', err); }
    const servers = serversByPlugin(shipped);
    // No retired alias is listed since 2.2.1, so an old spelling is stale everywhere.
    const aliased = serversByPlugin(aliases ?? []);
    const out: string[] = [];
    eachLine(files || shippedTextFiles(), (file, n, line) =>
    {
        for (const match of line.matchAll(PLUGIN_TOOL_SPELLING))
        {
            const [plugin, server] = [match[1] as string, match[2] as string];
            const spelled = `mcp__plugin_${plugin}_${server}__`;
            if (!servers.has(plugin) && aliased.has(plugin) && aliased.get(plugin)?.has(server) && isSeatGrantLine(file, line)) continue;
            if (!servers.has(plugin))
                out.push(`${file}:${n} names \`${spelled}\`, but no marketplace entry named '${plugin}' carries a server - the tool resolves to nothing. Re-spell it to the shipped server; a deliberate fixture line carries \`mcp-fixture\` in a comment.`);
            else if (!servers.get(plugin)?.has(server))
                out.push(`${file}:${n} names \`${spelled}\`, but the plugin '${plugin}' carries no server '${server}' - one plugin, one server, same name (check 53).`);
        }
    });
    return out;
}

// 67. No shipped skill, rule, seat or command body names an MCP tool or a server the stack retired with its servers
// (spec N8, the user's ruling of 2026-10-24: the stack depends on no MCP server). 54 and 59 catch a spelling of a name
// the stack once shipped; this one catches any CONCRETE spelling - `mcp__<name>` or `mcp__plugin_<name>` - since a body
// that calls a server the user may not have registered depends on it, and the stack's own server ids in prose. The
// ids are read, never typed (retiredServerIds).
export function lintServerFreeBodies({ files, names, grants }: { files?: SweepFile[]; names?: string[]; grants?: string[] } = {}): string[]
{
    let ids = names;
    let allowed = grants;
    try { allowed ??= navigationGrants(); }
    catch (err) { return notRun('meta/tool-adapters.json', 'server-free body', err); }
    if (!ids)
    {
        try { ids = retiredServerIds(oldServers().retired, retiredPlugins()); }
        catch (err) { return notRun('the manifest or meta/retired-plugins.json', 'server-free body', err); }
    }
    const id = serverInProse(ids);
    const bodies = (files || shippedTextFiles(BODY_ROOTS)).filter((f) => BODY_FILE.test(f.file) && f.file !== RELEASE_RECORD);
    const out: string[] = [];
    eachLine(bodies, (file, n, line, inFrontmatter) =>
    {
        const spelled = withoutSeatGrants(file, line, allowed, inFrontmatter).match(CONCRETE_SPELLING);
        if (spelled) out.push(`${file}:${n} names the MCP tool \`${spelled[0]}\` - the stack depends on no MCP server, so a body names the job and the session-start tool order's tools for it. A deliberate example carries \`mcp-fixture\` in a comment.`);
        const named = id && id.exec(line);
        if (named) out.push(`${file}:${n} names \`${named[1]}\`, a server the stack retired - it ships none, so a body names the job, not a server. A deliberate example carries \`mcp-fixture\` in a comment.`);
    });
    return out;
}
