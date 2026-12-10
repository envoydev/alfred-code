// analyze-usage-check-report.test.mts - the vintage block, --check-report, slash skill runs, --out and the navigation steps.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { SCRIPT, bash, cli, defined, fixture, invAsst, invRow, line, navCall, navTranscript, result, run, scT, tmp, tool, use, writeFixture } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

test('--report-md carries a Session vintage block naming what the session loaded', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  fs.mkdirSync(path.join(claude, 'skills', 'demo-skill'), { recursive: true });
  fs.mkdirSync(path.join(claude, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'rules', 'baseline-demo.md'), '---\ndescription: always-on\n---\n\nbody\n');
  // today's source has a section the session never saw
  fs.writeFileSync(path.join(claude, 'skills', 'demo-skill', 'SKILL.md'),
    '---\nname: demo-skill\ndescription: "fixture"\n---\n\n# Demo\n\nstep one\n\n## A rule added later\n\nnever load a whole file\n');
  fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'sha: abcdef1234567890\nversion: 0.2.79\ninstalled: 2026-07-01T00:00:00Z\n');
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, [
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' }, version: '2.1.0' }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'demo-skill' })])),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:11.000Z', attachment: { type: 'invoked_skills', skills: [{ name: 'demo-skill', path: 'projectSettings:demo-skill', content: `Base directory for this skill: ${claude}/skills/demo-skill\n\n# Demo\n\nstep one\n` }] } }),
    line({ type: 'user', timestamp: '2026-07-15T07:00:12.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    line({ type: 'user', timestamp: '2026-07-15T07:01:00.000Z', parentUuid: 'p2', origin: { kind: 'slash_command' }, message: { content: '<command-name>/demo-plugin:run</command-name>' } }),
    // the harness's own commands are not a body anything can be graded against
    line({ type: 'user', timestamp: '2026-07-15T07:01:30.000Z', parentUuid: 'p3', origin: { kind: 'slash_command' }, message: { content: '<command-name>/model</command-name>' } }),
  ].join(''));
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.ok(md.includes('## Session vintage'), 'the block is machine-written, not a section to remember');
  assert.match(md, /\| Stack install \| v0\.2\.79 .*installed before this session ran \|/);
  assert.match(md, /\| demo-skill \| Skill call \| \d+ chars \| \d+ chars \| DIFFERS - the current source has different sections \|/);
  assert.match(md, /\| demo-plugin:run \| slash command \|.*body not captured/);
  assert.ok(!/\| model \| slash command \|/.test(md), "the harness's own commands carry no skill body");
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--check-report prints one row per judgment number that cites no machine row and no locator', () => {
  const dir = tmp();
  const report = path.join(dir, 'report-usage.md');
  fs.writeFileSync(report, [
    '# Stack usage report - session `s`',
    '',
    '## Tokens (deduped per API message)',
    '',
    '| scope | input | cache-read | msgs |',
    '|---|---|---|---|',
    '| main session | 16 | 8.0k | 3 |',
    '',
    '## Waste analysis - FILL IN',
    '',
    '_Ranked by tokens wasted. Every claim cites a table row above._',
    '',
    '- The session re-read the same file 4 times, ~12.5k tokens wasted.',
    '- It spent 8.0k of cache-read on orientation.',
    '- The plan file was rewritten twice (L42).',
    '- A claim pointing past the end of the transcript (L9999).',
    '',
    '## Verdict - FILL IN',
    '',
    '| skill | worked | note |',
    '|---|---|---|',
    '| demo | y | 3 of 3 steps |',
    '',
  ].join('\n'));
  // the bundle's own transcript is what makes a locator resolvable
  fs.writeFileSync(path.join(dir, 'aaaaaaaa-1111-1111-1111-111111111111.jsonl'), Array.from({ length: 100 }, (_, i) => line({ type: 'user', i })).join(''));
  const res = cli(['--check-report', report]);
  assert.strictEqual(res.status, 1, 'a report with unsourced numbers fails the check');
  assert.match(res.out, /Waste analysis.*4\b/, 'the re-read count is in no table');
  assert.match(res.out, /12\.5k/, '... and neither is the token claim');
  assert.ok(!/8\.0k/.test(defined(res.out.split('unsourced')[0]).replace(/12\.5k/g, '')), 'a number the Tokens table prints is not flagged');
  assert.match(res.out, /L9999 - the transcript has 100 rows/, 'a locator past the end of the transcript is not a citation');
  assert.ok(!res.out.includes('L42'), 'a resolvable locator settles its line');

  // the clean case
  const clean = path.join(dir, 'clean.md');
  fs.writeFileSync(clean, ['# R', '', '## Tokens', '', '| a | b |', '|---|---|', '| main | 42 |', '', '## Waste analysis - FILL IN', '', '- 42 tokens went to orientation.', ''].join('\n'));
  const ok = cli(['--check-report', clean]);
  assert.strictEqual(ok.status, 0);
  assert.match(ok.out, /clean - every number in a judgment section/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// A consuming project's reports (2026-10-05): every one carrying the analyzer's own 'AFTER this session's last row <ISO date>'
// printed 'locator out of range ... row 2026' three times.
test('--check-report reads no date as a locator, and checks only the judgment lines an author wrote', () => {
  const dir = tmp();
  const report = path.join(dir, 'report-usage.md');
  fs.writeFileSync(report, [
    '# Stack usage report - session `s`',
    '',
    '## Session vintage',
    '',
    "| Inventory source | 70 skills from the roster, the rest from project x - INSTALLED 2026-10-05T11:00:00Z, AFTER this session's last row 2026-10-05T10:55:30.735Z |",
    '',
    '## Waste analysis - FILL IN',
    '',
    '- The stall began at row 2026-10-05T10:55:30Z and again on row 2026-10-05.',
    '- The close at turn 12:30 was held once (L42-45).',
    '- A claim pointing past the end of the transcript (row 5000).',
    '- And a range whose start is past it (L4000-4010).',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'aaaaaaaa-1111-1111-1111-111111111111.jsonl'), Array.from({ length: 100 }, (_, i) => line({ type: 'user', i })).join(''));
  const res = cli(['--check-report', report]);
  assert.ok(!/row 2026|turn 12\b/.test(res.out), `a date or a clock time is no locator:\n${res.out}`);
  assert.match(res.out, /row 5000 - the transcript has 100 rows/, 'a real out-of-range locator still prints');
  assert.match(res.out, /L4000 - the transcript has 100 rows/, 'a range start past the end still prints');
  assert.ok(!res.out.includes('L42'), 'a resolvable range settles its line');
  fs.rmSync(dir, { recursive: true, force: true });
});

// 5e550056: a slash run of a manual-only skill read as 'No skill or slash-command run' and 'used 0 of 72' - the
// roster omits a `disable-model-invocation` skill, and its body arrives as the expansion's isMeta row.
test('a slash run of a manual-only skill is a skill run, its body taken from the expansion row', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  fs.mkdirSync(path.join(root, '.claude', 'skills', 'manual-skill'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'skills', 'manual-skill', 'SKILL.md'),
    '---\nname: manual-skill\ndescription: "fixture"\ndisable-model-invocation: true\n---\n\n# Manual\n\nstep one\n');
  const file = path.join(dir, 'session.jsonl');
  const slash = (ts: string, name: string) => line({ type: 'user', timestamp: ts, cwd: root, parentUuid: `p-${ts}`, origin: { kind: 'human' },
    message: { role: 'user', content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>` } });
  fs.writeFileSync(file, [
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, attachment: { type: 'skill_listing', isInitial: true, skillCount: 1, names: ['roster-skill'], content: '- roster-skill: fixture\n' } }),
    slash('2026-07-15T07:00:01.000Z', 'manual-skill'),
    line({ type: 'user', isMeta: true, timestamp: '2026-07-15T07:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: `Base directory for this skill: ${root}/.claude/skills/manual-skill\n\n# Manual\n\nstep one\n` }] } }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Bash', { command: 'ls' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    // a harness command with no expansion row stays out, and so does a meta row arriving after the model answered
    slash('2026-07-15T07:01:00.000Z', 'model'),
    line(invAsst('m2', '2026-07-15T07:01:10.000Z', [use('t2', 'Bash', { command: 'pwd' })])),
    line({ type: 'user', isMeta: true, timestamp: '2026-07-15T07:01:11.000Z', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /elsewhere\n\n# Stray\n' }] } }),
  ].join(''));
  const { inventory } = run([file]);
  const row = invRow(inventory.skills, 'manual-skill');
  assert.ok(row && row.used === 'yes' && row.source === 'installed', `the slash run counts against an installed skill: ${JSON.stringify(row)}`);
  assert.strictEqual(invRow(inventory.skills, 'model'), undefined, "the harness's own command is no skill");
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| manual-skill \| slash command \| \d+ chars \| \d+ chars \| same \|/, 'the loaded body is compared');
  assert.ok(!md.includes('No skill or slash-command run'));
  assert.match(md, /### Skills \(used 1 of 2 installed, 1 on disk\)/);
  assert.ok(!/\| model \| slash command \|/.test(md));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--out writes the report to a file, so no shell redirect is needed', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const dest = path.join(dir, 'report-usage.md');
  const res = cli([file, '--report-md', '--out', dest]);
  assert.strictEqual(res.status, 0);
  assert.match(res.out, /written: .*report-usage\.md \(\d+ lines, \d+ chars\)/);
  assert.ok(fs.readFileSync(dest, 'utf8').startsWith('# Stack usage report - session `session`'), 'the file holds the report the redirect would have written');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hook join: two ledger rows equally close to one call leave it UNJOINED, never guessed', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo one'), result('t1')]);
  const ledger = path.join(dir, 'tools-usage.jsonl');
  fs.writeFileSync(ledger, [
    // both rows name the call's own detail (`echo one`, the verb fallback), so neither time nor detail tells them apart
    line({ ts: '2026-07-15T06:59:59.900Z', tool: 'Bash', detail: 'echo one' }),
    line({ ts: '2026-07-15T07:00:00.100Z', tool: 'Bash', detail: 'echo one' }),
  ].join(''));
  const cov = run([file, '--hook-log', ledger]).hookLog.coverage;
  assert.strictEqual(cov.matchedCalls, 0, 'the rows carry no tool_use_id, so neither row wins');
  assert.strictEqual(cov.ambiguousCalls, 1);
  assert.strictEqual(cov.unmatchedCalls[0].ambiguous, true);
  const md = execFileSync('node', [SCRIPT, file, '--hook-log', ledger, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /UNJOINED/);
  assert.match(md, /no row carrying its `tool_use_id`/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a token past the label cut is still masked - the mask runs before the slice', () => {
  const dir = tmp();
  const token = `sk-ant-${'x'.repeat(30)}`;
  const file = fixture(dir, [
    // the token STARTS before the 70-char label cut and runs past it: the old order sliced
    // through it and printed the head of a live credential
    bash('t1', `echo ${'a'.repeat(40)} ${token} tail`),
    result('t1'),
  ]);
  const { main } = run([file]);
  const label = main.topResults[0].label;
  assert.ok(!label.includes('sk-ant-'), 'not even the head of the token survives the cut');
  assert.ok(label.length <= 70);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- navigation: located reads, symbol tools against grep-then-read, whole-file denials ----------
// Three synthetic transcripts, each counted by hand below. A read counts when it names a SOURCE file
// (a code extension, outside a build dir) on either route; it is LOCATED when a symbol tool (serena's five
// locate tools, the LSP tool) or a grep (the Grep tool, serena's pattern search, a shell grep/rg
// opening a command segment) sits in the 3 tool calls before it, or in the same call. A symbol step
// in that window wins over a grep. Whole-file denials come from the block ledger when it is passed,
// else from the transcript's own hook bracket.
const SERENA = (tool: string) => `mcp__plugin_alfred-navigation_alfred-navigation__${tool}`; // mcp-fixture

// M36: serena 1.7.0 locates with find_declaration and find_implementations too (serena tools list --all at the pin);
// a read those two located was scored unlocated.
test('M36 navigation: find_declaration and find_implementations locate a read like the other symbol tools', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  navTranscript(file, [
    navCall('d1', SERENA('find_declaration'), { name_path: 'Orders' }),
    navCall('d2', 'Read', { file_path: 'src/Orders.cs', offset: 10, limit: 30 }),
    navCall('d3', SERENA('find_implementations'), { name_path: 'IBill' }),
    navCall('d4', 'Read', { file_path: 'src/Billing.cs', offset: 1, limit: 20 }),
  ]);
  const { main } = run([file]);
  assert.deepStrictEqual(main.efficiency.navigation, { reads: 2, located: 2, symbolLocated: 2, grepLocated: 0, symbolCalls: 2, grepCalls: 0 });
});

test('navigation A: serena-first reads are located, a read after an edit is not', () => {
  // a1 find_symbol (symbol) | a2 Read Orders.cs: window [symbol] -> LOCATED by symbol
  // a3 get_symbols_overview, a4 find_referencing_symbols (symbol x2)
  // a5 Read Billing.cs: window [read, symbol, symbol] -> LOCATED by symbol
  // a6 Read README.md: not a source file | a7 Edit (nothing)
  // a8 Read Orders.cs: window [read, read, edit] -> NOT located
  // hand count: 3 source reads, 2 located (2 symbol, 0 grep), 3 symbol calls, 0 grep calls, 0 denials
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  navTranscript(file, [
    navCall('a1', SERENA('find_symbol'), { name_path: 'Orders' }),
    navCall('a2', 'Read', { file_path: 'src/Orders.cs', offset: 10, limit: 30 }),
    navCall('a3', SERENA('get_symbols_overview'), { relative_path: 'src/Billing.cs' }),
    navCall('a4', SERENA('find_referencing_symbols'), { name_path: 'Bill' }),
    navCall('a5', 'Read', { file_path: 'src/Billing.cs', offset: 1, limit: 20 }),
    navCall('a6', 'Read', { file_path: 'README.md' }),
    navCall('a7', 'Edit', { file_path: 'src/Orders.cs', old_string: 'a', new_string: 'b' }),
    navCall('a8', 'Read', { file_path: 'src/Orders.cs' }),
  ]);
  const { main } = run([file]);
  assert.deepStrictEqual(main.efficiency.navigation, { reads: 3, located: 2, symbolLocated: 2, grepLocated: 0, symbolCalls: 3, grepCalls: 0 });
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /navigation\s+2 of 3 source-file read\(s\) had a locate step in the 3 calls before \(67%\); symbol tools 3 call\(s\) against 0 grep-then-read sequence\(s\); 0 whole-file denial\(s\) \(transcript bracket - pass --hook-blocks for the ledger\)/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('navigation B: grep-then-read on both routes, a pipe filter is no locate step, denials come from the ledger', () => {
  // b1 Grep (grep) | b2 Read Foo.ts: window [grep] -> LOCATED by grep
  // b3 shell grep (grep) | b4 sed -n of bar.ts: window [grep, read, grep] -> LOCATED by grep
  // b5 `rg ... && cat baz.py`: a grep AND a read in one call -> LOCATED by grep
  // b6 npm test, b7 Glob (a file locate, not a place in it), b8 `git log | grep` (a filter, not a locate)
  // b9 Read Big.cs: window [b6, b7, b8] -> NOT located, and the guard denies it
  // b10 ranged Read Big.cs: window [b7, b8, b9] -> NOT located
  // hand count: 5 source reads, 3 located (0 symbol, 3 grep), 0 symbol calls, 3 grep calls;
  // the ledger holds 1 whole-file row and 1 row of another guard -> 1 whole-file denial
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  navTranscript(file, [
    navCall('b1', 'Grep', { pattern: 'class Foo' }),
    navCall('b2', 'Read', { file_path: 'src/Foo.ts', offset: 5, limit: 20 }),
    navCall('b3', 'Bash', { command: 'grep -rn "bar(" src' }),
    navCall('b4', 'Bash', { command: "sed -n '10,40p' src/bar.ts" }),
    navCall('b5', 'Bash', { command: 'rg -n baz src && cat src/baz.py' }),
    navCall('b6', 'Bash', { command: 'npm test' }),
    navCall('b7', 'Glob', { pattern: '**/*.cs' }),
    navCall('b8', 'Bash', { command: 'git log --oneline | grep fix' }),
    navCall('b9', 'Read', { file_path: 'src/Big.cs' }),
    navCall('b10', 'Read', { file_path: 'src/Big.cs', offset: 1, limit: 40 }),
  ], { b9: { text: 'Blocked: whole-file Read of src/Big.cs (900 lines) - locate the symbol first.', error: true } });
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'),
    line({ ts: scT(16), hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Read', reason: 'whole-file Read of src/Big.cs' }) +
    line({ ts: scT(10), hook: 'guard-secret-value.js', event: 'PreToolUse', tool: 'Bash', reason: 'credential read' }));
  const { main } = run([file]);
  assert.deepStrictEqual(main.efficiency.navigation, { reads: 5, located: 3, symbolLocated: 0, grepLocated: 3, symbolCalls: 0, grepCalls: 3 });
  const txt = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
  assert.match(txt, /navigation\s+3 of 5 source-file read\(s\) had a locate step in the 3 calls before \(60%\); symbol tools 0 call\(s\) against 3 grep-then-read sequence\(s\); 1 whole-file denial\(s\) \(hook-block ledger\)/);
  const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| navigation \| 3 of 5 source-file read\(s\)/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('navigation C: main and seat windows are counted apart and summed, a symbol step beats a grep in one window', () => {
  // main: c1 LSP (symbol) | c2 Read app.component.ts: window [symbol] -> LOCATED by symbol
  //       c3 Read huge.ts: window [symbol, read] -> LOCATED by symbol; the guard denies it (bracket only)
  // seat: s1 search_for_pattern (grep) | s2 find_symbol (symbol)
  //       s3 Read Svc.cs: window [grep, symbol] -> LOCATED by symbol (the symbol wins)
  //       s4 Read package.json: not a source file
  //       s5 Read Other.cs: window [symbol, read, read] -> LOCATED by symbol
  //       s6 `cat src/x.go`: window [read, read, read] -> NOT located
  // hand count: main 2/2 located, seat 2/3 located; the sum is 5 reads, 4 located (4 symbol, 0 grep),
  // 2 symbol calls, 1 grep call, and 1 whole-file denial from the transcript bracket (no ledger passed)
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  navTranscript(file, [
    navCall('c1', 'LSP', { operation: 'goToDefinition', filePath: 'src/app.component.ts', line: 3, character: 5 }),
    navCall('c2', 'Read', { file_path: 'src/app.component.ts', offset: 1, limit: 30 }),
    navCall('c3', 'Read', { file_path: 'src/huge.ts' }),
  ], { c3: { text: 'Blocked: whole-file Read of src/huge.ts [node "/x/hooks/guard-read-whole-file.js"]', error: true } });
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  navTranscript(path.join(sub, 'agent-s1.jsonl'), [
    navCall('s1', SERENA('search_for_pattern'), { substring_pattern: 'Svc' }),
    navCall('s2', SERENA('find_symbol'), { name_path: 'Svc' }),
    navCall('s3', 'Read', { file_path: 'src/Svc.cs', offset: 1, limit: 30 }),
    navCall('s4', 'Read', { file_path: 'package.json' }),
    navCall('s5', 'Read', { file_path: 'src/Other.cs', offset: 1, limit: 30 }),
    navCall('s6', 'Bash', { command: 'cat src/x.go' }),
  ]);
  fs.writeFileSync(path.join(sub, 'agent-s1.meta.json'), JSON.stringify({ agentType: 'aspnet-implementer' }));
  const { main, agents } = run([file]);
  assert.deepStrictEqual(main.efficiency.navigation, { reads: 2, located: 2, symbolLocated: 2, grepLocated: 0, symbolCalls: 1, grepCalls: 0 });
  assert.deepStrictEqual(agents[0].stats.efficiency.navigation, { reads: 3, located: 2, symbolLocated: 2, grepLocated: 0, symbolCalls: 1, grepCalls: 1 });
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /navigation\s+4 of 5 source-file read\(s\) had a locate step in the 3 calls before \(80%\); symbol tools 2 call\(s\) against 0 grep-then-read sequence\(s\); 1 whole-file denial\(s\) \(transcript bracket - pass --hook-blocks for the ledger\)/);
  fs.rmSync(dir, { recursive: true, force: true });
});
