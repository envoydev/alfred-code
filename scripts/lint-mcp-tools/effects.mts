// The files and the manifests the MCP name checks read. The only file of this folder that touches the disk; read-only.
import fs from 'node:fs';
import path from 'node:path';
import { ROOTS, SKIPPED_FOLDER, TEXT_FILE } from './constants.mts';
import type { Manifest, PluginEntry, RetiredPlugin, SweepFile } from './types.mts';
import { relPosix } from '../core/paths.mts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const readRepoJson = <T,>(...parts: string[]): T => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8')) as T;

// The text files under the given roots, the way the three checks read them.
export function shippedTextFiles(roots: string[] = ROOTS, root: string = ROOT): SweepFile[]
{
    const files: SweepFile[] = [];
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const d of entries)
        {
            const full = path.join(dir, d.name);
            const rel = relPosix(root, full);
            if (SKIPPED_FOLDER.test(rel)) continue;
            if (d.isDirectory()) { walk(full); continue; }
            if (!TEXT_FILE.test(d.name)) continue;
            try { files.push({ file: rel, text: fs.readFileSync(full, 'utf8') }); } catch { /* unreadable: nothing to sweep */ }
        }
    };
    for (const r of roots) walk(path.join(root, r));
    return files;
}

// The server names the stack renamed or retired (meta/stack-manifest.json) - each old browser spelling per engine is its own
// row there, plus the 1.x single `playwright`.
export function oldServers(): { renamed: string[]; retired: string[] }
{
    const manifest = readRepoJson<Manifest>('meta', 'stack-manifest.json');
    return { renamed: Object.keys(manifest.renamed?.mcps ?? {}), retired: manifest.retired?.mcps ?? [] };
}

export const retiredPlugins = (): RetiredPlugin[] => readRepoJson<{ plugins?: RetiredPlugin[] }>('meta', 'retired-plugins.json').plugins ?? [];

// The plugin's own server declaration: none since the stack stopped shipping servers (lint 53 holds it).
export const shippedEntries = (): PluginEntry[] => [readRepoJson<PluginEntry>('.claude-plugin', 'plugin.json')].filter((p) => p && p.mcpServers);
