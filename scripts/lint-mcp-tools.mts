// THE MCP NAME CHECKS - 54, 59 and 67 of the parity lint (scripts/lint-skills.mts runs and re-exports them).
// 54 and 59 read every text file under stack/, setup-plugin/, meta/, scripts/ and tests/, 67 the shipped bodies, line by line. A
// line that spells a name the stack does not ship ON PURPOSE (a test fixture, an old spelling a re-speller maps, a
// third-party plugin in a usage sample) carries the whole word `mcp-fixture` in a comment and is skipped by all three.
import fs from 'node:fs';
import path from 'node:path';
import { navigationGrants } from './seat-tools.mts';

interface SweepFile { file: string; text: string }
interface Manifest { renamed?: { mcps?: Record<string, string> }; retired?: { mcps?: string[] } }
interface PluginEntry { name: string; mcpServers?: Record<string, unknown> }

const ROOT = path.join(import.meta.dirname, '..');
const ROOTS = ['stack', 'setup-plugin', 'meta', 'scripts', 'tests'];
const MCP_FIXTURE_MARKER = /(?:\/\/|#|<!--)[^\n]*?(?<![\w-])mcp-fixture(?![\w-])/;
// A tool (`mcp__plugin_<p>_<s>__<tool>`), a wildcard (`__*`, no tool group) or a whole-server grant ending the word
// (`mcp__plugin_<p>_<s>`, the seats' generated lines - scripts/seat-tools.mts); a sentence's period is not the server's.
const PLUGIN_TOOL_SPELLING = /mcp__plugin_([A-Za-z0-9][A-Za-z0-9.-]*)_([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?:__([A-Za-z0-9][A-Za-z0-9_-]*)?|(?![A-Za-z0-9_-]))/g;
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The one lift of the 2026-10-24 ruling (2026-12-10, 'Read-only grant'): the frontmatter `tools:` line of a stack seat may
// name serena's `jobs.navigation` tools (meta/tool-adapters.json) as exact names. That line is a grant, not prose, so
// checks 54 and 67 read it with those names taken out; the same names on any other line or file still fail.
const SEAT_FILE = /^stack\/agents\/[^/]+\.md$/;
// Only the `tools:` line between the file's opening `---` pair is a grant, and only a comma-separated token that EQUALS a
// grant name is taken out - a longer name or a wildcard on one stays for the check to find.
const withoutSeatGrants = (file: string, line: string, grants: string[], inFrontmatter: boolean): string =>
{
    if (!inFrontmatter || !SEAT_FILE.test(file) || !/^tools:/.test(line)) return line;
    const at = line.indexOf(':') + 1;
    const kept = line.slice(at).split(',').filter((token) => !grants.includes(token.trim()));
    return line.slice(0, at) + kept.join(',');
};

// Whether each line of a file sits in its frontmatter: between the opening `---` on the first line and the next `---`.
const frontmatterLines = (lines: string[]): boolean[] =>
{
    const end = lines[0]?.trimEnd() === '---' ? lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---') : -1;
    return lines.map((_, i) => end > 0 && i > 0 && i < end);
};

// The text files under the given roots, the way the three checks read them.
export function shippedTextFiles(roots: string[] = ROOTS, root: string = ROOT): SweepFile[]
{
    const files: SweepFile[] = [];
    const skip = /(^|\/)(node_modules|\.git)(\/|$)/;
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const d of entries)
        {
            const full = path.join(dir, d.name);
            const rel = path.relative(root, full).split(path.sep).join('/');
            if (skip.test(rel)) continue;
            if (d.isDirectory()) { walk(full); continue; }
            if (!/\.(md|mdc|js|mts|ts|json|sh|ps1|html|txt)$/.test(d.name)) continue;
            try { files.push({ file: rel, text: fs.readFileSync(full, 'utf8') }); } catch { /* unreadable: nothing to sweep */ }
        }
    };
    for (const r of roots) walk(path.join(root, r));
    return files;
}

const each = (files: SweepFile[] | undefined, fn: (file: string, lineNumber: number, line: string, inFrontmatter: boolean) => void): void =>
{
    for (const { file, text } of files || shippedTextFiles())
    {
        const lines = text.split('\n');
        const front = frontmatterLines(lines);
        lines.forEach((line, i) => { if (!MCP_FIXTURE_MARKER.test(line)) fn(file, i + 1, line, front[i] === true); });
    }
};

// The renamed and retired server names (meta/stack-manifest.json) - each old browser spelling per engine is its own
// row there, plus the 1.x single `playwright` - and each alias's successor.
function oldNames(manifest?: Manifest): { successor: Record<string, string>; retired: string[] }
{
    const m: Manifest = manifest || JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8'));
    const successor = { ...((m.renamed && m.renamed.mcps) || {}) };
    return { successor, retired: [...((m.retired && m.retired.mcps) || [])] };
}

// 54. No server name the stack ever shipped is spelled bare, `mcp__<server>__<tool>`: since 2026-10-24 the stack ships
// no server at all, and a body naming one of its old names names a tool that resolves to nothing (a `tools:`
// allowlist silently drops it, a `ToolSearch select:` line silently finds none). The names are read from the
// manifest, never typed here - every name the stack renamed or retired (M31), today's included.
export function lintMcpToolNames({ files, names, grants }: { files?: SweepFile[]; names?: string[]; grants?: string[] } = {}): string[]
{
    let bareNames = names;
    let allowed = grants;
    try { allowed ??= navigationGrants(); }
    catch (err) { return [`meta/tool-adapters.json could not be read, so the tool-name sweep did not run: ${err instanceof Error ? err.message : String(err)}`]; }
    if (!bareNames)
    {
        try
        {
            const { successor, retired } = oldNames();
            bareNames = [...Object.keys(successor), ...retired];
        }
        catch (err) { return [`the manifest could not be read, so the tool-name sweep did not run: ${err instanceof Error ? err.message : String(err)}`]; }
    }
    // a tool or wildcard (`mcp__<s>__...`), or a whole-server grant ending the word (`mcp__<s>`)
    const bare = new RegExp(`mcp__(${[...new Set(bareNames)].sort((a, b) => b.length - a.length).map(escape).join('|')})(?:__|(?![A-Za-z0-9_-]))`, 'g');
    const out: string[] = [];
    each(files, (file, n, line, inFrontmatter) =>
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
const SEAT_GRANT_LINE = (file: string, line: string): boolean => /^stack\/agents\/[^/]+\.md$/.test(file) && /^(tools|disallowedTools):/.test(line);
export function lintStaleMcpToolNames({ files, entries, aliases }: { files?: SweepFile[]; entries?: PluginEntry[]; aliases?: PluginEntry[] } = {}): string[]
{
    let shipped = entries;
    let listed = aliases;
    try
    {
        // The plugin's own server declaration: none since the stack stopped shipping servers (lint 53 holds it).
        if (!shipped) shipped = [JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'))].filter((p) => p && p.mcpServers);
        // No RETIRED alias is listed since 2.2.1, so an old spelling is stale everywhere.
        if (!listed) listed = [];
    }
    catch (err) { return [`the plugin manifest could not be read, so the stale tool-name sweep did not run: ${err instanceof Error ? err.message : String(err)}`]; }
    const servers = new Map(shipped.map((e): [string, Set<string>] => [e.name, new Set(Object.keys(e.mcpServers || {}))]));
    const aliased = new Map(listed.map((e): [string, Set<string>] => [e.name, new Set(Object.keys(e.mcpServers || {}))]));
    const out: string[] = [];
    each(files, (file, n, line) =>
    {
        for (const match of line.matchAll(PLUGIN_TOOL_SPELLING))
        {
            const [plugin, server] = [match[1] as string, match[2] as string];
            const spelled = `mcp__plugin_${plugin}_${server}__`;
            if (!servers.has(plugin) && aliased.has(plugin) && aliased.get(plugin)?.has(server) && SEAT_GRANT_LINE(file, line)) continue;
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
// that calls a server the user may not have registered depends on it, and the stack's own server ids in prose. A
// placeholder (`<server>`, `*`, a pattern's `.`) names no server. The ids are read, never typed: the manifest's
// retired.mcps rows whose retired-plugins row carries the newest retirement - the release that took every server out.
// update-history.md is the release record and names what each release changed, so it is not read.
const BODY_FILE = /^(?:stack\/(?:skills|rules|agents)|setup-plugin\/(?:commands|references|skills))\/.*\.md$/;
const RELEASE_RECORD = 'setup-plugin/references/update-history.md';
const CONCRETE_SPELLING = /mcp__(?!plugin_[^A-Za-z0-9])(?=[A-Za-z0-9])[A-Za-z0-9][A-Za-z0-9._-]*/g;
function retiredServerIds(): string[]
{
    const { retired } = oldNames();
    const rows: { name: string; retiredIn?: string }[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'retired-plugins.json'), 'utf8')).plugins || [];
    const servers = rows.filter((r) => retired.includes(r.name) && r.retiredIn);
    const cmp = (a: string, b: string): number => a.split('.').map(Number).reduce((d, n, i) => d || n - (Number(b.split('.')[i]) || 0), 0);
    const newest = servers.map((r) => r.retiredIn as string).sort(cmp).pop();
    return servers.filter((r) => r.retiredIn === newest).map((r) => r.name);
}
export function lintServerFreeBodies({ files, names, grants }: { files?: SweepFile[]; names?: string[]; grants?: string[] } = {}): string[]
{
    let ids = names;
    let allowed = grants;
    try { allowed ??= navigationGrants(); }
    catch (err) { return [`meta/tool-adapters.json could not be read, so the server-free body sweep did not run: ${err instanceof Error ? err.message : String(err)}`]; }
    if (!ids)
    {
        try { ids = retiredServerIds(); }
        catch (err) { return [`the manifest or meta/retired-plugins.json could not be read, so the server-free body sweep did not run: ${err instanceof Error ? err.message : String(err)}`]; }
    }
    const id = ids.length ? new RegExp(`(?<![\\w./<>-])(${[...ids].sort((a, b) => b.length - a.length).map(escape).join('|')})(?![\\w-]|\\.md)`) : null;
    const bodies = (files || shippedTextFiles(['stack', 'setup-plugin'])).filter((f) => BODY_FILE.test(f.file) && f.file !== RELEASE_RECORD);
    const out: string[] = [];
    each(bodies, (file, n, line, inFrontmatter) =>
    {
        const spelled = withoutSeatGrants(file, line, allowed, inFrontmatter).match(CONCRETE_SPELLING);
        if (spelled) out.push(`${file}:${n} names the MCP tool \`${spelled[0]}\` - the stack depends on no MCP server, so a body names the job and the session-start tool order's tools for it. A deliberate example carries \`mcp-fixture\` in a comment.`);
        const named = id && id.exec(line);
        if (named) out.push(`${file}:${n} names \`${named[1]}\`, a server the stack retired - it ships none, so a body names the job, not a server. A deliberate example carries \`mcp-fixture\` in a comment.`);
    });
    return out;
}
