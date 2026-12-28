// tools-inventory.mts - the inventory of every tool the machine reaches, taken by a capture, and the browser servers started without the project's store.
import fs from 'node:fs';
import path from 'node:path';
import type { AdapterType, Adapters, Candidate, Env, Inventory, InventoryEntry, ListPlugins, Registrations } from './tools-types.mts';
import type { TakeOptions } from './tools-inventory-types.mts';
import { LIST_TIMEOUT_MS } from './mcp-client-constants.mts';
import { listServer } from './mcp-client.mts';
import { readAdapters } from './tools-base.mts';
import { classify, listedTools, namesTools, ownLabel, prefixOf, registrationHash, tableTools } from './tools-classify.mts';
import { isOwn } from './tools-doc-rules.mts';
import { accountFileOf, claudePluginList, enabledPlugins, pluginDef, pluginRows, registrations } from './tools-registrations.mts';

// Every server this project reaches, by the name its tools carry. A name at several scopes is taken where Claude Code
// takes it - local, then project, then user; an enabled plugin's servers sit under their own plugin prefix.
async function candidates({ projectRoot, env, listPlugins, lines }: { projectRoot: string; env: Env; listPlugins: ListPlugins; lines: string[] }): Promise<Candidate[]>
{
    const regs = registrations({ projectRoot, accountFile: accountFileOf(env) });
    const byName = new Map<string, Candidate>();
    for (const scope of ['user', 'project', 'local'])
        for (const [name, def] of Object.entries((regs[scope] as Registrations).servers)) byName.set(name, { name, scope, plugin: null, pluginRoot: null, def: def && typeof def === 'object' ? def : {} });
    const out = [...byName.values()];
    const listing = await listPlugins(projectRoot);
    if (listing && listing.ok)
    {
        for (const row of pluginRows(listing.out, projectRoot))
        {
            if (!row.enabled) continue;
            for (const server of Object.keys(row.servers)) out.push({ name: server, scope: 'plugin', plugin: row.name, pluginRoot: row.installPath, def: pluginDef(row, server) });
        }
    }
    else
    {
        lines.push('tools: the claude CLI did not answer - plugin servers taken from the settings\' enabledPlugins');
        const stackNames = new Set(Object.values(readAdapters().types || {}).flatMap((t) => t.stack));
        for (const [name, on] of enabledPlugins(projectRoot, env)) if (on && stackNames.has(name)) out.push({ name, scope: 'plugin', plugin: name, pluginRoot: null, def: {} });
    }
    return out;
}

// The session's own MCP tool names, by the prefix of their server.
function sessionServers(names: unknown[]): Map<string, Set<string>>
{
    const session = new Map<string, Set<string>>();
    for (const raw of names)
    {
        const name = String(raw || '').trim();
        const at = name.lastIndexOf('__');
        if (!name.startsWith('mcp__') || at <= 'mcp_'.length) continue;
        const prefix = name.slice(0, at + 2);
        if (!session.has(prefix)) session.set(prefix, new Set());
        (session.get(prefix) as Set<string>).add(name.slice(at + 2));
    }
    return session;
}

// The inventory: a known type at its pin from the table, every other server listed once (all in parallel, each capped),
// a failed one from the session's own names, and the servers only the session lists (a claude.ai connector) from those.
export async function takeInventory({ projectRoot, env = process.env, adapters = readAdapters(), sessionTools = [], listPlugins = claudePluginList, list = listServer, now = () => new Date().toISOString(), previous = null, labels = {} }: TakeOptions): Promise<{ inventory: Inventory; lines: string[] }>
{
    const lines: string[] = [];
    const session = sessionServers(sessionTools);
    const was = (prefix: string): InventoryEntry | null => (previous && previous.servers && previous.servers[prefix]) || null;
    const found = await candidates({ projectRoot, env, listPlugins, lines });
    const servers: Record<string, InventoryEntry> = {};
    await Promise.all(found.map(async (c) =>
    {
        const prefix = prefixOf(c.name, c.plugin);
        const cls = classify(c.def, { plugin: c.plugin, adapters });
        const before = was(prefix);
        const keptType = before && isOwn(before.type) ? before.type : null;
        const entry = {
            name: c.name, prefix, scope: c.scope, ...(c.plugin ? { plugin: c.plugin } : {}),
            type: cls.type || labels[prefix] || keptType || ownLabel(c.name), version: cls.version, registration: registrationHash(c.def),
        };
        let listing: Pick<InventoryEntry, 'listed' | 'why' | 'tools'>;
        if (cls.type && cls.atPin) listing = { listed: 'table', tools: tableTools(adapters.types[cls.type] as AdapterType) };
        else
        {
            const r = await list(c.def, { env, pluginRoot: c.pluginRoot, timeoutMs: LIST_TIMEOUT_MS });
            if (r.ok) listing = { listed: 'exchange', tools: listedTools(r.tools) };
            else if (session.has(prefix)) listing = { listed: 'session', why: r.why, tools: namesTools(session.get(prefix) as Set<string>) };
            else listing = { listed: 'failed', why: r.why, tools: {} };
        }
        servers[prefix] = { ...entry, ...listing };
    }));
    for (const [prefix, names] of session)
    {
        if (servers[prefix]) continue;
        const name = prefix.slice('mcp__'.length, -2);
        const before = was(prefix);
        servers[prefix] = { name, prefix, scope: 'session', type: labels[prefix] || (before && isOwn(before.type) ? before.type : ownLabel(name)), version: null, registration: null, listed: 'session', tools: namesTools(names) };
    }
    const sorted = Object.fromEntries(Object.keys(servers).sort().map((k): [string, InventoryEntry] => [k, servers[k] as InventoryEntry]));
    for (const e of Object.values(sorted))
        lines.push(`tools: ${e.prefix} - ${e.type}${e.version ? ` ${e.version}` : ''} - ${Object.keys(e.tools).length} tools (${e.listed}${e.why && e.listed === 'failed' ? `: ${e.why}` : ''})`);
    lines.push(...secretsLines({ projectRoot, env, adapters }));
    return { inventory: { version: 1, captured: now().slice(0, 10), servers: sorted }, lines };
}

// A browser server the user registered (the stack ships none since 2.10.1) fills a login from the project's store only
// when Playwright was started with `--secrets <dotenv file>`; without it a key name is typed as the literal text (a
// reported login, 2026-11-13). Each such registration is named with the args to add, while the store exists - Playwright
// reads the file at start and fails to start when it is gone, so the arg is the user's to add, never written here. The
// store is checked for presence only; no value is read.
export function secretsLines({ projectRoot, env = process.env, adapters = readAdapters() }: { projectRoot: string; env?: Env; adapters?: Adapters }): string[]
{
    const custom = env.ALFRED_CODE_DATA_PATH && path.isAbsolute(env.ALFRED_CODE_DATA_PATH) ? env.ALFRED_CODE_DATA_PATH : null;
    const store = path.join(custom || path.resolve(projectRoot, '.alfred'), '.secrets');
    try { if (!fs.statSync(store).isFile()) return []; } catch { return []; }
    const accountFile = accountFileOf(env);
    const regs = registrations({ projectRoot, accountFile });
    const lines: string[] = [];
    for (const scope of ['project', 'local', 'user'])
        for (const [name, def] of Object.entries((regs[scope] as Registrations).servers))
        {
            if (!def || typeof def !== 'object' || classify(def, { adapters }).type !== 'playwright') continue;
            const args = Array.isArray(def.args) ? def.args.map(String) : [];
            if (args.some((a) => a === '--secrets' || a.startsWith('--secrets='))) continue;
            const where = scope === 'project' ? '.mcp.json' : accountFile;
            lines.push(`browser: ${name} (${scope}, ${where}) was started without --secrets, so a login types a key name from the store literally - add "--secrets", "${store}" to its args and reconnect it with /mcp`);
        }
    return lines;
}
