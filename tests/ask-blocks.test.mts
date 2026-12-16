// S2 (SM-2): one parser for the `ask` fences that lint check 61 and the ask suites read.
import assert from 'node:assert';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';

const TEXT = [
    'Intro.',
    '```ask',
    'Keep the rows?',
    "- 'Keep the rows (Recommended)' - the default",
    "- 'Don't change' - leave them",
    '```',
    'Between.',
    '  ```ask',
    '  Go on?',
    "  - 'Go' - build it",
    "  - 'Stop'",
    '  ```',
].join('\n');

test('S2: askBlocks reads a question, its options, the marked one and an apostrophe label', () =>
{
    const blocks = askBlocks(TEXT);
    assert.deepStrictEqual(blocks.map((b) => b.question), ['Keep the rows?', 'Go on?']);
    assert.deepStrictEqual(blocks[0]?.options.map((o) => o.label), ['Keep the rows (Recommended)', "Don't change"]);
    assert.deepStrictEqual(blocks[0]?.options.map((o) => o.recommended), [true, false]);
    assert.deepStrictEqual(blocks[0]?.options.map((o) => o.why), ['the default', 'leave them']);
    assert.deepStrictEqual(blocks[1]?.options.map((o) => [o.label, o.why]), [['Go', 'build it'], ['Stop', '']], 'an indented block, and an option with no why');
    assert.ok(blocks[0]?.body.startsWith('Keep the rows?\n'), 'the body is the text between the fences');
    assert.strictEqual(blocks[0]?.index, TEXT.indexOf('```ask'), 'index is where the fence opens');
    assert.deepStrictEqual(askBlocks('no block here\n```js\nx\n```'), []);
});

// Final fix wave T12/T13 M2: the counter behind the pinned template counts (lint check 61) counts closed fences only, so a pinned file whose last fence
// lost its closing line reads one template short and goes red.
test('an unterminated ask fence is no block, so it is not counted', () =>
{
    const open = ['```ask', 'Go on?', "- 'Go (Recommended)' - build it", '```', 'Then.', '```ask', 'Stop?', "- 'Stop (Recommended)' - end it"].join('\n');
    assert.deepStrictEqual(askBlocks(open).map((b) => b.question), ['Go on?'], 'the first, closed fence only');
    assert.strictEqual(askBlocks(`${open}\n\`\`\``).length, 2, 'closing it makes it a block');
    assert.deepStrictEqual(askBlocks('```ask\nOnly one?\n- \'Yes (Recommended)\' - ok'), [], 'a lone unterminated fence is none');
});
