#!/usr/bin/env node
// THE ADAPTER TABLE IS BUILT (tool preferences, phase 1). meta/tool-adapters.json is the one hand-edited home of each
// known MCP server type: how a registration is recognised (the server name an earlier release shipped it under, a launch
// package, a git source path, a URL host), which of its tools serve each job, and which edit files or act outward. meta/ is never installed,
// so the capture skill and the hooks read a built copy beside the skill's scripts, with each type's pinned version and
// full tool list folded in from meta/mcp-tools.json - a known type at its pin is then read from the table and never
// started. The stack ships no server since 2.10.1, so a type serves what the record's add-back launch serves: its whole
// pin, less a row's `off` list - the tools its upstream context turns off (serena's `claude-code`, whose sha256 the row's
// `upstream` field records for refresh-mcp-pins.mts's gate). Lint check 66 fails a stale copy, and a job or edit tool the
// server lacks.
//   node scripts/tool-adapters.mts            report drift (exit 1 on any)
//   node scripts/tool-adapters.mts --write    rewrite the built copy
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

interface JobRow { purpose?: unknown; default?: unknown }
interface TypeRow { pin: string; off?: unknown; jobs?: Record<string, unknown>; stack?: unknown; packages?: unknown; sources?: unknown; hosts?: unknown; edit?: unknown }
interface AdapterMeta { builtins?: unknown; deferred?: unknown; jobs?: Record<string, JobRow>; types?: Record<string, TypeRow> }
interface PinnedServer { version?: string; tools?: string[] }
interface PinnedTools { servers?: Record<string, PinnedServer> }
interface JobOut { purpose: string; default?: string[] }
interface TypeOut
{
    pin: string; stack: string[]; packages: string[]; sources: string[]; hosts: string[];
    jobs: Record<string, string[]>; edit: string[]; version: string | null; tools: string[];
}
interface AdapterTable
{
    generatedBy: string; builtins: string[]; deferred: string[];
    jobs: Record<string, JobOut>; types: Record<string, TypeOut>;
}

const ROOT = path.join(import.meta.dirname, '..');
export const META = path.join(ROOT, 'meta', 'tool-adapters.json');
const TOOLS = path.join(ROOT, 'meta', 'mcp-tools.json');
export const SHIPPED = path.join(ROOT, 'stack', 'skills', 'capture-preferences', 'scripts', 'tool-adapters.json');
const SHIPPED_REL = 'stack/skills/capture-preferences/scripts/tool-adapters.json';

const readJson = <T,>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8'));
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

// The table every reader takes: the jobs, built-ins and deferred built-ins as written, each type with its pin's version and tool list - the
// whole pin, less its row's `off` list. Throws on the first row that names a tool, a job or a pin the sources do not have.
export function build({ meta = readJson<AdapterMeta>(META), tools = readJson<PinnedTools>(TOOLS) }: { meta?: AdapterMeta; tools?: PinnedTools } = {}): AdapterTable
{
    const servers = (tools && tools.servers) || {};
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

const render = (table: AdapterTable): string => `${JSON.stringify(table, null, 2)}\n`;
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// The built copy against what the sources build now; a source that cannot be built is a finding too.
export function drift({ file = SHIPPED }: { file?: string } = {}): string[]
{
    let want: string;
    try { want = render(build()); }
    catch (err) { return [`meta/tool-adapters.json does not build: ${messageOf(err)}`]; }
    let have: string;
    try { have = fs.readFileSync(file, 'utf8'); }
    catch { return [`${SHIPPED_REL} is missing - run npm run tool-adapters`]; }
    return have === want ? [] : [`${SHIPPED_REL} is not what meta/tool-adapters.json builds - run npm run tool-adapters`];
}

// Loading hook-prelude sets the project's variables on process.env and makes stdout block: a step for the CLI alone, never
// for lint-skills or the tests, which import this file.
async function main(): Promise<number>
{
    const { blockingStdio } = await import('../stack/hooks/hook-prelude.mts');
    blockingStdio();
    if (process.argv.includes('--write'))
    {
        try { fs.writeFileSync(SHIPPED, render(build())); }
        catch (err) { console.error(`tool-adapters: ${messageOf(err)}`); return 1; }
        console.log(`tool-adapters: ${SHIPPED_REL} written`);
        return 0;
    }
    const found = drift();
    for (const finding of found) console.log(finding);
    console.log(found.length ? `tool-adapters: ${found.length} finding(s)` : 'tool-adapters: the built copy matches meta/tool-adapters.json');
    return found.length ? 1 : 0;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
    void main().then((code) => process.exit(code));
