// The removal check's everyday spellings, and its quiet where nothing is lost (T13 fix pass 3, the third review's D1).
// Every command here is judged as text; none is run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, RM, bash, fixture, gitDid, holds, passes, repo, session, verdict, type Fixture } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });

let trees = 0;
function tree(fx: Fixture, under = '.worktrees'): { dir: string; app: string; name: string }
{
    const name = `w${++trees}`;
    const dir = path.join(fx.proj, ...under.split('/'), name);
    gitDid(fx.proj, ['worktree', 'add', '-b', `run-${name}`, dir]);
    return { dir, app: path.join(dir, 'app.js'), name };
}
const change = (file: string, text = MANY): void => fs.writeFileSync(file, text);
const off = (fx: Fixture): ReturnType<typeof session> => session(fx, [], { auto: false });
const judged = (fx: Fixture, command: string, env: Record<string, string> = {}): string => verdict(fx, RM, off(fx), bash(command), { env });
const spellings = (name: string): string[] => [
    `git worktree remove --force ${name}`, `git worktree remove --forc .worktrees/${name}`, `git worktree remove --f .worktrees/${name}`,
    'for w in .worktrees/*; do git worktree remove --force $w; done', 'for w in .worktrees/*; do rm -rf "$w"; done',
    'rm -rf .worktrees/w*', `rm -rf .worktrees/{${name},none}`, `rm --recur .worktrees/${name}`, 'rm -rf .worktrees', 'rm -rf .worktrees/*',
    `rm -rf "$SOMEWHERE/${name}"`, 'git worktree remove --force "$(cat list)"', 'for w in $LIST; do git worktree remove --force "$w"; done',
];
// An `rm` with a word that cannot be read, in a command that names no worktree's folder.
const UNNAMED = ['rm -rf "$BUILD_DIR"', 'rm -rf "$TMP/x"', 'rm -rf $(mktemp -d)', 'd=$(mktemp -d); rm -rf "$d"', 'rm -rf "$SOMEWHERE/x"'];

test('a dirty worktree asks in every everyday spelling', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    for (const command of spellings(t.name)) holds(judged(fx, command), command);
    const deep = tree(fx, '.claude/worktrees/deep');
    change(deep.app);
    holds(judged(fx, 'rm -rf .claude'), 'two levels down');
});

test('a clean worktree stays quiet in every spelling, and so does what loses no work', () =>
{
    const fx = fixture();
    change(path.join(fx.proj, '.gitignore'), '*.log\n.worktrees/\nnode_modules/\ndist/\n');
    git(fx.proj, 'add', '.gitignore');
    git(fx.proj, 'commit', '-qm', 'ignore');
    const t = tree(fx);
    change(path.join(t.dir, 'build.log'), 'x\n');
    fs.mkdirSync(path.join(fx.proj, 'node_modules'));
    fs.symlinkSync(path.join(fx.proj, 'node_modules'), path.join(t.dir, 'node_modules'), 'dir');
    for (const command of spellings(t.name)) passes(judged(fx, command), command);
    const many = path.join(fx.proj, 'many');
    fs.mkdirSync(many);
    for (let i = 0; i < 5000; i++) fs.writeFileSync(path.join(many, `f${i}`), 'x');
    const temp = repo(fx.at('tmp-area', 'x'));
    for (const command of ['rm -rf dist node_modules', 'rm -rf many', `rm -rf ${temp}`]) passes(judged(fx, command), command);
    const dirty = tree(fx);
    change(dirty.app);
    passes(judged(fx, `rm -rf .worktrees/${t.name}`), 'only another worktree is dirty');
    passes(judged(fx, `git worktree remove --force .worktrees/${t.name}`), 'the clean one named');
});

test('an rm of a word that cannot be read judges only the worktrees the command names', () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    for (const command of UNNAMED) passes(judged(fx, command), command);
    for (const command of [`rm -rf "$ROOT/${t.name}"`, 'cd .worktrees && rm -rf "$w"']) holds(judged(fx, command), command);
    // A worktree beside the repository: its parent folder's name counts, the repository's own does not.
    const beside = fx.at('trees', 'feature');
    gitDid(fx.proj, ['worktree', 'add', '-b', 'beside', beside]);
    change(path.join(beside, 'app.js'));
    holds(judged(fx, 'rm -rf "$HOME/trees/$b"'), 'the parent folder stands');
    const top = path.join(fx.proj, 'inside');
    gitDid(fx.proj, ['worktree', 'add', '-b', 'inside', top]);
    change(path.join(top, 'app.js'));
    passes(judged(fx, 'rm -rf "$BUILD/proj/out"'), 'the repository\'s own name counts for nothing');
    holds(judged(fx, 'rm -rf "$BUILD/inside"'), 'the folder name stands');
});

// A `git` on PATH that fails, or sleeps before `status`.
function fakeGit(fx: Fixture, body: string): Record<string, string>
{
    const bin = fx.at('bin');
    fs.mkdirSync(bin, { recursive: true });
    const real = String(process.env.PATH).split(path.delimiter).map((dir) => path.join(dir, 'git')).find((file) => fs.existsSync(file)) as string;
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${body.split('REAL').join(real)}\n`, { mode: 0o755 });
    return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

test('a broken git asks only for a removal of a worktree, and a hanging one is bounded', { skip: process.platform === 'win32' }, () =>
{
    const fx = fixture();
    const t = tree(fx);
    change(t.app);
    const broken = fakeGit(fx, 'exit 1');
    passes(judged(fx, 'rm -rf dist', broken), 'no worktree named');
    holds(judged(fx, `git worktree remove --force .worktrees/${t.name}`, broken), 'a worktree removal');
    holds(judged(fx, `rm -rf .worktrees/${t.name}`, broken), 'a target with a .git file');
    for (let i = 0; i < 4; i++) tree(fx);
    const slow = fakeGit(fx, 'case "$*" in *status*) sleep 4;; esac\nexec REAL "$@"');
    const started = Date.now();
    holds(judged(fx, 'rm -rf .worktrees', slow), 'past the deadline');
    assert.ok(Date.now() - started < 18000, `${Date.now() - started} ms`);
});
