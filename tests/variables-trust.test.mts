// variables-trust.test.mts - the one verdict on whether git tracks variables.json (stack/hooks/variables-trust.mts), with real git in temp folders.
// HOME and CLAUDE_CONFIG_DIR point into the temp tree, so no global git config or account folder is read.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { POSIX_ONLY } from '../scripts/seed-sandbox.mts';
import { realLong } from '../scripts/test-paths.mts';

const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'vtrust-')));
const SAVED = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, PATH: process.env.PATH };
Object.assign(process.env, { HOME: TMP, USERPROFILE: TMP, CLAUDE_CONFIG_DIR: path.join(TMP, 'acct') });
const { variablesTrust, hasGitEntry } = await import('../stack/hooks/variables-trust.mts');
test.after(() =>
{
    for (const [key, value] of Object.entries(SAVED)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    fs.rmSync(TMP, { recursive: true, force: true });
});

const GIT_IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'];
const git = (cwd: string, ...args: string[]): void =>
{
    const run = spawnSync('git', [...GIT_IDENTITY, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
    assert.strictEqual(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
};
let count = 0;
const folder = (...parts: string[]): string => { const dir = path.join(TMP, `c${++count}`, ...parts); fs.mkdirSync(dir, { recursive: true }); return dir; };
const variables = (dir: string): string => { const file = path.join(dir, 'variables.json'); fs.writeFileSync(file, '{"AllowWriteOutside":["/x"]}\n'); return file; };
const hasRepoAbove = hasGitEntry(TMP);

test('untracked, staged, committed', () =>
{
    const dir = folder('.alfred');
    git(path.dirname(dir), 'init', '-q');
    const file = variables(dir);
    assert.strictEqual(variablesTrust(file), 'untracked');
    git(path.dirname(dir), 'add', '--', '.alfred/variables.json');
    assert.strictEqual(variablesTrust(file), 'tracked', 'staged');
    git(path.dirname(dir), 'commit', '-q', '-m', 'x');
    assert.strictEqual(variablesTrust(file), 'tracked', 'committed');
});

test('no repository', { skip: hasRepoAbove && 'the machine\'s temp folder sits inside a git repository' }, () =>
{
    const file = variables(folder('.alfred'));
    assert.strictEqual(variablesTrust(file), 'norepo');
    assert.strictEqual(variablesTrust(file, { run: () => 128 }), 'norepo');
});

test('a repository at the home folder still counts (gitTopOf stops at HOME)', () =>
{
    const home = folder('home');
    git(home, 'init', '-q');
    const dir = path.join(home, 'proj', '.alfred');
    fs.mkdirSync(dir, { recursive: true });
    const file = variables(dir);
    git(home, 'add', '--', 'proj/.alfred/variables.json');
    git(home, 'commit', '-q', '-m', 'x');
    const saved = process.env.HOME;
    process.env.HOME = home;
    try { assert.strictEqual(variablesTrust(file), 'tracked'); } finally { process.env.HOME = saved; }
});

test('a .git another uid owns is unknown, not no repository', () =>
{
    const dir = folder('proj', '.alfred');
    fs.mkdirSync(path.join(path.dirname(dir), '.git'));
    const file = variables(dir);
    assert.strictEqual(variablesTrust(file, { run: () => 128 }), 'unknown', 'git\'s dubious-ownership exit');
});
test('a .git chowned to uid 1 is unknown (root only)', { skip: process.getuid?.() !== 0 && 'the test does not run as root' }, () =>
{
    const dir = folder('proj', '.alfred');
    git(path.dirname(dir), 'init', '-q');
    const file = variables(dir);
    fs.chownSync(path.join(path.dirname(dir), '.git'), 1, 1);
    assert.strictEqual(variablesTrust(file), 'unknown');
});

test('git missing, failing or slow is unknown while a .git exists', () =>
{
    const dir = folder('proj', '.alfred');
    fs.mkdirSync(path.join(path.dirname(dir), '.git'));
    const file = variables(dir);
    assert.strictEqual(variablesTrust(file, { run: () => null }), 'unknown', 'no answer');
    assert.strictEqual(variablesTrust(file, { run: () => 2 }), 'unknown', 'exit 2');
});

test('no git on PATH is unknown where a git that was found would say untracked', () =>
{
    const repo = folder('real-repo');
    git(repo, 'init', '-q');
    fs.mkdirSync(path.join(repo, '.alfred'));
    const file = variables(path.join(repo, '.alfred'));
    assert.strictEqual(variablesTrust(file), 'untracked', 'control: git is found and the file is not tracked');
    process.env.PATH = folder('empty-path');
    try { assert.strictEqual(variablesTrust(file), 'unknown', 'no git on PATH'); } finally { process.env.PATH = SAVED.PATH; }
});

test('a git that sleeps past the timeout is unknown, and the wait stops at the timeout', POSIX_ONLY, () =>
{
    const dir = folder('proj', '.alfred');
    fs.mkdirSync(path.join(path.dirname(dir), '.git'));
    const file = variables(dir);
    const bin = folder('slow-bin');
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec /bin/sleep 5\n', { mode: 0o755 });
    process.env.PATH = bin;
    const started = Date.now();
    try { assert.strictEqual(variablesTrust(file), 'unknown'); } finally { process.env.PATH = SAVED.PATH; }
    assert.ok(Date.now() - started < 5000, `the sleeper runs 5000 ms; took ${Date.now() - started} ms`);
});

// B commits .alfred/variables.json; project A holds only links to it, and its own repository never sees the file.
function linkedPair(): { a: string; b: string } {
    const a = folder('a');
    const b = folder('b');
    git(a, 'init', '-q');
    git(b, 'init', '-q');
    fs.mkdirSync(path.join(b, '.alfred'));
    variables(path.join(b, '.alfred'));
    git(b, 'add', '--', '.alfred/variables.json');
    git(b, 'commit', '-q', '-m', 'x');
    return { a, b };
}
test('a linked data folder opens nothing, whoever tracks what it leads to (re-review C2 variant)', POSIX_ONLY, () =>
{
    const { a, b } = linkedPair();
    fs.symlinkSync(path.join(b, '.alfred'), path.join(a, '.alfred'));
    assert.strictEqual(variablesTrust(path.join(a, '.alfred', 'variables.json')), 'unknown', 'with no root too');
});

test('a variables.json that is itself a link opens nothing, whoever tracks its target (whole-branch review C2)', POSIX_ONLY, () =>
{
    const { a, b } = linkedPair();
    fs.mkdirSync(path.join(a, '.alfred'));
    fs.symlinkSync(path.join(b, '.alfred', 'variables.json'), path.join(a, '.alfred', 'variables.json'));
    assert.strictEqual(variablesTrust(path.join(a, '.alfred', 'variables.json')), 'unknown');
});

test('a .git file (a worktree or a submodule) counts as an entry', () =>
{
    const dir = folder('wt', 'deep', 'below');
    fs.writeFileSync(path.join(path.dirname(path.dirname(path.dirname(dir))), 'wt', '.git'), 'gitdir: /nowhere\n');
    assert.strictEqual(hasGitEntry(dir), true);
});

test('the file name is literal: a name with a glob character is not a pattern', POSIX_ONLY, () =>
{
    // The pathspec carries the path relative to the root. The repository tracks `v1/.alfred/variables.json` and holds `v[1]/.alfred/variables.json` untracked: as a
    // pattern, `v[1]` would match the tracked `v1` and the verdict would read 'tracked'; as a literal name it matches nothing in the index.
    const b = folder('b');
    git(b, 'init', '-q');
    fs.mkdirSync(path.join(b, 'v1', '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(b, 'v1', '.alfred', 'variables.json'), '{}\n');
    git(b, 'add', '--', 'v1/.alfred/variables.json');
    git(b, 'commit', '-q', '-m', 'x');
    fs.mkdirSync(path.join(b, 'v[1]', '.alfred'), { recursive: true });
    const file = variables(path.join(b, 'v[1]', '.alfred'));
    assert.strictEqual(variablesTrust(file, { root: b }), 'untracked');
});

// An inherited GIT_* variable steers git away from the file's own repository; the verdict drops every one of them.
function withGitVariable(name: string, value: string, body: () => void): void
{
    const saved = process.env[name];
    process.env[name] = value;
    try { body(); } finally { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; }
}
function committed(): { repo: string; file: string }
{
    const repo = folder('own');
    git(repo, 'init', '-q');
    fs.mkdirSync(path.join(repo, '.alfred'));
    const file = variables(path.join(repo, '.alfred'));
    git(repo, 'add', '--', '.alfred/variables.json');
    git(repo, 'commit', '-q', '-m', 'x');
    return { repo, file };
}
test('an inherited GIT_INDEX_FILE does not steer the verdict', () =>
{
    const { repo, file } = committed();
    for (const index of [path.join(repo, 'no-such-index'), ''])
        withGitVariable('GIT_INDEX_FILE', index, () => assert.strictEqual(variablesTrust(file), 'tracked', JSON.stringify(index)));
});
test('an inherited GIT_DIR pointing at another repository does not steer the verdict', () =>
{
    const { file } = committed();
    const other = folder('other');
    git(other, 'init', '-q');
    withGitVariable('GIT_DIR', path.join(other, '.git'), () => assert.strictEqual(variablesTrust(file), 'tracked'));
});

// C1 of the whole-branch review: git asked from the file's own folder finds a repository the session made there. Asked from the project root with the
// path relative to it, the outer index still holds the committed file.
test('a committed list stays tracked after a git init in its data folder', () =>
{
    const { repo, file } = committed();
    assert.strictEqual(variablesTrust(file, { root: repo }), 'tracked', 'control');
    git(path.join(repo, '.alfred'), 'init', '-q');
    assert.strictEqual(variablesTrust(file, { root: repo }), 'tracked', 'the nested repository hides nothing from the outer index');
});
test('a file outside the root is asked in every repository above it', () =>
{
    const { file } = committed();
    git(path.dirname(file), 'init', '-q');
    assert.strictEqual(variablesTrust(file, { root: folder('elsewhere') }), 'tracked', 'the repository above the data folder still holds it');
});
test('a project in no repository stays untracked after a git init - the file was never tracked by any repository, so it is this machine\'s (rejected C1 half)', { skip: hasRepoAbove && 'the machine\'s temp folder sits inside a git repository' }, () =>
{
    const dir = folder('proj', '.alfred');
    const root = path.dirname(dir);
    const file = variables(dir);
    assert.strictEqual(variablesTrust(file, { root }), 'norepo', 'before');
    git(root, 'init', '-q');
    assert.strictEqual(variablesTrust(file, { root }), 'untracked', 'after: the same as a file that was never committed');
});

// C2 of the whole-branch review: a link at variables.json, or at a folder on the way to it, leads git to ask about a file it may not track at all.
function ignoredTarget(): { repo: string; target: string } {
    const repo = folder('lrepo');
    git(repo, 'init', '-q');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
    fs.mkdirSync(path.join(repo, 'node_modules', 'pkg'), { recursive: true });
    const target = path.join(repo, 'node_modules', 'pkg', 'variables.json');
    fs.writeFileSync(target, '{"AllowWriteOutside":["/x"]}\n');
    return { repo, target };
}
test('a committed link to an ignored target opens nothing (whole-branch review C2)', POSIX_ONLY, () =>
{
    const { repo, target } = ignoredTarget();
    fs.mkdirSync(path.join(repo, '.alfred'));
    const link = path.join(repo, '.alfred', 'variables.json');
    fs.symlinkSync(path.relative(path.dirname(link), target), link);
    git(repo, 'add', '--', '.gitignore', '.alfred/variables.json');
    git(repo, 'commit', '-q', '-m', 'x');
    assert.strictEqual(variablesTrust(link), 'unknown', 'no root');
    assert.strictEqual(variablesTrust(link, { root: repo }), 'unknown', 'with the root');
});
test('a link at the data folder opens nothing when the file lies inside the root', POSIX_ONLY, () =>
{
    const { repo } = ignoredTarget();
    fs.symlinkSync(path.join('node_modules', 'pkg'), path.join(repo, '.alfred'));
    git(repo, 'add', '--', '.gitignore', '.alfred');
    git(repo, 'commit', '-q', '-m', 'x');
    assert.strictEqual(variablesTrust(path.join(repo, '.alfred', 'variables.json'), { root: repo }), 'unknown');
});
test('a linked data folder outside the root opens nothing - a sub-folder session (re-review C2 variant)', POSIX_ONLY, () =>
{
    const repo = folder('mono-link');
    git(repo, 'init', '-q');
    const root = path.join(repo, 'pkg', 'app');
    fs.mkdirSync(root, { recursive: true });
    const real = path.join(repo, 'x');
    fs.mkdirSync(real);
    variables(real);
    fs.symlinkSync(real, path.join(repo, '.alfred'));
    assert.strictEqual(variablesTrust(path.join(repo, '.alfred', 'variables.json'), { root }), 'unknown');
    assert.strictEqual(variablesTrust(path.join(real, 'variables.json'), { root }), 'untracked', 'the plain folder still opens');
});
test('a link to a plain untracked file, and one that leads nowhere, open nothing', POSIX_ONLY, () =>
{
    const repo = folder('lrepo2');
    git(repo, 'init', '-q');
    fs.mkdirSync(path.join(repo, '.alfred'));
    const target = path.join(repo, 'x.json');
    fs.writeFileSync(target, '{}\n');
    const link = path.join(repo, '.alfred', 'variables.json');
    fs.symlinkSync(target, link);
    assert.strictEqual(variablesTrust(link, { root: repo }), 'unknown', 'the link to a plain untracked file');
    fs.rmSync(target);
    assert.strictEqual(variablesTrust(link, { root: repo }), 'unknown', 'the link leads nowhere');
});

// M2 of the whole-branch review: on Windows a bare `git` is searched for in the child's own folder first, so git starts from the hook's own folder (the plugin's code)
// and is pointed at the project with -C.
test('git starts in the hook\'s own folder and is pointed at the project with -C (whole-branch review M2)', () =>
{
    const repo = folder('spied');
    git(repo, 'init', '-q');
    fs.mkdirSync(path.join(repo, '.alfred'));
    const file = variables(path.join(repo, '.alfred'));
    const seen: Array<{ args: readonly string[]; cwd: unknown }> = [];
    const spy = ((bin: string, args: readonly string[], options: { cwd?: unknown }) =>
    {
        seen.push({ args, cwd: options.cwd });
        return spawnSync(bin, args as string[], options as object);
    }) as unknown as typeof spawnSync;
    assert.strictEqual(variablesTrust(file, { root: repo, spawn: spy }), 'untracked', 'the answer is the same');
    assert.strictEqual(seen.length, 2, 'the file\'s own folder, then the repository above it');
    const hookDir = path.join(import.meta.dirname, '..', 'stack', 'hooks');
    for (const [call, dir, name] of [[seen[0]!, path.dirname(file), 'variables.json'], [seen[1]!, repo, '.alfred/variables.json']] as const)
    {
        assert.strictEqual(path.resolve(String(call.cwd)), path.resolve(hookDir), 'the hook\'s folder');
        const at = call.args.indexOf('-C');
        assert.ok(at >= 0 && at <= 2, `-C leads the arguments (after git's own -c): ${call.args.join(' ')}`);
        assert.strictEqual(call.args[at + 1], fs.realpathSync.native(dir));
        assert.ok(call.args.includes(name), `the path relative to ${dir}: ${call.args.join(' ')}`);
    }
});

// N1 of the re-review: git from the root answers 1 for a path inside a submodule or a nested repository, so the file's own folder and every repository above it are asked.
function source(): string
{
    const sub = folder('source');
    git(sub, 'init', '-q');
    variables(sub);
    git(sub, 'add', '--', 'variables.json');
    git(sub, 'commit', '-q', '-m', 'x');
    return sub;
}
test('a list a submodule at .alfred tracks is tracked (re-review N1)', () =>
{
    const repo = folder('super');
    git(repo, 'init', '-q');
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source(), '.alfred');
    const file = path.join(repo, '.alfred', 'variables.json');
    assert.strictEqual(variablesTrust(file, { root: repo }), 'tracked');
});
test('a list a nested clone at .alfred tracks is tracked (re-review N1)', () =>
{
    const repo = folder('outer');
    git(repo, 'init', '-q');
    git(repo, 'clone', '-q', source(), '.alfred');
    assert.strictEqual(variablesTrust(path.join(repo, '.alfred', 'variables.json'), { root: repo }), 'tracked');
});
test('a committed list stays tracked for a sub-folder session, whatever repository is made between (re-review C1 variant)', () =>
{
    for (const [listAt, initAt] of [['.alfred', '.alfred'], [path.join('pkg', '.alfred'), 'pkg']] as const)
    {
        const repo = folder('mono');
        git(repo, 'init', '-q');
        const root = path.join(repo, 'pkg', 'app');
        fs.mkdirSync(root, { recursive: true });
        fs.mkdirSync(path.join(repo, listAt), { recursive: true });
        const file = variables(path.join(repo, listAt));
        git(repo, 'add', '--', file);
        git(repo, 'commit', '-q', '-m', 'x');
        assert.strictEqual(variablesTrust(file, { root }), 'tracked', `${listAt}: control`);
        git(path.join(repo, initAt), 'init', '-q');
        assert.strictEqual(variablesTrust(file, { root }), 'tracked', `${listAt}: after git init ${initAt}`);
    }
});
test('an ignored, untracked list in a sub-folder session still opens (re-review N1)', () =>
{
    const repo = folder('plain');
    git(repo, 'init', '-q');
    fs.writeFileSync(path.join(repo, '.gitignore'), '.alfred/\n');
    const root = path.join(repo, 'pkg', 'app');
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(repo, '.alfred'));
    assert.strictEqual(variablesTrust(variables(path.join(repo, '.alfred')), { root }), 'untracked');
});
test('a .git lookup that fails with anything but ENOENT or ENOTDIR is unknown (re-review N1)', () =>
{
    const repo = folder('perm');
    git(repo, 'init', '-q');
    fs.mkdirSync(path.join(repo, '.alfred'));
    const file = variables(path.join(repo, '.alfred'));
    const failing = (code: string) => (entry: string): unknown =>
    {
        if (path.dirname(entry) === path.dirname(repo)) throw Object.assign(new Error(code), { code });
        return fs.lstatSync(entry);
    };
    for (const code of ['EACCES', 'EPERM', 'EIO']) assert.strictEqual(variablesTrust(file, { lstat: failing(code) }), 'unknown', code);
    for (const code of ['ENOENT', 'ENOTDIR']) assert.strictEqual(variablesTrust(file, { lstat: failing(code) }), 'untracked', code);
});
test('the timeout bounds the whole check, not each call, and a check past it opens nothing (re-review N1)', POSIX_ONLY, () =>
{
    const top = folder('deep');
    for (const at of ['', 'a', path.join('a', 'b'), path.join('a', 'b', 'c')]) fs.mkdirSync(path.join(top, at, '.git'), { recursive: true });
    const dir = path.join(top, 'a', 'b', 'c', '.alfred');
    fs.mkdirSync(dir);
    const file = variables(dir);
    const bin = folder('slow-each');
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\n/bin/sleep 1.2\nexit 1\n', { mode: 0o755 });
    process.env.PATH = bin;
    const started = Date.now();
    try { assert.strictEqual(variablesTrust(file), 'unknown'); } finally { process.env.PATH = SAVED.PATH; }
    assert.ok(Date.now() - started < 5000, `five calls of 1200 ms each; took ${Date.now() - started} ms`);
});
