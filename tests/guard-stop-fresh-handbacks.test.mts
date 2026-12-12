// guard-stop-fresh suite, part 'handbacks' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import { close, asyncAgent, notice, fgBash, closeOver, R2_STATES, type Case } from './guard-stop-fresh-fixture.mts';

// 2.1.6 re-verify 3 R3-M2: a done close that hands the next act back with no pending word ('Push when you approve.')
// passed in every state - the 'ready to commit when you say so' stall the contract exists for. R3-m2: a hand-back in
// words no list named ('over to you', 'the push is yours') passed while the session's own finite work ran.
// R3-m3: seven status closes were read as hand-backs under live work ('tell me' in a clause about the verifier, 'your'
// before a noun that is no approval, 'by the user' after 'requested', a hyphenated 'Pick-up').
const R3_DONE_HANDBACKS: Case[] = [
  ['P1', 'Task 3 is done. Push when you approve.'],
  ['P2', 'Task 3 is done. I need your go-ahead to push.'],
  ['P3', 'Task 3 is done. The push is yours.'],
];
const R3_PAST_REPORTS: Case[] = [['PP1', 'Pushed after your approval.']];
const R3_HANDBACK_WORDS: Case[] = [
  ['N1', 'Over to you for the push'], ['N2', 'The push is yours'], ['N3', 'Ping me when to push'], ['N4', 'Ready to push on your signal'],
  ['N5', 'The push waits on you'], ['N6', 'Push is blocked on you'], ['N7', 'Your move on the push'], ['N8', 'Push once you have looked it over'],
  ['N9', 'The ball is in your court for the push'], ['N10', 'Push after your look'],
];
const R3_STATUS: Case[] = [
  ['S1', 'Waiting on the verifier.'],
  ['S2', 'Waiting on the verifier - it will tell me if anything is off.'],
  ['S3', 'Waiting on the review agent to finish.'],
  ['S4', 'Waiting on the run of your test suite.'],
  ['S5', 'Waiting on the test run.'],
  ['S6', "Waiting on the auditor's report on your input handling."],
  ['S7', 'Waiting on the test run requested by the user.'],
  ['S8', 'Waiting on the review agent. Pick-up of task 4 starts after it reports.'],
  ['S9', 'The review agent is still running; I read its report next.'],
  ['S10', 'Waiting on the verifier to finish your review checklist.'],
];
test('guard-stop-contract: a done close handing the next act back blocks in all 14 states, a past report passes (2.1.6 re-verify 3 R3-M2)', () => {
  const wrong: string[] = [];
  for (const [state, rows] of Object.entries(R2_STATES)) {
    const tag = state.replace(/\W+/g, '-');
    for (const [id, text] of R3_DONE_HANDBACKS) if (closeOver(`r3-${id}-${tag}`, rows(), text).status !== 2) wrong.push(`${id}/${state} passed`);
    for (const [id, text] of R3_PAST_REPORTS) if (closeOver(`r3-${id}-${tag}`, rows(), text).status !== 0) wrong.push(`${id}/${state} blocked`);
  }
  assert.deepStrictEqual(wrong, [], `${wrong.length} of 56 cells wrong`);
});
test('guard-stop-contract: a hand-back in any of 10 wordings blocks under live work (2.1.6 re-verify 3 R3-m2)', () => {
  const wrong: string[] = [];
  for (const state of ['agent', 'tests', 'none'] as const) {
    for (const [id, text] of R3_HANDBACK_WORDS) {
      const close = `Task 3 is done and the review agent is still running. ${text}.`;
      if (closeOver(`r3-${id}-${state}`, R2_STATES[state](), close).status !== 2) wrong.push(`${id}/${state} passed`);
    }
  }
  assert.deepStrictEqual(wrong, [], `${wrong.length} of 30 cells wrong`);
});
test('guard-stop-contract: a status close on running work passes under live work (2.1.6 re-verify 3 R3-m3)', () => {
  const wrong: string[] = [];
  for (const state of ['agent', 'tests'] as const) {
    for (const [id, text] of R3_STATUS) if (closeOver(`r3-${id}-${state}`, R2_STATES[state](), `Task 3 is done. ${text}`).status !== 0) wrong.push(`${id}/${state} blocked`);
  }
  assert.deepStrictEqual(wrong, [], `${wrong.length} of 20 cells wrong`);
});
// 2.1.6 re-verify 4 R4-M3: 'ping me', 'let me know' and the Ukrainian forms read as a hand-back whatever
// followed, so a finished answer signing off with an OFFER ('Ping me if anything looks off.') was blocked in every state
// and had to be rewritten. What follows an offer word (if / in case / how / what / whether / about) is no pending act;
// a condition with when / once / after still hands the next act back.
const R4_SIGN_OFFS: Case[] = [
  ['O1', 'All done. Ping me if anything looks off.'],
  ['O2', 'All done. Ping me if you want changes.'],
  ['O3', 'All done. Feel free to ping me if something looks wrong.'],
  ['O4', 'All done. Let me know how the review goes.'],
  ['O5', 'All done. Ping me about anything that looks off.'],
  ['O9', 'Task 3 is done. Tell me what you think of the naming.'],
];
const R4_STILL_HANDBACKS: Case[] = [
  ['H1', 'Task 3 is done. Ping me when you are ready to push.'],
  ['H2', 'Task 3 is done. Let me know when to push.'],
  ['H3', 'Task 3 is done. Let me know once you have looked it over.'],
  ['H6', 'Task 3 is done. Ping me after your review.'],
  // 'whether to' / 'how to' / 'what to' ask for the decision itself: the offer words hand back before an infinitive
  ['H7', 'Task 3 is done. Tell me whether to push.'],
  ['H8', 'Task 3 is done. Let me know how to proceed.'],
  ['H9', 'Task 3 is done. Tell me what to do next.'],
];
test('guard-stop-contract: a finished answer signing off with an offer passes, a hand-back with a condition still blocks (2.1.6 re-verify 4 R4-M3)', () => {
  const wrong: string[] = [];
  for (const [state, rows] of Object.entries(R2_STATES)) {
    const tag = state.replace(/\W+/g, '-');
    for (const [id, text] of R4_SIGN_OFFS) if (closeOver(`r4-${id}-${tag}`, rows(), text).status !== 0) wrong.push(`${id}/${state} blocked`);
    for (const [id, text] of R4_STILL_HANDBACKS) if (closeOver(`r4-${id}-${tag}`, rows(), text).status !== 2) wrong.push(`${id}/${state} passed`);
  }
  assert.deepStrictEqual(wrong, [], `${wrong.length} cells wrong`);
});
// 2.1.6 re-verify 3 R3-m11: the reader saw the last 1,500 characters, so a done claim further up hid the stall.
test('guard-stop-contract: the done half is read over the whole close (2.1.6 re-verify 3 R3-m11)', () => {
  const pad = (n: number) => ' The migration notes are in the plan file.'.repeat(n);
  for (const n of [30, 40, 60, 300]) {
    const text = `Task 3 is done.${pad(n)} Next step: push when you say so.`;
    assert.equal(closeOver(`r3-win-${n}`, fgBash, text).status, 2, `a done claim ${text.length} characters up`);
  }
});
// A consuming project's sessions (2026-09-28), each close verbatim or its load-bearing clause.
test('guard-stop-contract: a bare \'remains\' is a status, only its pending forms are a step (5e550124)', () => {
  assert.equal(close('Done - `playwright-chrome` removed from `.mcp.json` and `enabledMcpjsonServers`; only `sentry` remains.').status, 0,
    'what is left installed is no pending step');
  assert.equal(close('Done. The push remains to be done.').status, 2, "'remains to be done' is pending");
  assert.equal(close('Task 3 is done. What remains is the docs update.').status, 2, "'what remains' is pending");
  assert.equal(close('Lint is green. That still remains open: the migration.').status, 2, "'remains open' is pending");
});
test('guard-stop-contract: a wait on forks, subagents or workers is a wait on work (5e550073)', () => {
  const text = 'Packages page audit done. Plan at `confluence-packages-update.md` (5 tasks). Waiting on the other 3 forks (stale-archive triage, extension-bundling page, Guide).';
  assert.equal(closeOver('fork-live', asyncAgent('toolu_fk1', 'af1'), text).status, 0, 'the measured close, its forks still out');
  assert.equal(closeOver('fork-sub', asyncAgent('toolu_fk2', 'af2'), 'Task 2 is done. Waiting on the two subagents.').status, 0, 'subagents');
  assert.equal(closeOver('fork-wrk', asyncAgent('toolu_fk3', 'af3'), 'Task 2 is done. Waiting for the workers to report.').status, 0, 'workers');
  assert.equal(closeOver('fork-none', fgBash, text).status, 2, 'nothing out - the same close is a stall');
  assert.equal(closeOver('fork-hb', asyncAgent('toolu_fk4', 'af4'), 'All 7 plans are done, waiting on your go-ahead.').status, 2,
    'the hand-back beside a live fork still blocks (5e550073 L587)');
});
test('guard-stop-contract: a queued notice has not ended the work, the delivered one has (5e550073)', () => {
  const body = '<task-id>aq1</task-id>\n<tool-use-id>toolu_q1</tool-use-id>\n<status>completed</status>\n<summary>Agent finished</summary>';
  const enqueue = { type: 'queue-operation', operation: 'enqueue', content: `<task-notification>\n${body}\n</task-notification>` };
  const text = 'Localisation audit done. Last Phase 2 fork still running, nothing pending on your end.';
  assert.equal(closeOver('q-enq', [...asyncAgent('toolu_q1', 'aq1'), enqueue], text).status, 0, 'queued, not yet delivered');
  assert.equal(closeOver('q-dlv', [...asyncAgent('toolu_q1', 'aq1'), enqueue, notice(body)], text).status, 2, 'delivered - the fork is done');
  const removed = { type: 'queue-operation', operation: 'remove', content: `<task-notification>\n${body}\n</task-notification>` };
  assert.equal(closeOver('q-rm', [...asyncAgent('toolu_q1', 'aq1'), removed], text).status, 2, 'any other queue operation still delivers');
});
