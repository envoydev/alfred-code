// The sandbox is hermetic by default. Until 2.0.0 the seed's pin lookups asked npm (`npm view <pkg>
// version`) and PyPI (curl) for a version on every run, and a sandbox that left those two to the
// machine's own tools sent every installer test to registry.npmjs.org and pypi.org; since R35 the seed
// asks neither, and since 2.10.1 it makes no outward package call at all - the browser download left with the server.
// The proof is a PATH-level sentinel: recording stubs placed on the PATH the sandbox inherits, BEHIND
// its own bin - a call that gets past the sandbox's stubs lands in the sentinel's record instead of
// on the network.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CLAUDE_STUB, layStubs, seedRun, POSIX_ONLY } from '../scripts/seed-sandbox.mts';

const SELECTION = 'skill markdown-style\nrule markdown-docs\n';

// Runs `fn` with a recording npm and curl first on process.env.PATH (which the sandbox appends after
// its own bin), and returns what reached them.
function withSentinel<Result>(fn: () => Result): { result: Result; reached: string[] }
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-sentinel-'));
    const record = path.join(dir, 'reached.log');
    for (const tool of ['npm', 'curl', 'npx'])
        fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\nprintf '${tool} %s\\n' "$*" >> '${record}'\nexit 1\n`, { mode: 0o755 });
    const saved = process.env.PATH;
    process.env.PATH = dir + path.delimiter + saved;
    try
    {
        const result = fn();
        const reached = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split('\n').filter(Boolean) : [];
        return { result, reached };
    }
    finally
    {
        process.env.PATH = saved;
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('sandbox: a run with no stubs of its own reaches neither npm nor curl on the machine', POSIX_ONLY, () =>
{
    for (const action of ['install', 'update'])
    {
        const { reached } = withSentinel(() => seedRun(action, SELECTION));
        assert.deepStrictEqual(reached, [], `${action}: a registry lookup got past the sandbox - it would have gone to the network`);
    }
});

// An old selection naming the browser and the old engine flag: until 2.10.1 the seed downloaded the engine through npx.
// Now nothing reaches a package tool - and a call the test itself makes does reach the sentinel, so an empty record is
// the seed's silence, not a sentinel that sees nothing.
const PW_SELECTION = `${SELECTION}mcp browser\n`;
const PW_ARGS = ['--playwright-browsers', 'firefox'];

test('sandbox: with the sandbox stubs removed, the seed reaches no package tool - not even for an old browser pick', POSIX_ONLY, () =>
{
    const prepare = (repo: string): void => { for (const t of ['npm', 'curl', 'npx']) fs.rmSync(path.join(path.dirname(repo), 'bin', t), { force: true }); };
    const { reached } = withSentinel(() =>
    {
        seedRun('install', PW_SELECTION, { args: PW_ARGS, prepare });
        spawnSync('npx', ['sentinel-check'], { env: process.env, stdio: 'ignore' });
    });
    assert.deepStrictEqual(reached, ['npx sentinel-check'], `the seed called a package tool: ${JSON.stringify(reached)}`);
});

test('sandbox: a test that needs a working tool still passes its own stub over the default', POSIX_ONLY, () =>
{
    const { result, reached } = withSentinel(() => seedRun('install', SELECTION, {
        tools: { claude: 'printf \'%s\\n\' "$*" >> "$HOME/own-claude.log"; if [ "$1" = plugin ] && [ "$2" = list ]; then echo "[]"; fi; exit 0' },
        inspect: (repo) =>
        {
            const log = path.join(path.dirname(repo), 'own-claude.log');
            return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
        },
    }));
    assert.ok(result.result.some((l) => l.startsWith('plugin list')), `the test's own claude stub answered the listing: ${JSON.stringify(result.result)}`);
    assert.deepStrictEqual(reached, [], 'nothing got past the sandbox');
});

// B58-SS-8 (audit 2026-12-04): node's own folder can hold a global `claude`, which would run under the throwaway HOME with
// no `security` stub, so a case that removes a tool reaches node through the sandbox's own folder.
test('sandbox: a case with a removed tool reaches node through its own folder, never node\'s install folder', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SELECTION, {
        tools: { npm: null, claude: 'printf \'%s\\n\' "$PATH" >> "$HOME/path.log"; if [ "$1" = plugin ] && [ "$2" = list ]; then echo "[]"; fi; exit 0' },
        inspect: (repo) => fs.readFileSync(path.join(path.dirname(repo), 'path.log'), 'utf8').split('\n').filter(Boolean),
    });
    assert.ok(result.length > 0, 'the stub claude ran');
    for (const line of result) assert.ok(!line.split(path.delimiter).includes(path.dirname(process.execPath)), line);
});

// The Windows form of the stubs, laid as win32 lays them and run here through node: no shell, so the same on every OS.
test('sandbox: the Windows stubs are a .cmd shim over a Node script that records, lists and answers no', () =>
{
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-win-stubs-'));
    try
    {
        layStubs(bin, false, { npm: null }, true);
        assert.deepStrictEqual(fs.readdirSync(bin).sort(), ['claude-stub.js', 'claude.cmd', 'curl.cmd', 'npx.cmd', 'uvx.cmd']);
        assert.strictEqual(fs.readFileSync(path.join(bin, 'claude-stub.js'), 'utf8'), CLAUDE_STUB);
        assert.strictEqual(fs.readFileSync(path.join(bin, 'claude.cmd'), 'utf8'), `@echo off\r\n"${process.execPath}" "${path.join(bin, 'claude-stub.js')}" %*\r\n`);
        assert.strictEqual(fs.readFileSync(path.join(bin, 'curl.cmd'), 'utf8'), '@exit /b 1\r\n');
        const log = path.join(bin, 'calls.log');
        const plugins = path.join(bin, 'plugins.json');
        fs.writeFileSync(plugins, '[{"id":"x"}]');
        const env = { ...process.env, CLAUDE_STUB_LOG: log, CLAUDE_STUB_PLUGINS: plugins };
        const run = (...args: string[]) => spawnSync(process.execPath, [path.join(bin, 'claude-stub.js'), ...args], { env, encoding: 'utf8' });
        const listed = run('plugin', 'list', '--json');
        assert.deepStrictEqual([listed.status, listed.stdout], [0, '[{"id":"x"}]']);
        assert.strictEqual(run('plugin', 'install', 'a@b').status, 0);
        assert.strictEqual(run('mcp', 'get', 'x').status, 0, 'no account stub: mcp answers 0 as the sh stub does');
        assert.deepStrictEqual(fs.readFileSync(log, 'utf8').split('\n').filter(Boolean), ['plugin list --json', 'plugin install a@b', 'mcp get x']);
    }
    finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test('sandbox: the Windows claude stub hands mcp to the account stub and returns its exit code', () =>
{
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-win-account-'));
    try
    {
        layStubs(bin, true, {}, true);
        const env = { ...process.env, CLAUDE_STUB_LOG: path.join(bin, 'calls.log'), CLAUDE_STUB_PLUGINS: path.join(bin, 'none.json'), CLAUDE_CONFIG_DIR: path.join(bin, 'acct') };
        const run = (...args: string[]) => spawnSync(process.execPath, [path.join(bin, 'claude-stub.js'), ...args], { cwd: bin, env, encoding: 'utf8' });
        assert.strictEqual(run('mcp', 'get', 'x').status, 1, 'a name the account does not hold exits 1');
        assert.strictEqual(run('mcp', 'add', '--scope', 'user', 'x', '--', 'node').status, 0);
        assert.match(run('mcp', 'get', 'x').stdout, /^x:\n {2}Type: stdio\n {2}Command: node/);
    }
    finally { fs.rmSync(bin, { recursive: true, force: true }); }
});
