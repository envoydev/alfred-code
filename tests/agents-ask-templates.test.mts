// The agents ask's templates (setup-plugin/references/agents-ask.md): the team question, then configure's two team-project asks.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { configureText } from './configure-text-fixture.mts';

const read = (...rel: string[]): string => fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', ...rel), 'utf8');
// configure.md is read with its steps 10 and 11 in place: they are a file of their own.
const flat = (...rel: string[]): string => (rel[1] === 'configure.md' ? configureText() : read(...rel)).replace(/\s*\n\s*/g, ' ');
const BLOCKS = askBlocks(read('references', 'agents-ask.md'));
const KEEP = 'Keep as it is (Recommended)';
const HERE = 'Choose for this machine only';
const TEAM = 'Use the team\'s value';

const ASK = flat('references', 'agents-ask.md');

test('agents-ask.md: the team question, the asks at project and local scope, then the one over an invalid own line', () =>
{
    assert.deepStrictEqual(BLOCKS.slice(1).map((block) => block.options.map((o) => o.label)),
        [[KEEP, HERE, 'Change the team\'s value', TEAM], [KEEP, HERE, TEAM], ['Choose for this machine only (Recommended)', 'Fix the line by hand'],
            ['Change the team\'s value (Recommended)', 'Fix the line by hand']]);
});

test('an invalid team value offers no keep, and with an invalid own line no --agents-mine', () =>
{
    assert.match(ASK, /\*\*Where the team's value is invalid\*\*/);
    assert.match(ASK, /At `local` scope ask nothing: say that the team's line must be fixed by someone who may change it/);
    assert.match(ASK, /Where the user's own line is invalid too, the team's line comes first: offer no `--agents-mine`/);
    assert.match(flat('commands', 'configure.md'), /its invalid-team ask where the team's value is `invalid`/);
});

test('update asks nothing over a bad account value, and asks no rename over a value of yours without Claude Code', () =>
{
    assert.match(ASK, /On `agents: invalid, account` ask nothing about the agents and pass no agents flag: say the `!!` line, which names the file/);
    const walk = flat('references', 'update-walk.md');
    assert.match(walk, /on `invalid, account` say its `!!` line/);
    assert.match(walk, /`update=ask-local` only, and not on a `yours` value without `claude`/);
});

test('the install call brackets the agents flag', () =>
{
    assert.match(read('references', 'init-install.md'), /alfred-code\.js" install --source "\$TMP\/repo"[^\n]* \[--agents claude\|cursor\|claude,cursor\] \[--instructions-file/);
});

test('Keep never changes what serves the user: it passes the list only where nothing is set anywhere', () =>
{
    assert.match(ASK, /'Keep as it is'\*\* never changes what serves the user/);
    assert.match(ASK, /`agents:` line reads a saved value \(`\(saved\)` or `\(yours, \.\.\.\)`\): pass no agents flag/);
    assert.match(ASK, /line reads `\(default - both\)`: pass `--agents claude,cursor`/);
    assert.match(ASK, /'both agents, as today; written to \.alfred\/variables\.json for the team'/);
    assert.match(ASK, /An `absent, not asked` line with a `yours` end is not asked/);
    assert.match(flat('commands', 'configure.md'), /'Keep as it is' passes `--agents claude,cursor` only on `team-file: yes - key absent` with a `\(default - both\)` line/);
});

test('an invalid own line: Keep and the team value are not offered, and the run\'s stop is said', () =>
{
    assert.match(ASK, /`agents:` line starts `invalid` and the value is the user's own \(a `team:` line is printed, or the line is `team-file: yes - key absent`\)/);
    assert.match(ASK, /say in one line that every run stops until that line is fixed/);
    assert.match(ASK, /Keep and 'Use the team's value' are not offered there/);
});

test('the team question says whose answer it takes', () =>
{
    assert.match(ASK, /For this machine only, the question is 'Which agents should alfred serve on this machine\? Pick one or both - this answer is yours alone, not the team's\.'/);
    assert.match(ASK, /end it with 'the team's value now: <value>', taken from the `team:` line, or from the `agents:` line where no `team:` line is printed/);
});

test('an empty answer never writes over a team value that is set or cannot be read', () =>
{
    assert.match(ASK, /a second empty answer is passed as `--agents claude,cursor` - except where the team's value is set or cannot be read \(`team-file: yes - key set` or `key unknown` at init, `agents: invalid` on update\): there pass no agents flag/);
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
