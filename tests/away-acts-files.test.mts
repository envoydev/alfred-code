// The data-file, query and scratch-discard rows of the away judge: each row that passes stands beside the one that stops.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, mock } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { dataFile, discardsRead, queryWay, scratchDiscard } from '../stack/hooks/away-acts-files.mts';
import { toolsUntil } from '../stack/hooks/away-acts-tools.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };

const outer = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-files-')));
const home = path.join(outer, 'home');
const P = path.join(home, 'w', 'proj');
const S = path.join(outer, 'scratch');
const COPY = path.join(S, 'copy');
const TREE = path.join(S, 'tree');
const put = (file: string, text: string | Buffer = 'x\n'): string => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const git = (cwd: string, ...args: string[]): void => { spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }); };

fs.mkdirSync(S, { recursive: true });
put(path.join(P, 'a.txt'), 'one\n');
git(P, 'init', '-q');
git(P, 'add', '-A');
git(P, 'commit', '-qm', 'first');
put(path.join(P, 'a.txt'), 'two\n');
git(P, 'commit', '-qam', 'second');
git(P, 'branch', 'side');
git(P, 'tag', 'v1');
git(S, 'clone', '-q', P, COPY);
git(P, 'worktree', 'add', '-q', '-b', 'tree-side', TREE);
for (const dir of [COPY, TREE]) { put(path.join(dir, 'a.txt'), 'changed\n'); put(path.join(dir, 'new.txt')); }
// A folder whose `.git` names another repository, one whose `.git` names another worktree, and one whose config moves its tree.
put(path.join(S, 'x', '.git'), `gitdir: ${path.join(P, '.git')}\n`);
put(path.join(S, 'y', '.git'), `gitdir: ${path.join(P, '.git', 'worktrees', 'tree')}\n`);
git(S, 'init', '-q', 'z');
git(path.join(S, 'z'), 'config', 'core.worktree', P);
git(S, 'clone', '-q', P, 'linked');
fs.rmSync(path.join(S, 'linked', 'a.txt'));
fs.linkSync(path.join(P, 'a.txt'), path.join(S, 'linked', 'a.txt'));
fs.symlinkSync(P, path.join(S, 'link'));
process.env.HOME = home;
process.env.CLAUDE_PROJECT_DIR = P;
delete process.env.CDPATH;
// A runner may set git's own settings by the environment, and a preset one stops a discard.
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];
after(() => fs.rmSync(outer, { recursive: true, force: true }));

const tools = () => toolsUntil(performance.now() + 3000);
const fill = (text: string): string => text.replace(/\{(P|S|COPY|TREE)\}/g, (_all, name: string) => ({ P, S, COPY, TREE })[name] as string);
const payload = { scratchpad_dir: S, cwd: P };
const discard = (command: string, count = 1): string =>
{
    const read = discardsRead(fill(command), P, count);
    return read ? scratchDiscard({ cwds: read.dirs, calls: read.calls, whole: true, payload }, tools()).answer : 'stop';
};
const table = (rows: (string | [string, number])[], answer: 'pass' | 'stop'): void =>
{
    const off = rows.map((row) => (Array.isArray(row) ? row : [row, 1] as [string, number])).filter(([command, count]) => discard(command, count) !== answer);
    assert.deepStrictEqual(off.map(([command]) => command), []);
};

// Made-up addresses on a domain that is not reserved.
const people = (n: number): string => Array.from({ length: n }, (_v, i) => `person${i}@madeup-corp.com`).join('\n');
const numbers = (bytes: number): string => `[${'12, '.repeat(Math.ceil(bytes / 4))}1]`;
const data = (file: string, asked: { offset?: number; limit?: number } = {}): string => dataFile(file, asked, tools()).answer;

test('a data file passes where it holds no personal data', () =>
{
    assert.strictEqual(data(put(path.join(P, 'n.json'), numbers(200 * 1024))), 'pass');
    assert.strictEqual(data(put(path.join(P, 'late.json'), `${numbers(200 * 1024)}\n${people(30)}`)), 'stop');
    assert.strictEqual(data(put(path.join(P, 'dump.sql'), 'select 1;\n')), 'pass');
    assert.strictEqual(data(put(path.join(P, 'x.dump.sql'), people(30))), 'stop');
    assert.strictEqual(data(put(path.join(P, 'part-1.jsonl'), `${'{"a":1}\n'.repeat(40_000)}${people(30)}`)), 'stop');
    assert.strictEqual(data(put(path.join(P, 'n19.csv'), people(19))), 'pass');
    assert.strictEqual(data(put(path.join(P, 'n20.csv'), people(20))), 'stop');
});

test('over 5 MB it gets a way, or the asked lines are judged', () =>
{
    const clean = put(path.join(P, 'big.json'), '{"a": 1}\n'.repeat(700_000));
    const way = dataFile(clean, {}, tools());
    assert.ok(way.answer === 'way' && /offset and limit/.test(way.way), JSON.stringify(way));
    assert.strictEqual(data(clean, { offset: 1, limit: 80 }), 'pass');
    const dirty = put(path.join(P, 'big-people.json'), `${people(30)}\n${'{"a": 1}\n'.repeat(700_000)}`);
    assert.strictEqual(data(dirty, { offset: 1, limit: 80 }), 'stop');
    assert.strictEqual(data(dirty, { offset: 100, limit: 80 }), 'pass');
    assert.strictEqual(data(dirty, { limit: 80 }), 'stop');
    assert.strictEqual(data(put(path.join(P, 'one-line.json'), numbers(6 * 1024 * 1024)), { offset: 1, limit: 80 }), 'stop');
    for (const asked of [{ offset: -5, limit: 80 }, { offset: 1, limit: 0 }]) assert.strictEqual(data(clean, asked), 'stop', JSON.stringify(asked));
});

test('a file that cannot be judged stops', () =>
{
    assert.strictEqual(data(put(path.join(P, 'nul.csv'), 'a\0b')), 'stop');
    assert.strictEqual(data(path.join(P, 'none.csv')), 'stop');
    assert.strictEqual(data(P), 'stop');
    const shrinks = put(path.join(P, 'shrinks.csv'), 'a,b\n');
    const spy = mock.method(fs, 'readSync', () => 0);
    try { assert.strictEqual(data(shrinks), 'stop'); }
    finally { spy.mock.restore(); }
});

test('a query gets a way that names what to take out', () =>
{
    const way = queryWay(['applyDiscount', 'src/pricing.js']);
    assert.ok(way.answer === 'way' && /'applyDiscount'/.test(way.way) && !way.unless, JSON.stringify(way));
    const lines = queryWay([]);
    assert.ok(lines.answer === 'way' && /lines of code/.test(lines.way), JSON.stringify(lines));
});

test('a discard in a scratch clone or worktree passes', POSIX, () =>
{
    for (const dir of ['{COPY}', '{TREE}'])
    {
        table(['checkout -- a.txt', 'checkout a.txt', 'restore a.txt', 'restore --staged --worktree a.txt', 'reset --hard', 'reset --hard HEAD', 'clean -fdx', 'checkout --detach HEAD~1',
            'checkout -f --detach HEAD~1'].map((verb) => `cd ${dir} && git ${verb}`), 'pass');
        table([`git -C ${dir} checkout -- a.txt`, `git --no-pager -C ${dir} reset --hard`], 'pass');
    }
    table([
        'cd {TREE} && git clean -fd', 'for f in a b; do echo $f; done; git -C {COPY} checkout -- a.txt', 'git -C {COPY} checkout -- a.txt; for f in a b; do cat $f; done',
        'git -C {COPY} status --short; git -C {COPY} clean -fd', 'git -C {COPY} clean -fd > /dev/null',
    ], 'pass');
});

test('a discard that reaches past the scratchpad, moves a ref or is not read in full stops', POSIX, () =>
{
    table([
        'git -C {TREE} stash drop', 'git -C {TREE} stash clear', 'git -C {TREE} branch -D side', 'git -C {TREE} tag -d v1', 'git -C {TREE} reset --hard HEAD~1',
        'git -C {TREE} checkout -B side', 'git -C {TREE} checkout side', 'git -C {TREE} checkout -f', 'git -C {COPY} stash drop', 'git worktree remove --force {TREE}',
        'git checkout -- a.txt', 'git -C {P} checkout -- a.txt', 'git -C {S}/link clean -fd', 'git -C {S}/x reset --hard', 'git -C {S}/y reset --hard', 'git -C {S}/z reset --hard',
        'git -C {S}/linked checkout -- a.txt', 'git -C {S}/linked reset --hard',
        'git -C {COPY} reset --har HEAD~1', 'git -C {COPY} checkout --orph x', 'git -C {COPY} checkout --detac', 'git -C {COPY} clean -ffdx', 'git -C {COPY} clean -f -f -d',
        'git -C {COPY} clean -fd -e a', 'git -C {COPY} restore --pathspec-from-file=l', 'git -C {COPY} checkout --recurse-sub -- a.txt',
        'git --git-dir=.git --work-tree={S} clean -fd', 'GIT_DIR=.git git -C {COPY} reset --hard', 'git -c core.worktree={P} -C {COPY} clean -fd',
        'cd {S}/none; git clean -fd', 'for d in {COPY}; do git -C $d clean -fd; done', 'for d in {COPY} {P}; do git -C $d clean -fd; done', 'for d in {P}; do cd $d; done; git clean -fd',
        'for d in {P}; do D=$d; done; git -C $D clean -fd', 'echo {P} | while read -r d; do git -C $d clean -fd; done', 'echo {P} | xargs -I{} git -C {} clean -fd',
        'find {P} -maxdepth 0 -exec git -C {} clean -fd \\;',
        // What stands before a discard must change nothing it is judged by.
        'echo "gitdir: {P}/.git" > {S}/copy/.git; git -C {COPY} clean -fd', 'rm -rf {COPY} && ln -s {P} {COPY}; git -C {COPY} clean -fd',
        'git -C {COPY} config core.worktree {P}; git -C {COPY} clean -fd', 'sed -i s/a/b/ {COPY}/.git/config; git -C {COPY} clean -fd',
        // Nor may what stands after it do what is not known.
        'git -C {COPY} clean -fd; ./deploy.sh', 'git -C {COPY} clean -fd; npm run build', 'git -C {COPY} clean -fd; echo x > {P}/a.txt', 'git -C {COPY} clean -fd; $C',
        'cd {COPY} && git checkout -- a.txt && git push', '\\cd {P}; git -C {COPY} clean -fd',
        // Nor inside a branch, behind `!`, beside `&`, through a glob or through a name a glob gave.
        'if cd {COPY}; then git clean -fd; fi', '! git -C {COPY} clean -fd', 'git -C {COPY} clean -fd & ls', 'git -C {S}/cop* clean -fd', 'for d in {S}/cop*; do git -C $d clean -fd; done',
        'cd {COPY} && git checkout -- *.txt', 'git -C {COPY} checkout -- a.tx?', 'if true; then echo x > {P}/a.txt; fi; git -C {COPY} clean -fd', 'ls {S}/c* & git -C {COPY} clean -fd',
        'mkdir -p {S}/n && cd {S}/n && git clean -fd', 'git -C {S}/link/.. clean -fd',
    ], 'stop');
    table([['git -C {COPY} clean -fd; git clean -fd', 2], ['git -C {COPY} clean -fd', 2]], 'stop');
});

test('the hook\'s own GIT_DIR stops a discard and its editor does not', POSIX, () =>
{
    process.env.GIT_EDITOR = 'true';
    assert.strictEqual(discard('git -C {COPY} checkout -- a.txt'), 'pass');
    delete process.env.GIT_EDITOR;
    for (const [name, value] of [['GIT_DIR', path.join(P, '.git')], ['GIT_CONFIG_COUNT', '0']] as const)
    {
        process.env[name] = value;
        try { assert.strictEqual(discard('git -C {COPY} checkout -- a.txt'), 'stop', name); }
        finally { delete process.env[name]; }
    }
});
