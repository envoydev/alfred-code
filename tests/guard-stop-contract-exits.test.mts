// The stop contract's two exits that a fail-open catch could swallow: the prelude's stand-down (exit 0) and the scoring
// backstop's hold (exit 2). A runner whose process.exit throws - inProcess (hook-inprocess.mts), through
// shell-guards-runner.mts runGuard - reaches the catch, so each exit stays outside its try. Each case runs the hook in
// this process and spawned, and the two answers agree.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { inProcess, spawned } from '../scripts/hook-inprocess.mts';
import { autoStamp, marker, openRun, transcript as fixtureTranscript } from './auto-run-fixture.mts';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const HOOK = 'guard-stop-contract.js';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-exits-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
const ROOT = fs.mkdtempSync(path.join(TMP, 'root-'));
process.env.CLAUDE_PROJECT_DIR = ROOT;
// Each run gets its own log dir, so the Stop chain marker one run writes never decides the other's answer.
const envWith = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ...process.env, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...extra });

test('a hook switched off exits 0 in-process as it does spawned', async () => {
  const payload = { hook_event_name: 'Stop', session_id: 'off-1', last_assistant_message: 'The parser is fixed. Should I also refactor the lexer, or leave it for now?' };
  // switched on, the same close is held: the pass below is the stand-down's
  assert.strictEqual(spawned(HOOK, payload, { env: envWith() }).status, 2);
  const off = { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract' };
  const spawn = spawned(HOOK, payload, { env: envWith(off) });
  assert.deepStrictEqual(spawn, { status: 0, stdout: '', stderr: '' });
  assert.deepStrictEqual(await inProcess(HOOK, payload, { env: envWith(off) }), spawn);
});

test('the scoring backstop holds with exit 2 in-process as it does spawned', async () => {
  fs.mkdirSync(path.join(ROOT, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\ndescription: x\n---\n');
  // A draft written to this session's scoring folder and a close with no Scored: line: the backstop owes the grade.
  const stop = (sessionId: string) => {
    const draft = path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring', sessionId, 'x', 'ab12cd34.draft.md');
    const rows = [{ type: 'user', message: { role: 'user', content: 'go' } },
      { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: draft, content: 'd' } }] } },
      { type: 'assistant', message: { id: 'c1', content: [{ type: 'text', text: 'done' }] } }];
    const transcript = path.join(TMP, `${sessionId}.jsonl`);
    fs.writeFileSync(transcript, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return { hook_event_name: 'Stop', session_id: sessionId, transcript_path: transcript, last_assistant_message: 'done' };
  };
  const scoring = { ALFRED_CODE_SCORING: '1' };
  const spawn = spawned(HOOK, stop('hold-spawned'), { env: envWith(scoring), cwd: ROOT });
  assert.strictEqual(spawn.status, 2);
  assert.match(spawn.stderr, /^Stop: this request owes a grade/);
  const inproc = await inProcess(HOOK, stop('hold-inprocess'), { env: envWith(scoring), cwd: ROOT });
  assert.strictEqual(inproc.status, 2);
  assert.match(inproc.stderr, /^Stop: this request owes a grade/);
  assert.match(inproc.stderr, /Send your whole last answer again with this fixed, as the last text of this turn/, 'the grade line must not stand alone as the answer');
});

// W2.6: a Stop that owes a grade under a live auto-run run held twice, once for the grade and once for the open run. One Stop
// carries both asks now, and counts one hold against the auto-continue cap.
const OWES = /^Stop: this request owes a grade/;
const OPEN = /auto-run is on and its run is not closed/;
function owedRun(sessionId: string) {
  const root = fs.mkdtempSync(path.join(TMP, 'joint-'));
  fs.mkdirSync(path.join(root, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\ndescription: x\n---\n');
  const approvals = path.join(root, '.alfred', 'state', 'approvals');
  fs.mkdirSync(approvals, { recursive: true });
  const proj = { root, gate: path.join(approvals, 'APPROVAL') };
  autoStamp(proj, sessionId, `at: ${new Date().toISOString()}\n`);
  openRun(proj, sessionId);
  const draft = path.join(root, '.alfred', 'state', 'sessions', 'scoring', sessionId, 'x', 'ab12cd34.draft.md');
  const transcript = fixtureTranscript(TMP, [
    { type: 'assistant', message: { id: `w-${sessionId}`, content: [{ type: 'tool_use', id: `t-${sessionId}`, name: 'Write', input: { file_path: draft, content: 'd' } }] } }]);
  const log = fs.mkdtempSync(path.join(TMP, 'log-'));
  const env = envWith({ CLAUDE_PROJECT_DIR: root, ALFRED_CODE_HOOK_LOG_DIR: log, ALFRED_CODE_SCORING: '1' });
  const stop = (message: string, extra: Record<string, unknown> = {}) => spawned(HOOK,
    { hook_event_name: 'Stop', session_id: sessionId, cwd: root, transcript_path: transcript, last_assistant_message: message, ...extra }, { env, cwd: root });
  const counter = () => {
    const f = fs.readdirSync(log).find((n) => /\.auto$/.test(n));
    return f ? { file: path.join(log, f), count: (JSON.parse(fs.readFileSync(path.join(log, f), 'utf8')) as { count: number }).count } : null;
  };
  return { proj, stop, counter, log, transcript };
}
const MID = 'Stage 2 of 4 is done; stage 3 starts next.';

test("W2.6: one Stop's reason names the scoring hold and the run-not-closed ask", () => {
  const r = owedRun('joint-1');
  const held = r.stop(MID);
  assert.strictEqual(held.status, 2);
  assert.match(held.stderr, OWES);
  assert.match(held.stderr, OPEN);
  assert.ok(held.stderr.indexOf('owes a grade') < held.stderr.indexOf('run is not closed'), 'the grade comes first');
  assert.equal(held.stderr.split('Send your whole last answer again with this fixed').length - 1, 1, 'two asks, one request for the answer');
  // each hold of its own is unchanged: no live run marker, the grade alone; no live stamp, the grade alone
  const bare = owedRun('joint-1b');
  fs.rmSync(marker(bare.proj, 'joint-1b'));
  const alone = bare.stop(MID);
  assert.strictEqual(alone.status, 2);
  assert.match(alone.stderr, OWES);
  assert.doesNotMatch(alone.stderr, OPEN);
  assert.strictEqual(bare.counter(), null, 'no run hold counted');
  // a run waiting on its own seat is no idle run: the grade alone, and nothing counted
  const wait = owedRun('joint-1c');
  const waiting = wait.stop(MID, { background_tasks: [{ id: 't1', type: 'subagent', status: 'running', description: 'builder', agent_type: 'implementer' }] });
  assert.strictEqual(waiting.status, 2);
  assert.match(waiting.stderr, OWES);
  assert.doesNotMatch(waiting.stderr, OPEN);
  assert.strictEqual(wait.counter(), null);
});

test('W2.6: a stop typed since the run marker leaves the grade alone, with a message typed after it', () => {
  const r = owedRun('joint-stop');
  const at = new Date(Date.now() + 2000).toISOString();
  const rows = fs.readFileSync(r.transcript, 'utf8').trim().split('\n');
  // the stop before the draft's Write, so the request still owes its grade; the queued message after it starts no turn
  rows.splice(-1, 0, JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content: 'stop auto run' } }));
  rows.push(JSON.stringify({ type: 'attachment', timestamp: at, attachment: { type: 'queued_command', prompt: 'thanks', origin: { kind: 'human' } } }));
  fs.writeFileSync(r.transcript, rows.join('\n') + '\n');
  const held = r.stop(MID);
  assert.strictEqual(held.status, 2);
  assert.match(held.stderr, OWES);
  assert.doesNotMatch(held.stderr, OPEN);
});

test('W2.6: the next Stop after a full close passes', () => {
  const r = owedRun('joint-2');
  assert.strictEqual(r.stop(MID).status, 2);
  const closed = r.stop('Done: stage 4 of 4.\nLeft for you: none');
  assert.deepStrictEqual({ status: closed.status, stderr: closed.stderr }, { status: 0, stderr: '' });
  assert.ok(!fs.existsSync(marker(r.proj, 'joint-2')), 'the close removed the run marker');
});

test('W2.6: the joint hold counts once against AUTO_CONTINUE_CAP', () => {
  const r = owedRun('joint-3');
  assert.strictEqual(r.stop(MID).status, 2);
  assert.strictEqual(r.counter()?.count, 1, 'one hold for both asks');
  // the grade is held once per request: the next Stop is the run's own hold and counts one more
  const second = r.stop(MID);
  assert.strictEqual(second.status, 2);
  assert.doesNotMatch(second.stderr, OWES);
  assert.match(second.stderr, OPEN);
  assert.strictEqual(r.counter()?.count, 2);
  // at the cap the run's hold passes, so the joint Stop keeps the grade alone, with the one cap row of the run's own hold
  const capped = owedRun('joint-4');
  assert.strictEqual(capped.stop(MID).status, 2);
  const f = capped.counter();
  assert.ok(f);
  fs.writeFileSync(f.file, JSON.stringify({ ...JSON.parse(fs.readFileSync(f.file, 'utf8')), count: 49 }));
  const held = fs.readdirSync(path.join(capped.proj.root, '.alfred', 'state', 'sessions')).find((n) => n.startsWith('SCORING-HELD-'));
  assert.ok(held, 'the grade was held once');
  fs.rmSync(path.join(capped.proj.root, '.alfred', 'state', 'sessions', held));
  const atCap = capped.stop(MID);
  assert.strictEqual(atCap.status, 2);
  assert.match(atCap.stderr, OWES);
  assert.doesNotMatch(atCap.stderr, OPEN);
  assert.strictEqual(capped.counter()?.count, 50);
  const capRows = fs.readFileSync(path.join(capped.proj.root, '.alfred', 'statistics', 'hook-blocks', 'joint-4.jsonl'), 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l) as { kind?: string }).filter((x) => x.kind === 'auto-continue-cap');
  assert.strictEqual(capRows.length, 1, 'one auto-continue-cap row');
});
