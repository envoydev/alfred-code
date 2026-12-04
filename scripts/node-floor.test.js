'use strict';
// scripts/install/node-floor.js: the Node floor that lets an install load the stack's TypeScript, and the line that
// names it. Values in, a line or null out.
const test = require('node:test');
const assert = require('node:assert/strict');

const { NODE_FLOOR_RANGE, nodeFloorLine } = require('./install/node-floor.js');

const lineFor = (version) => `!! alfred-code needs Node 22.18 or newer (23.6 or newer on 23.x) to load its TypeScript; this is Node ${version}. Update Node, then run this again.`;

test('the floor range is the one package.json carries', () =>
{
    assert.equal(NODE_FLOOR_RANGE, '^22.18.0 || >=23.6.0');
    assert.equal(require('../package.json').engines.node, NODE_FLOOR_RANGE);
});

test('22.x: 22.17.9 is under the floor and 22.18.0 is on it', () =>
{
    assert.equal(nodeFloorLine('22.17.9'), lineFor('22.17.9'));
    assert.equal(nodeFloorLine('22.18.0'), null);
    assert.equal(nodeFloorLine('22.99.1'), null);
});

test('23.x: 23.5.9 is under the floor and 23.6.0 is on it', () =>
{
    assert.equal(nodeFloorLine('23.5.9'), lineFor('23.5.9'));
    assert.equal(nodeFloorLine('23.6.0'), null);
});

test('an older major is under the floor', () =>
{
    assert.equal(nodeFloorLine('22.12.0'), lineFor('22.12.0'));
    assert.equal(nodeFloorLine('20.19.4'), lineFor('20.19.4'));
    assert.equal(nodeFloorLine('18.0.0'), lineFor('18.0.0'));
});

test('24 and newer majors are on the floor', () =>
{
    assert.equal(nodeFloorLine('24.0.0'), null);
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
