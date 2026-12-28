import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

// A repo stand-in: the runner, the ledger helpers it requires (hook-test-env.mts with its folder, and hook-env-scrub.mts), gate/constants.mts (its TEST_FILE) and the prelude copied in, four passing test files under scripts/ (one
// nested), and a failing one outside it, as a plan's repo copy under docs/ holds one.
function fixture({ tests = ['a', 'b', 'c', 'nested/d'], mtsTests = [] }: { tests?: string[]; mtsTests?: string[] } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tests-'));
  made.push(root);
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'stack', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts', 'gate'));
  fs.mkdirSync(path.join(root, 'scripts', 'hook-test-env'));
  for (const file of ['run-tests.mts', 'hook-test-env.mts', 'hook-env-scrub.mts', 'gate/constants.mts', ...['constants', 'effects', 'rows', 'types', 'verdict'].map((name) => `hook-test-env/${name}.mts`)]) fs.copyFileSync(path.join(import.meta.dirname, '..', 'scripts', file), path.join(root, 'scripts', file));
  for (const file of [...fs.readdirSync(path.join(import.meta.dirname, '..', 'stack', 'hooks')).filter((name) => name.startsWith('hook-prelude') || name === 'quality-args.mts'), 'layout.mts','workspace-file.mts', ...fs.readdirSync(path.join(import.meta.dirname, '..', 'stack', 'hooks')).filter((name) => /^(layout|workspace-file)-.+\.mts$/.test(name)), 'session-status-constants.mts']) fs.copyFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', file), path.join(root, 'stack', 'hooks', file));
  // The runner's own folder, whole.
  fs.cpSync(path.join(import.meta.dirname, '..', 'scripts', 'run-tests'), path.join(root, 'scripts', 'run-tests'), { recursive: true });
  for (const name of tests) {
    const file = path.join(root, 'scripts', `${name}.test.js`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `require('node:test')('${path.basename(name)} ran', () => {});\n`);
  }
  // An `.mts` test: under scripts/ or under the top-level tests/ folder.
  for (const name of mtsTests) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `import test from 'node:test';\ntest('${path.basename(name).split('.')[0]} ran', () => {});\n`);
  }
  fs.mkdirSync(path.join(root, 'docs', 'copy'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'copy', 'old.test.js'), "require('node:test')('old ran', () => { throw new Error('a copy'); });\n");
  return root;
}

// From another folder, as npm would not: the runner must find its own root. NODE_TEST_CONTEXT is dropped, or the
// child would report to this run's parent instead of printing its own summary.
function run(root: string, ...args: string[]) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'run-tests.mts'), '--test-reporter=tap', ...args], { cwd: os.tmpdir(), env, encoding: 'utf8' });
  const ran = [...r.stdout.matchAll(/^ok \d+ - (\w+) ran$/gm)].map(m => m[1]).sort();
  return { status: r.status, ran, out: r.stdout + r.stderr };
}

test('runs every test file under scripts/, nested ones included, and none outside it', () => {
  const r = run(fixture());
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.ran, ['a', 'b', 'c', 'd']);
});

test('selects an .mts test file under tests/ and under scripts/, beside the .js ones, and none outside them', () => {
  const root = fixture({ mtsTests: ['tests/m.test.mts', 'tests/nested/n.test.mts', 'scripts/o.test.mts', 'docs/copy/stray.test.mts'] });
  const r = run(root);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.ran, ['a', 'b', 'c', 'd', 'm', 'n', 'o']);
});

test('an .mts file is a test target, and a target replaces the default pattern', () => {
  const root = fixture({ mtsTests: ['tests/m.test.mts'] });
  assert.deepEqual(run(root, 'tests/m.test.mts').ran, ['m']);
  assert.deepEqual(run(root, path.join(root, 'tests', 'm.test.mts')).ran, ['m']);
  assert.deepEqual(run(root, 'tests/*.test.mts').ran, ['m']);
});

test('a run with only .mts tests is a run, not a run of zero tests', () => {
  const r = run(fixture({ tests: [], mtsTests: ['tests/m.test.mts'] }));
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.ran, ['m']);
});

test('a failing .mts test fails the run', () => {
  const root = fixture({ tests: [] });
  fs.mkdirSync(path.join(root, 'tests'));
  fs.writeFileSync(path.join(root, 'tests', 'bad.test.mts'), "import test from 'node:test';\ntest('bad ran', () => { throw new Error('red'); });\n");
  assert.equal(run(root).status, 1);
});

test('a shard flag splits the files - it reaches node before the pattern, where node reads it', () => {
  const root = fixture();
  const one = run(root, '--test-shard=1/2');
  const two = run(root, '--test-shard=2/2');
  assert.equal(one.status, 0, one.out);
  assert.equal(two.status, 0, two.out);
  assert.equal(one.ran.length, 2, one.out);
  assert.equal(two.ran.length, 2, two.out);
  assert.deepEqual([...one.ran, ...two.ran].sort(), ['a', 'b', 'c', 'd']);
});

test('a test path given replaces the default pattern', () => {
  const root = fixture();
  assert.deepEqual(run(root, path.join(root, 'scripts', 'b.test.js')).ran, ['b']);
  assert.deepEqual(run(root, 'scripts/nested/*.test.js').ran, ['d']);
});

test('a failing test fails the run', () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, 'scripts', 'e.test.js'), "require('node:test')('e ran', () => { throw new Error('red'); });\n");
  assert.equal(run(root).status, 1);
});

test('no test file under scripts/ fails the run instead of passing on zero tests', () => {
  const r = run(fixture({ tests: [] }));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /no test file/);
  assert.deepEqual(r.ran, []);
});

// B6 (2026-11-03): a full run left 330 entries in the machine's temp dir. The run's own temp dir takes every write a
// test or a hook makes there and goes when the run ends, a failed run included.
test('the run hands the tests a temp dir of its own and removes it, pass or fail', () => {
  const root = fixture({ tests: [] });
  const leak = (name: string, fail: boolean): void => fs.writeFileSync(path.join(root, 'scripts', `${name}.test.js`), [
    "const fs = require('node:fs'), os = require('node:os'), path = require('node:path');",
    `require('node:test')('${name} ran', () => {`,
    "  fs.mkdtempSync(path.join(os.tmpdir(), 'left-'));",
    `  fs.writeFileSync(${JSON.stringify(path.join(root, `${name}.tmp`))}, [os.tmpdir(), process.env.TEMP, process.env.TMP].join('\\n'));`,
    fail ? "  throw new Error('red');" : '',
    '});', ''].join('\n'));
  const cases: [string, boolean, number][] = [['a', false, 0], ['b', true, 1]];
  for (const [name, fail, status] of cases) {
    for (const f of fs.readdirSync(path.join(root, 'scripts'))) if ((f.endsWith('.test.js') || f.endsWith('.test.mts'))) fs.rmSync(path.join(root, 'scripts', f));
    leak(name, fail);
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tests-parent-'));
    made.push(parent);
    const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: parent, TEMP: parent, TMP: parent };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'run-tests.mts'), '--test-reporter=tap'], { cwd: os.tmpdir(), env, encoding: 'utf8' });
    assert.equal(r.status, status, r.stdout + r.stderr);
    const seen = fs.readFileSync(path.join(root, `${name}.tmp`), 'utf8').split('\n');
    assert.equal(new Set(seen).size, 1, `TMPDIR, TEMP and TMP name one folder: ${seen}`);
    const runTemp = seen[0] ?? '';
    assert.equal(path.dirname(runTemp), parent, 'the run temp dir sits in the caller\'s temp dir');
    assert.ok(path.basename(runTemp).length <= 9, `a short name, since some tests bound a message quoting a temp path: ${seen[0]}`);
    assert.deepEqual(fs.readdirSync(parent), [], `nothing is left in the caller's temp dir (${name})`);
  }
});
