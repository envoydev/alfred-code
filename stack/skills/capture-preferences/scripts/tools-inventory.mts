// tools-inventory.mts - one server's type and prefix, the inventory of every tool the machine reaches and its refresh on update.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as client from './mcp-client.mts';
import type { AdapterType, Adapters, Candidate, Classification, Env, Inventory, InventoryEntry, ListPlugins, PluginRow, Registrations, ServerDef, ToolInfo, ToolMeta } from './tools-types.mts';
import { GIT_SOURCE, LIST_TIMEOUT_MS } from './tools-constants.mts';
import { isOwn, readAdapters } from './tools-base.mts';
import { parseToolsDoc, readToolsDoc } from './tools-prefs-doc.mts';
import { accountFileOf, claudePluginList, enabledPlugins, pluginDef, pluginRows, readInventory, registrations, registrationsAt, writeInventory } from './tools-registrations.mts';

// ---------------------------------------------------------------- one server: its type, its prefix, its registration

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
export function classify(def: unknown, { plugin = null, adapters = readAdapters() }: { plugin?: string | null; adapters?: Adapters } = {}): Classification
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
    return crypto.createHash('sha256').update(JSON.stringify(shape)).digest('hex');
}
// The name Claude Code gives a server's tools: `mcp__<server>__`, a plugin's `mcp__plugin_<plugin>_<server>__`.
const safeName = (x: unknown): string => String(x).replace(/[^A-Za-z0-9_-]/g, '_');
export const prefixOf = (name: string, plugin?: string | null): string => (plugin ? `mcp__plugin_${safeName(plugin)}_${safeName(name)}__` : `mcp__${safeName(name)}__`);
const ownLabel = (name: unknown): string => `own:${String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'server'}`;
const tableTools = (t: AdapterType): Record<string, ToolMeta> => Object.fromEntries(t.tools.map((n) => [n, { readOnly: null, destructive: t.edit.includes(n) ? true : null, target: null }]));
const listedTools = (list: ToolInfo[]): Record<string, ToolMeta> => Object.fromEntries(list.map((t) => [t.name, { readOnly: t.readOnly, destructive: t.destructive, target: t.target }]));
const namesTools = (names: Iterable<string>): Record<string, ToolMeta> => Object.fromEntries([...names].sort().map((n) => [n, { readOnly: null, destructive: null, target: null }]));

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

// The inventory: a known type at its pin from the table, every other server listed once (all in parallel, each capped),
// a failed one from the session's own names, and the servers only the session lists (a claude.ai connector) from those.
export async function takeInventory({ projectRoot, env = process.env, adapters = readAdapters(), sessionTools = [], listPlugins = claudePluginList, list = client.listServer, now = () => new Date().toISOString(), previous = null, labels = {} }: { projectRoot: string; env?: Env; adapters?: Adapters; sessionTools?: unknown[]; listPlugins?: ListPlugins; list?: typeof client.listServer; now?: () => string | Date; previous?: Inventory | null; labels?: Record<string, string> }): Promise<{ inventory: Inventory; lines: string[] }>
{
    const lines: string[] = [];
    const session = new Map<string, Set<string>>();
    for (const raw of sessionTools)
    {
        const name = String(raw || '').trim();
        const at = name.lastIndexOf('__');
        if (!name.startsWith('mcp__') || at <= 'mcp_'.length) continue;
        const prefix = name.slice(0, at + 2);
        if (!session.has(prefix)) session.set(prefix, new Set());
        (session.get(prefix) as Set<string>).add(name.slice(at + 2));
    }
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
    return { inventory: { version: 1, captured: String(now()).slice(0, 10), servers: sorted }, lines };
}

// ---------------------------------------------------------------- the refresh on update

// The inventory brought up to date without a capture: an older release's server plugin and every registration of a known
// type at its pin are re-read from the table, a registration whose launch changed is listed again (all in parallel, each
// capped), one that is gone leaves, and every other server is never started. A server that cannot be listed keeps its entry and its old
// registration, so the next update tries again. Written only when something changed; a scope it cannot read keeps its own.
type Next = { kind: 'keep'; failed?: string } | { kind: 'gone' } | { kind: 'entry'; entry: InventoryEntry; how: 'table' | 'exchange' };
export async function refreshInventory({ projectRoot, env = process.env, adapters = readAdapters(), list = client.listServer, listPlugins = claudePluginList }: { projectRoot: string; env?: Env; adapters?: Adapters; list?: typeof client.listServer; listPlugins?: ListPlugins }): Promise<{ state: string; lines: string[] }>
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
    // The current launch: a def, 'gone', or 'unread' (its scope or the plugin listing could not be read).
    async function current(e: InventoryEntry): Promise<'unread' | 'gone' | { def: ServerDef; pluginRoot: string | null }>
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
    async function next(e: InventoryEntry | null): Promise<Next>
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
        const r = results[i] as Next;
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
    // A ranked tool the new listing lacks: named once here, for the servers this run changed - the start line skips its rank.
    const doc = touched.length ? readToolsDoc(projectRoot) : null;
    if (doc)
    {
        const said = new Set<string>();
        for (const entry of parseToolsDoc(doc.text, adapters).entries)
            for (const rank of entry.ranks || [])
            {
                if (rank.kind !== 'server') continue;
                const sv = touched.find((t) => t.type === rank.type);
                if (!sv) continue;
                for (const tool of rank.tools)
                {
                    const key = `${rank.type} ${tool}`;
                    if (sv.tools[tool] || said.has(key)) continue;
                    said.add(key);
                    lines.push(`!! tools: ${key} is gone from ${sv.prefix} - its rank is skipped until /capture-preferences tools runs again`);
                }
            }
    }
    if (!changed) return { state: 'unchanged', lines };
    writeInventory(projectRoot, { ...raw, servers });
    return { state: 'refreshed', lines };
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
