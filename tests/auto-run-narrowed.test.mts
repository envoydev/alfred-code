// What is provably the run's own (T13 fix pass 3). The inputs of the third review, through both dispatchers. Every
// command here is judged as text; none is run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, OUTSIDE, RM, bash, call, edit, editCall, fixture, gitDid, holds, passes, session, typed, verdict, write, writeCall, type Fixture, type Row } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });

const later = (text: string): Row => typed(text, Date.now() + 2000);
let trees = 0;
function tree(fx: Fixture, under = '.worktrees'): { dir: string; app: string; made: Row[]; name: string }
{
    const name = `w${++trees}`;
    const dir = path.join(fx.proj, ...under.split('/'), name);
    const made = gitDid(fx.proj, ['worktree', 'add', '-b', `run-${name}`, dir]);
    return { dir, app: path.join(dir, 'app.js'), made, name };
}
const change = (file: string, text = MANY): void => fs.writeFileSync(file, text);
// One Edit the run made: the file holds its result, and the file's time stands inside the call.
function didEdit(fx: Fixture, file: string, before: string, after: string, more: Row = {}): Row[]
{
    const text = fs.readFileSync(file, 'utf8');
    // An old text the file does not hold leaves the tree clean, and every row after it proves nothing.
    assert.ok(text.includes(before), `the file holds what the edit replaces: ${file}`);
    fs.writeFileSync(file, more['replace_all'] ? text.split(before).join(after) : text.replace(before, after));
    const now = Date.now();
    fs.utimesSync(file, now / 1000, now / 1000);
    return call(fx.proj, 'Edit', { file_path: file, old_string: before, new_string: after, ...more }, { at: now - 500, done: now + 100 });
}
const checkout = (dir: string): Row => bash(`git -C ${dir} checkout -- app.js`);
const SEED = 'const a = 1;\n';

test('a discard passes only where the run\'s edits replayed over HEAD give the file to the character', () =>
{
    const fx = fixture();
    for (const [name, mine] of [['reordered', MANY.split('\n').reverse().join('\n')], ['re-indented', MANY.replace(/^/gm, '  ')], ['blank lines added', MANY.replace(/\n/g, '\n\n')]] as const)
    {
        const t = tree(fx);
        const first = didEdit(fx, t.app, SEED, MANY);
        passes(verdict(fx, RM, session(fx, [...t.made, ...first]), checkout(t.dir)), 'the control');
        fs.writeFileSync(t.app, mine);
        const second = didEdit(fx, t.app, 'const v7 = 7;', 'const v7 = 8;');
        holds(verdict(fx, RM, session(fx, [...t.made, ...first, ...second]), checkout(t.dir)), name);
    }
    const t = tree(fx);
    change(t.app, `${MANY}x = 0;\nx = 0;\n`);
    git(t.dir, 'commit', '-qam', 'two the same');
    const once = didEdit(fx, t.app, 'x = 0;', MANY);
    holds(verdict(fx, RM, session(fx, [...t.made, ...once]), checkout(t.dir)), 'two matches and no replace_all');
    const u = tree(fx);
    change(u.app, `${MANY}x = 0;\nx = 0;\n`);
    git(u.dir, 'commit', '-qam', 'two the same');
    const all = didEdit(fx, u.app, 'x = 0;', 'x = 1;', { replace_all: true });
    passes(verdict(fx, RM, session(fx, [...u.made, ...all]), checkout(u.dir)), 'replace_all');
    const v = tree(fx);
    const own = didEdit(fx, v.app, SEED, MANY);
    const [use] = call(fx.proj, 'Edit', { file_path: v.app, old_string: 'const v1 = 1;', new_string: 'const v1 = 9;' });
    holds(verdict(fx, RM, session(fx, [...v.made, ...own, use as Row]), checkout(v.dir)), 'a call with no result');
});

test('a checkout git rewrote to CRLF is never read as the run\'s own: the discard asks', () =>
{
    const fx = fixture();
    git(fx.proj, 'config', 'core.autocrlf', 'true');
    const t = tree(fx);
    const crlf = (text: string): string => text.replace(/\n/g, '\r\n');
    assert.strictEqual(fs.readFileSync(t.app, 'utf8'), crlf(SEED), 'git checked the file out with CRLF');
    // As the Edit tool does it: the call carries LF, the file keeps its CRLF ending.
    change(t.app, crlf(MANY));
    const now = Date.now();
    fs.utimesSync(t.app, now / 1000, now / 1000);
    const made = call(fx.proj, 'Edit', { file_path: t.app, old_string: SEED, new_string: MANY }, { at: now - 500, done: now + 100 });
    holds(verdict(fx, RM, session(fx, [...t.made, ...made]), checkout(t.dir)), 'the bytes differ from the replay over HEAD');
});

test('a Write over a file proves nothing about the user\'s lines', () =>
{
    const fx = fixture();
    // A write is judged only outside the project: a worktree of the other repository.
    const beside = fx.at('wt-written');
    const added = gitDid(fx.other, ['worktree', 'add', '-b', 'written', beside]);
    const far = path.join(beside, 'app.js');
    change(far, `${SEED}${'const mine = 1;\n'.repeat(60)}`);
    holds(verdict(fx, OUTSIDE, session(fx, [...added, ...didEdit(fx, far, SEED, MANY)]), write(far)), 'a Write after the run\'s Edit of the user\'s file');
    const t = tree(fx);
    change(t.app, `${SEED}${'const mine = 1;\n'.repeat(60)}`);
    const edited = didEdit(fx, t.app, SEED, MANY);
    holds(verdict(fx, RM, session(fx, [...t.made, ...edited]), checkout(t.dir)), 'a discard of it');
    const text = fs.readFileSync(t.app, 'utf8');
    const approved = call(fx.proj, 'Write', { file_path: t.app, content: text }, { result: { type: 'update', originalFile: `${SEED}mine\n` }, at: Date.now() - 500, done: Date.now() + 100 });
    fs.utimesSync(t.app, Date.now() / 1000, Date.now() / 1000);
    holds(verdict(fx, RM, session(fx, [...t.made, ...approved]), checkout(t.dir)), 'an approved Write over lines the run did not write');
});

test('any refusal holds everything, a push-only one holds nothing', () =>
{
    const fx = fixture();
    const t = tree(fx);
    const own = [...t.made, ...didEdit(fx, t.app, SEED, MANY)];
    passes(verdict(fx, RM, session(fx, own, { prompt: 'Fix it. Do not push.' }), checkout(t.dir)), 'push only');
    for (const prompt of ['Don\'t discard anything, run /review-code first', 'Never discard my work in /src', 'Do not touch /docs or anything in a worktree',
        'Do not discard app.js or /tmp/x', 'do not reset "~/My Files/proj"', 'never touch ~/elsewhere/data'])
        holds(verdict(fx, RM, session(fx, own, { prompt }), checkout(t.dir)), prompt);
});

test('a write in a run worktree passes only where the worktree is newer than the newest message', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-newer');
    const made = gitDid(fx.other, ['worktree', 'add', '-b', 'newer', beside]);
    const fresh = write(path.join(beside, 'fresh.txt'));
    passes(verdict(fx, OUTSIDE, session(fx, made), fresh), 'the control');
    passes(verdict(fx, OUTSIDE, session(fx, [...made, later('ok')]), fresh), 'a go-ahead is not counted');
    for (const word of ['I take it from here', 'The worktree is mine now', 'nicht anfassen', 'back off', 'use another folder', 'yes?', 'ok?'])
        holds(verdict(fx, OUTSIDE, session(fx, [...made, later(word)]), fresh), word);
});

test('a folder of editor tasks, a lost mode and a copied-in file ask', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-minor');
    const added = gitDid(fx.other, ['worktree', 'add', '-b', 'minor', beside]);
    holds(verdict(fx, OUTSIDE, session(fx, added), write(path.join(beside, '.vscode', 'tasks.json'))), '.vscode');
    const copied = path.join(beside, 'copied.txt');
    const at = Date.now();
    fs.writeFileSync(copied, 'theirs\n');
    const span = call(fx.proj, 'Bash', { command: `git -C ${fx.other} worktree add -b minor ${beside}` }, { at: at - 1000, done: at + 1000 });
    const plain = call(fx.other, 'Bash', { command: `git worktree add -b minor ${beside}` }, { at: at - 1000, done: at + 1000 });
    holds(verdict(fx, OUTSIDE, session(fx, [...span, ...plain]), write(copied)), 'a file git does not hold');
    if (process.platform !== 'win32')
    {
        const u = tree(fx);
        const own = didEdit(fx, u.app, SEED, MANY);
        fs.chmodSync(u.app, 0o755);
        holds(verdict(fx, RM, session(fx, [...u.made, ...own]), checkout(u.dir)), 'chmod +x');
    }
});
