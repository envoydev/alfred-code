// Each ask of typed-change.md and each thing a user can send to it: the walk's text and the gate read one answer (tests/typed-walk-answers-fixture.mts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { TYPED_ASK } from '../scripts/typed-selection/constants.mts';
import { everySend, type Walked } from './typed-walk-answers-fixture.mts';
import { approved, body, flat } from './typed-walk-fixture.mts';

const change = body('references/typed-change.md');
const [unknown, two, needs, takes, clash] = askBlocks(change);
type Fill = [string, string][];
// A template with its placeholders filled; one left open is a hole in the row.
function filled(block: typeof unknown, fill: Fill): Pick<Walked, 'question' | 'labels'>
{
    assert.ok(block);
    const put = (text: string): string => fill.reduce((t, [from, to]) => t.replaceAll(from, to), text);
    const out = { question: put(block.question), labels: block.options.map((o) => put(o.label)) };
    assert.ok(!/[<>]/.test([out.question, ...out.labels].join('')), JSON.stringify(out));
    return out;
}

const NAMES: Fill = [['<name>', 'csharpp'], ['<closest row>', 'csharp'], ['<next closest>', 'csharp-lsp']];
// A naming ask puts the row in a group of the line's own verb: 'drop' in uninstall, 'add' in the other lines here.
const unknownIn = (command: string, last: string, does: string): Walked =>
{
    const verb = command === 'uninstall' ? 'drop' : 'add';
    const put = (row: string): string => `${verb} sqlite ${verb} ${row}`;
    const { question, labels } = filled(unknown, NAMES);
    return { command, words: `${verb} sqlite csharpp`, asked: 'csharpp', question, labels: [...labels, last], put, does: [put('csharp skill'), put('csharp-lsp plugin'), `${verb} sqlite`, does] };
};
for (const command of ['configure', 'init', 'validate']) test(`unknown in ${command}`, () => everySend(unknownIn(command, 'Walk the areas instead', 'end')));
for (const command of ['update', 'uninstall']) test(`unknown in ${command}`, () => everySend(unknownIn(command, 'Stop here', 'stop')));
for (const command of ['init', 'configure', 'update', 'validate', 'uninstall'])
    test(`two layers in ${command}`, () =>
    {
        const verb = command === 'uninstall' ? 'drop' : 'add';
        const put = (row: string): string => `${verb} sqlite ${verb} ${row}`;
        everySend({
            command, words: `${verb} sqlite angular-conventions`, asked: 'angular-conventions', put,
            ...filled(two, [['<name>', 'angular-conventions'], ['<layer> and <layer>', 'rule and skill'], ['<the layer most of this line names>', 'rule'], ['<the other layer>', 'skill']]),
            does: [put('angular-conventions rule'), put('angular-conventions skill'), `${put('angular-conventions rule')} ${verb} angular-conventions skill`],
        });
    });
for (const command of ['init', 'configure', 'update', 'validate'])
{
    test(`needs in ${command}`, () => everySend({
        command, words: 'add aspnet-verifier', ...filled(needs, [['<k>', '1'], ['<each item - what needs it>', 'dotnet-code-quality - aspnet-verifier']]), does: ['--agreed needs', '--refused needs'],
    }));
    test(`takes in ${command}`, () => everySend({
        command, words: 'drop csharp', ...filled(takes, [['<name>', 'csharp'], ['<k>', '1'], ['<each item - what it requires>', 'rule csharp-conventions - requires csharp']]), does: ['--refused takes', '--agreed takes'],
    }));
}
for (const command of ['init', 'update', 'validate'])
    test(`clash in ${command}`, () => everySend({
        command, words: 'drop csharp', ...filled(clash, [['<each pair - the later row and the typed row it needs>', 'rule csharp-conventions and skill csharp']]), does: ['--refused clash', '--agreed clash'],
    }));
test('the text says the rule once, names the call, and no other template of the walk is left out', () =>
{
    assert.strictEqual(askBlocks(change).length, Object.keys(TYPED_ASK).length);
    for (const part of ['An option\'s label, in any letter case, counts in every question', 'One exact item name, typed beside the options', 'two options at once, a skipped or a refused question', 'the newest that counts stands'])
        assert.ok(flat(change).includes(part), part);
    for (const text of ['npm', 'not sure']) assert.ok(approved(`node "$TMP/repo/scripts/typed-selection.js" answer --asked csharpp --typed "${text}"`), text);
    assert.ok(!approved('node "$TMP/repo/scripts/typed-selection.js" answer --asked csharpp --typed "$(id)"'));
});
