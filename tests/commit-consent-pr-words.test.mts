// The words that ask for a pull request and so for its push, and the refusals that name what passes. Through the hook's
// real entry and on the readers. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { consentIn } from '../stack/hooks/guard-ungated-commit-receipts.mts';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-pr-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// a clone one commit ahead of its remote
const dir = path.join(TMP, 'repo');
spawnSync('git', ['init', '-q', '--bare', path.join(TMP, 'remote.git')]);
spawnSync('git', ['clone', '-q', path.join(TMP, 'remote.git'), dir]);
const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
git('add', '-A'); git('commit', '-qm', 'second');

let n = 0;
const gateFile = path.join(dir, '.alfred', 'state', 'approvals', 'PUSH-GATE');
// `git push` under a receipt quoting `quote`, after the user typed `typed`; no receipt where `quote` is null
function push(typed: string, quote: string | null) {
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: typed } })].join('\n')}\n`);
  fs.mkdirSync(path.dirname(gateFile), { recursive: true });
  if (quote === null) fs.rmSync(gateFile, { force: true });
  else fs.writeFileSync(gateFile, `VERIFIED review-code\nauthorized: "${quote}"\nhead: ${git('rev-parse', 'HEAD').stdout.trim()}\nspec: 1 commit\nlive-probe: NOT RUN - fixture\nfindings: none\n`);
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `pr-${n}`, tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
}

const YES = ['commit this and produce a PR about it', 'produce pr', 'make a pr', 'make the PR', 'commit and then make a pull request',
  'can you make a PR', 'go ahead with making a PR', 'make a PR to main'];
const NO = ['make the PR smaller', 'make the PR description shorter', 'did you make a PR?', 'have you created pr?', 'why did it produce a PR?',
  'do not produce a PR', 'commit it but make no PR', 'prepare a pull request', 'the script produces a PR body',
  'produce a PR summary', 'make the PR easier to review', 'the job makes a PR'];

for (const text of YES) {
  test(`opens the push: ${text}`, () => {
    assert.equal(consentIn(text, 'PUSH-GATE'), true, 'consentIn');
    const r = push(text, text);
    assert.equal(r.status, 0, String(r.stderr));
  });
}
for (const text of NO) {
  test(`opens no push: ${text}`, () => {
    for (const part of text.split(/[.!?\n]+/).filter(Boolean)) assert.equal(consentIn(part, 'PUSH-GATE'), false, 'consentIn');
    assert.equal(push(text, text).status, 2);
  });
}
for (const text of ['do not produce a PR', 'commit it but make no PR']) {
  test(`refuses the pull request: ${text}`, () => {
    const detail: { prRefused?: boolean } = {};
    assert.equal(consentIn(text, 'PUSH-GATE', detail), false);
    assert.equal(detail.prRefused, true);
  });
}
test('a refused PR leaves a plain push standing', () => {
  for (const text of ['push it, never open a PR', "push it, don't open a PR", 'push to the existing PR, do not open a new PR', "don't open a PR yet, just push the branch"]) {
    assert.equal(consentIn(text, 'PUSH-GATE'), true, text);
    const r = push(text, text);
    assert.equal(r.status, 0, `${text}: ${r.stderr}`);
  }
});
test('a refused PR leaves the commit asked for', () => { assert.equal(consentIn('commit it but make no PR', 'COMMIT-GATE'), true); });
test('a sizing word is no refusal of the push', () => { assert.equal(consentIn('push it and do not make the PR bigger', 'PUSH-GATE'), true); });

test('prepare a pull request: the refusal names the words that open the gate', () => {
  for (const quote of ['prepare a pull request', null]) {
    const r = push('prepare a pull request', quote);
    assert.equal(r.status, 2);
    assert.match(String(r.stderr), /say 'open the PR'/);
  }
  assert.doesNotMatch(String(push('tidy the code', null).stderr), /open the PR/);
});

test('a note inside the quotes: the refusal names the words the user typed alone', () => {
  const r = push('Yes', 'Yes (typed in answer to: shall I push it now)');
  assert.equal(r.status, 2);
  assert.match(String(r.stderr), /the user typed only "Yes" - write authorized: "Yes" and put the question on the VERIFIED line/);
});
test('a long typed message is cut at 60 characters in that line', () => {
  const typed = 'push the branch up to the server once the last of these notes is in the folder';
  const r = push(typed, `${typed} (typed in answer to: shall I)`);
  assert.equal(r.status, 2);
  const said = /the user typed only "([^"]*)"/.exec(String(r.stderr))?.[1] ?? '';
  assert.ok(said.length > 0 && said.length <= 60 && typed.startsWith(said), `cut at a word: ${said}`);
});
test('a quote that no typed message starts gets no such line', () => {
  const r = push('tidy the code', 'push it now');
  assert.equal(r.status, 2);
  assert.doesNotMatch(String(r.stderr), /the user typed only/);
});
test('the skill says the quote holds the words alone', () => {
  const skill = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'SKILL.md'), 'utf8');
  assert.match(skill, /no note inside the quotes/);
});
