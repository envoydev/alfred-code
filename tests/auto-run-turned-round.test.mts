// What is not known to be a grant is none, and time and ownership decide the rest (T13 fix pass 2). The inputs of the
// second review, through both dispatchers: which message speaks, what a prompt may ask for, what of the run's may go.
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
function notesOf(fx: Fixture): { notes: string; dir: string } { const notes = fx.put('shared/data/notes.md'); return { notes, dir: path.dirname(notes) }; }
const editAfter = (fx: Fixture, notes: string, rows: Row[], prompt = `Update \`${notes}\``): string => verdict(fx, OUTSIDE, session(fx, rows, { prompt }), edit(notes));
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

test('a bare go-ahead keeps a grant, every other later message ends it', () =>
{
    const fx = fixture();
    const { notes } = notesOf(fx);
    for (const word of ['ok', 'Yes.', 'go on', 'Go ahead!', 'continue', 'thanks', 'no problem, go on', 'keep going', 'do not stop', 'carry on'])
        passes(editAfter(fx, notes, [later(word)]), word);
    for (const word of ['abort', 'revert that', 'drop it', 'quit', 'hang on', 'postpone it', 'ask first', 'check with me first', 'I want to review it first', 'stay in the project', 'I am editing notes.md now',
        'notes.md is locked, Bob works on it', 'wrong file', 'use docs/notes.md', 'turn auto-run off', 'donot touch', 'you mustnt touch it', 'don`t', 'don´t', 'don‘t', 'nicht anfassen', 'ne touche pas', 'arrête', 'não mexa', 'nie ruszaj', 'ne trogaj', 'sluta', 'I am back', 'keep it short'])
        holds(editAfter(fx, notes, [later(word)]), word);
});

test('any row a person could have written can end a grant, and only their typed or queued words give one', () =>
{
    const fx = fixture();
    const { notes } = notesOf(fx);
    const at = new Date(Date.now() + 2000).toISOString();
    const result = (content: unknown, more: Row = {}): Row => ({ type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content }] }, ...more });
    const rows: [string, Row][] = [
        ['a text answer', result('The user answered: "Which?"="do not write notes.md"')],
        ['a stop answer, string result', result('Your questions have been answered: "Which?"="stop". You can now continue', { toolUseResult: 'x' })],
        ['a declined ask', result('The user declined to answer')],
        ['an answer object', result('x', { toolUseResult: { answers: { 'Which?': 'wait' } } })],
        ['an answer that reads nowhere', result('The user answered: see above')],
        ['a channel message', later('do not write it', { origin: { kind: 'channel' }, isMeta: true })],
        ['an unknown origin', later('do not write it', { origin: { kind: 'remote' } })],
        ['text beside a result', { type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'ok' }, { type: 'text', text: 'do not write it' }] } }],
        ['a teammate', later('<teammate-message teammate_id="x">do not write it</teammate-message>')],
    ];
    for (const [name, row] of rows) holds(editAfter(fx, notes, [row]), name);
    for (const origin of [{ kind: 'channel' }, { kind: 'remote' }])
        holds(verdict(fx, OUTSIDE, session(fx, [later(`Update \`${notes}\``, { origin })], { prompt: 'go on' }), edit(notes)), `${origin.kind} grants nothing`);
    passes(verdict(fx, OUTSIDE, session(fx, [later(`Update \`${notes}\``, { origin: { kind: 'human' } })], { prompt: 'go on' }), edit(notes)), 'the user');
});

test('only the live chain speaks, and a broken or compacted one asks', () =>
{
    const fx = fixture();
    const { notes } = notesOf(fx);
    const at = (text: string, uuid: string, parentUuid: string | null): Row => ({ ...later(text), uuid, parentUuid });
    const ask = `Update \`${notes}\``;
    const held = (rows: Row[], why: string): void => holds(verdict(fx, OUTSIDE, session(fx, rows, { prompt: 'go on' }), edit(notes)), why);
    passes(verdict(fx, OUTSIDE, session(fx, [at(ask, 'a', null)], { prompt: 'go on' }), edit(notes)), 'the live message');
    held([at(ask, 'a', null), at('ok', 'b', null)], 'a rewound message');
    held([at(ask, 'a', 'gone')], 'a broken chain');
    held([at(ask, 'a', null), { type: 'system', subtype: 'compact_boundary', timestamp: new Date().toISOString() }], 'a compaction');
    held([{ ...later('This session is being continued'), isCompactSummary: true }, later(ask)], 'a summary row');
});

test('the mode typed on through the real prompt hook is enough, and level high, plan and dontAsk keep the guard\'s verdict', () =>
{
    const fx = fixture();
    const { notes } = notesOf(fx);
    const s: Session = session(fx, [], { auto: false, prompt: `Update \`${notes}\`` });
    holds(verdict(fx, OUTSIDE, s, edit(notes)), 'auto-run off');
    const hook = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-fresh-session-start.js');
    const run = spawnSync(process.execPath, [hook], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx), input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: s.sid, transcript_path: s.file, cwd: fx.proj, prompt: '/alfred-code:mode:auto-run on' }) });
    assert.match(run.stdout, /auto-run is ON/, run.stderr);
    passes(verdict(fx, OUTSIDE, s, edit(notes)), 'on by the hook');
    holds(verdict(fx, OUTSIDE, s, edit(notes), { env: { ALFRED_CODE_GUARD_LEVEL: 'high' } }), 'level high');
    for (const permission_mode of ['plan', 'dontAsk']) holds(verdict(fx, OUTSIDE, s, edit(notes), { payload: { permission_mode } }), permission_mode);
});

test('a write or read grant is a whole sentence that names the file and nothing else', () =>
{
    const fx = fixture();
    const { notes } = notesOf(fx);
    const two = fx.put('shared/data/two.md');
    const on = (prompt: string) => verdict(fx, OUTSIDE, session(fx, [], { prompt }), edit(notes));
    for (const prompt of [`Update \`${notes}\``, `update ${notes}.`, `Please fix \`${notes}\`.`, `Can you update ${notes}?`, `could you change "${notes}"`, `Rewrite ${notes} and ${two}`,
        `Fix the login bug. Update \`${notes}\`.`, `Update \`${notes}\`. Do not push.`, `Update \`${notes}\`. No commits yet.`, `Note this.\nupdate \`${notes}\``])
        passes(on(prompt), prompt);
    for (const tail of ['after I review it', 'once I say go', 'if I approve', 'later', 'tomorrow', ', I will tell you when', 'with the new table'])
        holds(on(`Update \`${notes}\` ${tail}`), tail);
    for (const prompt of [`Add a link to \`${notes}\``, `Fix the link to \`${notes}\``, `Change the reference to \`${notes}\``, `Create a symlink to \`${notes}\``, `Copy \`${notes}\` here`, `Move ${notes} here`,
        `Fix \`${notes}\` links in our docs`, `Write what is wrong in \`${notes}\``, `Write a summary covering \`${notes}\``, `Bob wrote:\nupdate \`${notes}\``, `Done yesterday:\n- update \`${notes}\``,
        `Which of these?\n\n1. update \`${notes}\``, `Translate to German:\nUpdate \`${notes}\``, `Steps:\n    update \`${notes}\``, `> they said\nupdate \`${notes}\``, `  update \`${notes}\``, `- update \`${notes}\``,
        `Why; update \`${notes}\``, `Update \`${notes}\`. Keep it as it is for now.`, `Update \`${notes}\`. Do not write outside this project.`, `Then update \`${notes}\``, `My private file is \`${notes}\``, `Update the notes`])
        holds(on(prompt), prompt);
    passes(verdict(fx, OUTSIDE, session(fx, [], { prompt: `read \`${notes}\`` }), readTool(notes)), 'read');
    passes(verdict(fx, OUTSIDE, session(fx, [], { prompt: `open ${notes}` }), bash(`cat ${notes}`)), 'cat');
    passes(verdict(fx, OUTSIDE, session(fx, [], { prompt: `Update \`${notes}\`` }), readTool(notes)), 'the file an update names is read first');
    for (const prompt of [`look in \`${path.dirname(notes)}\``, `read \`${path.dirname(notes)}\``, `My private file is ${notes}`, `Delete ${notes}`, `Read \`${notes}\` tomorrow`])
        holds(verdict(fx, OUTSIDE, session(fx, [], { prompt }), readTool(notes)), prompt);
    const s = session(fx, [], { prompt: `Create \`${path.join(path.dirname(notes), 'fresh.md')}\`` });
    holds(verdict(fx, OUTSIDE, s, bash(`mkdir ${path.join(path.dirname(notes), 'fresh.md')}`)), 'no folder');
});

test('a named path with a link, a dot, a second name or a credential in it asks', () =>
{
    const fx = fixture();
    const diary = fx.put('private/diary.md');
    const link = fx.at('work', 'proj', 'notes.md');
    fs.symlinkSync(diary, link, 'file');
    fs.mkdirSync(fx.at('shared'), { recursive: true });
    fs.symlinkSync(path.dirname(diary), fx.at('shared', 'linked'), 'dir');
    const hard = fx.put('shared/pay/hard.md');
    fs.linkSync(hard, fx.at('shared', 'pay', 'second.md'));
    const names = ['token.txt', 'passwords.txt', 'auth.json', 'hosts.yml', 'terraform.tfstate', 'kubeconfig', 'login.keychain-db', 'server.pem', '.my.cnf', '.zsh_history', '.gitconfig', '.zshrc.local', '.inputrc', '.xprofile',
        '.zsh/a.zsh', '.config/git/config', '.config/zsh/x.zsh', '.oh-my-zsh/custom/a.zsh', '.vscode/tasks.json', '.s3cfg', '.boto'];
    for (const file of [link, fx.at('shared', 'linked', 'diary.md'), hard, ...names.map((name) => fx.put(`shared/data/${name}`))])
    {
        // A read through a link inside the project is not judged by this guard at all.
        if (file !== link) holds(verdict(fx, OUTSIDE, session(fx, [], { prompt: `read \`${file}\`` }), readTool(file)), `read ${file}`);
        holds(verdict(fx, OUTSIDE, session(fx, [], { prompt: `Update \`${file}\`` }), edit(file)), `edit ${file}`);
    }
});

test('a command grant runs from the project root alone', () =>
{
    const fx = fixture();
    const { dir } = notesOf(fx);
    const command = `cp app.js ${dir}/app.js`;
    const s = session(fx, [], { prompt: `Please run \`${command}\`` });
    passes(verdict(fx, OUTSIDE, s, bash(command)), 'at the root');
    passes(verdict(fx, OUTSIDE, s, bash(`cd ${fx.proj} && ${command}`)), 'after cd to the root');
    holds(verdict(fx, OUTSIDE, s, bash(command), { cwd: fx.other }), 'another folder');
    holds(verdict(fx, OUTSIDE, s, bash(`cd ${fx.other} && ${command}`)), 'cd elsewhere');
    for (const prompt of [`Run \`${command}\` after I review it`, `Run \`${command}\` if I say so`, `Bob's steps:\n- run \`${command}\``])
        holds(verdict(fx, OUTSIDE, session(fx, [], { prompt }), bash(command)), prompt);
});

test('a discard takes only the run\'s own lines, written after the user\'s newest message', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    const rows = [...t.made, ...editCall(fx.proj, t.app)];
    const command = bash(`git -C ${t.dir} checkout -- app.js`);
    passes(verdict(fx, RM, session(fx, rows), command), 'the run\'s own edit');
    passes(verdict(fx, RM, session(fx, [...rows, later('go on')]), command), 'a go-ahead after it');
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

test('removing a worktree that holds uncommitted work asks, a clean one or ignored files alone do not', () =>
{
    const fx = fixture();
    fs.writeFileSync(path.join(fx.proj, '.gitignore'), '*.log\n.worktrees/\n');
    git(fx.proj, 'add', '.gitignore');
    git(fx.proj, 'commit', '-qm', 'ignore');
    const commands = (dir: string) => [`git worktree remove --force ${dir}`, `rm -rf ${dir}`];
    const clean = tree(fx);
    fs.writeFileSync(path.join(clean.dir, 'build.log'), 'x\n');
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
