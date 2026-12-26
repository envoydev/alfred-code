#!/usr/bin/env node
// Turns a SELECTION file into the plugin set that carries it, for the installers.
//
//   node scripts/selection-plugins.js --selection <file>   one `<plugin>@<marketplace>` per line
//   node scripts/selection-plugins.js --selection <file> --copy   the items no plugin carries
//   node scripts/selection-plugins.js --items <plugin>[,<plugin>]  the skills and agents those carry
//
// The core plugin carries every seat; every skill is LIBRARY, listed by no entry (plugin-placement.mts
// says why). So an install is: enable the core, copy the skills the selection picked, copy nothing
// else - a seat it did not pick is denied (derive-state.js). `copy` is that library list.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MARKETPLACE, FLAG, USAGE } from './selection-plugins/constants.mts';
import { readSelection } from './selection-plugins/effects.mts';
import { itemsOf, pluginsFor } from './selection-plugins/plugins.mts';
import type { ItemLists } from './selection-plugins/types.mts';

export { readSelection } from './selection-plugins/effects.mts';
export { itemsOf, pluginsFor } from './selection-plugins/plugins.mts';

const ENTRY_FILE = fileURLToPath(new URL('./selection-plugins.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const itemLines = ({ skills, agents }: ItemLists): string[] => [...skills.map((name) => `skill ${name}`), ...agents.map((name) => `agent ${name}`)];

function main(argv: readonly string[]): number
{
    const arg = (flag: string): string | null | undefined => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : null; };
    const items = arg(FLAG.items);
    if (items)
    {
        for (const line of itemLines(itemsOf(items.split(',').map((name) => name.trim()).filter(Boolean)))) console.log(line);
        return 0;
    }
    const file = arg(FLAG.selection);
    if (!file) { console.error(USAGE); return 1; }
    const marketplace = arg(FLAG.marketplace) || DEFAULT_MARKETPLACE;
    const { plugins, copy } = pluginsFor(readSelection(path.resolve(file)));
    for (const line of argv.includes(FLAG.copy) ? itemLines(copy) : plugins.map((plugin) => `${plugin}@${marketplace}`)) console.log(line);
    return 0;
}

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    try { process.exit(main(process.argv.slice(2))); }
    catch (err) { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); }
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
