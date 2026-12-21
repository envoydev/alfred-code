// D9: docs versioning set to git while git ignores the docs. `variables.js set` refuses with one line, `--track-docs`
// un-ignores the docs folder alone, `--anyway` sets as before. Each case runs in a throwaway git repository and reads
// the files it left, never the exit code alone.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { dataIgnoreText } from '../stack/mcp/data-root.mts';
import { heldValues, heldFile } from './variables-fixture.mts';

const CLI = path.join(import.meta.dirname, '..', 'scripts', 'variables.js');
const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
const LINE = 'git versioning needs the docs tracked, and git ignores .alfred/docs. Pick: track only the docs folder (un-ignore .alfred/docs), keep local versioning, or set git anyway (the docs stay unversioned).';

function repo(t: TestContext, { scope = 'project', rootIgnore, dataIgnore, variables = true }: { scope?: string; rootIgnore?: string; dataIgnore?: string; variables?: boolean } = {})
{
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ac-d9-')));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    spawnSync('git', ['init', '-q'], { cwd: dir });
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), `sha: x\nscope: ${scope}\n`);
    fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    if (variables) fs.writeFileSync(path.join(dir, '.alfred', '.variables'), 'ALFRED_CODE_HISTORY=5\n');
    if (rootIgnore !== undefined) fs.writeFileSync(path.join(dir, '.gitignore'), rootIgnore);
    if (dataIgnore !== undefined) fs.writeFileSync(path.join(dir, '.alfred', '.gitignore'), dataIgnore);
    return dir;
}
// The fixtures hold a `.variables` (an unconverted project), so the root's own file re-includes both names.
const shape = (mode: string, scope = 'project', docsPath = '.alfred/docs') => dataIgnoreText({ root: '.alfred', docsPath, mode, scope, reinclude: ['variables.json', '.variables'] });
const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const set = (dir: string, ...args: string[]) =>
{
    const got = spawnSync(process.execPath, [CLI, 'set', '--root', dir, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'acct') } });
    return { status: got.status, out: `${got.stdout}${got.stderr}` };
};
const ignored = (dir: string, rel: string): boolean => spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: dir }).status === 0;
// A rule with no leading slash matches the folder at every depth, so it stays and the top folder alone is re-included.
const UNANCHORED_EDIT = '.alfred/\n!/.alfred/\n/.alfred/*\n!/.alfred/docs/\n';
const vars = (dir: string) => read(path.join(dir, '.alfred', '.variables'));
// git ignores the variables file under a root `.alfred/` rule, so a set lands in settings.local.json (D6): read either home.
const valueOf = (dir: string): string | undefined =>
{
    const local = JSON.parse(read(path.join(dir, '.claude', 'settings.local.json')) ?? '{}') as { env?: Record<string, string> };
    return heldValues(path.join(dir, '.alfred')).ALFRED_CODE_DOCS_VERSIONING ?? local.env?.ALFRED_CODE_DOCS_VERSIONING;
};

test('set git with the docs root ignored prints the line and writes nothing', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const before = vars(dir);
    const got = set(dir, `${KEY}=git`);
    assert.strictEqual(got.status, 3);
    assert.ok(got.out.split('\n').includes(LINE), got.out);
    assert.strictEqual(vars(dir), before, '.variables is unchanged');
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n');
});

test('a call that carries other keys writes none of them either', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const before = vars(dir);
    const got = set(dir, 'ALFRED_CODE_HISTORY=9', `${KEY}=git`);
    assert.strictEqual(got.status, 3);
    assert.strictEqual(vars(dir), before);
});

test('set git with the docs tracked writes as today', (t) =>
{
    const dir = repo(t, { dataIgnore: shape('git') });
    const got = set(dir, `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(heldValues(path.join(dir, '.alfred'))[KEY], 'git');
});

test('set local never meets the gate', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('local') });
    const got = set(dir, `${KEY}=local`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(valueOf(dir), 'local');
});

test('--track-docs leaves the rest of the data root ignored', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(read(path.join(dir, '.gitignore')), UNANCHORED_EDIT);
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
    assert.strictEqual(heldValues(path.join(dir, '.alfred'))[KEY], 'git');
    const again = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(again.status, 0, again.out);
    assert.strictEqual(read(path.join(dir, '.gitignore')), UNANCHORED_EDIT, 'a re-run changes nothing');
});

test('--track-docs keeps the user\'s other rules and a leading slash', (t) =>
{
    const dir = repo(t, { rootIgnore: 'node_modules/\r\n/.alfred\r\ndist/\r\n', dataIgnore: shape('git') });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(read(path.join(dir, '.gitignore')), 'node_modules/\r\n/.alfred/*\r\n!/.alfred/docs/\r\ndist/\r\n');
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
});

test('--track-docs over a local-shape data-root file un-ignores the docs', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('local') });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    const root = read(path.join(dir, '.gitignore')) ?? '';
    assert.strictEqual(root, UNANCHORED_EDIT);
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), shape('git'));
    assert.ok((read(path.join(dir, '.alfred', '.gitignore')) ?? '').includes('!/.variables\n'), 'the re-include an install wrote stays');
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
});

test('--track-docs over the stack\'s own data-root ignore sets git and reports stack', (t) =>
{
    const dir = repo(t, { dataIgnore: shape('local') });
    assert.strictEqual(set(dir, `${KEY}=git`).status, 3, 'the stack\'s own ignore is an ignore too');
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.match(got.out, /stack/);
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), shape('git'));
    assert.strictEqual(read(path.join(dir, '.gitignore')), null, 'no root rule exists, none is made');
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
    assert.strictEqual(heldValues(path.join(dir, '.alfred'))[KEY], 'git');
});

test('--track-docs keeps a linked child\'s overlay line', (t) =>
{
    const child = `${dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'local', scope: 'project', reinclude: ['variables.json', '.variables'] })}/docs/.branches/\n`;
    const dir = repo(t, { dataIgnore: child });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', linkedChild: true, reinclude: ['variables.json', '.variables'] }));
});

test('--track-docs from a local-scope install adds no !/.variables line', (t) =>
{
    const dir = repo(t, { scope: 'local', dataIgnore: shape('local', 'local') });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    const file = read(path.join(dir, '.alfred', '.gitignore')) ?? '';
    assert.strictEqual(file, shape('git', 'local'));
    assert.ok(!file.includes('!/.variables'), file);
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
});

test('--track-docs over a project-owned data-root file that ignores the docs refuses and restores', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: '*\n' });
    const before = vars(dir);
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 3);
    assert.match(got.out, /\.alfred\/\.gitignore:1/);
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n', 'the root file has its old bytes');
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), '*\n', 'the project\'s own file is never rewritten');
    assert.strictEqual(vars(dir), before);
});

test('--track-docs over a rule it cannot edit refuses', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/docs/\n' });
    const before = vars(dir);
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 3);
    assert.match(got.out, /\.gitignore:1/);
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/docs/\n');
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), null, 'the stack\'s own file is not made either');
    assert.strictEqual(vars(dir), before);
});

test('--track-docs over a garbage root .gitignore refuses without writing', (t) =>
{
    const garbage = '\u0000\u0001 not a rule\n.alfred/docs/**\n';
    const dir = repo(t, { rootIgnore: garbage, dataIgnore: shape('git') });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 3);
    assert.strictEqual(read(path.join(dir, '.gitignore')), garbage);
    assert.strictEqual(vars(dir), 'ALFRED_CODE_HISTORY=5\n');
});

test('--anyway sets git', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const got = set(dir, '--anyway', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(valueOf(dir), 'git');
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n', 'no ignore file is touched');
});

test('both flags together are a bad call', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n' });
    assert.strictEqual(set(dir, '--anyway', '--track-docs', `${KEY}=git`).status, 2);
});

test('--track-docs leaves a nested data root of the same name ignored', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    assert.strictEqual(ignored(dir, 'pkg/.alfred/state/x'), true);
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
    assert.strictEqual(ignored(dir, 'pkg/.alfred/state/x'), true, 'another folder of that name stays out');
    assert.strictEqual(ignored(dir, 'pkg/.alfred/docs/a.md'), true, 'and so do its docs');
});

// A git first on PATH that answers each check-ignore the way `answer` says and runs every other call as the real git.
function gitStub(t: TestContext, dir: string, answer: string): string
{
    const bin = path.join(dir, 'stub-bin');
    fs.mkdirSync(bin, { recursive: true });
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" check-ignore "*) ${answer};; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
    return bin;
}
const setWith = (dir: string, bin: string, ...args: string[]) =>
{
    const got = spawnSync(process.execPath, [CLI, 'set', '--root', dir, ...args], { encoding: 'utf8', env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'acct') } });
    return { status: got.status, out: `${got.stdout}${got.stderr}` };
};

test('a git that cannot answer is no verdict: the call refuses and writes nothing', (t) =>
{
    if (process.platform === 'win32') return t.skip('the case writes its own sh stub, which Windows cannot start');
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const before = vars(dir);
    const bin = gitStub(t, dir, "echo 'fatal: stub' >&2; exit 128");
    for (const flags of [[], ['--track-docs']])
    {
        const got = setWith(dir, bin, ...flags, `${KEY}=git`);
        assert.strictEqual(got.status, 3, got.out);
        assert.match(got.out, /git could not tell whether \.alfred\/docs is ignored \(git exited 128\)\. Nothing was written\./);
        assert.strictEqual(vars(dir), before);
        assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n');
    }
    assert.strictEqual(setWith(dir, bin, '--anyway', `${KEY}=git`).status, 0, '--anyway sets as before');
});

test('a git that is stopped by a signal reads as unknown too', (t) =>
{
    if (process.platform === 'win32') return t.skip('the case writes its own sh stub, which Windows cannot start');
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const got = setWith(dir, gitStub(t, dir, 'kill -9 $$'), `${KEY}=git`);
    assert.strictEqual(got.status, 3, got.out);
    assert.match(got.out, /git could not tell whether .*\(git was stopped by SIGKILL\)/);
});

test('a git that fails after the rewrite restores the files and refuses', (t) =>
{
    if (process.platform === 'win32') return t.skip('the case writes its own sh stub, which Windows cannot start');
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('local') });
    const before = vars(dir);
    const bin = gitStub(t, dir, `grep -q '^!/.alfred/docs/' .gitignore && { echo 'fatal: stub' >&2; exit 128; }`);
    const got = setWith(dir, bin, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 3, got.out);
    assert.match(got.out, /git could not tell/);
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n');
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), shape('local'));
    assert.strictEqual(vars(dir), before);
});

test('a file that cannot be put back is named, never reported as unwritten', (t) =>
{
    if (process.platform === 'win32') return t.skip('the case writes its own sh stub, which Windows cannot start');
    if (process.getuid?.() === 0) return t.skip('root writes through a read-only file');
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('local') });
    const bin = gitStub(t, dir, `grep -q '^!/.alfred/docs/' .gitignore && { chmod a-w .gitignore; echo 'fatal: stub' >&2; exit 128; }`);
    const got = setWith(dir, bin, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 3, got.out);
    assert.match(got.out, /These files were written and could not be put back: \.gitignore\./);
    assert.doesNotMatch(got.out, /Nothing was written/);
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), shape('local'), 'the file that could be restored was');
    fs.chmodSync(path.join(dir, '.gitignore'), 0o644);
});

test('a repository git refuses (dubious ownership) is no verdict: the call refuses and writes nothing', (t) =>
{
    if (process.platform === 'win32') return t.skip('Git for Windows ignores GIT_TEST_ASSUME_DIFFERENT_OWNER (CI windows-2025, 2026-12-20)');
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    const before = vars(dir);
    // No system config: a CI runner image trusts every directory there (safe.directory = *, ubuntu-24.04), so git would not refuse.
    const got = spawnSync(process.execPath, [CLI, 'set', '--root', dir, `${KEY}=git`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'acct'), GIT_CONFIG_NOSYSTEM: '1', GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' } });
    assert.strictEqual(got.status, 3, `${got.stdout}${got.stderr}`);
    assert.match(got.stderr, /git could not tell whether \.alfred\/docs is ignored \(git exited 128\)\. Nothing was written\./);
    assert.strictEqual(vars(dir), before);
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n');
});

test('a broken gitfile is no verdict: the call refuses and writes nothing', (t) =>
{
    const dir = repo(t, { rootIgnore: '.alfred/\n', dataIgnore: shape('git') });
    fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /nonexistent/gitdir\n');
    const before = vars(dir);
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 3, got.out);
    assert.match(got.out, /git could not tell whether \.alfred\/docs is ignored/);
    assert.strictEqual(vars(dir), before);
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/\n');
});

test('no .git anywhere up the tree: git cannot ignore anything, so the call sets as before', (t) =>
{
    const dir = repo(t);
    fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    const got = set(dir, `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(heldValues(path.join(dir, '.alfred'))[KEY], 'git');
});

test('a root that is a link into a repository git refuses is no verdict either', (t) =>
{
    if (process.platform === 'win32') return t.skip('Git for Windows ignores GIT_TEST_ASSUME_DIFFERENT_OWNER (CI windows-2025, 2026-12-20)');
    const dir = repo(t, { rootIgnore: '.alfred/\n' });
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(path.join(sub, '.alfred'), { recursive: true });
    fs.mkdirSync(path.join(sub, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(sub, '.claude', 'alfred-code.stamp'), 'sha: x\nscope: project\n');
    // The link lives in a folder of its own outside the repository, so no `.git` sits above the link path.
    const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ac-d9-link-')));
    t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
    const link = path.join(outside, 'link');
    fs.symlinkSync(sub, link, 'dir');
    const before = fs.readFileSync(path.join(sub, '.claude', 'alfred-code.stamp'), 'utf8');
    const got = spawnSync(process.execPath, [CLI, 'set', '--root', link, `${KEY}=git`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: outside, CLAUDE_CONFIG_DIR: path.join(outside, 'acct'), GIT_CONFIG_NOSYSTEM: '1', GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' } });
    assert.strictEqual(got.status, 3, `${got.stdout}${got.stderr}`);
    assert.match(got.stderr, /git could not tell whether/);
    assert.strictEqual(fs.existsSync(heldFile(path.join(sub, '.alfred'))), false, 'nothing is written');
    assert.strictEqual(fs.readFileSync(path.join(sub, '.claude', 'alfred-code.stamp'), 'utf8'), before, 'the stamp is unchanged');
});
