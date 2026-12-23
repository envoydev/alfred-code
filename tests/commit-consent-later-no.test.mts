// A later no of the user beats an earlier yes, and a later yes beats it again: on a push, on a pull request the message
// refused, and as the words given with a rejected call. Through the hook's real entry. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-later-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// a feature branch one commit ahead of its remote, with a small file staged on top
const dir = path.join(TMP, 'repo');
spawnSync('git', ['init', '-q', '--bare', path.join(TMP, 'remote.git')]);
spawnSync('git', ['clone', '-q', path.join(TMP, 'remote.git'), dir]);
const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
git('remote', 'set-url', '--push', 'origin', path.join(TMP, 'remote.git'));
fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
git('checkout', '-q', '-b', 'feat/x'); git('push', '-q', '-u', 'origin', 'feat/x');
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
git('add', '-A'); git('commit', '-qm', 'second');
fs.writeFileSync(path.join(dir, 'b.txt'), 'two\n');
git('add', 'b.txt');

let n = 0;
let clock = Date.parse('2026-11-27T10:00:00Z');
const stamp = () => new Date(clock += 60000).toISOString();
const typed = (text: string) => () => [{ type: 'user', timestamp: stamp(), message: { role: 'user', content: text } }];
const picked = (question: string, label: string) => () => [
  { type: 'assistant', timestamp: stamp(), message: { content: [{ type: 'tool_use', id: `q${n}`, name: 'AskUserQuestion', input: { questions: [{ question, options: [{ label }, { label: 'Hold' }] }] } }] } },
  { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `q${n}`, content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers: { [question]: label } } },
];
const rejected = (words: string) => () => [
  { type: 'assistant', timestamp: stamp(), message: { content: [{ type: 'tool_use', id: `r${n}`, name: 'Bash', input: { command: 'git commit -m x' } }] } },
  { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `r${n}`, is_error: true,
    content: `The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n${words}` }] } },
];

// the hook's verdict on `command` after the turns, under a receipt quoting `quote` (none where null)
function run(command: string, turns: Array<() => object[]>, quote: string | null) {
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...turns.flatMap((t) => t()).map((r) => JSON.stringify(r))].join('\n')}\n`);
  const approvals = path.join(dir, '.alfred', 'state', 'approvals');
  fs.mkdirSync(approvals, { recursive: true });
  const commit = command.startsWith('git commit');
  for (const name of ['PUSH-GATE', 'COMMIT-GATE']) fs.rmSync(path.join(approvals, name), { force: true });
  if (quote !== null) fs.writeFileSync(path.join(approvals, commit ? 'COMMIT-GATE' : 'PUSH-GATE'), ['VERIFIED review-code', `authorized: "${quote}"`,
    `head: ${git('rev-parse', 'HEAD').stdout.trim()}`, commit ? 'spec: 1 files - b.txt' : 'spec: 1 commit', 'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `later-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
}
const passes = (command: string, turns: Array<() => object[]>, quote: string | null) => { const r = run(command, turns, quote); assert.equal(r.status, 0, `${command}: ${r.stderr}`); };
const refused = (command: string, turns: Array<() => object[]>, quote: string | null, why?: RegExp) => {
  const r = run(command, turns, quote);
  assert.equal(r.status, 2, `${command}: ${r.stderr}`);
  if (why) assert.match(String(r.stderr), why);
};

// --- O1: the push
const PUSH_NO = /latest word on the push refuses it/;
test('a later no stops a push an earlier message asked for, and a later yes lifts it', () => {
  for (const no of ['do not push yet', 'never push without asking', 'do not push until CI is green', 'don\'t push to feat/x']) {
    refused('git push', [typed('push it'), typed(no)], 'push it', PUSH_NO);
    refused('git push', [typed('push it'), typed(no), typed('thanks')], 'push it', PUSH_NO);
    passes('git push', [typed('push it'), typed(no), typed('ok, push it now')], 'push it');
    passes('git push', [typed('push it'), typed(no), picked('Push the branch?', 'Push now')], 'push it');
  }
});
test('a remark, or a no about a force push or a merge, stops no push', () => {
  for (const word of ['thanks', 'also update the changelog', 'why did CI fail?', 'don\'t force push', 'never force-push this repo', 'don\'t merge it yet'])
    passes('git push', [typed('push it'), typed(word)], 'push it');
});
// a no is read wide: the gate does not weigh which branch it names
test('a no that names another branch holds too', () => {
  refused('git push', [typed('push it'), typed('don\'t push to main')], 'push it', PUSH_NO);
});

// the answer row also holds the label's comma parts: the whole label is the pick
test('a picked yes that holds a comma and a no of the pull request is still a yes to the push', () => {
  passes('git push',[typed('push it'), picked('Publish 1 commit to origin/feat/x?', 'Push, no PR')], 'push it');
  refused('gh pr create --fill', [picked('Publish 1 commit to origin/feat/x?', 'Push, no PR')], 'push it', /refuses the pull request/);
});

// --- R1: the pull request
const PR_NO = /refuses the pull request/;
const PR_REFUSALS = ['push it, do not open a PR', 'push, but make no PR', 'commit and push, no PR', 'do not open a PR'];
test('a message that refuses the pull request opens none, and its push still passes', () => {
  for (const [i, said] of PR_REFUSALS.entries()) {
    for (const command of ['gh pr create --fill', 'glab mr create --fill', 'gh pr create --head feat/x --fill']) refused(command, [typed(said)], said, PR_NO);
    if (i < 3) passes('git push', [typed(said)], said);
  }
});
test('reading pull requests is untouched, and a later yes opens one', () => {
  for (const command of ['gh pr view 4', 'gh pr list']) passes(command, [typed('push it, do not open a PR')], null);
  passes('gh pr create --fill', [typed('push it, do not open a PR'), typed('open the PR')], 'open the PR');
  passes('gh pr create --fill', [typed('push it, do not open a PR'), picked('Open the pull request?', 'Open the PR')], 'push it');
  passes('gh pr create --fill', [typed('push it and open a PR')], 'push it and open a PR');
});

test('a refused pull request is not opened through a forge tool either', () => {
  const tp = path.join(TMP, 'mcp.jsonl');
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...typed('push it, do not open a PR')().map((r) => JSON.stringify(r))].join('\n')}\n`);
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'later-mcp', tool_name: 'mcp__github__create_pull_request',
      tool_input: { owner: 'o', repo: 'r', title: 't', head: 'feat/x', base: 'main' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
  assert.equal(r.status, 2, String(r.stderr));
  assert.match(String(r.stderr), PR_NO);
});

// --- O2: the words given with a rejected call
test('a refusal given with a rejected call stops the next commit, until the user asks again', () => {
  refused('git commit -m x', [typed('commit it'), rejected('do not commit yet, I want to read it')], null);
  refused('git commit -m x', [typed('commit it'), rejected('do not commit yet, I want to read it')], 'commit it');
  passes('git commit -m x', [typed('commit it'), rejected('do not commit yet, I want to read it'), typed('commit it')], null);
  refused('git push', [typed('push it'), rejected('do not push yet')], 'push it', PUSH_NO);
});
test('words that refuse nothing change nothing, and they are never a yes', () => {
  passes('git commit -m x', [typed('commit it'), rejected('use a shorter message')], null);
  refused('git commit -m x', [typed('fix the page'), rejected('commit it')], null);
  refused('git commit -m x', [typed('fix the page'), rejected('commit it')], 'commit it');
  refused('git push', [typed('fix the page'), rejected('push it')], 'push it');
});
