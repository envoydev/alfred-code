// testGitEnv (hook-test-env.mts): the env every test file's git runs under once scripts/run-tests.mts starts it. A git
// hook that runs the suite hands it GIT_DIR, and a caller's GIT_CONFIG_* pins reach every git call; neither may reach a
// test's own repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { testGitEnv, verdictOf } from '../scripts/hook-test-env.mts';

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
