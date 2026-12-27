// tests/layout-check.test.mts - habits-commit-checkpoint's layout.js names the layout-only hunks of a commit set and restores them,
// never losing a change of the user's.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { testGitEnv } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SCRIPTS = path.join(ROOT, 'stack', 'skills', 'habits-commit-checkpoint', 'scripts');
const LAYOUT = path.join(SCRIPTS, 'layout.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'layout-check-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }));
const ENV = testGitEnv();
for (const key of ['CLAUDE_PROJECT_DIR', 'ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_DOCS_PATH']) delete ENV[key];

const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8' });
const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), 'utf8');
const put = (dir: string, file: string, text: string): void =>
{
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
let repos = 0;
function repo(files: Record<string, string>): string
{
  const dir = path.join(TMP, `r${++repos}`);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'feature');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'core.autocrlf', 'false');
  put(dir, '.gitignore', '.alfred/\n');
  for (const [file, text] of Object.entries(files)) put(dir, file, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'seed');
  return dir;
}
const layout = (dir: string, ...args: string[]) => spawnSync(process.execPath, [LAYOUT, ...args], { cwd: dir, env: ENV, encoding: 'utf8' });

const A = 'const first = one(a, b);\n\nconst second = 2;\n\nconst third = three();\n';
const SPLIT = 'const first = one(\n  a,\n  b,\n);\n\nconst second = 2;\n\nconst third = three();\n';

test('check names each layout-only hunk with its file and line, and leaves a content change out', () =>
{
  const dir = repo({ 'src/a.ts': A });
  put(dir, 'src/a.ts', SPLIT.replace('second = 2', 'second = 3'));
  const run = layout(dir, 'check', '--paths', 'src/a.ts');
  assert.strictEqual(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /src\/a\.ts:1\b/);
  assert.match(run.stdout, /-const first = one\(a, b\);/);
  assert.match(run.stdout, /\+const first = one\(/);
  assert.doesNotMatch(run.stdout, /second = 3/);
  assert.strictEqual(read(dir, 'src/a.ts'), SPLIT.replace('second = 2', 'second = 3'), 'check writes nothing');
});

test('check with nothing to name exits 0', () =>
{
  const dir = repo({ 'a.ts': A });
  put(dir, 'a.ts', A.replace('2', '3'));
  const run = layout(dir, 'check');
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
});

test('restore puts the layout hunk back, keeps the content change, and saves the file as it was', () =>
{
  const dir = repo({ 'a.ts': A });
  const mine = SPLIT.replace('second = 2', 'second = 3');
  put(dir, 'a.ts', mine);
  const run = layout(dir, 'restore', '--paths', 'a.ts');
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(read(dir, 'a.ts'), A.replace('second = 2', 'second = 3'));
  const saved = /saved: (.+)/.exec(run.stdout)?.[1];
  assert.ok(saved, run.stdout);
  assert.match(saved.split(path.sep).join('/'), /\.alfred\/state\/layout\//);
  assert.strictEqual(fs.readFileSync(path.resolve(dir, saved, 'a.ts'), 'utf8'), mine);
});

test('a hunk that also holds a content change stays whole', () =>
{
  const dir = repo({ 'a.ts': A });
  const mine = 'const first = one(\n  a,\n  c,\n);\n\nconst second = 2;\n\nconst third = three();\n';
  put(dir, 'a.ts', mine);
  const run = layout(dir, 'restore', '--paths', 'a.ts');
  assert.strictEqual(run.status, 0, run.stderr);
  assert.strictEqual(read(dir, 'a.ts'), mine);
});

test('staged and unstaged differing: each side loses its layout hunk and keeps its content', () =>
{
  const dir = repo({ 'a.ts': A });
  put(dir, 'a.ts', SPLIT.replace('second = 2', 'second = 3'));
  git(dir, 'add', 'a.ts');
  put(dir, 'a.ts', SPLIT.replace('second = 2', 'second = 4'));
  const run = layout(dir, 'restore', '--paths', 'a.ts');
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(git(dir, 'show', ':a.ts'), A.replace('second = 2', 'second = 3'), 'the index');
  assert.strictEqual(read(dir, 'a.ts'), A.replace('second = 2', 'second = 4'), 'the working tree');
});

test('a staged file that is not named is checked against the index and never written', () =>
{
  const dir = repo({ 'a.ts': A, 'b.ts': A });
  put(dir, 'a.ts', SPLIT);
  put(dir, 'b.ts', SPLIT);
  git(dir, 'add', 'a.ts');
  const check = layout(dir, 'check', '--paths', 'b.ts');
  assert.match(check.stdout, /a\.ts:1/);
  assert.match(check.stdout, /b\.ts:1/);
  assert.strictEqual(layout(dir, 'restore', '--paths', 'b.ts').status, 0);
  assert.strictEqual(read(dir, 'a.ts'), SPLIT);
  assert.strictEqual(git(dir, 'show', ':a.ts'), SPLIT);
  assert.strictEqual(read(dir, 'b.ts'), A);
});

test('CRLF stays CRLF and a missing final newline stays missing', () =>
{
  const crlf = (s: string): string => s.replaceAll('\n', '\r\n');
  const dir = repo({ 'a.ts': crlf(A), 'b.ts': 'const x = f(a);\nconst y = g(b);', 'c.ts': 'const x = f(a);\n' });
  put(dir, 'a.ts', crlf(SPLIT));
  put(dir, 'b.ts', 'const x = f(a);\nconst y = g(\n  b\n);');
  put(dir, 'c.ts', 'const x = f(\n  a\n);');
  const run = layout(dir, 'restore', '--paths', 'a.ts', 'b.ts', 'c.ts');
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(read(dir, 'a.ts'), crlf(A));
  assert.strictEqual(read(dir, 'b.ts'), 'const x = f(a);\nconst y = g(b);');
  assert.strictEqual(read(dir, 'c.ts'), 'const x = f(a);\n');
});

test('inside a template literal or a block comment a hunk is content, though its lines alone look like code', () =>
{
  const before = 'const t = `\ncall(a, b);\n`;\n/*\nrun(c, d);\n*/\n';
  const after = 'const t = `\ncall(a,\nb);\n`;\n/*\nrun(c,\nd);\n*/\n';
  const dir = repo({ 'a.ts': before });
  put(dir, 'a.ts', after);
  assert.strictEqual(layout(dir, 'check', '--paths', 'a.ts').status, 0);
  layout(dir, 'restore', '--paths', 'a.ts');
  assert.strictEqual(read(dir, 'a.ts'), after);
});

test('a new file, a rename, a symlink and an unjudged kind are left alone', () =>
{
  const dir = repo({ 'a.ts': A, 'p.py': 'if a:\n    b()\n' });
  git(dir, 'mv', 'a.ts', 'moved.ts');
  put(dir, 'moved.ts', SPLIT);
  put(dir, 'new.ts', SPLIT);
  put(dir, 'p.py', 'if a:\n        b()\n');
  const names = ['moved.ts', 'new.ts', 'p.py'];
  if (process.platform !== 'win32') { fs.symlinkSync('moved.ts', path.join(dir, 'link.ts')); names.push('link.ts'); }
  const run = layout(dir, 'restore', '--paths', ...names);
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(read(dir, 'moved.ts'), SPLIT);
  assert.strictEqual(read(dir, 'new.ts'), SPLIT);
  assert.strictEqual(read(dir, 'p.py'), 'if a:\n        b()\n');
  assert.strictEqual(layout(dir, 'check', '--paths', ...names).status, 0);
});

test('a path outside the repository, a folder and no path at all are refused', () =>
{
  const dir = repo({ 'src/a.ts': A });
  const outside = path.join(TMP, 'outside.ts');
  fs.writeFileSync(outside, A);
  for (const args of [['restore', '--paths', outside], ['restore', '--paths', '../outside.ts'], ['restore', '--paths', 'src'], ['restore'], ['restore', '--paths'], ['nonsense']])
  {
    const run = layout(dir, ...args);
    assert.strictEqual(run.status, 2, `${args.join(' ')}: ${run.stdout}${run.stderr}`);
  }
  assert.strictEqual(fs.readFileSync(outside, 'utf8'), A);
});

test('where the project formats or checks whole files, restore writes nothing and names the file that proves it', () =>
{
  const proofs: Record<string, string> = {
    '.github/workflows/ci.yml': 'steps:\n  - run: npm run format:check\n',
    '.husky/pre-commit': 'npx lint-staged\n',
    '.pre-commit-config.yaml': 'repos: []\n',
    'package.json': '{ "lint-staged": { "*.ts": "prettier --write" } }\n',
    '.lintstagedrc.json': '{}\n',
    '.gitlab-ci.yml': 'fmt:\n  script: dotnet format --verify-no-changes\n',
  };
  for (const [proof, text] of Object.entries(proofs))
  {
    const dir = repo({ 'a.ts': A, [proof]: text });
    put(dir, 'a.ts', SPLIT);
    const run = layout(dir, 'restore', '--paths', 'a.ts');
    assert.strictEqual(run.status, 0, run.stderr);
    assert.ok(run.stdout.includes(proof), `${proof}: ${run.stdout}`);
    assert.strictEqual(read(dir, 'a.ts'), SPLIT, proof);
    assert.strictEqual(layout(dir, 'check', '--paths', 'a.ts').status, 1, `${proof}: check still names it`);
  }
  const plain = repo({ 'a.ts': A, 'package.json': '{ "scripts": { "format": "prettier --write ." } }\n', '.github/workflows/ci.yml': 'steps:\n  - run: npm test\n' });
  put(plain, 'a.ts', SPLIT);
  layout(plain, 'restore', '--paths', 'a.ts');
  assert.strictEqual(read(plain, 'a.ts'), A, 'a format script nothing runs proves nothing');
});

test('a file that changed between the read and the write is not written', async () =>
{
  const { locate } = await import(path.join(SCRIPTS, 'receipt-effects.mts')) as typeof import('../stack/skills/habits-commit-checkpoint/scripts/receipt-effects.mts');
  const effects = await import(path.join(SCRIPTS, 'layout-effects.mts')) as typeof import('../stack/skills/habits-commit-checkpoint/scripts/layout-effects.mts');
  const dir = repo({ 'a.ts': A });
  put(dir, 'a.ts', SPLIT);
  const back = process.cwd();
  process.chdir(dir);
  try
  {
    const ctx = locate();
    const plans = effects.planRestore(ctx, ['a.ts']);
    put(dir, 'a.ts', `${SPLIT}const later = 1;\n`);
    const { skipped } = effects.applyRestore(ctx, plans);
    assert.deepStrictEqual(skipped, ['a.ts']);
    assert.strictEqual(read(dir, 'a.ts'), `${SPLIT}const later = 1;\n`);
  }
  finally { process.chdir(back); }
});

test('a JSON hunk is named without its text, which may hold a value nobody may print', () =>
{
  const dir = repo({ 'a.json': '{"token": "abc123"}\n' });
  put(dir, 'a.json', '{\n  "token": "abc123"\n}\n');
  const run = layout(dir, 'check', '--paths', 'a.json');
  assert.strictEqual(run.status, 1, run.stderr);
  assert.match(run.stdout, /a\.json:1/);
  assert.doesNotMatch(run.stdout, /abc123/);
});

test('the skill\'s comparison is byte for byte the hook\'s', () =>
{
  assert.strictEqual(fs.readFileSync(path.join(SCRIPTS, 'layout-edit-compare.mts'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'stack', 'hooks', 'layout-edit-compare.mts'), 'utf8'));
});
