// guard-stop-fresh suite, part 'solve-task' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { TMP, runIn, transcript, assistantRow, ctxRows, logEnv, close, ctxOf, askIn, oneQ, type Row, type Result, type Question } from './guard-stop-fresh-fixture.mts';

// Audit 2026-10-20 C37 (5e550010, 5e550125): a small close that never stated `Size:` escaped the review check, which keyed
// on the close's own `Size: small`. The cycle's size is read from the transcript - the size stated earlier, else the
// `size floor:` spec-check printed - and only after a source edit, never where the standard row's steps ran.
const specRun = (id: string | number, floor: string, bug?: string) => [
  { type: 'assistant', message: { id: `sc-${id}`, content: [{ type: 'tool_use', id: `sc${id}`, name: 'Bash', input: { command: 'node "$SPEC" <<\'REQUEST\'\nx\nREQUEST' } }] } },
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `sc${id}`,
    content: `surface: yes - src/a.ts\nsecurity: no\nbug: ${bug || 'no'}\nsize floor: ${floor} - 2 file(s) named (the Size line may raise it, never go below it)\nspec: full\npath: merged` }] } },
];
const toolCall = (id: string | number, name: string, input: Row) => ({ type: 'assistant', message: { id: `t-${id}`, content: [{ type: 'tool_use', id: `tu${id}`, name, input }] } });
const sourceEdit = (id: string | number) => toolCall(id, 'Edit', { file_path: '/p/src/RetryPolicy.cs', old_string: 'a', new_string: 'b' });
test('guard-stop-contract: a solve-task close stating no Size owes the review on the cycle\'s small or trivial size, never on a standard one (C37)', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  const bare = (result: string) => [{ question: `Result: ${result}. Progress: 5 of 5 steps. Leftovers: none. Close the run?`,
    options: [{ label: 'Close it (Recommended)', description: 'x' }, { label: 'Keep going', description: 'y' }] }];
  const built = assistantRow('b', 'Built and type-checked.');
  const env = logEnv();
  const tp = transcript('nosize-small', [marker, ...specRun(1, 'small'), sourceEdit(1), built]);
  const r = askIn(tp, bare('restore guard added at src/RetryPolicy.cs'), env);
  assert.equal(r.status, 'ask', 'the measured case: no Size line, a small floor, no review');
  assert.match(r.stderr, /a solve-task close that states no `Size:` \(this cycle's spec-check `size floor:` is small\)/);
  assert.match(r.stderr, /State the cycle's `Size:` on the close/);
  assert.equal(askIn(tp, bare('restore guard added at src/RetryPolicy.cs'), env).status, 0, 're-sent unchanged, it passes - never a loop');
  const deny = (name: string, rows: Row[], result?: string) => askIn(transcript(name, rows), bare(result || 'restore guard added at src/RetryPolicy.cs')).status;
  assert.equal(deny('nosize-review', [marker, ...specRun(2, 'small'), sourceEdit(2), built], 'guard added, review: task-verify-code - PASS'), 0, 'the receipt on the Result line');
  assert.equal(deny('nosize-trivial', [marker, ...specRun(3, 'trivial'), sourceEdit(3), built]), 'ask', 'a trivial floor that reached a stop is small at least');
  assert.equal(deny('nosize-std-floor', [marker, ...specRun(4, 'standard'), sourceEdit(4), built]), 0, 'a standard floor owes no review here');
  assert.equal(deny('nosize-std-said', [marker, ...specRun(5, 'small'), assistantRow('s', 'Size: standard - two modules.'), typed('go on'), sourceEdit(5), built]), 0,
    'the Size stated earlier outranks the floor');
  const said = askIn(transcript('nosize-small-said', [marker, ...specRun(6, 'trivial'), assistantRow('s', '**Size:** small - two files.'), typed('go on'), sourceEdit(6), built]), bare('guard added'));
  assert.equal(said.status, 'ask', 'a small Size stated in an earlier turn, not restated on the close');
  assert.match(said.stderr, /this cycle's `Size:` was small/);
  assert.equal(deny('nosize-trivial-said', [marker, ...specRun(7, 'small'), assistantRow('s', 'Size: trivial - one line.'), typed('go on'), sourceEdit(7), built]), 0,
    'a stated trivial owes no review');
  assert.equal(deny('nosize-design', [marker, ...specRun(8, 'small'), toolCall(8, 'Skill', { skill: 'alfred-code:task-design' }), sourceEdit(8), built]), 0,
    'the standard row ran its design step');
  assert.equal(deny('nosize-plan', [marker, ...specRun(9, 'small'), toolCall(9, 'Read', { file_path: '/p/.alfred/docs/plans/x.md' }), sourceEdit(9), built]), 0,
    'a plan file read this cycle is a standard run resuming');
  assert.equal(deny('nosize-noedit', [marker, ...specRun(10, 'small'), built]), 0, 'no source edit yet - no close');
  assert.equal(deny('nosize-tmpedit', [marker, ...specRun(11, 'small'), toolCall(11, 'Write', { file_path: path.join(os.tmpdir(), 'scratch.js'), content: 'x' }), built]), 0,
    'a scratch file is no build');
  assert.equal(deny('nosize-unknown', [marker, sourceEdit(12), built]), 0, 'no floor and no stated size: nothing owed (5e550125 ran no spec-check)');
  const raised = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'rz', content: 'size check: raise to standard - 4 files touched, small allows 3: a, b, c, d' }] } };
  assert.equal(deny('nosize-raised', [marker, ...specRun(13, 'small'), sourceEdit(13), raised, built]), 0, 'the re-check raised it to standard');
  assert.equal(deny('nosize-old-cycle', [marker, ...specRun(14, 'small'), sourceEdit(14), typed('<command-name>/task-solve</command-name>'), sourceEdit(15), built]), 0,
    'a floor from before the newest marker is another cycle');
  const quoted = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: '   111\t        `size floor: small - x`,' }] } };
  assert.equal(deny('nosize-quoted', [marker, quoted, sourceEdit(16), built]), 0, 'a read of the script is no floor');
  assert.equal(deny('nosize-cross', [typed('<command-name>/task-solve-cross</command-name>'), ...specRun(17, 'small'), sourceEdit(17), built]), 0, 'the cross flow has no small row');
});
// Audit 2026-10-20 C37 (5e550011): the user asked 'have you managed to reproduce?' four times - no stop of the bug run said.
// A stop past design in a cycle spec-check called a bug, or one whose plan carries a `## Repro` section, owes `Repro:` -
// a note beside the answer, like the other stop fields.
test('guard-stop-contract: a bug cycle\'s stop past design owes a Repro line - a note, never a deny (C37)', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  const fields = 'Size: standard - one module. Result: fix designed - docs/plans/x.md. Progress: 1 of 6 steps. Leftovers: none.';
  const design = toolCall('d', 'Skill', { skill: 'alfred-code:task-design' });
  const note = (name: string, rows: Row[], q?: Row[]) => {
    const r = askIn(transcript(name, rows), q || oneQ);
    assert.equal(r.status, 0, `${name}: the Repro field is a note, never a deny`);
    return ctxOf(r);
  };
  assert.match(note('repro-spec', [marker, ...specRun(1, 'standard', 'yes - the title (\'Fix\')'), design, assistantRow('a', fields)]),
    /a stop in a bug cycle \(spec-check printed `bug: yes`\), and it went out with no `Repro:` line/);
  assert.doesNotMatch(note('repro-said', [marker, ...specRun(2, 'standard', 'yes - x'), design, assistantRow('a', `${fields} Repro: not reproduced.`)]), /Repro/,
    'the stop that states it');
  assert.doesNotMatch(note('repro-nobug', [marker, ...specRun(3, 'standard', 'no'), design, assistantRow('a', fields)]), /Repro/, 'no bug, no field');
  assert.doesNotMatch(note('repro-predesign', [marker, ...specRun(4, 'standard', 'yes - x'), assistantRow('a', fields)]), /Repro/,
    'before design nothing was tried yet');
  assert.match(note('repro-edit', [marker, ...specRun(5, 'small', 'yes - x'), sourceEdit(5), assistantRow('a', fields)]), /`Repro:`/, 'a small run past its build');
  // the resumed bug cycle: no spec-check in this session, the plan read back carries the section (the 5e550011 shape)
  const planRead = [toolCall('pr', 'Read', { file_path: '/p/.alfred/docs/plans/2026-10-15-oom.md' }),
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tupr', content: '     1\t# Firefox out of memory - plan\n   101\t## Repro - before fix\n   102\t- the report tab died at 3.5 GB' }] } }];
  assert.match(note('repro-plan', [marker, ...planRead, assistantRow('a', fields)]), /its plan carries a `## Repro` section/);
  const grepped = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'g', content: '1:# plan\n101:## Repro - before fix (production build)' }] } };
  assert.match(note('repro-grep', [marker, toolCall('g', 'Bash', { command: 'grep -n "^#" plan.md' }), grepped, toolCall('pr2', 'Read', { file_path: '/p/.alfred/docs/plans/a.md' }), assistantRow('a', fields)]), /`## Repro`/,
    'a heading listing of the plan counts too');
  const handOff = [{ question: 'Where?', options: [{ label: 'Resume in a fresh session (Recommended)', description: '~90k here, ~40k fresh' }, { label: 'Continue here', description: 'x' }] }];
  // a 40k first message and a 90k carry, where a fresh session pays back (check 15 keeps the hand-off)
  const floor = assistantRow('f0', 'first', { cache_creation_input_tokens: 40000 });
  assert.doesNotMatch(note('repro-handoff', [marker, floor, ...specRun(6, 'standard', 'yes - x'), design, assistantRow('a', fields, { cache_read_input_tokens: 90000 })], handOff), /Repro/, 'the opening hand-off is no stop');
  assert.doesNotMatch(note('repro-cross', [typed('<command-name>/task-solve-cross</command-name>'), ...specRun(7, 'standard', 'yes - x'), design, assistantRow('a', fields)]), /Repro/,
    'the cross flow carries no Repro field');
  assert.doesNotMatch(note('repro-old', [marker, ...specRun(8, 'standard', 'yes - x'), marker, design, assistantRow('a', fields)]), /Repro/, 'a bug line from an earlier cycle');
  assert.doesNotMatch(note('repro-noflow', [typed('fix the crash'), ...specRun(9, 'standard', 'yes - x'), design, assistantRow('a', fields)]), /Repro/, 'no solve-task run');
});
test('guard-stop-contract: a solve-task stop that owes a receipt is told which one (audit 2026-10-10, T4 cross-track)', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  const fields = 'Result: spec at docs/plans/x.md. Progress: 1 of 6 steps. Leftovers: none.';
  const note = (name: string, rows: Row[], q: Row[]) => {
    const r = askIn(transcript(name, rows), q);
    assert.equal(r.status, 0, `${name}: a receipt is a note, never a deny`);
    try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return ''; }
  };
  const goOn = [{ question: 'Next?', options: [{ label: 'Go on (Recommended)', description: 'x' }, { label: 'Stop', description: 'y' }] }];
  const answered = (id: string) => [{ type: 'assistant', message: { id: `q-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: goOn } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered: "Next?"="Go on (Recommended)". You can now continue.' }] } }];
  // 5e550043: the first stop went out with no Size line
  assert.match(note('rc-first', [marker, assistantRow('a', fields)], goOn), /`Size: /);
  assert.equal(note('rc-first-ok', [marker, assistantRow('a', `Size: standard - two modules. ${fields}`)], goOn), '');
  assert.doesNotMatch(note('rc-later', [marker, ...answered('u1'), assistantRow('a', fields)], goOn), /Size/, 'a later stop owes no Size');
  const handOff = [{ question: 'A cycle already closed here. Where?', options: [{ label: 'Resume in a fresh session (Recommended)', description: '~90k here, ~40k fresh' }, { label: 'Continue here', description: 'x' }] }];
  // a 40k first message under the 90k carry, where a fresh session pays back (check 15 keeps the hand-off)
  assert.doesNotMatch(note('rc-handoff', [marker, assistantRow('f0', 'first', { cache_creation_input_tokens: 40000 }), assistantRow('a', fields, { cache_read_input_tokens: 90000 })], handOff), /Size/, 'the opening hand-off is no stop');
  // 5e550047: the step-3 approval with no `mechanics: read`
  const approve = [{ question: 'The plan is gated. Build it in this session: one chat fits.', options: [
    { label: 'Approve - build in this session (Recommended)', description: 'x' }, { label: 'Approve - dispatch the agent seats', description: 'y' },
    { label: 'Not yet - changes needed', description: 'z' }] }];
  // (2026-11-10: a stop counts only after the flow moved since the last answer - here task-design wrote the plan)
  const designRun = { type: 'assistant', message: { id: 'td', content: [{ type: 'tool_use', id: 'td1', name: 'Skill', input: { skill: 'alfred-code:task-design' } }] } };
  assert.match(note('rc-approve', [marker, ...answered('u2'), designRun, assistantRow('a', fields)], approve), /mechanics: read/);
  assert.equal(note('rc-approve-ok', [marker, ...answered('u3'), assistantRow('a', fields.replace('spec at', 'mechanics: read; plan at'))], approve), '');
  // 5e550016#3 (audit 2026-10-20): the approval after this cycle's task-verify-plan run quotes the gate's `Passes:` line
  const gateRun = { type: 'assistant', message: { id: 'vp', content: [{ type: 'tool_use', id: 'vp1', name: 'Skill', input: { skill: 'alfred-code:task-verify-plan' } }] } };
  const mech = fields.replace('spec at', 'mechanics: read; plan at');
  assert.match(note('rc-passes', [marker, ...answered('u8'), gateRun, assistantRow('a', mech)], approve), /`Passes: risk <v>/);
  assert.equal(note('rc-passes-ok', [marker, ...answered('u9'), gateRun, assistantRow('a', `${mech} Passes: risk pass | scope pass | existence pass | edges MINOR | soundness pass`)], approve), '');
  assert.equal(note('rc-passes-none', [marker, ...answered('u10'), assistantRow('a', mech)], approve), '', 'no gate ran this cycle, no Passes owed');
  // 5e550038, 5e550116, 5e550033: the close with no `notes purged:` (`memories purged:` before 2026-10-24, still read)
  const completed = { type: 'assistant', message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
    input: { file_path: '/p/.alfred/docs/plans/2026-10-08-x.md', old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-10-08' } }] } };
  assert.match(note('rc-close', [marker, ...answered('u4'), completed, assistantRow('a', fields)], goOn), /`notes purged: <names\|none>`/);
  assert.equal(note('rc-close-ok', [marker, ...answered('u5'), completed,
    assistantRow('a', 'Result: Completed 2026-10-08, notes purged: none. Progress: 6 of 6 steps. Leftovers: none.')], goOn), '');
  assert.equal(note('rc-close-old', [marker, ...answered('u5b'), completed,
    assistantRow('a', 'Result: Completed 2026-10-08, memories purged: none. Progress: 6 of 6 steps. Leftovers: none.')], goOn), '', 'an older skill copy\'s spelling still closes');
  assert.doesNotMatch(note('rc-after-close', [marker, ...answered('u6'), completed, ...answered('u7'), assistantRow('a', fields)], goOn), /notes purged/,
    'an ask after the close was answered is no close');
  // 5e550048: the cross close report with no `ceilings:`
  const cross = typed('<command-name>/task-solve-cross</command-name>');
  const report = `${fields}\nmode: agents | contract: n/a\nlanes: api - endpoints - SIGNED_OFF\nfinal gate: PASS\npending: none\nleftovers: none\nnotes purged: none`;
  const seat = { type: 'assistant', message: { id: 'sd', content: [{ type: 'tool_use', id: 'sd1', name: 'Agent', input: { subagent_type: 'alfred-code:integration-reviewer', prompt: 'gate' } }] } };
  assert.match(note('rc-cross', [cross, ...answered('u8'), seat, assistantRow('a', report)], goOn), /ceilings:/);
  assert.equal(note('rc-cross-ok', [cross, ...answered('u9'), assistantRow('a', `${report}\nceilings: none`)], goOn), '');
  assert.equal(note('rc-noflow', [typed('fix the typo'), assistantRow('a', 'hello')], approve), '', 'a session that never ran the flow owes nothing');
});
test('guard-stop-contract: a new cycle after a finished one is sent back once without the fresh option (audit 2026-10-10 C08)', () => {
  // 5e550064: cycle 2's first ask, typed after cycle 1's plan was stamped Completed:, carried no fresh-session option.
  const completed = { type: 'assistant', message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
    input: { file_path: '/p/.alfred/docs/plans/2026-10-08-x.md', old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-10-08' } }] } };
  const base = [{ type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } },
    assistantRow('f', 'first', { cache_creation_input_tokens: 40000 }), completed];
  const next = { type: 'user', message: { role: 'user', content: 'now the manager view' } };
  const hot = assistantRow('h', 'Result: design done. Progress: 1 of 6 steps. Leftovers: none.', { cache_read_input_tokens: 362000 });
  const q: [Question] = [{ question: 'Result: design done. Progress: 1 of 6 steps. Leftovers: none. Build it?', options: [{ label: 'Build (Recommended)', description: 'x' }, { label: 'Stop', description: 'y' }] }];
  const env = logEnv();
  const r = askIn(transcript('nc-new', [...base, next, hot]), q, env);
  assert.equal(r.status, 'ask', 'the new cycle\'s first ask is sent back');
  assert.match(r.stderr, /add a fresh-session option to this first ask of a new cycle - This session carries ~362k tokens per message/);
  assert.equal(askIn(transcript('nc-new', [...base, next, hot]), [{ ...q[0], question: `${q[0].question} Now?` }], env).status, 0, 'once per Completed stamp');
  assert.equal(askIn(transcript('nc-close', [...base, hot]), q, logEnv()).status, 0, 'the finished cycle\'s own close ask, before any new prompt, is left alone');
  const withFresh = [{ ...q[0], options: [{ label: 'Resume in a fresh session (Recommended)', description: '~362k here, ~40k fresh' }, { label: 'Build here', description: 'x' }] }];
  assert.equal(askIn(transcript('nc-fresh', [...base, next, hot]), withFresh, logEnv()).status, 0, 'an ask carrying the option passes');
});
// Usage audit 2026-11-03 U05 (5e550126 L1139): 'checks' sat in the OTHER option's description, so a right mark was denied.
test("guard-stop-contract (U05): the Recommended clause is compared with other options' labels only", () => {
  const tp = transcript('u05', [assistantRow('u5', 'ok', { cache_read_input_tokens: 900 })]);
  const q = [{ question: 'The browser opened for the repro is still running. Close it? Recommended: it was opened only for the repro and the checks.',
    options: [{ label: 'Close the browser (Recommended)', description: 'end its session now' }, { label: 'Keep it open', description: 'Leave it logged in for your own checks' }] }];
  assert.equal(askIn(tp, q).status, 0, "a word in another option's description decides nothing");
  const r = askIn(tp, [{ ...q[0], question: 'Close it? Recommended: keep it open for the checks.' }]);
  assert.equal(r.status, 'ask', "a clause naming another option's label is still denied");
  assert.match(r.stderr, /names another option than the one marked/);
});
// Usage audit 2026-11-03 U09: a plain question after a finished cycle drew the new-cycle deny.
test('guard-stop-contract (U09): a plain Q&A ask after a Completed: stamp is no new cycle', () => {
  const completed = { type: 'assistant', message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
    input: { file_path: '/p/.alfred/docs/plans/2026-10-08-x.md', old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-10-08' } }] } };
  const rows = [{ type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } },
    assistantRow('f', 'first', { cache_creation_input_tokens: 40000 }), completed,
    { type: 'user', message: { role: 'user', content: 'which node do I have here?' } },
    assistantRow('h', 'Node 24 is installed through nvm.', { cache_read_input_tokens: 362000 })];
  const plain = [{ question: 'Should I install Node 26.13.0 through nvm now?', options: [{ label: 'Install it now (Recommended)', description: 'nvm install 26.13.0' }, { label: 'Leave it', description: 'stay on 24' }] }];
  assert.equal(askIn(transcript('u09-plain', rows), plain, logEnv()).status, 0, 'a plain question opens no cycle');
  for (const [name, opt] of [['plan', { label: 'Write the plan first (Recommended)', description: 'a plan file under docs' }],
    ['flow', { label: 'Run it through task-solve (Recommended)', description: 'the full cycle' }], ['approve', { label: 'Approve (Recommended)', description: 'build it' }]]) {
    const r = askIn(transcript(`u09-${name}`, rows), [{ question: 'How next?', options: [opt, { label: 'Stop', description: 'hold' }] }], logEnv());
    assert.equal(r.status, 'ask', `an ask naming ${name} still opens a cycle`);
    assert.match(r.stderr, /add a fresh-session option to this first ask of a new cycle/);
  }
});
// Usage audit 2026-11-03 U12 (5e550127 L565, L1250, L1315): the model's stale 'Last measured: ~157k' stayed beside the
// hook's appended 'Measured now: ~335k' - two contradicting figures in one ask.
test('guard-stop-contract (U12-1): fresh numbers replace a stale measured figure', () => {
  const hot = transcript('u12-hot', [assistantRow('h0', 'ok', { cache_creation_input_tokens: 90000 }), assistantRow('h1', 'ok', { cache_read_input_tokens: 900000 })]);
  const updOf = (r: Result) => { try { return JSON.parse(r.stdout).hookSpecificOutput.updatedInput || null; } catch { return null; } };
  const opts = [{ label: 'Resume in a fresh session (Recommended)', description: 'start clean' }, { label: 'Continue', description: 'here' }];
  const stale = askIn(hot, [{ question: 'Next? Last measured: ~157k tokens per message in this session, ~67k for a fresh one. Resume or stay?', options: opts }]);
  assert.equal(stale.status, 0, stale.stderr);
  const out = JSON.stringify(updOf(stale));
  assert.doesNotMatch(out, /157k/, 'the stale figure is gone');
  assert.equal((out.match(/Measured now:/g) || []).length, 1, 'the fresh figure once, never both');
  assert.match(updOf(stale).questions[0].question, /^Next\? Measured now: This session carries ~900k[^]* Resume or stay\?$/, 'replaced where it stood');
  const bare = askIn(hot, [{ question: 'Next?', options: opts }]);
  assert.equal(updOf(bare).questions[0].question, 'Next?', 'no figure in the question: it is left alone');
  assert.match(updOf(bare).questions[0].options[0].description, /^start clean Measured now: This session carries ~900k/, 'and the option gets it appended, as before');
});
// ---------------------------------------------------------------------------------------------
// 4. stop-denial-stale-150k - the denial printed a number that was not this session's trigger
// ---------------------------------------------------------------------------------------------
test('guard-stop-contract: the prose-ask denial quotes the session\'s own carry and trigger', () => {
  // the session's model is the transcript's own row (a settings alias is never read)
  const tp = transcript('denial-num', ctxRows('denial-num', 266711, 'Patch is ready. Say the word and I will push it.')
    .map((r) => ({ ...r, message: { ...r.message, model: 'claude-opus-5' } })));
  const r = runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp }, { env: logEnv() });
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stderr, /~150k/, 'the hardcoded 150k told a 1M-window session the opposite of its real trigger');
  assert.match(r.stderr, /267k/, "the session's own measured carry");
  assert.match(r.stderr, /400k/, "... and the trigger this window actually uses");
});

// Final review of field-fixes (2026-12-17, Important 2): a 'Start' pick runs the flow in this chat by a Read of its SKILL.md, so
// the run is checked as a solve-task run like a /mode-auto-run one. Only the pick opens it: a Read alone, another pick, the
// cross command and a typed prompt after the pick leave today's verdict.
test('guard-stop-contract: a Start pick then a read of the flow opens a solve-task run whose waived close owes its fields', () => {
  const root = fs.mkdtempSync(path.join(TMP, 'start-'));
  const flowDir = path.join(root, '.alfred', 'docs', 'flow');
  fs.mkdirSync(flowDir, { recursive: true });
  const typed = (text: string) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text }] } });
  const waiver = typed('run it overnight, take every recommendation');
  let k = 0;
  const readOf = (file: string) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `sr${++k}`, content: [{ type: 'tool_use', id: `sr${k}t`, name: 'Read', input: { file_path: file } }] } });
  const SOLVE = '/p/.claude/skills/task-solve/SKILL.md';
  const startAsk = (id: string, pick: string) => [
    { type: 'assistant', entrypoint: 'cli', message: { id: `sa-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question: 'This task fits the flow. Start it, or proceed here directly?',
      options: [{ label: pick, description: 'x' }, { label: 'Proceed direct', description: 'y' }] }] } }] } },
    { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
      content: `Your questions have been answered: "This task fits the flow. Start it, or proceed here directly?"="${pick}". You can now continue with these answers in mind.` }] } }];
  const heldOn = (name: string, rows: Row[], text = 'All seven cards are built and verified.') => {
    const tp = transcript(name, rows);
    fs.writeFileSync(path.join(flowDir, 'APPROVAL'), 'AUTO - "run it overnight, take every recommendation"\n');   // a stamp older than the transcript is another session's
    return runIn('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: `start-${name}`, cwd: root, transcript_path: tp, last_assistant_message: text }, { env: logEnv({ CLAUDE_PROJECT_DIR: root }) }).status;
  };
  assert.equal(heldOn('start-control', [waiver, typed('<command-name>/mode-auto-run</command-name>\n<command-args>add x</command-args>'), readOf(SOLVE)]), 2, 'control: the typed /mode-auto-run route is held the same way');
  assert.equal(heldOn('start-pick', [waiver, ...startAsk('s1', 'Start /task-solve (Recommended)'), readOf(SOLVE)]), 2, 'the pick then the read opens the run: a close with no fields is held');
  assert.equal(heldOn('start-prefixed', [waiver, ...startAsk('s2', 'Start /alfred-code:task-solve (Recommended)'), readOf(SOLVE)]), 2, 'a plugin-prefixed command');
  assert.equal(heldOn('start-win', [waiver, ...startAsk('s3', 'Start /task-solve (Recommended)'), readOf('C:\\p\\.claude\\skills\\task-solve\\SKILL.md')]), 2, 'a Windows path');
  assert.equal(heldOn('start-fields', [waiver, ...startAsk('s4', 'Start /task-solve (Recommended)'), readOf(SOLVE)],
    'All seven cards are built.\nResult: 7 cards - docs/plans/x.md\nProgress: 6 of 6 steps\nLeftovers: none'), 0, 'the fields clear it');
  // today's verdict, kept
  assert.equal(heldOn('start-none', [waiver, readOf(SOLVE)]), 0, 'a read of the flow with no pick opens nothing');
  assert.equal(heldOn('start-direct', [waiver, ...startAsk('s5', 'Proceed direct (Recommended)'), readOf(SOLVE)]), 0, 'another pick opens nothing');
  assert.equal(heldOn('start-cross', [waiver, ...startAsk('s6', 'Start /task-solve-cross (Recommended)'), readOf(SOLVE)]), 0, 'the cross command stays the user\'s to type');
  assert.equal(heldOn('start-typed', [waiver, ...startAsk('s7', 'Start /task-solve (Recommended)'), typed('never mind, do it by hand'), readOf(SOLVE)]), 0, 'a typed prompt after the pick disarms it');
  assert.equal(heldOn('start-other', [waiver, ...startAsk('s8', 'Start /task-solve (Recommended)'), readOf('/p/stack/skills/task-design/SKILL.md')]), 0, 'another skill read');
  const quoted = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'qz',
    content: 'assert.match(x, /Your questions have been answered: "Q"="Start /task-solve (Recommended)"/)' }] } };
  assert.equal(heldOn('start-quoted', [waiver, quoted, readOf(SOLVE)]), 0, 'the words quoted in a tool result are no pick');
});
