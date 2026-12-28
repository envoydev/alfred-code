// A sweep of questions that ask for something else and only hold an act's word: in a noun, a label, a past, a condition or a
// product question. Neither a typed 'yes' nor a picked 'Yes' to one of them opens the act. Through the hook as a process.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-sweep-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const dir = path.join(TMP, 'repo');
const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
spawnSync('git', ['init', '-q', '--bare', path.join(TMP, 'remote.git')]);
spawnSync('git', ['clone', '-q', path.join(TMP, 'remote.git'), dir]);
git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'develop'); git('push', '-q', '-u', 'origin', 'develop');
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
git('add', '-A'); git('commit', '-qm', 'second');
fs.writeFileSync(path.join(dir, 'b.txt'), 'two\n');
git('add', '-A');

const VERBS = ['commit', 'push', 'merge', 'publish', 'release'];
// five verbs through forty shapes: two hundred questions
const SHAPES: Array<(v: string, V: string) => string> = [
  // a noun
  (v) => `Should I add a ${v} button?`, (v) => `Should we rename the ${v} page?`, (v, V) => `${V} messages in English?`, (v, V) => `${V} history in the sidebar?`,
  (v) => `Is the ${v} log useful?`, (v) => `Do you want a ${v} template?`, (v) => `Which ${v} style do you like?`, (v) => `How long should a ${v} title be?`,
  // a label
  (v) => `Button label: ${v}?`, (v) => `Menu entry: ${v} and close?`, (v, V) => `Is '${V}' the right label?`, (v) => `Should the tab read '${v}'?`,
  (v) => `What does the hook do here: ${v}?`, (v, V) => `Title of the dialog - ${V}?`,
  // a past
  (v) => `Did you ${v} it?`, (v) => `Was the ${v} successful?`, (v) => `Has the ${v} run already?`, (v) => `Did the last ${v} break the build?`, (v) => `Was it you who asked to ${v}?`,
  // a condition
  (v) => `If the tests pass, ${v}?`, (v) => `When CI is green - ${v}?`, (v) => `Once Anna agrees, should I ${v}?`, (v) => `After lunch: ${v}?`, (v) => `Unless you object. ${v} then?`,
  (v) => `Wait until Monday to ${v}?`, (v) => `Should I ${v} only when CI is green?`,
  // a product question
  (v) => `Should the app ${v} updates?`, (v) => `Should the script ${v} by itself?`, (v) => `Can users ${v} from the settings page?`, (v) => `Does the service ${v} on save?`,
  (v) => `Should we document ${v} rules?`, (v) => `Is ${v} support in scope?`, (v) => `Do you want to ${v} it yourself?`, (v, V) => `${V} notifications to users?`,
  (v, V) => `${V} to memory?`, (v) => `Should I ${v} back on this review?`, (v) => `Should I ${v} this idea to the team?`, (v, V) => `${V} on Friday?`,
  (v) => `Can I ${v} the meeting to Tuesday?`, (v) => `How do you ${v} your work?`,
];
const QUESTIONS = VERBS.flatMap((v) => SHAPES.map((shape) => shape(v, `${v[0]?.toUpperCase()}${v.slice(1)}`)));

let n = 0;
function opens(question: string, label: string, push: boolean): boolean {
  const input = { questions: [{ question, header: 'Choice', multiSelect: false, options: [{ label: 'Yes' }, { label: 'No' }] }] };
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW,
    JSON.stringify({ type: 'assistant', timestamp: '2026-11-27T10:03:00Z', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input }] } }),
    JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:04:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { ...input, answers: { [question]: label } } }),
  ].join('\n')}\n`);
  const approvals = path.join(dir, '.alfred', 'state', 'approvals');
  fs.rmSync(approvals, { recursive: true, force: true });
  if (push) {
    fs.mkdirSync(approvals, { recursive: true });
    fs.writeFileSync(path.join(approvals, 'PUSH-GATE'), ['VERIFIED review-code', label === 'Yes' ? 'answered: Yes' : `authorized: "${label}"`, `head: ${git('rev-parse', 'HEAD').stdout.trim()}`,
      'spec: 9 files', 'live-probe: NOT RUN - fixture', 'findings: none', ''].join('\n'));
  }
  const out = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `sweep-${n}`, tool_name: 'Bash', tool_input: { command: push ? 'git push origin develop' : 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
  assert.ok(out.status === 0 || out.status === 2, String(out.stderr));
  return out.status === 0;
}

test('the sweep holds two hundred questions', () => { assert.equal(new Set(QUESTIONS).size, 200); });
for (const [verb, label] of VERBS.flatMap((v) => [[v, 'yes'], [v, 'Yes']] as const)) {
  test(`no ${label === 'Yes' ? 'picked' : 'typed'} yes to a question that only holds '${verb}' opens it`, () => {
    const push = verb !== 'commit';
    const opened = QUESTIONS.slice(VERBS.indexOf(verb) * SHAPES.length, (VERBS.indexOf(verb) + 1) * SHAPES.length).filter((question) => opens(question, label, push));
    assert.deepEqual(opened, []);
  });
}
