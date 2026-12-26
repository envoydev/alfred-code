// Writes the committed inputs of the command-script parity fixtures (scripts/fixtures/command-scripts/<fixture>/): the
// Runner answers, the inventory, the picked selection, its delta and the installer's log. Run it again when a fixture
// or a callee's output changes, then re-read the goldens against the new inputs:
//
//   node scripts/command-scripts-inputs.mts [<fixture>...]
//
// The goldens (scripts/fixtures/command-scripts/goldens/) and answers.flags are written by hand, never by this file.
import fs from 'node:fs';
import { FIXTURE_NAMES, type FixtureName } from '../tests/command-scripts-fixture.mts';
import { writeInputs } from './command-scripts-inputs/effects.mts';

const isFixtureName = (word: string): word is FixtureName => FIXTURE_NAMES.some((name) => name === word);

function main(words: readonly string[]): number
{
    const unknown = words.filter((word) => !isFixtureName(word));
    if (unknown.length > 0)
    {
        console.error(`no fixture named ${unknown.join(', ')}\nusage: node scripts/command-scripts-inputs.mts [<fixture>...] - ${FIXTURE_NAMES.join(', ')}`);
        return 2;
    }
    for (const name of words.length > 0 ? words.filter(isFixtureName) : FIXTURE_NAMES)
    {
        writeInputs(name);
        console.log(`inputs written: ${name}`);
    }
    return 0;
}

if (process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === import.meta.filename) process.exitCode = main(process.argv.slice(2));
