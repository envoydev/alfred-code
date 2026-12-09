import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

type Reader = typeof import('../../stack/hooks/session-status.mts');

// The plugin keys switched on for the project, from the one reader the status-file gate uses (user, project, local and
// every managed source - the server cache, MDM and the registry included). `managedFile` replaces the managed tier with
// that one file (the --managed-file test seam); `deps` is a test's fake layout. A failure gives none.
export function enabledKeysFor(projectRoot: string | null | undefined, env: NodeJS.ProcessEnv = process.env, deps?: Parameters<Reader['enabledPluginKeys']>[2], managedFile?: string): string[]
{
    try { return (require('../../stack/hooks/session-status.mts') as Reader).enabledPluginKeys(projectRoot ?? null, env, deps, managedFile ? { managedFile } : { policy: true }); }
    catch { return []; }
}
