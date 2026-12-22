// The agents ask's templates (setup-plugin/references/agents-ask.md): the team question, then configure's two team-project asks.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';

const BLOCKS = askBlocks(fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', 'references', 'agents-ask.md'), 'utf8'));
const KEEP = 'Keep as it is (Recommended)';
const HERE = 'Choose for this machine only';
const TEAM = 'Use the team\'s value';

test('agents-ask.md: the team question, then the ask at project scope and the one at local scope', () =>
{
    assert.deepStrictEqual(BLOCKS.slice(1).map((block) => block.options.map((o) => o.label)),
        [[KEEP, HERE, 'Change the team\'s value', TEAM], [KEEP, HERE, TEAM]]);
});

test('agents-ask.md: each team-project ask marks its keep alone, listed first', () =>
{
    for (const block of BLOCKS.slice(1)) assert.deepStrictEqual(block.options.map((o) => o.recommended), block.options.map((_, i) => i === 0), block.question);
});
