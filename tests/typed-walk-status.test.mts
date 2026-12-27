// status with words after its name: the head, and the one call that turns them into areas. The words' areas are tests/typed-selection-cli.test.mts's.
import assert from 'node:assert/strict';
import test from 'node:test';
import { body, flat, headOf } from './typed-walk-fixture.mts';

test('status: the words name the areas, and no question is put', () =>
{
    headOf('status');
    const file = body('commands/status.md');
    const text = flat(file);
    const call = file.indexOf('node "${CLAUDE_PLUGIN_ROOT}/scripts/typed-selection.js" --for status --words "<the words>"');
    assert.ok(call > file.indexOf('## 1. Find the install') && call < file.indexOf('## 2. General info'), 'the words are read before any table');
    for (const part of ['step 3\'s question is not put', 'Exit 2 prints the usage line and what was wrong: paste it and end the turn', 'typed `areas:` line']) assert.ok(text.includes(part), part);
});
