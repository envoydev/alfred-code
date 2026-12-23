// Words that name a commit and ask for none: the verb with an object that is nothing. Through the hook's real entry, as a
// message and as a slash command's arguments, and on the two readers. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { consentIn, refusesCommit } from '../stack/hooks/guard-ungated-commit-receipts.mts';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-object-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// one staged one-line change: the typed word alone opens it
const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
git('add', '-A'); git('commit', '-qm', 'seed');
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
git('add', '-A');

let n = 0;
const message = (text: string) => text;
const command = (args: string) => `<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n<command-args>${args}</command-args>`;
function commits(...turns: string[]): boolean {
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  const rows = turns.map((content, i) => JSON.stringify({ type: 'user', timestamp: `2026-11-27T10:0${i}:00Z`, message: { role: 'user', content } }));
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `object-${n}`, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
  assert.ok(r.status === 0 || r.status === 2, String(r.stderr));
  return r.status === 0;
}

const NOTHING = ['commit nothing', 'commit none of it', 'commit no files', 'commit nothing yet', 'commit neither', 'commit not a single file', 'commit absolutely nothing'];
const YES = ['commit, nothing else to do', 'commit it, no push', 'commit with no message body', 'commit and push nothing', 'commit no matter what', 'commit now, none of the tests are slow'];

// a verb that is part of a path or a compound name asks for nothing
const NAMES = ['fix src/commit.ts', 'code src/commit', 'code ./commit', 'look at hooks/commit-gate', 'read docs/commit', 'tests commit-api',
  'open ./commit and fix the bug', 'fix commit.ts', 'read src\\commit', 'run the pre-commit hook', 'open "src/old commit.md"',
  'read `docs/how commit works`','fix src/push.ts', 'rename release-notes'];
const WORDS = ['commit src/commit.ts', 'commit ./a.ts', 'fix src/commit.ts and commit it', 'commit -m "x"', 'git commit', 're-commit it', 'commit.',
  'commit. Then stop', 'commit/push it', 'commit-and-push', '...commit it'];

for (const text of NAMES) {
  test(`a name, no consent: ${text}`, () => {
    assert.equal(consentIn(text, 'COMMIT-GATE'), false, 'consentIn');
    assert.equal(refusesCommit(text), false, 'refusesCommit');
    assert.equal(commits(message(text)), false, 'as a message');
    assert.equal(commits(command(text)), false, 'as slash-command arguments');
  });
}
for (const text of WORDS) {
  test(`a word of its own: ${text}`, () => {
    assert.equal(commits(message(text)), true, 'as a message');
    assert.equal(commits(command(text)), true, 'as slash-command arguments');
  });
}
test('a slash command keeps the commit its arguments ask for beside a path', () => {
  assert.equal(commits('/loop-quality code src/commit commit after each type'), true);
});
test('a name beside a refusal stays no refusal, and a refused verb still refuses', () => {
  assert.equal(commits('commit it, but do not touch src/commit.ts'), true, 'a path is no refusal');
  for (const text of ['commit it. Never auto-commit', "commit it. Don't commit/push", 'commit it. Do not commit-and-push']) {
    assert.equal(commits(text), false, text);
  }
});
// the receipt's quote is a word cut out of the turn: a name there is no place for it
test('a quote cut out of a path is not the word the user typed', () => {
  assert.equal(commits('fix src/commit.ts', 'now the other one'), false);
  for (const [turn, want] of [['fix src/commit.ts', false], ['commit src/commit.ts', true]] as const) {
    const tp = path.join(TMP, `t-${++n}.jsonl`);
    fs.writeFileSync(tp, `${[REVIEW_ROW, JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: turn } })].join('\n')}\n`);
    fs.writeFileSync(path.join(dir, 'big.txt'), Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n'));
    git('add', 'big.txt');
    const gate = path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE');
    fs.mkdirSync(path.dirname(gate), { recursive: true });
    fs.writeFileSync(gate, `VERIFIED review-code\nauthorized: "commit"\nhead: ${git('rev-parse', 'HEAD').stdout.trim()}\nspec: 2 files - a.txt, big.txt\nlive-probe: NOT RUN - fixture\nformat: none configured - clean over 2 staged files\nfindings: none\n`);
    const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `object-${n}`, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: dir, transcript_path: tp }),
      cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
    git('rm', '-qf', 'big.txt');
    fs.rmSync(gate);
    assert.equal(r.status, want ? 0 : 2, `${turn}: ${r.stderr}`);
  }
});

for (const text of NOTHING) {
  test(`refused: ${text}`, () => {
    assert.equal(consentIn(text, 'COMMIT-GATE'), false, 'consentIn');
    assert.equal(refusesCommit(text), true, 'refusesCommit');
    assert.equal(commits(message(text)), false, 'as a message');
    assert.equal(commits(command(text)), false, 'as slash-command arguments');
    assert.equal(commits('commit it', message(text)), false, 'after an earlier yes');
    assert.equal(commits('commit it', command(text)), false, 'as arguments after an earlier yes');
    assert.equal(commits(message(text), 'commit it'), true, 'a later yes opens it again');
  });
}
for (const text of YES) {
  test(`still a yes: ${text}`, () => {
    assert.equal(consentIn(text, 'COMMIT-GATE'), true, 'consentIn');
    assert.equal(refusesCommit(text), false, 'refusesCommit');
    assert.equal(commits(message(text)), true, 'as a message');
    assert.equal(commits(command(text)), true, 'as slash-command arguments');
  });
}
