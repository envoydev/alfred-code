// A small change reads the COMMIT-GATE receipt where the newest turn carries no word of its own: a receipt a large commit
// would pass on lets it through, so an earlier message of the user covers the commits it asked for. A newest turn that
// refuses the commit keeps it shut, and so does every receipt that does not hold. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW, foreignWords } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-receipt-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const EARLIER = 'commit each step when it is done';
let n = 0;
const typed = (text: string, at = '10:00:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: text } });
const picked = (label: string, at = '10:06:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'answered' }] }, ...userPick(), toolUseResult: { answers: { 'Commit the change?': label } } });

interface Case { files?: string[]; newest?: string; rows?: string[]; edit?: (body: string) => string; age?: number }
// a repo with staged one-line files, a transcript holding the earlier consent and a newer turn, and a receipt the helper wrote
function commit({ files = ['a.txt'], newest = 'now fix the typo', rows = [], edit, age = 0 }: Case) {
  const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of files) fs.writeFileSync(path.join(dir, f), 'one\n');
  git('add', '-f', '--', ...files);
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, typed(EARLIER), typed(newest, '10:05:00'), ...rows].join('\n')}\n`);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const h = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'the change', '--authorized', EARLIER, '--probe', 'NOT RUN - fixture', '--format', 'none', '--findings', 'none'], { cwd: dir, encoding: 'utf8', env });
  assert.equal(h.status, 0, h.stderr);
  const receipt = path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE');
  if (edit) {
    const before = fs.readFileSync(receipt, 'utf8');
    const after = edit(before);
    assert.notEqual(after, before, 'the edit changed the receipt');
    fs.writeFileSync(receipt, after);
  }
  if (age) { const at = new Date(Date.now() - age); fs.utimesSync(receipt, at, at); }
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `receipt-${n}`, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env }));
  return { r, dir, ledger: path.join(dir, '.alfred', 'state', 'sessions', `trivial-receipt-${n}`) };
}
const asks = (c: Case) => {
  const { r } = commit(c);
  assert.equal(r.status, 2, `the commit is held: ${JSON.stringify(c.newest ?? c.files)}`);
  assert.match(String(r.stderr), /Blocked: git commit/);
  return String(r.stderr);
};

test('a valid receipt quoting an earlier message passes a one-line commit and records no trivial row', () => {
  const { r, ledger } = commit({});
  assert.equal(r.status, 0, String(r.stderr));
  const rows = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').filter((l) => l && !l.includes('"start"')) : [];
  assert.deepEqual(rows, []);
});

for (const newest of [
  'do not commit yet', 'wait, do not commit', 'do not commit', 'hold off on the commit', 'commit it later', 'I will commit it myself',
  'leave it uncommitted', `do not commit yet ${'and keep reading the file '.repeat(50)}`, foreignWords(3),
]) {
  test(`a newest turn that refuses or cannot be read keeps the receipt shut: ${JSON.stringify(newest.slice(0, 40))}`, () => { asks({ newest }); });
}
test('a later answered refusal keeps the receipt shut', () => {
  asks({ rows: [picked('Do not commit yet')] });
  asks({ rows: [picked('Leave the change uncommitted')] });
});
test('a newest turn that leaves a file of this commit out keeps the receipt shut for it', () => {
  assert.match(asks({ files: ['.env'], newest: 'do not commit .env' }), /takes in \.env/);
  const { r } = commit({ files: ['a.txt'], newest: 'do not commit .env' });
  assert.equal(r.status, 0, String(r.stderr));
});

test('a stale receipt asks', () => { asks({ age: 3 * 60 * 60 * 1000 }); });
test('a receipt whose spec does not cover the files asks', () => {
  assert.match(asks({ files: ['a.txt', 'b.txt'], edit: (b) => b.replace(/^spec:.*$/m, 'spec: 1 files - a.txt') }), /takes in 2/);
});
test('a receipt with an open finding asks', () => { asks({ edit: (b) => b.replace(/^findings:.*$/m, 'findings: 1 major') }); });
test('a garbage receipt asks', () => { asks({ edit: () => 'ok to go\u0000{{{' }); });

test('the refusal names the receipt route', () => {
  assert.match(asks({ newest: 'fix the typo', age: 3 * 60 * 60 * 1000 }), /or, where an earlier message of the user asked for these commits, write the COMMIT-GATE receipt quoting it/);
});
