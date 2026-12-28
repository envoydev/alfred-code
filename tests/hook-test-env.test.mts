// testGitEnv (hook-test-env.mts): the env every test file's git runs under once scripts/run-tests.mts starts it. A git
// hook that runs the suite hands it GIT_DIR, and a caller's GIT_CONFIG_* pins reach every git call; neither may reach a
// test's own repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as scrub from '../scripts/hook-env-scrub.mts';
import { scrubbed, strayRoots, strayWrites, testGitEnv, verdictOf } from '../scripts/hook-test-env.mts';

test('testGitEnv drops the caller repository and its config pins, and pins commit.gpgsign off', () =>
{
    const env = testGitEnv({ PATH: '/bin', GIT_DIR: '/r/.git', GIT_WORK_TREE: '/w', GIT_INDEX_FILE: '/i', GIT_OBJECT_DIRECTORY: '/o', GIT_COMMON_DIR: '/c', GIT_CONFIG_PARAMETERS: "'commit.gpgsign'='true'", GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c', GIT_CONFIG_KEY_1: 'd.e', GIT_CONFIG_VALUE_1: 'f', GIT_CONFIG_GLOBAL: '/g' });
    assert.deepEqual(env, { PATH: '/bin', GIT_CONFIG_GLOBAL: '/g', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', ALFRED_TEST_NO_POLICY: '1' });
});

test('a git init under testGitEnv makes the folder it runs in a repository and leaves the one GIT_DIR names', (t) =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-env-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const outer = path.join(dir, 'outer');
    const inner = path.join(dir, 'inner');
    fs.mkdirSync(inner);
    execFileSync('git', ['init', '-q', outer], { env: testGitEnv() });
    const configBefore = fs.readFileSync(path.join(outer, '.git', 'config'), 'utf8');
    const caller = { ...process.env, GIT_DIR: path.join(outer, '.git'), GIT_WORK_TREE: inner, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'true' };
    execFileSync('git', ['init', '-q'], { cwd: inner, env: testGitEnv(caller) });
    assert.ok(fs.existsSync(path.join(inner, '.git')), 'the test folder got its own repository');
    assert.equal(fs.readFileSync(path.join(outer, '.git', 'config'), 'utf8'), configBefore, 'the repository GIT_DIR names is untouched');
    assert.equal(execFileSync('git', ['config', '--get', 'commit.gpgsign'], { cwd: inner, env: testGitEnv(caller), encoding: 'utf8' }).trim(), 'false');
});

// A hook that crashed exits 1 with its error on stderr and nothing on stdout, which read as an allow.
test('verdictOf throws on an exit that is neither an answer nor a block, naming its stderr', () =>
{
    assert.throws(() => verdictOf({ status: 1, stdout: '', stderr: 'TypeError: boom' }), /exited 1.*TypeError: boom/);
    assert.throws(() => verdictOf({ code: 7, stdout: '', stderr: 'x' }), /exited 7/);
    assert.equal(verdictOf({ status: 0, stdout: '', stderr: '' }), 0);
    assert.equal(verdictOf({ status: 2, stdout: '', stderr: 'blocked' }), 2);
    assert.equal(verdictOf({ status: null, stdout: '', stderr: '' }), 0, 'no exit code (an in-process result) is no crash');
    assert.equal(verdictOf({ stdout: JSON.stringify({ hookSpecificOutput: { permissionDecision: 'ask' } }) }), 'ask');
});

// S28-2: the env scrub and the stray-write checks sit in a module that loads no test runner, so scripts/session-surface
// (a tool a person runs) can import them; hook-test-env.mts re-exports the same functions for the suites.
test('hook-test-env re-exports the env scrub and the stray-write checks from hook-env-scrub', () =>
{
    assert.equal(scrubbed, scrub.scrubbed);
    assert.equal(strayRoots, scrub.strayRoots);
    assert.equal(strayWrites, scrub.strayWrites);
    assert.deepEqual(scrub.scrubbed({ ALFRED_CODE_X: '1', CLAUDE_PROJECT_DIR: '/p', CLAUDE_CODE_ENTRYPOINT: 'cli', KEEP: 'y' }), { KEEP: 'y' });
});

test('session-surface and hook-env-scrub load without the node test runner; hook-test-env does load it', () =>
{
    const loaded = (file: string): number => Number(execFileSync(process.execPath, ['-e',
        'import(process.argv[1]).then(() => console.log(process.moduleLoadList.filter((m) => /NativeModule (internal\\/)?test/.test(m)).length))',
        pathToFileURL(path.join(import.meta.dirname, '..', 'scripts', file)).href], { encoding: 'utf8' }).trim());
    assert.equal(loaded('hook-env-scrub.mts'), 0);
    assert.equal(loaded(path.join('session-surface', 'hooks.mts')), 0);
    assert.ok(loaded('hook-test-env.mts') > 0, 'the control: the suite helper does load the runner');
});

// Windows refuses to remove the folder a process runs from, and macOS and Linux allow it: the preload gives Windows' answer.
const REFUSES_CWD = `import fs from 'node:fs';
import path from 'node:path';
const rm = fs.rmSync;
fs.rmSync = (target, options) =>
{
    if (fs.existsSync(target))
    {
        const rel = path.relative(fs.realpathSync.native(target), fs.realpathSync.native(process.cwd()));
        if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw Object.assign(new Error('EPERM, Permission denied'), { code: 'EPERM' });
    }
    return rm(target, options);
};
`;

for (const [where, goes] of [['the suite temp dir itself', 'process.chdir(os.tmpdir())'], ['a folder below it', "process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'below-')))"]] as const)
{
    test(`a suite that ends with its process in ${where} still removes its temp dir`, (t) =>
    {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-cwd-'));
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
        const helper = pathToFileURL(path.join(import.meta.dirname, '..', 'scripts', 'hook-test-env.mts')).href;
        fs.writeFileSync(path.join(dir, 'refuses.mjs'), REFUSES_CWD);
        fs.writeFileSync(path.join(dir, 'suite.mjs'), `import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '${helper}';
isolateHookSuite({ ownTmp: true });
test('moves', () => { ${goes}; });
`);
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
        const run = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(dir, 'refuses.mjs')).href, path.join(dir, 'suite.mjs')],
            { encoding: 'utf8', env: { ...env, TMPDIR: dir, TEMP: dir, TMP: dir } });
        assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
        assert.deepEqual(fs.readdirSync(dir).filter((name) => name.startsWith('hook-suite-')), []);
    });
}
