// Cursor rule files, Task 5: a local install's `.git/info/exclude` lines (install/cursor-rules/exclude.mts).
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as realRuntime from '../scripts/install/runtime.mts';
import { EXCLUDE_COMMENT } from '../scripts/install/cursor-rules/constants.mts';
import { ownExcludeLines, ownExcludes, syncExcludes } from '../scripts/install/cursor-rules/exclude.mts';
import type { Runtime } from '../scripts/install/cursor-rules/types.mts';
import { POSIX_NOT_ROOT } from '../scripts/cursor-rules-sync-fixture.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-exclude-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const rt: Runtime = realRuntime;
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
let seq = 0;
// A temp repository (or plain folder) with its real path, since git prints the real one.
const make = (repo = true): string =>
{
    const root = path.join(TMP, `p-${seq++}`);
    fs.mkdirSync(root, { recursive: true });
    if (repo) git(root, 'init', '-q');
    return fs.realpathSync.native(root);
};
const excludeFile = (root: string): string => path.join(root, '.git', 'info', 'exclude');
const readExclude = (root: string): string => fs.readFileSync(excludeFile(root), 'utf8');
const pair = (name: string, prefix = ''): string => `${EXCLUDE_COMMENT}\n/${prefix}.cursor/rules/${name}.mdc\n`;
const put = (root: string, rel: string, text = 'x\n'): void => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const sync = (projectRoot: string, want: string[], runtime: Runtime = rt) =>
{
    const lines: string[] = [];
    syncExcludes({ projectRoot, rt: runtime, want, log: (line) => lines.push(line) });
    return lines;
};

test('exclude: want [a, b] adds two pairs and git status hides the files', () =>
{
    const root = make();
    put(root, '.cursor/rules/a.mdc');
    put(root, '.cursor/rules/b.mdc');
    assert.ok(git(root, 'status', '--porcelain', '-uall').includes('.cursor/rules/a.mdc'));
    assert.deepStrictEqual(sync(root, ['a', 'b']), []);
    assert.ok(readExclude(root).endsWith(pair('a') + pair('b')));
    assert.strictEqual(git(root, 'status', '--porcelain', '-uall').includes('.cursor'), false);
});

// A linked worktree (a real `git worktree add`) of a repository with one commit; its real path.
const linked = (root: string): string =>
{
    git(root, 'commit', '-q', '--allow-empty', '-m', 'x');
    const wt = path.join(TMP, `wt-${seq++}`);
    git(root, 'worktree', 'add', '-q', wt);
    return fs.realpathSync.native(wt);
};

// Review M5, then N1: a linked worktree shares the main checkout's exclude file, so its run takes none of the main's pairs out, and adds
// a pair for each of its own copies the file does not hold yet, so git never shows them.
test('exclude: a linked worktree takes no pair out and adds each missing one', () =>
{
    const root = make();
    sync(root, ['a', 'b']);
    const before = readExclude(root);
    const real = linked(root);
    assert.deepStrictEqual(sync(real, []), []);
    assert.strictEqual(readExclude(root), before);
    assert.deepStrictEqual(sync(real, ['a', 'c']), []);
    assert.strictEqual(readExclude(root), before + pair('c'));
    assert.deepStrictEqual(sync(real, ['c']), []);
    assert.strictEqual(readExclude(root), before + pair('c'));
    assert.deepStrictEqual(ownExcludes({ projectRoot: real, rt }), ['a', 'b', 'c']);
});

// Review N3: the checkout is told from a worktree by real paths, so a `.git` that is a link, read from a subfolder, is no worktree.
test('exclude: a project in a subfolder of a checkout whose .git is a link is no linked worktree', POSIX_NOT_ROOT, () =>
{
    const root = make();
    const gitDir = path.join(TMP, `real-git-${seq++}`);
    fs.renameSync(path.join(root, '.git'), gitDir);
    fs.symlinkSync(gitDir, path.join(root, '.git'));
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub);
    assert.deepStrictEqual(sync(sub, ['a']), []);
    assert.ok(fs.readFileSync(path.join(gitDir, 'info', 'exclude'), 'utf8').endsWith(pair('a', 'sub/')));
    assert.deepStrictEqual(sync(sub, []), []);
    assert.strictEqual(fs.readFileSync(path.join(gitDir, 'info', 'exclude'), 'utf8').includes('.cursor'), false);
});

test('exclude: a linked worktree with no matching pairs has no copy visible to git', () =>
{
    const root = make();
    const real = linked(root);
    put(real, '.cursor/rules/a.mdc');
    assert.ok(git(real, 'status', '--porcelain', '-uall').includes('.cursor/rules/a.mdc'));
    assert.deepStrictEqual(sync(real, ['a']), []);
    assert.strictEqual(git(real, 'status', '--porcelain', '-uall').includes('.cursor'), false);
    assert.strictEqual(git(root, 'status', '--porcelain', '-uall').includes('.cursor'), false);
});

test('exclude: a second sync with the same want changes nothing', () =>
{
    const root = make();
    sync(root, ['a', 'b']);
    const first = readExclude(root);
    const mtime = fs.statSync(excludeFile(root)).mtimeMs;
    assert.deepStrictEqual(sync(root, ['a', 'b']), []);
    assert.strictEqual(readExclude(root), first);
    assert.strictEqual(fs.statSync(excludeFile(root)).mtimeMs, mtime);
});

test('exclude: a sync with an empty want removes only the stack\'s pairs', () =>
{
    const root = make();
    const before = readExclude(root);
    fs.appendFileSync(excludeFile(root), `/.cursor/rules/a.mdc\n# mine\n${pair('b')}/.cursor/rules/c.mdc\n${EXCLUDE_COMMENT} and more\n/.cursor/rules/d.mdc\n`);
    sync(root, []);
    assert.strictEqual(readExclude(root), `${before}/.cursor/rules/a.mdc\n# mine\n/.cursor/rules/c.mdc\n${EXCLUDE_COMMENT} and more\n/.cursor/rules/d.mdc\n`);
});

test('exclude: a name leaving want takes its pair out and the kept one stays', () =>
{
    const root = make();
    sync(root, ['a', 'b', 'c']);
    sync(root, ['a', 'c']);
    assert.deepStrictEqual(ownExcludes({ projectRoot: root, rt }), ['a', 'c']);
    assert.ok(!readExclude(root).includes('b.mdc'));
});

test('exclude: a nested project\'s line carries its prefix', () =>
{
    const repo = make();
    const sub = path.join(repo, 'sub');
    fs.mkdirSync(sub);
    put(repo, 'sub/.cursor/rules/a.mdc');
    sync(sub, ['a']);
    assert.ok(readExclude(repo).endsWith(pair('a', 'sub/')));
    assert.strictEqual(git(repo, 'status', '--porcelain', '-uall').includes('.cursor'), false);
    sync(repo, ['top']);
    assert.deepStrictEqual(ownExcludes({ projectRoot: sub, rt }), ['a']);
    assert.deepStrictEqual(ownExcludes({ projectRoot: repo, rt }), ['top']);
    sync(sub, []);
    assert.ok(readExclude(repo).endsWith(pair('top')));
});

test('exclude: ownExcludeLines gives each pair its name and its line, and writes nothing', () =>
{
    const repo = make();
    const sub = path.join(repo, 'sub');
    fs.mkdirSync(sub);
    sync(sub, ['a', 'b']);
    const before = readExclude(repo);
    assert.deepStrictEqual(ownExcludeLines({ projectRoot: sub, rt }), [{ name: 'a', line: '/sub/.cursor/rules/a.mdc' }, { name: 'b', line: '/sub/.cursor/rules/b.mdc' }]);
    assert.deepStrictEqual(ownExcludeLines({ projectRoot: repo, rt }), []);
    assert.strictEqual(ownExcludeLines({ projectRoot: make(false), rt }), null);
    assert.strictEqual(readExclude(repo), before);
});

test('exclude: a prefix with a glob character is escaped so the line matches only that folder', () =>
{
    const repo = make();
    const odd = path.join(repo, 'a[1]');
    fs.mkdirSync(odd);
    put(repo, 'a[1]/.cursor/rules/a.mdc');
    sync(odd, ['a']);
    assert.ok(readExclude(repo).includes('/a\\[1]/.cursor/rules/a.mdc\n'));
    assert.strictEqual(git(repo, 'status', '--porcelain', '-uall').includes('.cursor'), false);
    assert.deepStrictEqual(ownExcludes({ projectRoot: odd, rt }), ['a']);
});

test('exclude: no repository does nothing', () =>
{
    const root = make(false);
    assert.deepStrictEqual(sync(root, ['a']), []);
    assert.strictEqual(ownExcludes({ projectRoot: root, rt }), null);
    assert.deepStrictEqual(fs.readdirSync(root), []);
});

test('exclude: an unreadable exclude file is not written', POSIX_NOT_ROOT, () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\n');
    fs.chmodSync(excludeFile(root), 0o000);
    try
    {
        const lines = sync(root, ['a']);
        assert.strictEqual(lines.length, 1);
        assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('git status may show .cursor/rules'));
        assert.strictEqual(ownExcludes({ projectRoot: root, rt }), null);
    }
    finally { fs.chmodSync(excludeFile(root), 0o644); }
    assert.strictEqual(readExclude(root), '# mine\n');
});

test('exclude: a folder where the exclude file should be is named and left', () =>
{
    const root = make();
    fs.rmSync(excludeFile(root), { force: true });
    fs.mkdirSync(excludeFile(root));
    const lines = sync(root, ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.includes('!!'));
    assert.deepStrictEqual(fs.readdirSync(excludeFile(root)), []);
});

test('exclude: a write that fails gives one line, leaves the file and no temp file', POSIX_NOT_ROOT, () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\n');
    const info = path.dirname(excludeFile(root));
    fs.chmodSync(info, 0o555);
    try
    {
        const lines = sync(root, ['a']);
        assert.strictEqual(lines.length, 1);
        assert.ok(lines[0]?.includes('!!'));
    }
    finally { fs.chmodSync(info, 0o755); }
    assert.strictEqual(readExclude(root), '# mine\n');
    assert.deepStrictEqual(fs.readdirSync(info).filter((name) => name.endsWith('.alfred-tmp')), []);
});

test('exclude: a read-only exclude file is named and left', POSIX_NOT_ROOT, () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\n');
    fs.chmodSync(excludeFile(root), 0o444);
    try
    {
        const lines = sync(root, ['a']);
        assert.strictEqual(lines.length, 1);
        assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('read-only'));
        assert.strictEqual(readExclude(root), '# mine\n');
        assert.deepStrictEqual(fs.readdirSync(path.dirname(excludeFile(root))).filter((name) => name.endsWith('.alfred-tmp')), []);
        assert.deepStrictEqual(ownExcludes({ projectRoot: root, rt }), []);
        assert.deepStrictEqual(sync(root, []), []);
    }
    finally { fs.chmodSync(excludeFile(root), 0o644); }
});

test('exclude: a file mode such as 0664 is kept through the rewrite', POSIX_NOT_ROOT, () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\n');
    fs.chmodSync(excludeFile(root), 0o664);
    assert.deepStrictEqual(sync(root, ['a']), []);
    assert.strictEqual(fs.statSync(excludeFile(root)).mode & 0o7777, 0o664);
    assert.ok(readExclude(root).endsWith(pair('a')));
});

test('exclude: a hard-linked exclude file is named and left, with both names unchanged', POSIX_NOT_ROOT, () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\n');
    const other = path.join(TMP, `hard-${seq++}.txt`);
    fs.linkSync(excludeFile(root), other);
    const lines = sync(root, ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('hard link'));
    assert.strictEqual(readExclude(root), '# mine\n');
    assert.strictEqual(fs.readFileSync(other, 'utf8'), '# mine\n');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(excludeFile(root))).filter((name) => name.endsWith('.alfred-tmp')), []);
});

test('exclude: a linked info folder is not followed, and the folder it points to stays', POSIX_NOT_ROOT, () =>
{
    const root = make();
    const info = path.dirname(excludeFile(root));
    const outside = path.join(TMP, `info-${seq++}`);
    fs.renameSync(info, outside);
    fs.symlinkSync(outside, info);
    const before = fs.readdirSync(outside).sort();
    const lines = sync(root, ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('the folder of the exclude file is a link'));
    assert.deepStrictEqual(fs.readdirSync(outside).sort(), before);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'exclude'), 'utf8').includes('.cursor'), false);
});

test('exclude: a failed rename keeps the original bytes and leaves no temp file', (t) =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\n');
    const info = path.dirname(excludeFile(root));
    t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('rename refused'), { code: 'EBUSY' }); });
    const lines = sync(root, ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.includes('EBUSY'));
    assert.strictEqual(readExclude(root), '# mine\n');
    assert.deepStrictEqual(fs.readdirSync(info).filter((name) => name.endsWith('.alfred-tmp')), []);
});

test('exclude: a leftover temp file of an earlier killed run does not stop the write', () =>
{
    const root = make();
    const info = path.dirname(excludeFile(root));
    fs.writeFileSync(path.join(info, '.exclude.alfred-tmp'), 'half');
    assert.deepStrictEqual(sync(root, ['a']), []);
    assert.ok(readExclude(root).endsWith(pair('a')));
    assert.deepStrictEqual(fs.readdirSync(info).filter((name) => name.endsWith('.alfred-tmp')), []);
});

test('exclude: a non-UTF-8 user line leaves the file byte for byte and gives one line', () =>
{
    const root = make();
    const bytes = Buffer.from([0x2f, 0x63, 0x61, 0x66, 0xe9, 0x0a]);
    fs.writeFileSync(excludeFile(root), bytes);
    const lines = sync(root, ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('UTF-8'));
    assert.ok(fs.readFileSync(excludeFile(root)).equals(bytes));
    assert.strictEqual(sync(root, []).length, 1);
    assert.strictEqual(ownExcludes({ projectRoot: root, rt }), null);
    assert.ok(fs.readFileSync(excludeFile(root)).equals(bytes));
});

test('exclude: a link at the exclude path is not followed, and its target stays', POSIX_NOT_ROOT, () =>
{
    const root = make();
    const outside = path.join(TMP, `outside-${seq++}.txt`);
    fs.writeFileSync(outside, '# outside\n');
    fs.rmSync(excludeFile(root), { force: true });
    fs.symlinkSync(outside, excludeFile(root));
    const lines = sync(root, ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('link'));
    assert.strictEqual(fs.lstatSync(excludeFile(root)).isSymbolicLink(), true);
    assert.strictEqual(fs.readFileSync(outside, 'utf8'), '# outside\n');
    assert.strictEqual(ownExcludes({ projectRoot: root, rt }), null);
});

test('exclude: a mixed-ending file keeps each user line as it was', () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), 'x\r\ny\nz\n');
    sync(root, ['a']);
    assert.strictEqual(readExclude(root), `x\r\ny\nz\n${EXCLUDE_COMMENT}\n/.cursor/rules/a.mdc\n`);
    fs.writeFileSync(excludeFile(root), 'x\r\ny\r\nz\n');
    sync(root, ['b']);
    assert.strictEqual(readExclude(root), `x\r\ny\r\nz\n${EXCLUDE_COMMENT}\r\n/.cursor/rules/b.mdc\r\n`);
    sync(root, []);
    assert.strictEqual(readExclude(root), 'x\r\ny\r\nz\n');
});

test('exclude: the file\'s own line ending is kept, and a missing last newline is added once', () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), '# mine\r\nfoo');
    sync(root, ['a']);
    assert.strictEqual(readExclude(root), `# mine\r\nfoo\r\n${EXCLUDE_COMMENT}\r\n/.cursor/rules/a.mdc\r\n`);
    sync(root, []);
    assert.strictEqual(readExclude(root), '# mine\r\nfoo\r\n');
});

test('exclude: a pair at the end of a file with no last newline leaves the line before it whole', () =>
{
    const root = make();
    fs.writeFileSync(excludeFile(root), `foo\n${EXCLUDE_COMMENT}\n/.cursor/rules/a.mdc`);
    sync(root, []);
    assert.strictEqual(readExclude(root), 'foo\n');
    fs.writeFileSync(excludeFile(root), `${EXCLUDE_COMMENT}\n/.cursor/rules/a.mdc`);
    sync(root, []);
    assert.strictEqual(readExclude(root), '');
});

test('exclude: a missing exclude file and folder are made', () =>
{
    const root = make();
    fs.rmSync(path.join(root, '.git', 'info'), { recursive: true, force: true });
    assert.deepStrictEqual(sync(root, ['a']), []);
    assert.strictEqual(readExclude(root), pair('a'));
});

test('exclude: a name that is not a plain rule name is skipped and named, never written', () =>
{
    const root = make();
    const lines = sync(root, ['a', 'b\n/x', '../c', 'Upper']);
    assert.strictEqual(lines.length, 3);
    assert.ok(lines.every((line) => line.includes('not a plain rule name')));
    assert.strictEqual(readExclude(root).endsWith(pair('a')), true);
    assert.strictEqual(readExclude(root).split('\n').filter((line) => line.endsWith('.mdc')).length, 1);
});

test('exclude: ownExcludes lists this project\'s own pairs only', () =>
{
    const root = make();
    fs.appendFileSync(excludeFile(root), `/.cursor/rules/user.mdc\n${pair('mine')}${EXCLUDE_COMMENT}\n\n/.cursor/rules/gap.mdc\n${pair('Bad Name')}${pair('sub', 'other/')}`);
    assert.deepStrictEqual(ownExcludes({ projectRoot: root, rt }), ['mine']);
});

test('exclude: a git that fails or times out gives one line and writes nothing', () =>
{
    const root = make();
    const before = readExclude(root);
    const calls: { args: readonly string[]; timeout: number | undefined }[] = [];
    const failOn = (word: string): Runtime => ({
        spawnCommand: (command, args, options) =>
        {
            calls.push({ args, timeout: options.timeout });
            if (args.includes(word)) return { status: word === '--show-prefix' ? 128 : null, stdout: '' };
            return realRuntime.spawnCommand(command, args, options);
        },
    });
    for (const word of ['--is-inside-work-tree', '--git-path', '--show-prefix'])
    {
        const lines = sync(root, ['a'], failOn(word));
        assert.strictEqual(lines.length, 1, word);
        assert.ok(lines[0]?.startsWith('  !! ') && lines[0].includes('git status may show .cursor/rules'), word);
        assert.strictEqual(readExclude(root), before, word);
    }
    assert.ok(calls.length >= 3 && calls.every((call) => call.timeout === 10000));
    const thrower: Runtime = { spawnCommand: () => { throw new Error('boom'); } };
    assert.strictEqual(sync(root, ['a'], thrower).length, 1);
    assert.strictEqual(ownExcludes({ projectRoot: root, rt: thrower }), null);
    assert.strictEqual(readExclude(root), before);
});

test('exclude: a machine with no git is read as no repository, with no line', () =>
{
    const root = make();
    const noGit: Runtime = { spawnCommand: () => ({ status: null, stdout: '', error: Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }) }) };
    assert.deepStrictEqual(sync(root, ['a'], noGit), []);
    assert.strictEqual(readExclude(root).includes('.cursor'), false);
});

test('exclude: a project folder that cannot be resolved gives one line and writes nothing', () =>
{
    const lines = sync(path.join(TMP, 'does-not-exist'), ['a']);
    assert.strictEqual(lines.length, 1);
    assert.ok(lines[0]?.startsWith('  !! '));
});
