// layer-table-gate-print.test.mts - the workspace plan table, the printed table of the gate and the block row.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ANS, EMIT, FIRST4, HOOK, TMP, UNPASTED, ask, b, call, denied, inProject, layerAsk, printedOf, recompute, result, runBash, runPost, say, table, tbl, thought, transcriptOf, typed, voided, type AskInput, type AskResponse, type Env, type Row } from './layer-table-gate-fixture.mts';

// F24 (the 2026-10-28 workspace run): the workspace plan prints its project table with a `total: <n> projects` line, and
// update's ask after it needs that line in the message, like any decision table.
const wsPlan = () => call('w1', 'Bash', { command: 'node "$TMP/repo/scripts/workspace.js" plan --root . > "$TMP/plan.txt"; grep -qE \'^workspace-plan: ([2-9]|[0-9]{2,}) \' "$TMP/plan.txt" && cat "$TMP/plan.txt"' });
const planOut = 'workspace-plan: 3 projects\nproject | scope\n. | project\napi | local\nweb | local\ntotal: 3 projects';

test('F24: the workspace plan table needs its total line pasted before update asks', () => {
  const start = [typed('/alfred-code:update'), say('Reading the workspace.')];
  assert.strictEqual(runPost([...start, wsPlan(), result('w1', 'workspace-plan: 1 projects\nproject: .')]).stdout, '', 'no table printed: nothing to prove');
  const r = runPost([...start, wsPlan(), result('w1', planOut)]);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /workspace plan table ran/);
  assert.strictEqual(runPost([...start, wsPlan(), result('w1', planOut), say('```\n' + planOut + '\n```')]).stdout, '');
});

// The user's note (2026-10-28): Claude Code shows the reason under 'hook returned blocking error', which reads as a
// break, so a printed void opens with a plain line for the user, then the table, and the line for the model comes last.
test('F27: a printed void opens with a plain line for the user, then the table, then the line for the model', () => {
  const r = runPost([...UNPASTED(), thought()]);
  const lines = r.out.reason.split('\n');
  assert.strictEqual(lines[0], "Alfred: the model's message left out the agents table, so it is printed below - your answer was not used, and the same question comes back next.");
  assert.strictEqual(printedOf(r.out.reason), ' 1  x\ntotal: 43 agents - if fewer');
  assert.match(lines[lines.length - 1], /^alfred-code layer-table gate: the agents table ran but its output is not in your message/);
});

// F27 live (the root update): update's plan call cats update-workspace.md after the plan, and the void printed all
// 8,132 chars of it. A void prints the table alone - from its header through its total line.
test('F27: a void prints the plan table alone, never the preflight lines or the reference doc after it', () => {
  const out = `version: 3.2.1 -> 3.2.1\nrelease notes: none owed\n${planOut}\n# /alfred-code:update - the workspace: the children's asks\n\nRead by step 2's call.`;
  const r = runPost([typed('/alfred-code:update'), wsPlan(), result('w1', out)]);
  assert.ok(voided(r), r.stdout);
  assert.strictEqual(printedOf(r.out.reason), 'project | scope\n. | project\napi | local\nweb | local\ntotal: 3 projects');
});

// Review (2026-10-28, Important): a table call the next-step gate denied printed no table, yet the walk back took it as
// the latest table, voided the pasted agents ask and printed the denial as 'the table'.
test('a denied or errored table call is no table: the pasted ask before it passes', () => {
  const denied = call('t2', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table skills --recs r.json' });
  const rows = [typed('/alfred-code:init'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer'), denied,
    result('t2', 'alfred-code layer-table gate: the agents ask never happened - the agents table ran, but its ask never came', true),
    say('```\n 1  x\ntotal: 43 agents - if fewer\n```')];
  assert.strictEqual(runPost(rows).stdout, '', 'the agents table is pasted; the denied skills call is not the latest table');
  const errored = [typed('/alfred-code:init'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer'), denied, result('t2', 'node: crashed', true), thought()];
  const r = runPost(errored);
  assert.ok(voided(r), 'the agents table is still unpasted');
  assert.match(r.out.reason, /the agents table ran/);
  assert.strictEqual(printedOf(r.out.reason), ' 1  x\ntotal: 43 agents - if fewer', r.out.reason);
});

test('F27: a layer table void prints through its total line, and a table with no header rule keeps its first line', () => {
  const r = runPost([typed('/alfred-code:init'), say('[step 5/12 - agents] adjust'), table('agents'), result('t1', '[step 5/12 - agents] adjust\n # | agent\n 1 | x\ntotal: 43 agents - if fewer\nunknown: agent foo'), thought()]);
  assert.ok(voided(r), r.stdout);
  assert.strictEqual(printedOf(r.out.reason), '[step 5/12 - agents] adjust\n # | agent\n 1 | x\ntotal: 43 agents - if fewer', r.out.reason);
});

// ------------------------------------------------------------------ 2026-11-10: the table printed when it is made
// The user's report on 3.9.2 (Windows, Sonnet 5.5): five of eight layer asks were voided on the first try - the model
// wrote the table in thinking only, so the user met each question before any table. The gate now prints the decision
// table at PostToolUse Bash, under the call that made it (systemMessage - on screen with the ask's dialog open, the
// render check of 2026-11-10), and tells the model it is shown. TMPDIR, TEMP and TMP are one fresh dir per call
// (Windows reads TEMP / TMP), so no two cases share the printed marker.
function runPrint(command: string, stdout: string, { env = {}, tmp = fs.mkdtempSync(path.join(TMP, 'print-')), session = 's1', response }: { env?: Env; tmp?: string; session?: string; response?: unknown } = {}) {
  const p = transcriptOf([typed('/alfred-code:init')]);
  const tool_response = response !== undefined ? response : { stdout, stderr: '' };
  const input = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'b1', session_id: session, tool_response, transcript_path: p });
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', ...inProject({ TMPDIR: tmp, TEMP: tmp, TMP: tmp, ...env }) });
  let out = null;
  try { out = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { /* asserted below */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out, tmp };
}
const TABLE_CMD = (layer: string) => `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${layer} --recs r.json`;
const RULES_OUT = ' # | rule | state\n 1 | alfred-x | on\ntotal: 9 rules - 3 marked\n';

test('print: a layer table is printed for the user under its own call, and the model is told it is shown', () => {
  const r = runPrint(TABLE_CMD('rules'), RULES_OUT);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.out, `JSON on stdout: ${r.stdout}`);
  assert.match(r.out.systemMessage, /^Alfred - the rules table:\n/);
  assert.match(r.out.systemMessage, /total: 9 rules - 3 marked$/);
  assert.match(r.out.hookSpecificOutput.additionalContext, /is on the user's screen now/);
  assert.strictEqual(r.out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.strictEqual(r.out.decision, undefined, 'a print blocks nothing');
  assert.ok(fs.existsSync(path.join(r.tmp, 'alfred-layer-printed-s1-b1')), 'the printed marker is written');
});

test('print: the missing audit, the install inventory, the install audit and the workspace plan print too', () => {
  const cases: Array<[string, string, string, RegExp]> = [
    ['node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --missing', 'stack | state\nsqlite | MISSING\n', 'missing audit', /MISSING/],
    ['node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"', ' 1 | x\ntotal: 12 installed\n', 'install inventory', /total: 12 installed$/],
    ['node "$TMP/repo/scripts/audit-install.js" --root .', 'row | finding\n1 | wide grant\n2 findings\n', 'install audit', /2 findings$/],
    ['node "$TMP/repo/scripts/workspace.js" plan --root .', 'workspace: preflight\nproject | role | action\n. | root | update\ntotal: 2 projects\n', 'workspace plan table', /^Alfred - the workspace plan table:\nproject \| role/],
  ];
  for (const [cmd, stdout, name, shown] of cases) {
    const r = runPrint(cmd, stdout);
    assert.ok(r.out, `${name}: ${r.stdout}`);
    assert.ok(r.out.systemMessage.startsWith(`Alfred - the ${name}:\n`), `${name}: ${r.out.systemMessage}`);
    assert.match(r.out.systemMessage, shown, name);
  }
});

test('print: nothing for a non-table call, a table with no proof, a failed run or a repeat', () => {
  const big = (n: number) => `${'a'.repeat(n - '\ntotal: 9 rules'.length)}\ntotal: 9 rules`;
  const none: Array<[string, string]> = [
    ['node x.js', RULES_OUT],
    [TABLE_CMD('rules'), 'no footer here\n'],
    ['node "$TMP/repo/scripts/plugin-settings.js" --apply "$TMP/answers.json"', 'applied: 2\n'],
    ['node "$TMP/repo/scripts/plugin-settings.js"', 'nothing to offer\n'],
  ];
  for (const [cmd, stdout] of none) {
    const r = runPrint(cmd, stdout);
    assert.deepStrictEqual([r.status, r.stdout], [0, ''], `${cmd}: ${r.stdout}`);
  }
  assert.match(runPrint(TABLE_CMD('rules'), big(9000)).out.systemMessage, /^Alfred - the rules table:\na+\ntotal: 9 rules$/, 'a 9,000-character table prints whole');
  assert.match(runPrint(TABLE_CMD('rules'), big(9001)).out.systemMessage, /the whole table: .+\ntotal: 9 rules$/, 'one more is cut');
  const failed = runPrint(TABLE_CMD('rules'), '', { response: { is_error: true, stdout: RULES_OUT } });
  assert.deepStrictEqual([failed.status, failed.stdout], [0, ''], 'a failed run prints nothing');
  const first = runPrint(TABLE_CMD('rules'), RULES_OUT);
  assert.ok(first.out, 'the first run prints');
  const again = runPrint(TABLE_CMD('rules'), RULES_OUT, { tmp: first.tmp });
  assert.deepStrictEqual([again.status, again.stdout], [0, ''], 'the same session and id print once');
  const other = runPrint(TABLE_CMD('rules'), RULES_OUT, { tmp: first.tmp, session: 's2' });
  assert.ok(other.out, 'the same id in another session prints');
  const off = runPrint(TABLE_CMD('rules'), RULES_OUT, { env: { ALFRED_CODE_HOOKS_OFF: 'guard-layer-table:print' } });
  assert.deepStrictEqual([off.status, off.stdout], [0, ''], 'guard-layer-table:print switches the print off');
});

test('print: a table script named only inside a heredoc body is no table call', () => {
  const inBody = ['cat <<\'EOF\'', TABLE_CMD('rules'), RULES_OUT, 'EOF'].join('\n');
  const none = runPrint(inBody, RULES_OUT);
  assert.deepStrictEqual([none.status, none.stdout], [0, ''], none.stdout);
  assert.deepStrictEqual(runPrint(`cat > notes.md <<EOF\n${TABLE_CMD('rules')}\nEOF`, RULES_OUT).stdout, '');
  // the call itself, with a heredoc beside it or a redirect after it, still prints
  assert.ok(runPrint(`${TABLE_CMD('rules')}\ncat <<'EOF'\ndone\nEOF`, RULES_OUT).out);
  assert.ok(runPrint(`cat <<'EOF' > "$TMP/raw.json"\n{}\nEOF\n${TABLE_CMD('rules')}`, RULES_OUT).out);
  assert.ok(runPrint(`${TABLE_CMD('rules')} && echo "<<EOF"`, RULES_OUT).out);
});

test('print: a heredoc fed to a shell is run, so its table call prints', () => {
  const fed = (opener: string) => runPrint([opener, TABLE_CMD('rules'), 'E'].join('\n'), RULES_OUT).out;
  for (const opener of ["bash <<'E'", 'sh -s <<E', "cat <<'E' | bash", 'bash <<E | head -50'])
    assert.ok(fed(opener), opener);
  for (const opener of ['node - <<E', 'python3 <<E', 'grep -c x <<E'])
    assert.ok(!fed(opener), opener);
});

test('print: CRLF output and a string tool_response print; an empty response prints nothing', () => {
  const crlf = runPrint(TABLE_CMD('rules'), RULES_OUT.replace(/\n/g, '\r\n'));
  assert.ok(crlf.out, crlf.stdout);
  assert.ok(!crlf.out.systemMessage.includes('\r'), 'line ends normalised');
  assert.match(crlf.out.systemMessage, /total: 9 rules - 3 marked$/);
  const str = runPrint(TABLE_CMD('rules'), '', { response: RULES_OUT });
  assert.ok(str.out, str.stdout);
  const empty = runPrint(TABLE_CMD('rules'), '', { response: {} });
  assert.deepStrictEqual([empty.status, empty.stdout], [0, ''], 'tool_response {} prints nothing');
});

test('print: a PostToolUse Bash payload never runs the next-step judge', () => {
  const rows = [typed('/alfred-code:init'), ...FIRST4, tbl('hooks'), result('t-hooks', 'total: 18 hooks'), say('Next I\'ll decide which to keep.')];
  const p = transcriptOf(rows);
  assert.strictEqual(runBash(rows, EMIT).status, 'ask', 'the PreToolUse judge denies this step');
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: EMIT }, tool_use_id: 'b9', session_id: 's1', tool_response: { stdout: '', stderr: '' }, transcript_path: p }), encoding: 'utf8', ...inProject() });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', ''], 'PostToolUse leaves the judge alone');
});

// 2026-11-10: a table the gate printed under its own call was on screen, so its ask is never voided for a missing
// paste; a print's answer is measured (an option label, or Other text - a rejected ask fires no PostToolUse hook,
// measured on Claude Code 2.1.321, so it records nothing).
function runAnswered(rows: Row[], { tmp = fs.mkdtempSync(path.join(TMP, 'ans-')), session = 's1', response = ANS, input = ask, cwd }: { tmp?: string; session?: string; response?: AskResponse; input?: AskInput; cwd?: string } = {}) {
  const p = transcriptOf([...rows, call('a9', 'AskUserQuestion', input)]);
  const where = cwd ? { cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, TMPDIR: tmp, TEMP: tmp, TMP: tmp } } : inProject({ TMPDIR: tmp, TEMP: tmp, TMP: tmp });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: input,
    tool_use_id: 'a9', session_id: session, tool_response: response, transcript_path: p }), encoding: 'utf8', ...where });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}
const printedIn = (tmp: string, session: string, id: string) => fs.writeFileSync(path.join(tmp, `alfred-layer-printed-${session}-${id}`), '');

test('printed: an ask after a table the gate printed is never voided; the same table unprinted still is', () => {
  const tmp = fs.mkdtempSync(path.join(TMP, 'ans-'));
  printedIn(tmp, 's1', 't1');
  const shown = runAnswered(UNPASTED(), { tmp });
  assert.ok(!voided(shown), shown.stdout);
  assert.ok(voided(runAnswered(UNPASTED())), 'no printed marker: the void as before');
  assert.ok(voided(runAnswered(UNPASTED(), { tmp, session: 's2' })), 'the marker is per session');
});

test('printed: a banner gap beside an unprinted table voids with the gap note in its context', () => {
  const rows = [typed('/alfred-code:init'), b(1, 10), b(3, 10), table('agents'), result('t1', ' 1  x\ntotal: 43 agents')];
  const r = runAnswered(rows);
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /the agents table ran but its output is not in your message/);
  assert.match(r.out.hookSpecificOutput.additionalContext, /step 2 of 10 printed no banner/);
});

test('printed: the answer to a printed table writes one probe row - an option label, or Other text', () => {
  const proj = fs.mkdtempSync(path.join(TMP, 'probe-'));
  fs.mkdirSync(path.join(proj, '.claude'));
  fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.9.2\n');
  const tmp = fs.mkdtempSync(path.join(TMP, 'ans-'));
  for (const s of ['pa', 'pb']) printedIn(tmp, s, 't1');
  runAnswered(UNPASTED(), { tmp, session: 'pa', cwd: proj });
  runAnswered(UNPASTED(), { tmp, session: 'pa', cwd: proj });
  runAnswered(UNPASTED(), { tmp, session: 'pb', cwd: proj, response: { ...ANS, answers: { 'Keep as shown?': 'which rows are new?' } } });
  const rows = (s: string) => fs.readFileSync(path.join(proj, '.alfred', 'statistics', 'hook-blocks', `${s}.jsonl`), 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l)).filter((x) => x.mode === 'probe' && x.kind === 'layer-table-print-answer');
  assert.deepStrictEqual(rows('pa').map((x) => [x.detail.id, x.detail.answer]), [['a9', 'label']], 'a label answer, written once');
  assert.deepStrictEqual(rows('pb').map((x) => [x.detail.id, x.detail.answer]), [['a9', 'other']], 'an Other answer');
});

// The block row names the call and says `ask` only for a prompt: the stop contract reads a No on it as a refusal (limit H), and a
// deny - nobody to answer - says `deny` (guard prompt classes, 2026-12-03: every block row carries its decision, class and run).
test('the block row carries the call id, and `decision: ask` only where the gate asked', () => {
  const rowsFor = (extra: Row) => {
    const proj = fs.mkdtempSync(path.join(TMP, 'rows-ask-'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.19.2\n');
    const p = transcriptOf([typed('/alfred-code:configure'), recompute, result('r1', ''), say('[step 4/13 - agents]'), call('a9', 'AskUserQuestion', layerAsk('Agents: install the marked rows?'))]);
    spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'lt', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: layerAsk('Agents: install the marked rows?'), tool_use_id: 'a9', transcript_path: p, ...extra }),
      encoding: 'utf8', cwd: proj, env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
    return fs.readFileSync(path.join(proj, '.alfred', 'statistics', 'hook-blocks', 'lt.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  };
  assert.deepStrictEqual(rowsFor({}).map((r) => [r.tool_use_id, r.decision, r.detail.branch]), [['a9', 'ask', 'agents table']], 'the never-ran ask');
  assert.deepStrictEqual(rowsFor({ permission_mode: 'dontAsk' }).map((r) => [r.tool_use_id, r.decision]), [['a9', 'deny']], 'a deny names the call and says deny, never ask');
});
