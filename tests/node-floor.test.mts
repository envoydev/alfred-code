// scripts/install/node-floor.js: the Node floor that lets an install load the stack's TypeScript, and the line that
// names it. Values in, a line or null out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodeFloor from '../scripts/install/node-floor.js';

const { NODE_FLOOR_RANGE, NODE_FLOOR_INLINE, nodeFloorLine, exitUnderFloor } = nodeFloor;

const PATH_OF_OLD = '/opt/old/bin/node';
const lineFor = (version: string, execPath = PATH_OF_OLD) => `!! alfred-code needs Node 22.18 or newer (23.6 or newer in the 23 line) to load its TypeScript; this is Node ${version} at ${execPath}. The PATH or the nvm current link may have moved to another Node. Tool calls stay blocked until this is fixed: in your own terminal, check node --version, then run nvm use 26 or install Node 26, then try again or restart Claude Code.`;
const lineOf = (version: unknown) => nodeFloorLine(version, PATH_OF_OLD);

// The boundaries of the rule, held for the function, the inline text and one real entry.
const REFUSED = ['20.19.0', '22.17.1', '23.0.0', '23.5.0'];
const SERVED = ['22.18.0', '22.24.0', '23.6.0', '24.0.0', '25.0.0', '26.0.0', '26.13.1', '27.0.0'];

test('the floor range is the one package.json carries', () =>
{
    assert.equal(NODE_FLOOR_RANGE, '^22.18.0 || >=23.6.0');
    assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node, NODE_FLOOR_RANGE);
});

for (const version of REFUSED)
    test(`${version} is under the floor`, () => assert.equal(lineOf(version), lineFor(version)));

for (const version of SERVED)
    test(`${version} serves`, () => assert.equal(lineOf(version), null));

test('the older lines are under the floor, and later majors serve', () =>
{
    for (const version of ['21.7.3', '20.1.0', '18.0.0', '12.0.0', '22.0.0', '22.17.99'])
        assert.equal(lineOf(version), lineFor(version), version);
    for (const version of ['22.99.0', '23.99.0', '24.3.0', '28.0.0', '100.0.0'])
        assert.equal(lineOf(version), null, version);
});

test('the line names the Node that ran: the running path unless one is handed in', () =>
{
    assert.equal(lineOf('20.1.0'), lineFor('20.1.0'));
    assert.equal(nodeFloorLine('20.1.0'), lineFor('20.1.0', process.execPath));
});

test('a v prefix is read, and the line names the version without it', () =>
{
    assert.equal(lineOf('v22.12.0'), lineFor('22.12.0'));
    assert.equal(lineOf('v22.18.0'), null);
    assert.equal(lineOf('v23.5.0'), lineFor('23.5.0'));
});

test('a prerelease or build suffix is read by its numbers', () =>
{
    assert.equal(lineOf('22.18.0-nightly'), null);
    assert.equal(lineOf('26.0.0-nightly'), null);
    assert.equal(lineOf('22.17.0-nightly'), lineFor('22.17.0'));
    assert.equal(lineOf('22.12.0+build'), lineFor('22.12.0'));
});

test('an unparseable version fails open', () =>
{
    for (const garbage of ['', 'garbage', '22', '22.x.1', 'v', '1.2', null, undefined, 22, {}])
        assert.equal(lineOf(garbage), null, String(garbage));
});

test('exitUnderFloor writes the line and exits 1 under the floor, and does nothing on it', () =>
{
    const calls: [string, string | number][] = [];
    const seams = { writeStderr: (text: string) => { calls.push(['write', text]); }, exit: (code: number) => { calls.push(['exit', code]); } };
    exitUnderFloor('22.17.1', seams);
    assert.deepEqual(calls, [['write', `${lineFor('22.17.1', process.execPath)}\n`], ['exit', 1]]);
    calls.length = 0;
    exitUnderFloor('22.18.0', seams);
    exitUnderFloor('not-a-version', seams);
    assert.deepEqual(calls, []);
});

// The pinned inline copy that an entry an install copies carries, since it cannot require scripts/install/node-floor.js.
function runInline(version: string): { out: [number, string][]; exitCode: number | null }
{
    const out: [number, string][] = [];
    let exitCode: number | null = null;
    const fakeProcess = { versions: { node: version }, execPath: PATH_OF_OLD, exit: (code: number) => { exitCode = code; } };
    const fakeRequire = () => ({ writeSync: (fd: number, text: string) => out.push([fd, text]) });
    new Function('process', 'require', NODE_FLOOR_INLINE)(fakeProcess, fakeRequire);
    return { out, exitCode };
}

test('the inline snippet refuses and serves at the boundaries', () =>
{
    for (const version of REFUSED) assert.deepEqual(runInline(version), { out: [[2, `${lineFor(version)}\n`]], exitCode: 1 }, version);
    for (const version of [...SERVED, '22.18.0-nightly', '']) assert.deepEqual(runInline(version), { out: [], exitCode: null }, version);
});

test('the inline snippet prints the same line as nodeFloorLine to stderr and exits 1, for every version around the floor', () =>
{
    for (let major = 12; major <= 30; major += 1)
        for (let minor = 0; minor <= 30; minor += 1)
            for (const patch of [0, 1, 3])
        {
            const version = `${major}.${minor}.${patch}`;
            const { out, exitCode } = runInline(version);
            const expected = lineOf(version);
            if (expected === null) assert.deepEqual([out, exitCode], [[], null], version);
            else assert.deepEqual([out, exitCode], [[[2, `${expected}\n`]], 1], version);
        }
});

// One real entry an install copies, run with the version faked by a preload.
test('a real entry refuses and serves at the boundaries', (t) =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), 'node-entry-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const preload = path.join(root, 'version.cjs');
    writeFileSync(preload, "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: process.env.FAKE_NODE_VERSION } });\n");
    const entry = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-data-class.js');
    const run = (version: string) => spawnSync(process.execPath, ['--require', preload, entry], {
        input: '{"hook_event_name":"PreToolUse"}', encoding: 'utf8',
        env: { ...process.env, FAKE_NODE_VERSION: version, HOME: root, USERPROFILE: root, CLAUDE_CONFIG_DIR: root, CLAUDE_PROJECT_DIR: root },
    });
    for (const version of REFUSED)
    {
        const r = run(version);
        assert.deepEqual([r.status, r.stderr], [1, `${lineFor(version, process.execPath)}\n`], version);
    }
    for (const version of [...SERVED, '22.18.0-nightly', '', 'garbage'])
    {
        const r = run(version);
        assert.equal(r.status, 0, `${version}: ${r.stderr}`);
        assert.doesNotMatch(r.stderr, /needs Node/, version);
    }
});

// 'nvm use' in another terminal moves nvm's current link under a running session: the same 'node' on the same PATH is
// another Node at the next call. Each folder holds a 'node' that runs the real one and reports its own version and path.
test('a node behind a link that moves between two calls: the second call is refused and names that Node', { skip: process.platform === 'win32' && 'the case writes sh stubs and a symlink' }, (t) =>
{
    const root = mkdtempSync(path.join(os.tmpdir(), 'node-link-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const stub = (version: string): string =>
    {
        const dir = path.join(root, version);
        mkdirSync(dir);
        const fake = path.join(dir, 'fake.cjs');
        writeFileSync(fake, `Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '${version}' } });\nprocess.execPath = ${JSON.stringify(path.join(dir, 'node'))};\n`);
        writeFileSync(path.join(dir, 'node'), `#!/bin/sh\nexec '${process.execPath}' --require '${fake}' "$@"\n`);
        chmodSync(path.join(dir, 'node'), 0o755);
        return dir;
    };
    const [onFloor, under] = [stub('22.18.0'), stub('22.17.1')];
    const current = path.join(root, 'current');
    const call = () => spawnSync('node', ['-e', NODE_FLOOR_INLINE], { env: { ...process.env, PATH: `${current}:/usr/bin:/bin` }, encoding: 'utf8' });
    symlinkSync(onFloor, current);
    const first = call();
    assert.deepEqual([first.status, first.stderr], [0, '']);
    unlinkSync(current);   // not rmSync: on Node 23.6.0 to 24.0.0 it refuses a link to a folder (ERR_FS_EISDIR)
    symlinkSync(under, current);
    const second = call();
    assert.deepEqual([second.status, second.stderr], [1, `${lineFor('22.17.1', path.join(under, 'node'))}\n`]);
});

test('the inline snippet fails open on a version it cannot read and carries no import or export', () =>
{
    assert.deepEqual(runInline('garbage'), { out: [], exitCode: null });
    assert.doesNotMatch(NODE_FLOOR_INLINE, /^\s*(import|export)\b/m);
    assert.equal(typeof NODE_FLOOR_INLINE, 'string');
});
