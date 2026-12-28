// The lines the MCP name checks read, and the patterns built from names. Pure: texts and names in, values out.
import { GRANT_LINE, MCP_FIXTURE_MARKER, SEAT_FILE, TOOLS_LINE } from './constants.mts';
import type { LineReader, PluginEntry, RetiredPlugin, SweepFile } from './types.mts';

// Whether each line of a file sits in its frontmatter: between the opening `---` on the first line and the next `---`.
const frontmatterLines = (lines: string[]): boolean[] =>
{
    const end = lines[0]?.trimEnd() === '---' ? lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---') : -1;
    return lines.map((_, i) => end > 0 && i > 0 && i < end);
};

// Each line of the files but the ones that carry the fixture marker.
export function eachLine(files: SweepFile[], read: LineReader): void
{
    for (const { file, text } of files)
    {
        const lines = text.split('\n');
        const front = frontmatterLines(lines);
        lines.forEach((line, i) => { if (!MCP_FIXTURE_MARKER.test(line)) read(file, i + 1, line, front[i] === true); });
    }
}

// The one lift of the 2026-10-24 ruling (2026-12-10, 'Read-only grant'): the frontmatter `tools:` line of a stack seat may
// name serena's `jobs.navigation` tools (meta/tool-adapters.json) as exact names. That line is a grant, not prose, so
// checks 54 and 67 read it with those names taken out; the same names on any other line or file still fail.
// Only the `tools:` line between the file's opening `---` pair is a grant, and only a comma-separated token that EQUALS a
// grant name is taken out - a longer name or a wildcard on one stays for the check to find.
export const withoutSeatGrants = (file: string, line: string, grants: string[], inFrontmatter: boolean): string =>
{
    if (!inFrontmatter || !SEAT_FILE.test(file) || !TOOLS_LINE.test(line)) return line;
    const at = line.indexOf(':') + 1;
    const kept = line.slice(at).split(',').filter((token) => !grants.includes(token.trim()));
    return line.slice(0, at) + kept.join(',');
};

export const isSeatGrantLine = (file: string, line: string): boolean => SEAT_FILE.test(file) && GRANT_LINE.test(line);

// The names as one alternation, the longest first, so that a name another one starts with is not cut short.
const anyOf = (names: string[]): string => [...names].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
// A tool or wildcard (`mcp__<s>__...`), or a whole-server grant ending the word (`mcp__<s>`).
export const bareSpelling = (names: string[]): RegExp => new RegExp(`mcp__(${anyOf([...new Set(names)])})(?:__|(?![A-Za-z0-9_-]))`, 'g');
// A server id in prose: not part of a path, a longer word or a file name. Null where there is no id.
export const serverInProse = (ids: string[]): RegExp | null => (ids.length ? new RegExp(`(?<![\\w./<>-])(${anyOf(ids)})(?![\\w-]|\\.md)`) : null);

export const serversByPlugin = (entries: PluginEntry[]): Map<string, Set<string>> => new Map(entries.map((e) => [e.name, new Set(Object.keys(e.mcpServers || {}))]));

// The retired servers whose plugin row carries the newest retirement - the release that took every server out.
export function retiredServerIds(retired: string[], rows: RetiredPlugin[]): string[]
{
    const servers = rows.filter((r) => retired.includes(r.name) && r.retiredIn);
    const cmp = (a: string, b: string): number => a.split('.').map(Number).reduce((d, n, i) => d || n - (Number(b.split('.')[i]) || 0), 0);
    const newest = servers.map((r) => r.retiredIn as string).sort(cmp).pop();
    return servers.filter((r) => r.retiredIn === newest).map((r) => r.name);
}
