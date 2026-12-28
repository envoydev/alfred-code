// The thin .js entries a user's Node starts by path: each checks the Node floor before any other load, then turns on the
// compile cache, then loads its one .mts module. An entry that lost its floor lines, or kept an older floor, stays green
// in every test that spawns it on a supported Node, and an older Node then fails on the TypeScript with a syntax error
// instead of printing the floor line. The entries are found on disk: a list alone missed nine of them (2026-12-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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

// These hold the floor's own logic, so they print it without the floor call every other entry carries.
const OWN_FLOOR = [
    'scripts/install/node-floor.js',            // the floor and its line live here
    'scripts/install/node-floor-constants.js',  // the numbers node-floor.js requires
    'setup-plugin/hooks/library-stamp.js',      // the SessionStart hook that prints the floor line on a Node under it
];

// Every `.js` under the three roots that ends on the load line or reads the Node version.
function thinEntries(): string[]
{
    return ['scripts', 'stack', 'setup-plugin']
        .flatMap((root) => readdirSync(path.join(REPO, root), { recursive: true, encoding: 'utf8' }).map((rel) => `${root}/${rel.split(path.sep).join('/')}`))
        .filter((rel) => rel.endsWith('.js') && !rel.startsWith('scripts/fixtures/') && !rel.includes('node_modules/') && !OWN_FLOOR.includes(rel))
        .filter((rel) => { const source = sourceOf(rel); return source.includes('process.versions.node') || LOAD_LINE.test(source.trimEnd().split('\n').at(-1) ?? ''); })
        .sort();
}

test('every thin entry checks the Node floor first, then turns on the compile cache, then loads its one .mts module', () =>
{
    const entries = thinEntries();
    assert.ok(entries.length > 50, `the walk found ${entries.length} entries`);
    const faults: string[] = [];
    for (const rel of entries)
    {
        const source = sourceOf(rel);
        const inlineAt = source.indexOf(NODE_FLOOR_INLINE);
        const floorAt = inlineAt >= 0 ? inlineAt : source.indexOf(FLOOR_CALL);
        const cacheAt = source.indexOf(CACHE_CALL);
        // A protective entry loads inside a try, with the prelude in its ask fallback (the case below).
        const loadAt = source.search(/^(?:try \{ )?module\.exports = require\(/m);
        if (floorAt < 0) { faults.push(`${rel}: no Node floor check, or not today's`); continue; }
        if (!(floorAt < cacheAt && cacheAt < loadAt)) faults.push(`${rel}: the floor check, the compile cache line and the load are out of order`);
        const loadedFirst = source.slice(0, floorAt).match(REQUIRE_CALL) ?? [];
        if (loadedFirst.some((call) => !call.endsWith(FLOOR_MODULE))) faults.push(`${rel}: loads before the floor check`);
        // the write guard loads the reader of a shell command before its command too, so a reader that is missing is seen
        const readers = rel === 'stack/hooks/guard-cross-project-write.js' ? 1 : 0;
        if ((source.match(/(?<!hook-prelude)\.mts'\)/g) ?? []).length !== 1 + readers) faults.push(`${rel}: loads more or less than one .mts module`);
    }
    assert.deepEqual(faults, []);
});

test('audit.code.keep_js names every thin entry, so no conversion takes one away', () =>
{
    const repoJson: { audit: { code: { keep_js: { path: string }[] } } } = JSON.parse(sourceOf(path.join('.claude', 'kit', 'repo.json')));
    const kept = new Set(repoJson.audit.code.keep_js.map((entry) => entry.path));
    assert.deepEqual(thinEntries().filter((rel) => !kept.has(rel)), []);
});

// A PROTECTIVE entry - the rm, secret and force-push guards, the shell and file dispatchers that run them, the web-command guard - loads its
// .mts inside a try: a command file that is missing or broken must ask, and an uncaught require is an exit 1 that lets the call pass.
const PROTECTIVE_ENTRIES = ['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'shell-guards', 'file-guards', 'guard-web-command', 'guard-cross-project-write'];
// `loaded` is the marker of a whole command file (entry-command-whole.test.mts); the credential guard's asks for `ran` as a promise. The
// cross-project guard's command ends the process as it loads, so its entry asks whenever the load comes back.
const GUARDED_LOAD = /^try \{ module\.exports = require\('\.\/([\w.-]+)\.mts'\); (?:loaded = (?:'ran' in module\.exports && \(typeof \(module\.exports\.ran \|\| \{\}\)\.then === 'function' \|\| \(module\.exports\.ran === undefined && require\.main !== module\)\)|module\.exports\.LOADED_WHOLE === true); )?\}$/m;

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
    const [first, ...rest] = ['guard-catastrophic-rm', 'guard-protected-force-push'].map(bodyOf);
    assert.ok(first && first.includes('askOrBlock'), 'the fallback asks through the prelude');
    for (const body of rest) assert.equal(body, first);
    // The secret guard masks an output after its call too, so its fallback also withholds one (review C1). Its ask is the shared one.
    // ...and it stands down by the session of its call (round 2, R6)
    const asks = (body: string): string => body.slice(body.indexOf('    let off = false;')).replace(/, undefined, undefined, \{ call: .*? \}\)/, ')').replace(/\n    if \(post\)\n    \{[\s\S]*?\n    \}/, '');
    assert.equal(asks(bodyOf('guard-secret-value')), asks(first));
});
