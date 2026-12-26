// Words that name a commit and ask for none: the verb with an object that is nothing. Through the hook's real entry, as a
// message and as a slash command's arguments, and on the two readers. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { consentIn } from '../stack/hooks/guard-ungated-commit-consent.mts';
import { refusesCommit } from '../stack/hooks/guard-ungated-commit-turns.mts';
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
  assert.equal(commits('/tidy code src/commit commit after each type'), true);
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

// The rule holds for every act verb, and for that act alone. A large change on both gates, the receipt quoting the typed turn.
function largeAct(gate: 'commit' | 'push') {
  const base = fs.mkdtempSync(path.join(TMP, 'b-'));
  const repo = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), repo]);
  const g = (...a: string[]) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'test');
  fs.writeFileSync(path.join(repo, 'seed.txt'), 'seed\n');
  g('add', '-A'); g('commit', '-qm', 'seed'); g('branch', '-M', 'main'); g('push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n'));
  g('add', '-A');
  if (gate === 'push') g('commit', '-qm', 'second');
  return { repo, head: g('rev-parse', 'HEAD').stdout.trim() };
}
const LARGE = { commit: largeAct('commit'), push: largeAct('push') };
function opens(gate: 'commit' | 'push', turn: string): boolean {
  const { repo, head } = LARGE[gate];
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: turn } })].join('\n')}\n`);
  const receipt = path.join(repo, '.alfred', 'state', 'approvals', gate === 'push' ? 'PUSH-GATE' : 'COMMIT-GATE');
  fs.mkdirSync(path.dirname(receipt), { recursive: true });
  fs.writeFileSync(receipt, `VERIFIED review-code\nauthorized: "${turn}"\nhead: ${head}\nspec: ${gate === 'push' ? '1 commit' : '1 files - a.txt'}\nlive-probe: NOT RUN - fixture\nformat: none configured - clean over 1 staged files\nfindings: none\n`);
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `object-${n}`, tool_name: 'Bash', tool_input: { command: gate === 'push' ? 'git push' : 'git commit -m x' }, cwd: repo, transcript_path: tp }),
    cwd: repo, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: repo } }));
  assert.ok(r.status === 0 || r.status === 2, String(r.stderr));
  return r.status === 0;
}
// turn, opens the commit, opens the push
const TURNS: Array<[string, boolean, boolean]> = [
  ['commit and push nothing', true, false],
  ['commit and push none of it', true, false],
  ['commit and push neither', true, false],
  ['commit and push no files', true, false],
  ['commit and merge not a single branch', true, false],
  ['commit and publish absolutely nothing', true, false],
  ['push nothing', false, false],
  ['commit nothing, push the tag', false, true],
  ['push nothing else', true, true],
  ['push it, nothing more', true, true],
  ['commit it, nothing else', true, false],
  ['commit and push, nothing else to do', true, true],
  ['push no matter what', true, true],
];
for (const [turn, commit, push] of TURNS) {
  test(`each act by itself: ${turn}`, () => {
    assert.equal(opens('commit', turn), commit, 'the commit');
    assert.equal(opens('push', turn), push, 'the push');
  });
}

// the colon of a drive letter ends no clause for this reading: a no before such a path reaches its act word
test('a no is read past a drive letter as past a POSIX path', () => {
  const forms = ['do not build in {P} or commit it', "don't take {P} with you when you commit and push", 'no {P}/commit.ts', 'do not {P}/commit.ts'];
  const read = forms.flatMap((form) => ['/tmp/wt-1', 'C:\\a\\wt-1', 'C:/a/wt-1'].map((at) => form.replace('{P}', at)));
  assert.deepStrictEqual(read.filter((text) => !refusesCommit(text)), []);
});

test('a yes past a drive letter counts only where it is one without the letter', () => {
  const noes = ['do not build in {P} or commit it', "don't take {P} with you when you commit and push", 'do not run {P} before you commit'];
  const at = ['/tmp/wt-1', 'C:\\a\\wt-1', 'C:/a/wt-1'];
  assert.deepStrictEqual(noes.flatMap((form) => at.map((p) => form.replace('{P}', p))).filter((text) => consentIn(text, 'COMMIT-GATE') || commits(message(text))), []);
  const yeses = ['commit C:\\a\\x.ts', 'commit C:/a/x.ts', 'fix C:\\a\\x and commit', 'commit the change in C:\\a\\wt-1'];
  assert.deepStrictEqual(yeses.filter((text) => !consentIn(text, 'COMMIT-GATE')), []);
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
