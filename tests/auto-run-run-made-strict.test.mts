// What the run made is read strictly (T13 fix pass 1, B): a file only while its time stands in the run's own last Write or
// Edit call and no rm, mv or git command of the run named it; a discard only where every file it loses passes that.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { git } from './cross-read-fixture.mts';
import { hookCpuMs } from './cpu-fixture.mts';
import { MANY, OUTSIDE, RM, bash, bashCall, call, edit, editCall, fixture, gitDid, holds, passes, session, verdict, write, writeCall } from './auto-run-acts-fixture.mts';
import type { Fixture, Row } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

let trees = 0;
// A worktree inside the project: a discard outside it asks through the outside guard whoever made the folder.
function tree(fx: Fixture): { dir: string; app: string; made: Row[] }
{
    const dir = path.join(fx.proj, '.worktrees', `wt-${++trees}`);
    const made = gitDid(fx.proj, ['worktree', 'add', '-b', `run-${trees}`, dir]);
    return { dir, app: path.join(dir, 'app.js'), made };
}
const change = (file: string, text = MANY): void => fs.writeFileSync(file, text);
// A change nobody's call covers: the time of the file is past every call of the run.
const theirs = (file: string): void => { change(file, 'mine\n'); const t = (Date.now() + 60 * 1000) / 1000; fs.utimesSync(file, t, t); };
const DISCARDS = (dir: string): string[] => [`git -C ${dir} checkout -- app.js`, `git -C ${dir} restore .`, `cd ${dir} && git reset --hard`];

test('the user\'s own change in a worktree the run added is never discarded unasked', () =>
{
    const fx = fixture();
    const { dir, app, made } = tree(fx);
    theirs(app);
    for (const command of DISCARDS(dir)) holds(verdict(fx, RM, session(fx, made), bash(command)), command);
    fs.writeFileSync(path.join(dir, 'new.txt'), 'x\n');
    holds(verdict(fx, RM, session(fx, made), bash(`git -C ${dir} clean -fd`)), 'the user\'s untracked file');
});

test('the run\'s own edits of its worktree are discarded unasked', () =>
{
    const fx = fixture();
    const { dir, app, made } = tree(fx);
    change(app);
    const rows = [...made, ...editCall(fx.proj, app)];
    for (const command of DISCARDS(dir)) passes(verdict(fx, RM, session(fx, rows), bash(command)), command);
    const fresh = path.join(dir, 'sub', 'new.txt');
    fs.mkdirSync(path.dirname(fresh));
    change(fresh);
    passes(verdict(fx, RM, session(fx, [...rows, ...writeCall(fx.proj, fresh)]), bash(`git -C ${dir} clean -fd`)), 'an untracked folder of its own files');
});

test('one file the run did not write holds the whole discard', () =>
{
    const fx = fixture();
    const { dir, app, made } = tree(fx);
    change(app);
    const rows = [...made, ...editCall(fx.proj, app)];
    const command = bash(`cd ${dir} && git reset --hard`);
    theirs(app);
    holds(verdict(fx, RM, session(fx, rows), command), 'the user changed it after the run');
    change(app);
    holds(verdict(fx, RM, session(fx, [...made, ...bashCall(dir, "sed -i '' s/1/2/ app.js")]), command), 'changed by a shell command');
    holds(verdict(fx, RM, session(fx, [...made, ...editCall(fx.proj, app, { isError: true })]), command), 'the edit failed');
    holds(verdict(fx, RM, session(fx, [...made, ...editCall(fx.proj, app, { sidechain: true })]), command), 'a seat wrote it');
    const own = [...made, ...editCall(fx.proj, app)];
    fs.rmSync(app);
    holds(verdict(fx, RM, session(fx, own), command), 'a deleted file has no time to read');
    change(app);
    assert.strictEqual(git(dir, 'add', 'app.js').status, 0);
    holds(verdict(fx, RM, session(fx, [...made, ...editCall(fx.proj, app)]), command), 'a staged version is another copy');
});

test('a list over 200 files asks, and 600 are judged in time', () =>
{
    const fx = fixture();
    const { dir, made } = tree(fx);
    const many = path.join(dir, 'many');
    fs.mkdirSync(many);
    const rows = [...made];
    for (let i = 0; i < 600; i++)
    {
        const file = path.join(many, `f${i}.txt`);
        change(file);
        rows.push(...writeCall(fx.proj, file));
    }
    const s = session(fx, rows);
    for (const command of [`git -C ${dir} clean -fd`, `git -C ${dir} clean -f many`])
    {
        const cpu = hookCpuMs((env) => holds(verdict(fx, RM, s, bash(command), { env }), command));
        // 0.9 s here and 2.03 s on GitHub's Node 22 machine.
        assert.ok(cpu < 4000, `${command}: ${cpu} ms of CPU`);
    }
});

test('the user\'s older worktree moved onto the run\'s path still asks', () =>
{
    const fx = fixture();
    const older = path.join(fx.proj, '.worktrees', 'older');
    assert.strictEqual(git(fx.proj, 'worktree', 'add', '-b', 'older', older).status, 0);
    const dir = path.join(fx.proj, '.worktrees', 'moved');
    // The run added a worktree at that path a minute ago; `git worktree move` writes the moved .git file anew.
    const at = Date.now() - 60 * 1000;
    const made = bashCall(fx.proj, `git worktree add -b moved ${dir}`, { at, done: at + 100 });
    assert.strictEqual(git(fx.proj, 'worktree', 'add', '-b', 'moved', dir).status, 0);
    assert.strictEqual(git(fx.proj, 'worktree', 'remove', dir).status, 0);
    assert.strictEqual(git(fx.proj, 'worktree', 'move', older, dir).status, 0);
    const app = path.join(dir, 'app.js');
    change(app);
    holds(verdict(fx, RM, session(fx, [...made, ...editCall(fx.proj, app)]), bash(`git -C ${dir} checkout -- app.js`)), 'moved onto the path');
    // A folder put there with its own times kept (`mv` of the .git file too) is older than the add call.
    const old = Date.now() / 1000 - 60 * 60;
    fs.utimesSync(path.join(dir, '.git'), old, old);
    holds(verdict(fx, RM, session(fx, [...made, ...editCall(fx.proj, app)]), bash(`git -C ${dir} checkout -- app.js`)), 'a .git file older than the add call');
});

test('a run-made file stays the run\'s only until someone else touches it', () =>
{
    const fx = fixture();
    const file = fx.put('notes-dir/made.md');
    const created = writeCall(fx.proj, file);
    passes(verdict(fx, OUTSIDE, session(fx, created), write(file)), 'the control');
    passes(verdict(fx, OUTSIDE, session(fx, [...created, ...writeCall(fx.proj, file, 'update')]), edit(file)), 'written twice');
    for (const command of [`rm ${file}`, 'cd ~/notes-dir && mv made.md old.md', `git add ${file}`])
        holds(verdict(fx, OUTSIDE, session(fx, [...writeCall(fx.proj, file), ...bashCall(fx.proj, command)]), write(file)), command);
    const rows = writeCall(fx.proj, file);
    theirs(file);
    holds(verdict(fx, OUTSIDE, session(fx, rows), write(file)), 'the user rewrote it');
    const again = writeCall(fx.proj, file);
    fs.rmSync(file);
    change(file, 'their own\n');
    theirs(file);
    holds(verdict(fx, OUTSIDE, session(fx, again), write(file)), 'the user deleted it and made their own');
    const old = fx.put('notes-dir/old.md');
    const past = call(fx.proj, 'Write', { file_path: old, content: 'x' }, { result: { type: 'create' }, at: Date.now() - 60 * 1000 });
    holds(verdict(fx, OUTSIDE, session(fx, past), write(old)), 'changed after the run\'s last call');
});
