// tools-classify.mts - one server's registration read as data: its known type, its tools' prefix, its hash and the shape of its tools. Nothing here touches the file system.
import type { AdapterType, Adapters, Classification, ServerDef, ToolMeta } from './tools-types.mts';
import type { ToolInfo } from './mcp-client-types.mts';
import { GIT_SOURCE } from './tools-constants.mts';
import { sha256 } from './tools-stamp.mts';

// A launch word naming the package, bare or at a version (`pkg@1.2.3`, `pkg==1.2.3`, `pkg[extra]==1.2.3`).
function packageVersion(word: string, pkg: string): { version: string | null } | null
{
    if (word === pkg) return { version: null };
    if (!word.startsWith(pkg)) return null;
    const m = /^(?:\[[^\]]*\])?(?:@|==)([^\s@=]+)$/.exec(word.slice(pkg.length));
    return m ? { version: m[1] as string } : null;
}
// A launch word that is a git source whose path ends in the row's source (`<owner>/<name>`), at the path's start or after a `/`;
// a git host reads the owner and name in any letter case.
function gitSourceMatches(word: string, source: string): boolean
{
    const where = GIT_SOURCE.exec(word)?.[1]?.toLowerCase();
    const wanted = source.toLowerCase();
    return where !== undefined && (where === wanted || where.endsWith(`/${wanted}`));
}
// The known type a registration is, and whether it runs at the table's pinned version - read from the table, never started.
export function classify(def: unknown, { plugin = null, adapters }: { plugin?: string | null; adapters: Adapters }): Classification
{
    const types = Object.entries(adapters.types || {});
    if (plugin) for (const [type, t] of types) if (t.stack.includes(plugin)) return { type, version: t.version, atPin: true };
    const d: ServerDef = def && typeof def === 'object' ? def : {};
    let host: string | null = null;
    try { host = d.url ? new URL(String(d.url)).host : null; } catch { host = null; }
    if (host) for (const [type, t] of types) if (t.hosts.includes(host)) return { type, version: null, atPin: t.version === null };
    const words = [d.command, ...(Array.isArray(d.args) ? d.args : [])].filter((w) => w !== undefined && w !== null).map(String);
    for (const [type, t] of types)
        for (const pkg of t.packages)
            for (const word of words)
            {
                const m = packageVersion(word, pkg);
                if (m) return { type, version: m.version, atPin: m.version !== null && m.version === t.version };
            }
    for (const [type, t] of types)
        for (const source of t.sources || [])
            if (words.some((word) => gitSourceMatches(word, source))) return { type, version: null, atPin: false };
    return { type: null, version: null, atPin: false };
}
// What a refresh compares: the launch, never its env or headers - a rotated key lists the same tools.
export function registrationHash(def: unknown): string
{
    const d: ServerDef = def && typeof def === 'object' ? def : {};
    const shape = { type: d.type || null, command: d.command || null, args: Array.isArray(d.args) ? d.args.map(String) : [], url: d.url || null };
    return sha256(JSON.stringify(shape));
}
// The name Claude Code gives a server's tools: `mcp__<server>__`, a plugin's `mcp__plugin_<plugin>_<server>__`.
const safeName = (x: unknown): string => String(x).replace(/[^A-Za-z0-9_-]/g, '_');
export const prefixOf = (name: string, plugin?: string | null): string => (plugin ? `mcp__plugin_${safeName(plugin)}_${safeName(name)}__` : `mcp__${safeName(name)}__`);
export const ownLabel = (name: unknown): string => `own:${String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'server'}`;
export const tableTools = (t: AdapterType): Record<string, ToolMeta> => Object.fromEntries(t.tools.map((n) => [n, { readOnly: null, destructive: t.edit.includes(n) ? true : null, target: null }]));
export const listedTools = (list: ToolInfo[]): Record<string, ToolMeta> => Object.fromEntries(list.map((t) => [t.name, { readOnly: t.readOnly, destructive: t.destructive, target: t.target }]));
export const namesTools = (names: Iterable<string>): Record<string, ToolMeta> => Object.fromEntries([...names].sort().map((n) => [n, { readOnly: null, destructive: null, target: null }]));
