// analyze-usage-corrections.test.mts - the scorecard's green claims, corrections, dispatch overhead and answer budget.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { SCRIPT, endTurn, line, run, scAsst, scBash, scHuman, scT, tmp, toolRes, usage, writeFixture } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

test('scorecard: a green claim with no check in its turn is listed, a checked or negated one is not; long answers and correction streaks count as the hook would', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  let body = '';
  body += scHuman(scT(0), 'do it');
  body += endTurn('m1', scT(1), 'Done. All tests pass now.');                       // no check this turn: UNVERIFIED
  body += scHuman(scT(2), 'ok');
  body += scAsst('m2', scT(3), usage(1, 0, 100, 5), [scBash('c1', 'npm test')]) + toolRes(scT(4), 'c1', '12 passed');
  body += endTurn('m3', scT(5), 'Tests pass, 12/12.');                              // the turn ran the check
  body += scHuman(scT(6), 'and?');
  body += endTurn('m4', scT(7), 'The tests do not pass yet - two failures remain.'); // negated: not a claim
  body += scHuman(scT(8), 'more');
  body += endTurn('m5', scT(9), 'word '.repeat(420));                              // 2,099 chars of prose: LONG
  // a correction streak: three short turns, each after a 1,500+ char answer
  for (let i = 0; i < 4; i++) {
    body += endTurn(`L${i}`, scT(10 + 2 * i), 'prose '.repeat(280));
    body += scHuman(scT(11 + 2 * i), 'no, shorter');
  }
  fs.writeFileSync(file, body);
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.greenClaims, 2);
  assert.deepStrictEqual(e.unverifiedGreenClaims, [scT(1)]);
  assert.strictEqual(e.longAnswers, 1, 'the 2,099-char answer; the four 1,680-char streak answers sit under the 1,800 cap');
  assert.strictEqual(e.overBudget, 5, 'over the rule\'s 900-char budget: the 2,099-char answer and the four 1,680-char ones');
  assert.strictEqual(e.correctionTurns, 4, 'every short turn after a merged 1,500+ char answer');
  assert.strictEqual(e.longAnswered, 4);
  assert.strictEqual(e.finalAnswers, 8);
  assert.deepStrictEqual(e.correctionStreaks, [scT(15)], 'recorded once, at the third short turn, not again at the fourth');
  fs.rmSync(dir, { recursive: true, force: true });
});

// The single-turn test is communication-reminder.js's own (the pinned copy): a short turn that follows an
// answer of ANY length and carries a correction marker. A status question after a long answer is no
// correction any more; a correction after a short answer now counts.
test('scorecard: corrections are the hook\'s marker test, not a short turn after a long answer', () => {
  const dir = tmp();
  let a = scHuman(scT(0), 'write it') + endTurn('a1', scT(1), 'prose '.repeat(280)) + scHuman(scT(2), 'how much time is left?');
  a += endTurn('a2', scT(3), 'About ten minutes.') + scHuman(scT(4), 'I meant the CI pipeline');
  a += endTurn('a3', scT(5), 'Switched to the CI pipeline.') + scHuman(scT(6), 'Are you still running?') + endTurn('a4', scT(7), 'No.');
  const fa = path.join(dir, 'a.jsonl');
  fs.writeFileSync(fa, a);
  const ea = run([fa]).main.efficiency;
  assert.strictEqual(ea.correctionTurns, 1, 'the streak view still counts the short turn after the long answer');
  assert.strictEqual(ea.correctionsSaved, 0);
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(4)], 'only the marked turn is a correction');
  fs.rmSync(dir, { recursive: true, force: true });
});

// Audit 2026-10-11 SD14, session 5e550021: the pinned copy carries the owner's wh-clause lookbehind, so the saved share
// and the hook's probe rate judge a request like 'check how it should be wired' the same way - no correction.
test('scorecard: a weak "it should" inside a wh-clause is no correction; standing alone it still is', () => {
  const dir = tmp();
  const prompts = ['check how it should be wired', 'find out which branch this should go to', 'it should be the staging branch', 'Check the log. It should be empty'];
  let a = scHuman(scT(0), 'start') + endTurn('a0', scT(1), 'Ready.');
  prompts.forEach((p, i) => { a += scHuman(scT(2 + 2 * i), p) + endTurn(`a${i + 1}`, scT(3 + 2 * i), 'Done.'); });
  const fa = path.join(dir, 'a.jsonl');
  fs.writeFileSync(fa, a);
  const ea = run([fa]).main.efficiency;
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(6), scT(8)], 'only the two standing-alone markers');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: a correction is saved when a memory store follows within three replies, and unsaved otherwise', () => {
  const dir = tmp();
  const store = (id: string, ts: string, name = 'mcp__plugin_alfred-memory_alfred-memory__memory_store') => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'tool_use', id: `t${id}`, name, input: { content: 'a lesson' } }]) + toolRes(ts, `t${id}`, 'stored'); // mcp-fixture
  const long = 'prose '.repeat(280);
  // Transcript A, hand-counted: correction 1 saved in the first reply; correction 2 saved in the
  // THIRD reply (still inside the window); correction 3 never saved over three replies.
  let a = scHuman(scT(0), 'write it') + endTurn('a1', scT(1), long) + scHuman(scT(2), 'no, shorter');
  a += store('a2', scT(3)) + endTurn('a3', scT(4), 'Saved, shorter now.');
  a += scHuman(scT(5), 'next') + endTurn('a4', scT(6), long) + scHuman(scT(7), 'wrong again');
  a += endTurn('a5', scT(8), 'Fixed.') + scHuman(scT(9), 'hm') + endTurn('a6', scT(10), 'Yes.') + scHuman(scT(11), 'ok');
  a += store('a7', scT(12)) + endTurn('a8', scT(13), 'Noted.');
  a += scHuman(scT(14), 'more') + endTurn('a9', scT(15), long) + scHuman(scT(16), 'no');
  a += endTurn('a10', scT(17), 'Right.') + scHuman(scT(18), 'x') + endTurn('a11', scT(19), 'Sure.') + scHuman(scT(20), 'y') + endTurn('a12', scT(21), 'Fine.');
  a += scHuman(scT(22), 'z') + store('a13', scT(23)) + endTurn('a14', scT(24), 'Late save.');
  // Transcript B: a save through the registration route's bare name counts (joined here, so the
  // shipped-name sweep of lint check 54 never reads it as a tool this repo ships); a correction the
  // session ended on, with no reply saving it, is unsaved.
  const bareStore = ['mcp', 'memory', 'memory_store'].join('__');
  let b = scHuman(scT(30), 'go') + endTurn('b1', scT(31), long) + scHuman(scT(32), 'not that');
  b += store('b2', scT(33), bareStore) + endTurn('b3', scT(34), 'Stored.');
  b += scHuman(scT(35), 'again') + endTurn('b4', scT(36), long) + scHuman(scT(37), 'still wrong');
  const fa = path.join(dir, 'a.jsonl');
  const fb = path.join(dir, 'b.jsonl');
  fs.writeFileSync(fa, a);
  fs.writeFileSync(fb, b);
  const ea = run([fa]).main.efficiency;
  assert.strictEqual(ea.correctionTurns, 3);
  assert.strictEqual(ea.correctionsSaved, 2);
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(16)]);
  const eb = run([fb]).main.efficiency;
  assert.strictEqual(eb.correctionTurns, 2);
  assert.strictEqual(eb.correctionsSaved, 1);
  assert.deepStrictEqual(eb.correctionsUnsaved, [scT(37)]);
  const md = execFileSync('node', [SCRIPT, fa, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /corrections saved to memory.*2 of 3 correction\(s\) saved within 3 replies; 1 unsaved \(33%\)/);
  // Over the run: the rollup carries each session's pair and the total the S2.2 threshold reads.
  const roll = run([dir]);
  const bySession = Object.fromEntries(roll.sessions.map((x: { session: string; corrections: unknown }) => [x.session, x.corrections]));
  assert.deepStrictEqual(bySession, { a: { saved: 2, total: 3 }, b: { saved: 1, total: 2 } });
  assert.deepStrictEqual(roll.corrections, { saved: 3, total: 5 });
  const rtxt = execFileSync('node', [SCRIPT, dir], { encoding: 'utf8' });
  assert.match(rtxt, /corr-saved/);
  assert.match(rtxt, /^\s+a\s.*\s2\/3\s*$/m);
  assert.match(rtxt, /^\s+TOTAL\s.*\s3\/5\s*$/m);
  assert.match(rtxt, /^corrections saved to memory over 2 sessions: 3 of 5; 2 unsaved \(40%\)$/m);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: a correction typed into an ask waits on a save like a typed prompt; an offered label never does (audit 2026-10-10 C15, 5e550041)', () => {
  const dir = tmp();
  const store = (id: string, ts: string) => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'tool_use', id: `t${id}`, name: 'mcp__plugin_alfred-memory_alfred-memory__memory_store', input: { content: 'a lesson' } }]) + toolRes(ts, `t${id}`, 'stored'); // mcp-fixture
  const questions = [{ question: 'Ship it?', header: 'Ship', multiSelect: false, options: [{ label: 'Ship (Recommended)', description: 'a' }, { label: 'Hold', description: 'b' }] }];
  const ask = (id: string, ts: string, answer: string, structured?: boolean) => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'tool_use', id: `q${id}`, name: 'AskUserQuestion', input: { questions } }])
    + line({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: `q${id}`, content: `User has answered your questions: "Ship it?"="${answer}". You can now continue.` }] },
      ...(structured ? { toolUseResult: { questions, answers: { 'Ship it?': answer } } } : {}) });
  // a: typed correction (text form), saved next reply; a typed correction (structured form), never saved; an offered label.
  let a = scHuman(scT(0), 'go') + ask('a1', scT(1), 'why you bother me, just ship it') + store('a2', scT(2)) + endTurn('a3', scT(3), 'Saved.');
  a += scHuman(scT(4), 'next') + ask('a4', scT(5), 'no, I said hold the release', true) + endTurn('a5', scT(6), 'Held.');
  a += scHuman(scT(7), 'x') + endTurn('a6', scT(8), 'ok') + scHuman(scT(9), 'y') + endTurn('a7', scT(10), 'ok') + scHuman(scT(11), 'z') + endTurn('a8', scT(12), 'ok');
  a += scHuman(scT(13), 'w') + ask('a9', scT(14), 'Hold') + endTurn('a10', scT(15), 'Holding.');
  const fa = path.join(dir, 'a.jsonl');
  fs.writeFileSync(fa, a);
  const ea = run([fa]).main.efficiency;
  assert.strictEqual(ea.correctionsSaved, 1, 'the text-form typed correction, saved in the next reply');
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(5)], 'the structured-form typed correction, never saved; the offered label is no correction');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: dispatch overhead flags a seat whose input was mostly its own first-message context', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, scAsst('m1', scT(0), usage(1, 0, 100, 5), []));
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'),
    scAsst('a1', scT(1), usage(0, 0, 50000, 10), []) + scAsst('a2', scT(2), usage(0, 2000, 50000, 10), []));
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'aspnet-implementer' }));
  fs.writeFileSync(path.join(sub, 'agent-b1.jsonl'),
    scAsst('b1', scT(3), usage(0, 0, 10000, 10), []) + scAsst('b2', scT(4), usage(0, 40000, 10000, 10), []) + scAsst('b3', scT(5), usage(0, 0, 50000, 10), []));
  fs.writeFileSync(path.join(sub, 'agent-b1.meta.json'), JSON.stringify({ agentType: 'evidence-gatherer' }));
  const { dispatchOverhead: d } = run([file]);
  assert.strictEqual(d.seats, 2);
  assert.strictEqual(d.heavy, 1);
  assert.deepStrictEqual(d.heavySeats, [{ type: 'aspnet-implementer', msgs: 2, floor: 50000, share: 98 }]);
  assert.strictEqual(d.preloadTokens, 130000);
  assert.strictEqual(d.seatInputTokens, 212000);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Audit 2026-12-04 B3-C2: a subagent meta file holding `null` was read as the meta, and the run exited with no report.
test('a subagent meta file that holds null is read as no meta, and the run still reports', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, scAsst('m1', scT(0), usage(1, 0, 100, 5), []));
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'), scAsst('a1', scT(1), usage(0, 0, 50000, 10), []));
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), 'null');
  const { dispatchOverhead: d } = run([file]);
  assert.strictEqual(d.seats, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Stack audit 2026-10-20 rules row 4: the answer budget is a HARD rule no hook enforces, so the scorecard counts the
// final answers over the rule's 900 chars of prose - at the budget is in, one over is out, and code, tables and command
// output never count - beside the old 1,800 count.
test('scorecard: final answers over the 900-char answer budget are counted as the rule counts prose, beside the 1,800 count', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  const exempt = '\n```\n' + 'x'.repeat(3000) + '\n```\n| a | b |\n|---|---|\n| ' + 'y'.repeat(2000) + ' |\n';
  let body = '';
  body += scHuman(scT(0), 'one');
  body += endTurn('b1', scT(1), 'a'.repeat(900));                 // at the budget: in
  body += scHuman(scT(2), 'two');
  body += endTurn('b2', scT(3), 'a'.repeat(901));                 // one over: counted
  body += scHuman(scT(4), 'three');
  body += endTurn('b3', scT(5), 'a'.repeat(899) + exempt);        // a code block and a table: exempt
  body += scHuman(scT(6), 'four');
  body += endTurn('b4', scT(7), 'a'.repeat(1801));                // over both
  fs.writeFileSync(file, body);
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.finalAnswers, 4);
  assert.strictEqual(e.overBudget, 2, 'the 901- and 1,801-char answers');
  assert.strictEqual(e.longAnswers, 1, 'the 1,801-char answer');
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| long answers \| 2 of 4 final answer\(s\) over the 900-char answer budget, 1 over 1\.8k chars of prose \(code, tables and command output exempt\) \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: the markdown skeleton carries the scorecard table and the efficiency verdict fill-in; the text report carries the block', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /## Efficiency scorecard/);
  assert.match(md, /\| cache continuity \| 0 miss\(es\)/);
  assert.match(md, /\| long answers \| 0 of 0 final answer/);
  assert.ok(md.indexOf('## Efficiency verdict - FILL IN') < md.indexOf('## Verdict - FILL IN'), 'the efficiency verdict precedes the skill verdict');
  assert.match(md, /TOKEN VERDICT/);
  assert.match(md, /EFFECTIVENESS/);
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /\nEFFICIENCY \(/);
  assert.match(txt, /checked commits\s+no commit/);
  fs.rmSync(dir, { recursive: true, force: true });
});
