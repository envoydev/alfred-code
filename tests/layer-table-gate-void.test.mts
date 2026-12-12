// layer-table-gate-void.test.mts - PostToolUse voids of an unpasted ask, the void valve, and PreToolUse holds of an unpasted ask.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { verdictOf, askText } from '../scripts/hook-test-env.mts';
import { ANS, EMIT, HOOK, UNPASTED, afterLead, ask, b, call, denied, freshSession, inProject, layerAsk, layerWorded, markerOf, own, printedOf, result, run, runBash, runPost, say, table, tbl, thought, transcriptOf, typed, voided, walked, type AskInput, type Env, type Row } from './layer-table-gate-fixture.mts';

test('PostToolUse voids an unpasted ask', () => {
  const r = runPost(UNPASTED());
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.out.decision, 'block');
  assert.match(r.out.reason, /agents table ran but its output is not in your message/);
  assert.strictEqual(r.out.hookSpecificOutput.hookEventName, 'PostToolUse');
  const out = r.out.hookSpecificOutput.updatedToolOutput;
  assert.ok(out.answers['Keep as shown?'].startsWith('alfred-code layer-table gate: '), out.answers['Keep as shown?']);
  assert.deepStrictEqual(out.annotations, {});
  assert.deepStrictEqual(out.questions, ask.questions);
  // An ask a hook answered carries no annotations key, and the replacement adds none.
  const bare = runPost(UNPASTED(), { questions: ask.questions, answers: { 'Keep as shown?': 'Recommended' } });
  assert.ok(!('annotations' in bare.out.hookSpecificOutput.updatedToolOutput));
});
test('a table written only in thinking is void, the reason prints the table and says the message held no text', () => {
  const r = runPost([...UNPASTED(), thought()]);
  assert.ok(voided(r));
  assert.match(r.out.reason, /agents table ran but its output is not in your message - your message held no text at all, only thinking/);
  assert.match(r.out.reason, /the gate printed the table for the user; send this same ask again, unchanged/);
  assert.strictEqual(printedOf(r.out.reason), ' 1  x\ntotal: 43 agents - if fewer', r.out.reason);
  const answer = r.out.hookSpecificOutput.updatedToolOutput.answers['Keep as shown?'];
  assert.match(answer, /the gate printed the table for the user/);
  assert.ok(!answer.includes('total: 43 agents'), 'the answer carries no second copy');
});

test('prose with no table gets the general void line, and the table printed', () => {
  const r = runPost([...UNPASTED(), say('The agents table is pasted below.')]);
  assert.ok(voided(r));
  assert.doesNotMatch(r.out.reason, /held no text at all/);
  assert.match(r.out.reason, /the user answered without it on screen - this answer is void; the gate printed the table for the user/);
  assert.strictEqual(printedOf(r.out.reason), ' 1  x\ntotal: 43 agents - if fewer', r.out.reason);
});

test('a re-ask after a void that printed the table passes unpasted', () => {
  const first = runPost([...UNPASTED(), thought()]);
  const line = first.out.hookSpecificOutput.updatedToolOutput.answers['Keep as shown?'];
  assert.strictEqual(runPost([...UNPASTED(), thought(), call('a1', 'AskUserQuestion', ask), result('a1', line, true), thought()]).stdout, '');
});

// E-batch ws-6: the case returned early when nothing was printed, so it passed without asserting. Run once (2026-11-03): an
// empty result still names the agents table (its total line is the proof), so the ask is void with the paste instruction.
test('a table run with no output read back keeps the paste instruction and prints nothing', () => {
  const r = runPost([typed('/alfred-code:init'), table('agents'), result('t1', ''), thought()]);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /the agents table ran but its output is not in your message - your message held no text at all/);
  assert.match(r.out.reason, /reply with text first: the step banner, the output byte-for-byte in a fenced block, then this same ask/);
  assert.doesNotMatch(r.out.reason, /the gate printed the table/);
});

// E-batch ws-1: an ask that errored or timed out decides nothing, so the walk-back goes on past it to the table.
test('ws-1: an errored ask does not end the walk-back', () => {
  const r = runPost([...UNPASTED(), call('e1', 'AskUserQuestion', layerWorded), result('e1', 'No response after 300s - the user may be away', true)]);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /agents table ran but its output is not in your message/);
});
// E-batch M5: the idle timeout closes an ask with no error flag - its text is the only sign (ruling S3) - so the paste
// check walks past it too, as the next-step check already did.
test('M5: an ask the idle timeout closed does not end the walk-back', () => {
  const r = runPost([...UNPASTED(), call('e1', 'AskUserQuestion', layerWorded), result('e1', 'No response after 300s - the user may be away from keyboard. Continue.', false)]);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /agents table ran but its output is not in your message/);
});

// E-batch ws-2: the Bash next-step denial reads 'the agents table ran, but no answered question' - it named the table, so
// three of them spent the void valve before any ask was voided. Only the asks' own voids count.
test('ws-2: Bash denials naming the table do not spend the void valve', () => {
  const next = (n: number) => [call(`n${n}`, 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table skills --recs r.json' }),
    result(`n${n}`, 'alfred-code layer-table gate: the agents ask never happened - the agents table ran, but no answered question followed it', true)];
  const r = runPost([...UNPASTED(), ...next(1), ...next(2), ...next(3)]);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /agents table ran but its output is not in your message/);
});

test('PostToolUse passes a pasted ask', () => {
  assert.strictEqual(runPost([...UNPASTED(), say('```\n 1  x\ntotal: 43 agents - if fewer\n```')]).stdout, '');
});

test('a voided ask leaves the next --emit denied', () => {
  const voidText = 'User has answered your questions: "Agents: keep?"="alfred-code layer-table gate: the agents table ran but its output is not in your message - this answer is void"';
  const rows = [typed('/alfred-code:init'), ...walked('rules'), tbl('agents'), result('t-agents', 'total: 43 agents'),
    call('a1', 'AskUserQuestion', layerAsk('Agents: keep the marked rows?')), result('a1', voidText)];
  const r = runBash(rows, EMIT);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /agents ask never happened/);
});

test('the valve passes the fourth void of one kind, and a banner gap only adds a note', () => {
  const rows = [typed('/alfred-code:configure'), b(1), b(2), table('agents'), result('t1', 'total: 43 agents'), ...denied(1, 'agents'), ...denied(2, 'agents'), ...denied(3, 'agents')];
  assert.strictEqual(runPost(rows).stdout, '');
  const gap = runPost([...rows, b(4)]);
  assert.ok(!voided(gap), gap.stdout);
  assert.match(gap.out.hookSpecificOutput.additionalContext, /step 3 of 13 printed no banner/);
});

test('PreToolUse with no tool_use id never waits, and judges no paste', () => {
  const t0 = Date.now();
  const r = run(UNPASTED());
  assert.strictEqual(r.status, 0);
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0}ms`);
});

// Card item 8 (A8, a field session): the PostToolUse void threw the user's answer away twice. Measured 2026-11-23 on Claude Code
// 2.1.330 (three headless runs, a PreToolUse probe): a call's own message is NOT on disk when its PreToolUse hook starts
// but lands 444-539 ms into it - F4's 'only after the PreToolUse hooks finish' no longer holds. So the paste check runs
// before the ask is shown: the hook waits for the ask's own row, and an unpasted table holds the ask (the table printed
// for the user) instead of voiding an answer.
function runPre(rows: Row[], id = 'a9', input: AskInput = ask, env: Env = {}, session: string = freshSession(), extra: Row = {}) {
  const p = transcriptOf(rows);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: input, session_id: session, tool_use_id: id, transcript_path: p, ...extra }), encoding: 'utf8', ...inProject(env) });
  return { status: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout) : null, stderr: r.stderr };
}
const HOLD_PROMPT = /^alfred-code guard-layer-table: the agents table ran but its output is not in the message above - the gate printed the table for the user\./;
test('PreToolUse holds an unpasted ask before the user sees it, printing the table; a pasted one and the re-ask pass (A8)', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const session = freshSession();
  const held = runPre([...UNPASTED(), ...own], 'a9', ask, {}, session);
  try {
    assert.strictEqual(held.status, 0);
    assert.strictEqual(held.out.hookSpecificOutput.permissionDecision, 'ask');
    const reason = held.out.hookSpecificOutput.additionalContext.split('If the user declined: ')[1];
    assert.match(reason, /^the agents table ran but its output is not in the message above - the gate printed the table for the user\. Send this same ask again, unchanged/);
    assert.match(held.out.hookSpecificOutput.permissionDecisionReason, HOLD_PROMPT);
    assert.doesNotMatch(held.out.hookSpecificOutput.permissionDecisionReason, /held before the user saw it|layer-table gate: alfred-code/, 'the prompt names the hold once, in the user\'s words');
    assert.match(held.out.systemMessage, / 1 {2}x/, 'the table is printed for the user');
    const pasted = runPre([...UNPASTED(), say('```\n 1  x\ntotal: 43 agents - if fewer\n```'), call('a9', 'AskUserQuestion', ask)]);
    assert.strictEqual(pasted.out, null, 'a pasted table: the ask is shown');
  } finally { fs.rmSync(markerOf(session, 't1'), { force: true }); }
});

// The hold's ask prints the table beside it, and that print is the printed-table marker: the answer is not voided after a Yes
// (the table was on screen), and a re-send after a No is not held again.
test('a Yes to the hold\'s ask is not voided at PostToolUse', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const session = freshSession();
  try {
    assert.strictEqual(runPre([...UNPASTED(), ...own], 'a9', ask, {}, session).out.hookSpecificOutput.permissionDecision, 'ask');
    const after = runPost([...UNPASTED(), ...own.slice(0, 1)], ANS, {}, ask, session);
    assert.ok(!voided(after), after.stdout);
    assert.ok(!('updatedToolOutput' in ((after.out && after.out.hookSpecificOutput) || {})), 'the answer is kept');
    assert.ok(voided(runPost([...UNPASTED(), ...own.slice(0, 1)], ANS)), 'control: with no hold before it, the unpasted table voids the answer');
  } finally { fs.rmSync(markerOf(session, 't1'), { force: true }); }
});

test('a No to the hold\'s ask is not held forever: the re-send passes', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', layerWorded)];
  const session = freshSession();
  try {
    assert.strictEqual(runPre([...UNPASTED(), ...own], 'a9', layerWorded, {}, session).out.hookSpecificOutput.permissionDecision, 'ask');
    const declined = result('a9', "The user doesn't want to proceed with this tool use. The tool use was rejected.", true);
    const resent = runPre([...UNPASTED(), ...own, declined, call('a10', 'AskUserQuestion', layerWorded)], 'a10', layerWorded, {}, session);
    assert.strictEqual(resent.out, null, 'the re-send after a No reaches the user');
    assert.strictEqual(runPre([...UNPASTED(), ...own, declined, call('a10', 'AskUserQuestion', layerWorded)], 'a10').out.hookSpecificOutput.permissionDecision, 'ask', 'control: another session is held');
  } finally { fs.rmSync(markerOf(session, 't1'), { force: true }); }
});
test('a hold where nobody can answer is a deny and sets no printed marker', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const session = freshSession();
  const r = runPre([...UNPASTED(), ...own], 'a9', ask, {}, session, { permission_mode: 'dontAsk' });
  assert.strictEqual(r.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(afterLead(r.out.hookSpecificOutput.permissionDecisionReason), /^alfred-code layer-table gate: the agents table ran but its output is not in your message - this ask was held before the user saw it/);
  assert.ok(!fs.existsSync(markerOf(session, 't1')), 'a deny prints nothing the user answers over');
});

test('a deny-path hold, then the re-send passes - one hold per layer where nobody can answer', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const session = freshSession();
  const held = runPre([...UNPASTED(), ...own], 'a9', ask, {}, session, { permission_mode: 'dontAsk' });
  assert.strictEqual(held.out.hookSpecificOutput.permissionDecision, 'deny');
  const reason = held.out.hookSpecificOutput.permissionDecisionReason;
  const again = runPre([...UNPASTED(), ...own, result('a9', reason, true), call('a10', 'AskUserQuestion', ask)], 'a10', ask, {}, session, { permission_mode: 'dontAsk' });
  assert.strictEqual(again.out, null, 'the re-send after a denied hold reaches the ask');
});

// At the default guard level (medium) the hold is a route block where a person can answer too: a deny with the route lead and the table
// printed beside it, and the re-send passes - the print is the marker.
test('at the default level the hold is a route deny that prints the table, and the re-send passes', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const session = freshSession();
  const medium = { ALFRED_CODE_GUARD_LEVEL: 'medium' };
  try {
    const held = runPre([...UNPASTED(), ...own], 'a9', ask, medium, session);
    assert.strictEqual(held.out.hookSpecificOutput.permissionDecision, 'deny');
    const reason = held.out.hookSpecificOutput.permissionDecisionReason;
    assert.match(reason, /^Not asked - take this route instead: send this same ask again, unchanged - do not re-run or paste the table\n/);
    assert.match(held.out.systemMessage, /^Alfred - the agents table:\n 1 {2}x/, 'the table is printed for the user');
    assert.ok(fs.existsSync(markerOf(session, 't1')), 'the print is the printed-table marker');
    const again = runPre([...UNPASTED(), ...own, result('a9', reason, true), call('a10', 'AskUserQuestion', ask)], 'a10', ask, medium, session);
    assert.strictEqual(again.out, null, 'the re-send reaches the ask');
  } finally { fs.rmSync(markerOf(session, 't1'), { force: true }); }
});

// L1, 656: the hold keeps the table's systemMessage beside the ask - one JSON object, never two.
test('holdUnpasted keeps its systemMessage beside the ask', () => {
  const own = [say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const session = freshSession();
  const p = transcriptOf([...UNPASTED(), ...own]);
  const go = (extra: Row) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: session, tool_input: ask, tool_use_id: 'a9', transcript_path: p, ...extra }), encoding: 'utf8', ...inProject() });
  try {
    const denied = go({ permission_mode: 'dontAsk' });
    assert.strictEqual(verdictOf(denied), 'deny', 'nobody to ask: the hold denies');
    assert.match(JSON.parse(denied.stdout).systemMessage, /^Alfred - the agents table:/);
    const r = go({});
    const out = JSON.parse(r.stdout);
    assert.deepStrictEqual(Object.keys(out).sort(), ['hookSpecificOutput', 'systemMessage']);
    assert.strictEqual(verdictOf(r), 'ask');
    assert.match(out.systemMessage, /^Alfred - the agents table:\n 1 {2}x/);
    assert.match(askText(r), HOLD_PROMPT);
  } finally { fs.rmSync(markerOf(session, 't1'), { force: true }); }
});

test('no answers object, or an empty one, passes (Review Focus 1)', () => {
  assert.strictEqual(runPost(UNPASTED(), { questions: ask.questions }).stdout, '');
  assert.strictEqual(runPost(UNPASTED(), { questions: ask.questions, answers: {} }).stdout, '');
  assert.strictEqual(runPost(UNPASTED(), { questions: ask.questions, answers: ['A'] }).stdout, '');
});
