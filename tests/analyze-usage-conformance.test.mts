// analyze-usage-conformance.test.mts - plugin-scoped sessions, style rule attaches, the conformance section and idle
// compactions.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { after, test } from 'node:test';
import { houseBare, JUDGMENT_HEAD_RE } from '../scripts/analyze-usage-command.mts';
import { SCRIPT, bash, cli, defined, fixture, invAsst, invRow, line, result, run, tmp, usage, use, writeInventory } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

// A session names the stack's items plugin-scoped (`alfred-code:` or a per-stack `alfred-code-<x>:`):
// they join the bare inventory rows, and the project's stamp is the vintage.
test('a plugin-scoped session: its alfred-code scoped names join the bare inventory, and its stamp is the vintage', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'sha: abcdef1234567890\nversion: 1.3.0\ninstalled: 2026-07-01T00:00:00Z\n');
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, [
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'alfred-code:alpha-skill' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    line(invAsst('m2', '2026-07-15T07:01:00.000Z', [use('t2', 'Task', { subagent_type: 'alfred-code-web-angular:demo-implementer', description: 'build one task' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:01:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'done' }] } }),
  ].join(''));
  const { inventory } = run([file, '--inventory', claude, '--plugins', pluginsFile]);
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'alpha-skill')).how, ['Skill call x1']);
  assert.strictEqual(invRow(inventory.skills, 'alfred-code:alpha-skill'), undefined, 'the row did not split in two');
  assert.deepStrictEqual(defined(invRow(inventory.agents, 'demo-implementer')).how, ['dispatched x1']);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| Stack install \| v1\.3\.0 .*installed before this session ran \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Task 22, then the capture-awareness merge (2026-10-29): a rule the code-style capture generated names the skill it ran
// under then - every renamedTopics name of the project-code-style part - and an update's respell names capture-awareness.
// All of them count as a rule attach; a name of another part never does.
test('style rule attaches: a rule under any of the code-style capture\'s names counts, another part\'s does not', () => {
  const topics = JSON.parse(fs.readFileSync(new URL('../meta/stack-manifest.json', import.meta.url), 'utf8')).renamedTopics;
  const olds = Object.keys(topics).filter((k) => topics[k] === 'project-code-style');
  assert.ok(olds.includes('capture-project-code-style') && olds.length >= 3, 'the map names the capture\'s old spellings'); // legacy
  const dir = tmp();
  const said = (i: number, name: string) => ({ type: 'user', timestamp: `2026-07-15T07:00:${String(i).padStart(2, '0')}.000Z`, message: { content: `# Project code style (generated - the ${name} skill owns this rule)` } });
  const other = defined(Object.keys(topics).find((k) => topics[k] === 'architecture'));
  const file = fixture(dir, [...olds.map((n, i) => said(i, n)), said(40, 'capture-awareness'), said(41, other),
    { type: 'assistant', timestamp: '2026-07-15T07:00:50.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 1, 1), content: [{ type: 'text', text: 'ok' }] } }]);
  try { assert.strictEqual(run([file]).main.styleRuleAttaches, olds.length + 1); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('houseBare: a session recorded before a rename joins the item under its new name, scoped or bare', () => {
  // The old names come from the manifest's rename map, so this cannot drift from it.
  const { renamed } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
  const oldOf = (map: Record<string, string>, now: string, re: RegExp) => Object.keys(map).find((o) => map[o] === now && re.test(o));
  const prefixed = oldOf(renamed.skills, 'task-solve', /^alfred-/);
  const older = oldOf(renamed.skills, 'task-solve', /^project-/);
  const seat = oldOf(renamed.agents, 'issue-diagnoser-ci', /^alfred-/);
  assert.ok(prefixed && older && seat, 'the map renames task-solve twice and the ci seat once');
  assert.strictEqual(houseBare(`alfred-code:${prefixed}`), 'task-solve', 'a 2.2.0 prefix drop, plugin-scoped');
  assert.strictEqual(houseBare(prefixed), 'task-solve', 'and bare');
  assert.strictEqual(houseBare(older), 'task-solve', 'an older name lands on the current one in one step');
  assert.strictEqual(houseBare(`alfred-code:${seat}`), 'issue-diagnoser-ci', 'a seat too');
  assert.strictEqual(houseBare('alfred-code:task-solve'), 'task-solve');
  assert.strictEqual(houseBare('superpowers:brainstorming'), 'superpowers:brainstorming', 'a foreign namespace stays whole');
});

// --- item 7: the Conformance section (2026-10-25) ------------------------------------------------------------------
const cells = (md: string, id: string) => defined(md.split('\n').find((l) => l.startsWith(`| ${id} |`))).split(/(?<!\\)\|/).slice(5, 10).map((c) => c.trim());

test('analyze-usage prints a machine-written Conformance section outside JUDGMENT_HEAD_RE; --check-report accepts a verdict citing it (A7.2)', () => {
  const dir = tmp();
  fs.cpSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'conformance', 'F1', 'violated'), dir, { recursive: true });
  const dest = path.join(dir, 'report.md');
  assert.strictEqual(cli([path.join(dir, 's.jsonl'), '--report-md', '--out', dest]).status, 0);
  const md = fs.readFileSync(dest, 'utf8');
  assert.match(md, /^## Conformance - expected vs observed \(machine-written\)$/m);
  assert.doesNotMatch('Conformance - expected vs observed (machine-written)', JUDGMENT_HEAD_RE);
  for (const area of ['navigation', 'scoring', 'preferences', 'awareness', 'questions', 'answers', 'flow', 'decisions']) assert.match(md, new RegExp(`\\| ${area} \\|`), area);
  assert.deepStrictEqual(cells(md, 'F1').slice(2, 3), ['1'], 'F1 violated once');
  assert.match(md, /^\| task-solve \| size-first \| 1 \| 0 \| 1 \| 0 \|$/m, 'the expect.json steps graded in the window task-solve opened');
  // an author replaces the FILL IN skeleton (whose TOKEN VERDICT template check-report rejects unfilled) with the verdict
  fs.writeFileSync(dest, `${md.slice(0, md.indexOf('## Waste analysis - FILL IN'))}## Verdict\n\nThe flow claim F1 was violated 1 time (Conformance row F1).\n`);
  assert.strictEqual(cli(['--check-report', dest]).status, 0);
});
// Final review 2026-10-25 (M4, re-graded Important): a --from / --to report graded its claims over the whole session, so a
// verdict citing the rows cited runs outside the window it reports.
test('a --from / --to report grades its Conformance rows over the same window, and says so', () => {
  const dir = tmp();
  let n = 0;
  const at = (iso: string, row: object) => ({ ...row, timestamp: iso, uuid: `u${++n}` });
  const call = (iso: string, name: string, input: object) => at(iso, { type: 'assistant', message: { id: `m${n}`, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: `t${n}`, name, input }], usage: { input_tokens: 1, output_tokens: 1 } } });
  const say = (iso: string, text: string) => at(iso, { type: 'assistant', message: { id: `m${n}`, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } } });
  const cmd = (iso: string) => at(iso, { type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>\n<command-message>task-solve</command-message>\n<command-args></command-args>' } });
  const ask = { questions: [{ question: 'Which way?', header: 'Way', multiSelect: false, options: [{ label: 'A (Recommended)', description: 'a' }, { label: 'B', description: 'b' }] }] };
  const rows = [
    // 10:00 - the design before the size line: F1 violated
    cmd('2026-10-25T10:00:00Z'), call('2026-10-25T10:00:05Z', 'Skill', { skill: 'task-design' }), say('2026-10-25T10:00:10Z', 'Size: standard - input parsing.'),
    call('2026-10-25T10:00:15Z', 'AskUserQuestion', ask),
    // 12:00 - in order: F1 held
    cmd('2026-10-25T12:00:00Z'), say('2026-10-25T12:00:05Z', 'Size: standard - input parsing.'), call('2026-10-25T12:00:10Z', 'Skill', { skill: 'task-design' }),
    call('2026-10-25T12:00:15Z', 'AskUserQuestion', ask)];
  fs.writeFileSync(path.join(dir, 's.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const md = (...args: string[]) => {
    const dest = path.join(dir, 'report.md');
    assert.strictEqual(cli([path.join(dir, 's.jsonl'), '--report-md', ...args, '--out', dest]).status, 0);
    return fs.readFileSync(dest, 'utf8');
  };
  assert.deepStrictEqual(cells(md(), 'F1').slice(0, 3), ['2', '1', '1'], 'the whole session: two runs, one held, one violated');
  const windowed = md('--from', '2026-10-25T11:00:00Z');
  assert.deepStrictEqual(cells(windowed, 'F1').slice(0, 3), ['1', '1', '0'], 'the window holds the second run alone');
  assert.match(windowed, /^\| task-solve \| size-first \| 1 \| 1 \| 0 \| 0 \|$/m, 'the steps graded over the window too');
  assert.match(windowed, /_Graded in \d+ ms; .*windowed: 2026-10-25T11:00:00Z → end/);
  assert.deepStrictEqual(cells(md('--to', '2026-10-25T11:00:00Z'), 'F1').slice(0, 3), ['1', '0', '1'], 'and the first alone before it');
});
test('a state claim reads data/ beside the transcript or --data-root; with neither it is not visible, naming the file (item 7 design 4)', () => {
  const dir = tmp();
  fs.cpSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'conformance', 'D2', 'held'), dir, { recursive: true });
  const d2 = (...args: string[]) => {
    const dest = path.join(dir, 'report.md');
    assert.strictEqual(cli([path.join(dir, 's.jsonl'), '--report-md', ...args, '--out', dest]).status, 0);
    return cells(fs.readFileSync(dest, 'utf8'), 'D2');
  };
  assert.deepStrictEqual(d2(), ['1', '1', '0', '0', '']);
  fs.renameSync(path.join(dir, 'data'), path.join(dir, 'elsewhere'));
  assert.deepStrictEqual(d2(), ['1', '0', '0', '1', '<data root>/state/history/s.json']);
  assert.deepStrictEqual(d2('--data-root', path.join(dir, 'elsewhere')), ['1', '1', '0', '0', '']);
});
test('stage 1 A3: an old ledger with symbol-grep probe rows is read, the rows skipped; the other probe kinds get a table each; --no-conformance leaves the section out; the navigation row names no retired server', () => {
  const dir = tmp();
  fs.cpSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'conformance', 'N1', 'violated'), dir, { recursive: true });
  const row = (kind: string, extra = {}) => JSON.stringify({ ts: '2026-10-25T10:00:03.000Z', hook: 'shell-guards.js', event: 'PreToolUse', tool: 'Bash', mode: 'probe', kind, reason: `probe: ${kind}`, detail: { branch: kind, ...extra } });
  fs.writeFileSync(path.join(dir, 'hook-blocks-s.jsonl'), [row('symbol-grep', { pattern: 'cartTotal' }), row('symbol-grep', { pattern: 'cartTotal' }), row('bg-note'), row('sed-multi-match')].join('\n') + '\n');
  const dest = path.join(dir, 'report.md');
  const r = cli([path.join(dir, 's.jsonl'), '--report-md', '--hook-blocks', dir, '--out', dest]);
  assert.strictEqual(r.status, 0, r.out);
  const md = fs.readFileSync(dest, 'utf8');
  assert.doesNotMatch(md, /symbol-grep|cartTotal/, 'an old probe row prints no probe line');
  assert.match(md, /^\| bg-note \| 1 \|/m);
  assert.match(md, /^\| sed-multi-match \| 1 \|/m);
  assert.doesNotMatch(md, /^\| monitor-note \|/m, 'a kind with no row prints no table');
  assert.doesNotMatch(md, /locate with serena/);
  assert.strictEqual(cli([path.join(dir, 's.jsonl'), '--report-md', '--no-conformance', '--out', dest]).status, 0);
  assert.doesNotMatch(fs.readFileSync(dest, 'utf8'), /^## Conformance/m);
});

// Claude Code's idle compaction (2026-10-30): about an hour after the last reply, before the prompt cache expires - no
// context limit. Its notice row lands right after the boundary; the report labels the event and keeps it out of the span.
const IDLE_TEXT = 'Compacted while idle, before the prompt cache expired \u00b7 turn off with "idleCompaction": false in settings.json';
function idleSession(dir: string, { between = [], after = [], notice = true }: { between?: object[]; after?: string[]; notice?: boolean } = {}) {
  const reply = (id: string, ts: string) => ({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-sonnet-5', usage: usage(0, 0, 230000, 1), content: [] } });
  return fixture(dir, [
    { type: 'user', timestamp: '2026-07-15T06:59:00.000Z', message: { content: 'go on' } },
    reply('a1', '2026-07-15T07:00:00.000Z'),
    ...between,
    { type: 'system', subtype: 'compact_boundary', timestamp: '2026-07-15T07:55:00.000Z', compactMetadata: { trigger: 'auto', preTokens: 230500, postTokens: 12000, durationMs: 49000 } },
    { type: 'user', timestamp: '2026-07-15T07:55:00.000Z', isCompactSummary: true, message: { content: 'summary' } },
    { type: 'attachment', timestamp: '2026-07-15T07:55:00.500Z', attachment: { type: 'hook_success' } },
    ...(notice ? [{ type: 'system', subtype: 'informational', timestamp: '2026-07-15T07:55:00.600Z', content: IDLE_TEXT }] : []),
    ...after.map((ts, i) => reply(`b${i}`, ts)),
  ]);
}

test('an idle compaction is labelled and kept out of the session span', () => {
  const dir = tmp();
  const file = idleSession(dir);
  const { main } = run([file]);
  assert.strictEqual(main.compactionEvents[0].idle, true);
  assert.deepStrictEqual(main.idleTail, { from: '2026-07-15T07:00:00.000Z', to: '2026-07-15T07:55:00.600Z', rowType: 'system' }, 'the span ends at the last reply');
  const text = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(text, /compaction 2026-07-15T07:55:00\.000Z: .*\(auto, idle\)$/m);
  assert.match(text, /idle tail 55m/);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\*\*Compaction\*\* 2026-07-15T07:55:00\.000Z: .* \(auto, idle\)\./);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an idle compaction with a reply after it: the span ends at that reply', () => {
  const dir = tmp();
  const { main } = run([idleSession(dir, { after: ['2026-07-15T09:00:00.000Z'] })]);
  assert.strictEqual(main.compactionEvents[0].idle, true);
  assert.ok(!main.idleTail, 'no idle tail: the session went on');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a compaction with no notice after a prompt that ended a long break is no idle one', () => {
  const dir = tmp();
  const file = idleSession(dir, { notice: false, between: [{ type: 'user', timestamp: '2026-07-15T07:54:00.000Z', message: { content: 'next step please' } }] });
  const { main } = run([file]);
  assert.strictEqual(main.compactionEvents[0].idle, false);
  assert.match(execFileSync('node', [SCRIPT, file], { encoding: 'utf8' }), /compaction 2026-07-15T07:55:00\.000Z: .*\(auto\)$/m);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a local command and its output between the reply and the boundary leave it idle', () => {
  const dir = tmp();
  const file = idleSession(dir, { notice: false, between: [
    { type: 'user', isMeta: true, timestamp: '2026-07-15T07:01:00.000Z', message: { content: '<local-command-caveat>The command below was run directly in Claude Code.</local-command-caveat>' } },
    { type: 'user', timestamp: '2026-07-15T07:01:00.000Z', message: { content: '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args></command-args>' } },
    { type: 'user', timestamp: '2026-07-15T07:01:00.100Z', message: { content: '<local-command-stdout>Set model to Opus</local-command-stdout>' } },
  ] });
  assert.strictEqual(run([file]).main.compactionEvents[0].idle, true, 'by the timing alone');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the untranscribed line names a compaction call too', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1'),
    { type: 'cost-state', sessionId: 'x', modelUsage: { 'claude-sonnet-5': { inputTokens: 1, outputTokens: 1, thinkingTokens: 0, cacheReadInputTokens: 22, cacheCreationInputTokens: 0 } } }]);
  assert.match(execFileSync('node', [SCRIPT, file], { encoding: 'utf8' }), /post-turn recap or compaction call\(s\) are billed/);
  assert.match(execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' }), /post-turn recap or compaction call\(s\) are billed/);
  fs.rmSync(dir, { recursive: true, force: true });
});
