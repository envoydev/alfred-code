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
const shape = (mode: string, scope = 'project', docsPath = '.alfred/docs') => dataIgnoreText({ root: '.alfred', docsPath, mode, scope });
const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const set = (dir: string, ...args: string[]) =>
{
    const got = spawnSync(process.execPath, [CLI, 'set', '--root', dir, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'acct') } });
    return { status: got.status, out: `${got.stdout}${got.stderr}` };
};
const ignored = (dir: string, rel: string): boolean => spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: dir }).status === 0;
const vars = (dir: string) => read(path.join(dir, '.alfred', '.variables'));
// git ignores `.variables` under a root `.alfred/` rule, so a set lands in settings.local.json (D6): read either home.
const valueOf = (dir: string): string | undefined =>
{
    const local = JSON.parse(read(path.join(dir, '.claude', 'settings.local.json')) ?? '{}') as { env?: Record<string, string> };
    return /^ALFRED_CODE_DOCS_VERSIONING=(.*)$/m.exec(vars(dir) ?? '')?.[1] ?? local.env?.ALFRED_CODE_DOCS_VERSIONING;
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
    assert.match(vars(dir) ?? '', new RegExp(`^${KEY}=git$`, 'm'));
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
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/*\n!.alfred/docs/\n');
    assert.strictEqual(ignored(dir, '.alfred/docs/a.md'), false);
    assert.strictEqual(ignored(dir, '.alfred/state/x'), true);
    assert.match(vars(dir) ?? '', new RegExp(`^${KEY}=git$`, 'm'));
    const again = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(again.status, 0, again.out);
    assert.strictEqual(read(path.join(dir, '.gitignore')), '.alfred/*\n!.alfred/docs/\n', 'a re-run changes nothing');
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
    assert.ok(root.split('\n').includes('.alfred/*') && root.split('\n').includes('!.alfred/docs/'), root);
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
    assert.match(vars(dir) ?? '', new RegExp(`^${KEY}=git$`, 'm'));
});

test('--track-docs keeps a linked child\'s overlay line', (t) =>
{
    const child = `${dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'local', scope: 'project' })}/docs/.branches/\n`;
    const dir = repo(t, { dataIgnore: child });
    const got = set(dir, '--track-docs', `${KEY}=git`);
    assert.strictEqual(got.status, 0, got.out);
    assert.strictEqual(read(path.join(dir, '.alfred', '.gitignore')), dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', linkedChild: true }));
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
