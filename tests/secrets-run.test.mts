// secrets-run.js - the MCP server launcher (workspace layering release 2, T5, AC21): a server registered through it gets
// the workspace chain's values in its environment, stdout passes untouched (it is the protocol), stderr is masked.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as runtime from '../scripts/install/runtime.mts';
import { secretTree, type SecretFolder } from './secret-tree-fixture.mts';

const require = createRequire(import.meta.url);
type EnvVars = Record<string, string | undefined>;
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-run-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const ENV = (() =>
{
    const env: EnvVars = { ...process.env, CLAUDE_CONFIG_DIR: path.join(TMP, 'no-account') };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_|^CLAUDE_PROJECT_DIR$/.test(k)) delete env[k];
    env.ALFRED_CODE_WORKSPACE = '1';   // on by default since 3.0.0; pinned so a launch 0 in the caller's env cannot freeze it
    return env;
})();
// Every folder of a tree gets the runner with the engines it requires beside it, as an install copies them.
const withRunner = (dir: string): void =>
{
    fs.mkdirSync(path.join(dir, '.claude', 'hooks'), { recursive: true });
    for (const f of ['secrets-run.js', 'secret-chain.mts', 'layout.mts', 'workspace-file.mts', ...fs.readdirSync(HOOKS).filter((name) => /^(layout|workspace-file)-.+\.mts$/.test(name))]) ((from: string, to: string) => { fs.copyFileSync(from, to); const code = from.replace(/\.js$/, '-command.mts'); if (code !== from && fs.existsSync(code)) fs.copyFileSync(code, path.join(path.dirname(to), path.basename(code))); })(path.join(HOOKS, f), path.join(dir, '.claude', 'hooks', f));
};
const tree = (spec: Record<string, SecretFolder>): ((rel?: string) => string) => secretTree(TMP, spec, withRunner);
const VALUES = { kid: 'kid-a1', rootA: 'root-a', rootB: 'root-b' };
const three = (extra: { ws?: SecretFolder; api?: SecretFolder } = {}) => tree({
    'ws': { record: { children: ['api'] }, store: `A=${VALUES.rootA}\nB=${VALUES.rootB}\n`, ...extra.ws },
    'ws/api': { record: { parent: '..' }, store: `A=${VALUES.kid}\n`, ...extra.api },
});
// The test server: `presence K...` prints each key's type and length, `stderr K` writes the value to stderr, `bulk K`
// writes 200 KB of JSON-RPC lines with the value in one, `exit N` exits with N.
const SERVER = path.join(TMP, 'server.js');
fs.writeFileSync(SERVER, [
    "'use strict';",
    'const [how, ...rest] = process.argv.slice(2);',
    "if (how === 'presence') for (const k of rest) { const v = process.env[k]; console.log(`${k} ${typeof v} ${v === undefined ? '-' : v.length}`); }",
    "if (how === 'stderr') console.error(`the value is ${process.env[rest[0]]}`);",
    "if (how === 'bulk') { const lines = []; for (let i = 0; i < 2000; i++) lines.push(JSON.stringify({ jsonrpc: '2.0', id: i, result: { pad: 'x'.repeat(80), v: i === 1000 ? process.env[rest[0]] : null } })); process.stdout.write(lines.join('\\n') + '\\n'); }",
    "if (how === 'exit') process.exit(Number(rest[0]));",
    '',
].join('\n'));
const runner = (proj: string) => path.join(proj, '.claude', 'hooks', 'secrets-run.js');
const launch = (proj: string, cwd: string, args: string[], env: EnvVars = {}) => spawnSync(process.execPath, [runner(proj), '--', process.execPath, SERVER, ...args], { cwd, env: { ...ENV, ...env }, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const filesUnder = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('the server gets the chain\'s keys, presence printed, no value (AC21)', () =>
{
    const at = three();
    const r = launch(at('ws/api'), at('ws/api'), ['presence', 'A', 'B']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.replace(/\r/g, ''), `A string ${VALUES.kid.length}\nB string ${VALUES.rootB.length}\n`);
    assert.match(r.stderr, /^# secrets-run: /m);
    assert.match(r.stderr, /\bA\b/);
    assert.match(r.stderr, /\bB\b/);
    for (const value of Object.values(VALUES))
    {
        assert.ok(!r.stdout.includes(value) && !r.stderr.includes(value), `${value} printed`);
        for (const f of filesUnder(at())) if (path.basename(f) !== '.secrets') assert.ok(!fs.readFileSync(f, 'utf8').includes(value), `${value} written into ${f}`);
    }
});

test('a value the server writes to stderr arrives as <KEY>', () =>
{
    const at = three();
    const r = launch(at('ws/api'), at('ws/api'), ['stderr', 'B']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /the value is <B>/);
    assert.ok(!r.stderr.includes(VALUES.rootB), r.stderr);
});

test('stdout passes byte for byte - it is the protocol (R4)', () =>
{
    const at = three();
    const r = launch(at('ws/api'), at('ws/api'), ['bulk', 'A']);
    assert.strictEqual(r.status, 0, r.stderr);
    const lines = [];
    for (let i = 0; i < 2000; i++) lines.push(JSON.stringify({ jsonrpc: '2.0', id: i, result: { pad: 'x'.repeat(80), v: i === 1000 ? VALUES.kid : null } }));
    const want = lines.join('\n') + '\n';
    assert.ok(want.length > 200 * 1024);
    assert.strictEqual(r.stdout, want);
});

test('cwd in a workspace descendant reads the descendant\'s nearest value', () =>
{
    const at = three();
    const r = launch(at('ws'), at('ws/api'), ['presence', 'A', 'B']);
    assert.strictEqual(r.stdout.replace(/\r/g, ''), `A string ${VALUES.kid.length}\nB string ${VALUES.rootB.length}\n`, r.stderr);
});

test('cwd in an unrelated folder passes no chain value and says so in one stderr line', () =>
{
    const at = three();
    const other = tree({ 'elsewhere': { store: 'A=other-a1\n' } });
    const r = launch(at('ws'), other('elsewhere'), ['presence', 'A', 'B']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.replace(/\r/g, ''), 'A undefined -\nB undefined -\n');
    const lines = r.stderr.split(/\r?\n/).filter((l) => l.startsWith('# secrets-run: '));
    assert.strictEqual(lines.length, 1, r.stderr);
    assert.match(lines[0] ?? '', /no chain value/);
    const sibling = launch(at('ws/api'), at('ws'), ['presence', 'A']);
    assert.strictEqual(sibling.stdout.replace(/\r/g, ''), 'A undefined -\n', 'a parent is no descendant of the child\'s runner');
});

test('the kill switch passes only the cwd project\'s own store', () =>
{
    const env = three();
    assert.strictEqual(launch(env('ws/api'), env('ws/api'), ['presence', 'A', 'B'], { ALFRED_CODE_WORKSPACE: '0' }).stdout.replace(/\r/g, ''), `A string ${VALUES.kid.length}\nB undefined -\n`);
    const set = three({ api: { local: JSON.stringify({ env: { ALFRED_CODE_WORKSPACE: '0' } }) } });
    assert.strictEqual(launch(set('ws/api'), set('ws/api'), ['presence', 'A', 'B']).stdout.replace(/\r/g, ''), `A string ${VALUES.kid.length}\nB undefined -\n`, 'the settings switch too');
    assert.strictEqual(launch(set('ws'), set('ws/api'), ['presence', 'A']).stdout.replace(/\r/g, ''), 'A undefined -\n', 'with the chain off a descendant is not proved');
});

test('the exit code is the command\'s; a missing command exits 1 with one line', () =>
{
    const at = three();
    assert.strictEqual(launch(at('ws/api'), at('ws/api'), ['exit', '7']).status, 7);
    const missing = spawnSync(process.execPath, [runner(at('ws/api')), '--', 'no-such-command-xyz-91'], { cwd: at('ws/api'), env: ENV, encoding: 'utf8' });
    assert.strictEqual(missing.status, 1);
    assert.match(missing.stderr, /^# secrets-run: could not start no-such-command-xyz-91/m);
    const bare = spawnSync(process.execPath, [runner(at('ws/api')), '--'], { cwd: at('ws/api'), env: ENV, encoding: 'utf8' });
    assert.notStrictEqual(bare.status, 0);
    assert.match(bare.stderr, /^# secrets-run: usage:/m);
});

test('on win32 the command line is runtime.mts commandPlan\'s', () =>
{
    const run = require('../stack/hooks/secrets-run-command.mts') as typeof import('../stack/hooks/secrets-run-command.mts');
    const binaries: [string, string][] = [['tool', 'C:\\bin\\tool.exe'], ['shim', 'C:\\bin\\shim.cmd']];
    for (const [bin, full] of binaries)
        for (const argv of [['--stdio'], ['{"k":"a&b"}'], ['%PATH%', 'x y'], ['a\nb'], []])
        {
            const seams: { platform: NodeJS.Platform; resolve: () => string } = { platform: 'win32', resolve: () => full };
            const opts = { env: { ComSpec: 'C:\\Windows\\system32\\cmd.exe' } };
            assert.deepStrictEqual(run.commandPlan(bin, argv, opts, seams), runtime.commandPlan(bin, argv, opts, seams), `${bin} ${JSON.stringify(argv)}`);
        }
    assert.ok(run.commandPlan('shim', ['a\nb'], {}, { platform: 'win32', resolve: () => 'C:\\bin\\shim.cmd' }).why, 'a line break is refused');
    assert.deepStrictEqual(run.commandPlan('node', ['x'], {}, { platform: 'darwin' }), { cmd: 'node', args: ['x'], opts: { windowsHide: true } });
    const lookups: [string, string][] = [['tool', 'C:\\a;C:\\b'], ['C:\\b\\tool.cmd', '']];
    for (const [cmd, pathEnv] of lookups)
    {
        const isFile = (p: string) => p === 'C:\\b\\tool.cmd';
        assert.strictEqual(run.resolveWin(cmd, { PATH: pathEnv }, isFile), runtime.resolveWin(cmd, { PATH: pathEnv }, isFile));
    }
});

test('a command file that is missing, empty or without the command fails the run, and a whole one runs it', () =>
{
    const shapes: [string, string | null][] = [['missing', null], ['empty', ''], ['blank lines and a comment', '\n// cut\n'], ['no export', 'const half = 1;\n'], ['another export', 'export const half = 1;\n']];
    for (const [how, text] of shapes)
    {
        const at = three();
        const command = path.join(path.dirname(runner(at('ws/api'))), 'secrets-run-command.mts');
        if (text === null) fs.rmSync(command); else fs.writeFileSync(command, text);
        const r = launch(at('ws/api'), at('ws/api'), ['presence', 'A']);
        assert.strictEqual(r.status, 1, `${how}: exit ${r.status} ${r.stderr}`);
        assert.strictEqual(r.stdout, '', how);
        assert.match(r.stderr, /secrets-run-command\.mts/, how);
    }
    const at = three();
    assert.strictEqual(launch(at('ws/api'), at('ws/api'), ['exit', '0']).status, 0);
});
