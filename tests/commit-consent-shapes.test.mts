// A yes is a closed shape, a no is read wide: the made pull request, names and compounds, a long message, a quote cut from a
// longer turn and a pick taken back. Through the hook's real entry, both gates, a small and a large commit. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { commitConsentPick } from '../stack/hooks/guard-stop-contract-steps-4.mts';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-shapes-'));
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
const picked = (question: string, label: string, at = '10:02:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers: { [question]: label } } });

// the hook's run: `consent` is the receipt's authorized: or answered: line, null for no receipt
function run(kind: Kind, rows: string[], consent: string | null) {
  const { dir, head } = REPOS[kind];
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const receipt = path.join(dir, '.alfred', 'state', 'approvals', kind === 'push' ? 'PUSH-GATE' : 'COMMIT-GATE');
  fs.mkdirSync(path.dirname(receipt), { recursive: true });
  if (consent === null) fs.rmSync(receipt, { force: true });
  else {
    fs.writeFileSync(receipt, ['VERIFIED review-code', consent, `head: ${head}`, kind === 'push' ? 'spec: 1 commit' : 'spec: 1 files - a.txt',
      'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  }
  const started = Date.now();
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `shapes-${n}`, tool_name: 'Bash', tool_input: { command: kind === 'push' ? 'git push' : 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
  assert.ok(r.status === 0 || r.status === 2, String(r.stderr));
  return { open: r.status === 0, text: String(r.stderr), ms: Date.now() - started };
}
const oneLine = (text: string) => text.replace(/\s+/g, ' ').replaceAll('"', "'").trim();
const typedOpens = (kind: Kind, text: string, quote = oneLine(text)) => run(kind, [typed(text)], `authorized: "${quote}"`).open;
const KINDS: Kind[] = ['small', 'large', 'push'];
const all = (text: string) => KINDS.map((kind) => typedOpens(kind, text));

// C1: a negated act word is a no, but for a clear file
for (const text of ['yes, do not touch src/commit', 'do it, but do not edit hooks/commit-gate', 'yes, but don\'t commit-all', 'approve, do not commit.Wait for me', 'go ahead, do not run /commit']) {
  test(`a negated name refuses: ${text}`, () => { assert.deepEqual([typedOpens('small', text), typedOpens('large', text)], [false, false]); });
}
for (const text of ['yes, do not touch src/commit', 'yes, don\'t push-to-prod', 'yes, no deploy/push']) {
  test(`a negated name refuses the push: ${text}`, () => { assert.equal(typedOpens('push', text), false); });
}
for (const text of ['yes, do not use ./commit', 'yes, but do not run `scripts/x commit`', 'do it. do not commit.ts files']) {
  test(`a clear file under a negation leaves a generic yes no consent: ${text}`, () => { assert.deepEqual(all(text), [false, false, false]); });
}
for (const text of ['commit it, but do not touch src/commit.ts', 'commit it, but do not touch ../commit', 'commit it, but do not open "src/old commit.md"']) {
  test(`a clear file is no refusal: ${text}`, () => { assert.equal(typedOpens('large', text), true); });
}

// C3: the made pull request
const MADE = ['make a PR', 'produce pr', 'make the PR', 'commit this and produce a PR about it', 'commit and then make a pull request',
  'can you make a PR', 'ok please make a PR to main', 'fix the login and make a PR for these changes', 'make a PR. Thanks'];
const NOT_MADE = ['make a PR?', 'should I fix it and make a PR?', 'the reviewer wrote: please make a PR', 'Bob said, make a PR', '> make a PR',
  'Ticket text:\nFix the bug.\nMake a PR.', '```\nmake a PR\n```', '"ok", make a PR', 'tests pass, make a PR', 'if the tests pass make a PR',
  'wait for my OK and make a PR', 'add a button to make a PR', 'add a command to fix lint and make a PR', 'the bot produces a PR', 'makes a PR',
  'make a PR. No, wait.', 'make a PR. Actually don\'t.', 'make a PR later', 'make a PR for Bob\'s repo', 'make a PR tomorrow', 'make the PR smaller',
  'please produce a draft PR', 'do not fix it and make a PR', 'I will fix it and make a PR'];
for (const text of MADE) test(`opens the push: ${text}`, () => { assert.equal(typedOpens('push', text), true); });
for (const text of NOT_MADE) test(`opens no push: ${JSON.stringify(text)}`, () => { assert.equal(typedOpens('push', text), false); });

// I1, I2, I3: commit, push
const ACTS: Array<[string, boolean, boolean]> = [
  ['squash-merge the PR', true, true], ['force-push the branch', true, true], ['auto-merge it', true, true], ['stage/commit the changes', true, false],
  ['add/commit/push', true, true], ['commit/PR please', true, false], ['commit-then-push', true, true], ['run /commit', true, false],
  ['/commit', false, false],['Done.Commit it', true, false], ['looks good.push it', true, true], ['- fix a\n-commit it', true, false],
  ['commit nothing but the fix', true, false], ['commit nothing except the docs', true, false], ['commit nothing other than a.ts', true, false],
  ['commit no push', true, false], ['commit no PR', true, false], ["yes, don't push-to-prod", true, false], ["yes but don't push/deploy", true, false],
  ["push it, don't open a PR", true, true], ['push to the existing PR, do not open a new PR', true, true],
  ["don't open a PR yet, just push the branch", true, true], ['push it, never open a PR', true, true],
];
for (const [text, commit, push] of ACTS) {
  test(`commit and push read apart: ${JSON.stringify(text)}`, () => {
    assert.equal(typedOpens('large', text), commit, 'the commit');
    assert.equal(typedOpens('push', text), push, 'the push');
  });
}

// I4: the stop hook shares the reader
for (const label of ['Stage/commit the fix (Recommended)', 'Squash-merge the branch (Recommended)', 'Force-push the branch']) {
  test(`the stop hook reads a consent: ${label}`, () => { assert.equal(commitConsentPick('Go on?', label), true); });
}

// I5: a long message
const filler = 'and then we looked at the notes again. '.repeat(5200);
test('200 KB: a consent at the head or the tail holds, one in the middle does not', () => {
  assert.equal(run('small', [typed(`commit it. ${filler}`)], null).open, true, 'head');
  assert.equal(run('small', [typed(`${filler} commit it.`)], null).open, true, 'tail');
  assert.equal(run('small', [typed(`${filler} commit it. ${filler}`)], null).open, false, 'middle');
});
test('200 KB: a refusal in the middle is read', () => {
  assert.equal(run('small', [typed(`commit it. ${filler} do not commit. ${filler}`)], null).open, false);
});

// C2: a quote holds for a push only where the turn it is cut from asks for it
const CUT: Array<[string, string]> = [['do not open a PR', 'open a PR'], ['never push it', 'push it'], ['the reviewer wrote: please make a PR', 'make a PR'],
  ['I will not open a PR', 'open a PR'], ['push it. Do not push.', 'push it'], ['make a PR. No, wait.', 'make a PR']];
for (const [turn, quote] of CUT) test(`a cut quote opens no push: ${turn}`, () => { assert.equal(typedOpens('push', turn, quote), false); });
for (const [turn, quote] of [["push it, don't merge", 'push it'], ["don't push it yet. ok, now push it", 'push it']] as const) {
  test(`a cut quote still holds: ${turn}`, () => { assert.equal(typedOpens('push', turn, quote), true); });
}

// I6: the newest answer to the same question wins, and so does a newer typed refusal
const Q = 'Commit the change?';
const PQ = 'Push the branch?';
for (const kind of KINDS) {
  const [q, label, act] = kind === 'push' ? [PQ, 'Push now', 'push'] : [Q, 'Commit now', 'commit'];
  const answered = `answered: ${label}`;
  test(`${kind}: a later Hold to the same question takes the pick back`, () => {
    const r = run(kind, [picked(q, label), picked(q, 'Hold', '10:03:00')], answered);
    assert.equal(r.open, false, r.text);
  });
  test(`${kind}: a later typed refusal takes the pick back`, () => {
    const r = run(kind, [picked(q, label), typed(`do not ${act} it`, '10:03:00')], answered);
    assert.equal(r.open, false, r.text);
  });
  test(`${kind}: a later Hold to another question leaves the pick`, () => {
    assert.equal(run(kind, [picked(q, label), picked('Delete the folder?', 'Hold', '10:03:00')], answered).open, true);
  });
  test(`${kind}: a later yes to the same question stands`, () => {
    assert.equal(run(kind, [picked(q, 'Hold'), picked(q, label, '10:03:00')], answered).open, true);
  });
}

// M1: the advice names a quote only where that quote would pass
test('a note inside the quotes: words that would not pass are not offered', () => {
  const r = run('push', [typed('tidy the code')], 'authorized: "tidy the code (asked: shall I push it)"');
  assert.equal(r.open, false);
  assert.doesNotMatch(r.text, /write authorized: "tidy the code"/);
  assert.match(r.text, /AskUserQuestion/);
});
