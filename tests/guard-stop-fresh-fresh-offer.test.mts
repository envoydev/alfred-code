// guard-stop-fresh suite, part 'fresh-offer' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { TMP, asResult, runIn, transcript, assistantRow, ctxRows, logEnv, ctxOf, askIn, oneQ, type Row, type Env } from './guard-stop-fresh-fixture.mts';

// ---------------------------------------------------------------------------------------------
// 3. fresh-offer-phrase-exempt - the offer skipped itself on any mention of the phrase
// ---------------------------------------------------------------------------------------------
test('guard-stop-contract: only a close that OFFERS the fresh session skips the offer', () => {
  const at = (name: string, ctx: number, text: string) => transcript(name, ctxRows(name, ctx, text));
  const stop = (tp: string) => runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp }, { env: logEnv() }).status;

  assert.equal(stop(at('fx-mention', 500000,
    'The audit is written to docs/audit.md. Worth auditing this run itself later from a fresh session, with the transcript open.')), 2,
    'a close that merely NAMES a fresh session skipped its own overdue offer: 9 messages and 5.08M cache-read followed');
  assert.equal(stop(at('fx-offer', 500000,
    'Done. Worth continuing in a fresh session from the plan file.')), 0,
    'a close that offers to continue THIS work there is left alone');
  assert.equal(stop(at('fx-resume', 500000,
    'Task 4 landed. Resume in a fresh session with the block below and I pick up at task 5.')), 0,
    'the mandated resume wording is an offer');
  assert.equal(stop(at('fx-run', 500000, 'Run `/alfred-code:capture-awareness` in a new session - answer refresh there.')), 0,
    "the imperative 'Run ... in a new session' hands the work over (5e550124)");
  assert.equal(stop(at('fx-run-noun', 500000, 'The audit is written. A separate run from a fresh session would be worth it later.')), 2,
    "'run' as a noun only recommends");
});
// 5e550124: a skill's own gate asked the fresh-session choice, the user answered, and the block forced the same ask again.
test('guard-stop-contract: a fresh-session ask answered this turn is not asked again', () => {
  const stop = (tp: string) => runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp }, { env: logEnv() }).status;
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const ask = (id: string, question: string, labels: string[]): { type: string; message: Row } => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion',
    input: { questions: [{ question, header: 'Session choice', multiSelect: false, options: labels.map((label: string) => ({ label, description: 'x' })) }] } }] } });
  const answer = (id: string, picked: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
    content: `Your questions have been answered: "Where should the capture run?"="${picked}". You can now continue with these answers in mind.` }] } });
  const floor = assistantRow('fa-floor', 'the first turn', { cache_creation_input_tokens: 20000 });
  const closeRow = (text: string) => assistantRow('fa-close', text, { cache_read_input_tokens: 500000 });
  const CLOSE = 'Acknowledged - the capture goes ahead where you picked.';
  const fresh = (name: string, ...rows: Row[]) => stop(transcript(name, [floor, typed('capture the architecture'), ...rows, closeRow(CLOSE)]));
  assert.equal(fresh('fa-answered', ask('t1', 'Where should the capture run?', ['Fresh session (Recommended)', 'Continue here anyway']), answer('t1', 'Fresh session (Recommended)')), 0,
    'the answered fresh-session ask settles it');
  assert.equal(fresh('fa-continue', ask('t2', 'Where should the capture run?', ['Fresh session (Recommended)', 'Continue here anyway']), answer('t2', 'Continue here anyway')), 0,
    "'continue here' is an answer too");
  assert.equal(fresh('fa-question', ask('t3', 'Start a new session for the capture?', ['Yes (Recommended)', 'No']), answer('t3', 'No')), 0, 'the phrase in the question');
  // the nearby stalls still get the offer
  assert.equal(fresh('fa-other', ask('t4', 'Which module first?', ['Api (Recommended)', 'Web']), answer('t4', 'Api (Recommended)')), 2, 'an unrelated ask');
  assert.equal(fresh('fa-open', ask('t5', 'Where should the capture run?', ['Fresh session (Recommended)', 'Continue here'])), 2, 'an ask never answered');
  // An ask answered in an EARLIER turn counts as the last offer at the carry it was made at (audit 2026-10-11 SD11,
  // 5e550015: 'Continue in fresh session' answered at 435.6k, the next turn's close carrying the asked-for resume prompt
  // was blocked at 438.8k and the re-ask denied by the user): re-offered only past the 1.5x re-offer step.
  const askAt = (id: string, ctx: number) => { const row = ask(id, 'Where should the capture run?', ['Fresh session (Recommended)', 'Continue here']); row.message.usage = { cache_read_input_tokens: ctx }; return row; };
  assert.equal(stop(transcript('fa-earlier', [floor, askAt('t6', 200000), answer('t6', 'Continue here'), typed('now the next module'), closeRow(CLOSE)])), 2,
    'an ask answered in an EARLIER turn at well under the carry: offered again');
  assert.equal(stop(transcript('fa-earlier-near', [floor, askAt('t8', 435642), answer('t8', 'Fresh session (Recommended)'), typed('create me a prompt for the next session'), closeRow(CLOSE)])), 0,
    '5e550015: answered one typed turn back at nearly this carry - not asked again');
  assert.equal(stop(transcript('fa-earlier-bare', [floor, ask('t9', 'Where should the capture run?', ['Fresh session (Recommended)', 'Continue here']), answer('t9', 'Continue here'), typed('next'), closeRow(CLOSE)])), 2,
    'an earlier ask with no readable carry sets no step');
  const feedback = typed('Stop hook feedback:\n[guard-stop-contract.js]: The work in this turn is finished ...');
  assert.equal(fresh('fa-after-block', feedback, ask('t7', 'Where should we continue?', ['Resume in a fresh session (Recommended)', 'Continue here']),
    answer('t7', 'Continue here')), 0, "the hook's own feedback row is no typed prompt");
});
// Usage audit 2026-11-03 U13: an offer declined while a plan cycle closed held the next scope at the full carry - the
// 1.5x step since the decline outlived the cycle it was made in. After a plan's Completed stamp a declined offer counts as
// spent only until the next typed turn; that turn's clean close past the trigger re-offers once, then the step applies.
test('guard-stop-contract: after a Completed stamp and a typed turn, a declined offer is re-made once (usage audit 2026-11-03 U13)', () => {
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const floor = assistantRow('pc-floor', 'the first turn', { cache_creation_input_tokens: 20000 });
  const completed = { type: 'assistant', message: { id: 'm-done', content: [{ type: 'tool_use', id: 'toolu_done', name: 'Edit',
    input: { file_path: path.join(TMP, 'proj', '.alfred', 'docs', 'work', 'plans', 'export.md'), old_string: 'Resume: next task 3', new_string: 'Resume: done\n\nCompleted: 2026-11-03' } }] } };
  const edited = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_done', content: 'The file has been updated.' }] } };
  const ask = (id: string, ctx: number) => ({ type: 'assistant', message: { id: `m-${id}`, usage: { cache_read_input_tokens: ctx }, content: [{ type: 'tool_use', id, name: 'AskUserQuestion',
    input: { questions: [{ question: 'Continue here or resume fresh?', header: 'Session', multiSelect: false,
      options: [{ label: 'Resume in a fresh session (Recommended)', description: 'x' }, { label: 'Continue here', description: 'y' }] }] } }] } });
  const declined = (id: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
    content: 'Your questions have been answered: "Continue here or resume fresh?"="Continue here". You can now continue with these answers in mind.' }] } });
  const closeAt = (id: string, ctx: number) => assistantRow(id, 'The docs page is written and linked from the index.', { cache_read_input_tokens: ctx });
  const stop = (tp: string, env?: Env) => runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp }, { env: env || logEnv() });
  const cycle = [floor, typed('build the export'), completed, edited, ask('toolu_a1', 400000), declined('toolu_a1')];

  // the declined offer, then a typed turn: re-made once though 450k is under 1.5x of 400k
  const env = logEnv();
  const rows = [...cycle, typed('now the docs page'), closeAt('pc-c1', 450000)];
  const tp = transcript('pc-reoffer', rows);
  const first = stop(tp, env);
  assert.equal(first.status, 2, 'the next turn past the trigger re-offers once');
  assert.match(first.stderr, /The work in this turn is finished/);
  assert.match(first.stderr, /'Resume in a fresh session \(Recommended\)'/);
  assert.match(first.stderr, /Put your whole last answer again as text right before the question/);
  assert.doesNotMatch(first.stderr, /Add nothing else/, 'the report is not left behind the question');
  assert.ok(first.stderr.length <= 900, `${first.stderr.length} characters`);
  // declined again, and the next typed turn falls back to the 1.5x step
  fs.writeFileSync(tp, [...rows, ask('toolu_a2', 452000), declined('toolu_a2'), typed('and the readme'), closeAt('pc-c2', 470000)].map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.equal(stop(tp, env).status, 0, 'the second decline in the same cycle: the 1.5x step again');
  fs.writeFileSync(tp, [...rows, typed('and the readme'), closeAt('pc-c3', 480000)].map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.equal(stop(tp, env).status, 0, 'the re-offer is spent for the cycle: 480k under 1.5x of the 450k block');
  assert.equal(fs.readFileSync(path.join(env.ALFRED_CODE_HOOK_LOG_DIR, `guard-stop-fresh-${tp.replace(/[^a-zA-Z0-9]/g, '_').slice(-80)}.cycle`), 'utf8').trim() !== '', true,
    'the marker names the stamp the re-offer was spent on');

  assert.equal(stop(transcript('pc-same', [...cycle, closeAt('pc-c4', 450000)])).status, 0, 'the same turn as the decline: no re-offer');
  assert.equal(stop(transcript('pc-none', [floor, typed('build the export'), ask('toolu_a3', 400000), declined('toolu_a3'), typed('now the docs page'), closeAt('pc-c5', 450000)])).status, 0,
    'no Completed stamp: the 1.5x step');
  assert.equal(stop(transcript('pc-after', [floor, typed('build the export'), completed, edited, typed('now the docs page'), ask('toolu_a4', 400000), declined('toolu_a4'),
    typed('and the readme'), closeAt('pc-c6', 450000)])).status, 0, 'a fresh-session choice made after the typed turn stands');
  assert.equal(stop(transcript('pc-under', [...cycle, typed('now the docs page'), closeAt('pc-c7', 170000)])).status, 0, 'under the trigger: no offer');
  // the Stop's own block declined before the stamp counts the same way
  const blockEnv = logEnv();
  const tb = transcript('pc-block', [floor, typed('build the export'), completed, edited, typed('now the docs page'), closeAt('pc-c8', 450000)]);
  fs.writeFileSync(path.join(blockEnv.ALFRED_CODE_HOOK_LOG_DIR, `guard-stop-fresh-${tb.replace(/[^a-zA-Z0-9]/g, '_').slice(-80)}.blocked`), '400000');
  assert.equal(stop(tb, blockEnv).status, 2, "the Stop's own block at 400k, then the stamp and a typed turn: re-offered once");
});
test('guard-stop-contract: the fresh-session offer waits while work this session launched is out (audit 2026-10-10 C09)', () => {
  // 5e550036: the offer said 'the work in this turn is finished' 3s after a verifier launched; the resume was picked,
  // the seat killed after one message and re-dispatched later.
  const tp = transcript('bg-defer', ctxRows('bg-defer', 500000, 'The review seat is out; the build itself is complete.'));
  const stop = (tasks: Row[]) => runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp, background_tasks: tasks }, { env: logEnv() }).status;
  assert.equal(stop([{ id: 'a1', type: 'subagent', status: 'running', description: 'verify' }]), 0, 'a running seat defers the offer');
  assert.equal(stop([]), 2, 'an empty registry makes it');
});
test('guard-stop-contract: an ask that sends the user to type into Other, or marks no recommendation, is sent back once (audit 2026-10-10 C26)', () => {
  const tp = transcript('ask-c26', [assistantRow('c26', 'ok', { cache_read_input_tokens: 900 })]);
  // 5e550071: 'Paste ids in Other (Recommended)' returned only its label three times
  const other = [{ question: 'The staging Google client ids?', options: [{ label: 'Paste ids in Other (Recommended)', description: 'Type both ids in the Other field' }, { label: 'Defer', description: 'later' }] }];
  const env = logEnv();
  const r = askIn(tp, other, env);
  assert.equal(r.status, 'ask', 'denied once');
  assert.match(r.stderr, /returns only its LABEL/);
  assert.equal(askIn(tp, other, env).status, 0, 're-sent, it passes - never a loop');
  // 5e550064: two questions with no (Recommended) option
  const bare = [{ question: 'What should a Manager see?', options: [{ label: 'Hidden entirely', description: 'x' }, { label: 'Read-only', description: 'y' }] }];
  const u = askIn(tp, bare);
  assert.equal(u.status, 'ask');
  assert.match(u.stderr, /without exactly one option marked '\(Recommended\)'/);
  assert.equal(askIn(tp, [{ ...bare[0], multiSelect: true }]).status, 0, 'a multi-select question takes no single recommendation');
  assert.equal(askIn(tp, [{ question: 'Which file?', options: [{ label: 'a.js', description: 'x' }] }]).status, 0, 'one option is nothing to rank');
  assert.equal(askIn(tp, [{ question: 'Go?', options: [{ label: 'Yes (recommended)', description: 'x' }, { label: 'No', description: 'y' }] }]).status, 0, 'the mark in any case');
  const second = askIn(tp, [{ question: 'Ship?', options: [{ label: 'Hold', description: 'x' }, { label: 'Ship (Recommended)', description: 'y' }] }]);
  assert.equal(second.status, 'ask', 'the marked option goes first');
  assert.match(second.stderr, /listed first/);
  // B8 (session audit 2026-11-27): the unmarked escape is gone. A question that says no option is recommended is denied
  // too, and the reason names the mark and the 'waits for you:' form that replaced it.
  const noDefault = askIn(tp, [{ ...bare[0], question: 'What should a Manager see? No option is recommended: the two rules contradict.' }]);
  assert.equal(noDefault.status, 'ask', 'a question saying why none is recommended is denied like any unmarked ask');
  assert.match(noDefault.stderr, /without exactly one option marked '\(Recommended\)'/);
  assert.match(noDefault.stderr, /'\(Recommended\)' and list it first/, 'the reason names the mark');
  assert.match(noDefault.stderr, /'waits for you: <why>'/, 'and the wait form');
  assert.doesNotMatch(noDefault.stderr, /no option is recommended: <why>/, 'the old form is no longer offered');
  // C9 (session audit 2, N07, N08): the hook lists the same wait kinds as the interaction rule.
  assert.match(noDefault.stderr, /a hard stop, a rule every later session follows, privacy or another person's data or access, money, deleting data on the user's machine that the user did not name and this run did not make, an act that cannot be undone - still marks/, 'the wait kinds match the rule');
  assert.doesNotMatch(noDefault.stderr, /other people's data or privacy/, 'the old wait list is gone');
  assert.equal(askIn(tp, [{ ...bare[0], question: 'waits for you: a hard stop. What should a Manager see?', options: [{ label: 'Hidden entirely (Recommended)', description: 'x' }, { label: 'Read-only', description: 'y' }] }]).status, 0,
    'a waits-for-you ask with one marked pick passes the mark check');
  assert.equal(askIn(tp, [{ ...bare[0], question: 'waits for you: a hard stop. What should a Manager see?' }]).status, 'ask', 'the wait form with no mark is denied');
  assert.equal(askIn(tp, [{ question: 'Ship? None is recommended.', options: [{ label: 'Hold (Recommended)', description: 'x' }, { label: 'Ship (Recommended)', description: 'y' }] }]).status, 'ask',
    'two marks are still denied');
});
test('ctxOf reads a note from a pass only - a block is a failure, so an empty-note assert cannot pass on one', () => {
  const blocked = (decision: string) => asResult({ status: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, additionalContext: 'text' } }) });
  assert.throws(() => ctxOf(blocked('ask')), assert.AssertionError, 'an ask');
  assert.throws(() => ctxOf(blocked('deny')), assert.AssertionError, 'a deny');
  assert.throws(() => ctxOf(asResult({ status: 2, stdout: '', stderr: 'blocked' })), assert.AssertionError, 'an exit 2');
  assert.strictEqual(ctxOf(asResult({ status: 0, stdout: '', stderr: '' })), '', 'a pass with no output');
  assert.strictEqual(ctxOf(asResult({ status: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'a note' } }) })), 'a note', 'a pass with a note');
});
const ts = (h: number) => new Date(Date.UTC(2026, 8, 20, h, 0, 0)).toISOString();
test('guard-stop-contract: the fresh-session note carries the two absolute numbers, not a ratio', () => {
  const tp = transcript('ask-nums', [
    assistantRow('nf', 'the first turn', { cache_creation_input_tokens: 90000 }),
    { type: 'assistant', message: { id: 'nc', model: 'claude-opus-5', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 500000 } } },
  ]);
  const note = ctxOf(askIn(tp, oneQ, logEnv()));
  assert.match(note, /500k/, 'the carry this session pays per message');
  assert.match(note, /90k/, "this session's own cold floor - the number a resume restarts at");
  assert.match(note, /400k/, 'and the trigger it crossed');
  assert.doesNotMatch(note, /80-105k/, 'the generic range is gone - the skill step needs THIS session\'s numbers');
  assert.match(note, /This session carries ~500k tokens per message; with the cache warm \(5m TTL\) a turn re-reads it at 0\.1x the input price\. A fresh session restarts at ~90k, written new at 1\.25x, and pays back in about 3 messages\./,
    'the paying text, priced with the cache warm');
  assert.doesNotMatch(note, /re-sends all of it/, 'no re-send claim');
});
test('guard-stop-contract: a long or idle run offers the fresh session before the context trigger', () => {
  // Measured: 12 asks over 3h+ and a 2-day idle gap carried no fresh-session option and the resume
  // re-carried ~346k; the skill's own 'spans hours / resumes after an idle gap' clause is prose and
  // slipped in 3 of 3 bundles that tested it. The context trigger is untouched - this is the second
  // route to the same note, and it never denies.
  const rows = (name: string, hours: number, ctx: number) => transcript(name, [
    { ...assistantRow(`${name}-f`, 'the first turn', { cache_creation_input_tokens: 20000 }), timestamp: ts(0) },
    { ...assistantRow(name, 'ok', { cache_read_input_tokens: ctx }), timestamp: ts(hours) },
  ]);
  const long = ctxOf(askIn(rows('ask-long', 5, 120000), oneQ));
  assert.match(long, /resume in a fresh session/i, 'a five-hour cycle at 120k - under every trigger - is offered the resume');
  assert.match(long, /5\.0h/, '... and the note names the span it fired on');
  assert.equal(ctxOf(askIn(rows('ask-short', 1, 120000), oneQ)), '', 'a one-hour session is left alone');
  assert.equal(ctxOf(askIn(rows('ask-off', 5, 120000), oneQ, logEnv({ ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0' }))), '',
    '0 on the hours knob switches the route off');
  // Usage audit 2026-11-03 U16: the knob's default follows the prompt cache for the idle offer, and this clock note keeps
  // its own 2h then - the session span would otherwise meet a 5m cache life on nearly every ask. An hour count sets it.
  assert.equal(ctxOf(askIn(rows('ask-follow', 1, 120000), oneQ, logEnv({ ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: 'cache' }))), '',
    'the follow word: a one-hour session is still left alone');
  assert.match(ctxOf(askIn(rows('ask-follow-3', 3, 120000), oneQ, logEnv({ ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: 'cache' }))), /3\.0h/,
    'and three hours still offers');
  assert.match(ctxOf(askIn(rows('ask-half', 1, 120000), oneQ, logEnv({ ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0.5' }))), /1\.0h/,
    'an explicit 0.5 sets the clock route too');
  // The recoverable-share rule owns this route too: a carry that is mostly the install's own floor
  // buys nothing by resuming, however long the session has been open.
  const floorBound = transcript('ask-floorbound', [
    { ...assistantRow('fb-f', 'the first turn', { cache_creation_input_tokens: 100000 }), timestamp: ts(0) },
    { ...assistantRow('fb', 'ok', { cache_read_input_tokens: 120000 }), timestamp: ts(6) },
  ]);
  assert.equal(ctxOf(askIn(floorBound, oneQ)), '', 'six hours whose carry is 83% cold floor is not worth a resume');
});
// The cache-aware verdict (spec 2026-10-28, sections 1-3): claude-opus-5-5 reads at 0.05x, the 1h split writes at 2x and
// the payback window is 30, so over a 79k floor a fresh session pays back past a 211,600 carry - and never at ctx 0.
test('guard-stop-contract: the new-cycle deny, the post-answer note and the Stop offer go only where a fresh session pays back', () => {
  const F = 79000;
  const H1 = { cache_creation_input_tokens: F, cache_creation: { ephemeral_1h_input_tokens: F, ephemeral_5m_input_tokens: 0 } };
  const row = (id: string, text: string, usage?: Row | null, timestamp?: string) => ({ type: 'assistant', ...(timestamp ? { timestamp } : {}),
    message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text }], ...(usage ? { usage } : {}) } });

  // Check 10: a new cycle's first ask is sent back for a fresh option only where one pays.
  const completed = { type: 'assistant', message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
    input: { file_path: '/p/.alfred/docs/plans/2026-10-08-x.md', old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-10-08' } }] } };
  const cycle = (name: string, ctx: number) => transcript(name, [{ type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } },
    row('f', 'first', ctx ? H1 : null), completed, { type: 'user', message: { role: 'user', content: 'now the manager view' } },
    row('h', 'Result: design done. Progress: 1 of 6 steps. Leftovers: none.', ctx ? { cache_read_input_tokens: ctx } : null)]);
  const q = [{ question: 'Result: design done. Progress: 1 of 6 steps. Leftovers: none. Build it?', options: [{ label: 'Build (Recommended)', description: 'x' }, { label: 'Stop', description: 'y' }] }];
  assert.equal(askIn(cycle('pay-nc-100', 100000), q).status, 0, 'check 10: 100k does not pay back - no deny');
  assert.equal(askIn(cycle('pay-nc-0', 0), q).status, 0, 'check 10: no reading - no deny');
  const denied = askIn(cycle('pay-nc-250', 250000), q);
  assert.equal(denied.status, 'ask', 'check 10: 250k pays back - sent back');
  assert.match(denied.stderr, /add a fresh-session option to this first ask of a new cycle - This session carries ~250k tokens per message; with the cache warm \(1h TTL\) a turn re-reads it at 0\.05x the input price\. A fresh session restarts at ~79k, written new at 2x, and pays back in about 23 messages\./);
  assert.match(denied.stderr, /`Size:`/, 'the Size sentence stays');

  // The post-answer note on the clock route: open 3h, priced by the same verdict.
  const clock = (name: string, ctx: number) => transcript(name, [row(`${name}-f`, 'the first turn', H1, ts(0)), row(name, 'ok', { cache_read_input_tokens: ctx }, ts(3))]);
  assert.equal(ctxOf(askIn(clock('pay-clock-100', 100000), oneQ)), '', '3h at 100k: no note');
  assert.match(ctxOf(askIn(clock('pay-clock-250', 250000), oneQ)), /has been open 3\.0h[^]*This session carries ~250k tokens per message; with the cache warm \(1h TTL\)/, '3h at 250k: the note, priced');

  // The finished-turn Stop offer past the 1M tier's trigger.
  const stop = runIn('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: transcript('pay-stop', [row('s-f', 'the first turn', H1),
    row('s', 'Applied the change; tests pass.', { cache_read_input_tokens: 401000 })]) }, { env: logEnv({ ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '400000' }) });
  assert.equal(stop.status, 2, '401k past the 400k trigger pays back: the offer');
  assert.match(stop.stderr, /This session carries ~401k tokens per message; with the cache warm \(1h TTL\) a turn re-reads it at 0\.05x the input price\. A fresh session restarts at ~79k, written new at 2x, and pays back in about 12 messages\./);
  assert.doesNotMatch(stop.stderr, /re-sends all of it|NOT a tenth/);
});
// 2026-11-10: past the trigger, a question the user put at an open ask is answered first - the fresh-session offer waits
// for the next clean close with no open question (the user's report on 2.9.0: the offer rode every answer).
test('guard-stop-contract: the fresh-session offer waits while the user\'s question at an open ask is answered', () => {
  const ask = (id: string) => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question: 'Which follow-up?', options: [{ label: 'The cache fix (Recommended)', description: 'x' }, { label: 'The docs pass', description: 'y' }] }] } }] } });
  const ans = (id: string, text: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `Your questions have been answered: "Which follow-up?"="${text}". You can now continue with these answers in mind.` }] }, toolUseResult: { answers: { 'Which follow-up?': text } } });
  const statement = 'There are two issues: the stale cache read in the loader and the missing regression test for it.';
  const rows = (name: string, text: string) => [assistantRow(`${name}-floor`, 'the first turn of this session', { cache_creation_input_tokens: 20000 }), ask(`${name}-q`), ans(`${name}-q`, text),
    assistantRow(name, statement, { cache_read_input_tokens: 500000 })];
  const dir = fs.mkdtempSync(path.join(TMP, 'log-'));
  const asked = runIn('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'uq-fresh-1', transcript_path: transcript('uq-fresh-1', rows('uq-fresh-1', 'Tell me what issues you have found here?')), background_tasks: [] },
    { env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: dir } });
  assert.equal(asked.status, 0, asked.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'guard-stop-contract.log'), 'utf8'), /fresh-session offer deferred/);
  const picked = runIn('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'uq-fresh-2', transcript_path: transcript('uq-fresh-2', rows('uq-fresh-2', 'The docs pass')), background_tasks: [] }, { env: logEnv() });
  assert.equal(picked.status, 2, 'no open question: the offer is made');
});
