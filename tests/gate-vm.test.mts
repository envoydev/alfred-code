// scripts/gate.mts and gate-leg.mts on the Windows VM: the node.exe probe, the stage script, the VM stop, the CPU share and the legs' timers.

import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import * as leg from '../scripts/gate-leg.mts';
import * as gate from '../scripts/gate.mts';
import * as testsArg from '../scripts/gate/tests-arg.mts';
import { tmp } from './gate-fixture.mts';

const require = createRequire(import.meta.url);

// 2026-11-24: Node 26 in the VM sat in the signed-in user's nvm for Windows, off SYSTEM's PATH, so `prlctl exec <vm> node`
// found none and the win leg 'printed no result'. The gate now lists the VM's node.exe files and picks CI's major.
const winNode = require('../scripts/gate/win-node.mts') as typeof import('../scripts/gate/win-node.mts');

test('pickNode takes the newest node.exe of the asked major from the VM probe', () =>
{
    const out = [
        'C:\\Users\\mac\\AppData\\Local\\Author Software\\nvm\\installs\\v22.14.0\\node.exe|v22.23.3',
        'C:\\Users\\mac\\AppData\\Local\\Author Software\\nvm\\installs\\v26.13.1\\node.exe|v26.13.1',
        'C:\\Program Files\\nodejs\\node.exe|v26.2.0',
        'garbage line',
        '',
    ].join('\r\n');
    assert.strictEqual(winNode.pickNode(out, 26), 'C:\\Users\\mac\\AppData\\Local\\Author Software\\nvm\\installs\\v26.13.1\\node.exe');
    assert.strictEqual(winNode.pickNode(out, 22), 'C:\\Users\\mac\\AppData\\Local\\Author Software\\nvm\\installs\\v22.14.0\\node.exe');
    assert.strictEqual(winNode.pickNode(out, 24), null);
    assert.strictEqual(winNode.pickNode('', 26), null);
    assert.strictEqual(winNode.pickNode(out, undefined), 'C:\\Users\\mac\\AppData\\Local\\Author Software\\nvm\\installs\\v26.13.1\\node.exe', 'no major asked: the newest');
});

test('the VM probe looks on SYSTEM\'s PATH, in Program Files and in every signed-in user\'s nvm for Windows', () =>
{
    const script = winNode.nodeProbeScript();
    for (const part of ['Get-Command node', 'Program Files\\nodejs\\node.exe', 'HKEY_USERS', 'NVM_HOME', 'installs\\v*\\node.exe', '--version'])
        assert.ok(script.includes(part), part);
});

test('the VM probe also reads every profile folder\'s nvm home, so a VM nobody is signed in to still finds Node', () =>
{
    const script = winNode.nodeProbeScript();
    for (const part of ['ProfileList', 'ProfileImagePath', 'AppData\\Local\\Author Software\\nvm', 'AppData\\Roaming\\nvm'])
        assert.ok(script.includes(part), part);
});

test('the leg puts its own node folder first on a Windows PATH, so npm.cmd beside it resolves', () =>
{
    const dir = 'C:\\Users\\mac\\AppData\\Local\\Author Software\\nvm\\installs\\v26.13.1';
    const env = leg.runnerEnv({ Path: 'C:\\Windows' }, { platform: 'win32', exists: () => false, nodeDir: dir });
    assert.strictEqual(env.Path, `${dir};C:\\Windows`);
    assert.strictEqual(leg.runnerEnv({ Path: `${dir};C:\\Windows` }, { platform: 'win32', exists: () => false, nodeDir: dir }).Path, `${dir};C:\\Windows`, 'already first: unchanged');
    assert.strictEqual(leg.runnerEnv({ PATH: '/bin' }, { platform: 'linux', nodeDir: '/opt/node/bin' }).PATH, '/bin', 'POSIX legs keep their PATH');
});

// 2026-11-24: Node 26 run from the share failed reading \\?\UNC\Mac\package.json - nothing runs from the share.
test('the win leg stage script sweeps old runs, copies the share\'s files into the leg folder and fails when the copy is missing', () =>
{
    const stage = (require('../scripts/gate/win-stage.mts') as typeof import('../scripts/gate/win-stage.mts')).stageScript({ sweep: 'C:\\G\\*', guestDir: '\\\\Mac\\Home\\x', leg: 'C:\\G\\id\\leg' });
    const at = (s: string) => stage.indexOf(s);
    assert.ok(at("Remove-Item -Recurse -Force -ErrorAction SilentlyContinue 'C:\\G\\*'") === 0, 'the sweep runs first');
    assert.ok(at("Copy-Item -Recurse -Force '\\\\Mac\\Home\\x\\*' 'C:\\G\\id\\leg'") > 0, stage);
    assert.ok(at("if (-not (Test-Path 'C:\\G\\id\\leg\\gate-leg.mts')) { exit 1 }") > at('Copy-Item'), stage);
});

test('--tests names only committed test files: a bare name, a missing file or a non-test file is refused before a run', () =>
{
    const committed = new Set(['tests/shell-guards.test.mts', 'scripts/gate.mts']);
    assert.deepStrictEqual(testsArg.unknownTestFiles(['tests/shell-guards.test.mts'], committed), []);
    assert.deepStrictEqual(testsArg.unknownTestFiles(['shell-guards'], committed), ['shell-guards'], 'a bare name ran the whole suite');
    assert.deepStrictEqual(testsArg.unknownTestFiles(['scripts/gone.test.js'], committed), ['scripts/gone.test.js']);
    assert.deepStrictEqual(testsArg.unknownTestFiles(['scripts/gate.mts'], committed), ['scripts/gate.mts'], 'not a test file');
});

test('the VM stop retries the in-guest shutdown when one exec fails, and never forces it', () =>
{
    const calls: string[] = [];
    let state = 'running';
    let shutdowns = 0;
    const run = (args: string[]) =>
    {
        calls.push(args.join(' '));
        if (args.includes('echo ready')) return 'ready';
        if (args.includes('shutdown'))
        {
            shutdowns += 1;
            if (shutdowns === 1) throw Object.assign(new Error('exec failed'), { stderr: 'PRL_ERR_VM_EXEC_PROGRAM_NOT_FOUND' });
            state = 'stopped';
        }
        return '';
    };
    let clock = 0;
    const problem = gate.restoreVm('vm', 'stop', { timeoutMs: 600000, run, info: () => ({ State: state }), sleep: (ms) => { clock += ms; }, now: () => clock });
    assert.strictEqual(problem, '');
    assert.strictEqual(shutdowns, 2, 'a failed exec is retried, not reported as the end');
    assert.ok(calls.every((c) => !/\/f\b|--kill|^stop /.test(c)), calls.join('\n'));
});

test('the VM stop names the last exec error when the VM never stops', () =>
{
    let clock = 0;
    const run = (args: string[]) => { if (args.includes('shutdown')) throw Object.assign(new Error('x'), { stderr: 'exec timed out' }); return 'ready'; };
    const problem = gate.restoreVm('vm', 'stop', { timeoutMs: 60000, run, info: () => ({ State: 'running' }), sleep: (ms) => { clock += ms; }, now: () => clock });
    assert.match(problem, /is running, not stopped/);
    assert.match(problem, /exec timed out/);
});

test('the win leg runs no more test workers than the VM has CPUs less one, as node --test does on a runner', () =>
{
    const { guestWorkers } = require('../scripts/gate/workers.mts') as typeof import('../scripts/gate/workers.mts');
    assert.strictEqual(guestWorkers(11, 6), 5, 'win alone on a 12-core Mac: 11 workers on 6 vCPUs ran 6 hook-budget tests red');
    assert.strictEqual(guestWorkers(3, 6), 3, 'three legs: the host share is already lower');
    assert.strictEqual(guestWorkers(11, 1), 1, 'never under one');
    assert.strictEqual(guestWorkers(11, undefined), 11, 'an unreadable CPU count keeps the host share');
});

test('H1: guestWorkers reads a missing guest CPU count as the host share', () =>
{
    const { guestWorkers } = require('../scripts/gate/workers.mts') as typeof import('../scripts/gate/workers.mts');
    assert.strictEqual(guestWorkers(5, undefined), 5);
    assert.strictEqual(guestWorkers(5, 4), 3);
});

// 2026-11-26: with all three legs running, the win leg hit its 45-minute limit; alone it takes 36 minutes.
test('the win run waits for the other legs and its timer starts only at its own run', async () =>
{
    const { runAfterOthers } = require('../scripts/gate/after-others.mts') as typeof import('../scripts/gate/after-others.mts');
    const events: string[] = [];
    let clock = 0;
    let othersDone: () => void = () => { throw new Error('the others were never awaited'); };
    const finished = () => new Promise<void>((resolve) => { othersDone = resolve; });
    const run = runAfterOthers({ leg: 'win', others: ['mac', 'linux'], finished, say: (line) => events.push(line), start: async () => { events.push(`start at ${clock}`); return { code: 0 }; } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(events, ['  [win] waiting for mac, linux to finish'], 'the run has not started while the others run');
    clock = 90 * 60 * 1000;
    othersDone();
    assert.deepStrictEqual(await run, { code: 0 });
    assert.deepStrictEqual(events.slice(1), ['  [win] running', `start at ${clock}`], 'the run, and with it the timer, starts when the others are done');
});

test('the win run does not wait, and prints nothing extra, when no other leg is selected', async () =>
{
    const { runAfterOthers } = require('../scripts/gate/after-others.mts') as typeof import('../scripts/gate/after-others.mts');
    const events: string[] = [];
    const run = runAfterOthers({ leg: 'win', others: [], finished: () => { throw new Error('nothing to wait for'); }, say: (line) => events.push(line), start: async () => { events.push('start'); return { code: 0 }; } });
    assert.deepStrictEqual(events, ['start'], 'start is called at once, before any await');
    assert.deepStrictEqual(await run, { code: 0 });
    assert.deepStrictEqual(events, ['start']);
});

test('the other legs split the host cores between them and the win leg, run alone after them, has them all', () =>
{
    const { hostShares } = require('../scripts/gate/workers.mts') as typeof import('../scripts/gate/workers.mts');
    assert.deepStrictEqual(hostShares(12, ['mac', 'linux', 'win']), { others: 5, win: 11 });
    assert.deepStrictEqual(hostShares(12, ['mac', 'linux']), { others: 5, win: 11 });
    assert.deepStrictEqual(hostShares(12, ['win']), { others: 11, win: 11 }, 'win alone: nothing to share with');
    assert.deepStrictEqual(hostShares(12, ['linux', 'win']), { others: 11, win: 11 });
    assert.deepStrictEqual(hostShares(1, ['mac', 'linux', 'win']), { others: 1, win: 1 }, 'never under one');
});

// 2026-11-26: the win leg hit its limit and was reported as 'went down', though the VM had not rebooted.
test('a leg the timer killed says it timed out, with its own limit, and never that the VM went down', async () =>
{
    const dir = tmp('gate-timeout-');
    try
    {
        const run = await gate.runProcess('mac', process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { env: process.env, log: path.join(dir, 'leg.log'), timeoutMs: 100 });
        assert.strictEqual(run.timedOut, true, 'runProcess marks a run its own timer killed');
        assert.match(gate.legVerdict('mac', { ...run, code: null }).reasons.join(), /timed out after/);
        const quick = await gate.runProcess('mac', process.execPath, ['-e', ''], { env: process.env, log: path.join(dir, 'ok.log') });
        assert.notStrictEqual(quick.timedOut, true, 'a run that ended on its own is not marked');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const gone = { state: () => 'stopped', ready: async () => false, boot: async () => '' };
    assert.strictEqual(await gate.downReason('vm', { timedOut: true, result: null }, '2026-11-26T16:25:06', gone), '', 'a timed out run is not a VM that went down');
    assert.match(await gate.downReason('vm', { result: null }, '2026-11-26T16:25:06', gone), /went down/, 'a run cut off for another reason still is');
});

test('a boot time read twice by the same VM counts as one boot when only its fractional seconds differ', async () =>
{
    const up = { state: () => 'running', ready: async () => true };
    const before = '2026-11-26T16:25:06.1234567+02:00';
    assert.strictEqual(await gate.downReason('vm', { result: null }, before, { ...up, boot: async () => '2026-11-26T16:25:06.4000000+02:00' }), '');
    assert.match(await gate.downReason('vm', { result: null }, before, { ...up, boot: async () => '2026-11-26T16:31:40.1234567+02:00' }), /went down/, 'a later boot is a restart');
});

test('the win leg has 60 minutes, the other legs 45', () =>
{
    const { LEG_TIMEOUT_MS } = require('../scripts/gate/constants.mts') as typeof import('../scripts/gate/constants.mts');
    const minutes = (leg: keyof typeof LEG_TIMEOUT_MS) => LEG_TIMEOUT_MS[leg] / 60000;
    assert.deepStrictEqual({ mac: minutes('mac'), linux: minutes('linux'), win: minutes('win') }, { mac: 45, linux: 45, win: 60 });
});
