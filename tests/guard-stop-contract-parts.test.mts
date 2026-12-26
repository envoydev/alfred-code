// The parts of the stop contract on plain values and a real transcript file: the readers from the newest row back, the picked option, the
// size of a cycle, the shells a seat left running and the commands that only read. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as shellWrites from '../stack/hooks/shell-writes.mts';
import type { StopContractContext } from '../stack/hooks/guard-stop-contract-context.mts';
import type { FlowFacts, Row } from '../stack/hooks/guard-stop-contract-types.mts';
import { leftoverShells } from '../stack/hooks/guard-stop-contract-background.mts';
import { missingFields, progressOf, reproOwed, smallCloseOwesReview } from '../stack/hooks/guard-stop-contract-flow.mts';
import { gradeUnderLevel } from '../stack/hooks/guard-stop-contract-grade.mts';
import { classifierDeniedThisTurn, lastWorkCallId, textSince, turnPrompt, walkBack } from '../stack/hooks/guard-stop-contract-transcript.mts';
import { askJustAnswered, freshPickedThisTurn, resumePickedThisTurn, workSinceTyped } from '../stack/hooks/guard-stop-contract-turn.mts';
import { readOnlyCommand } from '../stack/hooks/guard-stop-contract-work.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-parts-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let files = 0;
function transcript(rows: Array<Row | string>): string {
  const file = path.join(TMP, `t${files += 1}.jsonl`);
  fs.writeFileSync(file, rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n') + '\n');
  return file;
}
// The readers take the call's context and read these members of it alone.
const contextOf = (rows: Array<Row | string>): StopContractContext => ({ payload: { transcript_path: transcript(rows), hook_event_name: 'Stop' }, shellWrites } as unknown as StopContractContext);
const typed = (text: string): Row => ({ type: 'user', message: { role: 'user', content: text } });
const call = (id: string, name: string, input = {}): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, content: string, isError = false): Row => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
const DENIAL = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: a push.';
const FEEDBACK = 'Stop hook feedback:\nput the decision through an ask';

test('walkBack widens its tail once when the newest rows do not settle, and never hands over the cut row', () => {
  const filler = Array.from({ length: 40 }, (_, i) => call(`c${i}`, 'Read', { note: 'x'.repeat(10 * 1024) }));
  const ctx = contextOf([typed('Rename the report'), ...filler]);
  let passes = 0;
  const found = walkBack(ctx, () => { passes += 1; return (row) => (row.type === 'user' ? row.message?.content : undefined); }, 'none' as unknown);
  assert.equal(found, 'Rename the report');
  assert.equal(passes, 2);
  let unread = 0;
  assert.equal(walkBack(ctx, () => () => undefined, 'none', () => { unread += 1; return undefined; }), 'none');
  assert.equal(unread, 0);
});

test('walkBack passes a damaged row over, or lets `bad` answer for it', () => {
  const ctx = contextOf([typed('First'), '{"type":"user", cut']);
  assert.equal(walkBack(ctx, () => (row) => row.message?.content, 'none' as unknown), 'First');
  assert.equal(walkBack(ctx, () => (row) => row.message?.content, 'none' as unknown, () => 'unread'), 'unread');
});

test('textSince answers null at the end of the file and past it', () => {
  const file = path.join(TMP, 'since.txt');
  fs.writeFileSync(file, 'one\ntwo\n');
  assert.equal(textSince(file, 4), 'two\n');
  assert.equal(textSince(file, 7), '\n');
  assert.equal(textSince(file, 8), null);
  assert.equal(textSince(file, 9), null);
});

test('workSinceTyped says work ran on a call that writes, and on every doubt', () => {
  const read = contextOf([typed('Why?'), call('a', 'Bash', { command: 'git status' })]);
  assert.equal(workSinceTyped(read, 0), false);
  assert.equal(workSinceTyped(contextOf([typed('Why?'), call('a', 'Bash', { command: 'git commit -m x' })]), 0), true);
  assert.equal(workSinceTyped(contextOf([typed('Why?'), '{"cut']), 0), true);
  assert.equal(workSinceTyped(read, -1), true);
  assert.equal(workSinceTyped(read, 1e9), true);
});

test('a classifier denial holds the next ask only', () => {
  const denied = [typed('Go on'), call('b1', 'Bash'), result('b1', DENIAL, true)];
  assert.equal(classifierDeniedThisTurn(transcript(denied)), true);
  assert.equal(classifierDeniedThisTurn(transcript([...denied, '{"cut'])), true);
  assert.equal(classifierDeniedThisTurn(transcript([...denied, call('q1', 'AskUserQuestion')]), 'q1'), true);
  assert.equal(classifierDeniedThisTurn(transcript([...denied, call('q1', 'AskUserQuestion')])), false);
  assert.equal(classifierDeniedThisTurn(transcript([...denied, typed('Continue')])), false);
  assert.equal(classifierDeniedThisTurn(transcript([typed('Go on'), result('b1', `a log says: ${DENIAL}`, true)])), false);
  assert.equal(classifierDeniedThisTurn(path.join(TMP, 'absent.jsonl')), false);
});

test('lastWorkCallId names the newest main-chain call that is no ask', () => {
  const rows = [call('w1', 'Edit'), { ...call('side', 'Edit'), isSidechain: true }, call('q1', 'AskUserQuestion')];
  assert.equal(lastWorkCallId(transcript(rows)), 'w1');
  assert.equal(lastWorkCallId(transcript([call('q1', 'AskUserQuestion')])), '');
  assert.equal(lastWorkCallId(undefined), '');
});

test('turnPrompt passes a notice and a command output over', () => {
  assert.equal(turnPrompt(contextOf([typed('Is it done?'), typed('<task-notification>\n<status>completed</status>'), typed('<local-command-stdout>ok</local-command-stdout>')])), 'Is it done?');
  assert.equal(turnPrompt(contextOf([call('a', 'Read')])), '');
});

test('a picked option counts through a hold\'s feedback row and ends at the next typed prompt', () => {
  const answered = [call('q1', 'AskUserQuestion'), result('q1', 'Your questions have been answered: "Next?"="Resume in a fresh session"')];
  const held = contextOf([typed('Plan it'), ...answered, typed(FEEDBACK)]);
  assert.equal(freshPickedThisTurn(held), true);
  assert.equal(resumePickedThisTurn(held), true);
  const later = contextOf([typed('Plan it'), ...answered, typed('Go on')]);
  assert.equal(freshPickedThisTurn(later), false);
  assert.equal(resumePickedThisTurn(later), false);
  const setting = contextOf([call('q1', 'AskUserQuestion'), result('q1', 'Your questions have been answered: "Trigger?"="Offer a fresh session"')]);
  assert.equal(freshPickedThisTurn(setting), true);
  assert.equal(resumePickedThisTurn(setting), false);
  assert.equal(freshPickedThisTurn({ payload: { transcript_path: path.join(TMP, 'absent.jsonl') } } as unknown as StopContractContext), false);
});

test('an answer is just given for three calls, and no longer', () => {
  const answered = [call('q1', 'AskUserQuestion'), result('q1', 'The user answered: keep both')];
  const after = (count: number): Row[] => Array.from({ length: count }, (_, i) => call(`c${i}`, 'Read'));
  assert.equal(askJustAnswered(contextOf([...answered, ...after(3)])), true);
  assert.equal(askJustAnswered(contextOf([...answered, ...after(4)])), false);
});

test('a grade reads the default level only where the question names none', () => {
  let asked = 0;
  const level = (): number => { asked += 1; return 90; };
  const never = (): number => { throw new Error('the default level was read'); };
  assert.equal(gradeUnderLevel('The spec scored 60/100. Approve it?', level), true);
  assert.equal(gradeUnderLevel('The spec scored 90/100. Approve it?', level), false);
  assert.equal(asked, 2);
  assert.equal(gradeUnderLevel('The spec scored 85/100 (pass 80). Approve it?', never), false);
  assert.equal(gradeUnderLevel('The report scored 60/100. Send it?', never), false);
});

const NO_FLOW: FlowFacts = { flow: true, completed: null, typedAfter: false, typedAfterAt: -1, typedAt: 0, flowAt: 0, cross: false, askAt: -1, completedPlan: null, planAfter: false,
  editAfterAt: -1, editAfterFile: null, postCloseLogged: null, firstEditAt: -1, editFiles: [], strategyAt: -1, noStrategyLogged: false, approvedReadAt: -1, verifyPlanAt: -1, sizeSaid: null,
  sizeFloor: null, sizeRaisedAt: -1, bugSaid: null, reproPlanAt: -1, standardAt: -1, planAt: -1, editAt: -1, autoCmd: false, stepAt: -1, rejectAt: -1, lastAskId: '', planWriteAt: -1,
  agentAt: -1, completeCall: '', closedPlans: [], planTouched: '', endTrack: {}, flowEndedAt: -1, flowEndPrev: -1 };

test('a small close owes its review line, by the size it states or the cycle stated', () => {
  const close = 'Result: the total is fixed. Progress: 1/1. Leftovers: none.';
  assert.deepEqual(smallCloseOwesReview(NO_FLOW, `Size: small\n${close}`), { size: 'small', from: 'text' });
  assert.equal(smallCloseOwesReview(NO_FLOW, `Size: standard\n${close}`), null);
  assert.equal(smallCloseOwesReview(NO_FLOW, 'Size: small\nResult: fixed, review: inline - clean'), null);
  assert.deepEqual(smallCloseOwesReview({ ...NO_FLOW, editAt: 5, sizeSaid: { size: 'small', at: 2 } }, close), { size: 'small', from: 'stated' });
  assert.equal(smallCloseOwesReview({ ...NO_FLOW, sizeSaid: { size: 'small', at: 2 } }, close), null);
});

test('a bug cycle owes `Repro:` past its design, never at the opening hand-off', () => {
  const bug = { ...NO_FLOW, editAt: 5, bugSaid: { yes: true, at: 2 } };
  assert.equal(reproOwed(bug, 'Result: fixed', null), 'spec-check printed `bug: yes`');
  assert.equal(reproOwed(bug, 'Repro: the reported error matched', null), null);
  assert.equal(reproOwed(bug, 'Result: fixed', [{ options: [{ label: 'Resume in a fresh session (Recommended)' }, { label: 'Stay here' }] }]), null);
  assert.equal(reproOwed({ ...bug, editAt: -1 }, 'Result: fixed', null), null);
});

test('the stop fields are named in order, and a progress past its total is none', () => {
  assert.deepEqual(missingFields('Progress: 1/2'), ['Result', 'Leftovers']);
  const ctx = { PROGRESS_RE: /Progress: (\d+)\/(\d+)/ } as unknown as StopContractContext;
  assert.deepEqual(progressOf(ctx, 'Progress: 2/3'), { n: 2, m: 3 });
  assert.equal(progressOf(ctx, 'Progress: 4/3'), null);
});

test('leftoverShells lists a launched shell until a stop or an ended status names it', () => {
  const launch = (id: string, shell: string): Row[] => [call(id, 'Bash', { command: `run ${shell}` }), result(id, `Command running in background with ID: ${shell}`)];
  const both = [...launch('a', 'sh1'), ...launch('b', 'sh2')];
  const ids = (rows: Row[]): string[] => leftoverShells(transcript(rows)).map((shell) => shell.id);
  assert.deepEqual(ids(both), ['sh1', 'sh2']);
  assert.deepEqual(ids([...both, call('k', 'KillShell', { shell_id: 'sh1' }), result('k', 'killed')]), ['sh2']);
  assert.deepEqual(ids([...both, call('k', 'KillShell', { shell_id: 'sh1' }), result('k', 'no such shell', true)]), ['sh1', 'sh2']);
  assert.deepEqual(ids([...both, call('o', 'TaskOutput', { task_id: 'sh2' }), result('o', '<status>completed</status>')]), ['sh1']);
  assert.deepEqual(ids([...both, call('o', 'TaskOutput', { task_id: 'sh2' }), result('o', '<status>running</status>')]), ['sh1', 'sh2']);
  assert.deepEqual(leftoverShells(path.join(TMP, 'absent.jsonl')), []);
});

test('readOnlyCommand passes reads and stops at every write', () => {
  const ctx = contextOf([]);
  for (const command of ['git -C sub status', 'git branch --list', '/usr/bin/grep -n x a.ts', 'for f in a b; do echo $f; done', 'set -o pipefail; ls', 'A=1', 'sed -n 1,5p a.ts', 'find . -name "*.ts"',
    'x=$(git log -1); echo $x', 'ls 2>/dev/null', '[ -f a ] && cat a']) assert.equal(readOnlyCommand(ctx, command), true, command);
  for (const command of ['', 'git -C sub commit -m x', 'git branch topic', 'sed -i s/a/b/ a.ts', 'find . -delete', 'x=$(rm a); echo $x', 'ls > a.txt', 'npm test', 'cat <(rm a)',
    'echo $(echo $(echo $(echo $(echo a))))']) assert.equal(readOnlyCommand(ctx, command), false, command);
});
