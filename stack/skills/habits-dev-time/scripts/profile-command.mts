#!/usr/bin/env node
// profile-command.mts - the two experience settings of a time estimate, run through profile.js.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXIT, USAGE } from './profile-constants.mts';
import { finish, placeOf, readInput } from './profile-effects.mts';
import { remove, save, show } from './profile-files.mts';
import { pairsOf } from './profile-json.mts';
import type { Args, Report } from './profile-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./profile.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

/** The call read, or null for one the usage answers. `--from` belongs to `save` alone and is required there. */
export function parse(argv: readonly string[]): Args | null
{
    const [cmd, ...rest] = argv;
    if (cmd !== 'show' && cmd !== 'save' && cmd !== 'remove') return null;
    const out: Args = { cmd, root: '.', from: '' };
    for (let i = 0; i < rest.length; i += 2)
    {
        const [flag, value] = [rest[i], rest[i + 1]];
        if (value === undefined || value === '') return null;
        if (flag === '--root') out.root = value;
        else if (flag === '--from' && cmd === 'save') out.from = value;
        else return null;
    }
    return cmd === 'save' && out.from === '' ? null : out;
}

function saveText(root: string, text: string | null): Report
{
    const read = text === null ? { why: 'the input file cannot be read' } : pairsOf(text);
    if ('why' in read) return { lines: [`refused - ${read.why}`, 'nothing was saved'], exitCode: EXIT.refused };
    return save(placeOf(root), read.pairs);
}

export function main(argv: readonly string[]): void
{
    const args = parse(argv);
    if (args === null) return finish({ lines: [USAGE], exitCode: EXIT.usage });
    if (args.cmd === 'show') return finish(show(placeOf(args.root)));
    if (args.cmd === 'remove') return finish(remove(placeOf(args.root)));
    readInput(args.from, (text) => { finish(saveText(args.root, text)); });
}

if (IS_MAIN) main(process.argv.slice(2));
