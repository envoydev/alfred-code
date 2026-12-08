import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

type Reader = typeof import('../../stack/hooks/session-status.mts');

// The plugin keys switched on for the project, from the one reader the status-file gate uses (user, project, local and
// managed settings). `deps` is a test's fake layout; the real engine loads otherwise. A failure gives none.
export function enabledKeysFor(projectRoot: string | null | undefined, env: NodeJS.ProcessEnv = process.env, deps?: Parameters<Reader['enabledPluginKeys']>[2]): string[]
{
    try { return (require('../../stack/hooks/session-status.mts') as Reader).enabledPluginKeys(projectRoot ?? null, env, deps); }
    catch { return []; }
}
