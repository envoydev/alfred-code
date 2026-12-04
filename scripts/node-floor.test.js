'use strict';
// scripts/install/node-floor.js: the Node floor that lets an install load the stack's TypeScript, and the line that
// names it. Values in, a line or null out.
const test = require('node:test');
const assert = require('node:assert/strict');

const { NODE_FLOOR_RANGE, NODE_FLOOR_INLINE, nodeFloorLine, exitUnderFloor } = require('./install/node-floor.js');

const lineFor = (version) => `!! alfred-code needs Node 22.18 or newer on 22.x, or 24.3 or newer, to load its TypeScript; this is Node ${version}. Update Node, then start Claude Code or run the command again.`;

test('the floor range is the one package.json carries', () =>
{
    assert.equal(NODE_FLOOR_RANGE, '^22.18.0 || >=24.3.0');
    assert.equal(require('../package.json').engines.node, NODE_FLOOR_RANGE);
});

test('22.x: 22.17.9 is under the floor and 22.18.0 is on it', () =>
{
    assert.equal(nodeFloorLine('22.17.9'), lineFor('22.17.9'));
    assert.equal(nodeFloorLine('22.18.0'), null);
    assert.equal(nodeFloorLine('22.99.1'), null);
});

test('23.x is under the floor, since it prints the type-stripping warning and is end of life', () =>
{
    for (const version of ['23.0.0', '23.6.0', '23.99.0']) assert.equal(nodeFloorLine(version), lineFor(version), version);
});

test('24.x: 24.2.9 is under the floor and 24.3.0 is on it', () =>
{
    assert.equal(nodeFloorLine('24.0.0'), lineFor('24.0.0'));
    assert.equal(nodeFloorLine('24.2.9'), lineFor('24.2.9'));
    assert.equal(nodeFloorLine('24.3.0'), null);
});

test('an older major is under the floor', () =>
{
    assert.equal(nodeFloorLine('22.12.0'), lineFor('22.12.0'));
    assert.equal(nodeFloorLine('20.19.4'), lineFor('20.19.4'));
    assert.equal(nodeFloorLine('18.0.0'), lineFor('18.0.0'));
});

test('25 and newer majors are on the floor', () =>
{
    assert.equal(nodeFloorLine('25.0.0'), null);
    assert.equal(nodeFloorLine('25.1.0'), null);
    assert.equal(nodeFloorLine('26.13.1'), null);
    assert.equal(nodeFloorLine('100.0.0'), null);
});

test('a v prefix is read, and the line names the version without it', () =>
{
    assert.equal(nodeFloorLine('v22.12.0'), lineFor('22.12.0'));
    assert.equal(nodeFloorLine('v22.18.0'), null);
    assert.equal(nodeFloorLine('v26.0.0'), null);
});

test('a prerelease or build suffix is read by its numbers', () =>
{
    assert.equal(nodeFloorLine('22.18.0-nightly2025'), null);
    assert.equal(nodeFloorLine('22.12.0+build'), lineFor('22.12.0'));
});

test('an unparseable version fails open', () =>
{
    for (const garbage of ['', 'garbage', '22', '22.x.1', 'v', '1.2', null, undefined, 22, {}])
        assert.equal(nodeFloorLine(garbage), null, String(garbage));
});

test('exitUnderFloor writes the line and exits 1 under the floor, and does nothing on it', () =>
{
    const calls = [];
    const seams = { writeStderr: (text) => calls.push(['write', text]), exit: (code) => calls.push(['exit', code]) };
    exitUnderFloor('22.17.9', seams);
    assert.deepEqual(calls, [['write', `${lineFor('22.17.9')}\n`], ['exit', 1]]);
    calls.length = 0;
    exitUnderFloor('22.18.0', seams);
    exitUnderFloor('not-a-version', seams);
    assert.deepEqual(calls, []);
});

// The pinned inline copy that an entry an install copies carries, since it cannot require scripts/install/node-floor.js.
function runInline(version)
{
    const out = [];
    let exitCode = null;
    const fakeProcess = { versions: { node: version }, exit: (code) => { exitCode = code; } };
    const fakeRequire = () => ({ writeSync: (fd, text) => out.push([fd, text]) });
    new Function('process', 'require', NODE_FLOOR_INLINE)(fakeProcess, fakeRequire);
    return { out, exitCode };
}

test('the inline snippet prints the same line as nodeFloorLine to stderr and exits 1, for every version around the floor', () =>
{
    for (let major = 12; major <= 30; major += 1)
        for (let minor = 0; minor <= 30; minor += 1)
        {
            const version = `${major}.${minor}.3`;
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
