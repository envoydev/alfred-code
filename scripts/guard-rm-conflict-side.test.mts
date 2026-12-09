// Taking one named side of a conflict (`checkout --theirs`, `restore --ours`) is no discard of uncommitted work: the stages
// stay in the index. The rm guard still asks for a discard of a modified file and for a side named on a path that is not
// unmerged. Each case drives the hook as its own process, the way guard-rm-git-timeout.test.mts does.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from './hook-test-env.mts';

isolateHookSuite({ ownTmp: true });
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js');

// A repo with one unmerged file `f` (a merge of two branches that changed it), one modified file `g`, and a clean file `h`.
function conflictedRepo(): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-side-'));
    const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
    const put = (name: string, text: string) => fs.writeFileSync(path.join(dir, name), text);
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
    put('f', 'base\n'); put('g', 'base\n'); put('h', 'base\n'); git('add', '-A'); git('commit', '-qm', 'base');
    git('checkout', '-qb', 'side'); put('f', 'side\n'); git('commit', '-qam', 'side');
    git('checkout', '-q', 'main'); put('f', 'main\n'); git('commit', '-qam', 'main');
    git('merge', 'side');
    put('g', 'changed\n');
    assert.match(git('status', '--porcelain').stdout, /^UU f$/m, 'the fixture holds an unmerged file');
    return dir;
}

const judge = (dir: string, command: string) =>
    verdictOf(spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), encoding: 'utf8', cwd: dir, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));

test('a named conflict side on an unmerged file passes', () =>
{
    const dir = conflictedRepo();
    try
    {
        assert.equal(judge(dir, 'git checkout --theirs -- f'), 0);
        assert.equal(judge(dir, 'git checkout --ours -- f'), 0);
        assert.equal(judge(dir, 'git restore --theirs -- f'), 0);
        assert.equal(judge(dir, 'git restore --ours f'), 0);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a discard with no side, or a side on a file that is not unmerged, still asks', () =>
{
    const dir = conflictedRepo();
    try
    {
        assert.equal(judge(dir, 'git checkout -- g'), 'ask', 'a modified file, no side');
        assert.equal(judge(dir, 'git checkout --theirs -- g'), 'ask', 'a side on a modified file');
        assert.equal(judge(dir, 'git restore --ours g'), 'ask', 'a restore side on a modified file');
        assert.equal(judge(dir, 'git checkout -- f'), 'ask', 'no side on the unmerged file');
        assert.equal(judge(dir, 'git checkout --theirs .'), 'ask', 'a side on the whole tree still loses the modified file');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
