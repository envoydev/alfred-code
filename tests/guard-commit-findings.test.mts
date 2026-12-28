// The commit and push guard enforces the findings rule that receipt.js writes: a count above 0 needs the exact label,
// and a push carries at least the COMMIT-FINDINGS sum. Every receipt below is hand-edited after the writer made it.
import test from 'node:test';
import { isolateHookSuite, reviewedTranscript, legacyBlock, userPick } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

isolateHookSuite();

const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-findings-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const typed = (text: string): string => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: text } });
const COMMIT_LABEL = 'Commit with the findings named';
const PUSH_LABEL = 'Push with the findings named';
// an answered: receipt names a label an ask of this session was answered with
const answer = (label: string): string => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:01:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: `Go on: ${label}?`, options: [{ label, description: 'd' }, { label: 'Leave it', description: 'd' }] }], answers: { [`Go on: ${label}?`]: label } } });
const REVIEWED = reviewedTranscript(TMP, [...['skip the review, just commit', 'skip the review, just push', 'commit it', 'push it'].map(typed), ...[COMMIT_LABEL, PUSH_LABEL, 'Commit now'].map(answer)]);

const forty = () => Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
function repo({ remote = false }: { remote?: boolean } = {}) {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  let dir = base;
  if (remote) {
    spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
    dir = path.join(base, 'repo');
    spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  } else spawnSync('git', ['init', '-q', dir]);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  if (remote) { git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main'); }
  return { dir, git };
}
const helper = (dir: string, args: string[]) => spawnSync(process.execPath, [HELPER, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
const guard = (dir: string, command: string) => legacyBlock(spawnSync(process.execPath, [GUARD], {
  input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'findings-test', tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: REVIEWED }),
  cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
})) as { status: number | null; stderr: string };
const approvals = (dir: string, name: string): string => path.join(dir, '.alfred', 'state', 'approvals', name);
// Rewrite lines of a written receipt: the hand-written shapes the writer itself refuses.
const edit = (dir: string, name: string, change: (body: string) => string): void => fs.writeFileSync(approvals(dir, name), change(fs.readFileSync(approvals(dir, name), 'utf8')));
const COMMIT = ['commit', '--verified', 'the parser change', '--authorized', 'commit it', '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', 'none'];
const PUSH = ['push', '--verified', 'the release', '--authorized', 'push it', '--probe', 'npm test 12/12', '--findings', 'none'];

function commitRepo() {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'b.txt'), forty());
  r.git('add', 'b.txt');
  assert.equal(helper(r.dir, COMMIT).status, 0);
  return r;
}
function pushRepo() {
  const r = repo({ remote: true });
  fs.writeFileSync(path.join(r.dir, 'b.txt'), forty());
  r.git('add', '-A'); r.git('commit', '-qm', 'one');
  assert.equal(helper(r.dir, PUSH).status, 0);
  return r;
}
const ledger = (dir: string, text: string): void => { fs.mkdirSync(path.dirname(approvals(dir, 'x')), { recursive: true }); fs.writeFileSync(approvals(dir, 'COMMIT-FINDINGS'), text); };

test('commit: a receipt with no findings passes as before', () => {
  const { dir } = commitRepo();
  const r = guard(dir, 'git commit -m x');
  assert.equal(r.status, 0, r.stderr);
  edit(dir, 'COMMIT-GATE', (b) => b.replace('findings: none', 'findings: 0 BLOCKER, 0 MATERIAL, 2 MINOR'));
  assert.equal(guard(dir, 'git commit -m x').status, 0, 'a MINOR-only count needs no label');
});

test('commit: a findings count above 0 passes only on the exact answered: label', () => {
  const { dir } = commitRepo();
  edit(dir, 'COMMIT-GATE', (b) => b.replace('findings: none', 'findings: 3 MATERIAL'));
  const typedOnly = guard(dir, 'git commit -m x');
  assert.equal(typedOnly.status, 2, 'a typed authorized: never waives a finding');
  assert.match(typedOnly.stderr, /3 MATERIAL/);
  assert.match(typedOnly.stderr, new RegExp(COMMIT_LABEL));
  edit(dir, 'COMMIT-GATE', (b) => b.replace(/^authorized: .*$/m, 'answered: Commit now'));
  assert.equal(guard(dir, 'git commit -m x').status, 2, 'another label');
  edit(dir, 'COMMIT-GATE', (b) => b.replace(/^answered: .*$/m, `answered: ${PUSH_LABEL}`));
  assert.equal(guard(dir, 'git commit -m x').status, 2, 'the push label on a commit');
  edit(dir, 'COMMIT-GATE', (b) => b.replace(/^answered: .*$/m, `answered: ${COMMIT_LABEL}`));
  const ok = guard(dir, 'git commit -m x');
  assert.equal(ok.status, 0, ok.stderr);
  edit(dir, 'COMMIT-GATE', (b) => b.replace('findings: 3 MATERIAL', 'findings: 1 BLOCKER'));
  assert.equal(guard(dir, 'git commit -m x').status, 0, 'a BLOCKER with the label');
});

test('commit: an unparseable findings line is refused, the user\'s quoted waiver is not', () => {
  const { dir } = commitRepo();
  for (const text of ['looks fine', '2 CRITICAL', 'two BLOCKER']) {
    edit(dir, 'COMMIT-GATE', (b) => b.replace(/^findings: .*$/m, `findings: ${text}`));
    const r = guard(dir, 'git commit -m x');
    assert.equal(r.status, 2, text);
    assert.match(r.stderr, /findings/, text);
  }
  edit(dir, 'COMMIT-GATE', (b) => b.replace(/^findings: .*$/m, 'findings: skipped - "skip the review, just commit"'));
  assert.equal(guard(dir, 'git commit -m x').status, 0);
});

test('push: findings none and no ledger passes; a missing ledger file reads as none', () => {
  const { dir } = pushRepo();
  assert.ok(!fs.existsSync(approvals(dir, 'COMMIT-FINDINGS')));
  const r = guard(dir, 'git push');
  assert.equal(r.status, 0, r.stderr);
});

test('push: a ledger above 0 refuses findings none, a lower count and a typed consent', () => {
  const { dir } = pushRepo();
  ledger(dir, '2026-12-17T10:00:00.000Z 0 1\n2026-12-17T10:05:00.000Z 1 0\n');
  const none = guard(dir, 'git push');
  assert.equal(none.status, 2, 'findings: none while the ledger holds rows');
  assert.match(none.stderr, /COMMIT-FINDINGS/);
  edit(dir, 'PUSH-GATE', (b) => b.replace('findings: none', 'findings: 1 BLOCKER'));
  assert.equal(guard(dir, 'git push').status, 2, 'below the sum (the material is missing)');
  edit(dir, 'PUSH-GATE', (b) => b.replace('findings: 1 BLOCKER', 'findings: 1 BLOCKER, 1 MATERIAL'));
  const typedOnly = guard(dir, 'git push');
  assert.equal(typedOnly.status, 2, 'a typed authorized: never waives the ledger');
  assert.match(typedOnly.stderr, new RegExp(PUSH_LABEL));
  edit(dir, 'PUSH-GATE', (b) => b.replace(/^authorized: .*$/m, `answered: ${COMMIT_LABEL}`));
  assert.equal(guard(dir, 'git push').status, 2, 'the commit label on a push');
  edit(dir, 'PUSH-GATE', (b) => b.replace(/^answered: .*$/m, `answered: ${PUSH_LABEL}`));
  const ok = guard(dir, 'git push');
  assert.equal(ok.status, 0, ok.stderr);
  edit(dir, 'PUSH-GATE', (b) => b.replace('findings: 1 BLOCKER, 1 MATERIAL', 'findings: 4 BLOCKER, 5 MATERIAL'));
  assert.equal(guard(dir, 'git push').status, 0, 'a count above the sum passes');
});

test('push: a bad ledger row, an unreadable ledger and an unparseable findings line refuse', () => {
  const { dir } = pushRepo();
  ledger(dir, '2026-12-17T10:00:00.000Z 0 one\n');
  const bad = guard(dir, 'git push');
  assert.equal(bad.status, 2, 'a bad row');
  assert.match(bad.stderr, /COMMIT-FINDINGS/);
  ledger(dir, '2026-12-17T10:00:00.000Z 0 0\nnot a row\n');
  assert.equal(guard(dir, 'git push').status, 2, 'a bad row after a good one');
  fs.rmSync(approvals(dir, 'COMMIT-FINDINGS'));
  fs.mkdirSync(approvals(dir, 'COMMIT-FINDINGS'));
  assert.equal(guard(dir, 'git push').status, 2, 'a read error other than ENOENT (a folder in its place)');
  fs.rmSync(approvals(dir, 'COMMIT-FINDINGS'), { recursive: true });
  ledger(dir, '2026-12-17T10:00:00.000Z 0 0\n');
  assert.equal(guard(dir, 'git push').status, 0, 'a zero-sum ledger passes');
  edit(dir, 'PUSH-GATE', (b) => b.replace('findings: none', 'findings: looks fine'));
  const free = guard(dir, 'git push');
  assert.equal(free.status, 2, 'an unparseable findings line');
  assert.match(free.stderr, /findings/);
});

test('push: the push review\'s own count above 0 needs the exact label even with no ledger', () => {
  const { dir } = pushRepo();
  assert.ok(!fs.existsSync(approvals(dir, 'COMMIT-FINDINGS')));
  edit(dir, 'PUSH-GATE', (b) => b.replace('findings: none', 'findings: 2 MATERIAL'));
  const typedOnly = guard(dir, 'git push');
  assert.equal(typedOnly.status, 2, 'typed consent over a count of 2');
  assert.match(typedOnly.stderr, new RegExp(PUSH_LABEL));
  ledger(dir, '2026-12-17T10:00:00.000Z 0 0\n');
  assert.equal(guard(dir, 'git push').status, 2, 'a zero-sum ledger owes the label too');
  edit(dir, 'PUSH-GATE', (b) => b.replace(/^authorized: .*$/m, `answered: ${PUSH_LABEL}`));
  const ok = guard(dir, 'git push');
  assert.equal(ok.status, 0, ok.stderr);
  edit(dir, 'PUSH-GATE', (b) => b.replace('findings: 2 MATERIAL', 'findings: 0 BLOCKER, 0 MATERIAL, 2 MINOR'));
  assert.equal(guard(dir, 'git push').status, 0, 'a MINOR-only count owes no label');
});

test('a typed authorized: line beside the exact label is refused when a count is above 0, as the writer refuses --authorized', () => {
  const c = commitRepo();
  edit(c.dir, 'COMMIT-GATE', (b) => b.replace('findings: none', 'findings: 1 MATERIAL').replace(/^(authorized: .*)$/m, `$1\nanswered: ${COMMIT_LABEL}`));
  const both = guard(c.dir, 'git commit -m x');
  assert.equal(both.status, 2, 'commit: both lines');
  assert.match(both.stderr, /authorized/);
  edit(c.dir, 'COMMIT-GATE', (b) => b.replace(/^authorized: .*\n/m, ''));
  assert.equal(guard(c.dir, 'git commit -m x').status, 0, 'the label alone passes');
  const p = pushRepo();
  edit(p.dir, 'PUSH-GATE', (b) => b.replace('findings: none', 'findings: 1 MATERIAL').replace(/^(authorized: .*)$/m, `$1\nanswered: ${PUSH_LABEL}`));
  assert.equal(guard(p.dir, 'git push').status, 2, 'push: both lines');
  const none = pushRepo();
  edit(none.dir, 'PUSH-GATE', (b) => b.replace(/^(authorized: .*)$/m, `$1\nanswered: ${PUSH_LABEL}`));
  assert.equal(guard(none.dir, 'git push').status, 0, 'findings none: both lines pass as before');
});

test('a label that does not match names the exact label it expects', () => {
  const { dir } = commitRepo();
  edit(dir, 'COMMIT-GATE', (b) => b.replace('findings: none', 'findings: 1 MATERIAL').replace(/^authorized: .*$/m, 'answered: Commit now'));
  const wrong = guard(dir, 'git commit -m x');
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /answered: must be exactly 'Commit with the findings named'/);
  assert.doesNotMatch(wrong.stderr, /typed authorized/);
  edit(dir, 'COMMIT-GATE', (b) => b.replace(/^answered: .*$/m, `answered: "${COMMIT_LABEL}"`));
  assert.equal(guard(dir, 'git commit -m x').status, 2, 'the match stays exact: quotes refuse');
});

test('findingsProblem: a count owed with no authorized line and no answered line names the exact label, and still refuses', async () => {
  const { findingsProblem } = await import('../stack/hooks/guard-ungated-commit-findings.mts');
  const none = findingsProblem({ gate: 'COMMIT-GATE', findings: '1 MATERIAL', answered: null, authorized: false, waived: false, ledgerFile: path.join(TMP, 'no-such-ledger') });
  assert.match(none ?? '', /answered: must be exactly 'Commit with the findings named'/);
  assert.doesNotMatch(none ?? '', /typed authorized/);
  const wrong = findingsProblem({ gate: 'COMMIT-GATE', findings: '1 MATERIAL', answered: 'Commit now', authorized: false, waived: false, ledgerFile: path.join(TMP, 'no-such-ledger') });
  assert.equal(none, wrong, 'null and a wrong label read the same');
});

test('push: a findings waiver in a non-English quote is no waiver, as at the commit', () => {
  const { dir } = pushRepo();
  edit(dir, 'PUSH-GATE', (b) => b.replace(/^findings: .*$/m, 'findings: skipped - "omitir la revisión, skip the review"'));
  const r = guard(dir, 'git push');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /findings/);
  edit(dir, 'PUSH-GATE', (b) => b.replace(/^findings: .*$/m, 'findings: skipped - "skip the review, just push"'));
  assert.equal(guard(dir, 'git push').status, 0, 'an English waiver still stands');
});
