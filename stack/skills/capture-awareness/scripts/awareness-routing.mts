// awareness-routing.mts - the MCP routing map and its rows, and the plugin servers they name.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { ClaudeProbe, PluginRow, PluginSetting, RoutingEntry, RoutingMap, ServerRef, SettingsFile, Slots } from './awareness-types.mts';
import { AGENTS_REF, PLAYWRIGHT_SERVER, SKILL_DIR } from './awareness-constants.mts';
import { collapse, readText } from './awareness-io.mts';

// ---------------------------------------------------------------- the routing map

export const routingKey = (name: string): string => (PLAYWRIGHT_SERVER.test(name) ? 'playwright' : name);

// A row names one server, or several that share it (`- \`a\`, \`b\` - ...`): every name maps to the same entry.
export function routingMap(): RoutingMap
{
    const lines = (readText(path.join(SKILL_DIR, AGENTS_REF)) || '').split(/\r?\n/);
    const start = lines.findIndex((l) => /^The routing map/.test(l));
    const map: RoutingMap = new Map();
    if (start === -1) return map;
    let cur: RoutingEntry | null = null;
    for (let i = start + 1; i < lines.length; i++)
    {
        const l = lines[i] as string;
        if (/^#{1,6} /.test(l)) break;
        if (/^- /.test(l))
        {
            const head = /^- ((?:`[^`]+`)(?:, `[^`]+`)*) - /.exec(l);
            const keys = head ? [...(head[1] as string).matchAll(/`([^`]+)`/g)].map((m) => m[1] as string) : [];
            cur = { keys, head: head ? head[1] as string : null, text: l.trim() };
            for (const key of keys) map.set(key, cur);
        }
        else if (cur && /^[ \t]+\S/.test(l)) cur.text += ` ${l.trim()}`;
        else if (l.trim() === '') cur = null;
    }
    return map;
}

// THE DATA ROOT a row names (`<data root>`): always `.alfred` under the project root (the fixed root, 3.11.0).
export const dataRoot = (_projectRoot?: string): string => '.alfred';

// The literal values a row carries into the rule: the generated rule is a pointer and cannot itself hold
// the slot it exists to resolve (a desktop row told the model to write `<data root>/...`).
function fillSlots(row: string, slots: Slots = {}): string
{
    let out = row;
    if (slots.dataRoot) out = out.replace(/<data root>/g, slots.dataRoot);
    if (slots.docsRoot) out = out.replace(/<docs-path>/g, String(slots.docsRoot).replace(/[\\/]+$/, ''));
    return out;
}
export const UNRESOLVED_SLOT = /<(data root|docs-path|server)>/g;

// Every row here is for a server REGISTERED in .mcp.json (every add-back line of the 2.0.0 cut lands
// there), and a registration's tools are `mcp__<name>__<tool>`. The catalog rows name the plugin
// spelling, `mcp__plugin_<name>_<name>__<tool>`, which finds nothing for a registration - so a row is
// re-spelled to the bare form before it is printed (R63).
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function routingRow(name: string, map: RoutingMap, slots?: Slots): string
{
    const key = routingKey(name);
    const hit = map.get(key);
    if (!hit) return `- \`${name}\` - routing: see project docs. first call: \`ToolSearch select:\` plus the \`mcp__${name}__*\` names the session's own listing shows.`;
    let row = collapse(hit.text).replace(/<server>/g, name);
    if (key !== name) row = row.replace(`\`${key}\``, `\`${name}\``);
    return fillSlots(row.replace(new RegExp(`mcp__plugin_${escapeRe(name)}_${escapeRe(name)}__`, 'g'), `mcp__${name}__`), slots);
}

// A server an enabled PLUGIN provides - the default route, where nothing sits in .mcp.json (pilot 2:
// the empty routing block meant 'None registered' in the rule and 0 MCP calls in 12 cells). Its tools
// are `mcp__plugin_<plugin>_<server>__<tool>`: the catalog's own spelling for the stack's servers,
// whose plugin and server share a name, and re-spelled for one whose names differ.
export function pluginRoutingRow(plugin: string, server: string, map: RoutingMap, slots?: Slots): string
{
    const key = routingKey(server);
    const hit = map.get(key);
    if (!hit) return `- \`${server}\` - routing: see project docs. first call: \`ToolSearch select:\` plus the \`mcp__plugin_${plugin}_${server}__*\` names the session's own listing shows.`;
    let row = collapse(hit.text).replace(/<server>/g, server);
    if (key !== server) row = row.replace(`\`${key}\``, `\`${server}\``);
    return fillSlots(row.replace(new RegExp(`mcp__plugin_${escapeRe(server)}_${escapeRe(server)}__`, 'g'), `mcp__plugin_${plugin}_${server}__`), slots);
}

// Every row, in the order the servers come (registrations, then plugin servers): a row several servers
// share is printed ONCE, at its first server, naming only the ones present - a server the install lacks is not
// claimed. Its text names no tool, so it needs no re-spelling for either route.
export function routingRowsFor(servers: ServerRef[], map: RoutingMap, slots?: Slots): string[]
{
    const out: string[] = [];
    const done = new Set<RoutingEntry>();
    for (const s of servers)
    {
        const hit = map.get(routingKey(s.name));
        if (hit && hit.keys.length > 1)
        {
            if (done.has(hit)) continue;
            done.add(hit);
            const present = hit.keys.filter((k) => servers.some((o) => routingKey(o.name) === k));
            out.push(fillSlots(collapse(hit.text).replace(hit.head as string, present.map((k) => `\`${k}\``).join(', ')), slots));
        }
        else out.push(s.plugin ? pluginRoutingRow(s.plugin, s.name, map, slots) : routingRow(s.name, map, slots));
    }
    return out;
}

// `enabledPlugins` of the project's own settings, the local file winning a key both name: the rows settingsPluginState
// took from one of the project's two files, each with the value of the file that won (the managed files win over them).
export function settingsPlugins(projectRoot: string, env: NodeJS.ProcessEnv = process.env, managedFile: string = managedSettingsFile(process.platform, env)): Map<string, boolean>
{
    return new Map([...settingsPluginState(projectRoot, env, managedFile)].filter(([, s]) => s.own).map(([id, s]): [string, boolean] => [id, s.on]));
}

// The managed settings file per OS (code.claude.com/docs/en/managed-settings, 'Deploy a managed settings file'), the same
// paths capture-preferences' tools-registrations.mts gives: a copied skill cannot import across skills (managed-settings-file in meta/shared-rules.json pins the copies).
export function managedSettingsFile(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string
{
    if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
    if (platform === 'win32') return path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json');
    return '/etc/claude-code/managed-settings.json';
}
// The settings files that count for this project, in the order Claude Code gives them precedence
// (code.claude.com/docs/en/settings, 'Settings precedence'): the account file, the project's settings.json, its
// settings.local.json, then the managed policy - managed-settings.json first and its managed-settings.d drop-ins after it in
// name order. `managedFile` stands in for the OS path, for a test (settings-file-order in meta/shared-rules.json pins the copies).
function settingsFiles(projectRoot: string, env: NodeJS.ProcessEnv, managedFile: string): string[]
{
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const dropDir = path.join(path.dirname(managedFile), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => path.join(dropDir, n)); } catch { /* none */ }
    return [account, path.join(projectRoot, '.claude', 'settings.json'), path.join(projectRoot, '.claude', 'settings.local.json'), managedFile, ...drops];
}

// `enabledPlugins` as the settings resolve it for this project - the account file, the project's settings.json and
// settings.local.json, then the managed file and its drop-ins, the later winning - each value with the file that set it.
// `own` marks a plugin the project's two files name, sticky: a managed row replaces its value and file, never the mark.
export function settingsPluginState(projectRoot: string, env: NodeJS.ProcessEnv = process.env, managedFile: string = managedSettingsFile(process.platform, env)): Map<string, PluginSetting>
{
    const state = new Map<string, PluginSetting>();
    const projectDir = path.join(projectRoot, '.claude');
    for (const file of settingsFiles(projectRoot, env, managedFile))
    {
        const inProject = path.dirname(file) === projectDir;
        const label = inProject ? path.basename(file)
            : file === managedFile ? 'managed-settings.json'
            : path.basename(path.dirname(file)) === 'managed-settings.d' ? `managed-settings.d/${path.basename(file)}`
            : 'account settings.json';
        let settings: SettingsFile | null = null;
        try { settings = JSON.parse((readText(file) || 'null').replace(/^\uFEFF/, '')); }
        catch { settings = null; }
        const map: unknown = settings && typeof settings === 'object' ? settings.enabledPlugins : null;
        if (map && typeof map === 'object' && !Array.isArray(map))
            for (const [id, on] of Object.entries(map))
            {
                const key = String(id).split('@')[0] as string;
                state.set(key, { on: on === true, file: label, own: (state.get(key)?.own ?? false) || inProject });
            }
    }
    return state;
}

// The servers the enabled plugins provide, one per server name. The CLI's listing is the authority
// when it answered (it resolves every scope and names each plugin's servers); a row from a CLI too old
// to carry `mcpServers` counts by the catalog's names. With no CLI, the project settings' enabledPlugins
// stand in, by the same catalog names - a plugin the catalog does not name cannot be judged from a key.
export function pluginServers(projectRoot: string, pluginProbe: ClaudeProbe, pluginRows: PluginRow[], map: RoutingMap): { plugin: string; server: string }[]
{
    const out: { plugin: string; server: string }[] = [];
    const known = (name: string) => map.has(routingKey(name));
    if (pluginProbe.ok)
    {
        for (const p of pluginRows)
        {
            if (p.state !== 'enabled') continue;
            for (const server of p.servers || (known(p.name) ? [p.name] : [])) out.push({ plugin: p.name, server });
        }
    }
    else
    {
        for (const [name, on] of settingsPlugins(projectRoot)) if (on && known(name)) out.push({ plugin: name, server: name });
    }
    const seen = new Set<string>();
    return out.filter((s) => (seen.has(s.server) ? false : seen.add(s.server))).sort((a, b) => a.server.localeCompare(b.server));
}
