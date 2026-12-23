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

// A PROTECTIVE entry - the rm, secret and force-push guards, the shell and file dispatchers that run them, the web-command guard - loads its
// .mts inside a try: a command file that is missing or broken must ask, and an uncaught require is an exit 1 that lets the call pass.
const PROTECTIVE_ENTRIES = ['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'shell-guards', 'file-guards', 'guard-web-command', 'guard-cross-project-write'];
// `loaded` is the marker of a whole command file (entry-command-whole.test.mts); the credential guard's still says `true`. The
// cross-project guard's command ends the process as it loads, so its entry asks whenever the load comes back.
const GUARDED_LOAD = /^try \{ module\.exports = require\('\.\/([\w.-]+)\.mts'\); (?:loaded = (?:true|module\.exports\.LOADED_WHOLE === true); )?\}$/m;

test('every protective entry checks the Node floor, then the compile cache, then loads its one .mts module inside a try with an ask fallback', () =>
{
    for (const name of PROTECTIVE_ENTRIES)
    {
        const rel = path.join('stack', 'hooks', `${name}.js`);
        const source = sourceOf(rel);
        const floorAt = source.indexOf(NODE_FLOOR_INLINE);
        const cacheAt = source.indexOf(CACHE_CALL);
        const load = GUARDED_LOAD.exec(source);
        assert.ok(load, `${rel}: the load is not inside a try`);
        assert.ok(floorAt >= 0 && floorAt < cacheAt && cacheAt < load.index, `${rel}: the floor check, the compile cache line and the load are out of order`);
        assert.equal(load[1], `${name}-command`, `${rel}: loads another module`);
        // the cross-project entry also loads the shared reader first: its command goes on without it, and the call passes
        const also = name === 'guard-cross-project-write' ? ['hook-prelude', 'shell-writes'] : ['hook-prelude'];
        assert.deepEqual([...source.matchAll(/require\('\.\/([\w.-]+)\.mts'\)/g)].map((m) => m[1] as string).filter((module) => !also.includes(module)), [`${name}-command`], `${rel}: loads another module than its command`);
        const asks = name === 'guard-cross-project-write' ? /^askWithoutCommand\(\);$/m : /if \(!loaded\) askWithoutCommand\(\);/;
        assert.match(source, asks, `${rel}: no ask where the command did not load`);
    }
});

test('the guard entries carry one ask fallback, equal but for the guard name', () =>
{
    const bodyOf = (name: string): string =>
    {
        const source = sourceOf(path.join('stack', 'hooks', `${name}.js`));
        return source.slice(source.indexOf('function askWithoutCommand()')).split(name).join('<guard>');
    };
    // the cross-project entry judges by itself instead (write-guard-not-loaded.test.mts)
    const [first, ...rest] = ['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push'].map(bodyOf);
    assert.ok(first && first.includes('askOrBlock'), 'the fallback asks through the prelude');
    for (const body of rest) assert.equal(body, first);
});
