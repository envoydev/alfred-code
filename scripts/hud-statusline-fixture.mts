// TEST HELPER (not shipped): a throwaway account dir with claude-hud registered and cached, for the hud-statusline
// suites, so each suite states the account's values and never its files' text.
import fs from 'node:fs';
import path from 'node:path';

// versions: the cached claude-hud versions. registry: whether installed_plugins.json names claude-hud. rows: the
// registry's rows, for a case that needs another shape (else one user row at the newest cached version). settings: the
// settings.json object, or its raw text. enabled: the enabledPlugins value. config: claude-hud's own config.json.
export interface AccountOptions { versions?: string[]; registry?: boolean; rows?: unknown[]; settings?: Record<string, unknown> | string; enabled?: boolean; config?: Record<string, unknown> }

// Makes the account in a new folder under root and returns its path; the suite removes root.
export function hudAccount(root: string, { versions = ['0.8.0'], registry = true, rows, settings, enabled, config }: AccountOptions = {}): string
{
    const dir = fs.mkdtempSync(path.join(root, 'acct-'));
    for (const version of versions)
    {
        const cached = path.join(dir, 'plugins', 'cache', 'claude-hud', 'claude-hud', version);
        fs.mkdirSync(path.join(cached, 'dist'), { recursive: true });
        fs.writeFileSync(path.join(cached, 'package.json'), '{ "type": "module" }\n');
        fs.writeFileSync(path.join(cached, 'dist', 'index.js'),
            `export async function main() { console.log('hud ${version} cols=' + process.env.COLUMNS); }\nif (!process.env.HUD_AS_MODULE) await main();\n`);
    }
    if (registry)
    {
        const installPath = path.join(dir, 'plugins', 'cache', 'claude-hud', 'claude-hud', versions[versions.length - 1] || '0.8.0');
        fs.mkdirSync(path.join(dir, 'plugins'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'),
            JSON.stringify({ version: 2, plugins: { 'claude-hud@claude-hud': rows ?? [{ scope: 'user', installPath, version: versions[0] }] } }));
    }
    const doc = settings === undefined && enabled === undefined ? undefined : { ...(typeof settings === 'string' ? {} : settings || {}), ...(enabled === undefined ? {} : { enabledPlugins: { 'claude-hud@claude-hud': enabled } }) };
    if (typeof settings === 'string') fs.writeFileSync(path.join(dir, 'settings.json'), settings);
    else if (doc) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(doc, null, 2));
    if (config)
    {
        fs.mkdirSync(path.join(dir, 'plugins', 'claude-hud'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'plugins', 'claude-hud', 'config.json'), JSON.stringify(config));
    }
    return dir;
}
