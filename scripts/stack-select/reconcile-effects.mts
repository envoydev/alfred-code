// `stack-select.js --reconcile <layer>`: reads the five files, prints the layer's table, and answers with the exit code.
import fs from 'node:fs';
import { RECONCILE_FILE_FLAGS, RECONCILE_FLAG, RECONCILE_LAYERS } from './reconcile-constants.mts';
import { buildReconcile, disabledNames, ownCopyNames } from './reconcile.mts';
import type { ReconcileLayer } from './reconcile-types.mts';

const EXIT_USAGE = 2;
const isLayer = (word: string | undefined): word is ReconcileLayer => RECONCILE_LAYERS.some((l) => l === word);

/** A call's problem as one stderr line, exit 2: a layer that is none, a flag with no value, a file that cannot be read. */
export function runReconcile(argv: string[]): number
{
    const value = (flag: string): string | undefined => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
    const layer = value(RECONCILE_FLAG);
    if (!isLayer(layer)) { console.error(`stack-select: ${RECONCILE_FLAG} needs a layer (${RECONCILE_LAYERS.join('|')}), got '${layer ?? ''}'`); return EXIT_USAGE; }
    const texts: Record<keyof typeof RECONCILE_FILE_FLAGS, string> = { redundant: '', missing: '', evidence: '', migrations: '', installed: '' };
    for (const [key, flag] of Object.entries(RECONCILE_FILE_FLAGS) as [keyof typeof RECONCILE_FILE_FLAGS, string][])
    {
        const file = value(flag);
        if (!file) { console.error(`stack-select: ${RECONCILE_FLAG} needs ${flag} <file>`); return EXIT_USAGE; }
        try { texts[key] = fs.readFileSync(file, 'utf8'); }
        catch (e) { console.error(`stack-select: cannot read ${flag} ${file}: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`); return EXIT_USAGE; }
    }
    let installed: unknown;
    try { installed = JSON.parse(texts.installed); }
    catch { console.error(`stack-select: ${RECONCILE_FILE_FLAGS.installed} ${value(RECONCILE_FILE_FLAGS.installed)} is not JSON`); return EXIT_USAGE; }
    process.stdout.write(buildReconcile(layer, { redundant: texts.redundant, missing: texts.missing, evidence: texts.evidence, migrations: texts.migrations, disabled: disabledNames(installed), ownCopies: ownCopyNames(installed, layer) }));
    return 0;
}
