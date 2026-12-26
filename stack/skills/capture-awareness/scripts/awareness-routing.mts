// awareness-routing.mts - the reads behind the MCP routing rows: the map in the skill's reference, the plugins the settings enable and the servers they provide.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { ClaudeProbe, PluginRow, PluginSetting, RoutingMap, SettingsFile } from './awareness-types.mts';
import { AGENTS_REF, SKILL_DIR } from './awareness-constants.mts';
import { readText } from './awareness-io.mts';
import { routingKey, routingMapOf } from './awareness-routing-rows.mts';

export const routingMap = (): RoutingMap => routingMapOf(readText(path.join(SKILL_DIR, AGENTS_REF)) || '');

// THE DATA ROOT a row names (`<data root>`): always `.alfred` under the project root (the fixed root, 3.11.0).
export const dataRoot = (_projectRoot?: string): string => '.alfred';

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
