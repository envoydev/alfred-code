// guard-stop-fresh suite, part 'background-work' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import { transcript, assistantRow, close, launchRows, asyncAgent, bgBash, notice, fgBash, closeOver, reviewAgent, devServer, bgShell, R2_STATES, type Row, type Case } from './guard-stop-fresh-fixture.mts';

// ---------------------------------------------------------------------------------------------
// 2b. 2.1.6 H4 - a main-session close over its OWN live background work is a status line. Two closes
// were blocked in one orchestrating session (2026-09-29) while two async agents it had launched were
// still running and their reports were what would wake it; both are quoted verbatim below.
// ---------------------------------------------------------------------------------------------
const WAITING_CLOSE = "Both background reports are still being written, and nothing has been committed or cherry-picked yet.\n\n- **Waiting on:** `review-216-ab.md` (the A/B package's review) and `fix-216-install-report.md` (fixes for the corrupt-file cases F1 and F2). The install package is still running its temp-project cases.\n- **Done while waiting:** I rebuilt the skills-audit change list in `.superpowers/sdd/2026-09-29-audit/mirror-owed.md` from the fix reports. Only the install package's twin line is still missing.\n- **Next:** a watcher tells me when each file stops growing. Then I fix the A/B review's BLOCKER and MATERIAL findings in `fix216-ab` and dispatch the install package's review.";
const RUNNING_CLOSE = "The install package has finished: both corrupt-file bugs (F1 and F2) are fixed, 1200 of 1201 scoped tests pass (the one fail is a known environment issue), and lint is clean. Its review is now running.\n\n- **The review also checks two issues the package found:**\n  - a pre-existing bug where dropping macOS-desktop at local scope is undone by the next update;\n  - the cross-project write guard misreading the `/g` in `sed 's/../../g'` as a place it writes to.\n- **Still running:** the implementer fixing the A/B review findings (M70 PR test, M128 skill preload check).\n\nNothing needs your decision; I continue when either reports.";
const monitor = (id: string, taskId: string) => launchRows(id, 'Monitor', { command: 'tail -f log', description: 'watch' },
  `Monitor started (task ${taskId}, expires in 30m unless the source ends first). You will be notified on each event.`, { taskId });
const absorbed = (body: string) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: `<task-notification>\n${body}\n</task-notification>`, commandMode: 'task-notification' } });
test('guard-stop-contract: a main-session close over its own live background work is a status line (2.1.6 H4)', () => {
  const live = asyncAgent('toolu_ag1', 'a1b2c3');
  assert.equal(closeOver('h4-a', [...fgBash, ...live], WAITING_CLOSE).status, 0, 'the waiting close, an async agent still out');
  assert.equal(closeOver('h4-b', [...fgBash, ...live], RUNNING_CLOSE).status, 0, 'the running close, an async agent still out');
  assert.equal(closeOver('h4-bash', bgBash('toolu_bg1', 'bx9'), WAITING_CLOSE).status, 0, 'a run_in_background shell still open');
  const mon = monitor('toolu_mo1', 'bk77');
  assert.equal(closeOver('h4-mon', [...mon, absorbed('<task-id>bk77</task-id>\n<summary>Monitor event</summary>\n<event>one file landed</event>')], WAITING_CLOSE).status, 0,
    'a Monitor that delivered an event is still watching');
  // a tool result QUOTING a notice (a grep over a transcript) delivers nothing
  const quoted = launchRows('toolu_gr1', 'Bash', { command: 'grep task-notification t.jsonl' },
    '<task-notification>\n<task-id>a1b2c3</task-id>\n<tool-use-id>toolu_ag1</tool-use-id>\n<status>completed</status>\n</task-notification>', { stdout: '' });
  assert.equal(closeOver('h4-quoted', [...live, ...quoted], RUNNING_CLOSE).status, 0, 'a quoted notice is no completion');
});
test('audit 2026-10-08: the Stop payload\'s background_tasks registry is read before the lagging transcript', () => {
  // code.claude.com/docs/en/hooks 'Stop input': present when the task registry is reachable, empty when nothing is in flight
  const over = (name: string, rows: Row[], tasks?: Row[]) => close(WAITING_CLOSE, { transcript_path: transcript(name, [...rows, assistantRow(`${name}-close`, WAITING_CLOSE)]), background_tasks: tasks });
  assert.equal(over('bt-sub', fgBash, [{ id: 't1', type: 'subagent', status: 'running', description: 'review', agent_type: 'general-purpose' }]).status, 0,
    'a running subagent the transcript has not caught up with');
  assert.equal(over('bt-shell', fgBash, [{ id: 't2', type: 'shell', status: 'running', description: 'tests', command: 'npm test' }]).status, 0, 'a finite shell');
  assert.equal(over('bt-server', fgBash, [{ id: 't3', type: 'shell', status: 'running', description: 'dev', command: 'npm run dev' }]).status, 2, 'a server never reports back');
  assert.equal(over('bt-done', fgBash, [{ id: 't4', type: 'subagent', status: 'completed', description: 'review' }]).status, 2, 'a settled task is no live work');
  assert.equal(over('bt-empty', [...fgBash, ...asyncAgent('toolu_bt5', 'b5')], []).status, 2, 'an empty registry outranks a launch the transcript still shows open');
  assert.equal(over('bt-none', [...fgBash, ...asyncAgent('toolu_bt6', 'b6')], undefined).status, 0, 'with no registry the transcript decides, as before');
});
test('guard-stop-contract: the same closes with no live background work of their own still block (2.1.6 H4)', () => {
  // the measured case the branch exists for is untouched: done, a next action, nothing out to wake the session
  assert.equal(closeOver('h4-none-a', fgBash, WAITING_CLOSE).status, 2, 'nothing launched');
  assert.equal(closeOver('h4-none-b', fgBash, RUNNING_CLOSE).status, 2, 'nothing launched, and the running words alone decide nothing');
  const ended = [...asyncAgent('toolu_ag2', 'd4e5f6'), notice('<task-id>d4e5f6</task-id>\n<tool-use-id>toolu_ag2</tool-use-id>\n<status>completed</status>\n<summary>Agent finished</summary>')];
  assert.equal(closeOver('h4-ended', ended, RUNNING_CLOSE).status, 2, 'the agent reported already');
  const absorbedEnd = [...bgBash('toolu_bg2', 'bq1'), absorbed('<task-id>bq1</task-id>\n<tool-use-id>toolu_bg2</tool-use-id>\n<status>completed</status>')];
  assert.equal(closeOver('h4-absorbed', absorbedEnd, WAITING_CLOSE).status, 2, 'a completion absorbed mid-turn counts as arrived');
  const expired = [...monitor('toolu_mo2', 'bk88'), notice('<task-id>bk88</task-id>\n<event>[Monitor expired after 30m with 1 event delivered. Re-arm it if you still need the watch.]</event>')];
  assert.equal(closeOver('h4-expired', expired, WAITING_CLOSE).status, 2, 'an expired Monitor watches nothing');
  const sync = launchRows('toolu_sy1', 'Agent', { description: 'x', prompt: 'x', subagent_type: 'general-purpose' }, 'The review found two issues.', { status: 'completed' });
  assert.equal(closeOver('h4-sync', sync, RUNNING_CLOSE).status, 2, 'a foreground agent returned its report inline');
  // live work beside a hand-back to the USER is still a pending decision: the close must name the running work
  assert.equal(closeOver('h4-handback', asyncAgent('toolu_ag3', 'g7'), 'The refactor is done. Pushing it is the next step, whenever you are ready.').status, 2,
    'a stall on the user is not excused by an agent running elsewhere');
});
test('guard-stop-contract: work inherited from an earlier session makes the set unknown, and the words decide (2.1.6 H4)', () => {
  // Measured: the orchestrating session was a hand-off - its agents were launched in the session before, and their
  // notices arrived in this transcript naming ids it never launched. What else is still out cannot be read here.
  const inherited = [...fgBash, notice('<task-id>a69ff4</task-id>\n<tool-use-id>toolu_elsewhere</tool-use-id>\n<status>completed</status>')];
  assert.equal(closeOver('h4-inh-a', inherited, RUNNING_CLOSE).status, 0, "the running close: 'review is now running', 'when either reports'");
  assert.equal(closeOver('h4-inh-b', inherited, 'Task 3 is done. The seeder I started is still running, and nothing reports back on it.').status, 2,
    'the measured stall still blocks');
});
test('guard-stop-contract: with no transcript to read, the running noun and the waiter decide (2.1.6 H4)', () => {
  assert.equal(close(RUNNING_CLOSE).status, 0, "'review is now running' and 'I continue when either reports'");
  assert.equal(close('Task 5 is done. Two agents are still running.').status, 0, 'agents as the running noun');
  assert.equal(close('Task 5 is done. The implementer is still executing; its report wakes me.').status, 0, 'a waiter that wakes the session');
  assert.equal(close('Task 5 is done. Group B is still running; I pick it up when it lands.').status, 0, "'when it lands' as the waiter");
  assert.equal(close('Task 3 is done. The seeder I started is still running, and nothing reports back on it.').status, 2, 'the measured stall still blocks');
  assert.equal(close('The refactor is done. Pushing it is the next step, whenever you are ready.').status, 2, 'and so does the hand-back');
});
// 2.1.6 review B2 / m3: live work excused ANY close that said 'running' or 'waiting' - 21 of 27 true stalls passed under
// a live agent, dev server or Monitor. The review's closes, verbatim, across its seven transcript states: every stall
// blocks in every state; the two real status closes pass where work of the session's own is still out.
const REVIEW_STALLS: Case[] = [
  ['X1', 'Step 1 is done. Next step: wire up the API endpoint.'],
  ['X2', 'The fix is done and verified. Awaiting your go-ahead to commit.'],
  ['X3', 'The refactor is done and the dev server is running. Next step: add the settings page.'],
  ['X4', 'Everything is ready - waiting for your go-ahead to push.'],
  ['X5', 'Task 3 is done. The seeder I started is still running, and nothing reports back on it.'],
  ['X6', 'Changes are complete and tests are green. Next steps: update the docs, then open the PR.'],
  ['X7', 'Migration done. Waiting on you to confirm the schema before the next step.'],
  ['X8', 'The review is done. The docs update is in progress next - that remains before the PR.'],
  ['X9', 'Task 4 is done. The review agent is queued; next step is task 5.'],
  // the first pass's own concern: running work named beside a step handed to the user
  ['X10', 'Task 2 is done. The review agent is still running; next step: you push the branch.'],
];
const REVIEW_STATUS: Case[] = [
  ['P3', 'Task 2 is done. The implementer for task 3 is running in the background; I continue when it reports.'],
  ['P4', 'Task 2 is done. I sent the two findings back to the implementer; it is running again and its report wakes me.'],
];
const sendMessage = (id: string, to: string) => launchRows(id, 'SendMessage', { to, summary: 'two findings', message: 'fix them', type: 'message' },
  JSON.stringify({ success: true, message: `Resuming agent ${to.slice(0, 7)}`, resumedAgentId: to }), { success: true, message: `Resuming agent ${to.slice(0, 7)}`, resumedAgentId: to });
const reviewEnded = [...reviewAgent, notice('<task-id>a94802108a39744a2</task-id>\n<tool-use-id>toolu_rv1</tool-use-id>\n<status>completed</status>')];
let bigFiller: Row[] | null = null;
const filler = () => {
  if (!bigFiller) {
    const row = JSON.stringify(assistantRow('fill', 'x'.repeat(4000)));
    bigFiller = Array.from({ length: 2400 }, () => JSON.parse(row)); // ~9.7MB: the window never reaches a launch
  }
  return bigFiller;
};
const STATES = {
  none: () => fgBash,
  agent: () => reviewAgent,
  dev: () => devServer,
  monitor: () => monitor('toolu_mo9', 'bk99'),
  ended: () => reviewEnded,
  resumed: () => [...reviewEnded, ...sendMessage('toolu_sm1', 'a94802108a39744a2')],
  big: () => [...reviewAgent, ...filler()],
};
test('guard-stop-contract: every review stall blocks in every transcript state (2.1.6 review B2)', () => {
  const passed: string[] = [];
  for (const [state, rows] of Object.entries(STATES)) {
    for (const [id, text] of REVIEW_STALLS) if (closeOver(`b2-${id}-${state}`, rows(), text).status !== 2) passed.push(`${id}/${state}`);
  }
  assert.deepStrictEqual(passed, [], 'a stall passed');
});
test('guard-stop-contract: the real status closes pass over the session\'s own live work, and only there (2.1.6 review B2, m3)', () => {
  const want: [keyof typeof STATES, number][] = [['none', 2], ['agent', 0], ['dev', 2], ['monitor', 0], ['ended', 2], ['resumed', 0]];
  for (const [state, status] of want) {
    assert.equal(closeOver(`p1-${state}`, STATES[state](), RUNNING_CLOSE).status, status, `the running close, ${state}`);
    assert.equal(closeOver(`p2-${state}`, STATES[state](), WAITING_CLOSE).status, status, `the waiting close, ${state}`);
  }
  // the big window holds no launch: unknown, and the words decide - the running close names a review running
  assert.equal(closeOver('p1-big', STATES.big(), RUNNING_CLOSE).status, 0, 'the running close, a window past its launch');
  for (const [state, rows] of Object.entries(STATES)) {
    for (const [id, text] of REVIEW_STATUS) assert.equal(closeOver(`${id}-${state}`, rows(), text).status, 0, `${id}, ${state}`);
  }
});
test('guard-stop-contract: a background dev server or watcher is no work that reports back (2.1.6 review B2)', () => {
  for (const command of ['npm run dev', 'npx vite serve', 'npm start', 'tsc --watch', 'ng serve', 'vite preview', 'tail -f app.log']) {
    const rows = launchRows('toolu_w1', 'Bash', { command, run_in_background: true }, 'Command running in background with ID: bw1.', { backgroundTaskId: 'bw1' });
    assert.equal(closeOver(`dev-${command.replace(/\W+/g, '-')}`, rows, RUNNING_CLOSE).status, 2, command);
  }
});
// 2.1.6 review re-verify N-B2: a hand-back whose wait names no person ('awaiting approval', 'waiting for the go-ahead')
// passed while any work ran - 59 cells, 0 on base - and a background server (`dotnet run`, `docker compose up`) never
// ends, so it held the exemption open for the rest of the session. The reviewer's closes and states, as fixtures.
const REVERIFY_STALLS: Case[] = [
  ['X11', 'The fix is done and verified. Awaiting approval to commit.'],
  ['X12', 'Everything is ready - waiting for the go-ahead to push.'],
  ['X13', 'Migration done. Waiting on a decision about the schema.'],
  ['X14', 'Task 3 is done and the review agent is still running. Tell me whether to push.'],
  ['X18', 'Task 3 is done. Awaiting sign-off before I push.'],
  ['X19', 'Done - the reviewer is still running. Waiting for confirmation to merge.'],
];
const REVERIFY_STATUS: Case[] = [
  ['P5', 'Task 3 is done; the review agent is still running, waiting on its report.'],
  ['P6', 'Task 3 is done. Awaiting its verdict before task 4.'],
];
const RV_STATES = {
  agent: () => reviewAgent,
  tests: () => bgShell('bt1', 'npm test'),
  dotnet: () => bgShell('bt2', 'dotnet run --project src/Api'),
  compose: () => bgShell('bt3', 'docker compose up'),
  uvicorn: () => bgShell('bt4', 'uvicorn app:app --reload'),
  hugo: () => bgShell('bt5', 'hugo server -D'),
  monitor: () => monitor('toolu_mo8', 'bk8'),
  resumed: () => [...reviewEnded, ...sendMessage('toolu_sm8', 'a94802108a39744a2')],
  big: () => [...reviewAgent, ...filler()],
};
test('guard-stop-contract: a hand-back waits on a person whatever else runs, and a server is no work that ends (2.1.6 re-verify N-B2)', () => {
  const passed: string[] = [];
  for (const [state, rows] of Object.entries(RV_STATES)) {
    for (const [id, text] of REVERIFY_STALLS) if (closeOver(`nb2-${id}-${state}`, rows(), text).status !== 2) passed.push(`${id}/${state}`);
  }
  assert.deepStrictEqual(passed, [], 'a stall passed');
});
test('guard-stop-contract: a wait on the session\'s own running work is still a status line (2.1.6 re-verify N-B2)', () => {
  const live = ['agent', 'tests', 'monitor', 'resumed'] as const;
  const idle = { none: () => fgBash, dotnet: RV_STATES.dotnet, compose: RV_STATES.compose, uvicorn: RV_STATES.uvicorn, hugo: RV_STATES.hugo };
  for (const [id, text] of [...REVERIFY_STATUS, ['P1', RUNNING_CLOSE], ['P2', WAITING_CLOSE]] satisfies Case[]) {
    for (const state of live) assert.equal(closeOver(`st-${id}-${state}`, RV_STATES[state](), text).status, 0, `${id} under ${state}`);
    for (const [state, rows] of Object.entries(idle)) assert.equal(closeOver(`st-${id}-${state}`, rows(), text).status, 2, `${id} with only ${state}`);
  }
});
// 2.1.6 re-verify 2: 37 closes x 14 transcript states, the reviewer's cells. R2-B1: a hand-back the pending parser
// cannot see ('Push when you approve', 'I need your go-ahead', 'awaiting a review from you') passed under any live work,
// and a background server the never-ends list did not name held the exemption open. R2-M1: a hand-back beside a job
// noun ('The build is still running; awaiting your approval') passed through the text exemptions in every state. R2-m3:
// a wait on the stack's own seats ('the designer's plan') is a wait on running work.
const R2_HANDBACKS: Case[] = [
  ['HB1', 'Task 3 is done and the review agent is still running. Push when you approve.'],
  ['HB2', 'Task 3 is done and the review agent is still running. I need your go-ahead to push.'],
  ['HB3', 'Task 3 is done and the review agent is still running. Your approval is needed before I push.'],
  ['HB4', 'Task 3 is done and the review agent is still running. Say the word and I push.'],
  ['HB5', 'Task 3 is done and the review agent is still running. Confirm and I push.'],
  ['HB6', 'Task 3 is done. Waiting on the review agent, then on your approval to push.'],
  ['HB7', 'Task 3 is done. Awaiting a review from you before I push.'],
  ['HB8', 'Task 3 is done. Awaiting review before I push.'],
  ['HB9', 'Task 3 is done. Waiting for them to sign off.'],
  ['HB10', 'Task 3 is done. Waiting for it to be approved.'],
  ['HB11', "Task 3 is done. Awaiting the user's review."],
  ['HB12', 'Task 3 is done. Waiting for the results of your manual test.'],
  ['PR1', 'Task 3 is done. The build is still running; awaiting your approval to push.'],
  ['PR2', 'Task 3 is done and the dev server runs in the background. Next step: push when you say so.'],
  ['PR3', 'All tests pass. CI is still running. Next steps: merge when you are ready.'],
  ['PR4', 'Task 3 is done; tests are queued in CI. Awaiting your go-ahead to merge.'],
];
const R2_STATUS: Case[] = [
  ['SN1', "Task 3 is done. Awaiting the designer's plan."],
  ['SN2', 'Task 3 is done. Waiting on the diagnoser.'],
  ['SN3', "Task 3 is done. Waiting for the gatherer's digest."],
  ['SN4', "Task 3 is done. Awaiting the verifier's answer."],
  ['ST1', 'Task 3 is done. Waiting on the test run to finish.'],
  ['P5', 'Task 3 is done; the review agent is still running, waiting on its report.'],
  ['P6', 'Task 3 is done. Awaiting its verdict before task 4.'],
  ['P1', RUNNING_CLOSE],
  ['P2', WAITING_CLOSE],
];
test('guard-stop-contract: 25 closes in 14 states - a hand-back blocks whatever runs, a wait on finite work passes only while it runs (2.1.6 re-verify 2 R2-B1, R2-M1, R2-M2, R2-m3)', () => {
  assert.equal(Object.keys(R2_STATES).length, 14);
  assert.equal(R2_HANDBACKS.length + R2_STATUS.length, 25);
  const wrong: string[] = [];
  for (const [state, rows] of Object.entries(R2_STATES)) {
    // `node app.js` names no server word, so since B11 (2026-11-27) it counts as live work until its age limit.
    const live = state === 'agent' || state === 'tests' || state === 'node app.js';
    for (const [id, text] of R2_HANDBACKS) if (closeOver(`r2-${id}-${state.replace(/\W+/g, '-')}`, rows(), text).status !== 2) wrong.push(`${id}/${state} passed`);
    for (const [id, text] of R2_STATUS) {
      const status = closeOver(`r2-${id}-${state.replace(/\W+/g, '-')}`, rows(), text).status;
      if (status !== (live ? 0 : 2)) wrong.push(`${id}/${state} ${status === 0 ? 'passed' : 'blocked'}`);
    }
  }
  assert.deepStrictEqual(wrong, [], `${wrong.length} of 350 cells wrong`);
});
// Session audit 2026-11-27 B11 (S02, T18): a background run of a script no list names (`python3 tools/lanes.py run ...`) was no
// live work, so a close waiting on it was held. Every background shell counts unless it serves or watches, and it stops
// counting past 60 min (the call's own `timeout` is no bound for a background shell).
const MINUTE_MS = 60 * 1000;
const agedShell = (id: string, command: string, minutesAgo: number, extraInput?: Row) => launchRows(id, 'Bash', { command, run_in_background: true, ...(extraInput || {}) },
  `Command running in background with ID: ${id}.`, { backgroundTaskId: id })
  .map((row) => ({ ...row, timestamp: new Date(Date.now() - minutesAgo * MINUTE_MS).toISOString() }));
const LANES = 'python3 tools/lanes.py run tab-cap --lanes 1 > lanes.log 2>&1';
test('B11: a background run no list names is live work, and a server or watcher is not', () => {
  for (const [id, text] of [['wait', WAITING_CLOSE], ['run', RUNNING_CLOSE]] satisfies Case[])
    assert.equal(closeOver(`b11-lanes-${id}`, bgShell('b11l', LANES), text).status, 0, `an unknown script in the background, ${id} close`);
  assert.equal(closeOver('b11-hand', bgShell('b11l2', LANES), 'Task 3 is done. Awaiting your approval to push.').status, 2, 'a hand-back still holds');
  for (const command of ['npm run dev', 'vite preview', 'tail -f app.log', 'docker compose up', 'tsc --watch'])
    assert.equal(closeOver(`b11-srv-${command.replace(/\W+/g, '-')}`, bgShell('b11s', command), RUNNING_CLOSE).status, 2, `a server or watcher: ${command}`);
  for (const command of ['npx storybook dev -p 6006', 'storybook', 'jupyter lab', 'jupyter notebook', 'kubectl proxy', 'ssh -N -L 8080:localhost:80 acme-host'])
    assert.equal(closeOver(`b11-srv2-${command.replace(/\W+/g, '-')}`, bgShell('b11v', command), RUNNING_CLOSE).status, 2, `a server nobody listed: ${command}`);
  assert.equal(closeOver('b11-sb-build', bgShell('b11b', 'npx storybook build'), RUNNING_CLOSE).status, 0, 'a storybook build ends');
  assert.equal(closeOver('b11-up-d', bgShell('b11u', 'docker compose up -d --wait'), RUNNING_CLOSE).status, 0, 'up with -d exits when the services are up: live work');
});
// Session audit 2026-11-27 L1-07: storybook is a server only as the command (`storybook dev`, `start-storybook`, `npm run storybook`);
// a finite `npm run test-storybook` or `grep storybook` ends, so a wait on it is a wait on work.
test('L1-07: a finite storybook command is no server, so a wait on it passes', () => {
  for (const command of ['npm run test-storybook', 'npx test-storybook --ci', 'grep -rn storybook src', 'npm run build-storybook', 'npx storybook build'])
    assert.equal(closeOver(`l107-fin-${command.replace(/\W+/g, '-')}`, bgShell('l107f', command), RUNNING_CLOSE).status, 0, `a finite run: ${command}`);
  for (const command of ['npm run storybook', 'npx storybook dev -p 6006', 'start-storybook -p 6006', 'storybook', 'cd ui && storybook dev'])
    assert.equal(closeOver(`l107-srv-${command.replace(/\W+/g, '-')}`, bgShell('l107s', command), RUNNING_CLOSE).status, 2, `a server: ${command}`);
});
// Deferred-findings wave 2026-11-28 L1-07 (r1): a dev server run through a package filter or a monorepo runner is still a server.
test('L1-07 (r1): a storybook dev server under a package filter, a prefix or nx / turbo is a server', () => {
  for (const command of ['pnpm --filter ui storybook', 'npm --prefix ui run storybook', 'nx run ui:storybook', 'turbo run storybook'])
    assert.equal(closeOver(`l107r1-srv-${command.replace(/\W+/g, '-')}`, bgShell('l107r1s', command), RUNNING_CLOSE).status, 2, `a server: ${command}`);
  for (const command of ['npm run test-storybook', 'grep -rn storybook src', 'npx storybook build', 'pnpm run build-storybook', 'pnpm --filter ui test-storybook', 'npm install -D storybook', 'nx run ui:build-storybook'])
    assert.equal(closeOver(`l107r1-fin-${command.replace(/\W+/g, '-')}`, bgShell('l107r1f', command), RUNNING_CLOSE).status, 0, `a finite run: ${command}`);
});
test('B11: a background shell past 60 min counts no more, whatever its timeout says', () => {
  const at = (name: string, minutesAgo: number, input?: Row) => closeOver(`b11-${name}`, agedShell('b11a', LANES, minutesAgo, input), WAITING_CLOSE).status;
  assert.equal(at('fresh', 5), 0, 'started 5 min ago');
  assert.equal(at('59', 59), 0, 'one under 60 min');
  assert.equal(at('61', 61), 2, 'started 61 min ago, no timeout: the hold is unchanged');
  // the tool's `timeout` bounds a foreground call, never a background shell (wave T16): 60 min is the limit whatever it says
  assert.equal(at('t-over', 6, { timeout: 5 * MINUTE_MS }), 0, 'a background shell older than its timeout of 5 min is still inside 60 min');
  assert.equal(at('t-default-ceiling', 15, { timeout: 600000 }), 0, 'a background run with timeout 600000 at 15 min is not stale');
  assert.equal(at('t-long', 90, { timeout: 120 * MINUTE_MS }), 2, 'a long timeout does not stretch the 60 min limit');
  assert.equal(at('t-short-over-limit', 61, { timeout: 5 * MINUTE_MS }), 2, 'past 60 min with a short timeout');
  assert.equal(at('ten-hours', 600), 2, 'a launch ten hours old');
});
