// The adapter table built from its two sources. Pure.
import type { AdapterMeta, AdapterTable, JobOut, PinnedTools, TypeOut } from './types.mts';

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

// The table every reader takes: the jobs, built-ins and deferred built-ins as written, each type with its pin's version and tool list - the
// whole pin, less its row's `off` list. Throws on the first row that names a tool, a job or a pin the sources do not have.
export function tableOf(meta: AdapterMeta, tools: PinnedTools): AdapterTable
{
    const servers = tools.servers || {};
    const builtins = listOf(meta.builtins);
    const deferred = listOf(meta.deferred);
    for (const name of deferred) if (!builtins.includes(name)) throw new Error(`deferred: '${name}' is not a built-in`);
    const jobs: Record<string, JobOut> = {};
    for (const [job, row] of Object.entries(meta.jobs || {}))
        jobs[job] = { purpose: String(row.purpose || ''), ...(row.default ? { default: listOf(row.default) } : {}) };
    const types: Record<string, TypeOut> = {};
    for (const [type, row] of Object.entries(meta.types || {}))
    {
        const pinned = servers[row.pin];
        if (!pinned || !Array.isArray(pinned.tools)) throw new Error(`${type}: pin '${row.pin}' has no row in meta/mcp-tools.json`);
        const version = pinned.version === undefined ? null : pinned.version;
        const off = new Set(listOf(row.off));
        for (const tool of off) if (!pinned.tools.includes(tool)) throw new Error(`${type}: off tool ${tool} is not a tool of ${row.pin} at ${version}`);
        const served = pinned.tools.filter((t) => !off.has(t));
        const have = new Set(served);
        const where = off.size ? ' as its upstream context serves it' : '';
        const known = (tool: string): string => { if (!have.has(tool)) throw new Error(`${type}: ${tool} is not a tool of ${row.pin} at ${version}${where}`); return tool; };
        const typeJobs: Record<string, string[]> = {};
        for (const [job, list] of Object.entries(row.jobs || {}))
        {
            if (!jobs[job]) throw new Error(`${type}: job '${job}' is not in jobs`);
            typeJobs[job] = listOf(list).map(known);
        }
        types[type] = {
            pin: row.pin, stack: listOf(row.stack), packages: listOf(row.packages), sources: listOf(row.sources), hosts: listOf(row.hosts),
            jobs: typeJobs, edit: listOf(row.edit).map(known), version, tools: served.sort(),
        };
    }
    for (const [job, row] of Object.entries(jobs))
        for (const rank of row.default || [])
            if (!types[rank] && !builtins.includes(rank)) throw new Error(`${job}: default '${rank}' is neither a type nor a built-in`);
    return { generatedBy: 'tool-adapters', builtins, deferred, jobs, types };
}

export const render = (table: AdapterTable): string => `${JSON.stringify(table, null, 2)}\n`;
