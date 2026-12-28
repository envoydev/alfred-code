// tests/layout-check.test.mts - habits-commit-checkpoint's layout.js names the layout-only hunks of a commit set and restores them,
// never losing a change of the user's.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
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
  const { locate } = await import(pathToFileURL(path.join(SCRIPTS, 'receipt-effects.mts')).href) as typeof import('../stack/skills/habits-commit-checkpoint/scripts/receipt-effects.mts');
  const effects = await import(pathToFileURL(path.join(SCRIPTS, 'layout-effects.mts')).href) as typeof import('../stack/skills/habits-commit-checkpoint/scripts/layout-effects.mts');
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

const restored = (dir: string, ...files: string[]) => layout(dir, 'restore', '--paths', ...files);

test('a hunk that means something is left alone: a comment\'s blank line, a tsx expression, a doubted slash, a dropped kind', () =>
{
  const rows: Record<string, [string, string]> = {
    'a.go': ['//go:build linux\npackage x\n', '//go:build linux\n\npackage x\n'],
    'b.go': ['package x\n\n// #include <a.h>\n\nimport "C"\n', 'package x\n\n// #include <a.h>\nimport "C"\n'],
    'a.ts': ['// eslint-disable-next-line no-var\nvar a = 1;\n', '// eslint-disable-next-line no-var\n\nvar a = 1;\n'],
    'a.js': ['if (ok) /[,]/.test(s);\n', 'if (ok) /[ ,]/.test(s);\n'],
    'a.tsx': ['export const A = () => (\n  <p>\n    {first}{last}\n  </p>\n);\n', 'export const A = () => (\n  <p>\n    {first} {last}\n  </p>\n);\n'],
    'b.tsx': ['export const B = () => (\n  <p>\n    Total:{n}\n  </p>\n);\n', 'export const B = () => (\n  <p>\n    Total: {n}\n  </p>\n);\n'],
    'c.tsx': ['export const C = () => (\n  <p>\n    {first}\n    {last}\n  </p>\n);\n', 'export const C = () => (\n  <p>\n    {first} {last}\n  </p>\n);\n'],
    'd.tsx': ['export const D = () => (\n  <p>\n    Yes,no\n  </p>\n);\n', 'export const D = () => (\n  <p>\n    Yes, no\n  </p>\n);\n'],
    'a.scss': ['a { b: c; }\n', 'a {\n  b: c;\n}\n'],
    'a.css': ['a {\n  --x: a  b;\n}\n', 'a {\n  --x: a b;\n}\n'],
  };
  const dir = repo(Object.fromEntries(Object.entries(rows).map(([file, [before]]) => [file, before])));
  for (const [file, [, after]] of Object.entries(rows)) put(dir, file, after);
  const names = Object.keys(rows);
  const check = layout(dir, 'check', '--paths', ...names);
  assert.doesNotMatch(check.stdout, /layout only/, check.stdout);
  const run = restored(dir, ...names);
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  for (const [file, [, after]] of Object.entries(rows)) assert.strictEqual(read(dir, file), after, file);
});

test('a tsx declaration re-wrapped is still named and restored', () =>
{
  const before = 'const a = sum(b, c);\n\nexport const A = () => <p>{a}</p>;\n';
  const dir = repo({ 'a.tsx': before });
  put(dir, 'a.tsx', before.replace('sum(b, c)', 'sum(\n  b,\n  c,\n)'));
  assert.strictEqual(restored(dir, 'a.tsx').status, 0);
  assert.strictEqual(read(dir, 'a.tsx'), before);
});

test('a restored line takes HEAD\'s own bytes, its line ending with them', () =>
{
  const before = 'const a = f(b);\r\nconst c = 2;\nconst d = g(e);\n';
  const dir = repo({ 'a.ts': before });
  put(dir, 'a.ts', 'const a = f(\n  b\n);\nconst c = 2;\nconst d = g(\r\n  e\r\n);\r\n');
  assert.strictEqual(restored(dir, 'a.ts').status, 0);
  assert.strictEqual(read(dir, 'a.ts'), before);
});

test('a checkout that converts line endings gets its own ending back', () =>
{
  const dir = repo({ 'a.ts': A });
  git(dir, 'config', 'core.autocrlf', 'true');
  fs.rmSync(path.join(dir, 'a.ts'));
  git(dir, 'checkout-index', '-f', 'a.ts');
  put(dir, 'a.ts', SPLIT.replaceAll('\n', '\r\n'));
  assert.strictEqual(restored(dir, 'a.ts').status, 0);
  assert.strictEqual(read(dir, 'a.ts'), A.replaceAll('\n', '\r\n'));
});

test('restored names the side: tree, index, or both', () =>
{
  const dir = repo({ 'a.ts': A, 'b.ts': A, 'c.ts': A });
  for (const file of ['a.ts', 'b.ts', 'c.ts']) put(dir, file, SPLIT);
  git(dir, 'add', 'b.ts', 'c.ts');
  put(dir, 'b.ts', A);
  const run = restored(dir, 'a.ts', 'b.ts', 'c.ts');
  assert.match(run.stdout, /restored: a\.ts \(tree\)\n/);
  assert.match(run.stdout, /restored: b\.ts \(index\)\n/);
  assert.match(run.stdout, /restored: c\.ts \(tree and index\)\n/);
});

test('a write or an index update that fails is named with its reason, the others go on, and the exit is 2', () =>
{
  const locked = repo({ 'a.ts': A, 'b.ts': A });
  put(locked, 'a.ts', SPLIT);
  git(locked, 'add', 'a.ts');
  put(locked, 'b.ts', SPLIT);
  put(locked, '.git/index.lock', '');
  const run = restored(locked, 'a.ts', 'b.ts');
  assert.strictEqual(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stdout, /saved: /);
  assert.match(run.stdout, /not written: a\.ts \(index\) - .*index\.lock/);
  assert.match(run.stdout, /restored: b\.ts \(tree\)/);
  assert.strictEqual(read(locked, 'b.ts'), A);
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  const readonly = repo({ 'a.ts': A, 'b.ts': A });
  put(readonly, 'a.ts', SPLIT);
  put(readonly, 'b.ts', SPLIT);
  fs.chmodSync(path.join(readonly, 'a.ts'), 0o444);
  const second = restored(readonly, 'a.ts', 'b.ts');
  assert.strictEqual(second.status, 2, second.stdout + second.stderr);
  assert.match(second.stdout, /not written: a\.ts \(tree\) - .*EACCES/);
  assert.strictEqual(read(readonly, 'a.ts'), SPLIT);
  assert.strictEqual(read(readonly, 'b.ts'), A);
});

test('two runs at once leave the file at HEAD\'s text and each says what it did', async () =>
{
  const dir = repo({ 'a.ts': A });
  put(dir, 'a.ts', SPLIT);
  const one = (): Promise<{ status: number | null; out: string }> => new Promise((done) =>
  {
    const child = spawn(process.execPath, [LAYOUT, 'restore', '--paths', 'a.ts'], { cwd: dir, env: ENV });
    let out = '';
    child.stdout.on('data', (chunk) => { out += String(chunk); });
    child.stderr.on('data', (chunk) => { out += String(chunk); });
    child.on('close', (status) => done({ status, out }));
  });
  for (const run of await Promise.all([one(), one()])) assert.ok(run.status === 0 || run.status === 2, run.out);
  assert.strictEqual(read(dir, 'a.ts'), A);
});

test('restore refuses in a merge, a cherry-pick, a revert or a rebase, in a linked worktree too, and check still runs', () =>
{
  const main = repo({ 'a.ts': A });
  const linked = path.join(TMP, 'linked');
  git(main, 'worktree', 'add', '-q', '-b', 'other', linked);
  for (const dir of [main, linked])
    for (const mark of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge/head-name', 'rebase-apply/next'])
    {
      put(dir, 'a.ts', SPLIT);
      const file = path.resolve(dir, git(dir, 'rev-parse', '--git-path', mark).trim());
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${git(dir, 'rev-parse', 'HEAD')}`);
      const run = restored(dir, 'a.ts');
      assert.strictEqual(run.status, 2, `${mark}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /in progress/, mark);
      assert.strictEqual(read(dir, 'a.ts'), SPLIT, mark);
      assert.strictEqual(layout(dir, 'check', '--paths', 'a.ts').status, 1, `${mark}: check`);
      fs.rmSync(mark.includes('/') ? path.dirname(file) : file, { recursive: true });
    }
});

test('a formatter check in any script, workflow, action or hook is the project\'s gate', () =>
{
  const script = (name: string, body: string): Record<string, string> => ({ 'package.json': JSON.stringify({ scripts: { [name]: body } }) });
  const flow = (run: string): Record<string, string> => ({ '.github/workflows/ci.yml': `steps:\n  - run: ${run}\n` });
  const rows: [string, Record<string, string>, string][] = [
    ['lint script', script('lint', 'eslint . && prettier --check .'), 'package.json'],
    ['check:format', script('check:format', 'prettier -c .'), 'package.json'],
    ['prettier:check', script('prettier:check', 'prettier . --list-different'), 'package.json'],
    ['verify', script('verify', 'npm run format:check && npm test'), 'package.json'],
    ['csharpier', flow('dotnet csharpier check .'), '.github/workflows/ci.yml'],
    ['csharpier flag', flow('dotnet csharpier . --check'), '.github/workflows/ci.yml'],
    ['spotless', flow('mvn spotless:check'), '.github/workflows/ci.yml'],
    ['dprint', flow('dprint check'), '.github/workflows/ci.yml'],
    ['biome', flow('npx biome ci .'), '.github/workflows/ci.yml'],
    ['goimports', flow('test -z "$(goimports -l .)"'), '.github/workflows/ci.yml'],
    ['google-java-format', flow('google-java-format --set-exit-if-changed -n $(git ls-files)'), '.github/workflows/ci.yml'],
    ['write then diff', flow('npx prettier --write . && git diff --exit-code'), '.github/workflows/ci.yml'],
    ['pre-commit action', { '.github/workflows/ci.yml': 'steps:\n  - uses: pre-commit/action@v3\n' }, '.github/workflows/ci.yml'],
    ['composite action', { '.github/actions/lint/sub/action.yml': 'runs:\n  steps:\n    - run: npx prettier --check .\n' }, '.github/actions/lint/sub/action.yml'],
    ['husky write', { '.husky/pre-commit': 'npx prettier --write $(git diff --cached --name-only)\n' }, '.husky/pre-commit'],
    ['husky eslint fix', { '.husky/pre-commit': 'npx eslint --fix src\n' }, '.husky/pre-commit'],
    ['husky stylelint fix', { '.husky/pre-push': 'npx stylelint "**/*.css" --fix\n' }, '.husky/pre-push'],
    ['lefthook', { 'lefthook.yml': 'pre-commit:\n  commands:\n    f:\n      run: gofmt -w {staged_files}\n' }, 'lefthook.yml'],
  ];
  const none: [string, Record<string, string>][] = [
    ['commit-msg', { '.husky/commit-msg': 'npx prettier --write "$1"\n' }],
    ['a husky file with no formatter', { '.husky/pre-commit': 'npm test\n' }],
    ['a workflow comment', { '.github/workflows/ci.yml': 'steps:\n  # prettier --check . is off\n  - run: npm test # dotnet format\n' }],
    ['eslint without fix', script('lint', 'eslint .')],
  ];
  for (const [label, files, proof] of rows)
  {
    const dir = repo({ 'a.ts': A, ...files });
    put(dir, 'a.ts', SPLIT);
    const run = restored(dir, 'a.ts');
    assert.ok(run.stdout.includes(`${proof} formats`), `${label}: ${run.stdout}${run.stderr}`);
    assert.strictEqual(read(dir, 'a.ts'), SPLIT, label);
  }
  for (const [label, files] of none)
  {
    const dir = repo({ 'a.ts': A, ...files });
    put(dir, 'a.ts', SPLIT);
    const run = restored(dir, 'a.ts');
    assert.strictEqual(read(dir, 'a.ts'), A, `${label}: ${run.stdout}`);
  }
  const dir = repo({ 'a.ts': A, 'tools/hooks/pre-commit': 'npx prettier --write .\n' });
  git(dir, 'config', 'core.hooksPath', 'tools/hooks');
  put(dir, 'a.ts', SPLIT);
  assert.match(restored(dir, 'a.ts').stdout, /tools\/hooks\/pre-commit formats/);
});

test('saved copies older than 30 days go, and nothing else in that folder', () =>
{
  const dir = repo({ 'a.ts': A });
  const parent = '.alfred/state/layout';
  const stamp = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().replace(/[-:]/g, '').slice(0, 15);
  const old = `${parent}/${stamp(31)}-1`;
  const young = `${parent}/${stamp(29)}-1`;
  for (const file of [`${old}/a.ts`, `${young}/a.ts`, `${parent}/notes/a.ts`, `${parent}/20200101T000000-x/a.ts`, `${parent}/20200101T000000-1.txt`]) put(dir, file, 'x');
  layout(dir, 'check');
  assert.ok(!fs.existsSync(path.join(dir, old)));
  for (const kept of [young, `${parent}/notes`, `${parent}/20200101T000000-x`, `${parent}/20200101T000000-1.txt`]) assert.ok(fs.existsSync(path.join(dir, kept)), kept);
});

test('a file that cannot be read whole, or breaks the comparison, is named as not judged', () =>
{
  const deep = `const a = ${'`${'.repeat(40_000)}1;\n`;
  const dir = repo({ 'a.ts': 'const s = f(a);\n', 'b.ts': 'const x = f(a);\n' });
  put(dir, 'a.ts', 'const s = f(\n  a\n);\nconst t = \'open;\n');
  put(dir, 'b.ts', deep);
  const run = layout(dir, 'check', '--paths', 'a.ts', 'b.ts');
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /not judged: a\.ts\n/);
  assert.match(run.stdout, /not judged: b\.ts\n/);
});

const markup = (ext: string, text: string): string => `export const A = () => (\n  <p>\n${text}\n  </p>\n);\n`.concat(ext === 'mjs' ? 'export const B = () => <br />;\n' : '');

test('in a .js, .mjs or .cjs file with markup, restore leaves the text of an element alone', () =>
{
  const rows: [string, string, string][] = [
    ['a1.js', '    Yes,no', '    Yes, no'],
    ['a2.mjs', '    {count} ({total})', '    {count}({total})'],
    ['a3.js', '    ({a}) {b}', '    ({a}){b}'],
    ['a4.js', '    {first}\n    ({last})', '    {first} ({last})'],
    ['a5.js', '    {a} = {b}', '    {a}= {b}'],
    ['a6.js', '    (one,two)', '    (one, two)'],
    ['a7.js', '    a/b', '    a / b'],
    ['a8.js', '    10:30', '    10: 30'],
    ['a9.cjs', '    Total:(net)', '    Total: (net)'],
  ];
  const ext = (file: string): string => file.split('.').pop() as string;
  const dir = repo(Object.fromEntries(rows.map(([file, before]) => [file, markup(ext(file), before)])));
  for (const [file, , after] of rows) put(dir, file, markup(ext(file), after));
  const names = rows.map(([file]) => file);
  const run = restored(dir, ...names);
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /not judged|restored:/, run.stdout);
  for (const [file, , after] of rows) assert.strictEqual(read(dir, file), markup(ext(file), after), file);
  const plain = repo({ 'a.js': A });
  put(plain, 'a.js', SPLIT);
  restored(plain, 'a.js');
  assert.strictEqual(read(plain, 'a.js'), A, 'a .js file with no markup is still restored');
});

test('a hunk under or beside a line directive is left alone', () =>
{
  const directives = ['// @ts-expect-error', '// eslint-disable-next-line no-var', '// prettier-ignore', '// @ts-ignore', '// biome-ignore lint: x'];
  const files: Record<string, string> = Object.fromEntries(directives.map((d, i) => [`d${i}.ts`, `${d}\nrun(a, b);\n`]));
  files['same.ts'] = 'run(a, b); //nolint\n';
  const dir = repo(files);
  const changed = Object.entries(files).map(([file, text]): [string, string] => [file, text.replace('run(a, b)', 'run(a,  b)')]);
  for (const [file, text] of changed) put(dir, file, text);
  restored(dir, ...changed.map(([file]) => file));
  for (const [file, text] of changed) assert.strictEqual(read(dir, file), text, file);
});

test('after a squash merge restore refuses while something is staged, and a left-over SQUASH_MSG alone does not lock it', () =>
{
  const dir = repo({ 'a.ts': A });
  git(dir, 'checkout', '-qb', 'side');
  put(dir, 'b.ts', A);
  git(dir, 'add', 'b.ts');
  git(dir, 'commit', '-qm', 'side');
  git(dir, 'checkout', '-q', 'feature');
  git(dir, 'merge', '-q', '--squash', 'side');
  put(dir, 'a.ts', SPLIT);
  const run = restored(dir, 'a.ts');
  assert.strictEqual(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /in progress \(SQUASH_MSG\)/);
  assert.strictEqual(read(dir, 'a.ts'), SPLIT);
  git(dir, 'restore', '--staged', 'b.ts');
  assert.ok(fs.existsSync(path.join(dir, '.git', 'SQUASH_MSG')), 'git leaves the file');
  assert.strictEqual(restored(dir, 'a.ts').status, 0);
  assert.strictEqual(read(dir, 'a.ts'), A);
});

test('a hook that runs a package script which formats, and a check broken over two lines, are the project\'s gate', () =>
{
  const rows: [string, Record<string, string>, string][] = [
    ['husky npm run', { '.husky/pre-commit': 'npm run fix\n', 'package.json': '{ "scripts": { "fix": "prettier --write ." } }\n' }, '.husky/pre-commit'],
    ['a continued line', { '.github/workflows/ci.yml': 'steps:\n  - run: |\n      npx prettier \\\n        --check .\n' }, '.github/workflows/ci.yml'],
  ];
  for (const [label, files, proof] of rows)
  {
    const dir = repo({ 'a.ts': A, ...files });
    put(dir, 'a.ts', SPLIT);
    const run = restored(dir, 'a.ts');
    assert.ok(run.stdout.includes(`${proof} formats`), `${label}: ${run.stdout}${run.stderr}`);
    assert.strictEqual(read(dir, 'a.ts'), SPLIT, label);
  }
  const dir = repo({ 'a.ts': A, '.husky/pre-commit': 'npm test\n', 'package.json': '{ "scripts": { "test": "node --test" } }\n' });
  put(dir, 'a.ts', SPLIT);
  restored(dir, 'a.ts');
  assert.strictEqual(read(dir, 'a.ts'), A, 'no script names a formatter');
});

test('a state folder that cannot be written is refused with its reason', () =>
{
  const dir = repo({ 'a.ts': A });
  put(dir, 'a.ts', SPLIT);
  put(dir, '.alfred/state/layout', 'in the way\n');
  const run = restored(dir, 'a.ts');
  assert.strictEqual(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /^layout: .*(EEXIST|ENOTDIR).*nothing written\n$/);
  assert.strictEqual(read(dir, 'a.ts'), SPLIT);
});

test('a css file with a modifier class is restored, and one with a custom property is named as not judged, with the reason', () =>
{
  const bem = '.btn--big:hover {\n  color: red;\n}\n';
  const custom = ':root {\n  --m: 1px  2px;\n}\n';
  const dir = repo({ 'b.css': bem, 'm.css': custom });
  put(dir, 'b.css', '.btn--big:hover { color: red; }\n');
  put(dir, 'm.css', custom.replace('1px  2px', '1px 2px'));
  const run = restored(dir, 'b.css', 'm.css');
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(read(dir, 'b.css'), bem);
  assert.strictEqual(read(dir, 'm.css'), custom.replace('1px  2px', '1px 2px'));
  assert.match(run.stdout, /not judged: m\.css - it holds a CSS custom property/);
  assert.doesNotMatch(run.stdout, /not judged: b\.css/);
});

test('the skill\'s comparison is byte for byte the hook\'s', () =>
{
  assert.strictEqual(fs.readFileSync(path.join(SCRIPTS, 'layout-edit-compare.mts'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'stack', 'hooks', 'layout-edit-compare.mts'), 'utf8'));
});
