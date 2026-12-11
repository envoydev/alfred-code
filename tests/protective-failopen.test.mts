// A PROTECTIVE guard (the rm, secret, force-push and web-command guards) that cannot answer asks, never passes: its entry missing,
// its command file broken, or the guard throwing - through the shell dispatcher, the file dispatcher and the entry run alone.
// A guard outside that set keeps its old, non-blocking failure.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { decisionOf, hooksWithout, project, reasonOf, runHook, shellCall, SESSION } from './guard-web-command-fixture.mts';

const PROTECTIVE = ['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value', 'guard-web-command'];
const THROWS = "throw new Error('the guard failed');\n";
const readCall = (dir: string, extra: object = {}, tool = 'Read'): object =>
    ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: path.join(dir, 'notes.txt') }, session_id: SESSION, cwd: dir, ...extra });

// A copy of the hooks folder with one file replaced by a broken one.
function hooksBroken(name: string, text: string): string
{
    const hooks = hooksWithout(name);
    fs.writeFileSync(path.join(hooks, name), text);
    return hooks;
}

test('the shell dispatcher asks when a protective guard\'s entry is missing', () =>
{
    const dir = project();
    for (const guard of PROTECTIVE)
    {
        const ran = runHook(path.join(hooksWithout(`${guard}.js`), 'shell-guards.js'), shellCall('ls -la', dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${ran.stderr}`);
        assert.match(reasonOf(ran), new RegExp(guard), guard);
    }
});

test('the shell dispatcher asks when a protective guard\'s command file throws, and a guard outside the set keeps its failure', () =>
{
    const dir = project();
    for (const guard of PROTECTIVE.filter((name) => name !== 'guard-web-command'))
    {
        const ran = runHook(path.join(hooksBroken(`${guard}-command.mts`, THROWS), 'shell-guards.js'), shellCall('ls -la', dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${ran.stderr}`);
    }
    const other = runHook(path.join(hooksWithout('guard-read-whole-file.js'), 'shell-guards.js'), shellCall('ls -la', dir), dir);
    assert.deepStrictEqual([other.status, other.stdout], [0, ''], 'a missing entry of another guard passes, as before');
    const thrown = runHook(path.join(hooksBroken('guard-read-whole-file-command.mts', THROWS), 'shell-guards.js'), shellCall('ls -la', dir), dir);
    assert.doesNotMatch(thrown.stdout, /permissionDecision/, 'a throwing guard of another kind passes with its note');
});

test('a seat\'s call is denied, never asked, when a protective guard\'s entry is missing', () =>
{
    const dir = project();
    const ran = runHook(path.join(hooksWithout('guard-catastrophic-rm.js'), 'shell-guards.js'), shellCall('ls -la', dir, { agent_id: 'seat-1' }), dir);
    assert.strictEqual(decisionOf(ran), 'deny', ran.stdout);
});

test('a protective entry run alone asks when its command file did not load', () =>
{
    const dir = project();
    for (const guard of ['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value'])
        for (const broken of [hooksWithout(`${guard}-command.mts`), hooksBroken(`${guard}-command.mts`, 'export const broken = ;\n')])
        {
            const entry = path.join(broken, `${guard}.js`);
            const ran = runHook(entry, shellCall('ls -la', dir), dir);
            assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${ran.stderr}`);
            assert.match(reasonOf(ran), /could not finish/, guard);
            const seat = runHook(entry, shellCall('ls -la', dir, { agent_id: 'seat-1' }), dir);
            assert.strictEqual(decisionOf(seat), 'deny', `${guard} (a seat)`);
            const after = { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'x' }, session_id: SESSION, cwd: dir };
            assert.deepStrictEqual([runHook(entry, after, dir).status, runHook(entry, after, dir).stdout], [0, ''], `${guard}: an event after the call passes`);
            assert.strictEqual(decisionOf(runHook(entry, shellCall('ls -la', dir), dir, { env: { ALFRED_CODE_HOOKS_OFF: guard } })), 'none', `${guard}: the csv opt-out stands it down`);
        }
});

test('a protective entry that loads and judges is unchanged', () =>
{
    const dir = project();
    for (const guard of PROTECTIVE)
    {
        const ran = runHook(path.join(hooksWithout('none.txt'), `${guard}.js`), shellCall('ls -la', dir), dir);
        assert.deepStrictEqual([ran.status, ran.stdout], [0, ''], guard);
    }
});

test('the shell dispatcher entry asks when its command file did not load', () =>
{
    const dir = project();
    for (const hooks of [hooksWithout('shell-guards-command.mts'), hooksBroken('shell-guards-command.mts', 'export const broken = ;\n')])
    {
        const ran = runHook(path.join(hooks, 'shell-guards.js'), shellCall('ls -la', dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', ran.stderr);
    }
});

test('the file dispatcher asks on a Read or a Grep when the secret guard cannot answer, and leaves an Edit alone', () =>
{
    const dir = project();
    const cases: Array<[string, string]> = [['its entry missing', 'guard-secret-value.js'], ['its command file missing', 'guard-secret-value-command.mts'], ['the shell runtime missing', 'shell-guards-command.mts'], ['its own command file missing', 'file-guards-command.mts']];
    for (const [label, name] of cases)
    {
        const file = path.join(hooksWithout(name), 'file-guards.js');
        for (const tool of ['Read', 'Grep'])
            assert.strictEqual(decisionOf(runHook(file, readCall(dir, {}, tool), dir)), 'ask', `${label}: ${tool}`);
        assert.strictEqual(runHook(file, readCall(dir, {}, 'Edit'), dir).stdout, '', `${label}: an Edit passes`);
    }
    const seat = runHook(path.join(hooksWithout('guard-secret-value.js'), 'file-guards.js'), readCall(dir, { agent_id: 'seat-1' }), dir);
    assert.strictEqual(decisionOf(seat), 'deny');
    const other = runHook(path.join(hooksWithout('guard-read-whole-file.js'), 'file-guards.js'), readCall(dir), dir);
    assert.deepStrictEqual([other.status, other.stdout], [0, ''], 'a missing entry of another file guard passes, as before');
});
