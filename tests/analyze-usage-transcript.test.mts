// analyze-usage-transcript.test.mts - the readers under the report: names, asks, globs, seat files, shell documents, and the runs they decide.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { SCRIPT, bash, cli, defined, fixture, invAsst, invRow, line, putLedger, redRow, result, run, tmp, tool } from './analyze-usage-shared-fixture.mts';
import { globToRe, ledgerDetailOf, mcpNameOf, mcpServerOf, textOf, typedAskAnswers } from '../scripts/analyze-usage/text.mts';
import { seatTranscripts } from '../scripts/analyze-usage/transcript-io.mts';
import { docsJsVerbs, shellDocTouches } from '../scripts/analyze-usage/transcript-shell-docs.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

const human = (id: string, ts: string, content: string) => ({ type: 'user', timestamp: ts, parentUuid: id, origin: { kind: 'human' }, message: { content } });

test('--out keeps the file it would overwrite when the run fails, and writes it when the run ends well', () => {
  const dir = tmp();
  const dest = path.join(dir, 'report-usage.md');
  fs.writeFileSync(dest, 'a filled report\n');
  const failed = cli([path.join(dir, 'no-such-session.jsonl'), '--report-md', '--out', dest]);
  assert.strictEqual(failed.status, 1);
  assert.doesNotMatch(failed.out, /written:/);
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'a filled report\n');
  const good = cli([fixture(dir, [invAsst('m1', '2026-07-15T07:00:00.000Z', [])]), '--report-md', '--no-conformance', '--out', dest]);
  assert.strictEqual(good.status, 0, good.out);
  assert.match(good.out, /^written: /);
  assert.match(fs.readFileSync(dest, 'utf8'), /^# /);
});

test('a multi-select answer of offered labels is no typed correction, a label with a comma included', () => {
  const questions = [{ question: 'Which?', multiSelect: true, options: [{ label: 'No, keep both' }, { label: 'Docs' }] }];
  const answered = (answer: string) => typedAskAnswers(questions, { answers: { 'Which?': answer } }, '');
  assert.deepStrictEqual(answered('No, keep both'), []);
  assert.deepStrictEqual(answered('No, keep both, Docs'), []);
  assert.deepStrictEqual(answered('Docs, No, keep both'), []);
  assert.deepStrictEqual(answered('Docs, no, use the old one'), ['Docs, no, use the old one']);
  assert.deepStrictEqual(answered('Docs, Docs'), ['Docs, Docs'], 'a label picks once');
  assert.deepStrictEqual(typedAskAnswers(questions, null, 'The user answered: \\"Which?\\"=\\"No, keep both\\"'), [], 'the text form of an older transcript');
  assert.deepStrictEqual(typedAskAnswers(questions, null, 'The user answered: \\"Which?\\"=\\"no, stop\\"'), ['no, stop']);
  const single = [{ question: 'Which?', options: [{ label: 'Yes' }] }];
  assert.deepStrictEqual(typedAskAnswers(single, { answers: { 'Which?': 'Yes' } }, ''), []);
  assert.deepStrictEqual(typedAskAnswers(single, { answers: { 'Which?': 'no, stop' } }, ''), ['no, stop']);
});

test('a seat file with CRLF line ends, or with its skills on one line, still preloads the skill', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const agents = path.join(root, '.claude', 'agents');
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(path.join(agents, 'crlf-seat.md'), '---\r\nname: crlf-seat\r\nskills:\r\n  - habits-root-cause\r\n---\r\n\r\nbody\r\n');
  fs.writeFileSync(path.join(agents, 'inline-seat.md'), '---\nname: inline-seat\nskills: [habits-root-cause]\n---\n\nbody\n');
  fs.writeFileSync(path.join(agents, 'bare-seat.md'), '---\nname: bare-seat\n---\n\nbody\n');
  const file = fixture(dir, ['a', 'b', 'c'].flatMap((id) => [{ ...tool(id, 'Bash', { command: 'npm test' }), cwd: root }, result(id, { is_error: true })]));
  const blocks = path.join(dir, 'blocks');
  putLedger(blocks, 'session', [redRow('a', { agent_type: 'crlf-seat' }), redRow('b', { agent_type: 'inline-seat' }), redRow('c', { agent_type: 'bare-seat' })]);
  const { rootCause } = run([file, '--hook-blocks', blocks]).hookBlocks;
  assert.deepStrictEqual([rootCause.streaks, rootCause.preloaded, rootCause.noFix], [3, 2, 1]);
});

test('a windowed run counts the session\'s own first prompt, and no prompt after its first answer', () => {
  const dir = tmp();
  const first = 'word '.repeat(1000);
  const file = fixture(dir, [
    human('p1', '2026-07-15T07:00:00.000Z', first), invAsst('m1', '2026-07-15T07:00:10.000Z', []),
    human('p2', '2026-07-15T07:30:00.000Z', first), invAsst('m2', '2026-07-15T07:30:10.000Z', []),
    human('p3', '2026-07-15T08:00:00.000Z', 'go'), invAsst('m3', '2026-07-15T08:00:10.000Z', []),
  ]);
  assert.strictEqual(run([file]).main.floorPromptChars, first.length);
  assert.strictEqual(run([file, '--from', '2026-07-15T07:59:00.000Z']).main.floorPromptChars, first.length);
});

test('a rule\'s glob matches what Claude Code would attach: a bare name at any depth, a class, a brace group', () => {
  assert.ok(globToRe('*.md').test('docs/deep/x.md'));
  assert.ok(globToRe('src/[ab]/*.ts').test('src/a/x.ts'));
  assert.ok(!globToRe('src/[ab]/*.ts').test('src/c/x.ts'));
  assert.ok(globToRe('src/**/*.{ts,tsx}').test('src/a/b/x.tsx'));
  assert.ok(!globToRe('').test('x'), 'an empty glob matches nothing');
  const dir = tmp();
  const root = path.join(dir, 'proj');
  fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'rules', 'docs-rule.md'), '---\npaths:\n  - "*.md"\n---\n\nbody\n');
  const file = fixture(dir, [{ ...tool('t1', 'Read', { file_path: path.join(root, 'docs', 'x.md') }), cwd: root }, result('t1')]);
  assert.strictEqual(defined(invRow(run([file]).inventory.rules, 'docs-rule.md')).used, 'yes');
});

test('a rule whose paths are one comma-separated string is scored on each of them', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'rules', 'two-paths.md'), '---\npaths: "lib/**, src/a/*.{ts,tsx}"\n---\n\nbody\n');
  const file = fixture(dir, [{ ...tool('t1', 'Read', { file_path: path.join(root, 'src', 'a', 'x.ts') }), cwd: root }, result('t1')]);
  assert.strictEqual(defined(invRow(run([file]).inventory.rules, 'two-paths.md')).used, 'yes');
});

test('a PowerShell or Monitor call joins its ledger row by detail, as a Bash call does', () => {
  for (const name of ['Bash', 'PowerShell', 'Monitor']) {
    assert.strictEqual(ledgerDetailOf(name, { command: 'dotnet build', description: 'Build the app' }), 'Build the app');
    assert.strictEqual(ledgerDetailOf(name, { command: 'dotnet build -c Release' }), 'dotnet build');
  }
  const dir = tmp();
  const file = fixture(dir, [
    tool('t1', 'PowerShell', { command: 'dotnet build', description: 'Build the app' }, '2026-07-15T07:00:01.000Z'),
    tool('t2', 'PowerShell', { command: 'dotnet test', description: 'Run the tests' }, '2026-07-15T07:00:02.000Z'),
    { ...result('t1'), timestamp: '2026-07-15T07:00:20.000Z' }, { ...result('t2'), timestamp: '2026-07-15T07:00:21.000Z' },
  ]);
  const log = path.join(dir, 'tools.jsonl');
  fs.writeFileSync(log, line({ ts: '2026-07-15T07:00:10.000Z', tool: 'PowerShell', detail: 'Run the tests' }) + line({ ts: '2026-07-15T07:00:11.000Z', tool: 'PowerShell', detail: 'Build the app' }));
  const text = spawnSync('node', [SCRIPT, file, '--hook-log', log], { encoding: 'utf8' }).stdout;
  assert.match(text, /joined: 2 call\(s\) - 0 by tool_use_id, 0 by tool \+ timestamp within 750ms, 2 by detail/);
});

test('a document a command only binds and tests for is no read, however the path is spelled', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj').replace(/\\/g, '/');
  const docs = `${root}/.alfred/docs`;
  const file = fixture(dir, [
    { ...bash('t1', `P=${docs}/a.md; [ -f "$P" ] && echo yes`), cwd: root }, result('t1'),
    { ...bash('t2', `P="${docs}/b.md"\ntest -e "$P"`), cwd: root }, result('t2'),
    { ...bash('t3', `P=${docs}/c.md; cat "$P"`), cwd: root }, result('t3'),
  ]);
  assert.deepStrictEqual(Object.keys(run([file]).main.docTouches), ['c.md']);
});

test('an MCP tool name gives its server, its tool and the plugin that brought the server', () => {
  assert.deepStrictEqual(mcpNameOf('mcp__serena__find_symbol'), { plugin: null, server: 'serena', tool: 'find_symbol' }); // mcp-fixture
  assert.deepStrictEqual(mcpNameOf('mcp__plugin_demo_docs-server__get__page'), { plugin: 'demo', server: 'docs-server', tool: 'get__page' }); // mcp-fixture
  assert.deepStrictEqual(mcpNameOf('mcp__'), { plugin: null, server: null, tool: '' });
  assert.strictEqual(mcpServerOf('mcp__plugin_demo_docs-server__x'), 'docs-server'); // mcp-fixture
  assert.strictEqual(mcpServerOf('mcp__'), '?');
});

test('a message\'s own text is its string, or its text blocks alone', () => {
  assert.strictEqual(textOf('plain'), 'plain');
  assert.strictEqual(textOf([{ type: 'text', text: 'one' }, { type: 'tool_result', content: 'left out' }, { type: 'text', text: 'two' }]), 'one\ntwo');
  assert.strictEqual(textOf(undefined), '');
});

test('the seats of a session are read from its own folder first, two folders deep, each with its group', () => {
  const dir = tmp();
  const session = path.join(dir, 'abc.jsonl');
  assert.deepStrictEqual(seatTranscripts(session), []);
  const put = (...parts: string[]) => { const f = path.join(dir, ...parts); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); return f; };
  const beside = put('subagents', 'agent-x.jsonl');
  assert.deepStrictEqual(seatTranscripts(session), [{ file: beside, group: null }]);
  const own = put('abc', 'subagents', 'agent-y.jsonl');
  const nested = put('abc', 'subagents', 'workflows', 'wf', 'agent-z.jsonl');
  put('abc', 'subagents', 'agent-y.meta.json');
  put('abc', 'subagents', 'workflows', 'wf', 'too', 'agent-deep.jsonl');
  const found = seatTranscripts(session).sort((a, b) => a.file.localeCompare(b.file));
  assert.deepStrictEqual(found, [{ file: own, group: null }, { file: nested, group: 'workflows/wf' }]);
});

test('a shell command touches the documents its own segments read, write or clear', () => {
  const touches = (text: string, rowCwd: string | null = '/work/app') => Object.fromEntries([...shellDocTouches({ code: text, text, rowCwd, projectCwd: '/work/app' })]
    .map(([rel, t]) => [rel, `${t.r ? 'r' : ''}${t.w ? 'w' : ''}${t.c ? 'c' : ''}`]));
  assert.deepStrictEqual(touches('cat /work/app/.alfred/docs/a.md && rm -f /work/app/.alfred/docs/b.md'), { 'a.md': 'r', 'b.md': 'c' });
  assert.deepStrictEqual(touches('echo x > .alfred/docs/a.md 2>/dev/null'), { 'a.md': 'w' });
  for (const binding of ['P=.alfred/docs/a.md', 'P=/work/app/.alfred/docs/a.md', 'P="/work/app/.alfred/docs/a.md"', "export P='.alfred/docs/a.md'"]) {
    assert.deepStrictEqual(touches(binding), { 'a.md': '' }, binding);
  }
  assert.deepStrictEqual(touches('P=/work/other/.alfred/docs/a.md'), {}, 'a binding of another project\'s document');
  assert.deepStrictEqual(touches('ls /work/app/.alfred/docs/a.md; cat /work/app/.alfred/docs/*.md /work/app/.alfred/docs/$X.md'), { 'a.md': '' });
  assert.deepStrictEqual(touches('cat /work/other/.alfred/docs/a.md'), {}, 'another project\'s document');
  assert.deepStrictEqual([...docsJsVerbs('node .claude/docs.js show a.md#x', 'node .claude/docs.js show a.md#x')], ['show']);
  assert.deepStrictEqual([...docsJsVerbs('git status', 'git status')], []);
});
