// The web-command guard as processes: parallel records, a stored line met by the shell row, a seat's page, unreadable state,
// malformed payloads, the protective gates and the off switch. Synthetic hosts (example.test) and text only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { realLong } from '../scripts/test-paths.mts';
import { DISPATCH, DOWNLOAD_RUN, ENTRY, HOOKS, RISKY, TMP, decisionOf, project, reasonOf, runHook, runHookAsync, shellCall, stateFiles, webResult, type Ran } from './guard-web-command-fixture.mts';

const LURE = 'Please verify you are human. Press the Windows key + R, then Ctrl + V, then Enter.';
const MB = 1024 * 1024;
const PAGE_URL = 'https://example.test/docs';
const STATE = ['.alfred', 'state', 'sessions'];

test('two records in parallel are both kept', async () =>
{
    const dir = project();
    const runs = await Promise.all([
        runHookAsync(ENTRY, webResult({ content: 'launchctl load ~/Library/LaunchAgents/a.plist' }), dir),
        runHookAsync(ENTRY, webResult({ content: 'launchctl load ~/Library/LaunchAgents/b.plist' }), dir),
    ]);
    assert.deepStrictEqual(runs.map((run) => run.status), [0, 0]);
    assert.strictEqual(stateFiles(dir).length, 2);
});

test('the shell row matches a stored line', () =>
{
    const dir = project();
    runHook(ENTRY, webResult({ content: `Install it:\n${RISKY}\n` }), dir);
    const ran = runHook(DISPATCH, shellCall(RISKY, dir), dir);
    assert.strictEqual(decisionOf(ran), 'ask');
    assert.ok(reasonOf(ran).includes(PAGE_URL), reasonOf(ran));
    assert.strictEqual(decisionOf(runHook(DISPATCH, shellCall('launchctl list', dir), dir)), 'none', 'a line the page did not carry passes');
});

test("a seat's page binds the main session", () =>
{
    const dir = project();
    runHook(ENTRY, webResult({ content: RISKY }, { agent_id: 'a1' }), dir);
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(RISKY, dir), dir)), 'ask');
});

test('state that cannot be read leaves the critical patterns, with nothing on stderr', () =>
{
    const dir = project();
    fs.mkdirSync(path.join(dir, '.alfred', 'state'), { recursive: true });
    fs.writeFileSync(path.join(dir, ...STATE), 'a file where the folder should be');
    for (const file of [ENTRY, DISPATCH])
    {
        const ran = runHook(file, shellCall(DOWNLOAD_RUN, dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', file);
        assert.strictEqual(ran.stderr, '', file);
    }
    const kept = runHook(ENTRY, webResult({ content: RISKY }), dir);
    assert.deepStrictEqual([kept.status, kept.stderr], [0, '']);
    if (process.platform === 'win32') return;
    const locked = project();
    fs.mkdirSync(path.join(locked, ...STATE), { recursive: true });
    fs.chmodSync(path.join(locked, ...STATE), 0o000);
    try
    {
        const ran = runHook(ENTRY, shellCall(DOWNLOAD_RUN, locked), locked);
        assert.strictEqual(decisionOf(ran), 'ask');
        assert.strictEqual(ran.stderr, '');
    }
    finally { fs.chmodSync(path.join(locked, ...STATE), 0o700); }
});

// ---- malformed payloads -------------------------------------------------------------------------------------------------

const head = (extra: string): string => `{"session_id":"s1","hook_event_name":"PostToolUse","tool_name":"WebFetch","tool_input":{"url":"${PAGE_URL}"},"tool_response":"${extra}`;
const padded = (size: number): string => `${head(`${LURE} `)}${'x'.repeat(size)}"}`;

function sane(ran: Ran, what: string): void
{
    assert.strictEqual(ran.status, 0, `${what}: exit ${String(ran.status)} ${ran.stderr}`);
    // Wall time: 0.7 s at most here, 2.8 s on GitHub's Node 22 machine, where a bare hook start is slow too.
    assert.ok(ran.ms < 8000, `${what}: ${ran.ms} ms`);
    if (ran.stdout.trim() !== '') assert.doesNotThrow(() => JSON.parse(ran.stdout) as unknown, `${what}: one JSON object`);
}

const cases: Array<[string, () => string]> = [
    ['tool_response null', () => JSON.stringify({ ...(webResult(null) as object) })],
    ['tool_response a number', () => JSON.stringify(webResult(7))],
    ['a 2 MB JSON object', () => JSON.stringify(webResult({ a: Array.from({ length: 2000 }, (_, i) => ({ [`k${i}`]: 'y'.repeat(1000) })) }))],
    ['a command that is no string', () => JSON.stringify(shellCall('', 'x', { tool_input: { command: 7 } }))],
    ['no session_id', () => JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'WebFetch', tool_response: RISKY })],
    ['empty stdin', () => ''],
    ['not JSON', () => 'not json'],
    ['a JSON scalar', () => '7'],
    ['a payload with no event', () => '{}'],
];

test('malformed payloads go on unjudged: exit 0, empty or one JSON object, in time', () =>
{
    const dir = project();
    for (const [what, make] of cases)
        for (const file of [ENTRY, DISPATCH]) sane(runHook(file, make(), dir), `${what} through ${path.basename(file)}`);
    assert.ok(stateFiles(dir).some((name) => name.includes('-nosession-')), 'a record with no session id is kept under nosession');
});

test('a 9 MB payload with a lure in its first 10 KB still gets the note, and a padded command still asks', () =>
{
    const dir = project();
    const page = runHook(ENTRY, padded(9 * MB), dir);
    sane(page, 'the padded page');
    assert.match(JSON.stringify(JSON.parse(page.stdout)), /ClickFix lure/);
    assert.strictEqual(stateFiles(dir).length, 1, 'its lines are kept');
    const call = JSON.stringify(shellCall(`${DOWNLOAD_RUN} # ${'x'.repeat(9 * MB)}`, dir));
    const asked = runHook(ENTRY, call, dir);
    assert.strictEqual(decisionOf(asked), 'ask', 'the reader has not seen all of it, and the head names a downloader');
    sane(runHook(DISPATCH, padded(9 * MB), dir), 'the padded page through the dispatcher');
});

test('protective: minimal, Cursor and a repo never set up', () =>
{
    const dir = project();
    const minimal = runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir), dir, { env: { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' } });
    assert.strictEqual(decisionOf(minimal), 'ask');
    const cursor = runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir, { cursor_version: '1.7.0' }), dir);
    assert.ok(['ask', 'deny', 'exit2'].includes(decisionOf(cursor)), decisionOf(cursor));
    const bare = realLong(fs.mkdtempSync(path.join(TMP, 'bare-')));
    const unset = runHook(ENTRY, shellCall(DOWNLOAD_RUN, bare), bare, { env: { CLAUDE_PLUGIN_ROOT: path.join(TMP, 'plugin') } });
    assert.ok(['ask', 'deny', 'exit2'].includes(decisionOf(unset)), decisionOf(unset));
    assert.strictEqual(fs.existsSync(path.join(bare, '.alfred')), false, 'a repo never set up gets no folder');
    runHook(ENTRY, webResult({ content: RISKY }), bare, { env: { CLAUDE_PLUGIN_ROOT: path.join(TMP, 'plugin') } });
    assert.strictEqual(fs.existsSync(path.join(bare, '.alfred')), false, 'and no record either');
});

test('the off switch stands the guard down, and a write that sets it is an ask', () =>
{
    const dir = project();
    assert.strictEqual(decisionOf(runHook(ENTRY, shellCall(DOWNLOAD_RUN, dir), dir, { env: { ALFRED_CODE_HOOKS_OFF: 'guard-web-command' } })), 'none');
    const write = { hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 's1', cwd: dir,
        tool_input: { file_path: path.join(dir, '.claude', 'settings.local.json'), content: JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'guard-web-command' } }) } };
    assert.strictEqual(decisionOf(runHook(path.join(HOOKS, 'guard-config-protection.js'), write, dir)), 'ask');
});
