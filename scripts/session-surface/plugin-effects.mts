// The enabled plugins of an install, read from the plugin cache and the marketplaces.
import fs from 'node:fs';
import path from 'node:path';
import { listMd, readJson } from './effects.mts';
import type { Account, Json, Layer, Plugin } from './types.mts';
import { isDirectory, realPathOrResolved } from '../core/disk-reads.mts';

// enabledPlugins merged across the layers (a later layer wins a key), each spec with the scope that enabled it.
export function enabledPlugins(layers: readonly Layer[]): Map<string, string>
{
    const out = new Map<string, string>();
    for (const l of layers)
        for (const [spec, on] of Object.entries((l.value && l.value.enabledPlugins) || {}))
        {
            if (on === false) out.delete(spec);
            else if (on) out.set(spec, l.scope);
        }
    return out;
}

// One enabled plugin's components, from its cache copy and its marketplace entry: the entry may carry every
// manifest field inline (a marketplace entry is a full manifest), and the default folders load beside them.
export function pluginComponents(spec: string, account: Account, projectRoot: string): Plugin
{
    // A spec is `<name>@<marketplace>`; one with no `@` reads as a plugin of no marketplace.
    const [name = '', market = ''] = spec.split('@');
    const registry = readJson(path.join(account.plugins, 'installed_plugins.json')).value || {};
    const rows = ((registry.plugins || {})[spec] || []);
    const here = realPathOrResolved(projectRoot);
    const row = rows.find((r: Json) => r.scope !== 'user' && r.projectPath && realPathOrResolved(r.projectPath) === here)
        || rows.find((r: Json) => r.scope === 'user') || rows[0];
    if (!row || !row.installPath || !isDirectory(row.installPath)) return { name, market, missing: true };
    const root = row.installPath;
    const markets = readJson(path.join(account.plugins, 'known_marketplaces.json')).value || {};
    const mpDir = (markets[market] && markets[market].installLocation) || path.join(account.plugins, 'marketplaces', market);
    const catalog = readJson(path.join(mpDir, '.claude-plugin', 'marketplace.json')).value || {};
    const entry = ((catalog.plugins || []).find((p: Json) => p && p.name === name)) || {};
    const manifest = readJson(path.join(root, '.claude-plugin', 'plugin.json')).value || {};
    const field = (k: string): Json => (entry[k] !== undefined ? entry[k] : manifest[k]);
    const asList = (v: Json): Json[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
    const inRoot = (p: unknown): string => path.join(root, String(p).replace(/^\.\//, ''));
    // `names`, for commands: a file one folder down is listed with its folder as one more segment (`mode/b.md` is
    // `<plugin>:mode:b`), as Claude Code names it when the commands FOLDER is listed or scanned by default.
    const commandNames: Record<string, string> = {};
    const mdFiles = (paths: Json, fallback: string, names: Record<string, string> | null = null): string[] =>
    {
        const list = asList(paths);
        const from = list.length ? list.map(inRoot) : [path.join(root, fallback)];
        const out: string[] = [];
        for (const p of from)
            if (isDirectory(p))
            {
                for (const f of listMd(p)) out.push(path.join(p, f));
                if (!names) continue;
                let subs: string[] = [];
                try { subs = fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { subs = []; }
                for (const sub of subs) for (const f of listMd(path.join(p, sub)))
                {
                    out.push(path.join(p, sub, f));
                    names[path.join(p, sub, f)] = `${sub}:${f.slice(0, -3)}`;
                }
            }
            else if (p.endsWith('.md') && fs.existsSync(p)) out.push(p);
        return out;
    };
    const skillDirs: string[] = [];
    for (const p of [...asList(field('skills')).map(inRoot), path.join(root, 'skills')])
    {
        if (!isDirectory(p)) continue;
        if (fs.existsSync(path.join(p, 'SKILL.md'))) skillDirs.push(p);
        else for (const d of fs.readdirSync(p)) if (fs.existsSync(path.join(p, d, 'SKILL.md'))) skillDirs.push(path.join(p, d));
    }
    const jsonOrObject = (v: Json): Json => (typeof v === 'string' ? readJson(inRoot(v)).value || {} : v || {});
    const hookMaps = [jsonOrObject(field('hooks')), readJson(path.join(root, 'hooks', 'hooks.json')).value || {}];
    const servers = { ...(readJson(path.join(root, '.mcp.json')).value || {}).mcpServers, ...jsonOrObject(field('mcpServers')) };
    const lsp = { ...(readJson(path.join(root, '.lsp.json')).value || {}), ...jsonOrObject(field('lspServers')) };
    return {
        name, market, root, version: row.version || '',
        skills: [...new Set(skillDirs)].map((d) => path.join(d, 'SKILL.md')),
        commands: mdFiles(field('commands'), 'commands', commandNames),
        commandNames,
        agents: mdFiles(field('agents'), 'agents'),
        hooks: hookMaps.map((h: Json) => (h && h.hooks && typeof h.hooks === 'object' && !Array.isArray(h.hooks) ? h.hooks : h)),
        servers: servers.mcpServers || servers,
        lsp,
    };
}
