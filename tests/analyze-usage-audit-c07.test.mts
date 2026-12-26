// analyze-usage-audit-c07.test.mts - the C07 findings of the usage audit of 2026-10-10, with C40 of 2026-10-20 beside
// the --check-report case it extends: one test per defect, each fixture a genericized shape of the transcript rows the
// audited bundles carried. Every test failed on the analyzer before its fix (ANALYZE_USAGE_SCRIPT points the suite at
// another copy to show it). The audit's other findings are in analyze-usage-audit.test.mts.

import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { T, checkReport, line, type Row, run, suiteRows, text, usage, write } from './analyze-usage-fixture.mts';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';

// Two tests spawn the instrumentation hook and a guard: the suite takes the containment helper every hook suite carries.
isolateHookSuite({ ownTmp: true });
const { asst, tool, sh, res, human, said, tmp } = suiteRows('analyze-usage-audit-');

// C07: the tool ledger. A row gains the call's own `tool_use_id` (and the subagent's `agent_id`) - added fields only,
// every existing one unchanged - and the analyzer joins by that id first, then tool + time, then the detail a row names
// between its call and the call's result. Old rows (no id) still join. The calls of one batched message run after it
// finishes streaming: 31 of one session's calls read UNJOINED beside their own rows (5e550059).
test('C07: the ledger row carries tool_use_id and agent_id, and the join reads id, then time, then detail', () => {
  const dir = tmp();
  try {
    const hook = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'instrument-tool-usage.js');
    const log = path.join(dir, 'ledger-hook.jsonl');
    const env = { ...process.env, ALFRED_CODE_INSTRUMENT: '1', ALFRED_CODE_INSTRUMENT_LOG: log };
    const fire = (payload: Row) => spawnSync(process.execPath, [hook], { input: JSON.stringify(payload), encoding: 'utf8', env }).status;
    assert.strictEqual(fire({ tool_name: 'Read', tool_input: { file_path: '/a/b/c.ts' }, session_id: 's1', cwd: '/x', tool_use_id: 'toolu_1', agent_id: 'ag1' }), 0);
    assert.strictEqual(fire({ tool_name: 'Read', tool_input: { file_path: '/a/b/c.ts' }, session_id: 's1' }), 0);
    const hrows = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(Object.keys(hrows[0]), ['ts', 'session', 'tool', 'detail', 'cwd', 'tool_use_id', 'agent_id', 'version'], 'the five pinned fields first, unchanged, then the three added');
    assert.deepStrictEqual([hrows[0].tool_use_id, hrows[0].agent_id, hrows[0].detail], ['toolu_1', 'ag1', 'c.ts']);
    assert.deepStrictEqual([hrows[1].tool_use_id, hrows[1].agent_id], [null, null], 'a payload without them writes null');

    // one batched message: three Edits streamed at T(0), run 8-9s later; a Bash call 1.0s late with its description
    const ms = (sec: number, frac: string): string => `2026-07-15T07:00:${String(sec).padStart(2, '0')}.${frac}Z`;
    const rows = [
      asst('m1', ms(0, '100'), [tool('e1', 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' }), tool('e2', 'Edit', { file_path: '/p/b.ts', old_string: 'a', new_string: 'b' }), tool('e3', 'Edit', { file_path: '/p/c.ts', old_string: 'a', new_string: 'b' })]),
      res(ms(9, '500'), 'e1', 'ok'), res(ms(9, '600'), 'e2', 'ok'), res(ms(9, '700'), 'e3', 'ok'),
      asst('m2', ms(20, '000'), [sh('b1', 'ls docs', { description: 'Check for legacy rule files' })]),
      res(ms(21, '500'), 'b1', 'x'),
      asst('m3', ms(30, '000'), [sh('b2', 'git status', { description: 'Show status' })]),
      res(ms(30, '600'), 'b2', 'x'),
      asst('m4', ms(40, '000'), [tool('g1', 'Grep', { pattern: 'needle' })]),
      res(ms(40, '300'), 'g1', 'x'),
    ];
    const file = write(dir, rows);
    const ledger = path.join(dir, 'tools-usage.jsonl');
    fs.writeFileSync(ledger, [
      { ts: ms(8, '200'), session: 's', tool: 'Edit', detail: 'a.ts', cwd: '/p', tool_use_id: 'e1', agent_id: null },   // new row: by id
      { ts: ms(8, '900'), session: 's', tool: 'Edit', detail: 'b.ts', cwd: '/p', tool_use_id: 'e2', agent_id: null },
      { ts: ms(9, '100'), session: 's', tool: 'Edit', detail: 'c.ts', cwd: '/p' },                                       // old row, 9s late: by detail
      { ts: ms(21, '100'), session: 's', tool: 'Bash', detail: 'Check for legacy rule files', cwd: '/p' },               // old row, 1.0s late: by detail
      { ts: ms(30, '200'), session: 's', tool: 'Bash', detail: 'Show status', cwd: '/p' },                               // old row, close: by time
      { ts: ms(41, '900'), session: 's', tool: 'Grep', detail: 'other', cwd: '/p' },                                     // names another call: orphan
    ].map(line).join(''));
    const cov = run([file, '--hook-log', ledger]).hookLog.coverage;
    assert.deepStrictEqual([cov.matchedById, cov.matchedByTime, cov.matchedByDetail, cov.matchedCalls], [2, 1, 2, 5]);
    assert.deepStrictEqual(cov.unmatchedCalls.map((c: Row) => c.tool), ['Grep'], 'a row naming another detail past the result stays apart');
    assert.strictEqual(cov.unmatchedRowCount, 1);
    assert.match(text([file, '--hook-log', ledger]), /joined: 5 call\(s\) - 2 by tool_use_id, 1 by tool \+ timestamp within 750ms, 2 by detail/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550060): a session bundle keeps its block ledger as `hook-blocks-<sid>.jsonl` beside the transcript; passing
// the bundle folder read nothing and printed a measured '0 whole-file denial(s)'.
test('C07: --hook-blocks on a bundle folder reads hook-blocks-<sid>.jsonl, and a folder with no ledger says so', () => {
  const dir = tmp();
  try {
    const sid = '11111111-2222-4333-8444-555555555555';
    const file = write(dir, [asst('m1', T(0), [tool('r1', 'Read', { file_path: '/p/Big.cs' })]), res(T(1), 'r1', 'Blocked: whole-file Read', true)], `${sid}.jsonl`);
    fs.writeFileSync(path.join(dir, `hook-blocks-${sid}.jsonl`), line({ ts: T(0), hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Read', reason: 'whole-file Read of Big.cs' }));
    const j = run([file, '--hook-blocks', dir]).hookBlocks;
    assert.deepStrictEqual([j.rows, j.given], [1, true]);
    assert.match(text([file, '--hook-blocks', dir]), /1 whole-file denial\(s\) \(hook-block ledger\)/);
    const empty = fs.mkdtempSync(path.join(dir, 'none-'));
    const k = run([file, '--hook-blocks', empty]).hookBlocks;
    assert.deepStrictEqual([k.rows, k.given], [0, false], 'no file read is no measurement');
    assert.match(k.missing, /^no ledger file for 11111111-2222-4333-8444-555555555555 in /);
    const out = text([file, '--hook-blocks', empty]);
    assert.match(out, /whole-file denial\(s\) \(transcript bracket - no ledger file for /);
    assert.match(out, /HOOK BLOCKS: no ledger file for .* - no measurement, never a zero; a repo never set up writes no row, so count its blocks from the transcript/);
    assert.match(text([file, '--hook-blocks', empty, '--report-md']), /_no ledger file for .* - no measurement, never a zero; a repo never set up writes no row, so count its blocks from the transcript\. Pass the ledger file itself\._/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The same false zero by a mistyped path: a ledger that cannot be read is no measurement either.
test('C07: --hook-blocks on a path that is not there is no measurement, in the scorecard and in both reports', () => {
  const dir = tmp();
  try {
    const file = write(dir, [asst('m1', T(0), [tool('r1', 'Read', { file_path: '/p/Big.cs' })]), res(T(1), 'r1', 'Blocked: whole-file Read', true)]);
    const absent = path.join(dir, 'no-such.jsonl');
    const k = run([file, '--hook-blocks', absent]).hookBlocks;
    assert.deepStrictEqual([k.rows, k.given], [0, false]);
    assert.strictEqual(k.missing, `no ledger could be read at ${absent}`);
    const out = text([file, '--hook-blocks', absent]);
    assert.doesNotMatch(out, /\(hook-block ledger\)/, 'no count is credited to a ledger nothing read');
    assert.match(out, /whole-file denial\(s\) \(transcript bracket - no ledger could be read at /);
    assert.match(out, /HOOK BLOCKS: no ledger could be read at /);
    assert.match(text([file, '--hook-blocks', absent, '--report-md']), /_no ledger could be read at /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550061, 5e550035): `--check-report` printed clean over a TOKEN VERDICT whose avoidable share was a word.
test('C07: --check-report fails a TOKEN VERDICT that states no avoidable <N> of <M> with a percent', () => {
  const dir = tmp();
  try {
    const report = (verdict: string) => {
      const f = path.join(dir, 'report-usage.md');
      fs.writeFileSync(f, ['# Stack usage report', '', '## Tokens (deduped per API message)', '', '| scope | cache-read | avoidable |', '|---|---|---|',
        '| main session | 40.2M | 672k |', '| share | 1.7% | |', '', '## Verdict', '', verdict, ''].join('\n'));
      return checkReport(f);
    };
    const vague = report('- **TOKEN VERDICT**: delivered a fix / cost 40.2M / avoidable: the resume reads, small. PASS.');
    assert.strictEqual(vague.status, 1);
    assert.match(vague.out, /TOKEN VERDICT without a share +line 12 - needs 'avoidable <N> of <M> tok, <P>%'/);
    const none = report('- **TOKEN VERDICT: PASS (small spend, delivered).** Delivered a fix / cost 40.2M');
    assert.strictEqual(none.status, 1, 'a verdict with no avoidable clause at all fails too');
    const measured = report('- **TOKEN VERDICT**: delivered a fix / cost 40.2M / avoidable 672k of 40.2M tok, 1.7%. PASS.');
    assert.strictEqual(measured.status, 0, measured.out);
    assert.match(measured.out, /clean - .*the TOKEN VERDICT states its avoidable share/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Audit 2026-10-20 C40 (5e550062): a report's Sweep 1 said 'none printed in the Environment table' while its own
// Environment row printed 6 unheld-stop candidates, and --check-report printed clean.
test('C40: --check-report flags a judgment line saying a table printed nothing while that table has rows', () => {
  const dir = tmp();
  try {
    const report = (env: string[], claim: string) => {
      const f = path.join(dir, 'report-usage.md');
      fs.writeFileSync(f, ['# Stack usage report', '', '## Environment', '', '| | |', '|---|---|', '| Hook ledger | absent - identity attribution unavailable, not inferred; the tool-usage ledger records only with ALFRED_CODE_INSTRUMENT=1 (default 0) |', ...env, '',
        '## Guard blocks - FILL IN (which guard fired)', '', '| hook | blocks |', '|---|---|', '| docs-session | 2 |', '',
        '## Protocol check - FILL IN', '', claim, ''].join('\n'));
      return checkReport(f);
    };
    const six = ['| Unheld-stop candidates | 6 (free-text user turn right after a no-tool end_turn): 2026-10-16T06:15:43Z→2026-10-16T06:16:00Z |'];
    const slip = report(six, '- Sweep - unheld-stop candidates: none printed in the Environment table.');
    assert.strictEqual(slip.status, 1, slip.out);
    assert.match(slip.out, /says nothing printed +line 18 - this report's 'Unheld-stop candidates' \(line 8\) prints 6/);
    // the audited case's boundary: with no candidates the row is not printed, so the same sentence is true
    const none = report([], '- Sweep - unheld-stop candidates: none printed in the Environment table.');
    assert.strictEqual(none.status, 0, `an absent row is no contradiction, and a key-value table's heading is no subject:\n${none.out}`);
    // a column table named by its heading
    const guard = report([], '- Guard blocks: no rows this session.');
    assert.strictEqual(guard.status, 1);
    assert.match(guard.out, /this report's 'Guard blocks' \(line 9\) prints 1/);
    // a row that always prints says nothing about rows; a judged count of what it lists is the fix
    assert.strictEqual(report([], '- Hook ledger: nothing flagged.').status, 0, 'an always-printed key row states no count');
    assert.strictEqual(report(six, '- Sweep - unheld-stop candidates: the 6 printed are each user-initiated.').status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550063): the compaction re-read row counted 7 files for 1 - a pipe's `| tail -40` keyed `-40` as a file, and
// a relative shell read and an absolute Read of one file keyed apart.
test('C07: a pipe option is no read target, and one file read by two spellings is one re-read', () => {
  const dir = tmp();
  try {
    const cwd = '/work/app';
    const at = (row: Row): Row => ({ ...row, cwd });
    const rows = [
      at(asst('m1', T(0), [tool('r1', 'Read', { file_path: '/work/app/src/Handler.cs' }), sh('s1', 'grep -n Foo src/x.cs | tail -40'), sh('s2', 'ls -la | head -n +5')])),
      res(T(1), 'r1', 'a'.repeat(400)), res(T(1), 's1', 'x'), res(T(1), 's2', 'y'),
      { type: 'system', timestamp: T(2), compactMetadata: { trigger: 'auto' } },
      { type: 'user', timestamp: T(2), isCompactSummary: true, message: { content: 'summary' } },
      at(asst('m2', T(3), [sh('s3', 'sed -n 1,40p src/Handler.cs'), sh('s4', 'grep -n Bar src/y.cs | tail -20'), sh('s5', 'npm test 2>&1 | tail -30')])),
      res(T(4), 's3', 'b'.repeat(300)), res(T(4), 's4', 'z'), res(T(4), 's5', 'ok'),
    ];
    const { main } = run([write(dir, rows)]);
    assert.deepStrictEqual(main.efficiency.compactionRereads.map((c: Row) => [c.files, c.chars]), [[1, 300]], 'Handler.cs once, by its relative spelling; no `-N` option is a file');
    assert.ok(!Object.keys(main.fileTouches).some((k) => /^[-+]\d/.test(k)), `no option keyed as a file: ${Object.keys(main.fileTouches)}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550064, 5e550048): a prompt typed while the model works is a `queued_command` attachment, and the header
// counted 3 user prompts over 5.
test('C07: a queued human prompt is a user turn; a queued task notification is not', () => {
  const dir = tmp();
  try {
    const queued = (ts: string, prompt: unknown, human: boolean): Row => ({ type: 'attachment', timestamp: ts, attachment: { type: 'queued_command', prompt, commandMode: human ? 'prompt' : 'task-notification', origin: { kind: human ? 'human' : 'task-notification' }, ...(human ? { humanTurn: true } : {}) } });
    const rows = [
      human(T(0), 'build the page'),
      asst('m1', T(1), [sh('b1', 'npm run build')]),
      queued(T(2), 'also move the modules link and commit', true),
      queued(T(2), '<task-notification>\n<task-id>x</task-id>\n</task-notification>', false),
      res(T(3), 'b1', 'ok'),
      queued(T(4), [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'this one is wrong' }], true),
      said('m2', T(5), 'Done.'),
    ];
    const file = write(dir, rows);
    const { main } = run([file]);
    assert.deepStrictEqual([main.userPrompts, main.queuedPrompts], [3, 2]);
    assert.match(text([file]), /user prompts 3 \(2 queued while the model worked\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550059): a queued `/clear` 3h41m after the last turn stretched the session to 5h 17m and the ledger's
// coverage to ~30%.
test('C07: the session window ends at the last activity row, and a queue-operation tail is printed as idle', () => {
  const dir = tmp();
  try {
    const rows = [
      human(T(0), 'go'),
      asst('m1', T(1), [sh('b1', 'ls', { description: 'List' })]),
      res(T(2), 'b1', 'x'),
      said('m2', T(3), 'done'),
      { type: 'system', subtype: 'away_summary', timestamp: T(5) },
      { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-07-15T10:41:00.000Z', content: '/clear' },
      { type: 'queue-operation', operation: 'dequeue', timestamp: '2026-07-15T10:41:00.100Z' },
    ];
    const file = write(dir, rows);
    const { main } = run([file]);
    assert.deepStrictEqual([main.firstTs, main.lastTs], [T(0), T(5)]);
    assert.deepStrictEqual(main.idleTail, { from: T(5), to: '2026-07-15T10:41:00.100Z', rowType: 'queue-operation' });
    const out = text([file]);
    assert.match(out, /→ 2026-07-15T07:00:05\.000Z \(0m\)/);
    assert.match(out, /idle tail 3h 41m after the last turn, to a queue-operation row/);
    assert.match(text([file, '--report-md']), /\| Session window \| .*; idle tail .* to a `queue-operation` row .* - not session time \|/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550035): 70 screenshot results read as 'Read ~933' and a spike cause '~2 tok' - an image is billed by its pixel
// dimensions, not its text, and its cost is the context growth of the turn that carried it.
test('C07: image results are counted per tool and measured from the context growth of their turn', () => {
  const dir = tmp();
  try {
    const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(4000) } };
    const at = (id: string, ts: string, cr: number, content: unknown[]): Row => ({ ...asst(id, ts, content), message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, cr, 100), content } });
    const rows = [
      human(T(0), 'check the screens'),
      at('m1', T(1), 10000, [tool('r1', 'Read', { file_path: '/p/a.png' }), tool('r2', 'Read', { file_path: '/p/b.png' })]),
      { type: 'user', timestamp: T(2), message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: [img] }, { type: 'tool_result', tool_use_id: 'r2', content: [img] }] } },
      // the next context grew 2,100: 100 of the previous answer's output, the rest the two images
      at('m2', T(3), 12100, [{ type: 'text', text: 'Both screens match.' }]),
    ];
    const file = write(dir, rows);
    const { main } = run([file]);
    assert.deepStrictEqual([main.imageResults, main.imageTok, main.imagesMeasured, main.toolCalls.Read.images], [2, 1999, 2, 2], "2,100 growth less 100 of output and 1 of the empty text parts");
    const out = text([file]);
    assert.match(out, /images 2 in tool results \(Read 2\) ~2\.0k tok, from the context growth of the turns that carried 2 of them/);
    assert.match(out, /after: image×2 \(~2\.0k tok, from the context growth\)/);
    assert.match(text([file, '--report-md']), /> images 2 in tool results \(Read 2\) ~2\.0k tok/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550035): a reference skill loaded after the flow's own clarify ask took the flow's attribution - 148 of 180
// messages charged to a plugin reference, 11 to the flow whose cycle was the whole session.
test('C07: a reference skill loaded while a flow cycle is open folds into it; another flow skill opens its own phase', () => {
  const dir = tmp();
  try {
    const stamped = (id: string, ts: string, skill: string | null, content: unknown[]): Row => ({ ...asst(id, ts, content), attributionSkill: skill });
    const rows = [human(T(0), '/task-solve the brief'), stamped('m0', T(1), null, [tool('k1', 'Skill', { skill: 'task-solve' })]), res(T(2), 'k1', 'ok')];
    for (let i = 0; i < 7; i += 1) rows.push(stamped(`a${i}`, T(3 + i), 'task-solve', [{ type: 'text', text: 'working' }]));
    rows.push(stamped('q1', T(11), 'task-solve', [tool('ask', 'AskUserQuestion', { questions: [] })]), res(T(12), 'ask', 'B'));
    rows.push(stamped('m1', T(13), 'task-solve', [tool('k2', 'Skill', { skill: 'figma:figma-use' })]), res(T(14), 'k2', 'ok'));
    for (let i = 0; i < 6; i += 1) rows.push(stamped(`f${i}`, T(15 + i), 'figma:figma-use', [{ type: 'text', text: 'designing' }]));
    rows.push(stamped('q2', T(22), 'figma:figma-use', [tool('ask2', 'AskUserQuestion', { questions: [] })]), res(T(23), 'ask2', 'go'));
    rows.push(stamped('m2', T(24), 'figma:figma-use', [tool('k3', 'Skill', { skill: 'alfred-code:task-verify-plan' })]), res(T(25), 'k3', 'ok'));
    for (let i = 0; i < 3; i += 1) rows.push(stamped(`v${i}`, T(26 + i), 'alfred-code:task-verify-plan', [{ type: 'text', text: 'checking' }]));
    const { main } = run([write(dir, rows)]);
    assert.strictEqual(main.companionOf['figma:figma-use'], 'task-solve', 'the reference serves the open flow');
    assert.strictEqual(main.companionOf['alfred-code:task-verify-plan'], undefined, 'a flow phase after an ask is its own phase');
    assert.strictEqual(main.skillAttribution['figma:figma-use'], undefined, "the reference's messages are the flow's");
    assert.ok(main.skillAttribution['task-solve'].msgs >= 15, `task-solve carries its cycle: ${JSON.stringify(main.skillAttribution)}`);
    assert.strictEqual(main.skillAttribution['alfred-code:task-verify-plan'].msgs, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550030, 5e550034): the session-start `instructions` attachment carries each standing file with its text; the
// analyzer never read it, so the floor was one number, a renamed rule loaded under both names was invisible, and the
// rules inventory came from today's disk only.
test('C07: the instructions attachment is the floor breakdown, flags a rule loaded under both names, and joins the rules inventory', () => {
  const dir = tmp();
  try {
    const renamed: Record<string, string> = JSON.parse(fs.readFileSync(new URL('../meta/stack-manifest.json', import.meta.url), 'utf8')).renamed.rules;
    const first = Object.entries(renamed)[0];
    assert.ok(first, 'the manifest renames at least one rule');
    const [old, now] = first;
    const root = path.join(dir, 'proj');
    fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'rules', `${now}.md`), '# rule\\n');
    const rows = [
      { type: 'attachment', timestamp: T(0), cwd: root, attachment: { type: 'instructions', files: [
        { path: `${root}/.claude/rules/${old}.md`, type: 'Project', content: 'x'.repeat(4000) },
        { path: `${root}/.claude/rules/${now}.md`, type: 'Project', content: 'y'.repeat(3000) },
        { path: `${root}/CLAUDE.md`, type: 'Project', content: 'z'.repeat(8000) },
      ] } },
      { ...human(T(1), 'go'), cwd: root },
      said('m1', T(2), 'ok'),
    ];
    const file = write(dir, rows);
    const { main, inventory } = run([file]);
    assert.deepStrictEqual(main.instructionFiles.map((f: Row) => f.chars), [4000, 3000, 8000]);
    const out = text([file]);
    assert.match(out, new RegExp(`instructions at session start: 3 file\\(s\\), 15000 chars \\(~3\\.8k tok\\) - proj/CLAUDE\\.md 8000, ${old}\\.md 4000, ${now}\\.md 3000`));
    assert.match(out, new RegExp(`LOADED TWICE under a renamed rule's old and new name: ${old}\\.md \\+ ${now}\\.md - ~1\\.0k tok`));
    const r = inventory.rules.find((x: Row) => x.name === `${old}.md`);
    assert.ok(r, "the stale copy the session was given is in its rules inventory");
    assert.match(text([file, '--report-md']), /\*\*Loaded twice\*\* under a renamed rule's old and new name/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (5e550047): cost-state sums every model the session billed, seats included; subtracting the main transcript alone
// named a 66.5M 'untranscribed' gap where main + seats left 17.6M.
test('C07: the untranscribed gap subtracts the seats\' transcripts, and none is named when they cover the bill', () => {
  const dir = tmp();
  try {
    const cost = (cr: number): Row => ({ type: 'cost-state', sessionId: 'x', modelUsage: { 'claude-sonnet-5': { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: cr, cacheCreationInputTokens: 0 } } });
    const seat = (cr: number): void => {
      const sub = path.join(dir, 'session', 'subagents');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, 'agent-s1.meta.json'), JSON.stringify({ agentType: 'demo-seat' }));
      fs.writeFileSync(path.join(sub, 'agent-s1.jsonl'), line({ ...asst('s1', T(2), [{ type: 'text', text: 'ok' }]), message: { id: 's1', model: 'claude-sonnet-5', usage: usage(1, 0, cr, 5), content: [{ type: 'text', text: 'ok' }] } }));
    };
    const main = (cr: number): string => write(dir, [human(T(0), 'go'), { ...asst('m1', T(1), [{ type: 'text', text: 'ok' }]), message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 1000, 5), content: [{ type: 'text', text: 'ok' }] } }, cost(cr)]);
    seat(6000);
    const file = main(10000);
    const j = run([file]).main;
    assert.deepStrictEqual(j.untranscribed, { cacheRead: 3000, contexts: 3, seatsCacheRead: 6000 }, '10,000 billed less 1,000 main and 6,000 seats');
    assert.match(text([file]), /untranscribed calls: cost-state cache-read 10\.0k vs transcript 1\.0k \+ seats 6\.0k - gap 3\.0k/);
    const covered = main(7000);
    assert.strictEqual(run([covered]).main.untranscribed, undefined, 'main + seats cover the bill: no gap is named');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// C07 (T1 cross-track, 5e550039): every guard's block row carries `agent` and `tool_use_id`, and the HOOK BLOCKS total
// splits the main session from the seats - a seat's blocks read as the main session's before. Driven through a real
// guard, so the shared telemetry copy and the analyzer are held to each other.
test('C07: a block row names the agent and the call, and HOOK BLOCKS splits main from seat', () => {
  const dir = tmp();
  try {
    const sid = '55555555-6666-4777-8888-999999999999';
    const proj = path.join(dir, 'proj');
    fs.mkdirSync(proj);
    const rm = (extra: Row) => legacyBlock(spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js')], {
      input: JSON.stringify({ session_id: sid, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, cwd: proj, ...extra }),
      encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } })).status;
    assert.strictEqual(rm({ tool_use_id: 'toolu_main' }), 2);
    assert.strictEqual(rm({ tool_use_id: 'toolu_seat', agent_id: 'a1b2', agent_type: 'Explore' }), 2);
    const blocks = path.join(proj, '.alfred', 'statistics', 'hook-blocks');
    const rows = fs.readFileSync(path.join(blocks, `${sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(rows.map((r) => [r.agent, r.tool_use_id]), [[null, 'toolu_main'], ['a1b2', 'toolu_seat']]);
    // a row from before the field is counted apart, never guessed
    fs.appendFileSync(path.join(blocks, `${sid}.jsonl`), JSON.stringify({ ts: T(9), hook: 'guard-catastrophic-rm.js', event: 'PreToolUse', tool: 'Bash', reason: 'Blocked: old row' }) + '\n');
    const file = write(dir, [asst('m1', T(0), [sh('toolu_main', 'rm -rf /')]), res(T(1), 'toolu_main', 'Blocked', true)], `${sid}.jsonl`);
    assert.match(text([file, '--hook-blocks', blocks]), /3 block\(s\) total \(1 main session, 1 seat, 1 from rows with no agent field\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
