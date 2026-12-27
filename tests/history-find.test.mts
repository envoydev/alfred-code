// `history.js find <words>`: what the project already holds on those words. Run as the model runs it, one process per case.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { HOOK_ENGINES } from '../scripts/install/alfred-code-lists.mts';
import { HOOKS, project, env, run, entryFile, transcript } from './history-session-fixture.mts';
import { putWorkspace } from './workspace-fixture.mts';

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function repo(): string {
  const root = project();
  made.push(root);
  return root;
}
function write(root: string, rel: string, text: string): void {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const track = (root: string): void => { execFileSync('git', ['add', '-A'], { cwd: root, env: env(root), stdio: 'pipe' }); };
function record(root: string, session: string, more: Record<string, unknown>): void {
  write(root, path.relative(root, entryFile(root, session)), JSON.stringify({ session, branch: 'feat/x', updatedAt: '2026-10-02T10:00:00.000Z', ...more }));
}
function find(root: string, words: string[], extra: NodeJS.ProcessEnv = {}, script = path.join(HOOKS, 'history.js')) {
  const r = spawnSync(process.execPath, [script, 'find', ...words], { encoding: 'utf8', env: env(root, extra), cwd: root });
  assert.strictEqual(r.status, 0, r.stderr);
  // The header line has its own row in history-turns.test.mts.
  return r.stdout.trim().split('\n').filter((line) => line && !line.startsWith('Saved text - '));
}
const names = (rows: string[]): string[] => rows.map((row) => row.split(' | ')[0] ?? '');
const DOC = '.alfred/docs';

test('a word in a title and a word in a heading each name the file, what matched and the date', () => {
  const root = repo();
  write(root, `${DOC}/research/ideas.md`, '# Momentum ideas\n\ntext\n');
  write(root, 'notes/other.md', '# Notes\n\n## Funding rates study\n\ntext\n');
  track(root);
  const [title] = find(root, ['momentum']);
  assert.match(title ?? '', /^\.alfred\/docs\/research\/ideas\.md \| Momentum ideas \| \d{4}-\d{2}-\d{2}$/);
  assert.match(find(root, ['funding'])[0] ?? '', /^notes\/other\.md \| Funding rates study \| \d{4}-\d{2}-\d{2}$/);
});

test('a question of a history record and a plan title are found', () => {
  const root = repo();
  record(root, 's1', { rulings: [{ ts: '', question: 'How does a user log in?', answer: 'Passwords' }] });
  write(root, `${DOC}/work/plans/p1/p1.md`, '# Billing export plan\n');
  assert.deepStrictEqual(find(root, ['log', 'passwords']), ['session s1 | How does a user log in? -> Passwords | 2026-10-02']);
  assert.match(find(root, ['billing'])[0] ?? '', /^\.alfred\/docs\/work\/plans\/p1\/p1\.md \| Billing export plan \| /);
});

test('commit subjects, changed files and the plan path of a record count', () => {
  const root = repo();
  record(root, 's2', { commits: ['abc123 feat: invoice totals'], dirty: { count: 1, files: ['src/ledger.ts'] } });
  assert.match(find(root, ['invoice'])[0] ?? '', /^session s2 \| abc123 feat: invoice totals \| /);
  assert.match(find(root, ['ledger'])[0] ?? '', /^session s2 \| src\/ledger\.ts \| /);
});

test('no match prints one line, and a one-letter or a stop word is left out', () => {
  const root = repo();
  write(root, 'a.md', '# The x axis\n');
  track(root);
  assert.deepStrictEqual(find(root, ['zebra', 'stripes']), ['nothing saved on: zebra stripes']);
  assert.deepStrictEqual(find(root, ['x', 'the']), ['nothing saved on: x the']);
  assert.deepStrictEqual(find(root, ['a', 'axis']), find(root, ['axis']));
});

test('a word matches from the start of a word only, without case', () => {
  const root = repo();
  write(root, 'a.md', '# Researched topics\n');
  write(root, 'b.md', '# Preresearch\n');
  track(root);
  assert.deepStrictEqual(names(find(root, ['RESEARCH'])), ['a.md']);
});

test('regular-expression signs in the words are data', () => {
  const root = repo();
  write(root, 'a.md', '# Totals (net)\n');
  track(root);
  assert.deepStrictEqual(names(find(root, ['.*', '(net', '[', '\\'])), ['a.md']);
  assert.deepStrictEqual(find(root, ['.*']), ['nothing saved on: .*']);
});

test('a word in another script is found without case', () => {
  const root = repo();
  write(root, 'a.md', '# Дослідження ринку\n');
  track(root);
  assert.deepStrictEqual(names(find(root, ['дослідження'])), ['a.md']);
});

test('13 matches give 12 rows, more words first, then a heading, then the newer', () => {
  const root = repo();
  for (let i = 0; i < 13; i++) write(root, `n${String(i).padStart(2, '0')}.md`, '# Notes\n\nalpha in the text\n');
  write(root, 'both.md', '# Notes\n\nalpha and beta in the text\n');
  write(root, 'head.md', '# Alpha heading\n');
  write(root, 'newer.md', '# Notes\n\nalpha in the text\n');
  for (let i = 0; i < 13; i++) fs.utimesSync(path.join(root, `n${String(i).padStart(2, '0')}.md`), new Date('2026-01-01'), new Date('2026-01-01'));
  fs.utimesSync(path.join(root, 'head.md'), new Date('2025-01-01'), new Date('2025-01-01'));
  track(root);
  const rows = find(root, ['alpha', 'beta']);
  assert.strictEqual(rows.length, 12);
  assert.deepStrictEqual(names(rows).slice(0, 3), ['both.md', 'head.md', 'newer.md']);
});

test('a malformed record and a missing docs root cost nothing', () => {
  const root = repo();
  write(root, '.alfred/state/history/bad.json', '{not json alpha');
  write(root, '.alfred/state/history/odd.json', JSON.stringify({ session: 'odd', rulings: 'alpha', commits: [3, null], dirty: 'x' }));
  write(root, 'a.md', '# Alpha\n');
  track(root);
  assert.ok(!fs.existsSync(path.join(root, DOC)));
  assert.deepStrictEqual(names(find(root, ['alpha'])), ['a.md']);
});

test('a file over 1 MB, an untracked file and an ignored file outside the docs root are not read', () => {
  const root = repo();
  write(root, 'big.md', `# Alpha\n${'x'.repeat(1024 * 1024)}\n`);
  write(root, `${DOC}/big.md`, `# Alpha\n${'x'.repeat(1024 * 1024)}\n`);
  write(root, '.gitignore', 'private/\n.alfred/\n');
  track(root);
  write(root, 'loose.md', '# Alpha\n');
  write(root, 'private/p.md', '# Alpha\n');
  write(root, `${DOC}/kept.md`, '# Alpha\n');
  assert.deepStrictEqual(names(find(root, ['alpha'])), [`${DOC}/kept.md`]);
});

test('a link that leaves the project or lands on a credential file is not read', { skip: process.platform === 'win32' && 'file links need a privilege' }, () => {
  const root = repo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'find-out-'));
  made.push(outside);
  write(outside, 'o.md', '# Alpha outside\n');
  write(root, '.env', '# Alpha=1\n');
  write(root, `${DOC}/real.md`, '# Alpha real\n');
  fs.symlinkSync(path.join(outside, 'o.md'), path.join(root, 'out.md'));
  fs.symlinkSync(outside, path.join(root, DOC, 'outdir'));
  fs.symlinkSync(path.join(root, '.env'), path.join(root, DOC, 'env.md'));
  track(root);
  assert.deepStrictEqual(names(find(root, ['alpha'])), [`${DOC}/real.md`]);
});

test('a tracked file under a folder swapped for a link out of the project is not read', { skip: process.platform === 'win32' && 'links need a privilege' }, () => {
  const root = repo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'find-out-'));
  made.push(outside);
  write(root, 'sub/a.md', '# Alpha\n');
  track(root);
  write(outside, 'a.md', '# Alpha outside\n');
  fs.rmSync(path.join(root, 'sub'), { recursive: true });
  fs.symlinkSync(outside, path.join(root, 'sub'));
  assert.deepStrictEqual(find(root, ['alpha']), ['nothing saved on: alpha']);
});

test('a record that is a link out of the project is not read', { skip: process.platform === 'win32' && 'file links need a privilege' }, () => {
  const root = repo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'find-out-'));
  made.push(outside);
  write(outside, 'o.json', JSON.stringify({ commits: ['f00 alpha outside'] }));
  fs.mkdirSync(path.dirname(entryFile(root, 'o')), { recursive: true });
  fs.symlinkSync(path.join(outside, 'o.json'), entryFile(root, 'o'));
  assert.deepStrictEqual(find(root, ['alpha']), ['nothing saved on: alpha']);
});

test('what .sensitive-paths lists is not read, and a list that cannot be read leaves the files out', () => {
  const root = repo();
  write(root, 'hr/pay.md', '# Alpha pay\n');
  write(root, 'ok.md', '# Alpha ok\n');
  track(root);
  write(root, '.alfred/.sensitive-paths', 'hr/\n');
  record(root, 's3', { dirty: { count: 2, files: ['hr/alpha.md', '.env.alpha'] } });
  assert.deepStrictEqual(names(find(root, ['alpha'])), ['ok.md']);
  fs.rmSync(path.join(root, '.alfred/.sensitive-paths'));
  fs.mkdirSync(path.join(root, '.alfred/.sensitive-paths'));
  const rows = find(root, ['ok']);
  assert.match(rows.join('\n'), /\.sensitive-paths cannot be read/);
  assert.doesNotMatch(rows.join('\n'), /ok\.md/);
});

test('a credential shape in a heading or a record is masked', () => {
  const root = repo();
  const token = `ghp_${'a1'.repeat(12)}`;
  write(root, 'a.md', `# Alpha ${token}\n`);
  track(root);
  record(root, 's4', { rulings: [{ ts: '', question: `alpha ${token}?`, answer: 'no' }] });
  const out = find(root, ['alpha']).join('\n');
  assert.ok(!out.includes(token), out);
  assert.match(out, /\[redacted\]/);
});

test('with git absent the docs root and the records alone are read', () => {
  const root = repo();
  write(root, 'a.md', '# Alpha tracked\n');
  track(root);
  write(root, `${DOC}/d.md`, '# Alpha doc\n');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'find-nogit-'));
  made.push(empty);
  assert.deepStrictEqual(names(find(root, ['alpha'], { PATH: empty })), [`${DOC}/d.md`]);
});

test('one git child process, an ls-files', { skip: process.platform === 'win32' && 'a sh shim on PATH' }, () => {
  const root = repo();
  write(root, 'a.md', '# Alpha\n');
  track(root);
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'find-shim-'));
  made.push(bin);
  const calls = path.join(bin, 'calls.log');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$*" >> "${calls}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
  find(root, ['alpha'], { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  const lines = fs.readFileSync(calls, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 1, lines.join('\n'));
  assert.match(lines[0] ?? '', /ls-files/);
});

test('a workspace member\'s docs and records are searched', () => {
  const root = repo();
  const child = path.join(root, 'api');
  write(root, '.claude/alfred-code.stamp', 'sha: x\n');
  write(child, '.claude/alfred-code.stamp', 'sha: x\n');
  putWorkspace(child, { parent: '..' });
  putWorkspace(root, { children: ['api'] });
  write(child, `${DOC}/m.md`, '# Alpha member\n');
  write(child, '.alfred/state/history/m1.json', JSON.stringify({ session: 'm1', commits: ['f00 alpha commit'] }));
  assert.deepStrictEqual(names(find(root, ['alpha'])).sort(), ['api/.alfred/docs/m.md', 'session m1']);
});

test('the copied route: the engines alone answer', () => {
  const root = repo();
  const hooks = path.join(root, '.claude', 'hooks');
  for (const name of HOOK_ENGINES) write(root, path.join('.claude', 'hooks', name), fs.readFileSync(path.join(HOOKS, name), 'utf8'));
  write(root, '.claude/hooks/package.json', '{"type":"commonjs"}');
  write(root, `${DOC}/d.md`, '# Alpha doc\n');
  write(root, '.alfred/.sensitive-paths', 'none/\n');
  assert.deepStrictEqual(names(find(root, ['alpha'], {}, path.join(hooks, 'history.js'))), [`${DOC}/d.md`]);
});

// The start block's one line.
const LINE = /\nSearch what is saved: node \.claude\/hooks\/history\.js find <words>$/;
const blockOf = (root: string): string => {
  const r = run(root, { hook_event_name: 'SessionStart', session_id: 'now', cwd: root });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput?.additionalContext || '') : '';
};

// The line names the project's copy of the engine, so it needs one that knows `find`.
const installed = (): string => { const root = repo(); write(root, '.claude/hooks/history-find.mts', '\n'); return root; };

test('the start block ends with the search line where records or docs exist, and only there', () => {
  const bare = installed();
  assert.strictEqual(blockOf(bare), '');
  const docs = installed();
  write(docs, `${DOC}/d.md`, '# Doc\n');
  assert.strictEqual(`\n${blockOf(docs)}`.match(LINE)?.[0], '\nSearch what is saved: node .claude/hooks/history.js find <words>');
  const withRecord = installed();
  run(withRecord, { hook_event_name: 'Stop', session_id: 'old', cwd: withRecord, transcript_path: transcript(withRecord, 'old', [['Which?', 'This']]) });
  const block = blockOf(withRecord);
  assert.match(block, /ruled: Which\? -> This/);
  assert.match(block, /history\.js rulings\nSearch what is saved: /);
  assert.ok((block.split('\n').at(-1) ?? '').length <= 120);
});
