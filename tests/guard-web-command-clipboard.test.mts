// The web-command guard's clipboard row: a clipboard reader's output is kept like a page, and a line of it run later asks.
import test from 'node:test';
import path from 'node:path';
import assert from 'node:assert';
import { HOOKS, ENTRY, RISKY, decisionOf, project, runHook, shellCall, shellResult, stateFiles } from './guard-web-command-fixture.mts';

const MASKER = path.join(HOOKS, 'guard-secret-value.js');

test('the entry keeps no shell result: the clipboard row is the masker process', () =>
{
    const dir = project();
    const r = runHook(ENTRY, shellResult('pbpaste', `${RISKY}\n`, dir), dir);
    assert.deepStrictEqual([r.status, r.stdout, r.stderr, stateFiles(dir)], [0, '', '', []]);
});

test('the secret masker keeps a pbpaste read, so the line run next asks', () =>
{
    const dir = project();
    const kept = runHook(MASKER, shellResult('pbpaste', `${RISKY}\n`, dir), dir);
    assert.strictEqual(kept.status, 0);
    assert.strictEqual(kept.stderr, '');
    assert.strictEqual(stateFiles(dir).length, 1);
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(RISKY, dir), dir)), 'ask');
    const plain = project();
    const quiet = runHook(MASKER, shellResult('ls', 'a.txt\n', plain), plain);
    assert.deepStrictEqual([quiet.status, quiet.stdout, stateFiles(plain)], [0, '', []], 'no clipboard reader: nothing kept, nothing said');
});

test('the masker still masks a credential in a clipboard read, and keeps the line', () =>
{
    const dir = project();
    const token = `ghp_${'A'.repeat(36)}`;
    const ran = runHook(MASKER, shellResult('pbpaste', `${RISKY}\nTOKEN=${token}\n`, dir), dir);
    assert.strictEqual(ran.status, 0);
    assert.ok(!ran.stdout.includes(token), 'the answer never carries the value');
    assert.strictEqual(stateFiles(dir).length, 1);
});

test('the csv opt-out stands the clipboard row down', () =>
{
    const dir = project();
    runHook(MASKER, shellResult('pbpaste', `${RISKY}\n`, dir), dir, { env: { ALFRED_CODE_HOOKS_OFF: 'guard-web-command' } });
    assert.deepStrictEqual(stateFiles(dir), []);
});

test('a PowerShell Get-Clipboard read is the known miss: it never reaches the masker', () =>
{
    const dir = project();
    runHook(MASKER, shellResult('Get-Clipboard', 'schtasks /create /tn x /tr y\r\n', dir, 'PowerShell'), dir);
    assert.deepStrictEqual(stateFiles(dir), []);
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall('schtasks /create /tn x /tr y', dir, {}, 'PowerShell'), dir)), 'none');
});

test('a clipboard reader after a pipe still counts', () =>
{
    const dir = project();
    runHook(MASKER, shellResult('pbpaste | head -5', `${RISKY}\n`, dir), dir);
    assert.strictEqual(stateFiles(dir).length, 1);
});
