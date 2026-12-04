'use strict';
// The installer under the Node floor: every action (install, update and uninstall alike) prints the floor line and
// stops before it writes anything, so an install stays as it was, and the entry checks the floor before it requires
// any other module, since those modules become TypeScript a Node under the floor cannot load. The version is handed in
// through the `io` seam, or faked in a spawned entry by a preload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const { main } = require('./install/alfred-code.js');
const { nodeFloorLine } = require('./install/node-floor.js');
const { realLong } = require('./test-paths.mts');

const SUITE_TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'node-floor-')));
test.after(() => fs.rmSync(SUITE_TMP, { recursive: true, force: true }));

const UNDER_FLOOR = '26.13.0';

// A project holding one old file, and an account folder that does not exist yet: both are listed after the run.
function layout(name)
{
    const project = path.join(SUITE_TMP, name, 'project');
    const account = path.join(SUITE_TMP, name, 'account');
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\nscope: project\n');
    return { project, account, env: { HOME: path.join(SUITE_TMP, name, 'home'), CLAUDE_CONFIG_DIR: account } };
}

function listing(root)
{
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root, { recursive: true }).sort().map((entry) => `${entry}:${fs.statSync(path.join(root, entry)).isFile() ? fs.readFileSync(path.join(root, entry), 'utf8') : ''}`);
}

function run(argv, { project, env }, nodeVersion)
{
    let out = '';
    let err = '';
    const code = main(argv, env, { out: (s) => { out += s; }, err: (s) => { err += s; }, cwd: project, nodeVersion });
    return { code, out, err };
}

for (const argv of [['install'], ['update'], ['update', '--installed-only', '--print-plan'], ['install', '--scope', 'user'], ['uninstall'], ['not-an-action']])
    test(`'${argv.join(' ')}' under the floor prints the floor line, exits 1 and writes nothing`, () =>
    {
        const dirs = layout(`under-${argv.join('-')}`);
        const before = listing(path.dirname(dirs.project));
        const result = run(argv, dirs, UNDER_FLOOR);
        assert.equal(result.code, 1, result.out + result.err);
        assert.equal(result.err.trim(), nodeFloorLine(UNDER_FLOOR));
        assert.equal(result.out, '', 'no progress line is printed before the stop');
        assert.deepEqual(listing(path.dirname(dirs.project)), before, 'the project and the account folder are as they were');
        assert.ok(!fs.existsSync(dirs.account), 'no account folder is made');
    });

test('on the floor the run goes past it: the next refusal is the installer\'s own', () =>
{
    const dirs = layout('on-floor');
    const result = run(['install'], { project: dirs.project, env: {} }, '26.13.1');
    assert.equal(result.code, 1);
    assert.match(result.err, /no account directory/);
    assert.ok(!result.err.includes('needs Node 26.13.1'), result.err);
});

test('the running Node is read when no version is handed in', () =>
{
    const dirs = layout('real-node');
    const result = run(['install'], { project: dirs.project, env: {} });
    assert.ok(!result.err.includes('needs Node 26.13.1'), 'this suite runs on a Node on the floor');
    assert.match(result.err, /no account directory/);
});

test('an unparseable version goes on, as the floor check fails open', () =>
{
    const dirs = layout('garbage');
    const result = run(['install'], { project: dirs.project, env: {} }, 'not-a-version');
    assert.ok(!result.err.includes('needs Node 26.13.1'), result.err);
});

const INSTALLER = path.join(__dirname, 'install', 'alfred-code.js');
const PRELOAD = path.join(SUITE_TMP, 'floor-preload.js');
// Fakes the Node version and records every request the entry's modules make, written when the process exits.
fs.writeFileSync(PRELOAD, [
    "const Module = require('node:module');",
    "const { writeFileSync } = require('node:fs');",
    "const requests = [];",
    "const original = Module.prototype.require;",
    "Module.prototype.require = function (request) { requests.push(request); return original.apply(this, arguments); };",
    "if (process.env.FAKE_NODE) Object.defineProperty(process, 'versions', { value: { ...process.versions, node: process.env.FAKE_NODE } });",
    "process.on('exit', () => writeFileSync(process.env.REQUESTS_FILE, JSON.stringify(requests)));",
    '',
].join('\n'));

function spawnEntry(version, argv)
{
    const dirs = layout(`spawn-${version || 'real'}-${argv.join('-')}`);
    const requestsFile = path.join(SUITE_TMP, `requests-${version || 'real'}-${argv.join('-')}.json`);
    const env = { ...process.env, ...dirs.env, REQUESTS_FILE: requestsFile };
    if (version) env.FAKE_NODE = version; else delete env.FAKE_NODE;
    const r = spawnSync(process.execPath, ['--require', PRELOAD, INSTALLER, ...argv], { cwd: dirs.project, env, encoding: 'utf8' });
    return { r, requests: JSON.parse(fs.readFileSync(requestsFile, 'utf8')), dirs };
}

for (const argv of [['install'], ['update'], ['uninstall']])
    test(`the entry spawned as '${argv.join(' ')}' under the floor requires nothing but the floor module before it stops`, () =>
    {
        const { r, requests, dirs } = spawnEntry('22.12.0', argv);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.equal(r.stderr.trim(), nodeFloorLine('22.12.0'));
        assert.equal(r.stdout, '');
        assert.deepEqual(requests.filter((request) => !['./node-floor.js', './node-floor-constants.js', 'fs'].includes(request)), [], 'no other module is loaded');
        assert.ok(requests.includes('./node-floor.js'));
        assert.ok(!fs.existsSync(dirs.account), 'no account folder is made');
    });

test('the entry spawned on a Node on the floor loads past the floor module', () =>
{
    const { r, requests } = spawnEntry('', []);
    assert.ok(!r.stderr.includes('needs Node 26.13.1'), r.stderr);
    assert.ok(requests.includes('./args.mts'), 'the installer layers load');
});
