// The run goes on alone in two cases only (T13 fix pass 5): a Write, Edit, MultiEdit or NotebookEdit of what it made, and
// a discard of work made since the user's newest message. Every command here is judged as text; none is run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { git } from './cross-read-fixture.mts';
import { MANY, OUTSIDE, RM, bash, call, edit, fixture, gitDid, holds, passes, session, typed, verdict, write, writeCall, type Fixture, type Row } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

let trees = 0;
// A worktree inside the project for a discard; one of the other repository for a write.
function tree(fx: Fixture): { dir: string; app: string; made: Row[] }
{
    const dir = path.join(fx.proj, '.worktrees', `w${++trees}`);
    return { dir, app: path.join(dir, 'app.js'), made: gitDid(fx.proj, ['worktree', 'add', '-b', `run-${trees}`, dir]) };
}
function beside(fx: Fixture): { dir: string; made: Row[] }
{
    const dir = fx.at(`w${++trees}`);
    return { dir, made: gitDid(fx.other, ['worktree', 'add', '-b', `run-${trees}`, dir]) };
}
// One call the run made that left `text` in the file, at a time the case names.
function did(fx: Fixture, name: 'Edit' | 'Write', file: string, text: string, at: number): Row[]
{
    const there = fs.existsSync(file);
    const before = there ? fs.readFileSync(file, 'utf8') : '';
    fs.writeFileSync(file, text);
    fs.utimesSync(file, (at + 50) / 1000, (at + 50) / 1000);
    const input = name === 'Write' ? { content: text } : { old_string: before, new_string: text };
    const result = name === 'Write' ? (there ? { type: 'update', originalFile: before } : { type: 'create' }) : { type: 'update' };
    return call(fx.proj, name, { file_path: file, ...input }, { result, at, done: at + 100 });
}
const tool = (name: string, input: Row): Row => ({ tool_name: name, tool_input: input });

test('only the four built-in file tools go on, never a shell command or another tool', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const own = fx.put('notes-dir/made.md');
    const s = session(fx, [...made, ...writeCall(fx.proj, own)]);
    const at = (name: string): string => path.join(dir, name);
    for (const one of [write(at('a.txt')), edit(at('app.js')), tool('MultiEdit', { file_path: at('app.js'), edits: [{ old_string: 'a', new_string: 'b' }] }),
        tool('NotebookEdit', { notebook_path: at('n.ipynb'), new_source: 'x' }), write(own), edit(own)])
        passes(verdict(fx, OUTSIDE, s, one), JSON.stringify(one));
    const draft = fx.put('work/proj/draft.md');
    const key = fx.put('work/proj/key.txt');
    for (const one of [bash(`echo hi > ${at('out.txt')}`), bash(`cat ${key} > ${at('x.txt')}`), bash(`touch ${at('a.txt')}`), bash(`cp ${key} ${at('k.txt')}`), bash(`mkdir ${at('d')}`),
        bash(`echo x | tee ${at('t.txt')}`), bash(`echo hi > ${own}`),
        tool('mcp__files__move_file', { source: draft, destination: at('draft.md') }), tool('mcp__files__copy_file', { source: key, destination: at('k.txt') }),
        tool('mcp__files__write_file', { path: at('a.txt'), content: 'x' }), tool('mcp__files__edit_file', { path: at('app.js'), edits: [] }),
        tool('mcp__files__create_directory', { path: at('d') }), tool('mcp__files__write_file', { path: own, content: 'x' })])
        holds(verdict(fx, OUTSIDE, s, one), JSON.stringify(one));
});

test('a file that steers an agent asks in any folder of the worktree', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const s = session(fx, made);
    for (const rel of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.cursorrules', 'src/CLAUDE.md', 'a/b/agents.md'])
        holds(verdict(fx, OUTSIDE, s, write(path.join(dir, ...rel.split('/')))), rel);
});

test('a discard passes only where every call that made the lost content is newer than the newest message', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const now = Date.now();
    const first = did(fx, 'Edit', t.app, MANY, now + 100);
    const word = typed('Nice, that version is what I want. Now rename v7.', now + 300);
    const second = did(fx, 'Edit', t.app, MANY.replace('const v7 =', 'const seven ='), now + 500);
    const s = session(fx, [...t.made, ...first, word, ...second]);
    for (const command of [`git -C ${t.dir} checkout -- app.js`, `rm -rf ${t.dir}`, `git worktree remove --force ${t.dir}`])
        holds(verdict(fx, RM, s, bash(command)), command);

    const u = tree(fx);
    const plan = path.join(u.dir, 'plan.md');
    const written = did(fx, 'Write', plan, 'one\ntwo\n', now + 100);
    const edited = did(fx, 'Edit', plan, 'one\nthree\n', now + 500);
    passes(verdict(fx, RM, session(fx, [...u.made, ...written, ...edited]), bash(`git -C ${u.dir} clean -fd`)), 'the control');
    holds(verdict(fx, RM, session(fx, [...u.made, ...written, word, ...edited]), bash(`git -C ${u.dir} clean -fd`)), 'an untracked file made before the message');

    // Older lines the run committed are the base: only the later call counts.
    const v = tree(fx);
    const older = did(fx, 'Edit', v.app, MANY, now + 100);
    git(v.dir, 'commit', '-qam', 'kept');
    const newer = did(fx, 'Edit', v.app, `${MANY}const more = 1;\n`, now + 500);
    passes(verdict(fx, RM, session(fx, [...v.made, ...older, word, ...newer]), bash(`git -C ${v.dir} checkout -- app.js`)), 'committed, then changed');
});

test('a redirect, a second hard link or a submodule recursion holds a discard', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const own = [...t.made, ...did(fx, 'Edit', t.app, MANY, Date.now() + 100)];
    const s = session(fx, own);
    passes(verdict(fx, RM, s, bash(`git -C ${t.dir} checkout -- app.js`)), 'the control');
    for (const command of [`git -C ${t.dir} checkout -- app.js > draft.md`, `git -C ${t.dir} checkout -- app.js 2>/dev/null`, `git -C ${t.dir} checkout -- app.js >> log`,
        `git -C ${t.dir} reset --hard --recurse-submodules`, `git -C ${t.dir} reset --hard --recurse-sub`, `git -c submodule.recurse=true -C ${t.dir} reset --hard`])
        holds(verdict(fx, RM, s, bash(command)), command);
    fs.linkSync(t.app, fx.at('work', 'linked.js'));
    holds(verdict(fx, RM, s, bash(`git -C ${t.dir} checkout -- app.js`)), 'a hard link, a discard');

    const file = fx.put('notes-dir/made.md');
    const created = writeCall(fx.proj, file);
    const b = beside(fx);
    const app = path.join(b.dir, 'app.js');
    const rows = [...b.made, ...created];
    passes(verdict(fx, OUTSIDE, session(fx, rows), write(file)), 'the control write');
    fs.linkSync(file, fx.at('notes-dir', 'second.md'));
    fs.linkSync(app, fx.at('second.js'));
    holds(verdict(fx, OUTSIDE, session(fx, rows), write(file)), 'a hard link, a created file');
    holds(verdict(fx, OUTSIDE, session(fx, rows), edit(app)), 'a hard link, a file of the worktree');
});

test('an answer row in the other wording is read', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const fresh = write(path.join(dir, 'fresh.txt'));
    const answer = { type: 'user', timestamp: new Date(Date.now() + 2000).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'User has answered your questions: "Which?"="stop". You can now continue' }] } };
    passes(verdict(fx, OUTSIDE, session(fx, made), fresh), 'the control');
    holds(verdict(fx, OUTSIDE, session(fx, [...made, answer]), fresh), 'the answer');
});

test('the run-made check asks past one deadline for its git calls', { skip: process.platform === 'win32' }, () =>
{
    const fx = fixture();
    for (const name of ['b.js', 'c.js', 'd.js']) { fs.writeFileSync(path.join(fx.proj, name), 'const a = 1;\n'); git(fx.proj, 'add', name); }
    git(fx.proj, 'commit', '-qm', 'more');
    const t = tree(fx);
    const now = Date.now();
    const rows = [...t.made, ...['app.js', 'b.js', 'c.js', 'd.js'].flatMap((name) => did(fx, 'Edit', path.join(t.dir, name), MANY, now + 100))];
    const bin = fx.at('bin');
    fs.mkdirSync(bin, { recursive: true });
    const real = String(process.env.PATH).split(path.delimiter).map((dir) => path.join(dir, 'git')).find((file) => fs.existsSync(file)) as string;
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *cat-file*) sleep 4;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
    const started = Date.now();
    holds(verdict(fx, RM, session(fx, rows), bash(`git -C ${t.dir} checkout -- .`), { env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } }), 'past the deadline');
    assert.ok(Date.now() - started < 15000, `${Date.now() - started} ms`);
});

test('a file outside a worktree that starts or steers something asks, though the run created it', () =>
{
    const fx = fixture();
    const rels = ['.zshrc', '.zshenv', '.zprofile', '.zlogin', '.bashrc', '.bash_profile', '.bash_login', '.profile', '.gitconfig', '.config/git/config',
        'Library/LaunchAgents/a.plist', 'Library/LaunchDaemons/a.plist', '.config/systemd/user/a.service', '.config/fish/config.fish', '.local/bin/tool',
        '.codex/config.toml', '.gemini/settings.json', '.vscode/tasks.json', '.cursor/hooks.json', '.githooks/pre-commit', 'Jenkinsfile',
        'Documents/PowerShell/Microsoft.PowerShell_profile.ps1', 'Documents/WindowsPowerShell/profile.ps1',
        'AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/a.bat', 'etc/cron.d/job', 'etc/cron.daily/job', 'var/spool/cron/crontabs/me'];
    const files = rels.map((rel) => fx.put(rel));
    const plain = fx.put('notes-dir/profile.md');
    const s = session(fx, [...files, plain].flatMap((file) => writeCall(fx.proj, file)));
    passes(verdict(fx, OUTSIDE, s, write(plain)), 'the control');
    for (const [i, file] of files.entries()) holds(verdict(fx, OUTSIDE, s, write(file)), rels[i] as string);
});

test('a name the file system folds to a steering one asks', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const s = session(fx, made);
    for (const rel of ['AGENTſ.md', '.ſsh/config', '.vſcode/tasks.json', 'api.toKen'])
        holds(verdict(fx, OUTSIDE, s, write(path.join(dir, ...rel.split('/')))), rel);
});

test('build, hook and agent files of a run worktree ask', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const s = session(fx, made);
    for (const rel of ['.githooks/pre-commit', 'lefthook.yml', '.pre-commit-config.yaml', '.gitlab-ci.yml', '.circleci/config.yml', 'Jenkinsfile',
        '.github/actions/a/action.yml', '.github/copilot-instructions.md', 'GEMINI.md', '.windsurfrules', '.codex/config.toml', '.gemini/settings.json'])
        holds(verdict(fx, OUTSIDE, s, write(path.join(dir, ...rel.split('/')))), rel);
    for (const rel of ['package.json', 'Makefile', 'docs/jenkinsfile.md'])
        passes(verdict(fx, OUTSIDE, s, write(path.join(dir, ...rel.split('/')))), rel);
});

test('a call that names both a file and a notebook asks', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const s = session(fx, made);
    const one = path.join(dir, 'a.txt');
    passes(verdict(fx, OUTSIDE, s, write(one)), 'the control');
    holds(verdict(fx, OUTSIDE, s, tool('Write', { file_path: one, notebook_path: path.join(dir, 'n.ipynb'), content: 'x' })), 'both');
    holds(verdict(fx, OUTSIDE, s, tool('NotebookEdit', { file_path: one, notebook_path: path.join(dir, 'n.ipynb'), new_source: 'x' })), 'both, a notebook edit');
});

test('a word of refusal the guard knows ends a write', () =>
{
    const fx = fixture();
    const { dir, made } = beside(fx);
    const fresh = write(path.join(dir, 'fresh.txt'));
    passes(verdict(fx, OUTSIDE, session(fx, made, { prompt: 'refactor the parser and run the tests' }), fresh), 'the control');
    for (const prompt of ['ask before you change it', 'preserve my notes', 'retain the old file', 'refrain from edits there', 'I refuse that', 'protect the config',
        'let the file remain', 'my change must survive', 'that is off the table', 'save all of it',
        // An ordinary prompt that still costs an ask.
        'preserve the order in the output'])
        holds(verdict(fx, OUTSIDE, session(fx, made, { prompt }), fresh), prompt);
    // A word of the old list as a description holds nothing.
    for (const prompt of ['refactor the protected route', 'fix the remaining tests'])
        passes(verdict(fx, OUTSIDE, session(fx, made, { prompt }), fresh), prompt);
});
