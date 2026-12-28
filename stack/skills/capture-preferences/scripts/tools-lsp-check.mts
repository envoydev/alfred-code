// tools-lsp-check.mts - the language-server check, run and written to its file.
import { computeCoverage, writeCoverage } from './lsp-coverage.mts';
import { FILE } from './lsp-coverage-constants.mts';
import type { Coverage } from './lsp-coverage-types.mts';
import { enabledPlugins } from './tools-registrations.mts';

// The language-server check run and written. A data root the file cannot be written to is one line, never a stack trace in
// init's step 4 (final review M4): the last result stands.
export function checkLsp(projectRoot: string): { result: Coverage | null; changed: boolean }
{
    let result: Coverage | null = null;
    try
    {
        result = computeCoverage({ projectRoot, enabled: enabledPlugins(projectRoot) });
        return { result, changed: writeCoverage(projectRoot, result) };
    }
    catch (err)
    {
        console.log(`!! lsp: the language-server check ${result ? `could not write ${FILE}` : 'stopped'} (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - the last result stands; the next run checks again`);
        return { result: null, changed: false };
    }
}
