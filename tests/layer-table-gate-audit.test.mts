// layer-table-gate-audit.test.mts - unapplied voids, the footer line, the denial valve, the plugin-settings report, the install audit
// and the validate audit asks.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { auditFiles } from '../scripts/layer-table/audit-redirects.mts';
import { PRINTED } from '../scripts/layer-table/constants.mts';
import { ANS, EMIT, HOOK, TMP, UNPASTED, ask, audit, call, denied, inProject, layerAsk, own, recompute, result, run, runPost, say, table, tbl, transcriptOf, typed, verdicted, voided, walked, type AskInput, type AskResponse, type Env, type Row } from './layer-table-gate-fixture.mts';

// A void Claude Code did not apply (an output it judged off-schema) still leaves its `hook_blocking_error` row carrying
// the marker: the readers take that row as the void, and the next gate run writes one `void-not-applied` probe row.
const blocking = (id: string, top = false): Row => (top
  ? { type: 'attachment', toolUseID: id, attachment: { type: 'hook_blocking_error', blockingError: 'alfred-code layer-table gate: the agents table ran but its output is not in your message - void' } }
  : { type: 'attachment', attachment: { type: 'hook_blocking_error', toolUseID: id, blockingError: 'alfred-code layer-table gate: the agents table ran but its output is not in your message - void' } });
const rawAnswer = (id: string): Row[] => [call(id, 'AskUserQuestion', layerAsk('Agents: keep the marked rows?')), result(id, 'User has answered your questions: "Keep as shown?"="Recommended"')];

test('an unapplied void still holds the walk, and writes one probe row', () => {
  for (const top of [false, true]) {
    const proj = fs.mkdtempSync(path.join(TMP, 'probe-'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 3.2.1\n');
    const p = transcriptOf([typed('/alfred-code:init'), ...walked('rules'), tbl('agents'), result('t-agents', 'total: 43 agents'), ...rawAnswer('a1'), blocking('a1', top)]);
    const go = () => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'pv', tool_name: 'Bash', tool_input: { command: EMIT }, transcript_path: p, tool_use_id: 'own' }),
      encoding: 'utf8', cwd: proj, env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
    const r = verdicted(go());
    assert.strictEqual(r.status, 'ask', r.stderr);
    assert.match(r.stderr, /agents ask never happened/);
    go();
    const rows = fs.readFileSync(path.join(proj, '.alfred', 'statistics', 'hook-blocks', 'pv.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const probes = rows.filter((x) => x.mode === 'probe' && x.kind === 'void-not-applied');
    assert.deepStrictEqual(probes.map((x) => x.detail.id), ['a1'], `top-level toolUseID ${top}: one probe row, a second run writes none`);
  }
});

test('four unapplied voids of one kind - the fourth passes', () => {
  const rows = [...UNPASTED(), ...rawAnswer('v1'), blocking('v1'), ...rawAnswer('v2'), blocking('v2'), ...rawAnswer('v3'), blocking('v3')];
  assert.strictEqual(runPost(rows).stdout, '');
  assert.ok(voided(runPost([...UNPASTED(), ...rawAnswer('v1'), blocking('v1'), ...rawAnswer('v2'), blocking('v2')])), 'the third still voids');
});

test('the void part switch', () => {
  const off = { ALFRED_CODE_HOOKS_OFF: 'guard-layer-table:void' };
  assert.strictEqual(runPost(UNPASTED(), ANS, off).stdout, '');
  const r = run([typed('/alfred-code:configure'), recompute, result('r1', '')], layerAsk('Agents: install the marked rows?'), off);
  assert.strictEqual(r.status, 'ask', 'the never-ran check is no part of the void');
});

test('a table before a compaction summary is not judged (Review Focus 2)', () => {
  const summary = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary' } };
  assert.strictEqual(runPost([table('agents'), result('t1', 'total: 43 agents'), summary]).stdout, '');
});

// 2.8.0: the block row goes to the data root's statistics/ (stack/hooks/layout.mts's home, read here by its pinned
// data-root reader - setup-plugin/hooks/ ships apart from the stack's copy); a relative key is not read.
test('2.8.0: the block row lands in <data root>/statistics/hook-blocks/', () => {
  const cases: Array<[string, Env]> = [['.alfred', {}], ['.alfred', { ALFRED_CODE_DATA_PATH: '.data' }]];
  for (const [data, env] of cases) {
    const proj = fs.mkdtempSync(path.join(TMP, 'rows-'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'version: 2.8.0\n');
    const p = transcriptOf([typed('/alfred-code:init'), say('[step 5/12 - agents]'), table('agents'), result('t1', ' 1  x\ntotal: 43 agents - if fewer')]);
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'lt', hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: ask, tool_use_id: 'a9', tool_response: ANS, transcript_path: p }),
      encoding: 'utf8', cwd: proj, env: { ...process.env, CLAUDE_PROJECT_DIR: proj, ...env } });
    assert.strictEqual(JSON.parse(r.stdout).decision, 'block', r.stderr);
    const rows = fs.readFileSync(path.join(proj, data, 'statistics', 'hook-blocks', 'lt.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(rows.map((x) => [x.hook, x.event]), [['guard-layer-table.js', 'PostToolUse']], `${data}: one row`);
    assert.ok(!fs.existsSync(path.join(proj, '.alfred', 'docs', 'hook-blocks')), `${data}: none under the docs root`);
    assert.ok(!fs.existsSync(path.join(proj, '.data')), 'nothing under the folder a key names');
  }
});

test('allows the ask once the footer line is in the assistant text', () => {
  const r = runPost([typed('/alfred-code:init'), table('agents'), result('t1', 'total: 43 agents'), say('```\n 1  x\ntotal: 43 agents - if fewer rows are visible above\n```')]);
  assert.strictEqual(r.stdout, '');
});

test('a footer for a DIFFERENT layer does not satisfy the gate', () => {
  assert.ok(voided(runPost([say('```\ntotal: 18 rules\n```'), table('agents'), result('t1', 'total: 43 agents')])));
});

test('keeps denying a retry that only CLAIMS the paste - the measured skills turn did it three times', () => {
  assert.ok(voided(runPost([table('skills'), result('t1', 'total: 78 skills'), ...denied(1), say('[step 6/12 - skills] full 78-row catalog, pasted below'), ...denied(2)])));
});

test('the table only in the ask preview panel does not count', () => {
  const withPreview: AskInput = { questions: [{ ...ask.questions[0], options: [{ label: 'Recommended', description: 'x', preview: 'total: 78 skills' }, { label: 'All', description: 'y' }] }] };
  assert.ok(voided(runPost([table('skills'), result('t1', 'total: 78 skills')], ANS, {}, withPreview)));
});

test('lets the ask through after three denials for the same table call - never loops the walk', () => {
  assert.strictEqual(runPost([table('skills'), result('t1', 'total: 78 skills'), ...denied(1), ...denied(2), ...denied(3)]).stdout, '');
});

test('a new table call resets the denial count', () => {
  assert.ok(voided(runPost([table('agents'), ...denied(1, 'agents'), ...denied(2, 'agents'), ...denied(3, 'agents'), say('```\ntotal: 43 agents\n```'), table('skills'), result('t1', 'total: 78 skills')])));
});

const settings = (extra = '') => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/plugin-settings.js" --catalog c.json --config-dir ~/.claude --installed claude-hud${extra}` });
const report = 'claude-hud  display.showTools  missing\nclaude-hud  missing: 2 · differs: 0 · match: 5';

test('the plugin-settings report counts as a decision table - its closing line must be pasted', () => {
  assert.ok(voided(runPost([settings(), result('t1', report)])));
  assert.strictEqual(runPost([settings(), result('t1', report), say('```\n' + report + '\n```')]).stdout, '');
});

test('the plugin-settings --apply run is not a decision table', () => {
  assert.strictEqual(runPost([settings(' --apply'), result('t1', 'applied: 2')]).stdout, '');
});

// Measured 2026-09-15: setup skips the report silently on `nothing to offer`, and every later ask
// (CLAUDE.md, gitignore, blockers) was denied three times over a table that never existed.
test('a plugin-settings run with nothing to offer is no table - later asks pass', () => {
  const none = 'plugin-settings: nothing to offer (no catalog row for the installed plugins)';
  assert.strictEqual(runPost([settings(), result('t1', none), say('Next: the CLAUDE.md step.')]).stdout, '');
  // F16: every row already matching is nothing to offer too.
  const matched = '# claude-hud\n  settings.json\n    match    statusLine.refreshInterval -> 5\n\nplugin-settings: nothing to offer - 1 already match';
  assert.strictEqual(runPost([settings(), result('t1', matched), say('Next: the CLAUDE.md step.')]).stdout, '');
});

// validate's post-check pastes the install audit before its one ask on a high row.
const installAudit = (extra = '') => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/audit-install.js" .${extra}` });
const auditTable = '| Severity | Where | Finding | Fix |\n|---|---|---|---|\n| high | .mcp.json | mcp server a launches an unpinned package | pin it to a version, or re-run the stack update |';

test('the install audit counts as a decision table - its last row must be pasted', () => {
  assert.ok(voided(runPost([installAudit(), result('t1', auditTable)])));
  assert.strictEqual(runPost([installAudit(), result('t1', auditTable), say('```\n' + auditTable + '\n```')]).stdout, '');
});

test('an install audit with nothing to report, or its --json form, is no table', () => {
  assert.strictEqual(runPost([installAudit(), result('t1', 'install audit: nothing to report'), say('Clean.')]).stdout, '');
  assert.strictEqual(runPost([installAudit(' --json'), result('t1', '[]')]).stdout, '');
});

// A command continued over lines with a trailing backslash is the same table call.
test('a multi-line stack-select --table command is still a table call', () => {
  const multi = call('t1', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" \\\n  --selection "$TMP/raw.json" \\\n  --table skills --recs r.json' });
  assert.ok(voided(runPost([multi, result('t1', ' 1  x\ntotal: 78 skills')])));
  assert.strictEqual(runPost([multi, result('t1', 'total: 78 skills'), say('```\ntotal: 78 skills\n```')]).stdout, '');
});

test('a result given as content blocks is read the same way', () => {
  assert.ok(voided(runPost([settings(), result('t1', [{ type: 'text', text: report }])])));
});

test('validate audit flags gate their own ask too - denied with no state word pasted', () => {
  for (const flag of ['redundant', 'missing', 'evidence-gaps', 'judgment']) {
    const r = runPost([audit(flag), result('t1', `${flag}: agent x - owned by wpf, not detected`)]);
    assert.ok(voided(r), `--${flag} should void`);
    assert.match(r.out.reason, /audit ran/);
  }
});

test('validate audit flags pass once the layer table state word is pasted', () => {
  assert.strictEqual(runPost([audit('redundant'), result('t1', ''), say('```\n 1 | x | REDUNDANT | owned by wpf, not detected\n```')]).stdout, '');
});

test('the judgment audit passes on its own JUDGMENT-DROP/ADD words, not REDUNDANT/MISSING', () => {
  assert.strictEqual(runPost([audit('judgment'), result('t1', ''), say('```\n 1 | skill x | JUDGMENT-DROP | reason\n```')]).stdout, '');
});

// B2 (session audit R2, R3): an audit that printed nothing to its result has no table to paste, an ask that names its own
// rows shows them, and the paste check ends at an earlier ask about something else. A REDIRECTED audit (validate's
// `> "$TMP/x.out"` battery) always reads back empty, so its empty result proves nothing and it keeps the state-word proof.
const oneAsk = (question: string): AskInput => ({ questions: [{ question, header: 'Apply', multiSelect: false, options: [{ label: 'Yes (Recommended)', description: 'x' }, { label: 'No', description: 'y' }] }] });
const PLACEHOLDER = '(Bash completed with no output)';
const appliedAnswer = (q: string): AskResponse => ({ questions: oneAsk(q).questions, answers: { [q]: 'Yes (Recommended)' }, annotations: {} });
const auditPrinted = (flag: string): Row => call('t1', 'Bash', { command: `node "$TMP/repo/scripts/stack-select.js" --${flag} --ignored-in x --installed i.json --recs r.json 2>/dev/null` });
const redirected = (command: string): Row => call('t1', 'Bash', { command });
const validateAsk = 'Rules: 2 MISSING, 0 REDUNDANT - apply the reconcile?';

test('B2 R2: an empty, unredirected --redundant output needs no table, so the AGENTS.md apply ask is not voided', () => {
  const q = 'Apply the AGENTS.md changes?';
  for (const empty of ['', PLACEHOLDER, `  ${PLACEHOLDER}\n`]) {
    const r = runPost([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', empty)], appliedAnswer(q), {}, oneAsk(q));
    assert.strictEqual(r.stdout, '', `empty output ${JSON.stringify(empty)}`);
  }
  assert.strictEqual(run([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', PLACEHOLDER)], oneAsk(q)).status, 0);
});

test('B2 R2: an unredirected audit that printed rows is still held to its state word', () => {
  const q = 'Apply the AGENTS.md changes?';
  const r = runPost([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', 'redundant: agent wpf-implementer - owned by wpf, not detected')], appliedAnswer(q), {}, oneAsk(q));
  assert.ok(voided(r), r.stdout);
  assert.match(r.out.reason, /redundant audit ran/);
});

test('B2: a redirected audit reads back empty whatever it holds, so its count-only ask with no table pasted is void', () => {
  const rows = (command: string, empty: string) => [typed('/alfred-code:validate'), redirected(command), result('t1', empty)];
  const cmds = [
    'node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json > "$TMP/redundant.out"',
    'node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json >> "$TMP/missing.out" 2>&1',
    'node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json 2>&1 | tee "$TMP/missing.out"',
    'node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json &> "$TMP/r.out"',
  ] as const;
  for (const cmd of cmds) {
    for (const empty of ['', PLACEHOLDER]) {
      assert.ok(voided(runPost(rows(cmd, empty), appliedAnswer(validateAsk), {}, oneAsk(validateAsk))), `${cmd} / ${JSON.stringify(empty)}`);
    }
  }
  const pasted = [...rows(cmds[0], PLACEHOLDER), say('```\n 1 | rule x | MISSING | needed by baseline\n```')];
  assert.strictEqual(runPost(pasted, appliedAnswer(validateAsk), {}, oneAsk(validateAsk)).stdout, '', 'the same with the table pasted passes');
});

// W2.5: a redirected audit has no table in its result, so the void names the file that holds it and prints no block.
test('W2.5: a redirected audit void names its file, with no printed block', () => {
  const cmds: Array<[string, string]> = [
    ['node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json > "$TMP/audit.out"', '$TMP/audit.out'],
    ['node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json >> "$TMP/audit.out" 2>&1', '$TMP/audit.out'],
    ['node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json 2>&1 | tee -a "$TMP/audit.out"', '$TMP/audit.out'],
    ['node "$TMP/repo/scripts/stack-select.js" --missing --installed i.json > "$TMP/my audit.out"', '$TMP/my audit.out'],
    ['node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json &> audit.out', 'audit.out'],
  ];
  for (const [cmd, file] of cmds) {
    for (const body of cmd.includes('tee') ? ['', PLACEHOLDER] : ['', PLACEHOLDER, 'exit 0']) {
      const r = runPost([typed('/alfred-code:validate'), redirected(cmd), result('t1', body)], appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
      assert.ok(voided(r), `${cmd} / ${JSON.stringify(body)}`);
      assert.ok(r.out.reason.includes(file), `names ${file}: ${r.out.reason}`);
      assert.match(r.out.reason, /fenced block/);
      assert.ok(!r.out.reason.includes(PRINTED), 'no printed block');
      assert.ok(!r.out.reason.includes('exit 0') && !r.out.reason.includes(PLACEHOLDER), 'no exit-code or placeholder text in the reason');
    }
  }
});

test('W2.5: an audit call names each stdout file word, and none where there is none', () => {
  const files = (tail: string): string[] => auditFiles(`stack-select.js --missing ${tail}`, '');
  assert.deepStrictEqual(files('--x > "$TMP/o.out" 2>&1'), ['$TMP/o.out']);
  assert.deepStrictEqual(files('2>/dev/null >> o.out'), ['o.out']);
  assert.deepStrictEqual(files('1> o.out'), ['o.out']);
  assert.deepStrictEqual(files('&> o.out'), ['o.out']);
  assert.deepStrictEqual(files('| tee -a o.out'), ['o.out']);
  assert.deepStrictEqual(files('> "x y.out"\nb >> \'z.out\' | tee -a w.out > /dev/null > NUL'), ['x y.out', 'z.out', 'w.out']);
  for (const none of ['', '2>&1', '2> err.txt', '>', '| tee', '> /dev/null', '> NUL']) assert.deepStrictEqual(files(none), [], none);
});

test('W2.5: a battery of audits in one call names every file; the line asks for rows with a capital state word', () => {
  const sel = 'node "$TMP/repo/scripts/stack-select.js"';
  const battery = [`${sel} --redundant --installed i.json > "$TMP/redundant.out"`, `${sel} --missing --installed i.json > "$TMP/missing.out"`,
    `${sel} --evidence-gaps --installed i.json > "$TMP/evidence.out"`, `${sel} --judgment j.json --installed i.json > "$TMP/judgment.out"`].join('\n');
  const rows = [typed('/alfred-code:validate'), redirected(battery), result('t1', PLACEHOLDER)];
  const r = runPost(rows, appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
  assert.ok(voided(r));
  for (const f of ['redundant', 'missing', 'evidence', 'judgment']) assert.ok(r.out.reason.includes(`$TMP/${f}.out`), `names ${f}.out`);
  assert.match(r.out.reason, /MISSING: <row>/);
  const asked = [...rows, say('```\nMISSING: rule alfred-x - needed by baseline\nREDUNDANT: agent wpf-implementer - owned by wpf\n```')];
  assert.strictEqual(runPost(asked, appliedAnswer(validateAsk), {}, oneAsk(validateAsk)).stdout, '', 'a paste written as the line asks passes');
  const raw = [...rows, say('```\nmissing: rule alfred-x - needed by baseline\n```')];
  assert.ok(voided(runPost(raw, appliedAnswer(validateAsk), {}, oneAsk(validateAsk))), 'the raw lowercase paste stays void');
});

// The word the line asks for, per audit, and a row pasted as the line asks. AUDIT_PROOF stays as it is, so each word is one it accepts.
const SEL = 'node "$TMP/repo/scripts/stack-select.js"';
const AUDITS: Array<{ flag: string; cmd: string; word: string; rows: string[]; raw: string[]; other: string }> = [
  { flag: 'redundant', cmd: `${SEL} --redundant --installed i.json > "$TMP/redundant.out"`, word: 'REDUNDANT', rows: ['REDUNDANT: agent wpf-implementer - owned by wpf, not detected'], raw: ['redundant: agent wpf-implementer - owned by wpf, not detected'], other: 'JUDGMENT-DROP: <row>' },
  { flag: 'missing', cmd: `${SEL} --missing --installed i.json > "$TMP/missing.out"`, word: 'MISSING', rows: ['MISSING: rule alfred-x - needed by baseline, not installed'], raw: ['missing: rule alfred-x - needed by baseline, not installed'], other: 'JUDGMENT-DROP: <row>' },
  { flag: 'evidence-gaps', cmd: `${SEL} --evidence-gaps --installed i.json > "$TMP/evidence.out"`, word: 'MISSING', rows: ['MISSING: skill npm - package.json, not installed'], raw: ['evidence-missing: skill npm - package.json, not installed'], other: 'JUDGMENT-DROP: <row>' },
  { flag: 'judgment', cmd: `${SEL} --judgment j.json --installed i.json > "$TMP/judgment.out"`, word: 'JUDGMENT-DROP', rows: ['JUDGMENT-DROP: overlap skill a, skill b', 'JUDGMENT-DROP: dormant skill c'], raw: ['overlap: skill a, skill b', 'dormant: skill c'], other: 'REDUNDANT: <row>' },
];
test('W2.5: for each audit alone and the whole battery, a paste written as the line asks passes; the raw paste stays void', () => {
  const sets = [...AUDITS.map((a) => [a]), AUDITS];
  for (const set of sets) {
    const rows = [typed('/alfred-code:validate'), redirected(set.map((a) => a.cmd).join('\n')), result('t1', PLACEHOLDER)];
    const r = runPost(rows, appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
    assert.ok(voided(r));
    const label = set.map((a) => a.flag).join('+');
    for (const a of set) assert.ok(r.out.reason.includes(`${a.word}: <row>`), `${label}: the line gives ${a.word} for ${a.flag}`);
    if (set.length === 1) assert.ok(!r.out.reason.includes(set[0]?.other ?? ''), `${label}: no word of another audit`);
    const pasted = [...rows, say('```\n' + set.flatMap((a) => a.rows).join('\n') + '\n```')];
    assert.strictEqual(runPost(pasted, appliedAnswer(validateAsk), {}, oneAsk(validateAsk)).stdout, '', `${label}: pasted as the line asks`);
    const raw = [...rows, say('```\n' + set.flatMap((a) => a.raw).join('\n') + '\n```')];
    assert.ok(voided(runPost(raw, appliedAnswer(validateAsk), {}, oneAsk(validateAsk))), `${label}: the raw paste stays void`);
  }
});

test('W2.5: a tee that printed its table keeps the printed void; the null device is no file', () => {
  const rows = 'redundant: agent wpf-implementer - owned by wpf, not detected';
  const tee = redirected('node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json | tee "$TMP/r.out"');
  const r = runPost([typed('/alfred-code:validate'), tee, result('t1', rows)], appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
  assert.ok(voided(r));
  assert.ok(r.out.reason.includes(rows) && r.out.reason.includes(PRINTED), 'the table is printed as today');
  const dev = redirected('node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json > /dev/null');
  const d = runPost([typed('/alfred-code:validate'), dev, result('t1', rows)], appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
  assert.ok(!d.out || !d.out.reason.includes('/dev/null'), 'the null device is no file');
});

test('W2.5: a stdout audit still prints its table, and a 2>&1-only audit is no redirect', () => {
  const rows = 'redundant: agent wpf-implementer - owned by wpf, not detected';
  const r = runPost([typed('/alfred-code:validate'), auditPrinted('redundant'), result('t1', rows)], appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
  assert.ok(voided(r));
  assert.ok(r.out.reason.includes(rows), 'the table is printed');
  const both = runPost([typed('/alfred-code:validate'), redirected('node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json 2>&1'), result('t1', rows)], appliedAnswer(validateAsk), {}, oneAsk(validateAsk));
  assert.ok(voided(both));
  assert.ok(both.out.reason.includes(rows), '2>&1 alone prints as today');
});

test('B2: stderr-only redirects do not make an audit a redirected one', () => {
  const q = 'Apply the AGENTS.md changes?';
  for (const tail of ['2>/dev/null', '2>&1', '2> "$TMP/err.txt"', '']) {
    const r = runPost([typed('/alfred-code:validate'), redirected(`node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json ${tail}`), result('t1', PLACEHOLDER)], appliedAnswer(q), {}, oneAsk(q));
    assert.strictEqual(r.stdout, '', `tail ${JSON.stringify(tail)}`);
  }
});

test('B2 R3: an audit ask whose question names the rows counts as pasted; a count alone does not', () => {
  const rows = [typed('/alfred-code:validate'), auditPrinted('missing'), result('t1', 'missing: rule alfred-x - needed by baseline')];
  for (const named of ['Rules: 2 MISSING (alfred-x, alfred-y) - apply the reconcile?', 'Add MISSING: rules/alfred-x.md?', 'Rules: MISSING rule alfred-x - add it?']) {
    assert.strictEqual(runPost(rows, appliedAnswer(named), {}, oneAsk(named)).stdout, '', named);
    assert.strictEqual(run(rows, oneAsk(named)).status, 0);
  }
  for (const counted of [validateAsk, 'Add 3 MISSING?', 'Rules: MISSING: 3 - apply?', 'Rules: apply the reconcile?']) {
    assert.ok(voided(runPost(rows, appliedAnswer(counted), {}, oneAsk(counted))), `a count is no row: ${counted}`);
  }
});

test('B2: an earlier ask that is no layer ask ends the walk back, so the table before it is not judged again', () => {
  const foreign = oneAsk('Update AGENTS.md?');
  const rows = [...UNPASTED(), call('f1', 'AskUserQuestion', foreign), result('f1', 'No response after 300s - the user may be away', true)];
  assert.strictEqual(runPost(rows).stdout, '');
  assert.strictEqual(run(rows).status, 0);
  const own = [...UNPASTED(), call('e1', 'AskUserQuestion', layerAsk('Agents: keep the marked rows?')), result('e1', 'No response after 300s - the user may be away', true)];
  assert.ok(voided(runPost(own)), 'an errored layer ask is the same decision, so the walk goes on past it');
});

test('an ask with no table call in the transcript is untouched', () => {
  assert.strictEqual(run([typed('which branch?'), say('Looking.')]).status, 0);
  assert.strictEqual(runPost([typed('which branch?'), say('Looking.')]).stdout, '');
});

test('fail-open on a missing transcript or garbage payload', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8', ...inProject() });
  assert.strictEqual(r.status, 0);
  const r2 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'AskUserQuestion', transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.strictEqual(r2.status, 0);
  const r3 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_response: ANS, transcript_path: path.join(TMP, 'nope.jsonl') }), encoding: 'utf8', ...inProject() });
  assert.deepStrictEqual([r3.status, r3.stdout], [0, '']);
});
