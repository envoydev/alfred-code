// What uninstall does to ALFRED_CODE_HOOKS_OFF and its record, and what a reinstall reads back: the user's typed names stay,
// the stack's go, and a protective guard the user typed off is never turned back on.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { seedRun, POSIX_ONLY } from '../scripts/seed-sandbox.mts';
import { BY_KEY, COPY_ROUTE, PART, PLUGINS, SELECTION, STACK_OFF, TYPED, hookFile, keyAt, localFile, selectionWiring, writeKey } from '../scripts/hooks-off-sandbox.mts';
import { guardBackLine } from '../scripts/install/hooks-off-constants.mts';

const GUARD = 'guard-web-command';
interface Seen { list: string | undefined; record: string | undefined; copied: boolean }
const seen = (repo: string): Seen => ({ list: keyAt(localFile(repo)), record: keyAt(localFile(repo), BY_KEY), copied: fs.existsSync(hookFile(repo, STACK_OFF)) });
const writeSelection = (repo: string, text: string): void => fs.writeFileSync(path.join(repo, '..', 'sel.txt'), text);
const csv = (value: string | undefined): string[] => String(value ?? '').split(',').filter(Boolean).sort();

test('a project-scope uninstall leaves only the typed names', POSIX_ONLY, () =>
{
    const { steps } = seedRun<null, Seen>(['install', 'uninstall'], selectionWiring(SELECTION, [STACK_OFF, TYPED]), { plugins: PLUGINS, env: COPY_ROUTE,
        prepare: (repo) => writeKey(localFile(repo), `${TYPED},${PART}`), each: seen });
    assert.deepStrictEqual(csv(steps[0]?.list), [STACK_OFF, TYPED, PART].sort(), 'the install added the stack\'s name');
    assert.strictEqual(steps[1]?.list, `${TYPED},${PART}`);
    assert.strictEqual(steps[1]?.record, '');
});

test('a project-scope uninstall then reinstall keeps a typed protective guard off', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun<null, Seen>(['install', 'uninstall', 'install'], selectionWiring(SELECTION, [STACK_OFF]), { plugins: PLUGINS, env: COPY_ROUTE,
        each: (repo, step) =>
        {
            if (step === 0) writeKey(localFile(repo), `${keyAt(localFile(repo))},${GUARD}`);
            if (step === 1) writeSelection(repo, SELECTION);
            return seen(repo);
        } });
    assert.strictEqual(steps[1]?.list, GUARD);
    assert.strictEqual(steps[1]?.record, '');
    assert.ok(csv(steps[2]?.list).includes(GUARD), `the guard stays off: '${steps[2]?.list}'`);
    assert.ok(!String(outs[2]).includes(guardBackLine(GUARD)), 'no line says the guard is back on');
});

test('a record-less value the user changed keeps a typed guard off across uninstall and reinstall', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun<null, Seen>(['install', 'uninstall', 'install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE,
        each: (repo, step) =>
        {
            if (step === 0) writeKey(localFile(repo), GUARD);
            return seen(repo);
        } });
    assert.strictEqual(steps[1]?.list, GUARD);
    assert.strictEqual(steps[1]?.record, '');
    assert.ok(csv(steps[2]?.list).includes(GUARD), `the guard stays off: '${steps[2]?.list}'`);
    assert.ok(!String(outs[2]).includes(guardBackLine(GUARD)), 'no line says the guard is back on');
});

test('a user-scope uninstall then a reinstall that wires a stack-named hook turns it on and keeps the typed name', POSIX_ONLY, () =>
{
    const { steps } = seedRun<null, Seen>(['install', 'uninstall', 'install'], selectionWiring(SELECTION, [STACK_OFF, TYPED]), { plugins: PLUGINS, env: COPY_ROUTE, args: ['--scope', 'user'],
        prepare: (repo) => writeKey(localFile(repo), TYPED),
        each: (repo, step) =>
        {
            const now = seen(repo);
            if (step === 1) writeSelection(repo, selectionWiring(SELECTION, [TYPED]));
            return now;
        } });
    assert.deepStrictEqual(csv(steps[0]?.list), [STACK_OFF, TYPED].sort());
    assert.strictEqual(steps[0]?.record, STACK_OFF);
    assert.deepStrictEqual([steps[1]?.list, steps[1]?.record], [steps[0]?.list, steps[0]?.record], 'the uninstall keeps both keys at user scope');
    assert.strictEqual(steps[2]?.list, TYPED);
    assert.strictEqual(steps[2]?.copied, true, 'the hook the stack named off is wired again');
});
