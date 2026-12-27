// The one function the entry calls (scripts/build-marketplace.mts): the flags read, the entry generated, and the one thing asked for done.
import path from 'node:path';
import { ENTRIES_FILE, FLAG, MANIFEST, REPO, USAGE } from './constants.mts';
import { serialize } from './core-entry.mts';
import { coreEntry, readJson, writeGenerated } from './effects.mts';
import type { BuildOptions } from './types.mts';
import { readTextOrNull } from '../core/disk-reads.mts';

/** @returns the exit code. @throws where a flag has no file after it, or an input cannot be read. */
export function runCommand(argv: readonly string[]): number
{
    const valueOf = (flag: string): string | undefined => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] || undefined : undefined);
    const fileOf = (flag: string): string =>
    {
        const value = valueOf(flag);
        if (value === undefined) throw new Error(`build-marketplace: ${flag} needs a file after it`);
        return path.resolve(value);
    };
    const options: BuildOptions = {};
    if (argv.includes(FLAG.graph)) options.graph = readJson(fileOf(FLAG.graph), 'stack-graph');
    if (argv.includes(FLAG.recs)) options.recs = readJson(fileOf(FLAG.recs), 'recommendations');
    const core = coreEntry(options);

    // Printed, never written: lint check 48 compares it with the live core.
    if (argv.includes(FLAG.hooksEntry))
    {
        console.log(JSON.stringify(core.hooks, null, 2));
        return 0;
    }
    const entries = [core];
    const entriesFile = path.resolve(valueOf(FLAG.entries) ?? ENTRIES_FILE);
    if (argv.includes(FLAG.check))
    {
        if (readTextOrNull(entriesFile) === serialize(entries)) { console.log(`plugin entries current: ${entries.length} entries`); return 0; }
        console.error(`plugin entries are STALE: ${path.relative(REPO, entriesFile)} - run \`npm run plugin-manifest\``);
        return 1;
    }
    if (argv.includes(FLAG.writeManifest))
    {
        const file = path.resolve(valueOf(FLAG.manifestFile) ?? MANIFEST);
        const manifest = `${JSON.stringify(core, null, 2)}\n`;
        if (readTextOrNull(file) === manifest) { console.log(`plugin manifest current: ${path.relative(REPO, file)}`); return 0; }
        writeGenerated(file, manifest);
        console.log(`plugin manifest written -> ${path.relative(REPO, file)}`);
        return 0;
    }
    if (argv.includes(FLAG.write))
    {
        writeGenerated(entriesFile, serialize(entries));
        console.log(`plugin entries written: ${entries.length} entries -> ${path.relative(REPO, entriesFile)}`);
        return 0;
    }
    console.error(USAGE);
    return 1;
}
