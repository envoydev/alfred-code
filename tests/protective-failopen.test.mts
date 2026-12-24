// A PROTECTIVE guard (the rm, secret, force-push and web-command guards) that cannot answer asks, never passes: its entry missing,
// its command file broken, or the guard throwing - through the shell dispatcher, the file dispatcher and the entry run alone.
// A guard outside that set keeps its old, non-blocking failure.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { decisionOf, HOOKS, hooksWithout, project, reasonOf, runHook, shellCall, SESSION } from './guard-web-command-fixture.mts';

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
            // the secret guard's event after the call masks the output, so with no code to mask it the output is withheld
            const passed = runHook(entry, after, dir);
            if (guard === 'guard-secret-value') assert.match(passed.stdout, /output withheld: the guard's code did not load/, guard);
            else assert.deepStrictEqual([passed.status, passed.stdout], [0, ''], `${guard}: an event after the call passes`);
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

// The dispatcher's code is split into parts (file-splits plan, task A10): a copy that lost or broke any one of them must ask like one that lost the
// command file, never let the call through. The types part holds no code that runs (its imports are erased), so it is the one part left out.
test('the shell dispatcher entry asks when one of its parts did not load', () =>
{
    const dir = project();
    const parts = fs.readdirSync(HOOKS).filter((name) => /^shell-guards-[a-z-]+\.mts$/.test(name) && name !== 'shell-guards-types.mts');
    assert.ok(parts.length >= 7, `the dispatcher's parts are found: ${parts.join(', ')}`);
    for (const part of parts)
    {
        for (const hooks of [hooksWithout(part), hooksBroken(part, 'export const broken = ;\n')])
        {
            const ran = runHook(path.join(hooks, 'shell-guards.js'), shellCall('git push --force origin main', dir), dir);
            assert.strictEqual(decisionOf(ran), 'ask', `${part}: ${ran.stderr}`);
        }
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

test('a protective guard whose run rejects, or that exits 1, is no pass; a guard that exits 2 or 0 is judged as before', () =>
{
    const dir = project();
    const cases: Array<[string, string]> = [
        ['a run that rejects', "export const ran = Promise.reject(new Error('the guard failed'));\n"],
        ['an exit 1', 'export const ran = Promise.resolve().then(() => process.exit(1));\n'],
    ];
    for (const guard of ['guard-catastrophic-rm', 'guard-protected-force-push', 'guard-secret-value'])
        for (const [label, text] of cases)
        {
            const ran = runHook(path.join(hooksBroken(`${guard}-command.mts`, text), 'shell-guards.js'), shellCall('ls -la', dir), dir);
            assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${label}: ${ran.stderr}`);
        }
    const clean = runHook(path.join(hooksBroken('guard-catastrophic-rm-command.mts', 'export const ran = Promise.resolve().then(() => process.exit(0));\n'), 'shell-guards.js'), shellCall('ls -la', dir), dir);
    assert.deepStrictEqual([clean.status, clean.stdout], [0, ''], 'an exit 0 passes');
});

test('the csv opt-out of a protective guard stands down the ask for its missing entry, and only that guard\'s', () =>
{
    const dir = project();
    const off = (...names: string[]) => ({ env: { ALFRED_CODE_HOOKS_OFF: names.join(',') } });
    const shell = path.join(hooksWithout('guard-catastrophic-rm.js'), 'shell-guards.js');
    assert.strictEqual(runHook(shell, shellCall('ls -la', dir), dir, off('guard-catastrophic-rm')).stdout, '', 'the guard switched off');
    assert.strictEqual(decisionOf(runHook(shell, shellCall('ls -la', dir), dir, off('guard-secret-value'))), 'ask', 'another guard switched off');
    const noRuntime = path.join(hooksWithout('shell-guards-command.mts'), 'shell-guards.js');
    assert.strictEqual(decisionOf(runHook(noRuntime, shellCall('ls -la', dir), dir, off('guard-catastrophic-rm'))), 'ask', 'one of four switched off');
    assert.strictEqual(runHook(noRuntime, shellCall('ls -la', dir), dir, off(...PROTECTIVE)).stdout, '', 'all four switched off');
    for (const name of ['guard-secret-value.js', 'shell-guards-command.mts', 'file-guards-command.mts'])
    {
        const file = path.join(hooksWithout(name), 'file-guards.js');
        assert.strictEqual(decisionOf(runHook(file, readCall(dir), dir)), 'ask', `${name}: not switched off`);
        assert.strictEqual(runHook(file, readCall(dir), dir, off('guard-secret-value')).stdout, '', `${name}: switched off`);
    }
});

test('unjudged reads each sign of a guard that did not answer: a throw, a code past 0 and 2, a missing entry', async () =>
{
    const { unjudged } = await import('../stack/hooks/shell-guards-command.mts');
    const stdin = Buffer.from(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, session_id: SESSION }));
    const protective = new Set(PROTECTIVE);
    const result = (extra: object) => ({ guard: 'guard-catastrophic-rm.js', code: 0, stdout: '', stderr: '', ...extra });
    assert.notStrictEqual(unjudged(stdin, result({ error: new Error('x') }), protective), null, 'a throw, whatever the code says');
    assert.notStrictEqual(unjudged(stdin, result({ code: 1 }), protective), null, 'an exit 1');
    assert.notStrictEqual(unjudged(stdin, result({ code: 3 }), protective), null, 'an exit 3');
    assert.notStrictEqual(unjudged(stdin, result({ missing: true }), protective), null, 'a missing entry');
    assert.strictEqual(unjudged(stdin, result({}), protective), null, 'an exit 0');
    assert.strictEqual(unjudged(stdin, result({ code: 2 }), protective), null, 'an exit 2');
    assert.strictEqual(unjudged(stdin, result({ code: 1, guard: 'guard-other.js' }), protective), null, 'a guard that is not protective');
});
