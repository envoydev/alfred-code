// tools-agent-file.mts - the file that defines another plugin's seat, found through the plugins' install record.
import fs from 'node:fs';
import path from 'node:path';
import { pluginsRoot } from './plugins-root.mts';
import type { Env, InstalledPlugin } from './tools-types.mts';
import { SAFE_NAME } from './tools-validate-constants.mts';
import { readJsonFile, realOf } from './preferences-io.mts';
import { scopeRank } from './tools-registrations.mts';

const isInstalled = (record: { installPath?: unknown } | null): record is InstalledPlugin => typeof record?.installPath === 'string' && record.installPath !== '';
const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// Another plugin's seat `<plugin>:<seat>`: its definition under the plugin's install folder, from the install record that
// reaches this project (the narrowest scope first), or null - the hook then gives it the main session's reach (R040).
export function pluginAgentFile(projectRoot: string, plugin: string, seat: string, env: Env = process.env): string | null
{
    if (!SAFE_NAME.test(String(plugin)) || !SAFE_NAME.test(String(seat)) || seat === '.' || seat === '..') return null;
    const registry = readJsonFile<{ plugins?: Record<string, unknown> | null }>(path.join(pluginsRoot(env), 'installed_plugins.json'));
    const here = realOf(projectRoot);
    const reaches = (record: InstalledPlugin): boolean => !record.projectPath || realOf(String(record.projectPath)) === here;
    return Object.entries((registry && typeof registry.plugins === 'object' && registry.plugins) || {})
        .flatMap(([key, list]) => (key.split('@')[0] === plugin && Array.isArray(list) ? list : []))
        .filter(isInstalled).filter(reaches)
        .sort((a, b) => scopeRank(a) - scopeRank(b))
        .map((record) => path.join(record.installPath, 'agents', `${seat}.md`))
        .find(isFile) ?? null;
}
