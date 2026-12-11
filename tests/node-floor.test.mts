// scripts/install/node-floor.js: the Node floor that lets an install load the stack's TypeScript, and the line that
// names it. Values in, a line or null out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import nodeFloor from '../scripts/install/node-floor.js';

const { NODE_FLOOR_RANGE, NODE_FLOOR_INLINE, nodeFloorLine, exitUnderFloor } = nodeFloor;

const lineFor = (version: string) => `!! alfred-code needs Node 26.13.1 or newer to load its TypeScript; this is Node ${version}. Update Node, then start Claude Code or run the command again.`;

test('the floor range is the one package.json carries', () =>
{
    assert.equal(NODE_FLOOR_RANGE, '>=26.13.1');
    assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node, NODE_FLOOR_RANGE);
});

test('26.13: 26.13.0 is under the floor and 26.13.1 is on it', () =>
{
    assert.equal(nodeFloorLine('26.13.0'), lineFor('26.13.0'));
    assert.equal(nodeFloorLine('26.12.9'), lineFor('26.12.9'));
    assert.equal(nodeFloorLine('26.0.0'), lineFor('26.0.0'));
    assert.equal(nodeFloorLine('26.13.1'), null);
    assert.equal(nodeFloorLine('26.13.2'), null);
    assert.equal(nodeFloorLine('26.14.0'), null);
});

test('an older major is under the floor, the 22.x and 24.x lines that strip types included', () =>
{
    for (const version of ['25.99.9', '24.3.0', '24.99.0', '23.6.0', '22.18.0', '22.12.0', '20.19.4', '18.0.0'])
        assert.equal(nodeFloorLine(version), lineFor(version), version);
});

test('27 and newer majors are on the floor', () =>
{
    assert.equal(nodeFloorLine('27.0.0'), null);
    assert.equal(nodeFloorLine('100.0.0'), null);
});

test('a v prefix is read, and the line names the version without it', () =>
{
    assert.equal(nodeFloorLine('v22.12.0'), lineFor('22.12.0'));
    assert.equal(nodeFloorLine('v26.13.1'), null);
    assert.equal(nodeFloorLine('v26.13.0'), lineFor('26.13.0'));
});

test('a prerelease or build suffix is read by its numbers', () =>
{
    assert.equal(nodeFloorLine('26.13.1-nightly2026'), null);
    assert.equal(nodeFloorLine('22.12.0+build'), lineFor('22.12.0'));
});

test('an unparseable version fails open', () =>
{
    for (const garbage of ['', 'garbage', '22', '22.x.1', 'v', '1.2', null, undefined, 22, {}])
        assert.equal(nodeFloorLine(garbage), null, String(garbage));
});

test('exitUnderFloor writes the line and exits 1 under the floor, and does nothing on it', () =>
{
    const calls: [string, string | number][] = [];
    const seams = { writeStderr: (text: string) => { calls.push(['write', text]); }, exit: (code: number) => { calls.push(['exit', code]); } };
    exitUnderFloor('26.13.0', seams);
    assert.deepEqual(calls, [['write', `${lineFor('26.13.0')}\n`], ['exit', 1]]);
    calls.length = 0;
    exitUnderFloor('26.13.1', seams);
    exitUnderFloor('not-a-version', seams);
    assert.deepEqual(calls, []);
});

// The pinned inline copy that an entry an install copies carries, since it cannot require scripts/install/node-floor.js.
function runInline(version: string): { out: [number, string][]; exitCode: number | null }
{
    const out: [number, string][] = [];
    let exitCode: number | null = null;
    const fakeProcess = { versions: { node: version }, exit: (code: number) => { exitCode = code; } };
    const fakeRequire = () => ({ writeSync: (fd: number, text: string) => out.push([fd, text]) });
    new Function('process', 'require', NODE_FLOOR_INLINE)(fakeProcess, fakeRequire);
    return { out, exitCode };
}

test('the inline snippet prints the same line as nodeFloorLine to stderr and exits 1, for every version around the floor', () =>
{
    for (let major = 12; major <= 30; major += 1)
        for (let minor = 0; minor <= 30; minor += 1)
            for (const patch of [0, 1, 3])
        {
            const version = `${major}.${minor}.${patch}`;
            const { out, exitCode } = runInline(version);
            const expected = nodeFloorLine(version);
            if (expected === null) assert.deepEqual([out, exitCode], [[], null], version);
            else assert.deepEqual([out, exitCode], [[[2, `${expected}\n`]], 1], version);
        }
});

test('the inline snippet fails open on a version it cannot read and carries no import or export', () =>
{
    assert.deepEqual(runInline('garbage'), { out: [], exitCode: null });
    assert.doesNotMatch(NODE_FLOOR_INLINE, /^\s*(import|export)\b/m);
    assert.equal(typeof NODE_FLOOR_INLINE, 'string');
});
