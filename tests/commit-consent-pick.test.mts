// What a receipt cites must be a yes to ITS act: an `answered:` label is read for consent as the ask's own route reads a pick.
// Through the hook's real entry, both gates, a small and a large commit. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-pick-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

type Gate = 'commit' | 'push';
type Size = 'small' | 'large';
let n = 0;

// one repo for each gate and size: the commit gate holds a staged file, the push gate an unpushed commit
function repo(gate: Gate, size: Size) {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  const dir = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), Array.from({ length: size === 'large' ? 80 : 1 }, (_, i) => `line ${i}`).join('\n'));
  git('add', '-A');
  if (gate === 'push') git('commit', '-qm', 'second');
  return { dir, head: git('rev-parse', 'HEAD').stdout.trim() };
}
const REPOS = new Map<string, ReturnType<typeof repo>>();
const repoFor = (gate: Gate, size: Size) => {
  const key = `${gate}-${size}`;
  if (!REPOS.has(key)) REPOS.set(key, repo(gate, size));
  return REPOS.get(key) as ReturnType<typeof repo>;
};

// the hook's verdict on the act, with a hand-written receipt holding `consent` over the given transcript rows
function run(gate: Gate, size: Size, consent: string, rows: string[]) {
  const { dir, head } = repoFor(gate, size);
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const receipt = path.join(dir, '.alfred', 'state', 'approvals', gate === 'push' ? 'PUSH-GATE' : 'COMMIT-GATE');
  fs.mkdirSync(path.dirname(receipt), { recursive: true });
  fs.writeFileSync(receipt, ['VERIFIED review-code', consent, `head: ${head}`, gate === 'push' ? 'spec: 1 commit' : 'spec: 1 files - a.txt',
    'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `pick-${n}`, tool_name: 'Bash', tool_input: { command: gate === 'push' ? 'git push' : 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
}
const row = (content: unknown, extra: object = {}) => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:02:00Z', message: { role: 'user', content }, ...extra });
const picked = (question: string, label: string) => [
  JSON.stringify({ type: 'assistant', timestamp: '2026-11-27T10:01:00Z', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question, options: [{ label }, { label: 'Other choice' }] }] } }] } }),
  row([{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }], { ...userPick('user_temporary'), toolUseResult: { answers: { [question]: label } } }),
];

const SIZES: Size[] = ['small', 'large'];
const BOTH_QUESTION = 'Commit and push the change?';
const Q: Record<Gate, string> = { commit: 'Commit the change?', push: 'Push the branch?' };

// label, the question it answered, and whether it is a yes to a commit and to a push
const LABELS: Array<[string, string | null, boolean, boolean]> = [
  // said as an act
  ['Commit', null, true, false],
  ['Commit now (Recommended)', null, true, false],
  ['Commit with the findings named', null, true, false],
  ['Push now (Recommended)', null, true, true],
  ['Push with the findings named', null, true, true],
  ['Commit and push', null, true, true],
  ['Ship it', null, true, true],
  ['Open the PR', null, true, true],
  ['Commit, do not push', BOTH_QUESTION, true, false],
  ['Commit only', BOTH_QUESTION, true, false],
  ['Yes, commit', BOTH_QUESTION, true, false],
  // a confirm word takes its act from the question
  ['Yes (Recommended)', null, true, true],
  ['Go ahead', null, true, true],
  ['Do it', null, true, true],
  ['OK', null, true, true],
  // not a yes
  ['Hold', null, false, false],
  ['Hold (Recommended)', null, false, false],
  ['Not yet', null, false, false],
  ['Stop here', null, false, false],
  ['No', null, false, false],
  ['Later', null, false, false],
  ['Fix first', null, false, false],
  ['Review first', null, false, false],
  ['Show me the diff', null, false, false],
  ['Option A', null, false, false],
  ['Both', BOTH_QUESTION, false, false],
  ['Looks good', null, false, false],
];
// a confirm word under a question that asks for no commit is no consent to one
const OFF_QUESTION = ['Yes', 'Go ahead', 'OK'];

const refusedPick = (r: ReturnType<typeof run>) => {
  assert.equal(r.status, 2, `held: ${r.stderr}`);
  assert.match(String(r.stderr), /the picked option \(".*"\) was not a yes to this (commit|push)/);
  assert.match(String(r.stderr), /ask again with an option that names the (commit|push), or quote the user's typed words/);
};

for (const gate of ['commit', 'push'] as const) {
  for (const size of SIZES) {
    // a small commit needs no receipt: its own route reads the answered ask's label alone, and refuses in its own words
    const smallCommit = gate === 'commit' && size === 'small';
    for (const [label, question, commit, push] of LABELS) {
      // 'OK' is a yes only with its question, which that route never read
      const yes = (gate === 'commit' ? commit : push) && !(smallCommit && label === 'OK');
      test(`${gate} ${size}: answered "${label}" ${yes ? 'passes' : 'is refused'}`, () => {
        const r = run(gate, size, `answered: ${label}`, picked(question ?? Q[gate], label));
        if (yes) assert.equal(r.status, 0, String(r.stderr));
        else if (smallCommit) assert.equal(r.status, 2, String(r.stderr));
        else refusedPick(r);
      });
    }
    if (smallCommit) continue;
    for (const label of OFF_QUESTION) {
      test(`${gate} ${size}: "${label}" to a question about something else is refused`, () => {
        refusedPick(run(gate, size, `answered: ${label}`, picked('Delete the build folder?', label)));
      });
    }
  }
}
// G1 (branch review of the session fixes): a picked label with no English act word is refused, and the refusal says why and what to do.
const FOREIGN: Record<Gate, { alone: string[], joined: string, noes: string[] }> = {
  commit: { alone: ['Jetzt committen', 'Так, закоміть', 'Sí, haz el commit ya'], joined: 'Commit now - Jetzt committen', noes: ['Nicht committen', 'Do not commit - Nicht committen'] },
  push: { alone: ['Jetzt pushen', 'Опублікувати'], joined: 'Push now - Jetzt pushen', noes: ['Nicht pushen', 'Do not push - Nicht pushen'] },
};
for (const gate of ['commit', 'push'] as const) {
  test(`${gate}: a label in another language is refused with the way out, and one with an English act word passes`, () => {
    for (const label of FOREIGN[gate].alone) {
      const r = run(gate, 'large', `answered: ${label}`, picked(Q[gate], label));
      assert.equal(r.status, 2, `${label}: ${r.stderr}`);
      assert.match(String(r.stderr), /the gate reads English only/, label);
      assert.ok(String(r.stderr).includes(`as in '${FOREIGN[gate].joined}'`), String(r.stderr));
    }
    const yes = run(gate, 'large', `answered: ${FOREIGN[gate].joined}`, picked(Q[gate], FOREIGN[gate].joined));
    assert.equal(yes.status, 0, String(yes.stderr));
    for (const label of FOREIGN[gate].noes) assert.equal(run(gate, 'large', `answered: ${label}`, picked(Q[gate], label)).status, 2, label);
  });
}
test('a confirm word under a push question is no consent to the commit-only gate the other way round', () => {
  refusedPick(run('push', 'large', 'answered: Yes', picked(Q.commit, 'Yes')));
});
test('the same label picked twice keeps the yes it was given to the act', () => {
  const rows = [...picked(Q.commit, 'Yes'), ...picked('Delete the build folder?', 'Yes')];
  const r = run('commit', 'large', 'answered: Yes', rows);
  assert.equal(r.status, 0, String(r.stderr));
});
