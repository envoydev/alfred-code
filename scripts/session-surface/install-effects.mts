// One install as the map reads it: every settings layer, memory file, rule, skill, seat, hook and server a session gets.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rulesFor } from '../../stack/hooks/rules-session-command.mts';
import { injectedRuleText } from '../always-on-surface.mts';
import { frontmatterOf, frontmatterValue } from '../core/frontmatter.mts';
import { GENERATED, HOUSE, PROJECT, USER } from './constants.mts';
import { accountPaths, listAgents, memoryFiles, readJson, settingsLayers, stackInventory } from './effects.mts';
import { enabledPlugins, pluginComponents } from './plugin-effects.mts';
import { settingsOf } from './settings.mts';
import { bodyOf, ownerOfPlugin } from './texts.mts';
import type { Account, AgentEntry, HookSource, Install, Inventory, Json, Layer, Part, PluginFound, RuleFile, RuleText, Server, Settings, SkillEntry, SurfaceOptions } from './types.mts';
import { namesIn, readTextOrNull, realPathOrResolved } from '../core/disk-reads.mts';

type SkillHome = Pick<PluginFound, 'name' | 'root' | 'commandNames'>;
// What the enabled plugins and the project's own folders add up to while they are read.
interface Reading
{
    projectRoot: string; account: Account; skills: SkillEntry[]; agents: AgentEntry[]; hookSources: HookSource[]; servers: Server[]; hiddenServerTools: Set<string>; part: Part;
}

const nameFrom = (projectRoot: string, file: string): string => path.relative(projectRoot, file) || '.';

// Where a file is printed from: the project's own path, `<plugin>:<path in the plugin>`, or `~config/<path>`.
function shownAs({ projectRoot, account }: Reading, file: string, plugin: SkillHome | null): string
{
    if (plugin) return `${plugin.name}:${path.relative(plugin.root, file)}`;
    return file.startsWith(projectRoot) ? nameFrom(projectRoot, file) : `~config/${path.relative(account.dir, file)}`;
}

function addSkill(reading: Reading, file: string, owner: string, plugin: SkillHome | null = null, isCommand = false): void
{
    const text = readTextOrNull(file);
    if (text === null) return;
    const fm = frontmatterOf(text);
    const name = frontmatterValue(fm, 'name') || (isCommand ? plugin?.commandNames[file] || path.basename(file, '.md') : path.basename(path.dirname(file)));
    reading.skills.push({ file, owner, name, listed: plugin ? `${plugin.name}:${name}` : name, fm, body: bodyOf(text), source: shownAs(reading, file, plugin) });
}

function addAgent(reading: Reading, file: string, owner: string, prefix: string): void
{
    const text = readTextOrNull(file);
    if (text === null) return;
    const fm = frontmatterOf(text);
    if (!fm.trim()) return;   // a file with no frontmatter is no seat
    const name = frontmatterValue(fm, 'name') || path.basename(file, '.md');
    reading.agents.push({ file, owner, name, listed: prefix ? `${prefix}:${name}` : name, fm, body: bodyOf(text) });
}

// The rule files below a folder; a linked folder is no directory entry, so the walk enters none and ends.
function rulesBelow(dir: string, ownerOf: (name: string) => string): RuleFile[]
{
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return []; }
    return entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) =>
    {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) return rulesBelow(file, ownerOf);
        return entry.name.endsWith('.md') ? [{ file, owner: ownerOf(entry.name.slice(0, -'.md'.length)) }] : [];
    });
}

// The rule loader's own (the store, a workspace root's included); a native file of the same name is counted beside it.
function loaderRules(projectRoot: string, ownerOf: (name: string) => string): RuleFile[]
{
    try
    {
        const loaded = rulesFor(projectRoot);
        const real = fs.realpathSync.native(projectRoot);   // the loader's spelling; Windows expands an 8.3 name the root keeps
        return [...loaded.always, ...loaded.scoped].map((rule) => ({ file: path.join(projectRoot, path.relative(real, rule.file)), owner: ownerOf(rule.name), loader: true }));
    }
    catch { return []; }   // a loader or a root that throws: the native rules alone
}

function readRules({ projectRoot, account }: Reading, inventory: Inventory, withUser: boolean): RuleText[]
{
    const ownerOf = (name: string): string => (inventory.rules.has(name) ? HOUSE : inventory.generated.has(name) ? GENERATED : PROJECT);
    const files = [...rulesBelow(path.join(projectRoot, '.claude', 'rules'), ownerOf), ...loaderRules(projectRoot, ownerOf), ...(withUser ? rulesBelow(path.join(account.dir, 'rules'), () => USER) : [])];
    return files.map(({ file, owner, loader }) => ({
        owner, source: owner === USER ? `~config/${path.relative(account.dir, file)}` : nameFrom(projectRoot, file), text: readTextOrNull(file) || '', loader: Boolean(loader),
    }));
}

function readOwnServers(reading: Reading, settings: Settings): void
{
    const { projectRoot, account, servers, part } = reading;
    const add = (list: Json, row: { owner: string; scope: string }, noteOf: (name: string) => string = () => ''): void =>
    {
        for (const [name, spec] of Object.entries(list || {})) servers.push({ name, tool: `mcp__${name}`, ...row, spec, note: noteOf(name) });
    };
    const own = readJson(path.join(projectRoot, '.mcp.json'));
    if (own.error) part.flags.push({ kind: 'unreadable', detail: `.mcp.json is not valid JSON - ${own.error}` });
    const approved = settings.approvedServers;
    add(own.value?.mcpServers, { owner: PROJECT, scope: 'project (.mcp.json)' }, (name) => (approved.size && !approved.has(name) ? 'not approved in enabledMcpjsonServers' : ''));
    const held = readJson(account.accountFile).value;
    if (!held) return;
    const projects = held.projects || {};
    add((projects[projectRoot] || projects[path.resolve(projectRoot)] || {}).mcpServers, { owner: PROJECT, scope: 'local' });
    add(held.mcpServers, { owner: USER, scope: 'user' });
}

function addPlugin(reading: Reading, spec: string, owner: string, plugin: PluginFound): void
{
    const { account, hookSources, servers, part } = reading;
    const data = path.join(account.dir, 'plugins', 'data', `${plugin.name}-${plugin.market}`.replace(/[^A-Za-z0-9_-]/g, '-'));
    for (const file of plugin.skills) addSkill(reading, file, owner, plugin);
    for (const file of plugin.commands) addSkill(reading, file, owner, plugin, true);
    for (const file of plugin.agents) addAgent(reading, file, owner, plugin.name);
    for (const map of plugin.hooks) hookSources.push({ owner, label: spec, map, pluginRoot: plugin.root, pluginData: data });
    for (const [name, server] of Object.entries(plugin.servers || {})) servers.push({ name, tool: `mcp__plugin_${plugin.name}_${name}`, owner, scope: `plugin ${spec}`, spec: server, pluginRoot: plugin.root });
    for (const [name, server] of Object.entries<Json>(plugin.lsp || {}))
        part.rows.push({ loadPoint: 'session-start', owner, source: `${plugin.name}:.lsp.json`, chars: 0, note: `language server ${name} (${server?.command || '?'}) - diagnostics arrive per edit, no standing text` });
}

// The stack's own entries, the third-party plugins it installs, and the user's. A hidden plugin's servers still answer a
// seat's grant, so a grant naming one is no dangling cite.
function readPlugins(reading: Reading, layers: readonly Layer[], inventory: Inventory, withUser: boolean): void
{
    const { projectRoot, account, part } = reading;
    let hiddenCount = 0;
    for (const [spec, scope] of enabledPlugins(layers))
    {
        const owner = ownerOfPlugin(spec, inventory);
        const plugin = pluginComponents(spec, account, projectRoot);
        if (owner === USER && !withUser)
        {
            hiddenCount += 1;
            if (!plugin.missing) for (const name of Object.keys(plugin.servers || {})) reading.hiddenServerTools.add(`mcp__plugin_${plugin.name}_${name}`);
        }
        else if (plugin.missing) part.flags.push({ kind: 'dangling', detail: `${spec} is enabled (${scope}) but not in the plugin cache - it loads nothing` });
        else addPlugin(reading, spec, owner, plugin);
    }
    if (hiddenCount) part.notMeasured.push(`${hiddenCount} plugin(s) enabled outside the stack - shown with --with-user`);
}

function readOwnItems(reading: Reading, inventory: Inventory, withUser: boolean): void
{
    const { projectRoot, account } = reading;
    const own = path.join(projectRoot, '.claude');
    for (const name of namesIn(path.join(own, 'skills')).sort()) addSkill(reading, path.join(own, 'skills', name, 'SKILL.md'), inventory.skills.has(name) ? HOUSE : PROJECT);
    if (withUser) for (const name of namesIn(path.join(account.dir, 'skills')).sort()) addSkill(reading, path.join(account.dir, 'skills', name, 'SKILL.md'), USER);
    for (const file of listAgents(path.join(own, 'agents'))) addAgent(reading, path.join(own, 'agents', file), PROJECT, '');
    if (withUser) for (const file of listAgents(path.join(account.dir, 'agents'))) addAgent(reading, path.join(account.dir, 'agents', file), USER, '');
}

/**
 * Reads one install.
 * @param root - The project folder.
 * @param options - As `surface` takes them. Every settings layer shapes the session, the user's included; `withUser` only
 * decides what is SHOWN as the user's own.
 * @returns The install, with the flags and rows the reading itself gave.
 */
export function readInstall(root: string, options: SurfaceOptions): Install
{
    const projectRoot = realPathOrResolved(root);
    const inventory = options.inventory || stackInventory();
    const account = accountPaths({ configDir: options.configDir, env: options.env || process.env, home: options.home || os.homedir() });
    const withUser = Boolean(options.withUser);
    const reading: Reading = { projectRoot, account, skills: [], agents: [], hookSources: [], servers: [], hiddenServerTools: new Set(), part: { rows: [], flags: [], notMeasured: [] } };
    const layers = settingsLayers(projectRoot, account);
    for (const layer of layers.filter((l) => l.error))
        reading.part.flags.push({ kind: 'unreadable', detail: `${layer.scope} settings (${layer.scope === USER ? '~config/settings.json' : nameFrom(projectRoot, layer.file)}) is not valid JSON - ${layer.error}; read as empty` });
    const settings = settingsOf(layers);
    const rules = readRules(reading, inventory, withUser);
    readOwnItems(reading, inventory, withUser);
    const userMemory = withUser ? readTextOrNull(path.join(account.dir, 'CLAUDE.md')) : null;
    if (userMemory !== null) reading.part.rows.push({ loadPoint: 'session-start', owner: USER, source: '~config/CLAUDE.md', chars: injectedRuleText(userMemory).length, note: 'user memory file' });
    for (const layer of layers.filter((l) => l.value?.hooks && (l.scope !== USER || withUser)))
        reading.hookSources.push({ owner: layer.scope === USER ? USER : PROJECT, label: `${layer.scope} settings`, map: layer.value.hooks });
    readOwnServers(reading, settings);
    readPlugins(reading, layers, inventory, withUser);
    return { ...reading, layers, settings, memory: memoryFiles(projectRoot), rules };
}
