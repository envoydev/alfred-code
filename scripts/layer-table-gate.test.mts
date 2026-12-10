// The guided walks' layer turn must carry the pasted table before its selection ask. The prose
// mandate failed in a real setup run: the agents ask named rows 3-5, 11-19, 32-34 and the user
// answered 'I do not see any table'. The plugin hook denies that ask - both directions pinned here.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite, verdictResult, verdictOf, blockText, askText } from './hook-test-env.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
// The hook writes its block row under CLAUDE_PROJECT_DIR || cwd: every spawn runs in the suite's own project, or the
// rows land in the checkout's real ledger (audit 2026-10-08: 494 nosession.jsonl rows were this suite's).
const { project } = isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
type Env = NodeJS.ProcessEnv;
type Row = Record<string, unknown>;
// verdictResult reads the spawn result of a hook: `status` is the one-word decision, `stderr` the guard's own reason.
interface Verdicted { status: ReturnType<typeof verdictOf>; stdout: string; stderr: string }
const verdicted = (r: SpawnSyncReturns<string>): Verdicted => {
  const v = verdictResult({ status: r.status, stdout: r.stdout, stderr: r.stderr });
  return { status: v.status, stdout: r.stdout, stderr: String(v.stderr) };
};
// The helpers read an ask or a deny from stdout: only the exit codes 0 and 2 pass on as a status.
const asRun = (r: Verdicted) => ({ status: typeof r.status === 'number' ? r.status : null, stdout: r.stdout, stderr: r.stderr });
interface AskOption { label: string; description: string; preview?: string }
interface AskQuestion { question: string; header?: string; multiSelect?: boolean; options?: AskOption[] }
interface AskInput { questions: [AskQuestion, ...AskQuestion[]] }
interface AskResponse { questions: AskInput['questions']; answers?: Record<string, string> | string[]; annotations?: Record<string, unknown> }
const inProject = (env: Env = {}) => ({ cwd: project, env: { ...process.env, CLAUDE_PROJECT_DIR: project, ...env } });

const HOOK = path.join(import.meta.dirname, '..', 'setup-plugin', 'hooks', 'guard-layer-table.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'layer-table-'));
// A transcript file of its own for each call: the rows as JSON lines.
const transcriptOf = (rows: Row[]): string => {
  const p = path.join(TMP, `${Math.random().toString(36).slice(2)}.jsonl`);
  fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return p;
};

const typed = (text: string): Row => ({ type: 'user', message: { role: 'user', content: text } });
const say = (text: string): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const call = (id: string, name: string, input: unknown): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, content: string | Row[], is_error = false): Row => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
const table = (layer: string): Row => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer} --recs r.json` });
const ask: AskInput = { questions: [{ question: 'Keep as shown?', header: 'Agents', multiSelect: false, options: [{ label: 'Recommended', description: 'x' }, { label: 'All', description: 'y' }] }] };

// The same ask worded as the walk's layer template: an earlier one of these is the table's own decision (B2).
const layerWorded: AskInput = { questions: [{ ...ask.questions[0], question: 'Agents: keep the marked rows?' }] };

function run(rows: Row[], input: AskInput = ask, env: Env = {}) {
  const p = transcriptOf(rows);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'AskUserQuestion', tool_input: input, transcript_path: p }), encoding: 'utf8', ...inProject(env) });
  return verdicted(r);
}

// At PostToolUse the ask's own message is on disk, so the paste and banner checks run there too, and a failed check
// replaces the answers through `updatedToolOutput`: the stored result carries the marker every reader below already
// counts. runPost writes the ask's own call row, as Claude Code has by then.
const ANS: AskResponse = { questions: ask.questions, answers: { 'Keep as shown?': 'Recommended' }, annotations: {} };
// Every call gets a session of its own unless the case names one: the hold's printed-table marker is keyed on the session and the
// table call's id, so a shared id would carry one case's marker into the next. A case that spans a hold and its answer names it.
const freshSession = () => `lt-${Math.random().toString(36).slice(2)}`;
const markerOf = (session: string, id: string) => path.join(os.tmpdir(), `alfred-layer-printed-${session}-${id}`);
function runPost(rows: Row[], toolResponse: AskResponse = ANS, env: Env = {}, input: AskInput = ask, session: string = freshSession()) {
  const p = transcriptOf([...rows, call('a9', 'AskUserQuestion', input)]);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: input,
    session_id: session, tool_use_id: 'a9', tool_response: toolResponse, transcript_path: p }), encoding: 'utf8', ...inProject(env) });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}
const voided = (r: { status: number | null; out: { decision?: string } | null }) => r.status === 0 && !!r.out && r.out.decision === 'block';
const UNPASTED = (): Row[] => [typed('/alfred-code:init'), say('[step 5/12 - agents] adjust the agent roster · next: skills'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer')];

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

// F27 (the 2026-10-28 fix run, live): Sonnet answered six voids with thinking and the ask, no text block - the table
// written in thinking, which is never on screen - whatever the void line said. So the gate prints the table itself: in
// the block reason, which the user sees in full, and the replaced answer says so. The re-ask then passes unpasted.
const printedOf = (reason: string) => reason.split('\n').slice(1, -1).join('\n');
const thought = (): Row => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '```\n 1  x\ntotal: 43 agents - if fewer\n```', signature: 's' }] } });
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

// The gate's blocks are route blocks (guard prompt classes, 2026-12-03): a deny opens with the route lead line, which `afterLead` cuts.
const afterLead = (text: string) => text.replace(/^Not asked - take this route instead: [^\n]*\n/, '');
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

// A void Claude Code did not apply (an output it judged off-schema) still leaves its `hook_blocking_error` row carrying
// the marker: the readers take that row as the void, and the next gate run writes one `void-not-applied` probe row.
const blocking = (id: string, top = false): Row => (top
  ? { type: 'attachment', toolUseID: id, attachment: { type: 'hook_blocking_error', blockingError: 'alfred-code layer-table gate: the agents table ran but its output is not in your message - void' } }
  : { type: 'attachment', attachment: { type: 'hook_blocking_error', toolUseID: id, blockingError: 'alfred-code layer-table gate: the agents table ran but its output is not in your message - void' } });
const rawAnswer = (id: string): Row[] => [call(id, 'AskUserQuestion', layerAsk('Agents: keep the marked rows?')), result(id, 'User has answered your questions: "Keep as shown?"="Recommended"')];

test('an unapplied void still holds the walk, and writes one probe row', () => {
  for (const top of [false, true]) {
    const proj = fs.mkdtempSync(path.join(TMP, 'probe-'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.2.1\n');
    const p = transcriptOf([typed('/alfred-code:init'), ...walked('rules'), tbl('agents'), result('t-agents', 'total: 43 agents'), ...rawAnswer('a1'), blocking('a1', top)]);
    const go = () => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'pv', tool_name: 'Bash', tool_input: { command: EMIT }, transcript_path: p, tool_use_id: 'own' }),
      encoding: 'utf8', cwd: proj, env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
    const r = verdicted(go());
    assert.strictEqual(r.status, 'ask', r.stderr);
    assert.match(r.stderr, /agents ask never happened/);
    go();
    const rows = fs.readFileSync(path.join(proj, '.alfred', 'statistics', 'hook-blocks', 'pv.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const probes = rows.filter((x) => x.mode === 'probe' && x.kind === 'void-not-applied');
    assert.deepStrictEqual(probes.map((x) => x.detail.id), ['a1'], `top-level toolUseID ${top}: one probe row, a second run writes none`);
  }
});

test('four unapplied voids of one kind - the fourth passes', () => {
  const rows = [...UNPASTED(), ...rawAnswer('v1'), blocking('v1'), ...rawAnswer('v2'), blocking('v2'), ...rawAnswer('v3'), blocking('v3')];
  assert.strictEqual(runPost(rows).stdout, '');
  assert.ok(voided(runPost([...UNPASTED(), ...rawAnswer('v1'), blocking('v1'), ...rawAnswer('v2'), blocking('v2')])), 'the third still voids');
});

test('the void part switch', () => {
  const off = { ALFRED_CODE_HOOKS_OFF: 'guard-layer-table:void' };
  assert.strictEqual(runPost(UNPASTED(), ANS, off).stdout, '');
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', '')], layerAsk('Agents: install the marked rows?'), off);
  assert.strictEqual(r.status, 'ask', 'the never-ran check is no part of the void');
});

test('a table before a compaction summary is not judged (Review Focus 2)', () => {
  const summary = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary' } };
  assert.strictEqual(runPost([table('agents'), result('t1', 'total: 43 agents'), summary]).stdout, '');
});

// 2.8.0: the block row goes to the data root's statistics/ (stack/hooks/layout.mts's home, read here by its pinned
// data-root reader - setup-plugin/hooks/ ships apart from the stack's copy); a relative key is not read.
test('2.8.0: the block row lands in <data root>/statistics/hook-blocks/', () => {
  const cases: Array<[string, Env]> = [['.alfred', {}], ['.alfred', { ALFRED_CODE_DATA_PATH: '.data' }]];
  for (const [data, env] of cases) {
    const proj = fs.mkdtempSync(path.join(TMP, 'rows-'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 2.8.0\n');
    const p = transcriptOf([typed('/alfred-code:init'), say('[step 5/12 - agents]'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer')]);
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'lt', hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: ask, tool_use_id: 'a9', tool_response: ANS, transcript_path: p }),
      encoding: 'utf8', cwd: proj, env: { ...process.env, CLAUDE_PROJECT_DIR: proj, ...env } });
    assert.strictEqual(JSON.parse(r.stdout).decision, 'block', r.stderr);
    const rows = fs.readFileSync(path.join(proj, data, 'statistics', 'hook-blocks', 'lt.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(rows.map((x) => [x.hook, x.event]), [['guard-layer-table.js', 'PostToolUse']], `${data}: one row`);
    assert.ok(!fs.existsSync(path.join(proj, '.alfred', 'docs', 'hook-blocks')), `${data}: none under the docs root`);
    assert.ok(!fs.existsSync(path.join(proj, '.data')), 'nothing under the folder a key names');
  }
});

test('allows the ask once the footer line is in the assistant text', () => {
  const r = runPost([typed('/alfred-code:init'), table('agents'), result('t1', 'total: 43 agents'), say('```\n 1  x\ntotal: 43 agents - if fewer rows are visible above\n```')]);
  assert.strictEqual(r.stdout, '');
});

test('a footer for a DIFFERENT layer does not satisfy the gate', () => {
  assert.ok(voided(runPost([say('```\ntotal: 18 rules\n```'), table('agents'), result('t1', 'total: 43 agents')])));
});

const denied = (n: number, layer = 'skills'): Row[] => [call(`a${n}`, 'AskUserQuestion', ask), result(`a${n}`, `alfred-code layer-table gate: the ${layer} table ran but its output is not in your message`, true)];

test('keeps denying a retry that only CLAIMS the paste - the measured skills turn did it three times', () => {
  assert.ok(voided(runPost([table('skills'), result('t1', 'total: 78 skills'), ...denied(1), say('[step 6/12 - skills] full 78-row catalog, pasted below'), ...denied(2)])));
});

test('the table only in the ask preview panel does not count', () => {
  const withPreview: AskInput = { questions: [{ ...ask.questions[0], options: [{ label: 'Recommended', description: 'x', preview: 'total: 78 skills' }, { label: 'All', description: 'y' }] }] };
  assert.ok(voided(runPost([table('skills'), result('t1', 'total: 78 skills')], ANS, {}, withPreview)));
});

test('lets the ask through after three denials for the same table call - never loops the walk', () => {
  assert.strictEqual(runPost([table('skills'), result('t1', 'total: 78 skills'), ...denied(1), ...denied(2), ...denied(3)]).stdout, '');
});

test('a new table call resets the denial count', () => {
  assert.ok(voided(runPost([table('agents'), ...denied(1, 'agents'), ...denied(2, 'agents'), ...denied(3, 'agents'), say('```\ntotal: 43 agents\n```'), table('skills'), result('t1', 'total: 78 skills')])));
});

const settings = (extra = '') => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/plugin-settings.js" --catalog c.json --config-dir ~/.claude --installed claude-hud${extra}` });
const report = 'claude-hud  display.showTools  missing\nclaude-hud  missing: 2 · differs: 0 · match: 5';

test('the plugin-settings report counts as a decision table - its closing line must be pasted', () => {
  assert.ok(voided(runPost([settings(), result('t1', report)])));
  assert.strictEqual(runPost([settings(), result('t1', report), say('```\n' + report + '\n```')]).stdout, '');
});

test('the plugin-settings --apply run is not a decision table', () => {
  assert.strictEqual(runPost([settings(' --apply'), result('t1', 'applied: 2')]).stdout, '');
});

// Measured 2026-09-15: setup skips the report silently on `nothing to offer`, and every later ask
// (CLAUDE.md, gitignore, blockers) was denied three times over a table that never existed.
test('a plugin-settings run with nothing to offer is no table - later asks pass', () => {
  const none = 'plugin-settings: nothing to offer (no catalog row for the installed plugins)';
  assert.strictEqual(runPost([settings(), result('t1', none), say('Next: the CLAUDE.md step.')]).stdout, '');
  // F16: every row already matching is nothing to offer too.
  const matched = '# claude-hud\n  settings.json\n    match    statusLine.refreshInterval -> 5\n\nplugin-settings: nothing to offer - 1 already match';
  assert.strictEqual(runPost([settings(), result('t1', matched), say('Next: the CLAUDE.md step.')]).stdout, '');
});

// validate's post-check pastes the install audit before its one ask on a high row.
const installAudit = (extra = '') => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/audit-install.js" .${extra}` });
const auditTable = '| Severity | Where | Finding | Fix |\n|---|---|---|---|\n| high | .mcp.json | mcp server a launches an unpinned package | pin it to a version, or re-run the stack update |';

test('the install audit counts as a decision table - its last row must be pasted', () => {
  assert.ok(voided(runPost([installAudit(), result('t1', auditTable)])));
  assert.strictEqual(runPost([installAudit(), result('t1', auditTable), say('```\n' + auditTable + '\n```')]).stdout, '');
});

test('an install audit with nothing to report, or its --json form, is no table', () => {
  assert.strictEqual(runPost([installAudit(), result('t1', 'install audit: nothing to report'), say('Clean.')]).stdout, '');
  assert.strictEqual(runPost([installAudit(' --json'), result('t1', '[]')]).stdout, '');
});

// A command continued over lines with a trailing backslash is the same table call.
test('a multi-line stack-select --table command is still a table call', () => {
  const multi = call('t1', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" \\\n  --selection "$TMP/raw.json" \\\n  --table skills --recs r.json' });
  assert.ok(voided(runPost([multi, result('t1', ' 1  x\ntotal: 78 skills')])));
  assert.strictEqual(runPost([multi, result('t1', 'total: 78 skills'), say('```\ntotal: 78 skills\n```')]).stdout, '');
});

test('a result given as content blocks is read the same way', () => {
  assert.ok(voided(runPost([settings(), result('t1', [{ type: 'text', text: report }])])));
});

// validate's own audit battery (--redundant/--missing/--evidence-gaps/--judgment) redirects to a
// file and prints no `total: N <layer>` footer, so its proof is the rendered table's own state
// word instead - and, its result being always empty, an empty result never excuses it (the B2 tests below).
const audit = (flag: string): Row => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --${flag} --installed i.json --recs r.json > "$TMP/${flag}.out"` });

test('validate audit flags gate their own ask too - denied with no state word pasted', () => {
  for (const flag of ['redundant', 'missing', 'evidence-gaps', 'judgment']) {
    const r = runPost([audit(flag), result('t1', `${flag}: agent x - owned by wpf, not detected`)]);
    assert.ok(voided(r), `--${flag} should void`);
    assert.match(r.out.reason, /audit ran/);
  }
});

test('validate audit flags pass once the layer table state word is pasted', () => {
  assert.strictEqual(runPost([audit('redundant'), result('t1', ''), say('```\n 1 | x | REDUNDANT | owned by wpf, not detected\n```')]).stdout, '');
});

test('the judgment audit passes on its own JUDGMENT-DROP/ADD words, not REDUNDANT/MISSING', () => {
  assert.strictEqual(runPost([audit('judgment'), result('t1', ''), say('```\n 1 | skill x | JUDGMENT-DROP | reason\n```')]).stdout, '');
});

// B2 (session audit R2, R3): an audit that printed nothing to its result has no table to paste, an ask that names its own
// rows shows them, and the paste check ends at an earlier ask about something else. A REDIRECTED audit (validate's
// `> "$TMP/x.out"` battery) always reads back empty, so its empty result proves nothing and it keeps the state-word proof.
const oneAsk = (question: string): AskInput => ({ questions: [{ question, header: 'Apply', multiSelect: false, options: [{ label: 'Yes (Recommended)', description: 'x' }, { label: 'No', description: 'y' }] }] });
const PLACEHOLDER = '(Bash completed with no output)';
const appliedAnswer = (q: string): AskResponse => ({ questions: oneAsk(q).questions, answers: { [q]: 'Yes (Recommended)' }, annotations: {} });
const auditPrinted = (flag: string): Row => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --${flag} --ignored-in x --installed i.json --recs r.json 2>/dev/null` });
const redirected = (command: string): Row => call('t1', 'Bash', { command });
const validateAsk = 'Rules: 2 MISSING, 0 REDUNDANT - apply the reconcile?';

test('B2 R2: an empty, unredirected --redundant output needs no table, so the AGENTS.md apply ask is not voided', () => {
  const q = 'Apply the AGENTS.md changes?';
  for (const empty of ['', PLACEHOLDER, `  ${PLACEHOLDER}\n`]) {
    const r = runPost([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', empty)], appliedAnswer(q), {}, oneAsk(q));
    assert.strictEqual(r.stdout, '', `empty output ${JSON.stringify(empty)}`);
  }
  assert.strictEqual(run([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', PLACEHOLDER)], oneAsk(q)).status, 0);
});

test('B2 R2: an unredirected audit that printed rows is still held to its state word', () => {
  const q = 'Apply the AGENTS.md changes?';
  const r = runPost([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', 'redundant: agent wpf-implementer - owned by wpf, not detected')], appliedAnswer(q), {}, oneAsk(q));
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /redundant audit ran/);
});

test('B2: a redirected audit reads back empty whatever it holds, so its count-only ask with no table pasted is void', () => {
  const rows = (command: string, empty: string) => [typed('/alfred-code:validate'), redirected(command), result('t1', empty)];
  const cmds = [
    'node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json > "$TMP/redundant.out"',
    'node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json >> "$TMP/missing.out" 2>&1',
    'node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json 2>&1 | tee "$TMP/missing.out"',
    'node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json &> "$TMP/r.out"',
  ] as const;
  for (const cmd of cmds) {
    for (const empty of ['', PLACEHOLDER]) {
      assert.ok(voided(runPost(rows(cmd, empty), appliedAnswer(validateAsk), {}, oneAsk(validateAsk))), `${cmd} / ${JSON.stringify(empty)}`);
    }
  }
  const pasted = [...rows(cmds[0], PLACEHOLDER), say('```\n 1 | rule x | MISSING | needed by baseline\n```')];
  assert.strictEqual(runPost(pasted, appliedAnswer(validateAsk), {}, oneAsk(validateAsk)).stdout, '', 'the same with the table pasted passes');
});

test('B2: stderr-only redirects do not make an audit a redirected one', () => {
  const q = 'Apply the AGENTS.md changes?';
  for (const tail of ['2>/dev/null', '2>&1', '2> "$TMP/err.txt"', '']) {
    const r = runPost([typed('/alfred-code:validate'), redirected(`node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json ${tail}`), result('t1', PLACEHOLDER)], appliedAnswer(q), {}, oneAsk(q));
    assert.strictEqual(r.stdout, '', `tail ${JSON.stringify(tail)}`);
  }
});

test('B2 R3: an audit ask whose question names the rows counts as pasted; a count alone does not', () => {
  const rows = [typed('/alfred-code:validate'), auditPrinted('missing'), result('t1', 'missing: rule alfred-x - needed by baseline')];
  for (const named of ['Rules: 2 MISSING (alfred-x, alfred-y) - apply the reconcile?', 'Add MISSING: rules/alfred-x.md?', 'Rules: MISSING rule alfred-x - add it?']) {
    assert.strictEqual(runPost(rows, appliedAnswer(named), {}, oneAsk(named)).stdout, '', named);
    assert.strictEqual(run(rows, oneAsk(named)).status, 0);
  }
  for (const counted of [validateAsk, 'Add 3 MISSING?', 'Rules: MISSING: 3 - apply?', 'Rules: apply the reconcile?']) {
    assert.ok(voided(runPost(rows, appliedAnswer(counted), {}, oneAsk(counted))), `a count is no row: ${counted}`);
  }
});

test('B2: an earlier ask that is no layer ask ends the walk back, so the table before it is not judged again', () => {
  const foreign = oneAsk('Update AGENTS.md?');
  const rows = [...UNPASTED(), call('f1', 'AskUserQuestion', foreign), result('f1', 'No response after 300s - the user may be away', true)];
  assert.strictEqual(runPost(rows).stdout, '');
  assert.strictEqual(run(rows).status, 0);
  const own = [...UNPASTED(), call('e1', 'AskUserQuestion', layerAsk('Agents: keep the marked rows?')), result('e1', 'No response after 300s - the user may be away', true)];
  assert.ok(voided(runPost(own)), 'an errored layer ask is the same decision, so the walk goes on past it');
});

test('an ask with no table call in the transcript is untouched', () => {
  assert.strictEqual(run([typed('which branch?'), say('Looking.')]).status, 0);
  assert.strictEqual(runPost([typed('which branch?'), say('Looking.')]).stdout, '');
});

test('fail-open on a missing transcript or garbage payload', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8', ...inProject() });
  assert.strictEqual(r.status, 0);
  const r2 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'AskUserQuestion', transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.strictEqual(r2.status, 0);
  const r3 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_response: ANS, transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.deepStrictEqual([r3.status, r3.stdout], [0, '']);
});

// The ask's own message (its text rows and the AskUserQuestion tool_use, one message.id) is on disk by PostToolUse, so a
// paste in it counts there.
const footer = '```\n 1  x\ntotal: 20 rules\n```';
const base = () => [typed('/alfred-code:init'), table('rules'), result('t1', ' 1  x\ntotal: 20 rules')];
const own = (text: string): Row[] => [{ type: 'assistant', message: { id: 'm9', role: 'assistant', content: [{ type: 'text', text }] } }];

test('own message on disk and no paste anywhere voids', () => {
  assert.ok(voided(runPost([...base(), ...own('Here is the roster.')])));
});

test('a paste in the ask own message passes', () => {
  assert.strictEqual(runPost([...base(), ...own(footer)]).stdout, '');
});

test('a CRLF paste passes (Windows)', () => {
  const crlf = footer.replace(/\n/g, '\r\n');
  const rows = [typed('/alfred-code:init'), table('rules'), result('t1', ' 1  x\r\ntotal: 20 rules\r\n'), ...own(crlf)];
  assert.strictEqual(runPost(rows).stdout, '');
});

test('a table re-run does not reset the valve', () => {
  const rows = [typed('/alfred-code:init'), table('rules'), ...denied(1, 'rules'), table('rules'), ...denied(2, 'rules'), table('rules'), ...denied(3, 'rules'), table('rules'), result('t1', 'total: 20 rules')];
  assert.strictEqual(runPost(rows).stdout, '');
});

test('an answered ask starts a new count', () => {
  const answered = [call('ok1', 'AskUserQuestion', ask), result('ok1', 'User has answered: Recommended')];
  const rows = [table('rules'), ...denied(1, 'rules'), ...denied(2, 'rules'), ...denied(3, 'rules'), ...answered, table('rules'), result('t1', 'total: 20 rules')];
  assert.ok(voided(runPost(rows)));
});

test('the denial tells the model not to re-run the table', () => {
  const r = runPost([table('rules'), result('t1', 'total: 20 rules')]);
  assert.ok(voided(r));
  assert.match(r.out.reason, /do not re-run/i);
});

// 2026-10-06: 'No tables with hooks, skills, agents, rules are shown' - a walk that never RAN a layer's table
// asked that layer's selection with nothing on screen; the gate above judges only a table that ran.
const layerAsk = (q: string): AskInput => ({ questions: [{ question: q, header: 'Layer', multiSelect: false, options: [{ label: 'Keep the marked rows (Recommended)', description: 'x' }, { label: 'Pick', description: 'y' }] }] });
const recompute = call('r1', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" --selection raw.json > "$TMP/select.out"' });

test('a layer ask inside a walk whose table never ran is denied, naming the --table call', () => {
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', ''), say('[step 4/13 - agents]')], layerAsk('Agents: install the marked rows? The unmarked ones are other stacks\' trios.'));
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /agents table never ran/);
  assert.match(r.stderr, /--table agents/);
});

test('a layer ask names the guard once: the prompt drops the text\'s own label, the deny keeps it for the valve (final review, Minor 1)', () => {
  const rows = [typed('/alfred-code:configure'), recompute, result('r1', ''), say('[step 4/13 - agents]')];
  const prompt = (r: Verdicted) => askText(asRun(r));
  const never = run(rows, layerAsk('Agents: install the marked rows?'));
  assert.match(prompt(never), /^alfred-code guard-layer-table: the agents table never ran - /, prompt(never));
  assert.ok(!/layer-table gate/.test(prompt(never)), 'one label, not two');
  const inventoryAsk = run([typed('/alfred-code:configure'), readBack, result('p1', ''), say('[step 1/13 - install status] what is installed · next: areas')], step1Ask);
  assert.match(prompt(inventoryAsk), /^alfred-code guard-layer-table: the install inventory never ran - /, prompt(inventoryAsk));
  assert.ok(!/layer-table gate/.test(prompt(inventoryAsk)));
  // where nobody can answer the deny keeps its lead: a later run counts it in the result (the valve of three)
  const denied = run(rows, layerAsk('Agents: install the marked rows?'), { ALFRED_CODE_GUARD_ASK: '0' });
  assert.match(afterLead(blockText(asRun(denied))), /^alfred-code layer-table gate: the agents table never ran - /, blockText(asRun(denied)));
});

test('the DELTA add / drop ask names its layer too', () => {
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', '')], layerAsk('Add to the installed skills? 40 catalog rows are not installed.'));
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /skills table never ran/);
});

test('a layer ask passes once that layer table ran and was pasted', () => {
  const r = run([typed('/alfred-code:init'), recompute, result('r1', ''), table('hooks'), result('t1', 'total: 17 hooks'), say('```\n 1 | x\ntotal: 17 hooks\n```')], layerAsk('Hooks: keep all 17 on?'));
  assert.strictEqual(r.status, 0);
});

test('a layer-shaped ask outside a walk (no stack-select call) is untouched', () => {
  assert.strictEqual(run([typed('which rules?'), say('a few')], layerAsk('Rules: keep them?')).status, 0);
});

test('the never-ran denial has its own valve of three', () => {
  const nr = (n: number) => [call(`n${n}`, 'AskUserQuestion', layerAsk('Rules: install?')), result(`n${n}`, 'alfred-code layer-table gate: the rules table never ran - x', true)];
  const rows = [typed('/alfred-code:init'), recompute, result('r1', ''), ...nr(1), ...nr(2)];
  assert.strictEqual(run(rows, layerAsk('Rules: install?')).status, 'ask');
  assert.strictEqual(run([...rows, ...nr(3)], layerAsk('Rules: install?')).status, 0);
});

// ------------------------------------------------------------------ audit 2026-10-11 SD06

// 5e550055: configure step 1 printed none of its three blocks and asked 'Installed set is shown above' over a collapsed
// read-back. Its closing ask needs the inventory table to have RUN, and then its `total:` line in the assistant text.
const step1Ask = layerAsk('Adjust the installed selection? 2.3.0 -> 2.4.0, 3 skills changed.');
const readBack = call('p1', 'Bash', { command: 'node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope project --installed-only --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1' });
const inventory = call('i1', 'Bash', { command: 'node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"' });
const invOut = '| category | count | items |\n|---|---|---|\n| rules | 2 | a, b |\ntotal: 2 installed';

test('configure step 1: the closing ask is denied until the inventory ran, then until its total line is pasted', () => {
  const start = [typed('/alfred-code:configure'), readBack, result('p1', ''), say('[step 1/13 - install status] what is installed · next: areas')];
  const never = run(start, step1Ask);
  assert.strictEqual(never.status, 'ask');
  assert.match(never.stderr, /install inventory never ran/);
  assert.match(never.stderr, /update-preflight\.js" --inventory "\$TMP\/installed\.json"/);
  assert.strictEqual(run([...start, inventory, result('i1', invOut)], step1Ask).status, 0, 'PreToolUse judges no paste');
  const ran = runPost([...start, inventory, result('i1', invOut)], ANS, {}, step1Ask);
  assert.ok(voided(ran), ran.stdout);
  assert.match(ran.out.reason, /install inventory ran but its output is not in your message/);
  assert.strictEqual(runPost([...start, inventory, result('i1', invOut), say('```\n' + invOut + '\n```\n2.3.0 -> 2.4.0')], ANS, {}, step1Ask).stdout, '');
});

test('configure step 1: the never-ran denial has its own valve of three, and another ask is not step 1', () => {
  const nd = (n: number) => [call(`s${n}`, 'AskUserQuestion', step1Ask), result(`s${n}`, 'alfred-code layer-table gate: the install inventory never ran - x', true)];
  const rows = [typed('/alfred-code:configure'), readBack, result('p1', ''), ...nd(1), ...nd(2)];
  assert.strictEqual(run(rows, step1Ask).status, 'ask');
  assert.strictEqual(run([...rows, ...nd(3)], step1Ask).status, 0);
  assert.strictEqual(run([typed('/alfred-code:configure'), readBack, result('p1', '')], layerAsk('Which areas to adjust?')).status, 0);
});

// L1 (Review Focus): the gate counts its own denials from the transcript's tool results (MAX_DENIALS). An ask the user
// approved leaves no denial text there, so the gate asks again on every step-1 ask that has no inventory run, approved or
// not - the user's 'approve each time'. A later change to that is deliberate, not an accident.
test('the inventory gate asks on every ask past MAX_DENIALS reads', () => {
  const start = [typed('/alfred-code:configure'), readBack, result('p1', ''), say('[step 1/13 - install status] what is installed · next: areas')];
  let rows = start;
  for (let round = 1; round <= 5; round++) {
    const r = run(rows, step1Ask);
    assert.strictEqual(r.status, 'ask', `round ${round}`);
    assert.match(r.stderr, /install inventory never ran/, `round ${round}`);
    rows = [...rows, call(`ok${round}`, 'AskUserQuestion', step1Ask), result(`ok${round}`, 'User has answered your questions: "Adjust the installed selection?"="Keep the marked rows"')];
  }
  const denials = [1, 2, 3].flatMap((n) => [call(`s${n}`, 'AskUserQuestion', step1Ask), result(`s${n}`, 'alfred-code layer-table gate: the install inventory never ran - x', true)]);
  assert.strictEqual(run([...start, ...denials], step1Ask).status, 0, 'three denial results still open the valve');
});

// 5e550021 printed 6 of configure's 13 banners, 5e550050 2 of validate's 12. Inside a guided run that has printed a
// banner, every step from the first banner seen to the highest must have printed one.
const b = (n: number, of = 13, name = 'x'): Row => say(`[step ${n}/${of} - ${name}] something · next: y`);
const areas = layerAsk('Which areas to adjust?');

// 2026-11-10 (the user's report on 3.9.2): an init run's agents answer was voided for a banner gap with configure's
// '[step 7/12 ...]' example. A gap is a note to the model now, in the run's own numbering - the answer stands.
test('banners: a gap in a guided run is a note naming the missing steps, never a void', () => {
  const r = runPost([typed('/alfred-code:configure'), b(1), b(2), b(5), b(9)], ANS, {}, areas);
  assert.ok(!voided(r), r.stdout);
  assert.match(r.out.hookSpecificOutput.additionalContext, /step 3, 4, 6, 7, 8 of 13 printed no banner/);
  assert.match(r.out.hookSpecificOutput.additionalContext, /\[step 3\/13 - /);
  const init = runPost([typed('/alfred-code:init'), b(1, 10), b(3, 10)], ANS, {}, areas);
  assert.ok(!voided(init), init.stdout);
  assert.match(init.out.hookSpecificOutput.additionalContext, /step 2 of 10 printed no banner/);
  assert.match(init.out.hookSpecificOutput.additionalContext, /\[step 2\/10 - /);
  assert.doesNotMatch(init.out.hookSpecificOutput.additionalContext, /7\/12/);
  assert.strictEqual(runPost([typed('/alfred-code:validate'), b(1, 12), b(2, 12), say('[step 3/12 - rules] nothing to reconcile'), b(4, 12)], ANS, {}, areas).stdout, '');
});

test('banners: no banner yet, another command, or a typed prompt mid-walk is not judged', () => {
  assert.strictEqual(runPost([typed('/alfred-code:configure'), readBack, result('p1', '')], ANS, {}, areas).stdout, '', 'no banner printed: nothing to judge');
  assert.strictEqual(runPost([typed('/alfred-code:update'), b(1), b(4)], ANS, {}, areas).stdout, '', 'update has no banner skeleton');
  assert.strictEqual(runPost([typed('/alfred-code:configure'), b(1), b(2), typed('wait, keep the hooks'), b(7), b(8)], ANS, {}, areas).stdout, '', 'the span since the typed prompt starts at its first banner');
});

test('banners: the gap denial has its own valve of three', () => {
  const gd = (n: number) => [call(`g${n}`, 'AskUserQuestion', areas), result(`g${n}`, 'alfred-code layer-table gate: step banner missing - step 3 of 13 printed none', true)];
  const rows = [typed('/alfred-code:configure'), b(1), b(2), b(4), ...gd(1), ...gd(2)];
  const noted = runPost(rows, ANS, {}, areas);
  assert.ok(!voided(noted) && /printed no banner/.test(noted.out.hookSpecificOutput.additionalContext), noted.stdout);
  assert.strictEqual(runPost([...rows, ...gd(3)], ANS, {}, areas).stdout, '', 'three gap voids of an older release spend the note too');
});

test('banners: the ask\'s own message is on disk, so a gap it opens is seen and a banner it adds counts', () => {
  const rows = [typed('/alfred-code:configure'), b(1), b(2)];
  assert.strictEqual(runPost([...rows, ...own('[step 3/13 - rules] adjust the installed rules · next: agents')]).stdout, '');
  const gap = runPost([...rows, ...own('[step 6/13 - hooks] adjust the installed hooks · next: plugins')]);
  assert.ok(!voided(gap), gap.stdout);
  assert.match(gap.out.hookSpecificOutput.additionalContext, /step 3, 4, 5 of 13 printed no banner/);
});

// ------------------------------------------------------------------ 2026-10-21: a skipped layer question
// A real init run printed the hooks table, narrated 'all 17 hooks are currently set to recommended. Next I'll decide
// which to keep' and moved on; the plugins layer rendered its own table through `node -e` and went straight to the
// prerequisite check. No ask followed either table, so the ask-time gate above never fired. The same hook now also
// judges the walk's next Bash step: inside a typed init / configure walk, the latest layer table needs an answered ask
// before the walk moves on, and init (which walks all six layers) needs every earlier layer's table to have run.
function runBash(rows: Row[], command: string, id = 'own') {
  const p = transcriptOf(rows);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, transcript_path: p, tool_use_id: id }), encoding: 'utf8', ...inProject() });
  return verdicted(r);
}
const tbl = (layer: string, id = `t-${layer}`): Row => call(id, 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer} --recs r.json` });
const paste = (layer: string, n = 9): Row => say('```\n 1 | x\ntotal: ' + n + ' ' + layer + '\n```');
const answered = (layer: string, q?: string): Row[] => [call(`q-${layer}`, 'AskUserQuestion', layerAsk(q || `${layer.charAt(0).toUpperCase()}${layer.slice(1)}: keep the marked rows?`)), result(`q-${layer}`, 'User has answered your questions: "x"="Keep the marked rows (Recommended)"')];
const walked = (layer: string): Row[] => [tbl(layer), result(`t-${layer}`, `total: 9 ${layer}`), paste(layer), ...answered(layer)];
const NEXT_RECOMPUTE = 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" > "$TMP/select.out"';
const EMIT = 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --emit "$TMP/selection.txt" --hooks-answered --check --defer-init > "$TMP/select.out"';
const INSTALL = 'node "$TMP/repo/scripts/install/alfred-code.js" install --source "$TMP/repo" --scope project --selection "$TMP/selection.txt"';
const FIRST4 = ['rules', 'agents', 'skills'].flatMap(walked);

test('skipped ask: the next walk call after an unasked layer table is denied, naming the layer and the ask', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'), say('All 18 hooks are set to recommended. Next I\'ll decide which to keep.')];
  for (const cmd of [NEXT_RECOMPUTE, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`, EMIT, INSTALL]) {
    const r = runBash(rows, cmd);
    assert.strictEqual(r.status, 'ask', cmd);
    assert.match(r.stderr, /the hooks ask never happened/);
    assert.match(r.stderr, /fenced code block/);
  }
});

test('skipped ask: an answered ask after the table lets the walk move on; a denied one does not count', () => {
  const ok = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks')];
  assert.strictEqual(runBash(ok, NEXT_RECOMPUTE).status, 0);
  const deniedAsk = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'),
    call('d1', 'AskUserQuestion', layerAsk('Hooks: keep all 18 on?')), result('d1', 'alfred-code layer-table gate: the hooks table ran but its output is not in your message', true)];
  assert.strictEqual(runBash(deniedAsk, NEXT_RECOMPUTE).status, 'ask');
});

test('skipped ask: re-running the same layer table, or a command outside the walk, is not judged', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks')];
  assert.strictEqual(runBash(rows, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table hooks --recs r.json`).status, 0);
  for (const cmd of ['git status', 'cat "$TMP/select.out"', 'node -e "console.log(1)"']) assert.strictEqual(runBash(rows, cmd).status, 0, cmd);
});

test('skipped ask: outside a typed init / configure run, or after a typed prompt mid-walk, nothing is judged', () => {
  const tail = [tbl('hooks'), result('t-hooks', 'total: 18 hooks')];
  assert.strictEqual(runBash([typed('/alfred-code:validate'), ...tail], NEXT_RECOMPUTE).status, 0);
  assert.strictEqual(runBash([typed('run the selector'), ...tail], NEXT_RECOMPUTE).status, 0);
  assert.strictEqual(runBash([typed('/alfred-code:init'), ...tail, typed('keep going')], NEXT_RECOMPUTE).status, 0);
});

test('skipped ask: configure is judged the same way', () => {
  const rows = [typed('/alfred-code:configure'), tbl('skills'), result('t-skills', 'total: 80 skills'), paste('skills', 80)];
  const r = runBash(rows, NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /the skills ask never happened/);
  assert.strictEqual(runBash([...rows, ...answered('skills', 'Add to the installed skills? 40 rows are not installed.')], NEXT_RECOMPUTE).status, 0);
});

// 2026-12-08: '/alfred-code:configure add angular-material skill only' is the layer's answer ('A typed change' in
// configure.md), so the walk puts no layer ask and the next step is not held. Only configure, and only a change verb.
test('skipped ask: a configure run with a typed change is not held; a flag alone or init is', () => {
  const tail = [tbl('skills'), result('t-skills', 'total: 80 skills')];
  const asArgs = (args: string) => typed(`<command-message>configure</command-message>\n<command-name>/alfred-code:configure</command-name>\n<command-args>${args}</command-args>`);
  for (const head of [typed('/alfred-code:configure add angular-material skill only'), asArgs('add angular-material skill only'),
    asArgs('--docs-versioning local drop devops-conventions rule'), asArgs('Remove the sqlite skill')])
    assert.strictEqual(runBash([head, ...tail], NEXT_RECOMPUTE).status, 0, JSON.stringify(head));
  for (const head of [typed('/alfred-code:configure'), asArgs('--docs-versioning local'), asArgs('--docs-versioning add'), asArgs('sqlite skill'),
    typed('/alfred-code:init add angular-material')])
    assert.strictEqual(runBash([head, ...tail], NEXT_RECOMPUTE).status, 'ask', JSON.stringify(head));
});

// Review fix 2026-12-08: a typed change whose name matched no row can go on as a full walk ('Walk the areas instead'). The
// area ask is then put, and from it on each layer is judged again.
test('skipped ask: a typed change that falls back to the area ask is judged again from that ask on', () => {
  const area: AskInput = { questions: [{ question: 'Which areas to adjust this run?', header: 'Areas', multiSelect: true, options: [{ label: 'All six areas (Recommended)', description: 'x' }, { label: 'Hooks + Plugins', description: 'y' }] }] };
  const rows = [typed('/alfred-code:configure add angular-materials skill'), call('a1', 'AskUserQuestion', area), result('a1', 'User has answered your questions: "Which areas to adjust this run?"="All six areas (Recommended)".'),
    tbl('rules'), result('t-rules', 'total: 18 rules')];
  const r = runBash(rows, NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /the rules ask never happened/);
});

// Deferred minor (2026-12-08): a compaction summary restarts the walk; the typed command row before it still says
// whether the run was typed with a change, and an area ask before the summary means it fell back to a full walk.
test('skipped ask: a typed change survives a compaction; a fallback before it, or no change, does not', () => {
  const summary: Row = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'The user ran /alfred-code:configure; the walk is at the skills layer.' } };
  const tail = [summary, tbl('skills'), result('t-skills', 'total: 80 skills')];
  const area: AskInput = { questions: [{ question: 'Which areas to adjust this run?', header: 'Areas', multiSelect: true, options: [{ label: 'All six areas (Recommended)', description: 'x' }, { label: 'Hooks + Plugins', description: 'y' }] }] };
  assert.strictEqual(runBash([typed('/alfred-code:configure add angular-material skill only'), say('step 1'), ...tail], NEXT_RECOMPUTE).status, 0, 'the typed change carries');
  assert.strictEqual(runBash([typed('/alfred-code:configure'), say('step 1'), ...tail], NEXT_RECOMPUTE).status, 'ask', 'no change: judged');
  assert.strictEqual(runBash([typed('/alfred-code:configure add angular-materials skill'), call('a1', 'AskUserQuestion', area), result('a1', 'User has answered your questions.'), ...tail], NEXT_RECOMPUTE).status, 'ask', 'fell back before the summary: judged');
});

test('skipped ask: the pending-ask denial has its own valve of three', () => {
  const pd = (n: number) => [call(`p${n}`, 'Bash', { command: NEXT_RECOMPUTE }), result(`p${n}`, 'alfred-code layer-table gate: the hooks ask never happened - x', true)];
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'), ...pd(1), ...pd(2)];
  assert.strictEqual(runBash(rows, NEXT_RECOMPUTE).status, 'ask');
  assert.strictEqual(runBash([...rows, ...pd(3)], NEXT_RECOMPUTE).status, 0);
});

test('skipped layer: init denies the prerequisite check and the installer while a layer table never ran', () => {
  // The plugins layer was rendered by a hand-written `node -e` script, never `--table plugins`.
  const rows = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks'),
    call('h1', 'Bash', { command: 'node -e \'const fs=require("fs");console.log(" # | plugin")\'' }), result('h1', ' # | plugin\n 1 | claude-hud')];
  for (const cmd of [EMIT, INSTALL]) {
    const r = runBash(rows, cmd);
    assert.strictEqual(r.status, 'ask', cmd);
    assert.match(r.stderr, /never walked/);
    assert.match(r.stderr, /plugins/);
    assert.match(r.stderr, /--table plugins/);
  }
  assert.strictEqual(runBash([...rows, ...walked('plugins')], EMIT).status, 0);
});

test('skipped layer: init denies a later layer table while an earlier layer never ran; configure skips areas freely', () => {
  const r = runBash([typed('/alfred-code:init'), ...FIRST4], `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`);
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /hooks/);
  assert.strictEqual(runBash([typed('/alfred-code:configure'), ...walked('hooks')], EMIT).status, 0, 'configure walks only the picked areas');
});

test('skipped layer: the never-walked denial has its own valve of three', () => {
  const nw = (n: number) => [call(`w${n}`, 'Bash', { command: EMIT }), result(`w${n}`, 'alfred-code layer-table gate: layers never walked - plugins', true)];
  const rows = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks'), ...nw(1), ...nw(2)];
  assert.strictEqual(runBash(rows, EMIT).status, 'ask');
  assert.strictEqual(runBash([...rows, ...nw(3)], EMIT).status, 0);
});

test('skipped ask: the hook own Bash row on disk is not taken for the latest table call', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks'), call('own', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json` })];
  assert.strictEqual(runBash(rows, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`, 'own').status, 0);
});

test('skipped ask: a non-walk Bash call exits before reading the transcript - fail-open on garbage too', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.strictEqual(r.status, 0);
  const r2 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: EMIT }, transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.strictEqual(r2.status, 0);
});

// ------------------------------------------------------------------ 2026-10-21, step 6.5: the walk outlives a typed reply
// The Bash gate found the walk only when the LAST typed prompt was the init / configure command, so one typed reply
// mid-walk ('sounds good, go on') switched it off for every later layer - the skipped question came back. The span now
// runs back to the newest typed init / configure command: a typed reply counts as the user's answer where it stands, a
// harness prompt (a task notice, a seat's hand-back, a command's output) is neither, another typed slash command ends the
// walk, an ask the idle timeout closed is no answer, and the Bash path reads a 2MB tail.
const TYPED_INIT = typed('<command-message>alfred-code:init</command-message>\n<command-name>/alfred-code:init</command-name>\n<command-args></command-args>');
const UNASKED_HOOKS = [tbl('hooks'), result('t-hooks', 'total: 18 hooks'), paste('hooks', 18)];

test('6.5: a typed reply mid-walk keeps the walk judged - a later unasked table still holds the next step', () => {
  for (const start of [typed('/alfred-code:init'), TYPED_INIT]) {
    const r = runBash([start, ...FIRST4, typed('sounds good, go on'), ...UNASKED_HOOKS], NEXT_RECOMPUTE);
    assert.strictEqual(r.status, 'ask', r.stderr);
    assert.match(r.stderr, /the hooks ask never happened/);
  }
});

test('6.5: a typed reply after the table is the user\'s answer there', () => {
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, typed('keep all of them')], NEXT_RECOMPUTE).status, 0);
});

test('6.5: init\'s never-walked check reaches past a typed reply', () => {
  const rows = [TYPED_INIT, ...FIRST4, typed('ok'), ...walked('hooks')];
  const r = runBash(rows, EMIT);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /never walked/);
  assert.match(r.stderr, /plugins/);
  assert.strictEqual(runBash([...rows, ...walked('plugins')], EMIT).status, 0);
});

test('6.5: a harness prompt is neither an answer nor the end of the walk', () => {
  for (const notice of ['<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>',
    'Another Claude session sent a message:\n<agent-message from="a1">report</agent-message>',
    '<local-command-stdout>ok</local-command-stdout>', '<bash-input>ls</bash-input>']) {
    const r = runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, typed(notice)], NEXT_RECOMPUTE);
    assert.strictEqual(r.status, 'ask', notice);
    assert.match(r.stderr, /the hooks ask never happened/);
  }
});

test('6.5: another typed slash command ends the walk', () => {
  const other = typed('<command-message>alfred-code:status</command-message>\n<command-name>/alfred-code:status</command-name>');
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, other], NEXT_RECOMPUTE).status, 0);
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, typed('/model')], NEXT_RECOMPUTE).status, 0);
});

test('6.5: an ask the idle timeout closed is no answer', () => {
  const idle = [call('q-hooks', 'AskUserQuestion', layerAsk('Hooks: keep all 18 on?')),
    result('q-hooks', 'No response after 60s - the user may be away from keyboard. Continue with your best judgment.')];
  const r = runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, ...idle], NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /the hooks ask never happened/);
});

test('6.5: the Bash path finds the walk command 1.5MB back, and fails open past its 2MB tail', () => {
  const filler = (kb: number) => [call('f1', 'Bash', { command: 'cat big.log' }), result('f1', 'x'.repeat(kb * 1024))];
  const at = (kb: number) => runBash([TYPED_INIT, ...filler(kb), ...FIRST4, ...UNASKED_HOOKS], NEXT_RECOMPUTE);
  const near = at(1536);
  assert.strictEqual(near.status, 'ask', near.stderr);
  assert.match(near.stderr, /the hooks ask never happened/);
  assert.strictEqual(at(2560).status, 0, 'the command outside the tail: no walk seen, nothing judged');
});

// commands track T2-03: validate's per-layer consent ask ('Agents: accept all 1 rows?') was denied for a `--table` call
// validate never makes - the layer-ask check judged any span holding a stack-select call, not only a walk.
test('T2-03: validate\'s consent ask worded <Layer>: is no walk ask', () => {
  const rows = [typed('/alfred-code:validate'), audit('redundant'), result('t1', ''), say('```\n 1 | x | REDUNDANT | owned by wpf\n```')];
  assert.strictEqual(run(rows, layerAsk('Agents: accept all 1 rows?')).status, 0);
});

test('6.5: a layer ask after a typed reply mid-walk still needs its table', () => {
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', ''), typed('let us do the agents')], layerAsk('Agents: install the marked rows?'));
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /agents table never ran/);
});

// commands track T2-01: every artifact is "$TMP/<file>" (source-protocol.md) - a bare raw.json resolves against whatever
// cwd the shell drifted to, and the never-ran denial handed the bare form over.
test('T2-01: the never-ran denial names the selection file under $TMP', () => {
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', '')], layerAsk('Agents: install the marked rows?'));
  assert.match(r.stderr, /--selection "\$TMP\/raw\.json" --table agents/);
});

test('6.5: a compaction summary restarts the walk only when it names it', () => {
  const summary = (text: string): Row => ({ type: 'user', isCompactSummary: true, message: { role: 'user', content: text } });
  const named = summary('This session is being continued from a previous conversation. The user ran /alfred-code:init; rules to skills are walked.');
  const r = runBash([TYPED_INIT, ...FIRST4, named, ...UNASKED_HOOKS], NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /the hooks ask never happened/);
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, summary('This session is being continued. The user asked about tests.'), ...UNASKED_HOOKS], NEXT_RECOMPUTE).status, 0);
  // hooks track H1: past a summary init's order check stands down - the layers walked before it are never asked again,
  // and a configure summary that names init first is no init walk; the pending-ask check still judges the tables after it.
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, named, ...walked('hooks')], `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`).status, 0);
  const configureNamingInit = summary('Continued. Earlier /alfred-code:init installed the stack; the user then ran /alfred-code:configure.');
  assert.strictEqual(runBash([typed('/alfred-code:configure'), configureNamingInit, ...walked('skills')], EMIT).status, 0);
});

// hooks track H2: an ask result with is_error - another hook's denial, a validation error, the user's rejection - is no
// answer; every real answer arrives with is_error false.
test('H2: an errored ask result is no answer', () => {
  for (const text of ['PreToolUse:AskUserQuestion hook error: [node guard-stop-contract.js]: denied',
    '<tool_use_error>InputValidationError: questions too long</tool_use_error>',
    "The user doesn't want to proceed with this tool use. The tool use was rejected."]) {
    const errored = [call('q-hooks', 'AskUserQuestion', layerAsk('Hooks: keep all 18 on?')), result('q-hooks', text, true)];
    const r = runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, ...errored], NEXT_RECOMPUTE);
    assert.strictEqual(r.status, 'ask', text);
    assert.match(r.stderr, /the hooks ask never happened/);
  }
  const deniedLayerAsk = [call('n1', 'AskUserQuestion', layerAsk('Agents: install?')), result('n1', 'PreToolUse:AskUserQuestion hook error: denied', true)];
  const nr = (n: number) => [call(`n${n + 1}`, 'AskUserQuestion', layerAsk('Agents: install?')), result(`n${n + 1}`, 'alfred-code layer-table gate: the agents table never ran - x', true)];
  // the never-ran valve is not reset by an errored ask between its denials
  assert.strictEqual(run([typed('/alfred-code:configure'), recompute, result('r1', ''), ...nr(1), ...deniedLayerAsk, ...nr(2), ...nr(3)], layerAsk('Agents: install?')).status, 0);
});

// F24 (the 2026-10-28 workspace run): the workspace plan prints its project table with a `total: <n> projects` line, and
// update's ask after it needs that line in the message, like any decision table.
const wsPlan = () => call('w1', 'Bash', { command: 'node "$TMP/repo/scripts/workspace.js" plan --root . > "$TMP/plan.txt"; grep -qE \'^workspace-plan: ([2-9]|[0-9]{2,}) \' "$TMP/plan.txt" && cat "$TMP/plan.txt"' });
const planOut = 'workspace-plan: 3 projects\nproject | scope\n. | project\napi | local\nweb | local\ntotal: 3 projects';

test('F24: the workspace plan table needs its total line pasted before update asks', () => {
  const start = [typed('/alfred-code:update'), say('Reading the workspace.')];
  assert.strictEqual(runPost([...start, wsPlan(), result('w1', 'workspace-plan: 1 projects\nproject: .')]).stdout, '', 'no table printed: nothing to prove');
  const r = runPost([...start, wsPlan(), result('w1', planOut)]);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /workspace plan table ran/);
  assert.strictEqual(runPost([...start, wsPlan(), result('w1', planOut), say('```\n' + planOut + '\n```')]).stdout, '');
});

// The user's note (2026-10-28): Claude Code shows the reason under 'hook returned blocking error', which reads as a
// break, so a printed void opens with a plain line for the user, then the table, and the line for the model comes last.
test('F27: a printed void opens with a plain line for the user, then the table, then the line for the model', () => {
  const r = runPost([...UNPASTED(), thought()]);
  const lines = r.out.reason.split('\n');
  assert.strictEqual(lines[0], "Alfred: the model's message left out the agents table, so it is printed below - your answer was not used, and the same question comes back next.");
  assert.strictEqual(printedOf(r.out.reason), ' 1  x\ntotal: 43 agents - if fewer');
  assert.match(lines[lines.length - 1], /^alfred-code layer-table gate: the agents table ran but its output is not in your message/);
});

// F27 live (the root update): update's plan call cats update-workspace.md after the plan, and the void printed all
// 8,132 chars of it. A void prints the table alone - from its header through its total line.
test('F27: a void prints the plan table alone, never the preflight lines or the reference doc after it', () => {
  const out = `version: 3.2.1 -> 3.2.1\nrelease notes: none owed\n${planOut}\n# /alfred-code:update - the workspace: the children's asks\n\nRead by step 2's call.`;
  const r = runPost([typed('/alfred-code:update'), wsPlan(), result('w1', out)]);
  assert.ok(voided(r), r.stdout);
  assert.strictEqual(printedOf(r.out.reason), 'project | scope\n. | project\napi | local\nweb | local\ntotal: 3 projects');
});

// Review (2026-10-28, Important): a table call the next-step gate denied printed no table, yet the walk back took it as
// the latest table, voided the pasted agents ask and printed the denial as 'the table'.
test('a denied or errored table call is no table: the pasted ask before it passes', () => {
  const denied = call('t2', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table skills --recs r.json' });
  const rows = [typed('/alfred-code:init'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer'), denied,
    result('t2', 'alfred-code layer-table gate: the agents ask never happened - the agents table ran, but its ask never came', true),
    say('```\n 1  x\ntotal: 43 agents - if fewer\n```')];
  assert.strictEqual(runPost(rows).stdout, '', 'the agents table is pasted; the denied skills call is not the latest table');
  const errored = [typed('/alfred-code:init'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer'), denied, result('t2', 'node: crashed', true), thought()];
  const r = runPost(errored);
  assert.ok(voided(r), 'the agents table is still unpasted');
  assert.match(r.out.reason, /the agents table ran/);
  assert.strictEqual(printedOf(r.out.reason), ' 1  x\ntotal: 43 agents - if fewer', r.out.reason);
});

test('F27: a layer table void prints through its total line, and a table with no header rule keeps its first line', () => {
  const r = runPost([typed('/alfred-code:init'), say('[step 5/12 - agents] adjust'), table('agents'), result('t1', '[step 5/12 - agents] adjust\n # | agent\n 1 | x\ntotal: 43 agents - if fewer\nunknown: agent foo'), thought()]);
  assert.ok(voided(r), r.stdout);
  assert.strictEqual(printedOf(r.out.reason), '[step 5/12 - agents] adjust\n # | agent\n 1 | x\ntotal: 43 agents - if fewer', r.out.reason);
});

// ------------------------------------------------------------------ 2026-11-10: the table printed when it is made
// The user's report on 3.9.2 (Windows, Sonnet 5.5): five of eight layer asks were voided on the first try - the model
// wrote the table in thinking only, so the user met each question before any table. The gate now prints the decision
// table at PostToolUse Bash, under the call that made it (systemMessage - on screen with the ask's dialog open, the
// render check of 2026-11-10), and tells the model it is shown. TMPDIR, TEMP and TMP are one fresh dir per call
// (Windows reads TEMP / TMP), so no two cases share the printed marker.
function runPrint(command: string, stdout: string, { env = {}, tmp = fs.mkdtempSync(path.join(TMP, 'print-')), session = 's1', response }: { env?: Env; tmp?: string; session?: string; response?: unknown } = {}) {
  const p = transcriptOf([typed('/alfred-code:init')]);
  const tool_response = response !== undefined ? response : { stdout, stderr: '' };
  const input = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'b1', session_id: session, tool_response, transcript_path: p });
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', ...inProject({ TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...env }) });
  let out = null;
  try { out = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { /* asserted below */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out, tmp };
}
const TABLE_CMD = (layer: string) => `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer} --recs r.json`;
const RULES_OUT = ' # | rule | state\n 1 | alfred-x | on\ntotal: 9 rules - 3 marked\n';

test('print: a layer table is printed for the user under its own call, and the model is told it is shown', () => {
  const r = runPrint(TABLE_CMD('rules'), RULES_OUT);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.out, `JSON on stdout: ${r.stdout}`);
  assert.match(r.out.systemMessage, /^Alfred - the rules table:\n/);
  assert.match(r.out.systemMessage, /total: 9 rules - 3 marked$/);
  assert.match(r.out.hookSpecificOutput.additionalContext, /is on the user's screen now/);
  assert.strictEqual(r.out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.strictEqual(r.out.decision, undefined, 'a print blocks nothing');
  assert.ok(fs.existsSync(path.join(r.tmp, 'alfred-layer-printed-s1-b1')), 'the printed marker is written');
});

test('print: the missing audit, the install inventory, the install audit and the workspace plan print too', () => {
  const cases: Array<[string, string, string, RegExp]> = [
    ['node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --missing', 'stack | state\nsqlite | MISSING\n', 'missing audit', /MISSING/],
    ['node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"', ' 1 | x\ntotal: 12 installed\n', 'install inventory', /total: 12 installed$/],
    ['node "$TMP/repo/scripts/audit-install.js" --root .', 'row | finding\n1 | wide grant\n2 findings\n', 'install audit', /2 findings$/],
    ['node "$TMP/repo/scripts/workspace.js" plan --root .', 'workspace: preflight\nproject | role | action\n. | root | update\ntotal: 2 projects\n', 'workspace plan table', /^Alfred - the workspace plan table:\nproject \| role/],
  ];
  for (const [cmd, stdout, name, shown] of cases) {
    const r = runPrint(cmd, stdout);
    assert.ok(r.out, `${name}: ${r.stdout}`);
    assert.ok(r.out.systemMessage.startsWith(`Alfred - the ${name}:\n`), `${name}: ${r.out.systemMessage}`);
    assert.match(r.out.systemMessage, shown, name);
  }
});

test('print: nothing for a non-table call, a table with no proof, an over-long table, a failed run or a repeat', () => {
  const big = (n: number) => `${'a'.repeat(n - '\ntotal: 9 rules'.length)}\ntotal: 9 rules`;
  const none: Array<[string, string]> = [
    ['node x.js', RULES_OUT],
    [TABLE_CMD('rules'), 'no footer here\n'],
    [TABLE_CMD('rules'), big(9001)],
    ['node "$TMP/repo/scripts/plugin-settings.js" --apply "$TMP/answers.json"', 'applied: 2\n'],
    ['node "$TMP/repo/scripts/plugin-settings.js"', 'nothing to offer\n'],
  ];
  for (const [cmd, stdout] of none) {
    const r = runPrint(cmd, stdout);
    assert.deepStrictEqual([r.status, r.stdout], [0, ''], `${cmd}: ${r.stdout}`);
  }
  assert.ok(runPrint(TABLE_CMD('rules'), big(9000)).out, 'a 9,000-character table prints');
  const failed = runPrint(TABLE_CMD('rules'), '', { response: { is_error: true, stdout: RULES_OUT } });
  assert.deepStrictEqual([failed.status, failed.stdout], [0, ''], 'a failed run prints nothing');
  const first = runPrint(TABLE_CMD('rules'), RULES_OUT);
  assert.ok(first.out, 'the first run prints');
  const again = runPrint(TABLE_CMD('rules'), RULES_OUT, { tmp: first.tmp });
  assert.deepStrictEqual([again.status, again.stdout], [0, ''], 'the same session and id print once');
  const other = runPrint(TABLE_CMD('rules'), RULES_OUT, { tmp: first.tmp, session: 's2' });
  assert.ok(other.out, 'the same id in another session prints');
  const off = runPrint(TABLE_CMD('rules'), RULES_OUT, { env: { ALFRED_CODE_HOOKS_OFF: 'guard-layer-table:print' } });
  assert.deepStrictEqual([off.status, off.stdout], [0, ''], 'guard-layer-table:print switches the print off');
});

test('print: CRLF output and a string tool_response print; an empty response prints nothing', () => {
  const crlf = runPrint(TABLE_CMD('rules'), RULES_OUT.replace(/\n/g, '\r\n'));
  assert.ok(crlf.out, crlf.stdout);
  assert.ok(!crlf.out.systemMessage.includes('\r'), 'line ends normalised');
  assert.match(crlf.out.systemMessage, /total: 9 rules - 3 marked$/);
  const str = runPrint(TABLE_CMD('rules'), '', { response: RULES_OUT });
  assert.ok(str.out, str.stdout);
  const empty = runPrint(TABLE_CMD('rules'), '', { response: {} });
  assert.deepStrictEqual([empty.status, empty.stdout], [0, ''], 'tool_response {} prints nothing');
});

test('print: a PostToolUse Bash payload never runs the next-step judge', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'), say('Next I\'ll decide which to keep.')];
  const p = transcriptOf(rows);
  assert.strictEqual(runBash(rows, EMIT).status, 'ask', 'the PreToolUse judge denies this step');
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: EMIT }, tool_use_id: 'b9', session_id: 's1', tool_response: { stdout: '', stderr: '' }, transcript_path: p }), encoding: 'utf8', ...inProject() });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', ''], 'PostToolUse leaves the judge alone');
});

// 2026-11-10: a table the gate printed under its own call was on screen, so its ask is never voided for a missing
// paste; a print's answer is measured (an option label, or Other text - a rejected ask fires no PostToolUse hook,
// measured on Claude Code 2.1.321, so it records nothing).
function runAnswered(rows: Row[], { tmp = fs.mkdtempSync(path.join(TMP, 'ans-')), session = 's1', response = ANS, input = ask, cwd }: { tmp?: string; session?: string; response?: AskResponse; input?: AskInput; cwd?: string } = {}) {
  const p = transcriptOf([...rows, call('a9', 'AskUserQuestion', input)]);
  const where = cwd ? { cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, TMPDIR: tmp, TEMP: tmp, TMP: tmp } } : inProject({ TMPDIR: tmp, TEMP: tmp, TMP: tmp });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: input,
    tool_use_id: 'a9', session_id: session, tool_response: response, transcript_path: p }), encoding: 'utf8', ...where });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}
const printedIn = (tmp: string, session: string, id: string) => fs.writeFileSync(path.join(tmp, `alfred-layer-printed-${session}-${id}`), '');

test('printed: an ask after a table the gate printed is never voided; the same table unprinted still is', () => {
  const tmp = fs.mkdtempSync(path.join(TMP, 'ans-'));
  printedIn(tmp, 's1', 't1');
  const shown = runAnswered(UNPASTED(), { tmp });
  assert.ok(!voided(shown), shown.stdout);
  assert.ok(voided(runAnswered(UNPASTED())), 'no printed marker: the void as before');
  assert.ok(voided(runAnswered(UNPASTED(), { tmp, session: 's2' })), 'the marker is per session');
});

test('printed: a banner gap beside an unprinted table voids with the gap note in its context', () => {
  const rows = [typed('/alfred-code:init'), b(1, 10), b(3, 10), table('agents'), result('t1', ' 1  x\ntotal: 43 agents')];
  const r = runAnswered(rows);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /the agents table ran but its output is not in your message/);
  assert.match(r.out.hookSpecificOutput.additionalContext, /step 2 of 10 printed no banner/);
});

test('printed: the answer to a printed table writes one probe row - an option label, or Other text', () => {
  const proj = fs.mkdtempSync(path.join(TMP, 'probe-'));
  fs.mkdirSync(path.join(proj, '.claude'));
  fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.9.2\n');
  const tmp = fs.mkdtempSync(path.join(TMP, 'ans-'));
  for (const s of ['pa', 'pb']) printedIn(tmp, s, 't1');
  runAnswered(UNPASTED(), { tmp, session: 'pa', cwd: proj });
  runAnswered(UNPASTED(), { tmp, session: 'pa', cwd: proj });
  runAnswered(UNPASTED(), { tmp, session: 'pb', cwd: proj, response: { ...ANS, answers: { 'Keep as shown?': 'which rows are new?' } } });
  const rows = (s: string) => fs.readFileSync(path.join(proj, '.alfred', 'statistics', 'hook-blocks', `${s}.jsonl`), 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l)).filter((x) => x.mode === 'probe' && x.kind === 'layer-table-print-answer');
  assert.deepStrictEqual(rows('pa').map((x) => [x.detail.id, x.detail.answer]), [['a9', 'label']], 'a label answer, written once');
  assert.deepStrictEqual(rows('pb').map((x) => [x.detail.id, x.detail.answer]), [['a9', 'other']], 'an Other answer');
});

// The block row names the call and says `ask` only for a prompt: the stop contract reads a No on it as a refusal (limit H), and a
// deny - nobody to answer - says `deny` (guard prompt classes, 2026-12-03: every block row carries its decision, class and run).
test('the block row carries the call id, and `decision: ask` only where the gate asked', () => {
  const rowsFor = (extra: Row) => {
    const proj = fs.mkdtempSync(path.join(TMP, 'rows-ask-'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.19.2\n');
    const p = transcriptOf([typed('/alfred-code:configure'), recompute, result('r1', ''), say('[step 4/13 - agents]'), call('a9', 'AskUserQuestion', layerAsk('Agents: install the marked rows?'))]);
    spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'lt', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: layerAsk('Agents: install the marked rows?'), tool_use_id: 'a9', transcript_path: p, ...extra }),
      encoding: 'utf8', cwd: proj, env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
    return fs.readFileSync(path.join(proj, '.alfred', 'statistics', 'hook-blocks', 'lt.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  };
  assert.deepStrictEqual(rowsFor({}).map((r) => [r.tool_use_id, r.decision, r.detail.branch]), [['a9', 'ask', 'agents table']], 'the never-ran ask');
  assert.deepStrictEqual(rowsFor({ permission_mode: 'dontAsk' }).map((r) => [r.tool_use_id, r.decision]), [['a9', 'deny']], 'a deny names the call and says deny, never ask');
});
