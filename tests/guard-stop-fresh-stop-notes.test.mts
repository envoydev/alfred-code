// guard-stop-fresh suite, part 'stop-notes' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { runIn, transcript, assistantRow, logEnv, close, ctxOf, askIn, oneQ, type Result } from './guard-stop-fresh-fixture.mts';

test('guard-stop-contract: the prose written before an ask is checked for house voice', () => {
  // communication-reminder.js reads the turn's FINAL text only, so prose that ends on a tool call is
  // never scanned: measured 5 em-dashes in a report that preceded an AskUserQuestion, plus two more
  // bundles. This is the injection-only surface that reaches it - it never denies.
  const withDash = transcript('ask-dash', [
    { type: 'user', message: { role: 'user', content: 'run the update' } },
    assistantRow('d1', 'The refresh landed — no migrations, prune list empty.', { cache_read_input_tokens: 900 }),
  ]);
  assert.match(ctxOf(askIn(withDash, oneQ)), /before the ask just answered carries an em-dash/i, 'the mid-turn em-dash is named, for the rest of the turn');
  const clean = transcript('ask-clean', [
    { type: 'user', message: { role: 'user', content: 'run the update' } },
    assistantRow('c1', 'The refresh landed - no migrations, prune list empty.', { cache_read_input_tokens: 900 }),
  ]);
  assert.equal(ctxOf(askIn(clean, oneQ)), '', 'a single dash in the same sentence emits nothing at all');
  // and the turn boundary holds: an em-dash from a PREVIOUS turn is not this turn's to fix
  const older = transcript('ask-older', [
    assistantRow('o1', 'An older answer — with a dash.', { cache_read_input_tokens: 900 }),
    { type: 'user', message: { role: 'user', content: 'now do the next one' } },
    assistantRow('o2', 'Applied it; the suite is green.', { cache_read_input_tokens: 900 }),
  ]);
  assert.equal(ctxOf(askIn(older, oneQ)), '', "a previous turn's dash is not re-raised");
});
test('guard-stop-contract: a solve-task stop is reminded of its three named fields', () => {
  // Measured across the collection: 13 sessions loaded the Result / Progress / Leftovers stop
  // contract, 5 used the fields even once, across 109 asks - one session missed all 12 of its stops.
  const cycle = (name: string, text: string) => transcript(name, [
    { type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } },
    assistantRow(name, text, { cache_read_input_tokens: 900 }),
  ]);
  assert.match(ctxOf(askIn(cycle('sf-bare', 'Task 2 landed, tests green.'), oneQ)), /Result:.*Progress:.*Leftovers:/s,
    'a solve-task stop with no fields anywhere is reminded');
  // (the first stop also owes its `Size:` receipt - audit 2026-10-10, T4 cross-track)
  assert.equal(ctxOf(askIn(cycle('sf-fields',
    'Size: small - one module\nResult:    task 2 landed - docs/plans/csv.md - review: task-verify-code - clean\nProgress:  4 of 6 steps\nLeftovers: none'), oneQ)), '',
    'the stamped fields clear it');
  assert.equal(ctxOf(askIn(cycle('sf-bold',
    '**Size:** small - one module\n**Result:** task 2 landed - review: task-verify-code - clean\n**Progress:** 4 of 6 steps\n**Leftovers:** none'), oneQ)), '',
    'the markdown-bold variant 5 of 13 sessions actually wrote satisfies the format');
  // M7 (Task 22 fix round 1): on the plugin route the slash command is recorded with its plugin prefix.
  const prefixed = transcript('sf-plugin', [
    { type: 'user', message: { role: 'user', content: '<command-name>/alfred-code:task-solve</command-name>' } },
    assistantRow('sf-plugin', 'Task 2 landed, tests green.', { cache_read_input_tokens: 900 }),
  ]);
  assert.match(ctxOf(askIn(prefixed, oneQ)), /Result:.*Progress:.*Leftovers:/s,
    'a plugin-prefixed solve-task slash command is a solve-task cycle too');
  const notACycle = transcript('sf-none', [
    { type: 'user', message: { role: 'user', content: 'fix the failing test' } },
    assistantRow('n1', 'Fixed it; the suite is green.', { cache_read_input_tokens: 900 }),
  ]);
  assert.equal(ctxOf(askIn(notACycle, oneQ)), '', 'an ordinary session is never asked for a flow stamp it does not run');
});
test('guard-stop-contract: a solve-task stop MBs after its slash marker is still a cycle stop (audit 2026-10-10 C01)', () => {
  // 17 sessions: the marker sat at the transcript's head and the first stop 0.5-3MB later, past the 256KB tail
  // solveTaskCycle() read - 0 of N stops carried the fields and the note never fired (0 of 12 in 5e550019).
  const pad = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'user', message: { role: 'user',
    content: [{ type: 'tool_result', tool_use_id: `p${i}`, content: 'x'.repeat(100 * 1024) }] } }));
  const marker = { type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } };
  const far = transcript('sf-far', [marker, ...pad(9), assistantRow('far', 'Design done, the plan is written.', { cache_read_input_tokens: 900 })]);
  assert.ok(fs.statSync(far).size > 900 * 1024, 'the marker sits ~900KB behind the ask');
  assert.match(ctxOf(askIn(far, oneQ)), /THREE named fields/, 'a stop far past the marker is still reminded');
  const env = logEnv();
  assert.match(ctxOf(askIn(far, oneQ, env)), /THREE named fields/, '... and again from the kept answer');
  // A marker only QUOTED in a tool result (a sed over a test file, a transcript dump) is no run.
  const quoted = transcript('sf-quoted', [
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'fixture: <command-name>/task-solve</command-name>' }] } },
    assistantRow('q', 'Read the fixture.', { cache_read_input_tokens: 900 }),
  ]);
  assert.equal(ctxOf(askIn(quoted, oneQ)), '', 'a quoted marker is not a cycle');
  // The kept answer reads only what was appended: a miss, then the flow typed later in the same session, is a cycle.
  const grows = transcript('sf-grows', [{ type: 'user', message: { role: 'user', content: 'fix the test' } }, assistantRow('g1', 'Fixed.', { cache_read_input_tokens: 900 })]);
  const genv = logEnv();
  assert.equal(ctxOf(askIn(grows, oneQ, genv)), '', 'no flow yet');
  fs.appendFileSync(grows, [marker, ...pad(3), assistantRow('g2', 'Design done.', { cache_read_input_tokens: 900 })].map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.match(ctxOf(askIn(grows, oneQ, genv)), /THREE named fields/, 'the appended marker is found past the recorded miss');
  // The fields written INLINE in a one-line question (session 5e550063, 5 of 5 compliant asks) satisfy the contract.
  const inline = [{ question: 'Size: standard - two modules. Result: design done - docs/plans/x.md. Progress: 1 of 6 steps. Leftovers: none. Continue to the plan audit?',
    options: [{ label: 'Continue (Recommended)', description: 'run the gate' }, { label: 'Stop', description: 'hold' }] }];
  assert.equal(ctxOf(askIn(far, inline)), '', 'inline fields after a sentence boundary count');
});
// Usage audit 2026-11-03 U08: every ask after the cycle closed and the user typed on carried the three-field note (6 of 6
// in one session). Past the cycle no ask is a flow stop until a new cycle's marker.
test('guard-stop-contract (U08): no flow field notes past a completed cycle and a typed turn, until a new cycle\'s marker', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  const completed = { type: 'assistant', message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
    input: { file_path: '/p/.alfred/docs/plans/2026-11-03-x.md', old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-11-03' } }] } };
  const cycle = [marker, assistantRow('d', 'Design done.', { cache_read_input_tokens: 900 }), completed];
  const after = typed('what does the retry setting do now?');
  const reply = assistantRow('r', 'It retries three times, then fails the job.', { cache_read_input_tokens: 900 });
  assert.equal(ctxOf(askIn(transcript('u08-past', [...cycle, after, reply]), oneQ)), '', 'an ask past the cycle is no stop - no fields, no receipts');
  // the cycle's own close, before any typed turn, is still a stop and still told
  assert.match(ctxOf(askIn(transcript('u08-close', [...cycle, reply]), oneQ)), /THREE named fields[\s\S]*notes purged/, 'the close ask before a typed turn keeps its notes');
  // a new cycle's marker re-arms them - typed, or the flow's Skill call
  assert.match(ctxOf(askIn(transcript('u08-typed-marker', [...cycle, after, reply, marker, assistantRow('d2', 'Design done.', { cache_read_input_tokens: 900 })]), oneQ)),
    /THREE named fields/, 'a typed /task-solve after the stamp opens a new cycle');
  const skill = { type: 'assistant', message: { id: 'sk', content: [{ type: 'tool_use', id: 'sk1', name: 'Skill', input: { skill: 'alfred-code:task-solve' } }] } };
  assert.match(ctxOf(askIn(transcript('u08-skill-marker', [...cycle, after, skill, assistantRow('d3', 'Design done.', { cache_read_input_tokens: 900 })]), oneQ)),
    /THREE named fields/, "the flow's Skill call after the stamp opens a new cycle");
  // the review of 2026-11-03: new scope re-enters at step 1 through task-design (task-solve SKILL.md), never task-solve
  // itself, so a step skill called after the typed turn is the new cycle too - its first stop owes the fields and Size:
  for (const step of ['alfred-code:task-design', 'task-verify-plan', 'alfred-code:task-implement']) {
    const call = { type: 'assistant', message: { id: `st-${step}`, content: [{ type: 'tool_use', id: `st1-${step}`, name: 'Skill', input: { skill: step } }] } };
    const ctx = ctxOf(askIn(transcript(`u08-step-${step.replace(/\W/g, '')}`, [...cycle, typed('now also add the retry setting'), call, assistantRow('d4', 'Design done.', { cache_read_input_tokens: 900 })]), oneQ));
    assert.match(ctx, /THREE named fields/, `${step} after new scope opens the next cycle`);
    if (step.endsWith('task-design')) assert.match(ctx, /`Size: /, "the new cycle's first stop owes its Size line");
  }
  // a step skill called BEFORE the typed turn is the closed cycle's own, never a re-arm
  const late = { type: 'assistant', message: { id: 'st-old', content: [{ type: 'tool_use', id: 'st-old1', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  assert.equal(ctxOf(askIn(transcript('u08-step-before', [marker, assistantRow('d5', 'Design done.', { cache_read_input_tokens: 900 }), late, completed, after, reply]), oneQ)), '',
    'a step call inside the finished cycle re-arms nothing');
});
test('guard-stop-contract: an answer a few calls back is still just answered, in either wording (audit 2026-10-10 C01)', () => {
  const answer = (id: string, text: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
  const ask = (id: string) => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: oneQ } }], usage: { cache_read_input_tokens: 900 } } });
  const call = (id: string, out: string) => [
    { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'docker desktop stop' } }], usage: { cache_read_input_tokens: 900 } } },
    answer(id, out),
  ];
  const stopOn = (tp: string, text: string) => runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp, last_assistant_message: text }, { env: logEnv() });
  const closeText = 'Docker has quit. The diff stays as you chose - say the word when you want it committed.';
  // 5e550059: one Bash call (7.6KB of rows) put the answer past the 8KB tail and the restating close was blocked.
  const oneCall = transcript('aj-one', [
    { type: 'user', message: { role: 'user', content: 'finish the feature' } }, ask('a1'),
    answer('a1', 'Your questions have been answered: "Commit now?"="Hold - review the diff first". You can now continue.'),
    ...call('b1', 'exit=0\n' + 'y'.repeat(12 * 1024)),
  ]);
  assert.equal(stopOn(oneCall, closeText).status, 0, 'one call after the answer is still just answered');
  // 5e550041: a free-text answer is worded 'The user answered:' - its acknowledgement was blocked 4s later.
  const freeText = transcript('aj-free', [
    { type: 'user', message: { role: 'user', content: 'go on' } }, ask('a2'),
    answer('a2', 'The user answered: "Sign in as the customer?"="Disable automode". Read the answers carefully.'),
  ]);
  assert.equal(stopOn(freeText, closeText).status, 0, 'a free-text answer counts');
  // ... and a decision put in prose after real work since the answer is a new decision, judged as before.
  const worked = transcript('aj-worked', [
    { type: 'user', message: { role: 'user', content: 'finish the feature' } }, ask('a3'),
    answer('a3', 'Your questions have been answered: "Next?"="Build it"'),
    ...call('c1', 'ok'), ...call('c2', 'ok'), ...call('c3', 'ok'), ...call('c4', 'ok'),
  ]);
  assert.equal(stopOn(worked, closeText).status, 2, 'four calls after the answer, the prose decision is held');
  const newTurn = transcript('aj-turn', [
    ask('a4'), answer('a4', 'Your questions have been answered: "Next?"="Build it"'),
    { type: 'user', message: { role: 'user', content: 'and now the docs' } },
  ]);
  assert.equal(stopOn(newTurn, closeText).status, 2, 'an answer from before the typed prompt is not this turn\'s');
});
// 2026-11-10 (the user's report on 2.9.0, task-solve): the stop's ask was rejected, the user typed a question, and the same
// ask came back with the three-field note and a `Repro:` note, though no step had run since. The notes speak only on a turn
// where the flow moved since the last answer or rejection: a step Skill call, a new marker or a source edit.
test('guard-stop-contract: no stop-field notes on a turn where no step advanced since the last answer', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  const ask = (id: string) => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: oneQ } }], usage: { cache_read_input_tokens: 900 } } });
  const answered = (id: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered: "Which next?"="Continue (Recommended)". You can now continue with these answers in mind.' }] } });
  const rejected = (id: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true,
    content: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed." }] } });
  const step = (id: string, skill: string) => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }], usage: { cache_read_input_tokens: 900 } } });
  const design = assistantRow('nd-1', 'Design done.', { cache_read_input_tokens: 900 });
  assert.equal(ctxOf(askIn(transcript('nostep-answered', [marker, design, ask('a1'), answered('a1'), assistantRow('nd-2', 'Both options cost one file.', { cache_read_input_tokens: 900 })]), oneQ)), '',
    'an answered ask, then nothing advanced: no field note');
  // the report's path: a step ran, its stop was rejected, the user typed a question, and the ask went out again - the re-ask
  // deny spends its once, so the second send reaches the notes
  const env = logEnv();
  const report = transcript('nostep-report', [marker, step('s1', 'alfred-code:task-design'), design, ask('a2'), rejected('a2'),
    typed('Why do you keep asking about next work?'), assistantRow('nd-3', 'Because the design stop is still open.', { cache_read_input_tokens: 900 })]);
  const first = askIn(report, oneQ, env);
  assert.equal(first.status, 'ask', 'the first re-send is the re-ask');
  assert.match(first.stdout, /"permissionDecision":"ask"/);
  assert.equal(ctxOf(askIn(report, oneQ, env)), '', 'the valve send carries no field note');
  assert.match(ctxOf(askIn(transcript('step-after', [marker, design, ask('a3'), answered('a3'), step('s2', 'task-verify-plan'), assistantRow('nd-4', 'The plan passes.', { cache_read_input_tokens: 900 })]), oneQ)),
    /THREE named fields/, 'a step Skill call after the answer: the note');
  assert.match(ctxOf(askIn(transcript('first-stop', [marker, design]), oneQ)), /`Size: /, "a cycle's first stop still owes its Size line");
});
test('guard-stop-contract: a plan read whole with its Repro section and a Completed line owes no Repro note', () => {
  const marker = { type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } };
  const read = (id: string, body: string) => [
    { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: '/p/.alfred/docs/plans/2026-11-10-cache.md' } }], usage: { cache_read_input_tokens: 900 } } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: body }] } },
  ];
  const open = '1→# Cache fix\n2→## Repro\n3→the stale read returns the old value\n';
  const done = assistantRow('rp-1', 'Read the plan.', { cache_read_input_tokens: 900 });
  assert.match(ctxOf(askIn(transcript('repro-open', [marker, ...read('r1', open), done]), oneQ)), /no `Repro:` line/, 'an open bug plan still owes it');
  assert.doesNotMatch(ctxOf(askIn(transcript('repro-closed', [marker, ...read('r2', `${open}4→Completed: 2026-11-09\n`), done]), oneQ)), /no `Repro:` line/, 'a closed one does not');
  assert.doesNotMatch(ctxOf(askIn(transcript('repro-closed-bold', [marker, ...read('r3', `${open}4→**Completed:** 2026-11-09\n`), done]), oneQ)), /no `Repro:` line/, 'the bold spelling too');
});
// PF1 (plan 2, Task 5): a plan folder closes on the engine's `complete ok` line in the result of its `complete` call - the
// same close the flat `Completed:` write gives every reader of it - and a folder plan path is a plan path for the Repro
// note, while a plan the script reported closed owes none (R25).
const pfCall = (id: string, command: string, out: string) => [
  { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }], usage: { cache_read_input_tokens: 900 } } },
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: out }] } },
];
const PF_CLOSED = 'plan-status: complete ok - plan csv (.alfred/docs/work/plans/csv/)\nCompleted: 2026-11-13T10:42Z\nResume: step 6 CLOSE - no task left\n';
const PF_COMPLETE = "node .claude/hooks/plan-status.js complete --plan .alfred/docs/work/plans/csv <<'EOF'\nsuite: npm test - 40 passed\nEOF";
test('PF1: the script\'s complete line closes the cycle for the re-offer (U13), the new-cycle ask (C08), U09 and U08', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const marker = typed('<command-name>/task-solve</command-name>');
  // U13: the re-offer after the close and a typed turn
  const floor = assistantRow('pf-floor', 'the first turn', { cache_creation_input_tokens: 20000 });
  const ask = (id: string, ctx: number) => ({ type: 'assistant', message: { id: `m-${id}`, usage: { cache_read_input_tokens: ctx }, content: [{ type: 'tool_use', id, name: 'AskUserQuestion',
    input: { questions: [{ question: 'Continue here or resume fresh?', header: 'Session', multiSelect: false,
      options: [{ label: 'Resume in a fresh session (Recommended)', description: 'x' }, { label: 'Continue here', description: 'y' }] }] } }] } });
  const declined = (id: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
    content: 'Your questions have been answered: "Continue here or resume fresh?"="Continue here". You can now continue with these answers in mind.' }] } });
  const reoffer = runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: transcript('pf-reoffer', [floor, typed('build the export'),
    ...pfCall('toolu_pfc', PF_COMPLETE, PF_CLOSED), ask('toolu_pa1', 400000), declined('toolu_pa1'), typed('now the docs page'),
    assistantRow('pf-c1', 'The docs page is written and linked from the index.', { cache_read_input_tokens: 450000 })]) }, { env: logEnv() });
  assert.equal(reoffer.status, 2, 'U13: the next turn past the trigger re-offers once');
  // C08: the new cycle's first ask is sent back once
  const base = [marker, assistantRow('pf-f', 'first', { cache_creation_input_tokens: 40000 }), ...pfCall('pf-w1', PF_COMPLETE, PF_CLOSED)];
  const hot = assistantRow('pf-h', 'Result: design done. Progress: 1 of 6 steps. Leftovers: none.', { cache_read_input_tokens: 362000 });
  const q = [{ question: 'Result: design done. Progress: 1 of 6 steps. Leftovers: none. Build it?', options: [{ label: 'Build (Recommended)', description: 'x' }, { label: 'Stop', description: 'y' }] }];
  const c08 = askIn(transcript('pf-nc-new', [...base, typed('now the manager view'), hot]), q, logEnv());
  assert.equal(c08.status, 'ask', 'C08: the new cycle\'s first ask is sent back');
  assert.match(c08.stderr, /add a fresh-session option to this first ask of a new cycle/);
  // U09: a plain question after the close opens no cycle; an ask naming a plan does
  const u09 = [...base, typed('which node do I have here?'), assistantRow('pf-h2', 'Node 24 is installed through nvm.', { cache_read_input_tokens: 362000 })];
  assert.equal(askIn(transcript('pf-u09-plain', u09), [{ question: 'Should I install Node 26 through nvm now?', options: [{ label: 'Install it now (Recommended)', description: 'nvm' }, { label: 'Leave it', description: 'stay' }] }], logEnv()).status, 0,
    'U09: a plain question opens no cycle');
  assert.equal(askIn(transcript('pf-u09-plan', u09), [{ question: 'How next?', options: [{ label: 'Write the plan first (Recommended)', description: 'a plan file' }, { label: 'Stop', description: 'hold' }] }], logEnv()).status, 'ask',
    'U09: an ask naming a plan still opens one');
  // U08: no field notes past the close and a typed turn
  const cycle = [marker, assistantRow('pf-d', 'Design done.', { cache_read_input_tokens: 900 }), ...pfCall('pf-w2', PF_COMPLETE, PF_CLOSED)];
  const reply = assistantRow('pf-r', 'It retries three times, then fails the job.', { cache_read_input_tokens: 900 });
  assert.equal(ctxOf(askIn(transcript('pf-u08-past', [...cycle, typed('what does the retry setting do now?'), reply]), oneQ)), '', 'U08: an ask past the cycle is no stop');
  assert.match(ctxOf(askIn(transcript('pf-u08-close', [...cycle, reply]), oneQ)), /THREE named fields[\s\S]*notes purged/, 'U08: the close ask before a typed turn keeps its notes');
});
test('PF1: a folder plan path owes the Repro note; a plan the script reported closed does not (R25)', () => {
  const marker = { type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } };
  const read = (id: string, file: string, body: string) => [
    { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: `/p/.alfred/docs/work/plans/${file}` } }], usage: { cache_read_input_tokens: 900 } } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: body }] } },
  ];
  const open = '1→# Cache fix\n2→## Repro\n3→the stale read returns the old value\n';
  const done = assistantRow('pf-rp', 'Read the plan.', { cache_read_input_tokens: 900 });
  assert.match(ctxOf(askIn(transcript('pf-repro-folder', [marker, ...read('r1', 'csv/csv.md', open), done]), oneQ)), /no `Repro:` line/, 'the folder path is a plan path');
  const resumed = pfCall('pf-rs', 'node .claude/hooks/plan-status.js resume --plan csv',
    `plan-status: resume ok - plan csv (.alfred/docs/work/plans/csv/)\nCompleted: 2026-11-13T10:42Z\n## Repro\nthe stale read\n`);
  assert.doesNotMatch(ctxOf(askIn(transcript('pf-repro-resume', [marker, ...resumed, done]), oneQ)), /no `Repro:` line/, 'the resume result carries Completed:');
  assert.doesNotMatch(ctxOf(askIn(transcript('pf-repro-closed', [marker, ...resumed, ...read('r2', 'csv/csv.md', open), done]), oneQ)), /no `Repro:` line/,
    'R25: the Markdown of a plan the script reported closed');
  assert.match(ctxOf(askIn(transcript('pf-repro-other', [marker, ...resumed, ...read('r3', 'other/other.md', open), done]), oneQ)), /no `Repro:` line/,
    'another plan still owes it');
});
