// What the test runner hands node: a named file or glob replaces the default patterns, and a flag never does.
import assert from 'node:assert';
import test from 'node:test';
import { PATTERNS } from '../scripts/run-tests/constants.mts';
import { namesTarget, nodeArguments } from '../scripts/run-tests/targets.mts';

test('a script file and a glob are targets; a flag is none, whatever its value ends on', () =>
{
    for (const word of ['tests/a.test.mts', 'scripts/a.test.js', 'a.cjs', 'tests/*.test.mts']) assert.ok(namesTarget([word]), word);
    for (const word of ['--test-shard=1/2', '--import=./setup.mts', '--test-name-pattern=a*', 'tests']) assert.ok(!namesTarget([word]), word);
    assert.ok(!namesTarget([]));
});

test('the words go first and the default patterns last, only where no target is named', () =>
{
    assert.deepStrictEqual(nodeArguments([]), ['--test', ...PATTERNS]);
    assert.deepStrictEqual(nodeArguments(['--test-shard=1/2']), ['--test', '--test-shard=1/2', ...PATTERNS]);
    assert.deepStrictEqual(nodeArguments(['--test-reporter=tap', 'tests/a.test.mts']), ['--test', '--test-reporter=tap', 'tests/a.test.mts']);
});
