// TEST HELPER (not shipped): configure.md as a walk reads it - steps 10 and 11 from the file of their own, in their place.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PLUGIN = path.join(import.meta.dirname, '..', 'setup-plugin');
const FIRST = '## 10. Prerequisite check';
const AFTER = '## 12. ';

const read = (file: string): string => fs.readFileSync(path.join(PLUGIN, file), 'utf8');

/** The command's text with its two pointer sections replaced by the two steps they point at, so a row that reads a step still reads it whole. */
export function configureText(): string
{
    const command = read('commands/configure.md');
    const steps = read('references/apply-selection.md');
    const [from, to, at] = [command.indexOf(`\n${FIRST}\n`), command.indexOf(`\n${AFTER}`), steps.indexOf(`\n${FIRST}\n`)];
    assert.ok(from > 0 && to > from && at >= 0, 'configure.md and apply-selection.md both hold step 10');
    // What step 11 says of its own, past the line that points at the file, follows the step.
    const own = command.slice(command.indexOf('\n## 11. ', from), to).split('\n').slice(3).join('\n');
    return `${command.slice(0, from)}${steps.slice(at).replace(/\n+$/, '')}\n${own}${command.slice(to)}`;
}
