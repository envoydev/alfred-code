// uninstall with a typed selection: the head, the one confirmation the gate knows, and the two steps of configure.md it reads.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { REMOVE_ASK, REMOVE_PICK } from '../scripts/layer-table/typed-constants.mts';
import { everySend } from './typed-walk-answers-fixture.mts';
import { body, flat, headOf } from './typed-walk-fixture.mts';

const file = body('commands/uninstall.md');
const section = file.slice(file.indexOf('## A line with items'), file.indexOf('## 2. Confirm once'));
const text = flat(section);

test('uninstall: the head; a line with items never reaches the seed', () =>
{
    headOf('uninstall');
    assert.ok(section.length > 0, 'the section stands before step 2');
    assert.ok(!file.includes('NOT for dropping some items'));
    assert.ok(!/alfred-code\.js" uninstall/.test(section), 'no whole uninstall in it');
    for (const part of ['run its call as `--for uninstall`', 'steps 2 to 4 below are not run', 'Nothing was removed', 'library-check.js" --project . --source "$TMP/repo"', 'its pins ask takes \'Keep them\'', '\'What the installer call does not do\' of `typed-change.md`'])
        assert.ok(text.includes(part), part);
});

test('the confirmation is the ask the gate waits for, keeping marked first', () =>
{
    const [ask, ...more] = askBlocks(section);
    assert.strictEqual(more.length, 0);
    assert.match((ask?.question ?? '').replace('<n>', '5'), REMOVE_ASK);
    assert.deepStrictEqual(ask?.options.map((o) => [o.recommended, REMOVE_PICK.test(o.label)]), [[true, false], [false, true]]);
    assert.ok(ask?.question.includes('<version now> to <version of the snapshot>'));
});

test('the confirmation: only its whole option removes, for the text and for the gate', () =>
{
    const [ask] = askBlocks(section);
    assert.ok(ask && text.includes('Any answer but the label of an option is no yes'));
    everySend({ command: 'uninstall', words: 'dotnet-wpf', question: ask.question.replace('<n>', '1'), labels: ask.options.map((o) => o.label.replace('<n>', '1')), does: ['stop', 'step'] });
});

test('the awk of the section prints steps 10 and 11 of configure.md alone, in one print', { skip: process.platform === 'win32' && 'awk' }, () =>
{
    const awk = /^ *awk '([^']+)' "\$TMP\/repo\/setup-plugin\/commands\/configure\.md"$/m.exec(section)?.[1] ?? '';
    const out = execFileSync('awk', [awk, path.join(import.meta.dirname, '..', 'setup-plugin', 'commands', 'configure.md')], { encoding: 'utf8' });
    assert.deepStrictEqual(out.match(/^## .*$/gm), ['## 10. Prerequisite check', '## 11. Update + removals']);
    assert.ok(out.length < 30000);
});
