// Under auto-run an act on files this run made goes on unasked: a discard in a linked worktree the run added, and a create
// or an edit there or of a file its own Write call created (T13 part 1). Every twin below still holds the act.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { git } from './cross-read-fixture.mts';
import { MANY, OUTSIDE, RM, bash, bashCall, edit, editCall, fixture, gitDid, holds, passes, repo, session, verdict, write, writeCall } from './auto-run-acts-fixture.mts';
import type { Fixture, Row } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

let trees = 0;
// A linked worktree of the other repository, added by the session: its folder and the rows of the call that made it.
// A discard is tried inside the project (outside it the outside guard asks for the git write anyway), a write in a
// worktree of the other repository, where that guard is the one to pass.
function tree(fx: Fixture): { dir: string; made: Row[] }
{
    const dir = path.join(fx.proj, '.worktrees', `wt-${++trees}`);
    return { dir, made: gitDid(fx.proj, ['worktree', 'add', '-b', `run-${trees}`, dir]) };
}
function beside(fx: Fixture): { dir: string; made: Row[] }
{
    const dir = fx.at(`wt-${++trees}`);
    return { dir, made: gitDid(fx.other, ['worktree', 'add', '-b', `run-${trees}`, dir]) };
}
const dirty = (dir: string): void => fs.writeFileSync(path.join(dir, 'app.js'), MANY);

test('a discard in a worktree the run added goes on unasked', () =>
{
    const fx = fixture();
    const { dir, made } = tree(fx);
    dirty(dir);
    fs.writeFileSync(path.join(dir, 'new.txt'), 'x\n');
    const s = session(fx, [...made, ...editCall(fx.proj, path.join(dir, 'app.js')), ...writeCall(fx.proj, path.join(dir, 'new.txt'))]);
    for (const command of [`git -C ${dir} checkout -- app.js`, `cd ${dir} && git reset --hard`, `cd ${dir} && git restore .`, `git -C ${dir} clean -fd`])
        passes(verdict(fx, RM, s, bash(command)), command);
    passes(verdict(fx, RM, s, bash('git checkout -- .'), { cwd: dir }), 'the shell stands in the worktree');
});

test('the branch option may follow the path and the add may be quiet, never a forced or a reset-branch add', () =>
{
    const fx = fixture();
    for (const [name, args] of [['after', (dir: string) => ['worktree', 'add', dir, '-b', 'after']], ['quiet', (dir: string) => ['worktree', 'add', '-q', dir, '--quiet', '-b', 'quiet']]] as const)
    {
        const dir = path.join(fx.proj, '.worktrees', `wt-${name}`);
        const made = gitDid(fx.proj, args(dir));
        dirty(dir);
        passes(verdict(fx, RM, session(fx, [...made, ...editCall(fx.proj, path.join(dir, 'app.js'))]), bash(`git -C ${dir} checkout -- app.js`)), name);
    }
    const dir = path.join(fx.proj, '.worktrees', 'wt-after');
    for (const command of [`git worktree add ${dir} -B after`, `git worktree add -f ${dir} after`, `git worktree add ${dir} --force`])
        holds(verdict(fx, RM, session(fx, bashCall(fx.proj, command)), bash(`git -C ${dir} checkout -- app.js`)), command);
});

test('a discard there still asks with no run-made proof', () =>
{
    const fx = fixture();
    const { dir, made } = tree(fx);
    dirty(dir);
    const command = `git -C ${dir} checkout -- app.js`;
    const s = session(fx, made);
    holds(verdict(fx, RM, session(fx, made, { auto: false }), bash(command)), 'auto-run off');
    holds(verdict(fx, RM, s, bash(command), { payload: { agent_id: 'seat-1' } }), 'a seat');
    holds(verdict(fx, RM, { sid: s.sid, file: `${s.file}.none` }, bash(command)), 'no transcript');
    holds(verdict(fx, RM, session(fx, []), bash(command)), 'a worktree another session made');
    holds(verdict(fx, RM, session(fx, bashCall(fx.proj, `git worktree add ${dir}`, { isError: true })), bash(command)), 'the add failed');
    holds(verdict(fx, RM, session(fx, bashCall(fx.proj, `git worktree add ${dir}`, { sidechain: true })), bash(command)), 'a seat added it');
    holds(verdict(fx, RM, session(fx, bashCall(fx.proj, `git worktree add ${dir} && echo done`)), bash(command)), 'the add was no plain call');
    for (const name of ['guard-run-made', 'guard-catastrophic-rm:run-made'])
        holds(verdict(fx, RM, session(fx, made), bash(command), { env: { ALFRED_CODE_HOOKS_OFF: name } }), `switched off: ${name}`);
});

test('a discard outside the run-made worktree still asks', () =>
{
    const fx = fixture();
    const { dir, made } = tree(fx);
    dirty(fx.other);
    dirty(dir);
    const s = session(fx, made);
    holds(verdict(fx, RM, s, bash(`git -C ${fx.other} checkout -- app.js`)), 'the main checkout');
    holds(verdict(fx, RM, s, bash(`git -C ${dir} checkout -- app.js && git -C ${fx.other} checkout -- app.js`)), 'two repositories in one command');
    holds(verdict(fx, RM, s, bash(`GIT_WORK_TREE=${fx.other} git -C ${dir} checkout -- .`)), 'the work tree is moved by the environment');
    holds(verdict(fx, RM, s, bash(`git -C ${dir} --work-tree=${fx.other} checkout -- .`)), 'the work tree is moved by a flag');
    const nested = repo(path.join(dir, 'inner'));
    dirty(nested);
    holds(verdict(fx, RM, s, bash(`git -C ${nested} checkout -- app.js`)), 'a repository inside the worktree is not the worktree');
    holds(verdict(fx, RM, s, bash(`git -C ${dir} clean -ffd`)), 'a doubled force removes nested repositories');
});

test('a stash and a delete still ask, whoever made the worktree', () =>
{
    const fx = fixture();
    const { dir, made } = tree(fx);
    dirty(dir);
    assert.strictEqual(git(dir, 'stash', 'push', '-qm', 'w').status, 0);
    const s = session(fx, made);
    holds(verdict(fx, RM, s, bash(`git -C ${dir} stash drop`)), 'a stash');
    holds(verdict(fx, RM, s, bash(`rm -rf ${fx.home}`)), 'a recursive rm of home');
});

test('a worktree removed and made again by hand still asks', () =>
{
    const fx = fixture();
    const { dir, made } = tree(fx);
    const removed = [...made, ...gitDid(fx.proj, ['worktree', 'remove', '--force', dir])];
    assert.strictEqual(git(fx.proj, 'worktree', 'add', '-b', 'by-hand', dir).status, 0);
    dirty(dir);
    const command = `git -C ${dir} checkout -- app.js`;
    holds(verdict(fx, RM, session(fx, removed), bash(command)), 'the run removed it');
    // Removed and added again outside the session: the folder's .git file is newer than the call that made it.
    const old = session(fx, bashCall(fx.proj, `git worktree add ${dir}`, { at: Date.now() - 60 * 60 * 1000 }));
    holds(verdict(fx, RM, old, bash(command)), 'made again by hand');
});

test('a create and an edit in a run-made worktree, and of a run-made file, go on unasked', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const file = fx.put('notes-dir/made.md');
    const s = session(fx, [...made, ...writeCall(fx.proj, file)]);
    passes(verdict(fx, OUTSIDE, s, write(path.join(dir, 'fresh.txt'))), 'a new file in the worktree');
    passes(verdict(fx, OUTSIDE, s, edit(path.join(dir, 'app.js'))), 'an edit in the worktree');
    holds(verdict(fx, OUTSIDE, s, bash(`echo hi > ${path.join(dir, 'out.txt')}`)), 'a shell redirection into it');
    holds(verdict(fx, OUTSIDE, s, bash(`touch ${path.join(dir, 'a.txt')} ${path.join(dir, 'b.txt')}`)), 'two run-made targets');
    holds(verdict(fx, OUTSIDE, s, bash(`echo hi > ${file}`)), 'a redirection onto the file the run created');
    passes(verdict(fx, OUTSIDE, s, write(file)), 'the file the run created');
    passes(verdict(fx, OUTSIDE, s, edit(file)), 'an edit of it');
});

test('a write still asks where one target or the act is not the run\'s', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const file = fx.put('notes-dir/made.md');
    const theirs = fx.put('notes-dir/theirs.md');
    const s = session(fx, [...made, ...writeCall(fx.proj, file), ...writeCall(fx.proj, theirs, 'update')]);
    const inside = path.join(dir, 'a.txt');
    holds(verdict(fx, OUTSIDE, s, write(theirs)), 'a Write over an existing file created nothing');
    holds(verdict(fx, OUTSIDE, s, bash(`touch ${inside} ${theirs}`)), 'a mixed target list');
    holds(verdict(fx, OUTSIDE, s, bash(`rm ${inside}`)), 'a delete');
    holds(verdict(fx, OUTSIDE, s, bash(`rm ${file}`)), 'a delete of the run\'s own file');
    holds(verdict(fx, OUTSIDE, s, bash(`truncate -s 0 ${inside}`)), 'a truncate');
    holds(verdict(fx, OUTSIDE, s, bash(`ln -s ${theirs} ${dir}/l && echo x > ${dir}/l`)), 'a link made by the same command');
    holds(verdict(fx, OUTSIDE, s, bash(`env -C ${fx.other} touch ${inside}`)), 'another command moves the folder');
    fs.symlinkSync(path.dirname(theirs), path.join(dir, 'out'), 'dir');
    holds(verdict(fx, OUTSIDE, s, write(path.join(dir, 'out', 'theirs.md'))), 'a link out of the worktree');
    fs.symlinkSync(fx.at('notes-dir', 'absent.md'), path.join(dir, 'dangling'), 'file');
    holds(verdict(fx, OUTSIDE, s, write(path.join(dir, 'dangling'))), 'a dangling link out of the worktree');
    holds(verdict(fx, OUTSIDE, session(fx, made, { auto: false }), write(inside)), 'auto-run off');
    holds(verdict(fx, OUTSIDE, s, write(inside), { payload: { agent_id: 'seat-1' } }), 'a seat');
    holds(verdict(fx, OUTSIDE, session(fx, []), write(inside)), 'a worktree another session made');
    for (const name of ['guard-run-made', 'guard-cross-project-write:run-made'])
        holds(verdict(fx, OUTSIDE, session(fx, made), write(inside), { env: { ALFRED_CODE_HOOKS_OFF: name } }), `switched off: ${name}`);
});

test('on win32 a worktree added by a double-quoted backslash path is not recorded: an edit there asks, a single-quoted one goes on',
    { skip: process.platform !== 'win32' && 'a backslash is a character of a name there, not a separator' }, () =>
    {
        for (const [quote, goesOn] of [['\'', true], ['"', false]] as const)
        {
            const fx = fixture();
            const dir = fx.at('wt-quoted');
            const at = Date.now();
            assert.strictEqual(git(fx.other, 'worktree', 'add', '-b', 'quoted', dir).status, 0);
            const rows = bashCall(fx.other, `git worktree add -b quoted ${quote}${dir}${quote}`, { at, done: Date.now(), raw: true });
            (goesOn ? passes : holds)(verdict(fx, OUTSIDE, session(fx, rows), edit(path.join(dir, 'app.js'))), `${quote}${dir}${quote}`);
        }
    });
