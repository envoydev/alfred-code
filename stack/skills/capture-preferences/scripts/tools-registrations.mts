// tools-registrations.mts - the inventory file and what a project reaches: the registrations of each scope, the settings files and the plugin rows.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import * as prefs from './preferences-command.mts';
import * as client from './mcp-client.mts';
import type { Env, Inventory, PluginListEntry, PluginListing, PluginRow, RegistrationFile, Registrations, ServerDef } from './tools-types.mts';
import { ACCOUNT_FILE_MAX_BYTES, PLUGIN_LIST_TIMEOUT_MS } from './tools-constants.mts';
import { readText } from './tools-base.mts';

// ---------------------------------------------------------------- the inventory file

export const inventoryPath = (projectRoot: string): string => path.resolve(projectRoot, prefs.dataRoot(projectRoot), 'state', 'tools-inventory.json');
// The inventory, null when there is none, 'garbage' when the file is not one.
export function readInventory(projectRoot: string): Inventory | 'garbage' | null
{
    const text = readText(inventoryPath(projectRoot));
    if (text === null) return null;
    try
    {
        const inv = JSON.parse(text);
        return inv && typeof inv === 'object' && inv.servers && typeof inv.servers === 'object' ? inv : 'garbage';
    }
    catch { return 'garbage'; }
}
export const usableInventory = (inv: Inventory | 'garbage' | null): Inventory | null => (inv && inv !== 'garbage' ? inv : null);
// Written beside itself and renamed over the file, so a reader never meets half an inventory.
export function writeInventory(projectRoot: string, inventory: Inventory): void
{
    const file = inventoryPath(projectRoot);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(inventory, null, 2)}\n`);
    fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- what this project reaches

export const accountFileOf = (env: Env = process.env): string => path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');

// One scope's registrations, read-only, judged as scripts/install/mcp.mts registrationsAt judges them (a test holds the
// two equal): `claude mcp get` would start the server to health-check it, and a known type is never started. The account
// file is the CLI's own and whole only as an object; a 0-byte, array or scalar one is unreadable.
export function registrationsAt(scope: string, { projectRoot, accountFile }: { projectRoot: string; accountFile: string }): Registrations
{
    const read = readRegistrationFile(scope === 'project' ? path.join(projectRoot, '.mcp.json') : accountFile, scope);
    return 'state' in read ? { state: read.state, servers: {} } : { state: 'read', servers: serversAt(scope, read.data, projectRoot) };
}
// One registration file parsed: its state where it cannot be read, else its data - null for an empty project file.
function readRegistrationFile(file: string, scope: string): { state: string } | { data: RegistrationFile | null }
{
    let data: RegistrationFile | null;
    try { const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); data = raw.trim() ? JSON.parse(raw) : scope === 'project' ? {} : null; }
    catch (err) { return { state: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'unreadable' }; }
    if (scope !== 'project' && (!data || typeof data !== 'object' || Array.isArray(data))) return { state: 'unreadable' };
    return { data };
}
// This project's entry under the account file's `projects`. The CLI keys a project by the path it was started from, so a
// symlinked or differently spelt key (`/var` for `/private/var`, `C:/` for `C:\`) is found by what it resolves to.
function projectEntryOf(data: RegistrationFile | null, projectRoot: string): RegistrationFile | undefined
{
    const projects = (data && data.projects) || {};
    let real = projectRoot;
    try { real = fs.realpathSync(projectRoot); } catch { /* the path as given */ }
    let hit: RegistrationFile | undefined = projects[projectRoot] || projects[real];
    if (!hit) for (const [key, value] of Object.entries(projects))
    {
        let resolved: string;
        try { resolved = fs.realpathSync(key); } catch { continue; }
        if (resolved === real) { hit = value; break; }
    }
    return hit;
}
// A scope's servers out of its parsed file: the project file's and the account file's top-level `mcpServers`, or this project's entry under `projects`.
function serversAt(scope: string, data: RegistrationFile | null, projectRoot: string): Registrations['servers']
{
    let servers = data && data.mcpServers;
    if (scope === 'local') servers = (projectEntryOf(data, projectRoot) || {}).mcpServers;
    return servers && typeof servers === 'object' && !Array.isArray(servers) ? servers as Registrations['servers'] : {};
}
// The servers this project switched off: `disabledMcpServers` in the project's account-file entry, 'an opt-out list for
// user-configured servers, plugin servers ...' that Claude Code does not connect to (code.claude.com/docs/en/mcp, 'Disable a
// server without removing it', read 2026-12-09).
function disabledAt(data: RegistrationFile | null, projectRoot: string): Set<string>
{
    const list = (projectEntryOf(data, projectRoot) || {}).disabledMcpServers;
    return new Set(Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : []);
}
// The account file's servers for this project, local scope before user scope, from ONE read - none when the file is missing, not JSON or over the cap, and `overCap` says the last. `off` is the project's disabledMcpServers from the same read.
export function accountServers(accountFile: string, projectRoot: string): { servers: Registrations['servers'][]; off: Set<string>; overCap: boolean }
{
    let size = 0;
    try { size = fs.statSync(accountFile).size; } catch { return { servers: [], off: new Set(), overCap: false }; }
    if (size > ACCOUNT_FILE_MAX_BYTES) return { servers: [], off: new Set(), overCap: true };
    const read = readRegistrationFile(accountFile, 'user');
    if (!('data' in read)) return { servers: [], off: new Set(), overCap: false };
    // a server this project switched off is not reached, whichever scope registered it
    const off = disabledAt(read.data, projectRoot);
    const on = (found: Registrations['servers']): Registrations['servers'] => Object.fromEntries(Object.entries(found).filter(([name]) => !off.has(name)));
    return { servers: ['local', 'user'].map((scope) => on(serversAt(scope, read.data, projectRoot))), off, overCap: false };
}
export function registrations({ projectRoot, accountFile = accountFileOf() }: { projectRoot: string; accountFile?: string }): Record<string, Registrations>
{
    return Object.fromEntries(['project', 'user', 'local'].map((scope): [string, Registrations] => [scope, registrationsAt(scope, { projectRoot, accountFile })]));
}

export const readJsonFile = <T extends object = Record<string, unknown>>(file: string): T | null => { try { return JSON.parse((readText(file) || 'null').replace(/^\uFEFF/, '')); } catch { return null; } };
// The managed settings file per OS (code.claude.com/docs/en/managed-settings, 'Deploy a managed settings file'), the same
// paths hooks/layout.mts managedSettingsFile gives: a copied skill cannot import from the hooks folder.
export function managedSettingsFile(platform: string = process.platform, env: Env = process.env): string
{
    if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
    if (platform === 'win32') return path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json');
    return '/etc/claude-code/managed-settings.json';
}
// The settings files that count for this project, in the order Claude Code gives them precedence
// (code.claude.com/docs/en/settings, 'Settings precedence'): the account file, the project's settings.json, its
// settings.local.json, then the managed policy - managed-settings.json first and its managed-settings.d drop-ins after it in
// name order. `enabledPlugins` and `disabledMcpjsonServers` both read this one list, so the two cannot drift. `managedFile`
// stands in for the OS path, for a test.
function settingsFiles(projectRoot: string, env: Env, managedFile: string): string[]
{
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const dropDir = path.join(path.dirname(managedFile), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => path.join(dropDir, n)); } catch { /* none */ }
    return [account, path.join(projectRoot, '.claude', 'settings.json'), path.join(projectRoot, '.claude', 'settings.local.json'), managedFile, ...drops];
}
// `enabledPlugins` as the settings resolve it for this project, each file overriding the ones before it. A file that is
// missing or not JSON adds nothing.
export function enabledPlugins(projectRoot: string, env: Env = process.env, managedFile: string = managedSettingsFile(process.platform, env)): Map<string, boolean>
{
    const state = new Map<string, boolean>();
    for (const file of settingsFiles(projectRoot, env, managedFile))
    {
        const data = readJsonFile<{ enabledPlugins?: unknown }>(file);
        const map = data && typeof data === 'object' ? data.enabledPlugins : null;
        if (map && typeof map === 'object' && !Array.isArray(map))
            for (const [id, on] of Object.entries(map)) state.set(String(id).split('@')[0] as string, on === true);
    }
    return state;
}
// The `.mcp.json` servers any of those settings files rejects. Claude Code (code.claude.com/docs/en/mcp, read 2026-12-10):
// 'A `disabledMcpjsonServers` entry in any settings file still rejects the server.' So the names of every file are joined,
// and a file that is missing or not JSON adds none.
export function disabledMcpjsonServers(projectRoot: string, env: Env = process.env, managedFile: string = managedSettingsFile(process.platform, env)): Set<string>
{
    const off = new Set<string>();
    for (const file of settingsFiles(projectRoot, env, managedFile))
    {
        const data = readJsonFile<{ disabledMcpjsonServers?: unknown }>(file);
        const list = data && typeof data === 'object' ? data.disabledMcpjsonServers : null;
        if (Array.isArray(list)) for (const name of list) if (typeof name === 'string') off.add(name);
    }
    return off;
}

// `claude plugin list --json`: one row per plugin name, its narrowest install scope deciding (local, then project, then
// user), another project's project-scope row left out - the reading capture-awareness's inventory makes of it.
const SCOPES = ['local', 'project', 'user', 'managed'];
export const scopeRank = (row: { scope?: unknown; projectPath?: unknown }): number => (SCOPES.includes(row.scope as string) ? SCOPES.indexOf(row.scope as string) : (row.projectPath ? 1 : 2));
export const realOf = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export function pluginRows(out: string, projectRoot: string): PluginRow[]
{
    let rows: unknown[];
    try { const data = JSON.parse(out); rows = Array.isArray(data) ? data : (data && Array.isArray(data.installed) ? data.installed : []); }
    catch { return []; }
    const here = realOf(projectRoot);
    const byName = new Map<string, PluginRow>();
    for (const raw of rows)
    {
        if (!raw || typeof raw !== 'object') continue;
        const e: PluginListEntry = raw;
        const name = String(e.id || e.name || '').split('@')[0];
        if (!name) continue;
        if (e.projectPath && realOf(String(e.projectPath)) !== here) continue;
        const row = { name, enabled: e.enabled === true, installPath: e.installPath ? String(e.installPath) : null, scope: e.scope ? String(e.scope) : null,
            projectPath: e.projectPath ? String(e.projectPath) : null, servers: e.mcpServers && typeof e.mcpServers === 'object' && !Array.isArray(e.mcpServers) ? e.mcpServers as PluginRow['servers'] : {} };
        const prev = byName.get(name);
        if (!prev || scopeRank(row) < scopeRank(prev)) byName.set(name, row);
    }
    return [...byName.values()];
}
// A plugin server's launch: the listing's own when it carries one, else the plugin's .mcp.json, its plugin.json, or its
// marketplace entry's inline mcpServers (the stack's own shape).
export function pluginDef(row: PluginRow, server: string): ServerDef
{
    const has = (d: unknown): d is ServerDef => Boolean(d && typeof d === 'object' && ((d as ServerDef).command || (d as ServerDef).url));
    const own = row.servers[server];
    if (has(own)) return own;
    if (!row.installPath) return {};
    const fromMap = (data: { mcpServers?: unknown } | null): ServerDef | null => { const map = (data && (data.mcpServers || data)) as Record<string, unknown> | null; return map && typeof map === 'object' && has(map[server]) ? map[server] : null; };
    const mcpJson = fromMap(readJsonFile(path.join(row.installPath, '.mcp.json')));
    if (mcpJson) return mcpJson;
    const manifest = readJsonFile<{ mcpServers?: Record<string, unknown> }>(path.join(row.installPath, '.claude-plugin', 'plugin.json'));
    if (manifest && manifest.mcpServers && typeof manifest.mcpServers === 'object' && has(manifest.mcpServers[server])) return manifest.mcpServers[server];
    const market = readJsonFile<{ plugins?: { name?: unknown; mcpServers?: Record<string, unknown> }[] }>(path.join(row.installPath, '.claude-plugin', 'marketplace.json'));
    const entry = market && Array.isArray(market.plugins) ? market.plugins.find((p) => p && p.name === row.name) : null;
    const found = entry && entry.mcpServers && entry.mcpServers[server];
    return (has(found) && found) || {};
}
export function claudePluginList(projectRoot: string): Promise<PluginListing>
{
    const plan = client.commandPlan('claude', ['plugin', 'list', '--json'], { cwd: projectRoot });
    if ('why' in plan) return Promise.resolve({ ok: false });
    const r = spawnSync(plan.cmd, plan.args, { ...plan.opts, cwd: projectRoot, encoding: 'utf8', timeout: PLUGIN_LIST_TIMEOUT_MS, windowsHide: true });
    return Promise.resolve(r.status === 0 && String(r.stdout || '').trim() ? { ok: true, out: r.stdout } : { ok: false });
}
