// The thin .js entries a user's Node starts by path (audit.code.keep_js in .claude/kit/repo.json): each checks the Node
// floor before any other load, then turns on the compile cache, then loads its one .mts module. An entry that lost its
// floor lines stays green in every test that spawns it on a supported Node, and an older Node then fails on the
// TypeScript with a syntax error instead of printing the floor line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import nodeFloor from '../scripts/install/node-floor.js';

const { NODE_FLOOR_INLINE } = nodeFloor;
const REPO = path.join(import.meta.dirname, '..');
const LOAD_LINE = /^module\.exports = require\('\.\/[\w.-]+\.mts'\);$/;
const FLOOR_CALL = 'exitUnderFloor(process.versions.node);';
const CACHE_CALL = 'enableCompileCache(';
const REQUIRE_CALL = /require\('[^']*'\)/g;
const FLOOR_MODULE = "node-floor.js')";

const sourceOf = (rel: string): string => readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');

function thinEntries(): string[]
{
    const repoJson: { audit: { code: { keep_js: { path: string }[] } } } = JSON.parse(sourceOf(path.join('.claude', 'kit', 'repo.json')));
    return repoJson.audit.code.keep_js.map((entry) => entry.path).filter((rel) => LOAD_LINE.test(sourceOf(rel).trimEnd().split('\n').at(-1) ?? ''));
}

test('every thin entry checks the Node floor first, then turns on the compile cache, then loads its one .mts module', () =>
{
    const entries = thinEntries();
    assert.ok(entries.length > 0, 'audit.code.keep_js lists no thin entry');
    for (const rel of entries)
    {
        const source = sourceOf(rel);
        const inlineAt = source.indexOf(NODE_FLOOR_INLINE);
        const floorAt = inlineAt >= 0 ? inlineAt : source.indexOf(FLOOR_CALL);
        const cacheAt = source.indexOf(CACHE_CALL);
        const loadAt = source.search(/^module\.exports = require\(/m);
        assert.ok(floorAt >= 0, `${rel}: no Node floor check`);
        assert.ok(floorAt < cacheAt && cacheAt < loadAt, `${rel}: the floor check, the compile cache line and the load are out of order`);
        const loadedFirst = source.slice(0, floorAt).match(REQUIRE_CALL) ?? [];
        assert.deepEqual(loadedFirst.filter((call) => !call.endsWith(FLOOR_MODULE)), [], `${rel}: loads before the floor check`);
        assert.equal((source.match(/\.mts'\)/g) ?? []).length, 1, `${rel}: loads more than one .mts module`);
    }
});
