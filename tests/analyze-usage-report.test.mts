// analyze-usage-report.test.mts - the analyzer's full report over synthetic transcripts: the token accounting, compaction
// pairs, the --from/--to window, the markdown skeleton, the ledger joins, the user-prompt and git-act counts, and the doc touches.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import { SCRIPT, bash, fixture, line, result, run, tmp, usage, writeFixture } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

test('full report: dedups per message.id, measures results, attributes skill cache-read', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const { main } = run([file]);
  assert.strictEqual(main.total.msgs, 3);
  assert.strictEqual(main.total.output, 90);
  assert.strictEqual(main.total.cacheRead, 8000);
  assert.strictEqual(main.toolCalls.Read.calls, 1);
  assert.strictEqual(main.toolCalls.Read.resultChars, 400);
  // m3 carries no stamp: sticky carry-forward attributes it to the last active skill and
  // counts it separately as carried (the stamp drops at task-notifications mid-run - measured)
  assert.deepStrictEqual(main.skillAttribution.csharp, { msgs: 2, output: 40, cacheRead: 7000, carriedMsgs: 1, maxCarryRun: 1 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('compaction pairs count once; guard denials bucket as hookBlocks, not errors; workflows/ nests are scanned', async () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5), content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'Big.cs' } }] } }) +
    line({ type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'Blocked: whole-file Read of Big.cs (300 lines) - locate the symbol first.' }] } }) +
    // one real compaction emits BOTH markers - must count once
    line({ type: 'system', timestamp: '2026-07-15T07:01:00.000Z', compactMetadata: { trigger: 'auto' } }) +
    line({ type: 'user', timestamp: '2026-07-15T07:01:00.001Z', isCompactSummary: true, message: { content: 'summary' } }) +
    line({ type: 'assistant', timestamp: '2026-07-15T07:02:00.000Z', message: { id: 'm2', model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5), content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'x.txt' } }] } }) +
    line({ type: 'user', timestamp: '2026-07-15T07:02:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'File does not exist.' }] } }),
  );
  const wfDir = path.join(dir, 'subagents', 'workflows', 'wf_1');
  fs.mkdirSync(wfDir, { recursive: true });
  fs.writeFileSync(path.join(wfDir, 'agent-w1.jsonl'),
    line({ type: 'assistant', timestamp: '2026-07-15T07:03:00.000Z', message: { id: 'w1', model: 'claude-sonnet-5', usage: usage(1, 0, 50, 7), content: [] } }),
  );
  const { main, agents } = run([file]);
  assert.strictEqual(main.compactions, 1, 'dual-marker compaction counts once');
  assert.strictEqual(main.toolCalls.Read.hookBlocks, 1, 'guard denial bucketed');
  assert.strictEqual(main.toolCalls.Read.errors, 1, 'real error still counted');
  assert.strictEqual(agents.length, 1, 'nested workflow transcript found');
  assert.strictEqual(agents[0].meta.agentType, 'workflow-subagent');
  assert.strictEqual(agents[0].group, 'workflows/wf_1');
  assert.strictEqual(agents[0].stats.total.output, 7);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--from/--to windows the accounting to the run inside a long session', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const report = run([file, '--from', '2026-07-15T06:59:00Z', '--to', '2026-07-15T08:00:00Z']);
  assert.strictEqual(report.window.to, '2026-07-15T08:00:00Z');
  assert.strictEqual(report.main.total.msgs, 2);
  assert.strictEqual(report.main.total.output, 80);
  assert.strictEqual(report.main.total.cacheRead, 3000);
  assert.strictEqual(report.main.lastTs, '2026-07-15T07:10:00.000Z');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--report-md emits the machine-written skeleton with tables and fill-in sections', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.ok(md.startsWith('# Stack usage report - session `session`'));
  // machine-written numbers: deduped msgs and the skill attribution row
  assert.ok(md.includes('| main session | 16 | 100 | 8.0k | 90 | 3 |'), 'tokens table row present');
  assert.ok(md.includes('| csharp |  | 0 | ~0 | 2 (1 carried) | 40 | 7.0k |'), 'skills attribution row present (sticky carry labeled)');
  assert.ok(md.includes('| Read | 1 | ~100 | 0 |  |'), 'tools table row present');
  // judgment surface is fill-in only
  // Guard blocks is the FOURTH required fill: the no-ledger branch prints a question ('say which,
  // do not infer') that shipped unanswered in audited bundles because no section was marked.
  assert.ok(md.includes('## Guard blocks - FILL IN'));
  assert.ok(md.includes('## Waste analysis - FILL IN'));
  assert.ok(md.includes('## Protocol check - FILL IN'));
  assert.ok(md.includes('## Verdict - FILL IN'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a flag value before the target is not mistaken for the target', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const { main } = run(['--to', '2026-07-15T08:00:00Z', file]);
  assert.strictEqual(main.total.msgs, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hook-log join: the ledger cross-check counts calls in the window, on parsed epochs', () => {
  // Both sides are ISO strings. `firstTs - 250` on a string is NaN, so every comparison was false
  // and inWin was 0 for EVERY session carrying a ledger - the report printed '0% of tool calls are
  // inside the ledger window' plus the false 'wired mid-session' line the latency budget exists to
  // remove. Re-derived by hand across the audited corpus, those same sessions were 8/8, 10/10,
  // 12/12, 25/25, 50/51 and 65/66.
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo one'), result('t1'), bash('t2', 'echo two'), result('t2')]);
  const ledger = path.join(dir, 'tools-usage.jsonl');
  // The ledger rows straddle the two calls, both of which sit at 07:00:00.000Z.
  fs.writeFileSync(ledger, [
    line({ ts: '2026-07-15T06:59:59.900Z', tool: 'Bash', detail: 'echo one' }),
    line({ ts: '2026-07-15T07:00:00.100Z', tool: 'Bash', detail: 'echo two' }),
  ].join(''));
  const cov = run([file, '--hook-log', ledger]).hookLog.coverage;
  assert.ok(cov, 'the join reports coverage when a ledger is given');
  assert.strictEqual(cov.inWin, 2, 'both calls are inside the ledger window');
  assert.strictEqual(cov.callPct, 100, '... so call coverage is 100%, not 0%');
  assert.strictEqual(cov.tailCalls, 0, 'and nothing sits past the window - the string + number form concatenated and always said 0 here too');

  // A call genuinely outside the window still counts as outside: the fix is arithmetic, not a blanket pass.
  const dir2 = tmp();
  const file2 = fixture(dir2, [bash('t1', 'echo one'), result('t1')]);
  const ledger2 = path.join(dir2, 'tools-usage.jsonl');
  fs.writeFileSync(ledger2, line({ ts: '2026-07-15T09:00:00.000Z', tool: 'Bash', detail: 'much later' }));
  const cov2 = run([file2, '--hook-log', ledger2]).hookLog.coverage;
  assert.strictEqual(cov2.inWin, 0, 'a call two hours before the ledger opens is outside it');
  assert.strictEqual(cov2.callPct, 0, '... and reads as 0% for a real reason');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
});

test('generated-docs touches: a Windows Write target matches the docs prefix', () => {
  // `docsPrefixes` is spelled with forward slashes; a Windows run writes `C:\\...\\.claude\\docs\\`,
  // so every doc a Windows session wrote scored 0 writes (measured: five Write calls, three docs).
  const dir = tmp();
  const w = (id: string, file_path: string) => ({
    type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z',
    message: { id: `m-${id}`, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id, name: 'Write', input: { file_path, content: 'x' } }] },
  });
  const file = fixture(dir, [
    w('w1', 'C:\\Projects\\app\\.claude\\docs\\architecture\\ARCHITECTURE.md'), result('w1'),
    w('w2', '/home/u/app/.alfred/docs/architecture/ARCHITECTURE.md'), result('w2'),
  ]);
  const { main } = run([file]);
  const touch = main.docTouches && main.docTouches['architecture/ARCHITECTURE.md'];
  assert.ok(touch, 'the doc is seen at all');
  assert.strictEqual(touch.writes, 2, 'both separators count - the Windows one was invisible before');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('user prompts: one typed turn counts once; echoes, stdout siblings and compact summaries do not', () => {
  const dir = tmp();
  const file = fixture(dir, [
    { type: 'user', timestamp: '2026-07-15T07:00:00.000Z', parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'run the audit' } },
    // the same typed turn's sibling records share the parentUuid - they are not new prompts
    { type: 'user', timestamp: '2026-07-15T07:00:00.100Z', parentUuid: 'p1', origin: { kind: 'human' }, message: { content: '<local-command-stdout>done</local-command-stdout>' } },
    { type: 'user', timestamp: '2026-07-15T07:01:00.000Z', parentUuid: 'p2', origin: { kind: 'slash_command' }, message: { content: '<command-name>/alfred-code:setup</command-name>' } },
    { type: 'user', timestamp: '2026-07-15T07:02:00.000Z', parentUuid: 'p3', isCompactSummary: true, message: { content: 'summary' } },
    // no origin at all: the exclusion list is the fallback
    { type: 'user', timestamp: '2026-07-15T07:03:00.000Z', parentUuid: 'p4', message: { content: '<task-notification>agent done</task-notification>' } },
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.userPrompts, 1, 'prompt count was inflated up to 500% by echoes and siblings');
  assert.strictEqual(main.commandInvocations['alfred-code:setup'], 1, 'the slash command is still stamped');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('git acts: a quoted or heredoc mention is prose, a denied commit never ran, a real one counts', () => {
  const dir = tmp();
  const file = fixture(dir, [
    bash('q1', 'echo "git commit -m x" >> notes.txt'),
    result('q1'),
    bash('q2', "cat <<'EOF' > plan.md\ngit commit -m y\ngh pr merge 42\nEOF"),
    result('q2'),
    bash('q3', 'git add -A && git commit -m "the real one"'),
    result('q3'),
    bash('q4', 'git commit -m "denied"'),
    result('q4', { is_error: true, content: 'Blocked: no COMMIT-GATE receipt. Do NOT retry this command yet.' }),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.gitCommits, 1, 'quoted, heredoc and denied commits must not count');
  assert.strictEqual(main.prMerges, 0, 'a heredoc gh pr merge is documentation');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('doc touches: assignments and globs open no row, rm clears, a heredoc mention is not a write', () => {
  const dir = tmp();
  const file = fixture(dir, [
    bash('d1', 'D=.alfred/docs/architecture/ARCHITECTURE.md'),
    result('d1'),
    bash('d2', 'cat .alfred/docs/architecture/ARCHITECTURE.md'),
    result('d2'),
    bash('d3', 'rm -f .alfred/docs/flow/COMMIT-GATE.md'),
    result('d3'),
    bash('d4', "cat <<'EOF' > /dev/null\nsee .alfred/docs/architecture/ASSESSMENT.md\nEOF"),
    result('d4'),
    bash('d5', 'ls .alfred/docs/*.md; head -5 .alfred/docs/PROJECT-CODE-STYLE.md.'),
    result('d5'),
  ]);
  const { main } = run([file]);
  const docs = main.docTouches;
  assert.strictEqual(docs['architecture/ARCHITECTURE.md'].bashReads, 1, 'the cat is the only read; the binding is neither');
  assert.strictEqual(docs['architecture/ARCHITECTURE.md'].bashWrites, undefined);
  assert.strictEqual(docs['flow/COMMIT-GATE.md'].cleared, 1, 'an rm clears a receipt, it does not write one');
  assert.strictEqual(docs['flow/COMMIT-GATE.md'].bashWrites, undefined);
  assert.ok(!('architecture/ASSESSMENT.md' in docs), 'a heredoc body is data, not doc I/O');
  assert.ok(!Object.keys(docs).some((k) => k.includes('*')), 'a glob names no one document');
  assert.strictEqual(docs['PROJECT-CODE-STYLE.md'].bashReads, 1, 'trailing punctuation is not part of the name');
  fs.rmSync(dir, { recursive: true, force: true });
});
