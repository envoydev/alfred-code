// Check 75: no shipped text hands the user a `!` command to type - they may be on a phone, where they cannot (T13).
import test from 'node:test';
import assert from 'node:assert';
import { lintBangHandoff, repoTextFiles } from '../scripts/lint-skills.mts';

const tick = '`';
const hits = (file: string, line: string): number => lintBangHandoff([{ file, text: `intro\n${line}\n` }]).length;

test('a hand-off of a bang command fails, in a shipped doc and in hook text', () =>
{
    for (const line of [
        `report it with the exact ${tick}! <command>${tick} form the user can paste`,
        `give them the exact command to type themselves (a ${tick}!${tick} prefix runs it in this session)`,
        `Type ${tick}! git push origin main${tick} to publish.`,
        `Ask the user to paste ${tick}! npm publish${tick}.`,
        `They can prefix it with ${tick}!${tick} in this session.`,
        `Tell the user to run ${tick}! npm publish${tick}.`,
        `Give the user ${tick}! git push${tick} to run.`,
        `Ask them to put ${tick}!${tick} before the command.`,
        `Ask the user to type\n${tick}! npm publish${tick}.`,
    ]) for (const file of ['setup-plugin/references/x.md', 'stack/skills/x/SKILL.md', 'stack/hooks/x-command.mts']) assert.strictEqual(hits(file, `'${line}'`), 1, `${file}: ${line}`);
});

test('prose about shell negation, a prohibition, a comment and a file outside the shipped text pass', () =>
{
    for (const line of [
        `a filter under ${tick}!${tick} (${tick}! -name x${tick}) is still read as narrowing`,
        `a command-position reading missed ${tick}{ for${tick}, ${tick}time for${tick} and ${tick}! for${tick}`,
        `Never hand them a '! ' command.`,
        `Never hand the user a ${tick}! ${tick} command.`,
        `a ${tick}!${tick} line's rows are the harness's`,
        `${tick}!${tick} clears a path`,
    ]) assert.strictEqual(hits('stack/skills/x/SKILL.md', line), 0, line);
    const handOff = `type ${tick}! git push${tick}`;
    assert.strictEqual(hits('stack/hooks/x.mts', `// the user may ${handOff}`), 0, 'a hook comment');
    assert.strictEqual(hits('tests/x.test.mts', handOff), 0, 'a test');
    assert.strictEqual(hits('docs/notes.md', handOff), 0, 'not shipped');
});

test('the tree holds no hand-off', () =>
{
    assert.deepStrictEqual(lintBangHandoff(repoTextFiles()), []);
});
