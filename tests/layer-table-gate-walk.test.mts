// layer-table-gate-walk.test.mts - the Bash walk: a skipped ask, a skipped layer, a typed reply mid-walk and the compaction summary.
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EMIT, FIRST4, HOOK, TMP, answered, audit, call, inProject, layerAsk, paste, recompute, result, run, runBash, say, tbl, typed, walked, type AskInput, type Row } from './layer-table-gate-fixture.mts';

const NEXT_RECOMPUTE = 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" > "$TMP/select.out"';
const INSTALL = 'node "$TMP/repo/scripts/install/alfred-code.js" install --source "$TMP/repo" --scope project --selection "$TMP/selection.txt"';

test('skipped ask: the next walk call after an unasked layer table is denied, naming the layer and the ask', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'), say('All 18 hooks are set to recommended. Next I\'ll decide which to keep.')];
  for (const cmd of [NEXT_RECOMPUTE, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`, EMIT, INSTALL]) {
    const r = runBash(rows, cmd);
    assert.strictEqual(r.status, 'ask', cmd);
    assert.match(r.stderr, /the hooks ask never happened/);
    assert.match(r.stderr, /fenced code block/);
  }
});

test('skipped ask: an answered ask after the table lets the walk move on; a denied one does not count', () => {
  const ok = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks')];
  assert.strictEqual(runBash(ok, NEXT_RECOMPUTE).status, 0);
  const deniedAsk = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'),
    call('d1', 'AskUserQuestion', layerAsk('Hooks: keep all 18 on?')), result('d1', 'alfred-code layer-table gate: the hooks table ran but its output is not in your message', true)];
  assert.strictEqual(runBash(deniedAsk, NEXT_RECOMPUTE).status, 'ask');
});

test('skipped ask: re-running the same layer table, or a command outside the walk, is not judged', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks')];
  assert.strictEqual(runBash(rows, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table hooks --recs r.json`).status, 0);
  for (const cmd of ['git status', 'cat "$TMP/select.out"', 'node -e "console.log(1)"']) assert.strictEqual(runBash(rows, cmd).status, 0, cmd);
});

test('skipped ask: outside a typed init / configure run, or after a typed prompt mid-walk, nothing is judged', () => {
  const tail = [tbl('hooks'), result('t-hooks', 'total: 18 hooks')];
  assert.strictEqual(runBash([typed('/alfred-code:validate'), ...tail], NEXT_RECOMPUTE).status, 0);
  assert.strictEqual(runBash([typed('run the selector'), ...tail], NEXT_RECOMPUTE).status, 0);
  assert.strictEqual(runBash([typed('/alfred-code:init'), ...tail, typed('keep going')], NEXT_RECOMPUTE).status, 0);
});

test('skipped ask: configure is judged the same way', () => {
  const rows = [typed('/alfred-code:configure'), tbl('skills'), result('t-skills', 'total: 80 skills'), paste('skills', 80)];
  const r = runBash(rows, NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /the skills ask never happened/);
  assert.strictEqual(runBash([...rows, ...answered('skills', 'Add to the installed skills? 40 rows are not installed.')], NEXT_RECOMPUTE).status, 0);
});

// 2026-12-08: '/alfred-code:configure add angular-material skill only' is the layer's answer ('A typed change' in
// configure.md), so the walk puts no layer ask and the next step is not held. Only configure, and only a change verb.
test('skipped ask: a configure run with a typed change is not held; a flag alone or init is', () => {
  const tail = [tbl('skills'), result('t-skills', 'total: 80 skills')];
  const asArgs = (args: string) => typed(`<command-message>configure</command-message>\n<command-name>/alfred-code:configure</command-name>\n<command-args>${args}</command-args>`);
  for (const head of [typed('/alfred-code:configure add angular-material skill only'), asArgs('add angular-material skill only'),
    asArgs('--docs-versioning local drop devops-conventions rule'), asArgs('Remove the sqlite skill')])
    assert.strictEqual(runBash([head, ...tail], NEXT_RECOMPUTE).status, 0, JSON.stringify(head));
  for (const head of [typed('/alfred-code:configure'), asArgs('--docs-versioning local'), asArgs('--docs-versioning add'), asArgs('sqlite skill'),
    typed('/alfred-code:init add angular-material')])
    assert.strictEqual(runBash([head, ...tail], NEXT_RECOMPUTE).status, 'ask', JSON.stringify(head));
});

// Review fix 2026-12-08: a typed change whose name matched no row can go on as a full walk ('Walk the areas instead'). The
// area ask is then put, and from it on each layer is judged again.
test('skipped ask: a typed change that falls back to the area ask is judged again from that ask on', () => {
  const area: AskInput = { questions: [{ question: 'Which areas to adjust this run?', header: 'Areas', multiSelect: true, options: [{ label: 'All six areas (Recommended)', description: 'x' }, { label: 'Hooks + Plugins', description: 'y' }] }] };
  const rows = [typed('/alfred-code:configure add angular-materials skill'), call('a1', 'AskUserQuestion', area),
    { ...result('a1', 'User has answered your questions: "Which areas to adjust this run?"="All six areas (Recommended)".'), toolUseResult: { answers: { 'Which areas to adjust this run?': 'All six areas (Recommended)' } } },
    tbl('rules'), result('t-rules', 'total: 18 rules')];
  const r = runBash(rows, NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /the rules ask never happened/);
});

// Deferred minor (2026-12-08): a compaction summary restarts the walk; the typed command row before it still says
// whether the run was typed with a change, and an area ask before the summary means it fell back to a full walk.
test('skipped ask: a typed change survives a compaction; a fallback before it, or no change, does not', () => {
  const summary: Row = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'The user ran /alfred-code:configure; the walk is at the skills layer.' } };
  const tail = [summary, tbl('skills'), result('t-skills', 'total: 80 skills')];
  const area: AskInput = { questions: [{ question: 'Which areas to adjust this run?', header: 'Areas', multiSelect: true, options: [{ label: 'All six areas (Recommended)', description: 'x' }, { label: 'Hooks + Plugins', description: 'y' }] }] };
  assert.strictEqual(runBash([typed('/alfred-code:configure add angular-material skill only'), say('step 1'), ...tail], NEXT_RECOMPUTE).status, 0, 'the typed change carries');
  assert.strictEqual(runBash([typed('/alfred-code:configure'), say('step 1'), ...tail], NEXT_RECOMPUTE).status, 'ask', 'no change: judged');
  assert.strictEqual(runBash([typed('/alfred-code:configure add angular-materials skill'), call('a1', 'AskUserQuestion', area), { ...result('a1', 'User has answered your questions.'), toolUseResult: { answers: { 'Which areas to adjust this run?': 'All six areas (Recommended)' } } }, ...tail], NEXT_RECOMPUTE).status, 'ask', 'fell back before the summary: judged');
});

test('skipped ask: the pending-ask denial has its own valve of three', () => {
  const pd = (n: number) => [call(`p${n}`, 'Bash', { command: NEXT_RECOMPUTE }), result(`p${n}`, 'alfred-code layer-table gate: the hooks ask never happened - x', true)];
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'), ...pd(1), ...pd(2)];
  assert.strictEqual(runBash(rows, NEXT_RECOMPUTE).status, 'ask');
  assert.strictEqual(runBash([...rows, ...pd(3)], NEXT_RECOMPUTE).status, 0);
});

test('skipped layer: init denies the prerequisite check and the installer while a layer table never ran', () => {
  // The plugins layer was rendered by a hand-written `node -e` script, never `--table plugins`.
  const rows = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks'),
    call('h1', 'Bash', { command: 'node -e \'const fs=require("fs");console.log(" # | plugin")\'' }), result('h1', ' # | plugin\n 1 | claude-hud')];
  for (const cmd of [EMIT, INSTALL]) {
    const r = runBash(rows, cmd);
    assert.strictEqual(r.status, 'ask', cmd);
    assert.match(r.stderr, /never walked/);
    assert.match(r.stderr, /plugins/);
    assert.match(r.stderr, /--table plugins/);
  }
  assert.strictEqual(runBash([...rows, ...walked('plugins')], EMIT).status, 0);
});

test('skipped layer: init denies a later layer table while an earlier layer never ran; configure skips areas freely', () => {
  const r = runBash([typed('/alfred-code:init'), ...FIRST4], `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`);
  assert.strictEqual(r.status, 'ask');
  assert.match(r.stderr, /hooks/);
  assert.strictEqual(runBash([typed('/alfred-code:configure'), ...walked('hooks')], EMIT).status, 0, 'configure walks only the picked areas');
});

test('skipped layer: the never-walked denial has its own valve of three', () => {
  const nw = (n: number) => [call(`w${n}`, 'Bash', { command: EMIT }), result(`w${n}`, 'alfred-code layer-table gate: layers never walked - plugins', true)];
  const rows = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks'), ...nw(1), ...nw(2)];
  assert.strictEqual(runBash(rows, EMIT).status, 'ask');
  assert.strictEqual(runBash([...rows, ...nw(3)], EMIT).status, 0);
});

test('skipped ask: the hook own Bash row on disk is not taken for the latest table call', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, ...walked('hooks'), call('own', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json` })];
  assert.strictEqual(runBash(rows, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`, 'own').status, 0);
});

test('skipped ask: a non-walk Bash call exits before reading the transcript - fail-open on garbage too', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.strictEqual(r.status, 0);
  const r2 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: EMIT }, transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.strictEqual(r2.status, 0);
});

// ------------------------------------------------------------------ 2026-10-21, step 6.5: the walk outlives a typed reply
// The Bash gate found the walk only when the LAST typed prompt was the init / configure command, so one typed reply
// mid-walk ('sounds good, go on') switched it off for every later layer - the skipped question came back. The span now
// runs back to the newest typed init / configure command: a typed reply counts as the user's answer where it stands, a
// harness prompt (a task notice, a seat's hand-back, a command's output) is neither, another typed slash command ends the
// walk, an ask the idle timeout closed is no answer, and the Bash path reads a 2MB tail.
const TYPED_INIT = typed('<command-message>alfred-code:init</command-message>\n<command-name>/alfred-code:init</command-name>\n<command-args></command-args>');
const UNASKED_HOOKS = [tbl('hooks'), result('t-hooks', 'total: 18 hooks'), paste('hooks', 18)];

test('6.5: a typed reply mid-walk keeps the walk judged - a later unasked table still holds the next step', () => {
  for (const start of [typed('/alfred-code:init'), TYPED_INIT]) {
    const r = runBash([start, ...FIRST4, typed('sounds good, go on'), ...UNASKED_HOOKS], NEXT_RECOMPUTE);
    assert.strictEqual(r.status, 'ask', r.stderr);
    assert.match(r.stderr, /the hooks ask never happened/);
  }
});

test('6.5: a typed reply after the table is the user\'s answer there', () => {
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, typed('keep all of them')], NEXT_RECOMPUTE).status, 0);
});

test('6.5: init\'s never-walked check reaches past a typed reply', () => {
  const rows = [TYPED_INIT, ...FIRST4, typed('ok'), ...walked('hooks')];
  const r = runBash(rows, EMIT);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /never walked/);
  assert.match(r.stderr, /plugins/);
  assert.strictEqual(runBash([...rows, ...walked('plugins')], EMIT).status, 0);
});

test('6.5: a harness prompt is neither an answer nor the end of the walk', () => {
  for (const notice of ['<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>',
    'Another Claude session sent a message:\n<agent-message from="a1">report</agent-message>',
    '<local-command-stdout>ok</local-command-stdout>', '<bash-input>ls</bash-input>']) {
    const r = runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, typed(notice)], NEXT_RECOMPUTE);
    assert.strictEqual(r.status, 'ask', notice);
    assert.match(r.stderr, /the hooks ask never happened/);
  }
});

test('6.5: another typed slash command ends the walk', () => {
  const other = typed('<command-message>alfred-code:status</command-message>\n<command-name>/alfred-code:status</command-name>');
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, other], NEXT_RECOMPUTE).status, 0);
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, typed('/model')], NEXT_RECOMPUTE).status, 0);
});

test('6.5: an ask the idle timeout closed is no answer', () => {
  const idle = [call('q-hooks', 'AskUserQuestion', layerAsk('Hooks: keep all 18 on?')),
    result('q-hooks', 'No response after 60s - the user may be away from keyboard. Continue with your best judgment.')];
  const r = runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, ...idle], NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /the hooks ask never happened/);
});

test('6.5: the Bash path finds the walk command 1.5MB back, and fails open past its 2MB tail', () => {
  const filler = (kb: number) => [call('f1', 'Bash', { command: 'cat big.log' }), result('f1', 'x'.repeat(kb * 1024))];
  const at = (kb: number) => runBash([TYPED_INIT, ...filler(kb), ...FIRST4, ...UNASKED_HOOKS], NEXT_RECOMPUTE);
  const near = at(1536);
  assert.strictEqual(near.status, 'ask', near.stderr);
  assert.match(near.stderr, /the hooks ask never happened/);
  assert.strictEqual(at(2560).status, 0, 'the command outside the tail: no walk seen, nothing judged');
});

// commands track T2-03: validate's per-layer consent ask ('Agents: accept all 1 rows?') was denied for a `--table` call
// validate never makes - the layer-ask check judged any span holding a stack-select call, not only a walk.
test('T2-03: validate\'s consent ask worded <Layer>: is no walk ask', () => {
  const rows = [typed('/alfred-code:validate'), audit('redundant'), result('t1', ''), say('```\n 1 | x | REDUNDANT | owned by wpf\n```')];
  assert.strictEqual(run(rows, layerAsk('Agents: accept all 1 rows?')).status, 0);
});

test('6.5: a layer ask after a typed reply mid-walk still needs its table', () => {
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', ''), typed('let us do the agents')], layerAsk('Agents: install the marked rows?'));
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /agents table never ran/);
});

// commands track T2-01: every artifact is "$TMP/<file>" (source-protocol.md) - a bare raw.json resolves against whatever
// cwd the shell drifted to, and the never-ran denial handed the bare form over.
test('T2-01: the never-ran denial names the selection file under $TMP', () => {
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', '')], layerAsk('Agents: install the marked rows?'));
  assert.match(r.stderr, /--selection "\$TMP\/raw\.json" --table agents/);
});

test('6.5: a compaction summary restarts the walk only when it names it', () => {
  const summary = (text: string): Row => ({ type: 'user', isCompactSummary: true, message: { role: 'user', content: text } });
  const named = summary('This session is being continued from a previous conversation. The user ran /alfred-code:init; rules to skills are walked.');
  const r = runBash([TYPED_INIT, ...FIRST4, named, ...UNASKED_HOOKS], NEXT_RECOMPUTE);
  assert.strictEqual(r.status, 'ask', r.stderr);
  assert.match(r.stderr, /the hooks ask never happened/);
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, summary('This session is being continued. The user asked about tests.'), ...UNASKED_HOOKS], NEXT_RECOMPUTE).status, 0);
  // hooks track H1: past a summary init's order check stands down - the layers walked before it are never asked again,
  // and a configure summary that names init first is no init walk; the pending-ask check still judges the tables after it.
  assert.strictEqual(runBash([TYPED_INIT, ...FIRST4, named, ...walked('hooks')], `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins --recs r.json`).status, 0);
  const configureNamingInit = summary('Continued. Earlier /alfred-code:init installed the stack; the user then ran /alfred-code:configure.');
  assert.strictEqual(runBash([typed('/alfred-code:configure'), configureNamingInit, ...walked('skills')], EMIT).status, 0);
});

// hooks track H2: an ask result with is_error - another hook's denial, a validation error, the user's rejection - is no
// answer; every real answer arrives with is_error false.
test('H2: an errored ask result is no answer', () => {
  for (const text of ['PreToolUse:AskUserQuestion hook error: [node guard-stop-contract.js]: denied',
    '<tool_use_error>InputValidationError: questions too long</tool_use_error>',
    "The user doesn't want to proceed with this tool use. The tool use was rejected."]) {
    const errored = [call('q-hooks', 'AskUserQuestion', layerAsk('Hooks: keep all 18 on?')), result('q-hooks', text, true)];
    const r = runBash([TYPED_INIT, ...FIRST4, ...UNASKED_HOOKS, ...errored], NEXT_RECOMPUTE);
    assert.strictEqual(r.status, 'ask', text);
    assert.match(r.stderr, /the hooks ask never happened/);
  }
  const deniedLayerAsk = [call('n1', 'AskUserQuestion', layerAsk('Agents: install?')), result('n1', 'PreToolUse:AskUserQuestion hook error: denied', true)];
  const nr = (n: number) => [call(`n${n + 1}`, 'AskUserQuestion', layerAsk('Agents: install?')), result(`n${n + 1}`, 'alfred-code layer-table gate: the agents table never ran - x', true)];
  // the never-ran valve is not reset by an errored ask between its denials
  assert.strictEqual(run([typed('/alfred-code:configure'), recompute, result('r1', ''), ...nr(1), ...deniedLayerAsk, ...nr(2), ...nr(3)], layerAsk('Agents: install?')).status, 0);
});
