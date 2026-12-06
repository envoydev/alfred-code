import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// The ignore entries the project in `projectDir` records, read through the workspace reader. A folder with no record,
// a record that cannot be read and a missing folder all give no entry: the fit check then offers everything, as before.
export function readIgnoresOf(projectDir: string | null | undefined)
{
    if (!projectDir) return [];
    try { return (require('../install/workspace.mts') as typeof import('../install/workspace.mts')).readWorkspace(projectDir, { env: process.env }).view.ignores; }
    catch { return []; }
}
