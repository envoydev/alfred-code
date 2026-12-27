// meta/probes/answer-source.mts against a fake `claude`: the fake writes one transcript row (from a file this test
// writes, since the probe hands its child an isolated environment) under its CLAUDE_CONFIG_DIR and its own environment
// to a fixed file, so the probe's reading, its exit codes and the child's isolation are checked with no Claude Code
// and no request.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

isolateHookSuite();

const PROBE = path.join(import.meta.dirname, '..', 'meta', 'probes', 'answer-source.mts');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-answer-source-'));
const runsDir = path.join(TMP, 'runs');
const envOut = path.join(TMP, 'env.json');
const rowIn = path.join(TMP, 'row.json');
const FAKE = path.join(TMP, 'fake-claude.js');
fs.writeFileSync(FAKE, [
    "'use strict';",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'const env = process.env;',
    "const dir = path.join(env.CLAUDE_CONFIG_DIR, 'projects', 'p');",
    'fs.mkdirSync(dir, { recursive: true });',
    `fs.writeFileSync(path.join(dir, 's.jsonl'), \`\${fs.readFileSync(${JSON.stringify(rowIn)}, 'utf8')}\\n\`);`,
    `fs.writeFileSync(${JSON.stringify(envOut)}, JSON.stringify(env));`,
    "process.stdout.write('{}\\n');",
].join('\n'));
let seq = 0;
const dir = () => path.join(runsDir, `r${seq++}`);
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

interface Decision
{
    source: string;
}
interface AnswerRow
{
    type: string;
    message: unknown;
    toolUseResult: { questions: unknown[]; answers: Record<string, string>; permissionDecision?: Decision };
    version: string;
    permissionDecision?: Decision;
}

const run = (row: unknown, extra: string[] = []) =>
{
    fs.writeFileSync(rowIn, JSON.stringify(row));
    return spawnSync(process.execPath, [PROBE, '--leg', 'hook', '--claude', FAKE, '--runs', dir(), ...extra],
        { encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: 'must-not-reach-the-child' } });
};
const answer = (pd: Decision | null): AnswerRow => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'x' }] },
    toolUseResult: { questions: [], answers: { 'Go on?': 'Go on (Recommended)' } }, version: '2.1.323', ...(pd ? { permissionDecision: pd } : {}) });

test('a hook-answered row reading hook passes', () =>
{
    const r = run(answer({ source: 'hook' }));
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^hook-answered: source=hook at=permissionDecision\.source claude=2\.1\.323$/m);
});
test('a hook-answered row opening user is the stop', () => assert.strictEqual(run(answer({ source: 'user_temporary' })).status, 1));
test('a row with no field reads none and passes', () =>
{
    const r = run(answer(null));
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /source=none at=-/);
});
test('no answer row is inconclusive', () => assert.strictEqual(run({ type: 'user', message: { role: 'user', content: 'hi' } }).status, 3));
test('the stand-in answers the first main request that holds the prompt with one ask, every other request with done', () =>
{
    const talker = path.join(TMP, 'talker.js');
    const heard = path.join(TMP, 'heard.json');
    const body = (tools: unknown[]) => JSON.stringify({ model: 'm', stream: true, tools, messages: [{ role: 'user', content: 'hi' }] });
    fs.writeFileSync(talker, [
        'const answers = [];',
        '(async () =>',
        '{',
        `    for (const body of ${JSON.stringify([body([]), body([{ name: 'Read' }]), body([{ name: 'Read' }])])})`,
        "        answers.push(await (await fetch(`${process.env.ANTHROPIC_BASE_URL}/v1/messages`, { method: 'POST', body })).text());",
        `    require('node:fs').writeFileSync(${JSON.stringify(heard)}, JSON.stringify(answers));`,
        '})();',
    ].join('\n'));
    const r = spawnSync(process.execPath, [PROBE, '--leg', 'hook', '--claude', talker, '--runs', dir()], { encoding: 'utf8' });
    assert.strictEqual(r.status, 3, 'the talker writes no transcript');
    const answers: string[] = JSON.parse(fs.readFileSync(heard, 'utf8'));
    assert.deepStrictEqual(answers.map((text) => text.includes('"name":"AskUserQuestion"')), [false, true, false]);
    assert.deepStrictEqual([...(answers[1] ?? '').matchAll(/^event: (.+)$/gm)].map((match) => match[1]),
        ['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    assert.match(answers[2] ?? '', /"text":"done"/);
});
test('nothing measured has a code of its own: a flag it does not know, a value it cannot use, a run folder it cannot make', () =>
{
    const probe = (...args: string[]) => spawnSync(process.execPath, [PROBE, '--claude', FAKE, ...args], { encoding: 'utf8' });
    for (const args of [['--leg', 'hok'], ['--lge', 'hook'], ['--leg', 'hook', '--runs'], ['--leg', 'hook', '--runs', FAKE],
        ['--leg', 'hook', '--runs', dir(), '--claude', path.join(TMP, 'no-such-program')]])
    {
        const r = probe(...args);
        assert.strictEqual(r.status, 4, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
        assert.match(r.stderr, /^answer-source: nothing measured - /m);
        assert.strictEqual(r.stdout, '', 'no verdict line');
    }
});
test('the child is isolated and unbilled', () =>
{
    run(answer({ source: 'hook' }));
    const e = JSON.parse(fs.readFileSync(envOut, 'utf8'));
    assert.strictEqual(e.ANTHROPIC_API_KEY, undefined);
    assert.match(e.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
    for (const k of ['CLAUDE_CONFIG_DIR', 'HOME', 'USERPROFILE']) assert.ok(e[k].startsWith(runsDir), k);
});
test('--leg hook never starts the picked leg', () => assert.doesNotMatch(run(answer({ source: 'hook' })).stdout, /^picked:/m));
test('the field found under toolUseResult is reported at that path', () =>
{
    const row = answer(null);
    row.toolUseResult.permissionDecision = { source: 'hook' };
    assert.match(run(row).stdout, /source=hook at=toolUseResult\.permissionDecision\.source/);
});
