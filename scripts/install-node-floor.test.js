'use strict';
// The installer under the Node floor: install (init) and update print the floor line and stop before they write
// anything, so an old install stays as it was. The version is handed in through the `io` seam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { main } = require('./install/alfred-code.js');
const { nodeFloorLine } = require('./install/node-floor.js');
const { realLong } = require('./test-paths.js');

const SUITE_TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'node-floor-')));
test.after(() => fs.rmSync(SUITE_TMP, { recursive: true, force: true }));

const UNDER_FLOOR = '22.17.9';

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

for (const argv of [['install'], ['update'], ['update', '--installed-only', '--print-plan'], ['install', '--scope', 'user']])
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
    const result = run(['install'], { project: dirs.project, env: {} }, '22.18.0');
    assert.equal(result.code, 1);
    assert.match(result.err, /no account directory/);
    assert.ok(!result.err.includes('needs Node 22.18'), result.err);
});

test('the running Node is read when no version is handed in', () =>
{
    const dirs = layout('real-node');
    const result = run(['install'], { project: dirs.project, env: {} });
    assert.ok(!result.err.includes('needs Node 22.18'), 'this suite runs on a Node on the floor');
    assert.match(result.err, /no account directory/);
});

test('uninstall is not refused under the floor: a user on an old Node can still take the install out', () =>
{
    const dirs = layout('uninstall');
    const result = run(['uninstall'], { project: dirs.project, env: {} }, UNDER_FLOOR);
    assert.ok(!result.err.includes('needs Node 22.18'), result.err);
});

test('an unparseable version goes on, as the floor check fails open', () =>
{
    const dirs = layout('garbage');
    const result = run(['install'], { project: dirs.project, env: {} }, 'not-a-version');
    assert.ok(!result.err.includes('needs Node 22.18'), result.err);
});
