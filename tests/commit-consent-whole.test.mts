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
const picked = (question: string, label: string, at = '10:02:00', source = 'user_temporary') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick(source), toolUseResult: { questions: [{ question, header: 'Next', options: [{ label }, { label: 'Hold' }] }], answers: { [question]: label } } });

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

// ---- fix pass 4 ----
const openPick = (kind: Kind, first: string, ...later: string[]) => run(kind, [picked('What next?', first), ...later], `answered: ${first}`).open;
const later = (question: string, label: string) => picked(question, label, '10:10:00');

// P1: a typed no to the pull request takes back a pick that names one, in either wording
for (const label of ['Make a PR', 'Make the PR (Recommended)', 'Produce the PR', 'Open a PR']) {
  for (const no of ['do not make a PR', 'do not open a PR']) {
    test(`P1 typed "${no}" takes back "${label}"`, () => { assert.equal(openPick('push', label, typed(no, '10:05:00')), false); });
  }
}

// P2: a picked no counts for the act its question asks
for (const question of ['Open a PR too?', 'Merge it to main as well?', 'Force push?', 'Bump the release version?']) {
  test(`P2 the push stands after No to "${question}"`, () => { assert.equal(openPick('push', 'Push now', later(question, 'No')), true); });
}
for (const [question, no] of [['Push the 3 commits now?', 'Not yet'], ['Commit done. Push it?', 'No'], ['Add a co-author line to the commit?', 'No'],
  ['Include the lockfile in the commit?', 'No'], ['Squash the commits first?', 'No'], ['Split into two commits?', 'No']] as const) {
  test(`P2 the commit stands after ${no} to "${question}"`, () => {
    assert.deepEqual([openPick('small', 'Commit now', later(question, no)), openPick('large', 'Commit now', later(question, no))], [true, true]);
  });
}
for (const [kind, question] of [['large', 'Commit now?'], ['small', 'Shall I commit?'], ['large', 'Commit and push?'], ['push', 'Push it?'],
  ['push', 'Commit and push?'], ['push', 'Commit done. Push it?']] as const) {
  test(`P2 No to "${question}" takes the ${kind} pick back`, () => {
    assert.equal(openPick(kind, kind === 'push' ? 'Push now' : 'Commit now', later(question, 'No')), false);
  });
}
test('P2 a No to the PR question takes back a pick that names the PR', () => { assert.equal(openPick('push', 'Make a PR', later('Open a PR too?', 'No')), false); });

// Q1: making, creating or adding the commit is the commit; with another object it is another act
for (const question of ['Create the commit?', 'Make the commit now?', 'Add a commit for the docs?', 'Make a new commit?']) {
  test(`Q1 No to "${question}" takes the pick back`, () => {
    assert.deepEqual([openPick('small', 'Commit now', later(question, 'No')), openPick('large', 'Commit now', later(question, 'No'))], [false, false]);
  });
}
for (const question of ['Amend the commit?', 'Squash the commits?', 'Add a trailer to the commit?', 'Make the commit message shorter?']) {
  test(`Q1 the commit stands after No to "${question}"`, () => { assert.equal(openPick('large', 'Commit now', later(question, 'No')), true); });
}
// Q2: the question's act against the acts the picked label names
for (const [label, question] of [['Merge it', 'Merge it now?'], ['Merge the PR', 'Merge the PR to main?'], ['Publish now', 'Publish it now?']] as const) {
  test(`Q2 No to "${question}" takes "${label}" back`, () => { assert.equal(openPick('push', label, later(question, 'No')), false); });
}
test('Q2 a push pick stands after No to a merge', () => { assert.equal(openPick('push', 'Push now', later('Merge it to main as well?', 'No')), true); });
// Q3: a typed stop of the pull request
for (const label of ['Open a PR', 'Make a PR', 'Make the PR (Recommended)', 'Produce the PR']) {
  for (const stop of ['wait, no PR yet', 'no PR yet', 'no PR for now', 'not the PR yet']) {
    test(`Q3 typed "${stop}" takes back "${label}"`, () => { assert.equal(openPick('push', label, typed(stop, '10:05:00')), false); });
  }
}
test('Q3 a push pick stands after "no PR yet", and a PR pick after "there is no PR yet, so make one"', () => {
  assert.equal(openPick('push', 'Push now', typed('no PR yet', '10:05:00')), true);
  assert.equal(openPick('push', 'Open a PR', typed('there is no PR yet, so make one', '10:05:00')), true);
});

// P3: the other noes
for (const no of ['Don\'t commit', 'Don\u2019t commit', 'Not now', 'Cancel']) {
  for (const kind of ['small', 'large'] as const) {
    test(`P3 ${kind}: "${no}" takes the pick back`, () => { assert.equal(openPick(kind, 'Commit now', later('Shall I commit part two?', no)), false); });
  }
}
test('P3 "Don\'t push" takes a push pick back and no commit pick', () => {
  assert.equal(openPick('push', 'Push now', later('Push it?', 'Don\'t push')), false);
  assert.equal(openPick('large', 'Commit now', later('Commit and push?', 'Don\'t push')), true);
});

// P4: a commit word that is a noun names no other act
test('P4 "yes, the commit looks good" opens the push', () => {
  assert.deepEqual([opens('push', 'yes, the commit looks good'), opens('push', 'yes, the commit looks good', 'yes')], [true, true]);
});

// P5: a command that names the three acts
for (const text of ['use /commit-push-pr', 'run /commit-push-pr']) {
  test(`P5 ${text} asks for the commit and the push`, () => { assert.deepEqual([opens('large', text), opens('push', text)], [true, true]); });
}
test('P5 a refused command stays refused', () => { assert.deepEqual([opens('large', 'do not run /commit-push-pr'), opens('push', 'yes, do not use /commit-push-pr')], [false, false]); });

// P6: polite forms
for (const [text, quote] of [['ok, make a PR', 'ok, make a PR'], ['make a PR, please', 'make a PR, please'], ['ok, thanks, make a PR', 'make a PR'],
  ['<ide_opened_file>The user opened a.ts</ide_opened_file>\nmake a PR', 'make a PR'], ['<ide_selection>the user selected: "x"</ide_selection>\nmake a PR', 'make a PR'],
  ['make a PR for this branch', 'make a PR for this branch']] as const) {
  test(`P6 opens: ${JSON.stringify(text)}`, () => { assert.equal(opens('push', text, quote), true); });
}
for (const [text, quote] of [['wait, make a PR', 'make a PR'], ['make a PR, ok?', 'make a PR'], ['<ide_selection>make a PR</ide_selection>', 'make a PR']] as const) {
  test(`P6 opens nothing: ${JSON.stringify(text)}`, () => { assert.equal(opens('push', text, quote), false); });
}
for (const text of ['make a PR for develop', 'commit, push and make a PR']) {
  test(`P6 the refusal of "make a PR" names the words that open it: ${text}`, () => {
    const r = run('push', [typed(text)], 'authorized: "make a PR"');
    assert.equal(r.open, false);
    assert.match(r.text, /say 'open the PR'/);
  });
}

// P7: built inputs
for (const text of ['do not edit commit.ts and commit', 'do not ever commit.ts', 'do not touch src/commit.ts, stage or commit', 'do not touch commit.ts or stage or commit']) {
  test(`P7 refused: ${text}`, () => { assert.equal(opens('large', text), false); });
}
