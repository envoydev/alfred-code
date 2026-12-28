// guard-stop-fresh suite, part 'approvals' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { foreignWords } from '../scripts/hook-test-env.mts';
import { approvalOverNothingShown } from '../stack/hooks/guard-stop-contract-blind.mts';
import { HOOKS, asResult, transcript, assistantRow, logEnv, close, fgBash, closeOver, reviewAgent, askIn, oneQ, type Row, type Env, type Result } from './guard-stop-fresh-fixture.mts';

// Card item 10 (A10, a field session): an approval ask was denied as 'not shown since the user's last message' while the SAME
// message showed it - the transcript lags the message in flight. Before it denies, the hook waits for that message's rows
// (its own tool_use id, or the file growing) and judges again; a message that shows nothing is still denied.
test('guard-stop-contract: an approval whose own message shows it is not denied while that message is still being written (A10)', async () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const plan = [{ question: 'The staged plan is ready: 6 implementation stages. Execute it stage by stage?', options: [{ label: 'Execute (Recommended)', description: 'stage 1 first' }, { label: 'Hold', description: 'not now' }] }];
  const stages = Array.from({ length: 6 }, (_, i) => `${i + 1}. Stage ${i + 1}: bump the packages of layer ${i + 1}, build, run its tests, rollback point tagged.`).join('\n');
  const late = (name: string, lateRows: Row[]) => new Promise<Result>((resolve) => {
    const tp = transcript(name, [typed('upgrade the framework')]);
    const c = spawn(process.execPath, [path.join(HOOKS, 'guard-stop-contract.js')], { env: logEnv() });
    let err = '';
    let out = '';
    c.stderr.on('data', (d) => { err += d; });
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (status) => resolve(asResult({ status, stdout: out, stderr: err })));
    c.stdin.end(JSON.stringify({ tool_name: 'AskUserQuestion', hook_event_name: 'PreToolUse', transcript_path: tp, tool_use_id: 'tu-ask1', tool_input: { questions: plan } }));
    setTimeout(() => fs.appendFileSync(tp, lateRows.map((r) => JSON.stringify(r)).join('\n') + '\n'), 400);
  });
  const shown = await late('lag-shown', [
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: `The staged plan:\n${stages}` }] } },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu-ask1', name: 'AskUserQuestion', input: { questions: plan } }] } },
  ]);
  assert.equal(shown.status, 0, `the plan its own message showed is no blind approval: ${shown.stderr}`);
  const bare = await late('lag-bare', [{ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu-ask1', name: 'AskUserQuestion', input: { questions: plan } }] } }]);
  assert.equal(bare.status, 'ask', 'a message that shows nothing is still sent back');
});
// W2.4 (field-fixes): the wait is 4 s, and each new row of the ask's own message is judged again.
const w24 = (name: string, start: Row[], timed: Array<[number, Row[]]>) => new Promise<Result & { ms: number }>((resolve) => {
  const typed = { type: 'user', message: { role: 'user', content: 'upgrade the framework' } };
  const tp = transcript(name, [typed, ...start]);
  const plan = [{ question: 'The staged plan is ready: 6 implementation stages. Execute it stage by stage?', options: [{ label: 'Execute (Recommended)', description: 'stage 1 first' }, { label: 'Hold', description: 'not now' }] }];
  const t0 = Date.now();
  const c = spawn(process.execPath, [path.join(HOOKS, 'guard-stop-contract.js')], { env: logEnv() });
  let err = '';
  let out = '';
  c.stderr.on('data', (d) => { err += d; });
  c.stdout.on('data', (d) => { out += d; });
  c.on('close', (status) => resolve({ ...asResult({ status, stdout: out, stderr: err }), ms: Date.now() - t0 }));
  c.stdin.end(JSON.stringify({ tool_name: 'AskUserQuestion', hook_event_name: 'PreToolUse', transcript_path: tp, tool_use_id: 'tu-w24', tool_input: { questions: plan } }));
  for (const [at, rows] of timed) setTimeout(() => fs.appendFileSync(tp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'), at);
});
const w24Stages = Array.from({ length: 6 }, (_, i) => `${i + 1}. Stage ${i + 1}: bump the packages of layer ${i + 1}, build, run its tests, rollback point tagged.`).join('\n');
const w24Text = { type: 'assistant', message: { id: 'w24m', content: [{ type: 'text', text: `The staged plan:\n${w24Stages}` }] } };
const w24Ask = { type: 'assistant', message: { id: 'w24m', content: [{ type: 'tool_use', id: 'tu-w24', name: 'AskUserQuestion', input: { questions: [] } }] } };
test('W2.4: a text row of the same message appended 2.5 s after the hook starts is approved', async () => {
  const late = await w24('w24-late', [], [[2500, [w24Text]], [2600, [w24Ask]]]);
  assert.equal(late.status, 0, `the text row of the ask's own message, 2.5 s late, is shown: ${late.stderr}`);
  assert.ok(late.ms >= 2400 && late.ms < 4000, `it ends at the row, not at the deadline: ${late.ms} ms`);
  const after = await w24('w24-after', [w24Ask], [[2500, [w24Text]]]);
  assert.equal(after.status, 0, `a text row of the message whose ask row is already on disk: ${after.stderr}`);
});
test('W2.4: no text row is still denied', async () => {
  const bare = await w24('w24-bare', [], [[600, [w24Ask]]]);
  assert.equal(bare.status, 'ask', 'the ask row lands and nothing is shown');
  assert.ok(bare.ms >= 3800 && bare.ms < 7000, `it waits 4 s at most, with a 3 s margin for a slow start: ${bare.ms} ms`);
  const none = await w24('w24-none', [w24Ask], []);
  assert.equal(none.status, 'ask', 'no row at all');
  assert.ok(none.ms < 7000, `${none.ms} ms`);
});
// The count the wait compares with is taken before the read that judges: a row that lands between the two is judged, never
// only counted. The row lands as the first read of the transcript closes.
test('W2.4: a row that lands right after the first read is still judged', () => {
  const typed = { type: 'user', message: { role: 'user', content: 'upgrade the framework' } };
  const tp = transcript('between-reads', [typed, w24Ask]);
  const close = fs.closeSync;
  let landed = false;
  fs.closeSync = (fd: number) => {
    close(fd);
    if (!landed) { landed = true; fs.appendFileSync(tp, `${JSON.stringify(w24Text)}\n`); }
  };
  try {
    const ctx = { payload: { transcript_path: tp, tool_use_id: 'tu-w24' }, POINTER_ABOVE_RE: /\babove\b/i } as unknown as Parameters<typeof approvalOverNothingShown>[0];
    const verdict = approvalOverNothingShown(ctx, [{ question: 'The staged plan is ready: 6 implementation stages. Execute it stage by stage?', options: [] }]);
    assert.ok(landed, 'the transcript was read');
    assert.equal(verdict, null, 'the text of the ask\'s own message is shown');
  } finally { fs.closeSync = close; }
});
// Audit 2026-10-11, session 5e550009: 'The staged plan is ready ... Execute it stage by stage?' with no text block since the
// prompt, and 'Post this simplified comment ... as shown' after the user's edit request - both approved unseen.
test('guard-stop-contract: an approval ask over nothing the chat showed since the typed turn is sent back once', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const toolRow = (id: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `tu-${id}`, name: 'Read', input: { file_path: 'a.md' } }] } });
  const plan = [{ question: 'The staged plan is ready: 6 implementation stages. Execute it stage by stage?', options: [{ label: 'Execute (Recommended)', description: 'stage 1 first' }, { label: 'Hold', description: 'not now' }] }];
  const tp = transcript('blind-plan', [typed('upgrade the framework'), toolRow('b1'), toolRow('b2')]);
  const env = logEnv();
  const r = askIn(tp, plan, env);
  assert.equal(r.status, 'ask', 'the measured case: no text since the prompt');
  assert.match(r.stderr, /an approval of the plan, and the transcript this hook read holds no reply text showing it since the user's last message/);
  assert.match(r.stderr, /put the plan in your reply text first/);
  assert.equal(askIn(tp, plan, env).status, 'ask', 'D5.6: the re-send is judged once more');
  assert.equal(askIn(tp, plan, env).status, 0, 'a third send passes - never a loop');
  const stages = Array.from({ length: 6 }, (_, i) => `${i + 1}. Stage ${i + 1}: bump the packages of layer ${i + 1}, build, run its tests, rollback point tagged.`).join('\n');
  assert.equal(askIn(transcript('shown-plan', [typed('upgrade the framework'), toolRow('s1'), assistantRow('s2', `The staged plan:\n${stages}`)]), plan).status, 0,
    'the stages shown in the reply text first');
  const post = [{ question: 'Post this simplified comment on the ticket? It goes up as shown.', options: [{ label: 'Post it (Recommended)', description: 'as shown' }, { label: 'Do not post', description: 'hold' }] }];
  const status = 'Tests: 412 passed, 0 failed. Lint is clean, the build is green on both targets, and the branch is level with its upstream. '.repeat(2);
  assert.equal(askIn(transcript('blind-post', [typed('make it shorter and drop the second paragraph'), assistantRow('p1', status)]), post).status, 'ask',
    'text that does not carry the comment is no showing');
  const draft = `Here is the comment as it will be posted:\n\n> The crash came from the restore policy running twice on resume. The fix guards the second call and adds a regression test; the release note is in the ticket description. ${'x'.repeat(20)}`;
  assert.equal(askIn(transcript('shown-post', [typed('make it shorter and drop the second paragraph'), assistantRow('p2', draft)]), post).status, 0, 'the draft shown first');
  assert.equal(askIn(transcript('blind-other', [typed('what next?'), toolRow('o1')]), oneQ).status, 0, 'an ask that approves nothing');
  assert.equal(askIn(transcript('blind-untyped', [toolRow('u1')]), plan).status, 0, 'no typed turn to read back to: never a denial');
});
// D5.6: the verdict counts twice - a model that re-sends an approval ask over an unshown diff gets the blind route once more.
test('D5.6: a re-sent blind ask is denied once more when nothing was shown', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const toolRow = (id: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `tu-${id}`, name: 'Read', input: { file_path: 'a.md' } }] } });
  const diffAsk = [{ question: 'Approve the AGENTS.md diff above?', options: [{ label: 'Approve (Recommended)', description: 'write it' }, { label: 'Skip', description: 'write nothing' }] }];
  const tp = transcript('d56-blind', [typed('update the notes file'), toolRow('d1'), toolRow('d2')]);
  const env = logEnv();
  const one = askIn(tp, diffAsk, env);
  const two = askIn(tp, diffAsk, env);
  assert.equal(one.status, 'ask', 'first send denied');
  assert.equal(two.status, 'ask', 'second send denied once more');
  for (const r of [one, two]) assert.match(r.stderr, /the transcript this hook read holds no reply text showing it since the user's last message/, 'the blind route, each time');
  assert.doesNotMatch(two.stderr, /without exactly one option marked|dashes/, 'the blind reason alone');
  assert.match(two.stderr, /can lag the message in flight/, 'the in-flight note stays');
  assert.equal(askIn(tp, diffAsk, env).status, 0, 'a third identical send passes');
});
test('D5.6: a re-send after the diff is shown passes', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const toolRow = (id: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `tu-${id}`, name: 'Read', input: { file_path: 'a.md' } }] } });
  const diffAsk = [{ question: 'Approve the AGENTS.md diff above?', options: [{ label: 'Approve (Recommended)', description: 'write it' }, { label: 'Skip', description: 'write nothing' }] }];
  const env = logEnv();
  assert.equal(askIn(transcript('d56-shown', [typed('update the notes file'), toolRow('e1')]), diffAsk, env).status, 'ask', 'blind at first');
  const diff = `The diff, as it will be written:\n\n\`\`\`diff\n- Run the old suite.\n+ Run npm test before each push, and read its result.\n+ Keep each commit small and named for its change.\n\`\`\`\n${'x'.repeat(40)}`;
  assert.equal(askIn(transcript('d56-shown', [typed('update the notes file'), toolRow('e1'), assistantRow('e2', diff)]), diffAsk, env).status, 0, 'the diff shown, the re-send passes');
});
// Audit 2026-10-11, session 5e550007: a small solve-task run closed and handed off a product change with no verifier load
// and no review anywhere in its text (task-solve SKILL.md: 'a small close's `Result:` carries `review: <reviewer> - <its verdict>`').
test('guard-stop-contract: a small solve-task close whose Result line has no review field is sent back once', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  const close = (result: string) => [{ question: `Size: small - one file. Result: ${result}. Progress: 3 of 3 steps. Leftovers: none. Close the run?`,
    options: [{ label: 'Close it (Recommended)', description: 'x' }, { label: 'Keep going', description: 'y' }] }];
  const tp = transcript('small-close', [marker, assistantRow('a', 'Built and checked.')]);
  const env = logEnv();
  const r = askIn(tp, close('restore guard added at src/RetryPolicy.cs'), env);
  assert.equal(r.status, 'ask', 'the measured case: no review on the small close');
  assert.match(r.stderr, /a small solve-task close whose `Result:` line has no `review:` field/);
  assert.match(r.stderr, /run it, then put `review: <reviewer> - <its verdict>` on the `Result:` line/);
  assert.equal(askIn(tp, close('restore guard added at src/RetryPolicy.cs'), env).status, 0, 're-sent unchanged, it passes - never a loop');
  assert.equal(askIn(transcript('small-close-ok', [marker, assistantRow('a', 'Built and checked.')]),
    close('restore guard added at src/RetryPolicy.cs, review: task-verify-code - PASS, 0 findings')).status, 0, 'the receipt on the Result line');
  const std = [{ question: 'Size: standard - two modules. Result: spec at docs/plans/x.md. Progress: 1 of 6 steps. Leftovers: none. Go on?',
    options: [{ label: 'Go on (Recommended)', description: 'x' }, { label: 'Stop', description: 'y' }] }];
  assert.equal(askIn(transcript('std-close', [marker, assistantRow('a', 'ok')]), std).status, 0, 'a standard stop owes no review here');
  assert.equal(askIn(transcript('small-noflow', [typed('fix it'), assistantRow('a', 'ok')]), close('fixed')).status, 0, 'no solve-task run in this session');
});
// Deep hooks review 2026-10-16, the user's ruling 'English + script rule': the word lists read English only, so a close
// in another language is not judged on its words - only on its neutral signals.
test('guard-stop-contract: a close the hook cannot read as English is not judged on its words, a closing question mark still is (deep review: English only)', () => {
  const stall = `${foreignWords(1, 41)} 3 ${foreignWords(1, 42)}. ${foreignWords(4, 43)}.`;
  const ask = `${foreignWords(1, 41)} 3 ${foreignWords(1, 42)}. ${foreignWords(1, 44)}?`;
  for (const [state, rows] of [['none', fgBash], ['agent', reviewAgent]] satisfies [string, Row[]][]) {
    assert.equal(closeOver(`en-stall-${state}`, rows, stall).status, 0, `a stall in another language under ${state}`);
    assert.equal(closeOver(`en-ask-${state}`, rows, ask).status, 2, `a closing '?' in another language under ${state}`);
  }
});
// Audit 2026-10-20 C45: three approval-ask misses and a mark the question contradicts.
test('guard-stop-contract (C45): a referent approval is judged on what was shown, a review verdict is no send, and the mark agrees with the question', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const toolRow = (id: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `tu-${id}`, name: 'Read', input: { file_path: 'a.md' } }] } });
  const q = (question: string) => [{ question, options: [{ label: 'Apply (Recommended)', description: 'write it' }, { label: 'Skip', description: 'nothing' }] }];
  // 5e550128 L128: reworded from 'as shown' to 'the diff above' with the diff still unshown; 5e550109 L139: 'fixes shown above'
  for (const ask of ['Apply the diff above?', 'Apply the AGENTS.md fixes shown above?']) {
    const r = askIn(transcript(`c45-blind-${ask.length}`, [typed('update the install'), toolRow('b1')]), q(ask));
    assert.equal(r.status, 'ask', `nothing shown: ${ask}`);
    assert.match(r.stderr, /the transcript this hook read holds no reply text showing it since the user's last message/);
  }
  const diff = 'The diff, 7 lines:\n\n```diff\n- old line one of the rule file\n+ new line one of the rule file\n- old line two\n+ new line two\n```\n' + 'Each line keeps its section. '.repeat(6);
  for (const ask of ['Apply the diff above?', 'Apply the AGENTS.md fixes shown above?'])
    assert.equal(askIn(transcript(`c45-shown-${ask.length}`, [typed('update the install'), assistantRow('s1', diff)]), q(ask)).status, 0, `shown first: ${ask}`);
  // 5e550094 L1421: a review verdict ask - 'send it back to the build' - is no send-this approval
  const verdict = [{ question: 'The review found one MATERIAL gap. Fix it now, or send it back to the build?', options: [{ label: 'Fix it now (Recommended)', description: 'x' }, { label: 'Send it back', description: 'y' }] }];
  assert.equal(askIn(transcript('c45-verdict', [typed('review it'), toolRow('v1')]), verdict).status, 0, 'send it back is no approval of a text');
  assert.equal(askIn(transcript('c45-send', [typed('draft the reply'), toolRow('v2')]), [{ question: 'Send it to the customer?', options: [{ label: 'Send (Recommended)', description: 'x' }, { label: 'Hold', description: 'y' }] }]).status, 'ask',
    "'send it' is still the approval it was");
  // 5e550094 L2845: the question recommended one option, the mark sat on another
  const tp = transcript('c45-mark', [assistantRow('m1', 'ok', { cache_read_input_tokens: 900 })]);
  const mis = [{ question: 'Where do we verify? Recommended: the alpha site after you deploy the fix branch.', options: [
    { label: 'Swap the scripts on production (Recommended)', description: 'fast, risky' }, { label: 'Alpha site after the deploy', description: 'safe' }] }];
  const env = logEnv();
  const m = askIn(tp, mis, env);
  assert.equal(m.status, 'ask', 'the mark contradicts the question');
  assert.match(m.stderr, /names another option than the one marked/);
  assert.equal(askIn(tp, mis, env).status, 0, 're-sent unchanged, it passes - never a loop');
  const agree = [{ ...mis[0], options: [{ label: 'Alpha site after the deploy (Recommended)', description: 'safe' }, { label: 'Swap the scripts on production', description: 'fast' }] }];
  assert.equal(askIn(tp, agree).status, 0, 'mark and question agree');
  assert.equal(askIn(tp, [{ ...mis[0], question: 'Where do we verify? Recommended: a quick look first.' }]).status, 0, 'a question naming no option decides nothing');
});
// Usage audit 2026-11-03 U04: the noun came from any clause of the ask, so four asks over a shown subject were denied
// and one pointer at nothing shown passed. Each measured shape, paraphrased, both ways.
test('guard-stop-contract (U04): the blind-approval noun is the verb\'s own object, a quote counts as shown, a pointer above needs shown text', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const toolRow = (id: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `tu-${id}`, name: 'Read', input: { file_path: 'a.md' } }] } });
  const ask = (question: string, labels?: string[]) => [{ question, options: (labels || ['Post both (Recommended)', 'Change them first']).map((label: string, i) => ({ label, description: `option ${i + 1}` })) }];
  const over = (name: string, rows: Row[], questions: Row[], env?: Env) => askIn(transcript(`u04-${name}`, [typed('draft the two sub-tasks'), ...rows]), questions, env);
  const drafts = 'Draft 1 - Upgrade the import service to the new parser.\nScope: the reader, the mapper and the two tests that cover them.\n\n'
    + 'Draft 2 - Filter the loaded fields by the role of the signed-in user.\nScope: the query builder and its unit test, nothing in the page itself.\n';
  assert.ok(drafts.length >= 200 && !/description/i.test(drafts), 'the fixture shows the drafts and never the side clause noun');
  const status = 'Both are saved in the work folder, nothing posted.';

  // shape 1: the verb's object is 'the 2 drafts'; a side clause names a description the chat never showed
  const side = ask('Post the 2 drafts as sub-tasks of the parent ticket, in order? I recommend posting them as shown; after that comes the proposed parent description, also not posted.');
  assert.equal(over('side-shown', [toolRow('a1'), assistantRow('a2', drafts)], side).status, 0, 'the drafts are shown - the side clause noun is not the subject');
  const sideBlind = over('side-blind', [toolRow('a3'), assistantRow('a4', status)], side);
  assert.equal(sideBlind.status, 'ask', 'a status line shows no draft');
  assert.match(sideBlind.stderr, /an approval of the drafts, and the transcript this hook read holds no reply text showing it since the user's last message/);
  assert.match(sideBlind.stderr, /re-send this same ask unchanged/, 'the denial says the fix is a re-send of the same ask');

  // shape 2: 'shown above' over the shown drafts
  const above = ask('Post the 2 drafts shown above as sub-tasks, in order? I recommend posting them as shown, because every note is settled.');
  assert.equal(over('above-shown', [toolRow('b1'), assistantRow('b2', drafts)], above).status, 0, "'shown above' over shown drafts");

  // shape 3: the drafts ride the ask's own message, which the transcript has not written yet when the hook fires
  const env = logEnv();
  const lag = over('above-lag', [toolRow('c1')], above, env);
  assert.equal(lag.status, 'ask', 'the hook cannot see the message in flight');
  assert.match(lag.stderr, /can lag the message in flight[\s\S]*re-send the ask unchanged now/, 'the denial names the lag and the re-send');
  assert.equal(over('above-lag', [toolRow('c1')], above, env).status, 'ask', 'D5.6: the re-send is judged once more');
  assert.equal(over('above-lag', [toolRow('c1')], above, env).status, 0, 'a third send passes - twice per ask text');
  assert.equal(over('above-lag-ondisk', [toolRow('c2'), assistantRow('c3', drafts)], above).status, 0, 'the same ask with the text on disk passes');

  // shape 4: 'send it' inside a clause about something else is no approval; one addressed to the user still is
  const symptom = [{ question: 'What goes wrong with capitals while typing on the phone? The phone capitalises a sentence start itself, and the page may send it differently than a typed Shift.',
    options: [{ label: 'A capital comes out lowercase (Recommended)', description: 'x' }, { label: 'A lowercase letter comes out capital', description: 'y' }] }];
  assert.equal(over('symptom', [toolRow('d1')], symptom).status, 0, "the page's 'send it' approves nothing");
  for (const q of ['Send it to the customer?', 'Shall I send it to the customer now?', 'Please approve the plan so I can start?'])
    assert.equal(over(`send-${q.length}`, [toolRow('d2')], ask(q, ['Yes (Recommended)', 'Hold'])).status, 'ask', `still an approval over nothing: ${q}`);

  // shape 5: the comment the write adds is quoted in the ask itself
  const allow = ['Allow the write (Recommended)', 'I will add it myself'];
  const quoted = ask("Adding the comment above the reload function edits a file outside this project, so the guard needs your OK. Allow this one write? The line: '# Reset the agent to the configured keys only, passphrases from the keychain'.", allow);
  assert.equal(over('quoted', [toolRow('e1')], quoted).status, 0, 'a quoted line is shown');
  for (const [name, text] of [['backtick', 'Allow this one write? The line: `# Reset the agent to the configured keys only`.'], ['double', 'Allow this one write? The line: "# Reset the agent to the configured keys only".']])
    assert.equal(over(`quoted-${name}`, [toolRow('e2')], ask(`Adding the comment above the reload function edits a file outside this project. ${text}`, allow)).status, 0, `a ${name} quote is shown too`);
  assert.equal(over('reworded', [toolRow('e3')], ask('Adding the comment above the reload function edits a file outside this project, so the guard needs your OK for this one write. Allow it?', allow)).status, 'ask',
    'reworded with no quote, the comment is unshown');
  assert.equal(over('label-quote', [toolRow('e4')], ask("Adding the comment above the reload function edits a file outside this project. Pick 'Allow the write' to go on?", allow)).status, 'ask',
    'a quoted option label shows nothing');

  // shape 6 (the wrong pass): a pointer at 'the five groups above' when the chat shows no group
  const groups = ask('Commit the five groups above locally in ticket order, or hold while you read the diffs? Nothing leaves this machine either way.', ['Hold - I read them first (Recommended)', 'Commit now']);
  const pointer = over('groups-blind', [toolRow('f1'), assistantRow('f2', status)], groups);
  assert.equal(pointer.status, 'ask', 'a pointer at groups nobody was shown');
  assert.match(pointer.stderr, /a pointer at the groups above, and the transcript this hook read holds no reply text showing it since the user's last message/);
  const listed = 'Group 1 - the parser upgrade, three files.\nGroup 2 - the role filter, two files.\nGroup 3 - the retry policy, one file.\nGroup 4 - the page copy, four files.\nGroup 5 - the test fixtures, six files, all under the shared folder.\n';
  assert.ok(listed.length >= 200);
  assert.equal(over('groups-shown', [toolRow('f3'), assistantRow('f4', listed)], groups).status, 0, 'the groups are listed in the chat');
  // its neighbour, 'are ready' over groups kept in files the chat never showed, stays denied
  assert.equal(over('ready', [toolRow('f5')], ask('All five groups are ready for your review in the patch files. Commit them locally in ticket order now, or hold?', ['Hold (Recommended)', 'Commit now'])).status, 'ask',
    "'are ready' over unshown groups");

  // 'above' as a preposition points at nothing; a pointer naming no known noun needs SHOWN_MIN of chat text
  assert.equal(over('preposition', [toolRow('g1')], ask('Raise the limit above 5 retries for the import job?', ['Raise it (Recommended)', 'Keep it'])).status, 0, "'above 5' is a preposition");
  const values = ask('Use the values above for the next run, or change them first?', ['Use them (Recommended)', 'Change them']);
  const short = over('values-short', [toolRow('g2'), assistantRow('g3', status)], values);
  assert.equal(short.status, 'ask', 'under SHOWN_MIN nothing is shown');
  assert.match(short.stderr, /a pointer at something above, and the transcript this hook read holds no reply text showing it/);
  assert.equal(over('values-long', [toolRow('g4'), assistantRow('g5', listed)], values).status, 0, 'over SHOWN_MIN the pointer has text to point at');

  // the review of 2026-11-03: a quote shows the subject only as the approval's own object - in its clause, or a sentence
  // that presents it ('The line: ...') - never an incidental command span in another sentence
  for (const q of ['Approve the plan? Its last step is `git push origin develop`.', 'Approve the plan? Its last step is: `git push origin develop`.',
    'Commit the five groups above locally in ticket order? Each one runs `npm run lint` first.'])
    assert.equal(over(`incidental-${q.length}`, [toolRow('h1'), assistantRow('h2', status)], ask(q, ['Hold (Recommended)', 'Go'])).status, 'ask', `an incidental code span shows nothing: ${q}`);
  assert.equal(over('own-clause', [toolRow('h3'), assistantRow('h4', status)], ask('Post the comment "Fixed in 1.2, the retry now waits for the lock" on the ticket?', ['Post it (Recommended)', 'Hold'])).status, 0,
    "a quote in the approval's own clause is shown");
  assert.equal(over('presented', [toolRow('h5'), assistantRow('h6', status)], ask('Post this reply? The reply: "Thanks, the fix ships in the next patch release".', ['Post it (Recommended)', 'Hold'])).status, 0,
    'a sentence that only presents the quote shows it');
  // ... and 'above' is a pointer only after a noun phrase or 'as noted', never in a comparison, nor at the asks just answered
  for (const q of ['Keep the retry delay above zero for the import job?', 'Raise the limit above what the docs allow?', 'Is an above-average timeout fine for this job?',
    'Is there anything about how the project runs that the questions above did not cover?', 'Keep the cache size above or below the old default?'])
    assert.equal(over(`compare-${q.length}`, [toolRow('i1'), assistantRow('i2', status)], ask(q, ['Yes (Recommended)', 'No'])).status, 0, `no pointer: ${q}`);
  assert.equal(over('noted-above', [toolRow('i3'), assistantRow('i4', status)], ask('Apply the fix as noted above, then rerun the suite?', ['Apply it (Recommended)', 'Hold'])).status, 'ask',
    "'as noted above' still points at text the chat must show");
});
test('guard-stop-contract: a /mode-auto-run run that reads the installed solve flow owes its receipts; nothing else marks one (2026-10-25)', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const auto = typed('<command-message>mode-auto-run</command-message>\n<command-name>/mode-auto-run</command-name>\n<command-args>add a status route</command-args>');
  let k = 0;
  const readOf = (file: string) => ({ type: 'assistant', message: { id: `rd${++k}`, content: [{ type: 'tool_use', id: `rd${k}t`, name: 'Read', input: { file_path: file } }] } });
  const SOLVE = '/p/.claude/skills/task-solve/SKILL.md';
  const fields = 'Result: spec at docs/plans/x.md. Progress: 1 of 6 steps. Leftovers: none.';
  const note = (name: string, rows: Row[], q: Row[]) => {
    const r = askIn(transcript(name, rows), q);
    assert.equal(r.status, 0, `${name}: a receipt is a note, never a deny`);
    try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return ''; }
  };
  const goOn = [{ question: 'Next?', options: [{ label: 'Go on (Recommended)', description: 'x' }, { label: 'Stop', description: 'y' }] }];
  const answered = (id: string) => [{ type: 'assistant', message: { id: `q-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: goOn } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered: "Next?"="Go on (Recommended)". You can now continue.' }] } }];
  assert.match(note('ta-first', [auto, readOf(SOLVE), assistantRow('a', fields)], goOn), /`Size: /, 'the code route owes the first stop\'s Size line');
  assert.match(note('ta-win', [auto, readOf('C:\\p\\.claude\\skills\\task-solve\\SKILL.md'), assistantRow('a', fields)], goOn), /`Size: /, 'a Windows path, as the JSON escapes it');
  assert.equal(note('ta-noauto', [readOf(SOLVE), assistantRow('a', fields)], goOn), '', 'a read of the source with no /mode-auto-run row');
  const quoted = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'z', content: '<command-name>/mode-auto-run</command-name>' }] } };
  assert.equal(note('ta-quoted', [quoted, readOf(SOLVE), assistantRow('a', fields)], goOn), '', 'a /mode-auto-run quoted in a tool result');
  assert.equal(note('ta-other', [auto, readOf('/p/stack/skills/task-design/SKILL.md'), assistantRow('a', fields)], goOn), '', 'another skill read');
  // the re-read after a compaction keeps the cycle's start: a later turn's stop owes no Size again
  assert.doesNotMatch(note('ta-reread', [auto, readOf(SOLVE), assistantRow('a', `Size: standard - two modules. ${fields}`), ...answered('u1'),
    typed('use the v2 endpoint'), readOf(SOLVE), assistantRow('b', fields)], goOn), /Size/);
});
// E-batch final review M3: the replaced figure ran to the first '.', so a decimal cut it ('about 1.5x' left '5x the cold
// floor' in the question the user reads), and a 'measured 3 suites' sentence was taken for a token figure.
test('guard-stop-contract (final review M3): a measured figure is replaced to its sentence end, and only a token figure', () => {
  const hot = transcript('m3-hot', [assistantRow('h0', 'ok', { cache_creation_input_tokens: 90000 }), assistantRow('h1', 'ok', { cache_read_input_tokens: 900000 })]);
  const updOf = (r: Result) => { try { return JSON.parse(r.stdout).hookSpecificOutput.updatedInput || null; } catch { return null; } };
  const opts = [{ label: 'Resume in a fresh session (Recommended)', description: 'start clean' }, { label: 'Continue', description: 'here' }];
  const dec = updOf(askIn(hot, [{ question: 'Next? Last measured: ~157k tokens, about 1.5x the cold floor. Resume or stay?', options: opts }]));
  assert.match(dec.questions[0].question, /^Next\? Measured now: This session carries ~900k[^]* Resume or stay\?$/, dec.questions[0].question);
  assert.doesNotMatch(dec.questions[0].question, /5x the cold floor|157k/);
  const suites = updOf(askIn(hot, [{ question: 'I measured 3 suites before. Resume or stay?', options: opts }]));
  assert.match(suites.questions[0].question, /^I measured 3 suites before\. Resume or stay\?$/, 'a count of suites is no token figure');
  assert.match(suites.questions[0].options[0].description, /Measured now:/, 'the fresh figure goes on the option instead');
});
