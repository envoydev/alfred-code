#!/usr/bin/env node
// quality-state-command.mts - the three quality docs' state for /capture-quality's chain ask, run through quality-state.js: one line per part in table order:
//
//   architecture-quality: absent | unstamped | current <branch>@<sha> | stale <branch>@<sha> (<why>)
//   code-quality: ...
//   test-coverage-quality: ...
//
// Each doc's first stamp line (`As of:` for the two assessments, `Captured:` for the coverage doc) is held against git
// with the docs root and the data root out of the pathspec, so committing a captured doc, or leaving one uncommitted,
// never makes a part stale. The why is `<n> commits behind HEAD`, `not on this branch`, `uncommitted changes`, `no git`, `git failed`
// or a --without that names no folder inside the project.
// Run from the project root, or name it with --root <dir>, each joined project below it that is not its own with
// --without <path>; it reads the docs and the settings that place them, nothing else, and always exits 0.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PARTS } from './quality-state-constants.mts';
import { optionsOf, stampOf, stateLine } from './quality-state-lines.mts';
import { qualityDoc, rootOf, stampReads } from './quality-state-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./quality-state.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function main(argv: string[]): void
{
    const options = optionsOf(argv);
    const root = rootOf(options.root);
    const reads = stampReads(root, options.without);
    for (const { name, file, label } of PARTS)
    {
        const text = qualityDoc(root, file);
        const stamp = text === null ? null : stampOf(text, label);
        console.log(stamp ? stateLine(name, stamp, reads) : `${name}: ${text === null ? 'absent' : 'unstamped'}`);
    }
}

if (IS_MAIN)
{
    try { main(process.argv.slice(2)); }
    catch (err) { console.log(`quality-state: failed (${err instanceof Error ? err.message : String(err)})`); }
    process.exitCode = 0;
}
