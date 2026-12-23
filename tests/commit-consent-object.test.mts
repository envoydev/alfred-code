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
