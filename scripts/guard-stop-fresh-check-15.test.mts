// guard-stop-fresh suite, part 'check-15' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { TMP, runIn, transcript, type Row, type Env, type Result, type Option, type Question } from './guard-stop-fresh-fixture.mts';

type Updated = { questions: [Question, ...Question[]] };
type C15Opts = { rows?: Row[]; setup?: (root: string, sid: string) => void; env?: Env; payload?: Row };
// Check 15 (spec 2026-10-28 section 4): a fresh-session HAND-OFF where a fresh session does not pay back is dropped from the
// ask in place, and a question the drop would leave with one option is refused once, naming that option. Fixtures:
// claude-opus-5-5, a 1h split, F 79k - at 100k a fresh session pays back only after ~449 messages, at 250k in ~23.
const C15_F = 79000;
const c15Rows = (ctx: number) => [{ type: 'assistant', message: { id: 'f', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'first' }],
  usage: { cache_creation_input_tokens: C15_F, cache_creation: { ephemeral_1h_input_tokens: C15_F, ephemeral_5m_input_tokens: 0 } } } },
  ...(ctx != null ? [{ type: 'assistant', message: { id: 'n', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }], usage: ctx ? { cache_read_input_tokens: ctx } : { input_tokens: 0 } } }] : [])];
function c15(name: string, ctx: number, questions: Row[], opts: C15Opts = {}) {
  const root = fs.mkdtempSync(path.join(TMP, `c15-${name}-`));
  const log = fs.mkdtempSync(path.join(TMP, `c15log-${name}-`));
  const sid = `c15-${name}`;
  const tp = transcript(sid, opts.rows || c15Rows(ctx));
  if (opts.setup) opts.setup(root, sid);
  const env = { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: log, CLAUDE_PROJECT_DIR: root, ...(opts.env || {}) };
  const send = () => runIn('guard-stop-contract.js', { tool_name: 'AskUserQuestion', hook_event_name: 'PreToolUse', session_id: sid, cwd: root,
    transcript_path: tp, tool_input: { questions }, ...(opts.payload || {}) }, { env });
  const r = send();
  const upd = (() => { try { return JSON.parse(r.stdout).hookSpecificOutput.updatedInput || null; } catch { return null; } })();
  const rows = () => { try { return fs.readFileSync(path.join(root, '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
  return { r, upd, rows, log, send };
}
const labelsOf = (upd: Updated) => upd.questions[0].options.map((o) => o.label);
// The hand-off listed last behind a marked first option, so no other check of the ask has a reason to touch it.
const opts3last = (fresh: string) => [{ question: 'The cycle is done. What next?', options: [{ label: 'Start it here (Recommended)', description: 'x' }, { label: 'Leave it for later', description: 'y' }, { label: fresh, description: 'z' }] }];
const opts3 = (fresh: string): [Question] => [{ question: 'The cycle is done. What next?', options: [{ label: fresh, description: 'x' }, { label: 'Start it here', description: 'y' }, { label: 'Leave it for later', description: 'z' }] }];
test('check 15: a three-option ask at 100k goes out without its hand-off', () => {
  const { r, upd, rows, log } = c15('three', 100000, opts3('Start it in a fresh session (Recommended)'));
  assert.equal(r.status, 0, r.stderr);
  assert.deepStrictEqual(labelsOf(upd), ['Start it here (Recommended)', 'Leave it for later'], 'dropped in place, the mark moved to the first option left');
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /would pay back only after about 449 messages, past the 30-message window/, 'the model is told why');
  assert.deepStrictEqual(fs.readdirSync(log).filter((f) => /^guard-stop-askvoice-.*\.denied$/.test(f)), [], 'no deny marker spent');
  assert.equal(rows().filter((x) => x.kind === 'fresh-verdict' && x.detail.route === 'fresh-ask').length, 1, 'one fresh-ask verdict row');
});
test('check 15: a two-option fresh-or-here ask at 100k is refused once, naming the option left', () => {
  const loop = c15('loop', 100000, [{ question: 'Round 2 is done. Go on?', options: [{ label: 'Continue here (Recommended)', description: 'x' },
    { label: 'Continue in a fresh session from the loops folder', description: 'y' }] }]);
  assert.equal(loop.r.status, 'ask', 'refused');
  assert.match(loop.r.stderr, /This session carries ~100k tokens per message; with the cache warm \(1h TTL\) a turn re-reads it at 0\.05x\. A fresh session restarts at ~79k, written new at 2x, and would pay back only after about 449 messages, past the 30-message window\./);
  assert.match(loop.r.stderr, /take that option - 'Continue here \(Recommended\)' - and drop the question/);
  assert.doesNotMatch(loop.r.stderr, /Re-send the ask/, 'nothing is left to re-send');
  assert.equal(loop.send().status, 0, 'the same ask re-sent passes');
  const diag = c15('diag', 100000, [{ question: 'Findings written. Next?', options: [{ label: 'Stop here (Recommended)', description: 'x' },
    { label: 'Resume in a fresh session', description: 'y' }] }]);
  assert.equal(diag.r.status, 'ask');
  assert.match(diag.r.stderr, /take that option - 'Stop here \(Recommended\)' - and drop the question/);
});
// the final review (2026-10-29): a label that only mentions a session is the user's own work, a question of hand-offs
// alone is left as written, and a question left with one option leaves the re-send
test('check 15: an option that only mentions a session is never dropped or refused', () => {
  for (const [id, opts] of [['expiry', ['Build the new session expiry check (Recommended)', 'Leave it for later']],
    ['bug', ['Continue fixing the fresh session bug (Recommended)', 'Write the tests first', 'Stop here']]] satisfies [string, string[]][]) {
    const { r, upd } = c15(id, 100000, [{ question: 'What next?', options: opts.map((label) => ({ label, description: 'x' })) }]);
    assert.equal(r.status, 0, `${id}: ${r.stderr}`);
    assert.equal(upd, null, `${id}: untouched`);
  }
});
test('check 15: a question whose every option is a hand-off is left as written', () => {
  const { r, upd, rows, log } = c15('allfresh', 100000, [{ question: 'Where next?', options: [{ label: 'Resume in a fresh session (Recommended)', description: 'x' },
    { label: 'Start the loop in a new session', description: 'y' }] }]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(upd, null, 'nothing dropped');
  assert.deepStrictEqual(fs.readdirSync(log).filter((f) => /\.denied$/.test(f)), [], 'no deny marker spent');
  assert.equal(rows().filter((x) => x.kind === 'fresh-verdict' && x.detail.route === 'fresh-ask').length, 0, 'no fresh-ask row');
});
test('check 15: the re-send carries only the questions still worth asking', () => {
  const { r } = c15('two-q', 100000, [{ question: 'Round 2 is done. Go on?', options: [{ label: 'Continue here (Recommended)', description: 'x' },
    { label: 'Resume in a fresh session', description: 'y' }] }, { question: 'Which file first?', options: [{ label: 'a.js (Recommended)', description: 'x' }, { label: 'b.js', description: 'y' }] }]);
  assert.equal(r.status, 'ask', 'refused');
  assert.match(r.stderr, /take that option - 'Continue here \(Recommended\)' - and drop the question/);
  const sent = JSON.parse(r.stderr.split('changed:\n')[1] ?? '');
  assert.deepStrictEqual(sent.map((q: Question) => q.question), ['Which file first?'], 'the lone question is not re-sent');
});
test('check 15: at 250k the ask goes out as written', () => {
  const { r, upd } = c15('pays', 250000, [{ question: 'The cycle is done. What next?', options: [{ label: 'Start it here (Recommended)', description: 'x' },
    { label: 'Leave it for later', description: 'y' }, { label: 'Start it in a fresh session', description: '~250k per message here, ~79k fresh' }] }]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(upd, null, 'no change, the hand-off still unmarked');
});
test('check 15: setting and audit options are not hand-offs', () => {
  for (const label of ['Offer a fresh session (Recommended)', 'Hand off to a fresh session']) {
    const options: Option[] = /Recommended/.test(label) ? [{ label, description: 'x' }, { label: 'Keep it as it is', description: 'y' }]
      : [{ label: 'Keep it as it is (Recommended)', description: 'y' }, { label, description: 'x' }];
    const qs: [Question] = [{ question: 'Which default?', options }];
    for (const ctx of [100000, 250000]) {
      const { r, upd } = c15(`setting-${ctx}-${label.length}`, ctx, qs);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(upd, null, `${label} at ${ctx}: untouched, no numbers line`);
    }
  }
});
test('isFreshHandoff: every template label matches', () => {
  for (const label of ['Resume in a fresh session', 'Resume the next phase in a fresh session', 'Start it in a fresh session', 'Start AUTO in a fresh session',
    'Continue in a fresh session from the loops folder', 'Continue the build in a fresh session', 'Build it in a fresh session: /task-solve docs/work/findings/2026-10-28.v2.md',
    'Start the loop in a new session', 'Continue in a new chat', 'Continue in fresh session', 'Start it in a fresh session: /clear, then /loop-code-quality',
    'Resume from docs/superpowers/sdd/2026-10-24-no-mcp-stack/plan.md in a fresh session']) {
    const { r, upd } = c15(`label-${label.length}`, 100000, opts3last(label));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(upd && !labelsOf(upd).includes(label), `${label} is a hand-off - dropped`);
  }
  for (const label of ['Offer a fresh session', 'Hand off to a fresh session', 'Move to a new session', 'Build the new session expiry check',
    'Continue fixing the fresh session bug', 'Continue here - no new session needed', 'Continue here, not in a new session']) {
    const { r, upd } = c15(`nolabel-${label.length}`, 100000, opts3last(label));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!upd || labelsOf(upd).includes(label), `${label} is no hand-off - kept`);
  }
});
test('check 15: it leaves the ask alone', () => {
  const q = opts3('Start it in a fresh session (Recommended)');
  const kept = (c: { r: Result; upd: Updated | null }, why: string, sent = q) => {
    assert.equal(c.r.status, 0, `${why}: ${c.r.stderr}`);
    assert.ok(!c.upd || JSON.stringify(c.upd.questions[0].options.map((o) => o.label)) === JSON.stringify(sent[0].options.map((o) => o.label)), `${why}: options unchanged`);
  };
  kept(c15('off', 100000, q, { env: { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:fresh-ask' } }), 'the part switched off');
  // audit 2026-10-30 HK-03: the stamp the start hook writes records the transcript's size, and the typed row turning
  // auto-run on sits there (hook-prelude.mts autoStampVerified)
  const typedOn = { type: 'user', message: { role: 'user', content: '<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } };
  kept(c15('auto', 100000, q, { rows: [typedOn, ...c15Rows(100000)], setup: (root: string, sid: string) => {
    const dir = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'APPROVAL'), `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
  } }), 'a live auto-run stamp of this session');
  kept(c15('unattended', 100000, q, { env: { ALFRED_CODE_UNATTENDED: '1' } }), 'nobody at the terminal');
  kept(c15('seat', 100000, q, { payload: { agent_id: 'seat-1' } }), 'a seat');
  kept(c15('ctx0', 0, q), 'ctx 0');
  kept(c15('norow', 0, q, { rows: [{ type: 'user', message: { role: 'user', content: 'go' } }] }), 'no assistant row');
  const multi: [Question] = [{ ...q[0], multiSelect: true, options: q[0].options.map((o) => ({ ...o, label: o.label.replace(' (Recommended)', '') })) }];
  kept(c15('multi', 100000, multi), 'multi-select', multi);
  kept(c15('asked', 100000, q, { rows: [{ type: 'user', message: { role: 'user', content: 'should I start a fresh session?' } }, ...c15Rows(100000)] }), 'the user asked about a fresh session');
  for (const [id, said] of [['conv', 'move this to a new conversation'], ['ctx', 'clear the context and go on'], ['over', 'start over from the plan file']])
    kept(c15(`asked-${id}`, 100000, q, { rows: [{ type: 'user', message: { role: 'user', content: said } }, ...c15Rows(100000)] }), `the user asked: '${said}'`);
});
