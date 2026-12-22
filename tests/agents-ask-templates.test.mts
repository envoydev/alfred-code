// The agents ask's templates (setup-plugin/references/agents-ask.md): the team question, then configure's two team-project asks.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';

const read = (...rel: string[]): string => fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', ...rel), 'utf8');
const flat = (...rel: string[]): string => read(...rel).replace(/\s*\n\s*/g, ' ');
const BLOCKS = askBlocks(read('references', 'agents-ask.md'));
const KEEP = 'Keep as it is (Recommended)';
const HERE = 'Choose for this machine only';
const TEAM = 'Use the team\'s value';

test('agents-ask.md: the team question, then the ask at project scope and the one at local scope', () =>
{
    assert.deepStrictEqual(BLOCKS.slice(1).map((block) => block.options.map((o) => o.label)),
        [[KEEP, HERE, 'Change the team\'s value', TEAM], [KEEP, HERE, TEAM]]);
});

test('only a team answer without Claude Code skips the name ask, never one for this machine', () =>
{
    const place = flat('references', 'instructions-place.md');
    assert.match(place, /`update=agents-only`, or a team answer in this run \(`--agents`\) that left Claude Code out: no name ask/);
    assert.match(place, /An answer for this machine only \(`--agents-mine`\) passes no `--instructions-file` and skips no ask/);
    const configure = flat('commands', 'configure.md');
    assert.match(configure, /since a team answer that leaves Claude Code out skips that ask; an answer for this machine only skips no ask and passes no `--instructions-file`/);
    assert.match(configure, /On `update=agents-only`, or where the agents row's team answer left Claude Code out, the name is not asked/);
    assert.match(configure, /An answer for this machine only passes no `--instructions-file` and skips no ask/);
});

test('agents-ask.md: each team-project ask marks its keep alone, listed first', () =>
{
    for (const block of BLOCKS.slice(1)) assert.deepStrictEqual(block.options.map((o) => o.recommended), block.options.map((_, i) => i === 0), block.question);
});
