// meta/probes/hook-delivery.mts is never installed, but it is what re-measures host behaviour on a new Claude Code
// release: these tests run it against a fake `claude` (a .js the probe starts through node), so the suite notices it
// breaking. No real session, no request past 127.0.0.1.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

interface Seen
{
    url: string;
    apiKeySet: boolean;
    bearer: string | undefined;
    home: string;
    config: string;
    argv: string[];
    calls: string[];
}

// A looked-up item that must be there: the test fails at the lookup, never on a value read from nothing.
function present<T>(value: T | undefined, what = 'the item'): T
{
    assert.ok(value !== undefined, `${what} exists`);
    return value;
}

const PROBE = path.join(import.meta.dirname, '..', 'meta', 'probes', 'hook-delivery.mts');

// A fake binary: posts one main request holding MARK-A, then leaves its env and argv where the test reads them.
const FAKE = `'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const env = process.env;
const url = new URL('/v1/messages', env.ANTHROPIC_BASE_URL);
// one request per first message: the session's own, then (a file named second-actor in the project) a subagent's
const firsts = ['MARK-A', ...(fs.existsSync(path.join(process.cwd(), 'second-actor')) ? ['SUBAGENT-TURN: say hi'] : [])];
const calls = [];
function post()
{
    const first = firsts.shift();
    const body = JSON.stringify({ model: 'fake', stream: false, tools: [{ name: 'Read' }], messages: [{ role: 'user', content: first }] });
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) =>
    {
        let raw = '';
        res.on('data', (d) => { raw += d; }).on('end', () =>
        {
            const block = JSON.parse(raw).content[0];
            calls.push(block.type === 'tool_use' ? block.name + ':' + block.input.file_path : 'text');
            if (firsts.length) return post();
            fs.writeFileSync(path.join(process.cwd(), 'fake-' + Date.now() + '-' + process.pid + '.json'), JSON.stringify({
                url: env.ANTHROPIC_BASE_URL, apiKeySet: env.ANTHROPIC_API_KEY !== undefined, bearer: env.ANTHROPIC_AUTH_TOKEN,
                home: env.HOME, config: env.CLAUDE_CONFIG_DIR, argv: process.argv.slice(2), calls,
            }));
            return process.exit(0);
        });
    });
    req.end(body);
}
post();
`;

function setup()
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-hook-delivery-'));
    const project = path.join(root, 'project');
    const runs = path.join(root, 'runs');
    fs.mkdirSync(project);
    const fake = path.join(root, 'fake.js');
    fs.writeFileSync(fake, FAKE);
    const run = (label: string, ...flags: string[]) => spawnSync(process.execPath, [PROBE, project, label, '--claude', fake, '--runs', runs, ...flags, '--', 'MARK-A', 'MARK-B'],
        { encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: 'set-by-the-test' } });
    // what the fake saw, oldest first
    const saw = (): Seen[] => fs.readdirSync(project).filter((n) => n.startsWith('fake-')).sort().map((n) => JSON.parse(fs.readFileSync(path.join(project, n), 'utf8')));
    return { root, project, runs, run, saw, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('hook-delivery probe: records a request and reports each mark', () =>
{
    const s = setup();
    try
    {
        const r = s.run('canary');
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(r.stdout, /^MARK-A: main-1$/m);
        assert.match(r.stdout, /^MARK-B: absent$/m);
        assert.match(r.stdout, /^requests=1 main=1 exit=0$/m);
        assert.ok(fs.existsSync(path.join(s.runs, 'canary', 'requests', 'main-1.json')));
    }
    finally { s.done(); }
});

test('hook-delivery probe: the child env holds the stand-in URL, a dummy bearer and no API key', () =>
{
    const s = setup();
    try
    {
        assert.strictEqual(s.run('canary').status, 0);
        const seen = present(s.saw()[0], 'the first request record');
        assert.match(seen.url, /^http:\/\/127\.0\.0\.1:\d+$/);
        assert.strictEqual(seen.apiKeySet, false, 'the caller\'s key is not handed on');
        assert.strictEqual(seen.bearer, 'stand-in-local-only');
        assert.ok(seen.home.startsWith(s.runs + path.sep), seen.home);
        assert.ok(seen.config.startsWith(s.runs + path.sep), seen.config);
    }
    finally { s.done(); }
});

test('hook-delivery probe: --state reuses the first run\'s home and config dir', () =>
{
    const s = setup();
    try
    {
        assert.strictEqual(s.run('canary').status, 0);
        assert.strictEqual(s.run('resume', '--state', path.join(s.runs, 'canary')).status, 0);
        const first = present(s.saw()[0], 'the first request record');
        const second = present(s.saw()[1], 'the second request record');
        assert.strictEqual(second.home, first.home);
        assert.strictEqual(second.config, first.config);
        assert.ok(fs.existsSync(path.join(s.runs, 'resume', 'requests', 'main-1.json')), 'the second run keeps its own requests');
    }
    finally { s.done(); }
});

test('hook-delivery probe: --ask builds a plugin folder and passes --plugin-dir', () =>
{
    const s = setup();
    try
    {
        assert.strictEqual(s.run('ask', '--ask', '.alfred/stack/rules').status, 0);
        const { argv } = present(s.saw()[0], 'the first request record');
        const dir = present(argv[argv.indexOf('--plugin-dir') + 1], 'the plugin folder argument');
        assert.ok(argv.includes('--plugin-dir') && dir.startsWith(path.join(s.runs, 'ask') + path.sep), argv.join(' '));
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name, 'probe-ask');
        const rows = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8')).hooks.PreToolUse;
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].matcher, 'Write|Edit');
        assert.match(rows[0].hooks[0].command, /\.alfred\/stack\/rules/);
    }
    finally { s.done(); }
});

test('hook-delivery probe: an existing run folder is refused', () =>
{
    const s = setup();
    try
    {
        assert.strictEqual(s.run('canary').status, 0);
        const kept = path.join(s.runs, 'canary', 'requests', 'main-1.json');
        const before = fs.readFileSync(kept);
        const r = s.run('canary');
        assert.strictEqual(r.status, 2);
        assert.match(r.stderr, /run folder exists: canary/);
        assert.ok(fs.readFileSync(kept).equals(before), 'the first run is untouched');
        assert.strictEqual(s.saw().length, 1, 'and no second session started');
    }
    finally { s.done(); }
});

test('hook-delivery probe: a streamed request gets the step as the events of a streamed answer', () =>
{
    const s = setup();
    try
    {
        const talker = path.join(s.root, 'talker.js');
        const heard = path.join(s.root, 'heard.txt');
        const body = JSON.stringify({ model: 'm', stream: true, tools: [{ name: 'Read' }], messages: [{ role: 'user', content: 'hi' }] });
        fs.writeFileSync(talker, `fetch(\`\${process.env.ANTHROPIC_BASE_URL}/v1/messages\`, { method: 'POST', body: ${JSON.stringify(body)} }).then((res) => res.text()).then((text) => require('node:fs').writeFileSync(${JSON.stringify(heard)}, text));`);
        assert.strictEqual(s.run('streamed', '--claude', talker, '--read', 'a.md').status, 0);
        const text = fs.readFileSync(heard, 'utf8');
        assert.deepStrictEqual([...text.matchAll(/^event: (.+)$/gm)].map((match) => match[1]),
            ['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
        assert.match(text, /"type":"tool_use".*"name":"Read"/);
        assert.match(text, /"stop_reason":"tool_use"/);
    }
    finally { s.done(); }
});

test('hook-delivery probe: a command line it cannot use exits 2 before any folder is made, so the label is not used up', () =>
{
    const s = setup();
    try
    {
        const list = path.join(s.root, 'list.json');
        fs.writeFileSync(list, '[]');
        const flags = [['--inject-size', '5'], ['--inject-size', 'many'], ['--usage', 'x'], ['--step', '{bad'], ['--step', '{"input":{}}'], ['--settings', path.join(s.root, 'none.json')], ['--settings', list],
            ['--no-such-flag'], ['--read']];
        for (const bad of flags)
        {
            const r = s.run('label', ...bad);
            assert.strictEqual(r.status, 2, `${bad.join(' ')}: ${r.stdout}${r.stderr}`);
            assert.ok(!fs.existsSync(path.join(s.runs, 'label')), `${bad.join(' ')} made no run folder`);
        }
        const gone = spawnSync(process.execPath, [PROBE, path.join(s.root, 'gone'), 'label', '--runs', s.runs, '--claude', path.join(s.root, 'fake.js')], { encoding: 'utf8' });
        assert.strictEqual(gone.status, 2, gone.stdout + gone.stderr);
        assert.match(gone.stderr, /^no such folder: /);
        assert.ok(!fs.existsSync(path.join(s.runs, 'label')), 'a wrong project folder made no run folder');
        const none = spawnSync(process.execPath, [PROBE], { encoding: 'utf8' });
        assert.strictEqual(none.status, 2);
        assert.match(none.stderr, /^usage: node hook-delivery\.mts/);
    }
    finally { s.done(); }
});

test('hook-delivery probe: --inject-size pads the session text to n characters', () =>
{
    const s = setup();
    try
    {
        assert.strictEqual(s.run('cap', '--inject', '--inject-size', '9999').status, 0);
        const text = fs.readFileSync(path.join(s.runs, 'cap', 'inject.txt'), 'utf8');
        assert.strictEqual(text.length, 9999);
        assert.ok(text.endsWith('SESSION-INJECT-MARK'));
        const rows = JSON.parse(fs.readFileSync(path.join(s.runs, 'cap', 'hooks.json'), 'utf8')).hooks.SessionStart;
        assert.ok(rows.some((row: { hooks: [{ command: string }] }) => row.hooks[0].command.includes('inject.txt')), 'the session hook reads that file');
    }
    finally { s.done(); }
});

// A dispatched agent runs beside its parent (an async launch, 2.1.322), so its requests interleave with the parent's:
// a step marked `sub` waits for a subagent's request, and the others go to the session's own.
test('hook-delivery probe: a step marked sub is given to the subagent\'s request, the others to the session\'s', () =>
{
    const s = setup();
    try
    {
        fs.writeFileSync(path.join(s.project, 'second-actor'), '');
        const r = s.run('actors', '--step', JSON.stringify({ name: 'Read', input: { file_path: 'for-the-subagent' }, sub: true }), '--read', 'for-the-session');
        assert.strictEqual(r.status, 0, r.stderr);
        assert.deepStrictEqual(present(s.saw()[0], 'the first request record').calls, ['Read:for-the-session', 'Read:for-the-subagent']);
        assert.match(r.stdout, /^requests=2 main=2 exit=0$/m);
        assert.strictEqual(fs.readFileSync(path.join(s.runs, 'actors', 'requests', 'order.txt'), 'utf8'), 'main-1 session\nmain-2 subagent\n');
    }
    finally { s.done(); }
});
