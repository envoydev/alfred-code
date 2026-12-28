// The release a stack source is.
import fs from 'node:fs';
import path from 'node:path';

/** The version the stack source at `sourceDir` carries, or '' where its plugin manifest cannot be read. */
export function releaseVersion(sourceDir: string): string
{
    try { return JSON.parse(fs.readFileSync(path.join(sourceDir, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; }
    catch { return ''; }
}
