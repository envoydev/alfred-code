// The command plugin-settings.js runs: it reads the call, plans the catalog's rows, applies them on `--apply` and prints the report.
import os from 'node:os';
import path from 'node:path';
import { parseArguments } from './arguments.mts';
import { ACCOUNT_DIR_NAME, CATALOG_FILE, EXIT, FLAG } from './constants.mts';
import { applyTargets, planFor } from './effects.mts';
import { report } from './report.mts';
import type { ApplyResult, Catalog, PlannedTarget } from './types.mts';
import { readParsedOrNull } from '../install/json-file.mts';

const isBackupFailure = (err: unknown): err is Error => err instanceof Error && 'backup' in err && err.backup === true;

// The catalog's plugins this run offers. `--installed` narrows them to the plugins the run actually put in place: a row for a
// plugin the user did not install is not an invitation to install it.
function offeredNames(catalog: Catalog, only: string | undefined, installedCsv: string | undefined): string[]
{
    const installed = (installedCsv || '').split(',').map((name) => name.trim()).filter(Boolean);
    return Object.keys(catalog.plugins).sort().filter((name) => (!only || name === only) && (!installed.length || installed.includes(name)));
}

/** Runs one call and returns its exit code: 0 done, 1 where the backup cannot be made, 2 on a bad call or catalog. */
export function main(argv: string[]): number
{
    const parsed = parseArguments(argv);
    if (!parsed.ok)
    {
        console.error(`plugin-settings: ${parsed.error} - nothing written`);
        return EXIT.usage;
    }
    const { values, switches } = parsed;
    const catalogPath = values[FLAG.catalog] || path.join(import.meta.dirname, '..', '..', 'meta', CATALOG_FILE);
    const configDir = values[FLAG.configDir] || path.join(os.homedir(), ACCOUNT_DIR_NAME);
    const catalog = readParsedOrNull(catalogPath) as Catalog | null;
    if (!catalog || !catalog.plugins)
    {
        console.error(`plugin-settings: unreadable catalog ${catalogPath}`);
        return EXIT.usage;
    }

    const names = offeredNames(catalog, values[FLAG.plugin], values[FLAG.installed]);
    if (!names.length)
    {
        console.log('plugin-settings: nothing to offer (no catalog row for the installed plugins)');
        return EXIT.ok;
    }

    const planAll = (): Record<string, PlannedTarget[]> => Object.fromEntries(names.map((name) => [name, planFor(catalog.plugins[name] ?? {}, configDir)]));
    const plan = planAll();
    let applied: ApplyResult | null = null;
    if (switches.has(FLAG.apply))
    {
        // One apply over every plugin's targets: one backup decision, taken before the first write.
        try { applied = applyTargets(Object.values(plan).flat(), switches.has(FLAG.replace)); }
        catch (err)
        {
            if (!isBackupFailure(err)) throw err;
            console.error(`plugin-settings: ${err.message} - nothing written`);
            return EXIT.notBackedUp;
        }
    }
    console.log(report(names, applied ? planAll() : plan, { applied }).text);
    return EXIT.ok;
}
