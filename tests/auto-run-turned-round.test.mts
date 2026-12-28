// Time and ownership decide what of the run's may go on unasked (T13 fix passes 2 and 4). The inputs of the second
// review, through both dispatchers.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, OUTSIDE, RM, bash, bashCall, edit, editCall, envOf, fixture, gitDid, holds, passes, readTool, session, typed, verdict, write, writeCall, type Fixture, type Row, type Session } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });

const later = (text: unknown, more: Row = {}): Row => ({ ...typed(text, Date.now() + 2000), ...more });
let trees = 0;
function tree(fx: Fixture): { dir: string; app: string; made: Row[] }
{
    const dir = path.join(fx.proj, '.worktrees', `wt-${++trees}`);
    const made = gitDid(fx.proj, ['worktree', 'add', '-b', `run-${trees}`, dir]);
    return { dir, app: path.join(dir, 'app.js'), made };
}
const change = (file: string, text = MANY): void => fs.writeFileSync(file, text);
// The same call with another input: what the run really asked the tool to do.
const editedAs = ([use, result]: Row[], input: Row): Row[] =>
{
    const message = use!['message'] as { content: Row[] };
    return [{ ...use, message: { ...message, content: [{ ...message.content[0], input }] } }, result!];
};
// The file's time is past every call of the run: somebody else wrote it.
const theirs = (file: string): void => { const at = Date.now() / 1000 + 60; fs.utimesSync(file, at, at); };

test('the mode typed on through the real prompt hook is enough, and level high, plan and dontAsk keep the guard\'s verdict', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-mode');
    const rows = gitDid(fx.other, ['worktree', 'add', '-b', 'mode', beside]);
    const fresh = write(path.join(beside, 'fresh.txt'));
    const s: Session = session(fx, rows, { auto: false });
    holds(verdict(fx, OUTSIDE, s, fresh), 'auto-run off');
    const hook = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-fresh-session-start.js');
    const run = spawnSync(process.execPath, [hook], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx), input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: s.sid, transcript_path: s.file, cwd: fx.proj, prompt: '/alfred-code:mode:auto-run on' }) });
    assert.match(run.stdout, /auto-run is ON/, run.stderr);
    passes(verdict(fx, OUTSIDE, s, fresh), 'on by the hook');
    holds(verdict(fx, OUTSIDE, s, fresh, { env: { ALFRED_CODE_GUARD_LEVEL: 'high' } }), 'level high');
    for (const permission_mode of ['plan', 'dontAsk']) holds(verdict(fx, OUTSIDE, s, fresh, { payload: { permission_mode } }), permission_mode);
});

test('a discard takes only the run\'s own lines, written after the user\'s newest message', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    const rows = [...t.made, ...editCall(fx.proj, t.app)];
    const command = bash(`git -C ${t.dir} checkout -- app.js`);
    passes(verdict(fx, RM, session(fx, rows), command), 'the run\'s own edit');
    // A go-ahead is a message too: it may answer "discard it?" or follow the user's own look at the file.
    passes(verdict(fx, RM, session(fx, [typed('yes', Date.now() - 30000), ...rows]), command), 'a yes before the work');
    const answer = { toolUseResult: { answers: { 'Keep it?': 'yes' } }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'ok' }] } };
    for (const [why, row] of [['yes', later('yes')], ['ok', later('ok')], ['thanks', later('thanks')], ['Go on', later('Go on')], ['an answer', later('', answer)]] as const)
        holds(verdict(fx, RM, session(fx, [...rows, row]), command), why);
    for (const word of ['revert that', 'I want to review the edits first', 'looks good so far'])
        holds(verdict(fx, RM, session(fx, [...rows, later(word)]), command), word);
    const u = tree(fx);
    change(u.app, `${MANY}const mine = 1;\n`);
    const run = editedAs(editCall(fx.proj, u.app), { file_path: u.app, old_string: 'const a = 1;\n', new_string: MANY });
    holds(verdict(fx, RM, session(fx, [...u.made, ...run]), bash(`git -C ${u.dir} checkout -- app.js`)), 'a line the run did not write');
    const v = tree(fx);
    const made = path.join(v.dir, 'new.txt');
    change(made, 'one\n');
    const created = writeCall(fx.proj, made);
    passes(verdict(fx, RM, session(fx, [...v.made, ...created]), bash(`git -C ${v.dir} clean -fd`)), 'the file the run created');
    change(made, 'one\nmine\n');
    const own = editedAs(editCall(fx.proj, made), { file_path: made, old_string: 'one', new_string: 'one' });
    holds(verdict(fx, RM, session(fx, [...v.made, ...created, ...own]), bash(`git -C ${v.dir} clean -fd`)), 'a line added between the Write and the Edit');
});

test('a write over a file of a run worktree asks where somebody else wrote it, for every writer', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const beside = fx.at('wt-beside');
    const rows = gitDid(fx.other, ['worktree', 'add', '-b', 'beside', beside]);
    const app = path.join(beside, 'app.js');
    const s = session(fx, rows);
    passes(verdict(fx, OUTSIDE, s, edit(app)), 'the checkout\'s own file');
    passes(verdict(fx, OUTSIDE, s, write(path.join(beside, 'fresh.txt'))), 'a new file');
    change(app);
    theirs(app);
    const source = fx.put('work/proj/source.txt');
    for (const tool of [write(app), edit(app), bash(`echo x > ${app}`), bash(`cp ${source} ${app}`), bash(`echo x | tee ${app}`),
        { tool_name: 'mcp__files__write_file', tool_input: { path: app, content: 'x' } }])
        holds(verdict(fx, OUTSIDE, s, tool), JSON.stringify(tool));
    passes(verdict(fx, OUTSIDE, session(fx, [...rows, ...editCall(fx.proj, app)]), edit(app)), 'the run edited it since');
    change(t.app);
});

test('a refusal in any message of the session holds everything, a push-only one nothing', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-ban');
    const rows = gitDid(fx.other, ['worktree', 'add', '-b', 'ban', beside]);
    const fresh = write(path.join(beside, 'fresh.txt'));
    const t = tree(fx);
    change(t.app);
    const own = [...t.made, ...editCall(fx.proj, t.app)];
    const discard = bash(`git -C ${t.dir} checkout -- app.js`);
    for (const prompt of ['Do not write outside this project', 'only touch files in this project', 'read-only task, change nothing', `never touch ${beside}`, 'abort'])
        holds(verdict(fx, OUTSIDE, session(fx, rows, { prompt }), fresh), prompt);
    for (const prompt of ['Never discard uncommitted work', 'leave my edits alone', 'never run git checkout', 'do not touch APP.JS', 'do not discard and/or reset'])
        holds(verdict(fx, RM, session(fx, own, { prompt }), discard), prompt);
    passes(verdict(fx, OUTSIDE, session(fx, rows, { prompt: 'Fix it. Do not push or merge.' }), fresh), 'push only');
    holds(verdict(fx, OUTSIDE, session(fx, rows, { prompt: 'never touch ~/elsewhere/data' }), fresh), 'a named folder holds everything too');
});

test('hook, agent and workflow folders of a run worktree ask', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-dots');
    const rows = gitDid(fx.other, ['worktree', 'add', '-b', 'dots', beside]);
    const s = session(fx, rows);
    for (const rel of ['.cursor/hooks.json', '.claude/agents/a.md', '.claude/skills/x/SKILL.md', '.github/workflows/ci.yml'])
        holds(verdict(fx, OUTSIDE, s, write(path.join(beside, ...rel.split('/')))), rel);
    passes(verdict(fx, OUTSIDE, s, write(path.join(beside, 'docs', 'a.md'))), 'a plain file');
});

test('reads in a run worktree of this repository pass, of another repository ask', () =>
{
    const fx = fixture();
    const near = fx.at('wt-near');
    const own = gitDid(fx.proj, ['worktree', 'add', '-b', 'near', near]);
    const far = fx.at('wt-far');
    const other = gitDid(fx.other, ['worktree', 'add', '-b', 'far', far]);
    const s = session(fx, [...own, ...other]);
    for (const tool of [readTool(path.join(near, 'app.js')), bash(`cat ${path.join(near, 'app.js')}`), bash(`git -C ${near} status`), bash(`git -C ${near} diff`), bash(`git -C ${near} log --oneline -3`)])
        passes(verdict(fx, OUTSIDE, s, tool), JSON.stringify(tool));
    holds(verdict(fx, OUTSIDE, s, readTool(path.join(far, 'app.js'))), 'another repository');
});

test('removing a worktree that holds uncommitted work asks, a clean one or ignored build output alone do not', () =>
{
    const fx = fixture();
    fs.writeFileSync(path.join(fx.proj, '.gitignore'), '*.tmp\n.worktrees/\n');
    git(fx.proj, 'add', '.gitignore');
    git(fx.proj, 'commit', '-qm', 'ignore');
    const commands = (dir: string) => [`git worktree remove --force ${dir}`, `rm -rf ${dir}`];
    const clean = tree(fx);
    fs.writeFileSync(path.join(clean.dir, 'build.log.tmp'), 'x\n');
    for (const command of commands(clean.dir)) passes(verdict(fx, RM, session(fx, [], { auto: false }), bash(command)), `clean: ${command}`);
    const dirty = tree(fx);
    change(dirty.app);
    theirs(dirty.app);
    const untracked = tree(fx);
    fs.writeFileSync(path.join(untracked.dir, 'mine.txt'), 'x\n');
    for (const dir of [dirty.dir, untracked.dir])
        for (const command of [...commands(dir), `git worktree remove -f ${dir}`, `rm -r ${dir}/`, `cd ${fx.proj} && rm -rf ${path.relative(fx.proj, dir)}`])
            for (const auto of [false, true]) holds(verdict(fx, RM, session(fx, [...dirty.made, ...untracked.made], { auto }), bash(command)), `${command} auto ${auto}`);
    holds(verdict(fx, RM, session(fx, [], { auto: false }), bash(`rm -rf ${path.join(fx.proj, '.worktrees')}`)), 'the folder of worktrees');
    const mine = tree(fx);
    change(mine.app);
    const rows = [...mine.made, ...editCall(fx.proj, mine.app)];
    for (const command of commands(mine.dir)) passes(verdict(fx, RM, session(fx, rows), bash(command)), `the run's own: ${command}`);
    holds(verdict(fx, RM, session(fx, [...rows, ...bashCall(fx.proj, 'true'), later('wait')]), bash(`rm -rf ${mine.dir}`)), 'after a message');
});
