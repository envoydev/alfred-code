// layer-table-gate-layer-ask.test.mts - the footer and valve of a layer ask, a layer ask whose table never ran, configure step 1 and
// the banner gaps.
import test from 'node:test';
import assert from 'node:assert';
import { blockText, askText } from '../scripts/hook-test-env.mts';
import { ANS, afterLead, answered, asRun, ask, b, call, denied, layerAsk, own, recompute, result, run, runPost, say, table, typed, voided, type Verdicted } from './layer-table-gate-fixture.mts';

// The ask's own message (its text rows and the AskUserQuestion tool_use, one message.id) is on disk by PostToolUse, so a
// paste in it counts there.
const footer = '```\n 1  x\ntotal: 20 rules\n```';
const base = () => [typed('/alfred-code:init'), table('rules'), result('t1', ' 1  x\ntotal: 20 rules')];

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
