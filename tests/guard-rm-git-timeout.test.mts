// The rm guard reads a discard's loss through git. A git that did not answer in time read as no loss, so a discard of
// dirty work passed whenever the machine was busy - the commit guard's gap before cda4d57a. A timed-out read now refuses
// with a retry; a git that answers 'not a repository' still passes, as before.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { blockText, isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { gitTimedOut } from '../stack/hooks/guard-catastrophic-rm-loss.mts';

isolateHookSuite({ ownTmp: true });
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js');
const POSIX_ONLY = { skip: process.platform === 'win32' && 'a POSIX stub git' };

function dirtyRepo(): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-timeout-'));
    const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n'); git('add', '-A'); git('commit', '-qm', 'seed');
    fs.writeFileSync(path.join(dir, 'seed.txt'), 'changed\n');
    return dir;
}

// A git on PATH that sleeps past the guard's timeout on one verb and runs the real git for everything else.
function slowGitPath(verb: string = 'status'): string
{
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-git-'));
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = ${verb} ] && sleep 7; done\nexec '${real}' "$@"\n`, { mode: 0o755 });
    return `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
}

const judge = (dir: string, command: string, env: NodeJS.ProcessEnv = {}) =>
{
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), encoding: 'utf8', cwd: dir, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env } });
    return { verdict: verdictOf(r), text: blockText(r) };
};

test('gitTimedOut: a call cut by its timeout is a timeout, a git that answered with an error is not', () =>
{
    assert.equal(gitTimedOut(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), true);
    assert.equal(gitTimedOut(Object.assign(new Error('x'), { signal: 'SIGTERM', status: null })), true);
    assert.equal(gitTimedOut(Object.assign(new Error('not a git repository'), { status: 128, signal: null })), false);
    assert.equal(gitTimedOut('x'), false);
});

test('a discard whose git read outlasts the timeout is refused with a retry, never let through', POSIX_ONLY, () =>
{
    const dir = dirtyRepo();
    try
    {
        assert.notEqual(judge(dir, 'git checkout -- .').verdict, 0, 'the fixture is a discard the guard judges');
        const r = judge(dir, 'git checkout -- .', { PATH: slowGitPath() });
        assert.notEqual(r.verdict, 0, 'a timed-out read is no clean tree');
        assert.match(r.text, /git did not answer within 5s/);
        assert.match(r.text, /Run the same command again/);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a list of files git did not print in time is refused with a retry, on a clean tree too', POSIX_ONLY, () =>
{
    const dir = dirtyRepo();
    try
    {
        assert.equal(spawnSync('git', ['-C', dir, 'commit', '-qam', 'clean']).status, 0);
        const command = 'git ls-files | xargs git checkout --';
        assert.equal(judge(dir, command).verdict, 0, 'a clean tree loses nothing');
        const r = judge(dir, command, { PATH: slowGitPath('ls-files') });
        assert.notEqual(r.verdict, 0, 'a timed-out list is no empty list');
        assert.match(r.text, /git did not answer within 5s/);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A git with more words than the system or Node can start a program with failed before it ran, and read as no loss.
test('a discard with more paths than git can be started with is held, never let through', () =>
{
    const dir = dirtyRepo();
    try
    {
        // The systems' limits differ, so each shape is past all of them: one word over 1 MB (Linux takes 128 KB a word and about
        // 2 MB in all, macOS 1 MB in all, Windows 32 KB), and more words than Node passes on at all (about 125,000).
        for (const [verb, paths] of [['restore --', 'p'.repeat(1_100_000)], ['clean -f --', 'p '.repeat(300_000)]])
        {
            const r = judge(dir, `git ${verb} ${paths} seed.txt`);
            assert.notEqual(r.verdict, 0, verb);
            assert.match(r.text, /more paths than git can be started with - not judged/);
        }
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a discard outside any repository still passes: git answered, nothing to lose', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-norepo-'));
    try { assert.equal(judge(dir, 'git checkout -- .').verdict, 0); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Review of 3.23.1: an output past maxBuffer is killed with SIGTERM too, but it is no timeout - a retry overflows again.
test('gitTimedOut: an output overflow (ENOBUFS) is no timeout', () =>
{
    assert.equal(gitTimedOut(Object.assign(new Error('spawnSync git ENOBUFS'), { code: 'ENOBUFS', signal: 'SIGTERM', status: null })), false);
});
