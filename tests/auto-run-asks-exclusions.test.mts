// The stop hook reads the newest turn with the commit gate's own reader: a turn that consents and names a path to leave out
// covers an auto-run's commit ask, and one with no consent parks it. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { q, typedRow, typedAgo, send, decision, reason, kinds, live, assertParked, COVERED } from './auto-run-asks-fixture.mts';

const ask = () => [q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])];
const prompt = (consent: string) => `Task: fix the form.\n${consent}\n- Do not commit .alfred/. No AI attribution in commits or PR text.`;

test('a prompt that consents and excludes a path covers the commit ask', () => {
  const p = live('x1');
  const r = send(p, 'x1', ask(), typedAgo([typedRow(prompt('- Commit each project with the commit checkpoint.'))]));
  assert.strictEqual(decision(r), 'deny', r.stdout);
  assert.strictEqual(reason(r), COVERED);
  assert.strictEqual(kinds(p, 'x1', 'auto-ask-parked').length, 0);
});

test('the same prompt with no consent parks the commit ask', () => {
  const p = live('x2');
  const r = send(p, 'x2', ask(), typedAgo([typedRow(prompt('- Keep the change small.'))]));
  assertParked(p, 'x2', r, /a commit or push consent - it needs the user's own word/);
});

// The stop hook reads the newest turn as the gate does: by block type, and a row past the row limit is unread.
test("a typed 'tool_result' row is the stop hook's newest turn", () => {
  const p = live('x3');
  assertParked(p, 'x3', send(p, 'x3', ask(), typedAgo([typedRow('commit it'), typedRow('tool_result')])), /a commit or push consent/);
});

const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(300 * 1024) } };
const content = (blocks: unknown[]) => ({ ...typedRow(''), message: { role: 'user', content: blocks } });

test("'commit it' beside a long pasted picture covers the commit ask", () => {
  const p = live('x4');
  const r = send(p, 'x4', ask(), typedAgo([content([image, { type: 'text', text: 'commit it' }])]));
  assert.strictEqual(reason(r), COVERED, r.stdout);
});

test('a picture with no text is read as the gate reads it: one is no turn, two are a turn with no words', () => {
  const one = live('x5');
  assert.strictEqual(reason(send(one, 'x5', ask(), typedAgo([typedRow('commit it'), content([image])]))), COVERED);
  const two = live('x6');
  assertParked(two, 'x6', send(two, 'x6', ask(), typedAgo([typedRow('commit it'), content([image, image])])), /a commit or push consent/);
});
