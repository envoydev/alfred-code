// tools-refresh.mts - the inventory's refresh on update: each entry re-read from the table or listed again where its registration changed.
import type { AdapterType, Adapters, InventoryEntry, PluginRow, Registrations } from './tools-types.mts';
import type { CurrentLaunch, RefreshOptions, RefreshStep } from './tools-inventory-types.mts';
import { LIST_TIMEOUT_MS } from './mcp-client-constants.mts';
import { listServer } from './mcp-client.mts';
import { readAdapters } from './tools-base.mts';
import { classify, listedTools, ownLabel, registrationHash, tableTools } from './tools-classify.mts';
import { isOwn } from './tools-doc-rules.mts';
import { parseToolsDoc, readToolsDoc } from './tools-prefs-doc.mts';
import { accountFileOf, claudePluginList, pluginDef, pluginRows, readInventory, registrationsAt, writeInventory } from './tools-registrations.mts';

// A ranked tool the new listing lacks: named once here, for the servers this run changed - the start line skips its rank.
function goneRankLines(projectRoot: string, touched: InventoryEntry[], adapters: Adapters): string[]
{
    const doc = touched.length ? readToolsDoc(projectRoot) : null;
    const said = new Map<string, string>();
    for (const rank of doc ? parseToolsDoc(doc.text, adapters).entries.flatMap((e) => e.ranks) : [])
    {
        const server = rank.kind === 'server' ? touched.find((t) => t.type === rank.type) : undefined;
        if (rank.kind !== 'server' || !server) continue;
        for (const tool of rank.tools)
            if (!server.tools[tool]) said.set(`${rank.type} ${tool}`, `!! tools: ${rank.type} ${tool} is gone from ${server.prefix} - its rank is skipped until /capture-preferences tools runs again`);
    }
    return [...said.values()];
}

// The inventory brought up to date without a capture: an older release's server plugin and every registration of a known
// type at its pin are re-read from the table, a registration whose launch changed is listed again (all in parallel, each
// capped), one that is gone leaves, and every other server is never started. A server that cannot be listed keeps its entry and its old
// registration, so the next update tries again. Written only when something changed; a scope it cannot read keeps its own.
export async function refreshInventory({ projectRoot, env = process.env, adapters = readAdapters(), list = listServer, listPlugins = claudePluginList }: RefreshOptions): Promise<{ state: string; lines: string[] }>
{
    const raw = readInventory(projectRoot);
    if (raw === null) return { state: 'none', lines: [] };
    if (raw === 'garbage') return { state: 'none', lines: ['!! tools: tools-inventory.json is not valid JSON - re-run /capture-preferences tools'] };
    const accountFile = accountFileOf(env);
    const scopes = new Map<string, Registrations>();
    const scopeOf = (scope: string): Registrations => { if (!scopes.has(scope)) scopes.set(scope, registrationsAt(scope, { projectRoot, accountFile })); return scopes.get(scope) as Registrations; };
    // The promise is kept, not its answer: the entries ask in parallel, and the listing is one CLI start of up to 45 s.
    let plugins: Promise<PluginRow[] | 'unread'> | null = null;
    const pluginsOf = (): Promise<PluginRow[] | 'unread'> => (plugins ||= Promise.resolve(listPlugins(projectRoot)).then((r): PluginRow[] | 'unread' => (r && r.ok ? pluginRows(r.out, projectRoot) : 'unread'), (): 'unread' => 'unread'));
    const stackType = (e: InventoryEntry): string | null => (e.scope === 'plugin' && e.plugin ? classify({}, { plugin: e.plugin, adapters }).type : null);
    async function current(e: InventoryEntry): Promise<CurrentLaunch>
    {
        if (e.scope === 'plugin')
        {
            const rows = await pluginsOf();
            if (rows === 'unread') return 'unread';
            const row = rows.find((r) => r.name === e.plugin);
            return row && row.servers[e.name] ? { def: pluginDef(row, e.name), pluginRoot: row.installPath } : 'gone';
        }
        const regs = scopeOf(e.scope);
        if (regs.state === 'unreadable') return 'unread';
        const def = regs.servers[e.name];
        return def === undefined ? 'gone' : { def: def && typeof def === 'object' ? def : {}, pluginRoot: null };
    }
    const fromTable = ({ why, ...e }: InventoryEntry, type: string, extra: Partial<InventoryEntry>): InventoryEntry => ({ ...e, type, version: (adapters.types[type] as AdapterType).version, ...extra, listed: 'table', tools: tableTools(adapters.types[type] as AdapterType) });
    async function next(e: InventoryEntry | null): Promise<RefreshStep>
    {
        if (!e || typeof e !== 'object' || !e.prefix || e.scope === 'session' || !e.registration) return { kind: 'keep' };
        const own = stackType(e);
        if (own) return { kind: 'entry', entry: fromTable(e, own, { registration: e.registration }), how: 'table' };
        const now = await current(e);
        if (now === 'unread') return { kind: 'keep' };
        if (now === 'gone') return { kind: 'gone' };
        const hash = registrationHash(now.def);
        const cls = classify(now.def, { plugin: e.plugin || null, adapters });
        if (cls.type && cls.atPin) return { kind: 'entry', entry: { ...fromTable(e, cls.type, { registration: hash }), version: cls.version }, how: 'table' };
        if (hash === e.registration && e.listed !== 'table') return { kind: 'keep' };
        const r = await list(now.def, { env, pluginRoot: now.pluginRoot, timeoutMs: LIST_TIMEOUT_MS });
        if (!r.ok) return { kind: 'keep', failed: r.why || 'no answer' };
        const { why, ...rest } = e;
        return { kind: 'entry', entry: { ...rest, type: cls.type || (isOwn(e.type) ? e.type : ownLabel(e.name)), version: cls.version, registration: hash, listed: 'exchange', tools: listedTools(r.tools) }, how: 'exchange' };
    }
    const keys = Object.keys(raw.servers);
    const results = await Promise.all(keys.map((k) => next(raw.servers[k] as InventoryEntry)));
    const lines: string[] = [];
    const servers: Record<string, InventoryEntry> = {};
    const touched: InventoryEntry[] = [];
    keys.forEach((k, i) =>
    {
        const e = raw.servers[k] as InventoryEntry;
        const r = results[i] as RefreshStep;
        if (r.kind === 'gone') { lines.push(`tools: ${e.prefix} is no longer registered - dropped from the inventory`); return; }
        if (r.kind === 'keep')
        {
            if (r.failed) lines.push(`!! tools: ${e.prefix} could not be re-listed (${r.failed}) - its recorded tools stand`);
            servers[k] = e;
            return;
        }
        const entry = r.entry;
        servers[k] = entry;
        if (JSON.stringify(entry) === JSON.stringify(e)) return;
        touched.push(entry);
        const n = Object.keys(entry.tools).length;
        lines.push(r.how === 'table' ? `tools: ${e.prefix} re-read from the table - ${n} tools` : `tools: ${e.prefix} re-listed - ${n} tools`);
    });
    const changed = touched.length > 0 || Object.keys(servers).length !== keys.length;
    for (const line of goneRankLines(projectRoot, touched, adapters)) lines.push(line);
    if (!changed) return { state: 'unchanged', lines };
    writeInventory(projectRoot, { ...raw, servers });
    return { state: 'refreshed', lines };
}
