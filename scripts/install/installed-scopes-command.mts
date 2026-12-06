#!/usr/bin/env node
// THE SCOPES OF THE INSTALLED SET - /alfred-code:configure and init's walk (references/walk.md) read where each installed
// optional item lives from the installer's own read-back (`update --installed-only --print-plan --plan-out <file>`).
//
//   node scripts/install/installed-scopes.js <read-back file>
//
// Prints the read-back's `scopes` map as one JSON line, `{"<item>":"global|project|local|managed"}`, and `{}` when the
// read-back holds none. Exit 0, 2 on a usage error, 1 on a file that is missing or not JSON.
import fs, { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as jsonFile from './json-file.mts';

const { parseJson } = jsonFile;
const ENTRY_FILE = fileURLToPath(new URL('./installed-scopes.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2 });
const ENCODING = 'utf8';

export const scopesOf = (readBack: unknown): Record<string, unknown> => (readBack && typeof readBack === 'object' && 'scopes' in readBack && readBack.scopes && typeof readBack.scopes === 'object' ? readBack.scopes as Record<string, unknown> : {});

export function main(argv: string[]): number
{
    const [file] = argv;
    if (argv.length !== 1 || file === undefined) { console.error('usage: installed-scopes.js <read-back file>'); return EXIT.usage; }
    try { console.log(JSON.stringify(scopesOf(parseJson(fs.readFileSync(file, ENCODING))))); }
    catch (error) { console.error(`installed-scopes: ${file} is not a readable read-back (${(error as Error).message})`); return EXIT.failed; }
    return EXIT.ok;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
