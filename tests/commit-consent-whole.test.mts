// The made pull request is the whole message, a commit word beside a generic yes opens no push, a negation right before an act
// word refuses whatever is glued to it, and only a person lifts a person's no. Through the hook's real entry. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const GUARD = path.join(HOOKS, 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-whole-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

type Kind = 'small' | 'large' | 'push';
let n = 0;
function repo(kind: Kind) {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  const dir = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), Array.from({ length: kind === 'small' ? 1 : 80 }, (_, i) => `line ${i}`).join('\n'));
  git('add', '-A');
  if (kind === 'push') git('commit', '-qm', 'second');
  return { dir, head: git('rev-parse', 'HEAD').stdout.trim() };
}
const REPOS: Record<Kind, ReturnType<typeof repo>> = { small: repo('small'), large: repo('large'), push: repo('push') };

const typed = (content: string, at = '10:00:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content } });
const picked = (question: string, label: string, at = '10:02:00', source = 'user_temporary') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick(source), toolUseResult: { answers: { [question]: label } } });

function run(kind: Kind, rows: string[], consent: string, guard = GUARD) {
  const { dir, head } = REPOS[kind];
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const receipt = path.join(dir, '.alfred', 'state', 'approvals', kind === 'push' ? 'PUSH-GATE' : 'COMMIT-GATE');
  fs.mkdirSync(path.dirname(receipt), { recursive: true });
  fs.writeFileSync(receipt, ['VERIFIED review-code', consent, `head: ${head}`, kind === 'push' ? 'spec: 1 commit' : 'spec: 1 files - a.txt',
    'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  const r = legacyBlock(spawnSync(process.execPath, [guard], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `whole-${n}`, tool_name: 'Bash', tool_input: { command: kind === 'push' ? 'git push' : 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
  assert.ok(r.status === 0 || r.status === 2, String(r.stderr));
  return { open: r.status === 0, text: String(r.stderr) };
}
const oneLine = (text: string) => text.replace(/\s+/g, ' ').replaceAll('"', "'").trim();
const opens = (kind: Kind, text: string, quote = oneLine(text)) => run(kind, [typed(text)], `authorized: "${quote}"`).open;

// 1: a commit word in any role is another act
for (const text of ['yes, quick-commit it', 'go ahead and fix/commit it', 'yes, use /commit', 'yes, commit/amend it', 'yes, fix src/commit.ts',
  'go ahead and commit src/a.ts', 'yes, tests/commit only']) {
  test(`a generic yes beside a commit word opens no push: ${text}`, () => {
    assert.equal(opens('push', text), false);
    assert.equal(opens('push', text, 'yes'), false, 'the generic word quoted alone');
  });
}
test('a generic yes alone opens the push', () => { assert.equal(opens('push', 'yes, go ahead'), true); });

// 2: the made pull request is the whole message
const MADE = ['make a PR', 'produce pr', 'make the PR', 'ok. make a PR', 'looks good, thanks. please make a PR.', 'make a PR\nthanks!',
  'can you make a PR?', 'could you please make a PR?', 'commit and make a PR', 'commit it and make a PR', 'push the branch and make a PR',
  'fix the failing login test and make a PR', 'commit this and produce a PR about it', 'please make a PR to main'];
const NOT_MADE = ['make a PR?', 'ok? make a PR', 'make a PR. Only after I approve.', 'make a PR. Scratch that.', 'make a PR\nif CI is green', 'Bob wrote\n\nmake a PR',
  'Ask me first. Then make a PR.', 'the log said\n    make a PR', 'make a PR. \u043d\u0456', 'is this it? Make a PR.', "Bob's note. make a PR",
  'add a button for the menu and make a PR','fix the label commit and make a PR', 'add a command to fix lint and make a PR',
  'add buttons for the labels and make a PR','do not push. Make a PR.', 'stop. make a PR', 'fix it but not yet and make a PR'];
// a quote that spans a filler line is not the request: the request itself is quoted
for (const text of MADE) {
  test(`the whole message opens the push: ${JSON.stringify(text)}`, () => { assert.equal(opens('push', text, text.includes('\n') ? 'make a PR' : oneLine(text)), true); });
}
for (const text of NOT_MADE) {
  test(`opens no push: ${JSON.stringify(text)}`, () => {
    assert.equal(opens('push', text), false);
    assert.equal(opens('push', text, 'make a PR'), false, 'the request quoted alone');
  });
}

// 3: a negation right before the act word
for (const text of ['do not commit.Go on with the tests', 'do not commit.go on', 'do not commit/a.ts', 'do not commit.ts files', 'yes, do not commit.Go on',
  'never stage/commit/x.ts', 'do not `x/y commit`',
  'do not touch commit.ts or commit', 'do not commit src/commit.ts yet']) {
  test(`refused: ${text}`, () => { assert.deepEqual([opens('small', `commit it. ${text}`), opens('large', text)], [false, false]); });
}
test('a stopped file name takes an older consent back', () => { assert.equal(opens('large', 'hold off on the commit.ts'), false); });
for (const text of ['commit it, but do not touch commit.ts','commit it, but do not touch src/commit.ts']) {
  test(`another verb stands between: ${text}`, () => { assert.equal(opens('large', text), true); });
}
test('an extension in capitals is no clear file', () => { assert.equal(opens('large', 'commit it, but do not touch commit.Md'), false); });

// 4: a picked label that asks for the pull request
for (const label of ['Make the PR', 'Make a PR (Recommended)', 'Produce the PR']) {
  test(`a picked label opens the push: ${label}`, () => { assert.equal(run('push', [picked('What next?', label)], `answered: ${label}`).open, true); });
}
test('a picked label that sizes the PR opens none', () => {
  assert.equal(run('push', [picked('What next?', 'Make the PR smaller')], 'answered: Make the PR smaller').open, false);
});

// 5 and 6: only a person lifts a person's no
const Q = 'Commit the change?';
const pick = 'answered: Commit now';
for (const kind of ['small', 'large'] as const) {
  test(`${kind}: a hook's pick lifts no typed refusal`, () => {
    assert.equal(run(kind, [typed('do not commit'), picked(Q, 'Commit now', '10:10:00', 'hook')], pick).open, false);
  });
  test(`${kind}: a hook's pick lifts no Hold`, () => {
    assert.equal(run(kind, [picked(Q, 'Hold'), picked(Q, 'Commit now', '10:10:00', 'hook')], pick).open, false);
  });
  test(`${kind}: a person's pick lifts their Hold`, () => {
    assert.equal(run(kind, [picked(Q, 'Hold'), picked(Q, 'Commit now', '10:10:00')], pick).open, true);
  });
  for (const no of ['Hold', 'No', 'Not yet']) {
    test(`${kind}: a later "${no}" to another question that names the commit takes the pick back`, () => {
      const r = run(kind, [picked(Q, 'Commit now'), picked('Commit it now then?', no, '10:10:00')], pick);
      assert.equal(r.open, false, r.text);
    });
  }
}
test('a person\'s later yes to the act lifts that no', () => {
  assert.equal(run('large', [picked(Q, 'Commit now'), picked('Commit it now then?', 'Hold', '10:10:00'), picked('Ready to commit?', 'Commit', '10:20:00')], pick).open, true);
});

// 'use /commit' asks for the command as 'run /commit' does; the command name alone is no request
for (const text of ['use /commit', 'run /commit', 'please use /commit']) {
  test(`asks for the command: ${text}`, () => { assert.deepEqual([opens('small', text), opens('large', text)], [true, true]); });
}
for (const text of ['/commit', 'do not use /commit']) {
  test(`asks for no commit: ${text}`, () => { assert.equal(opens('large', text), false); });
}

// 7: a quote that names the pull request, where the turn refuses it
for (const [turn, quote] of [['land the fix, but do not make a PR', 'make a PR'], ['do not push or open a PR', 'open a PR'],
  ['push it, but do not open a PR', 'open a PR'], ['do not push it yet. merge conflicts first', 'push it']] as const) {
  test(`the quote does not stand: ${turn}`, () => { assert.equal(opens('push', turn, quote), false); });
}

// 8: more compound parts
for (const text of ['bump/commit/push', 'rebase/push it', 'fix/commit/push', 'review/commit and push']) {
  test(`a compound asks for its acts: ${text}`, () => { assert.equal(opens('push', text), true); });
}

// 10: a route that cannot load is named
test('a missing helper is named, and the pick is not blamed', () => {
  const copy = fs.mkdtempSync(path.join(TMP, 'hooks-'));
  fs.cpSync(HOOKS, copy, { recursive: true });
  fs.rmSync(path.join(copy, 'guard-stop-contract-steps-4.mts'));
  const r = run('large', [picked(Q, 'Commit now')], pick, path.join(copy, 'guard-ungated-commit.js'));
  assert.equal(r.open, false);
  assert.match(r.text, /guard-stop-contract-steps-4\.mts could not be loaded/);
  assert.doesNotMatch(r.text, /was not a yes/);
});
