// The web-command guard's shell row under each guard mode, a seat, a command the reader could not finish, and a load failure.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { ENTRY, DOWNLOAD_RUN, autoRunCall, decisionOf, hooksWithout, project, reasonOf, runHook, shellCall } from './guard-web-command-fixture.mts';

const prelude = await import('../stack/hooks/hook-prelude.mts');
const { holdsRiskWord, unreadRisk } = await import('../stack/hooks/guard-web-command-critical.mts');
const PARKED = 'parked for the user';
const HIGH = { ALFRED_CODE_GUARD_LEVEL: 'high' };
const LOW = { ALFRED_CODE_GUARD_LEVEL: 'low' };
const DOWNLOAD_ONLY = 'curl -s https://example.test/x -o out.txt';
// zsh's (e) flag expands a value the command does not spell out: the reader marks the command unread.
const UNREAD = `echo \${(e)x}; ${DOWNLOAD_ONLY}`;
const DEEP = `${'$('.repeat(300)}ls${')'.repeat(300)}; ${DOWNLOAD_ONLY}`;

test('the guardMode table, main session: a person at the terminal', () =>
{
    const dir = project();
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir), dir, { env: HIGH })), 'ask', 'level high asks');
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir), dir, { env: { ...HIGH, ALFRED_CODE_UNATTENDED: '1' } })), 'deny', 'level high, nobody there: deny');
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir), dir)), 'ask', 'auto-run off asks');
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir), dir, { env: { ALFRED_CODE_UNATTENDED: '1' } })), 'deny', 'unattended, auto-run off: deny');
});

test('the guardMode table, main session: auto-run on', () =>
{
    const away = autoRunCall(DOWNLOAD_RUN, 11);
    const awayRun = runHook(ENTRY, away.payload, away.dir);
    assert.strictEqual(decisionOf(awayRun), 'deny');
    assert.ok(reasonOf(awayRun).includes(PARKED), '11 minutes since the last typed prompt: parked');
    const near = autoRunCall(DOWNLOAD_RUN, 1);
    assert.strictEqual(decisionOf(runHook(ENTRY, near.payload, near.dir)), 'ask', '1 minute: the person is there');
    const low = autoRunCall(DOWNLOAD_RUN, 1);
    assert.ok(reasonOf(runHook(ENTRY, low.payload, low.dir, { env: LOW })).includes(PARKED), 'level low: parked');
    const unattended = autoRunCall(DOWNLOAD_RUN, 1);
    assert.ok(reasonOf(runHook(ENTRY, unattended.payload, unattended.dir, { env: { ALFRED_CODE_UNATTENDED: '1' } })).includes(PARKED), 'unattended, auto-run on: parked');
});

test('a seat is denied at every level', () =>
{
    for (const level of ['high', 'medium', 'low'])
        for (const auto of [false, true])
        {
            const env = { ALFRED_CODE_GUARD_LEVEL: level };
            const dir = project();
            const call = auto ? autoRunCall(DOWNLOAD_RUN, 1, { agent_id: 'a1' }) : { dir, payload: shellCall(DOWNLOAD_RUN, dir, { agent_id: 'a1' }) };
            const ran = runHook(ENTRY, call.payload, call.dir, { env });
            assert.strictEqual(decisionOf(ran), 'deny', `${level}, auto-run ${auto ? 'on' : 'off'}`);
            assert.ok(!reasonOf(ran).includes(PARKED), `${level}, auto-run ${auto ? 'on' : 'off'}: a deny, not a park`);
        }
});

test('forceDeny in the prelude', () =>
{
    const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: DOWNLOAD_RUN }, session_id: 's1' };
    const env = { ALFRED_CODE_GUARD_LEVEL: 'high' };
    assert.strictEqual(prelude.blockVerdict(input, 'x', { cls: 'critical', env }).decision, 'ask', 'a person can answer');
    assert.strictEqual(prelude.blockVerdict(input, 'x', { cls: 'critical', forceDeny: true, env }).decision, 'deny');
});

test('a command the reader could not finish asks when it holds a downloader word', () =>
{
    assert.strictEqual(unreadRisk(UNREAD), true, 'an unread list');
    assert.strictEqual(unreadRisk(DEEP), true, 'a nesting too deep');
    assert.strictEqual(unreadRisk(DOWNLOAD_ONLY), false, 'a download no one runs is read to its end, and passes');
    assert.strictEqual(unreadRisk('echo ${(e)x}; ls'), false, 'unread, but no risky word');
    assert.ok(holdsRiskWord('PS> IRM https://example.test/x') && holdsRiskWord('/usr/bin/pbpaste') && holdsRiskWord('x | openssl enc -d') && !holdsRiskWord('ls -la'));
    const dir = project();
    for (const command of [UNREAD, DEEP])
    {
        const ran = runHook(ENTRY, shellCall(command, dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', command.slice(0, 40));
        assert.match(reasonOf(ran), /could not read it to the end/);
    }
    for (const command of ['echo ${(e)x}; ls', DOWNLOAD_ONLY, `${'$('.repeat(300)}ls${')'.repeat(300)}`])
        assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(command, dir), dir)), 'none', command.slice(0, 40));
});

const without = (...names: string[]): string => path.join(hooksWithout(...names), 'guard-web-command.js');

test('a missing sibling file asks, and never lets the command through', () =>
{
    const dir = project();
    for (const name of ['guard-web-command-lines.mts', 'guard-web-command-critical.mts', 'guard-web-command-constants.mts', 'guard-web-command-forms.mts', 'shell-writes.mts'])
    {
        const entry = without(name);
        const ran = runHook(entry, shellCall(DOWNLOAD_RUN, dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', `${name} missing`);
        assert.match(reasonOf(ran), /could not finish/, name);
        assert.strictEqual(decisionOf(runHook(entry, shellCall('ls -la', dir), dir)), 'none', `${name} missing: a plain command passes`);
    }
});
