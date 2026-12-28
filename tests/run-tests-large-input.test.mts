// The runner's preload: on macOS a large input reaches a child as a file, and everything else is as Node does it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const PRELOAD = pathToFileURL(path.join(import.meta.dirname, '..', 'scripts', 'run-tests', 'large-input.mts')).href;
const LARGE = 70_000;
// What the child of a spawn under the preload sees: whether its input is a file, its length and its last character.
const child = "const fs = require('fs'); const t = fs.readFileSync(0, 'utf8'); console.log(fs.fstatSync(0).isFile(), t.length, t.at(-1));";
const under = (body: string): string[] => {
    const code = `import { spawnSync } from 'node:child_process'; const child = ${JSON.stringify(child)}; const show = (r) => console.log(r.status, String(r.stdout ?? '').trim());\n${body}`;
    const r = spawnSync(process.execPath, ['--import', PRELOAD, '--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n');
};
const file = String(process.platform === 'darwin');

test('a large input arrives whole, as a file on macOS', () =>
{
    assert.deepStrictEqual(under(`
        const input = 'a'.repeat(${LARGE - 1}) + 'z';
        show(spawnSync(process.execPath, ['-e', child], { input, encoding: 'utf8' }));
        show(spawnSync(process.execPath, ['-e', child], { input: Buffer.from(input), stdio: ['pipe', 'pipe', 'ignore'] }));
        show(spawnSync(process.execPath, ['-e', child], { input: 'é'.repeat(${LARGE}), encoding: 'utf8' }));
    `), [`0 ${file} ${LARGE} z`, `0 ${file} ${LARGE} z`, `0 ${file} ${LARGE} é`]);
});

test('an input of one pipe or less, and a call with none, are as Node does them', () =>
{
    assert.deepStrictEqual(under(`
        show(spawnSync(process.execPath, ['-e', child], { input: 'a'.repeat(65536), encoding: 'utf8' }));
        show(spawnSync(process.execPath, ['-e', 'console.log(7)'], { encoding: 'utf8' }));
        show(spawnSync(process.execPath, { input: 'process.stdout.write("8")' }));
        console.log(spawnSync('no-such-program-here', [], { input: 'a'.repeat(${LARGE}) }).error.code);
        console.log(spawnSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { input: 'a'.repeat(${LARGE}), timeout: 300 }).error.code);
    `), ['0 false 65536 a', '0 7', '0 8', 'ENOENT', 'ETIMEDOUT']);
});

test('the runner loads it into each test file', () =>
{
    if (!process.env.NODE_TEST_CONTEXT || process.platform !== 'darwin') return;
    assert.match(spawnSync(process.execPath, ['-e', child], { input: 'a'.repeat(LARGE), encoding: 'utf8' }).stdout, /^true 70000 a/);
});
