// analyze-usage.test.mts - the analyzer run as a command over synthetic transcripts and ledgers: the token
// accounting, the tool and hook-block counts, the probes, the scorecard, inventory vs use, cost, the collected
// bundle, the usage scope and the per-project rollup.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import { makeSession } from './collect-fixture.mts';
import type { Fixture } from './collect-fixture.mts';
import { collect, parseArgs } from './collect-session-command.mts';
import type { Tree, TreeSpec } from './usage-fixture.mts';
import {
  classifyChecks, findSessionFiles, globToRe, hookJoinStats, houseBare, JUDGMENT_HEAD_RE, maskQuotedShell, parseFrontmatter,
  sessionsDirOf, sessionsOf, startFolderOf,
} from './analyze-usage-command.mts';
import * as usageFx from './usage-fixture.mts';
import { usageScope } from './usage-scope.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

const defined = <T,>(value: T | undefined): T => { assert.ok(value !== undefined, 'the value is missing'); return value; };
interface Store { id: string; status: string; rows?: number; files?: number; why?: string }

const SCRIPT = path.join(import.meta.dirname, 'analyze-usage.js');

const line = (o: unknown) => JSON.stringify(o) + '\n';
const usage = (input: number, cc: number, cr: number, out: number) => ({
  input_tokens: input, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: out,
});

function writeFixture(dir: string) {
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    // msg m1, duplicated line with identical usage - must count ONCE
    line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(10, 100, 1000, 50), content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'x.cs' } }] } }) +
    line({ type: 'assistant', timestamp: '2026-07-15T07:00:01.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(10, 100, 1000, 50), content: [] } }) +
    line({ type: 'user', timestamp: '2026-07-15T07:00:02.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'abcd'.repeat(100) }] } }) +
    // msg m2, attributed to a skill
    line({ type: 'assistant', timestamp: '2026-07-15T07:10:00.000Z', attributionSkill: 'csharp', message: { id: 'm2', model: 'claude-sonnet-5', usage: usage(5, 0, 2000, 30), content: [] } }) +
    // msg m3, outside the test window
    line({ type: 'assistant', timestamp: '2026-07-15T09:00:00.000Z', message: { id: 'm3', model: 'claude-sonnet-5', usage: usage(1, 0, 5000, 10), content: [] } }),
  );
  return file;
}

function run(args: string[]) {
  return JSON.parse(execFileSync('node', [SCRIPT, ...args, '--json'], { encoding: 'utf8' }));
}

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

// --- the audit's analyzer defects: each test pins a number a shipped report got wrong ---

// Every folder tmp() makes is removed once the file's tests end, a test that failed half-way included.
const madeDirs: string[] = [];
after(() => { for (const dir of madeDirs) fs.rmSync(dir, { recursive: true, force: true }); });
function tmp() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-usage-')); madeDirs.push(dir); return dir; }
function fixture(dir: string, records: object[]) {
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, records.map(line).join(''));
  return file;
}
const bash = (id: string, command: string) => ({
  type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z',
  message: { id: `m-${id}`, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
});
const result = (id: string, extra?: object) => ({
  type: 'user', timestamp: '2026-07-15T07:00:01.000Z',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...(extra || {}) }] },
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

test('peak and floor context, and one row per compaction with its dropped tokens', () => {
  const dir = tmp();
  const msg = (id: string, ts: string, cr: number) => ({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-sonnet-5', usage: usage(0, 0, cr, 1), content: [] } });
  const file = fixture(dir, [
    msg('a1', '2026-07-15T07:00:00.000Z', 60000),
    msg('a2', '2026-07-15T07:10:00.000Z', 390000),
    { type: 'system', timestamp: '2026-07-15T07:15:00.000Z', compactMetadata: { trigger: 'auto', preTokens: 390000, postTokens: 12000, durationMs: 122000 } },
    { type: 'user', timestamp: '2026-07-15T07:15:00.100Z', isCompactSummary: true, message: { content: 'summary' } },
    msg('a3', '2026-07-15T07:20:00.000Z', 12000),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.peakCtx, 390000, 'reports that quoted the LAST context understated the peak by 17-43%');
  assert.strictEqual(main.peakCtxAt, '2026-07-15T07:10:00.000Z');
  assert.strictEqual(main.floorCtx, 12000, 'the cold floor is the standing inventory');
  assert.strictEqual(main.compactions, 1);
  assert.deepStrictEqual(main.compactionEvents, [{
    ts: '2026-07-15T07:15:00.000Z', pre: 390000, post: 12000, dropped: 378000, durationMs: 122000, trigger: 'auto', idle: false,
  }], 'the dropped tokens and the wall clock were read and never printed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cost-state carries the thinking tokens and the model id the transcript strips', () => {
  const dir = tmp();
  const file = fixture(dir, [
    { type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'a1', model: 'claude-opus-5', usage: usage(1, 0, 100, 5), content: [] } },
    { type: 'cost-state', timestamp: '2026-07-15T07:05:00.000Z', totalCostUSD: 4.5, modelUsage: { 'claude-opus-5[1m]': { thinkingTokens: 1000 } } },
    // cumulative and written more than once - the largest wins
    { type: 'cost-state', timestamp: '2026-07-15T07:09:00.000Z', totalCostUSD: 10.42, modelUsage: { 'claude-opus-5[1m]': { thinkingTokens: 2691 }, 'claude-haiku-4-5-20251001': { thinkingTokens: 0 } } },
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.thinkingTokens, 2691, 'billed thinking is attributable to no message and was never printed');
  assert.deepStrictEqual(main.modelIdsFull, ['claude-opus-5[1m]', 'claude-haiku-4-5-20251001'], 'only cost-state keeps the [1m] suffix the fresh-session threshold keys off');
  assert.strictEqual(main.totalCostUSD, 10.42);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('denials: a Stop-hook string, a colon-less Blocked, and a user DECLINE are three different things', () => {
  const dir = tmp();
  const file = fixture(dir, [
    { type: 'user', timestamp: '2026-07-15T07:00:00.000Z', isMeta: true, message: { content: 'Stop hook feedback:\n- ["/p/.claude/hooks/guard-stop-contract.js"]: Blocked: the turn ends on a question.' } },
    bash('b1', 'git push origin develop'),
    // the JSON permission-decision route: no colon after Blocked, and no hooks bracket at all
    result('b1', { is_error: true, content: 'Bash operation blocked by hook. Blocked because no PUSH-GATE receipt. Do NOT retry this command yet.' }),
    { type: 'assistant', timestamp: '2026-07-15T07:02:00.000Z', message: { id: 'm-a1', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id: 'a1', name: 'AskUserQuestion', input: {} }] } },
    result('a1', { is_error: true, content: "The user doesn't want to proceed with this tool use." }),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.stopHookBlocks, 1, 'a Stop denial is meta user TEXT and was structurally invisible');
  assert.strictEqual(main.toolCalls.Bash.hookBlocks, 1, 'the colon is not part of the denial contract');
  assert.strictEqual(main.toolCalls.Bash.errors, 0, 'a gate working is not a tool failure');
  assert.strictEqual(main.toolCalls.AskUserQuestion.declines, 1, 'a decline is the user answering, not an error');
  assert.strictEqual(main.toolCalls.AskUserQuestion.errors, 0);
  assert.deepStrictEqual(main.denialsByHook, { 'guard-stop-contract.js': 1, '(unattributed)': 1 }, 'the bracket attributes; its absence still counts');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an attachment and a post-compaction cache-write both reach the spike accumulator', () => {
  const dir = tmp();
  const file = fixture(dir, [
    { type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'a1', model: 'claude-sonnet-5', usage: usage(0, 0, 1000, 1), content: [] } },
    { type: 'user', timestamp: '2026-07-15T07:00:30.000Z', origin: { kind: 'human' }, attachments: [{ type: 'edited_text_file', content: 'x'.repeat(4000) }], message: { content: 'here it is' } },
    { type: 'assistant', timestamp: '2026-07-15T07:01:00.000Z', message: { id: 'a2', model: 'claude-sonnet-5', usage: usage(0, 0, 51000, 1), content: [] } },
    // after a reset the context DROPS, so the re-cache has a negative delta and was invisible
    { type: 'assistant', timestamp: '2026-07-15T07:10:00.000Z', message: { id: 'a3', model: 'claude-sonnet-5', usage: usage(0, 40000, 0, 1), content: [] } },
  ]);
  const { main } = run([file]);
  const att = main.spikes.find((sp: { ts: string }) => sp.ts === '2026-07-15T07:01:00.000Z');
  assert.ok(att && /attachment:edited_text_file/.test(att.causes || ''), 'the largest spike printed as (prompt/attachment only)');
  const cw = main.spikes.find((sp: { kind: string }) => sp.kind === 'cache-write');
  assert.ok(cw && cw.delta === 40000, 'a post-compaction re-cache is a cost class of its own');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--hook-blocks reaches --json and the markdown report, with the false-positive caveat', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  // named for the SESSION, which is how the guards write it - a directory is narrowed to the
  // analyzed session's own file, so a neighbour's rows can never land in this tally
  fs.writeFileSync(path.join(blocks, 'session.jsonl'),
    line({ ts: '2026-07-15T07:00:00.000Z', hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Read', reason: 'whole-file Read of Big.cs' }) +
    line({ ts: '2026-07-15T07:05:00.000Z', hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Bash', reason: 'cat of Big.cs' }),
  );
  const report = JSON.parse(execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--json'], { encoding: 'utf8' }));
  assert.strictEqual(report.hookBlocks.rows, 2);
  assert.strictEqual(report.hookBlocks.byHook['guard-read-whole-file.js'].blocks, 2);
  const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
  assert.ok(md.includes('guard-read-whole-file.js'), 'the ledger was dropped from --report-md entirely');
  assert.ok(/false positive/i.test(md), 'a denial may be a false positive - the old gloss scored every block as a success');
  fs.rmSync(dir, { recursive: true, force: true });
});

// The block detector matched 'Blocked' / 'Do NOT retry' bare, and those are the HARNESS's words
// too. Measured over the 489-transcript audit corpus: 90 real stack blocks (every one carrying the
// PreToolUse guard bracket) against 11 auto-mode-classifier denials, 3 foreground-`sleep` blocks
// and 2 AskUserQuestion schema failures - 16 events charged to guards that never ran, one of them
// surfacing as a phantom `denialsByHook: {"(unattributed)": 1}` in a shipped report.
test('harness denials never count as stack hook blocks, and stay visible as their own number', () => {
    const dir = tmp();
    const file = path.join(dir, 'session.jsonl');
    const call = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} });
    const errorResult = (id: string, content: string, extra = {}) => line({
        type: 'user', timestamp: '2026-07-15T07:00:01.000Z', ...extra,
        message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] },
    });
    fs.writeFileSync(file,
        line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5), content: [call('t1', 'Read'), call('t2', 'Bash'), call('t3', 'Bash'), call('t4', 'AskUserQuestion'), call('t5', 'Write')] } }) +
        // a real one: the PreToolUse bracket is how all 90 corpus blocks arrive
        errorResult('t1', 'PreToolUse:Read hook error: [node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-read-whole-file.js"]: Blocked: whole-file Read of Big.cs (300 lines).') +
        // the auto-mode classifier - carries its own denial kind AND says so in the text
        errorResult('t2', 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: Blocked by classifier.', { toolDenialKind: 'automode-blocked' }) +
        // the Bash tool's own foreground-sleep block; no stack hook blocks sleep
        errorResult('t3', '<tool_use_error>Blocked: sleep 45 followed by: tail -20 out.log. To wait for a condition, use Monitor.</tool_use_error>') +
        // a tool-schema failure whose own text contains 'Do not retry this call'
        errorResult('t4', '<tool_use_error>InputValidationError: questions.0.options too_small. Do not retry this call and do not invent a filler second option.</tool_use_error>') +
        // the user's own no - already a decline, and it reads as neither
        errorResult('t5', "The user doesn't want to proceed with this tool use.", { toolDenialKind: 'user-rejected' }),
    );
    const { main } = run([file]);
    assert.strictEqual(main.toolCalls.Read.hookBlocks, 1, 'the real guard denial still counts');
    assert.strictEqual(main.toolCalls.Bash.hookBlocks || 0, 0, 'classifier and sleep blocks are not guard denials');
    assert.strictEqual(main.toolCalls.AskUserQuestion.hookBlocks || 0, 0, 'a schema failure is not a guard denial');
    assert.deepStrictEqual(main.denialsByHook, { 'guard-read-whole-file.js': 1 }, 'no phantom (unattributed) row');
    assert.strictEqual(main.harnessDenials, 3, "the three that read as a block are counted as the harness's");
    fs.rmSync(dir, { recursive: true, force: true });
});

// Usage audit 2026-11-19 (5e550001): an MCP server's own error body that says 'Blocked' or 'Do NOT retry' was filed as a
// guard block with no ledger row behind it. On an mcp__ call only the harness's hook prefix or a hook's bracket counts.
test('an MCP error body that says Blocked is no guard block; a guard denial of an MCP call still is', () => {
    const dir = tmp();
    const file = path.join(dir, 'session.jsonl');
    const call = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} });
    const errorResult = (id: string, content: string) => line({ type: 'user', timestamp: '2026-07-15T07:00:01.000Z',
        message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] } });
    fs.writeFileSync(file,
        line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5),
            content: [call('t1', 'mcp__wiki__updatePage'), call('t2', 'mcp__forge__create_pull_request')] } }) +
        errorResult('t1', '{"error":true,"message":"updatePage failed: 422 Blocked: the edit could not be resolved. Do NOT retry with the same body."}') +
        errorResult('t2', 'PreToolUse:mcp__forge__create_pull_request hook error: [node "/p/stack/hooks/guard-ungated-commit.js"]: Blocked: a pull request without the publish receipt.'),
    );
    const { main } = run([file]);
    assert.strictEqual(main.toolCalls.mcp__wiki__updatePage.hookBlocks || 0, 0, "the server's own 422 is no guard block");
    assert.strictEqual(main.toolCalls.mcp__forge__create_pull_request.hookBlocks, 1, 'a guard denial of an MCP call still counts');
    assert.deepStrictEqual(main.denialsByHook, { 'guard-ungated-commit.js': 1 }, 'no (unattributed) row for the server answer');
    fs.rmSync(dir, { recursive: true, force: true });
});

// --- the ledger join --------------------------------------------------------------------------
// `hookLog.firstTs - HOOK_LATENCY_MS` on an ISO STRING is NaN, and every `>=` against NaN is
// false, so `inWin` was 0 for every session that had a ledger at all: 107 of the 136 cross-check
// lines in the audit corpus's shipped reports read '0% of tool calls are inside the ledger window'
// while the true coverage of those same sessions ran 8/8, 10/10, 25/25, 50/51, 65/66.

test('hook-ledger join: coverage is computed on parsed epochs, and the latency budget is the measured one', () => {
    const at = (ms: number) => new Date(Date.parse('2026-07-15T07:00:00.000Z') + ms).toISOString();
    // 8 calls, all inside the ledger's own span; the last one lands 400ms after the final ledger
    // row - inside the measured hook latency (183-497ms), so it is coverage, not a tail.
    const main = {
        file: 'x.jsonl', firstTs: at(0), lastTs: at(10000), clearTs: null,
        toolCallTs: [at(0), at(1000), at(2000), at(3000), at(4000), at(5000), at(6000), at(6400)],
    };
    const hookLog = { rows: 8, firstTs: at(0), lastTs: at(6000) };
    const j = hookJoinStats(main, [], hookLog, { Read: { calls: 8, resultChars: 0, errors: 0, hookBlocks: 0 } });
    assert.ok(j.coverage !== null);
    assert.strictEqual(j.coverage.inWin, 8, 'every in-window call counts - this was 0 for every session');
    assert.strictEqual(j.coverage.callPct, 100);
    assert.strictEqual(j.coverage.tailCalls, 0, 'a call inside the latency budget is not a tail');
    assert.strictEqual(j.coverage.outside, 0);

    // A call well past the budget IS a tail, and must still be reported as one.
    const late = { ...main, toolCallTs: [...main.toolCallTs, at(20000)], lastTs: at(20000) };
    const j2 = hookJoinStats(late, [], hookLog, { Read: { calls: 9, resultChars: 0, errors: 0, hookBlocks: 0 } });
    assert.ok(j2.coverage !== null);
    assert.strictEqual(j2.coverage.tailCalls, 1, 'a genuinely late call is a tail');
    assert.strictEqual(j2.coverage.inWin, 8);
});

// A DIRECTORY of hook-block ledgers is the PROJECT's shared collection, one file per session.
// Reading all of it charged one session with eight sessions' blocks (measured: 28 reported against
// the session's own 1, which is also what its transcript's hook-blk column says).
test('hook-block ledger: a directory is narrowed to the analyzed session, never merged', () => {
    const dir = tmp();
    const blocks = path.join(dir, 'hook-blocks');
    fs.mkdirSync(blocks);
    const row = (hook: string) => JSON.stringify({ ts: '2026-07-15T07:00:00.000Z', hook, event: 'PreToolUse', tool: 'Read', reason: 'Blocked: x' }) + '\n';
    fs.writeFileSync(path.join(blocks, 'mine.jsonl'), row('guard-read-whole-file.js'));
    fs.writeFileSync(path.join(blocks, 'someone-else.jsonl'), row('guard-secret-value.js').repeat(9));
    const file = path.join(dir, 'mine.jsonl');
    fs.writeFileSync(file, line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [] } }));

    const { hookBlocks } = JSON.parse(execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--json'], { encoding: 'utf8' }));
    assert.strictEqual(hookBlocks.rows, 1, "only this session's ledger is read");
    assert.deepStrictEqual(Object.keys(hookBlocks.byHook), ['guard-read-whole-file.js']);

    // The file may still be passed directly - that bypasses the narrowing entirely.
    const direct = JSON.parse(execFileSync('node', [SCRIPT, file, '--hook-blocks', path.join(blocks, 'someone-else.jsonl'), '--json'], { encoding: 'utf8' }));
    assert.strictEqual(direct.hookBlocks.rows, 9, 'an explicit file is read as given');
    fs.rmSync(dir, { recursive: true, force: true });
});

// The generated-docs table read one hardcoded spelling on each route: `/.alfred/docs/` with
// forward slashes for Read/Write (blank for every Windows project - 4 of the 9 audited) and the
// literal `.alfred/docs/` for Bash (so `--docs-root` fixed only half the table).
test('generated docs: both routes honour --docs-root, and a Windows path is not invisible', () => {
    const dir = tmp();
    const file = path.join(dir, 'session.jsonl');
    fs.writeFileSync(file,
        line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [
            { type: 'tool_use', id: 't1', name: 'Bash', input: { command: "cat > docs/architecture/ARCHITECTURE.md <<'EOF'\nx\nEOF" } },
            { type: 'tool_use', id: 't2', name: 'Write', input: { file_path: 'C:\\proj\\docs\\architecture\\ASSESSMENT.md' } },
        ] } }) +
        line({ type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }) +
        line({ type: 'user', timestamp: '2026-07-15T07:00:02.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] } }));

    const { main } = run([file, '--docs-root', 'docs']);
    assert.strictEqual(main.docTouches['architecture/ARCHITECTURE.md'].bashWrites, 1, 'the Bash route sees the remapped root');
    assert.strictEqual(main.docTouches['architecture/ASSESSMENT.md'].writes, 1, 'a backslash path is the same document');
    fs.rmSync(dir, { recursive: true, force: true });
});

// The exclusion list is only as good as its enumeration: <local-command-caveat> appears 117 times
// in the audit corpus and <fork-boilerplate> once, and each one manufactured a free-text user turn -
// which is exactly what an unheld-stop candidate is built from.
test('user prompts: every harness-injected wrapper is excluded, not just the ones first thought of', () => {
    const dir = tmp();
    const file = path.join(dir, 'session.jsonl');
    const userText = (txt: string, ts: string, uuid: string) => line({ type: 'user', uuid, timestamp: ts, message: { content: [{ type: 'text', text: txt }] } });
    fs.writeFileSync(file,
        line({ type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] } }) +
        userText('<local-command-caveat>the command output is shown below</local-command-caveat>', '2026-07-15T07:00:01.000Z', 'u1') +
        userText('<fork-boilerplate>a fork was started</fork-boilerplate>', '2026-07-15T07:00:02.000Z', 'u2') +
        userText('now fix the parser', '2026-07-15T07:00:03.000Z', 'u3'));
    const { main } = run([file]);
    assert.strictEqual(main.userPrompts, 1, 'only the typed turn is a prompt');
    fs.rmSync(dir, { recursive: true, force: true });
});

// Four report defects the audit filed against the same table set: a companion skill's row read as
// a run that cost nothing, a denial the bracket could not name left as a phantom guard, result
// SIZES with no call beside them, and one reason per hook standing in for several causes.
test('report joins: a folded companion, an unattributed denial, the biggest results and every block reason', () => {
    const dir = tmp();
    const blocks = path.join(dir, 'hook-blocks');
    fs.mkdirSync(blocks);
    const file = path.join(dir, 'sess.jsonl');
    const at = (i: number) => `2026-07-15T07:${String(i).padStart(2, '0')}:00.000Z`;
    let body = '';
    // two Skill calls in one turn: the second reads as an in-protocol companion load
    body += line({ type: 'assistant', timestamp: at(1), message: { id: 'm1', model: 'claude-opus-5', usage: usage(1, 0, 900, 20), content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-solve' } }] } });
    body += line({ type: 'assistant', timestamp: at(2), attributionSkill: 'task-solve', message: { id: 'm2', model: 'claude-opus-5', usage: usage(1, 0, 1000, 20), content: [{ type: 'tool_use', id: 's2', name: 'Skill', input: { skill: 'habits-create-ticket' } }] } });
    body += line({ type: 'assistant', timestamp: at(3), attributionSkill: 'task-solve', message: { id: 'm3', model: 'claude-opus-5', usage: usage(1, 0, 1100, 20), content: [] } });
    // a big Bash result with its own description, and a failing one 30 minutes earlier in the day
    body += line({ type: 'assistant', timestamp: at(4), message: { id: 'm4', model: 'claude-opus-5', usage: usage(1, 0, 1200, 20), content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'cat meta/migrations.json', description: 'read the migrations catalog' } }] } });
    body += line({ type: 'user', timestamp: at(5), message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'x'.repeat(5180) }] } });
    body += line({ type: 'assistant', timestamp: at(6), message: { id: 'm5', model: 'claude-opus-5', usage: usage(1, 0, 1300, 20), content: [{ type: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'npm test', description: 'run the suite' } }] } });
    body += line({ type: 'user', timestamp: at(7), message: { content: [{ type: 'tool_result', tool_use_id: 'b2', content: 'boom', is_error: true }] } });
    // a Stop-hook denial with NO bracket - the JSON permission route the report called a phantom
    body += line({ type: 'user', isMeta: true, timestamp: at(8), message: { role: 'user', content: 'Stop hook feedback:\nBlocked: this turn ends on a decision-shaped question in prose.' } });
    fs.writeFileSync(file, body);
    fs.writeFileSync(path.join(blocks, 'sess.jsonl'),
        JSON.stringify({ ts: '2026-07-15T07:08:00.300Z', hook: 'guard-stop-contract.js', event: 'Stop', tool: '', reason: 'Blocked: decision-shaped question', detail: { branch: 'prose-ask', matched: 'your call' } }) + '\n'
        + JSON.stringify({ ts: at(9), hook: 'guard-secret-value.js', event: 'PreToolUse', tool: 'Read', reason: 'Blocked: Read of /a/settings.json' }) + '\n'
        + JSON.stringify({ ts: at(10), hook: 'guard-secret-value.js', event: 'PreToolUse', tool: 'Read', reason: 'Blocked: Read of /b/.env' }) + '\n');

    const { main, hookBlocks } = JSON.parse(execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--json'], { encoding: 'utf8' }));
    // the companion's cost is charged to its parent, and the terminal row says so instead of 0
    assert.strictEqual(main.companionOf['habits-create-ticket'], 'task-solve', 'the second Skill call in one turn is a companion load');
    const text = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
    assert.match(text, /habits-create-ticket\s+1\s+~\d+\s+folded -> task-solve/, 'the companion row names where its cost went, never a bare 0');
    // the unattributed denial is joined to the ledger row 300ms away
    assert.match(text, /joined by ledger timestamp \(within 300ms\): guard-stop-contract\.js×1/, 'the phantom guard becomes the one that actually fired');
    // the biggest results carry the call's own label
    assert.match(text, /Bash read the migrations catalog/, 'a result size is printed beside what the call asked for');
    // errors carry their timestamps, so a phase cannot be blamed for another phase's failures
    assert.match(text, /errors, by WHEN they landed/, 'the errors get a when');
    assert.match(text, /07:07:00/, '... naming each one');
    // one row per DISTINCT reason, not one per hook
    const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
    assert.match(md, /\| `guard-secret-value\.js` \| 1 \| PreToolUse \/ Read \| Blocked: Read of \/a\/settings\.json \|/, 'the first file gets its own row');
    assert.match(md, /\| `guard-secret-value\.js` \| 1 \| PreToolUse \/ Read \| Blocked: Read of \/b\/\.env \|/, 'and so does the second - two files are two causes');
    assert.match(md, /\[prose-ask\]/, "the guard's own branch tag rides along with the reason");
    assert.strictEqual(hookBlocks.rows, 3);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('the window tier names its source, and an abandoned session says so', () => {
    const dir = tmp();
    const file = path.join(dir, 'sess.jsonl');
    const at = (i: number) => `2026-07-16T09:${String(i).padStart(2, '0')}:00.000Z`;
    let body = '';
    // the session's own reminder carries the suffix; cost-state's billing key does NOT
    body += line({ type: 'user', timestamp: at(1), message: { role: 'user', content: 'You are powered by the model named Opus 5. The exact model ID is claude-opus-5[1m].' } });
    body += line({ type: 'assistant', timestamp: at(2), message: { id: 'm1', model: 'claude-opus-5', usage: usage(1, 0, 900, 20), content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls', description: 'list' } }] } });
    body += line({ type: 'user', timestamp: at(3), message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'ok' }] } });
    body += line({ type: 'cost-state', timestamp: at(4), modelUsage: { 'claude-opus-5': { thinkingTokens: 10 } }, totalCostUSD: 0.5 });
    // the last row in the file is the interrupt marker: the run was abandoned, not closed
    body += line({ type: 'user', timestamp: at(5), message: { role: 'user', content: '[Request interrupted by user for tool use]' } });
    fs.writeFileSync(file, body);

    const text = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
    assert.match(text, /model \(with window suffix\) claude-opus-5\[1m\] \(the session's own model reminder\) - cost-state says claude-opus-5/,
        'the reminder answers and the disagreement is printed, never silently resolved');
    assert.match(text, /user interrupts 1 - the session ENDS on one/, 'a session ending on an interrupt is reported as abandoned');
    const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
    assert.match(md, /\*\*Model \(with window suffix\)\*\* claude-opus-5\[1m\]/, 'the markdown report carries the same source line');
    assert.match(md, /\*\*Interrupts\*\* 1 - the session ENDS on one/, '... and the same interrupt line');
    fs.rmSync(dir, { recursive: true, force: true });
});

// Audit 2026-10-20 C41 (5e550072): a `/model` switch before the first assistant row left the reminder naming the
// model the session never ran on, and the line said so over 3 of 3 messages billed to the other one.
test('C41: after a mid-session /model the assistant messages name the model, not the stale reminder', () => {
    const dir = tmp();
    const file = path.join(dir, 'sess.jsonl');
    const at = (i: number) => `2026-07-16T09:${String(i).padStart(2, '0')}:00.000Z`;
    let body = line({ type: 'user', timestamp: at(1), message: { role: 'user', content: 'You are powered by the model named Sonnet 5. The exact model ID is claude-sonnet-5.' } });
    body += line({ type: 'user', timestamp: at(2), message: { role: 'user', content: '<local-command-stdout>Set model to Opus 5</local-command-stdout>' } });
    for (let i = 0; i < 3; i++) {
        body += line({ type: 'assistant', timestamp: at(3 + 2 * i), message: { id: 'm' + i, model: 'claude-opus-5', usage: usage(1, 0, 900, 20), content: [{ type: 'tool_use', id: 'b' + i, name: 'Bash', input: { command: 'ls', description: 'list' } }] } });
        body += line({ type: 'user', timestamp: at(4 + 2 * i), message: { content: [{ type: 'tool_result', tool_use_id: 'b' + i, content: 'ok' }] } });
    }
    body += line({ type: 'cost-state', timestamp: at(20), modelUsage: { 'claude-opus-5[1m]': { thinkingTokens: 10 } }, totalCostUSD: 0.5 });
    fs.writeFileSync(file, body);
    const text = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
    assert.match(text, /model \(with window suffix\) claude-opus-5\[1m\] \(the assistant messages' majority, 3 of 3 msgs\) - the session's own model reminder says claude-sonnet-5/,
        'the messages win, the suffix comes from cost-state, and the stale reminder is still named');
    fs.rmSync(dir, { recursive: true, force: true });
});

// Audit 2026-10-20 C41 (5e550069): a shell / CI linter and a shell syntax pass are checks.
test('C41: shellcheck, actionlint, hadolint, yamllint, markdownlint and bash -n score as lint; a script run does not', () => {
    const kinds = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds.map((k) => k.kind);
    for (const cmd of ['shellcheck deploy.sh', 'actionlint', 'hadolint Dockerfile', 'yamllint .github', 'npx markdownlint-cli2 "**/*.md"', 'bash -n deploy.sh', 'sh -n x.sh']) {
        assert.match(JSON.stringify(kinds(cmd)), /lint/, cmd + ' is a lint');
    }
    for (const cmd of ['bash deploy.sh', 'cat shellcheck.log', 'ls .actionlint.yml']) {
        assert.doesNotMatch(JSON.stringify(kinds(cmd)), /lint/, cmd + ' is not a check');
    }
});

// A FORK's transcript opens as a copy of its parent's rows, each still carrying the parent's id
// under `session_id` (the camel-case `sessionId` is rewritten to the fork's own): two forks of one conversation shared 90-92 assistant ids with their parent and the
// rollup counted that run three times; the dedupe was done by hand (measured).
// The id is a CANDIDATE parent, never the verdict: `/clear` starts a new session whose rows keep
// the previous session's `session_id`, and reading that as a copied prefix labelled 21 of 115
// audited sessions (329.4M tokens) 'already billed elsewhere' and blanked their scorecards. The
// proof is the MESSAGE - the parent's own transcript holding that assistant message id.
const OWN_SID = '22222222-2222-4222-8222-222222222222';
const PARENT_SID = '11111111-1111-4111-8111-111111111111';
function forkFixture(dir: string, { parentRows, ownRows, parentFile = true }: { parentRows: object[]; ownRows: object[]; parentFile?: boolean }) {
  const file = path.join(dir, OWN_SID + '.jsonl');
  fs.writeFileSync(file, ownRows.map(line).join(''));
  if (parentFile) fs.writeFileSync(path.join(dir, PARENT_SID + '.jsonl'), parentRows.map(line).join(''));
  return file;
}

test('fork prefix: a real fork shares its parent\'s message ids; a post-/clear session shares only the id', () => {
  const dir = tmp();
  const parentCall = bash('t1', 'echo parent');
  parentCall.message.usage = usage(1, 0, 5000, 1);
  const ownCall = bash('t2', 'echo own');
  ownCall.timestamp = '2026-07-15T07:10:00.000Z';
  // A REAL fork: the copied rows carry the parent's id AND the parent transcript holds `m-t1`.
  const file = forkFixture(dir, {
    parentRows: [{ ...parentCall, sessionId: PARENT_SID, session_id: PARENT_SID }, { ...result('t1'), sessionId: PARENT_SID, session_id: PARENT_SID }],
    ownRows: [
      { ...parentCall, sessionId: OWN_SID, session_id: PARENT_SID },
      { ...result('t1'), sessionId: OWN_SID, session_id: PARENT_SID },
      { ...ownCall, sessionId: OWN_SID, session_id: OWN_SID },
      { ...result('t2'), sessionId: OWN_SID, session_id: OWN_SID, timestamp: '2026-07-15T07:10:01.000Z' },
    ],
  });
  const ledger = path.join(dir, 'tools-usage.jsonl');
  fs.writeFileSync(ledger, line({ ts: '2026-07-15T07:10:00.100Z', tool: 'Bash', detail: 'echo own' }));
  const out = run([file, '--hook-log', ledger]);
  assert.deepStrictEqual(out.main.forkPrefix, { rows: 2, msgs: 1, cacheRead: 5000, cacheCreate: 0, output: 1, toolCalls: 1, sessionIds: [PARENT_SID] });
  assert.strictEqual(out.main.total.msgs, 2, 'the totals still count the whole file');
  assert.strictEqual(out.main.total.cacheRead, 5010);
  const cov = out.hookLog.coverage;
  assert.strictEqual(cov.calls, 1, 'the join sees the tail only');
  assert.strictEqual(cov.inWin, 1);
  assert.strictEqual(cov.outside, 0, "the parent's call is not this ledger's gap");
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fork prefix: a post-/clear session keeps every one of its own rows', () => {
  const dir = tmp();
  // What `/clear` really writes: the caveat wrapper, the command marker, then the session's own
  // work - and EVERY row still carrying the previous session's snake-case id (measured on 9 local
  // transcripts: 51 to 2,300 such rows apiece, 0 message ids shared with the named parent).
  const ownCall = bash('t2', 'npm test');
  ownCall.message.usage = usage(1, 0, 9000, 7);
  const file = forkFixture(dir, {
    parentRows: [{ ...bash('p1', 'echo parent'), sessionId: PARENT_SID, session_id: PARENT_SID }],
    ownRows: [
      { type: 'user', timestamp: '2026-07-15T06:59:58.000Z', sessionId: OWN_SID, session_id: PARENT_SID, isMeta: true, message: { content: '<local-command-caveat>Caveat: the messages below were generated by the user while running local commands.</local-command-caveat>' } },
      { type: 'user', timestamp: '2026-07-15T06:59:59.000Z', sessionId: OWN_SID, session_id: PARENT_SID, message: { content: '<command-name>/clear</command-name><command-message>clear</command-message>' } },
      { ...ownCall, sessionId: OWN_SID, session_id: PARENT_SID },
      { ...result('t2'), sessionId: OWN_SID, session_id: PARENT_SID },
    ],
  });
  const { main } = run([file]);
  assert.strictEqual(main.forkPrefix.rows, 0, 'a /clear is not a fork - none of these rows was billed elsewhere');
  assert.strictEqual(main.forkPrefix.msgs, 0);
  assert.deepStrictEqual(main.forkPrefix.sessionIds, []);
  assert.strictEqual(main.total.cacheRead, 9000, 'the session keeps its own cost');
  assert.strictEqual(main.toolCallTs.length, 1, "... and its own tool calls, so the scorecard is not blanked");
  assert.strictEqual(main.efficiency.checks.test.calls, 1, 'the check it ran is still counted');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fork prefix: an unreachable or non-matching parent proves nothing, and a plain file is nobody\'s fork', () => {
  const dir = tmp();
  // Same foreign id, no parent file on this machine: nothing proves the rows are a copy.
  const file = forkFixture(dir, {
    parentRows: [],
    parentFile: false,
    ownRows: [{ ...bash('t1', 'echo x'), sessionId: OWN_SID, session_id: PARENT_SID }, { ...result('t1'), sessionId: OWN_SID, session_id: PARENT_SID }],
  });
  assert.strictEqual(run([file]).main.forkPrefix.msgs, 0, 'an unreachable parent is not evidence');

  // Parent reachable, but it holds different messages - a resumed session, not a copy.
  const dir2 = tmp();
  const file2 = forkFixture(dir2, {
    parentRows: [{ ...bash('other', 'echo elsewhere'), sessionId: PARENT_SID, session_id: PARENT_SID }],
    ownRows: [{ ...bash('t1', 'echo x'), sessionId: OWN_SID, session_id: PARENT_SID }, { ...result('t1'), sessionId: OWN_SID, session_id: PARENT_SID }],
  });
  assert.strictEqual(run([file2]).main.forkPrefix.msgs, 0, 'the parent does not hold this message');

  const plain = fixture(tmp(), [{ ...bash('t1', 'echo'), sessionId: 'not-a-session-id' }, result('t1')]);
  assert.strictEqual(run([plain]).main.forkPrefix.msgs, 0);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
});

// A call the harness rejects before PreToolUse leaves no ledger row, and a ledger row can have no
// transcript call (an ask the transcript never wrote). A count-based 'unmatched' cancelled the two
// into a false 40 vs 40 (measured): the join now lists each side.
test('hook-log join: unmatched calls and unmatched rows are listed per side, not netted', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo one'), result('t1'), bash('t2', 'echo two'), result('t2')]);
  const ledger = path.join(dir, 'tools-usage.jsonl');
  fs.writeFileSync(ledger, [
    line({ ts: '2026-07-15T07:00:00.100Z', tool: 'Bash', detail: 'echo one' }),
    line({ ts: '2026-07-15T07:00:00.200Z', tool: 'AskUserQuestion', detail: 'q' }),
  ].join(''));
  const cov = run([file, '--hook-log', ledger]).hookLog.coverage;
  assert.strictEqual(cov.unmatched, 0, 'the netted count says all is well');
  assert.strictEqual(cov.matchedCalls, 1);
  assert.strictEqual(cov.unmatchedCallCount, 1, '... one call has no row');
  assert.strictEqual(cov.unmatchedCalls[0].tool, 'Bash');
  assert.strictEqual(cov.unmatchedRowCount, 1, '... and one row has no call');
  assert.strictEqual(cov.unmatchedRows[0].tool, 'AskUserQuestion');
  assert.strictEqual(run([file, '--hook-log', ledger]).hookLog.rowsIdx, undefined, 'the row index stays out of the dump');
});

// The bill sees calls the transcript never records - the harness's post-turn recap call is one -
// so cost-state cache-read exceeded the transcript's by exactly one peak context (694,773 vs
// 590,045, measured) and nothing said so.
test('cost-state cache-read above the transcript is reported as untranscribed calls', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1'),
    { type: 'cost-state', sessionId: 'x', modelUsage: { 'claude-sonnet-5': { inputTokens: 1, outputTokens: 1, thinkingTokens: 0, cacheReadInputTokens: 22, cacheCreationInputTokens: 0 } } }]);
  const { main } = run([file]);
  assert.strictEqual(main.costState.cacheRead, 22);
  assert.strictEqual(main.total.cacheRead, 10);
  assert.deepStrictEqual(main.untranscribed, { cacheRead: 12, contexts: 1.1 });
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\*\*Untranscribed calls\*\* cost-state cache-read 22 vs transcript 10 - gap 12/);
});

// The fork-liveness probe writes a mode: probe row into the same ledger the guards block into; a
// probe is a measurement, never a block, and the tally must not read it as one.
test('hook-blocks: a probe row is counted apart from the blocks', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [
    line({ ts: '2026-07-15T07:00:00.500Z', hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Read', reason: 'Blocked: whole-file Read of Big.cs' }),
    line({ ts: '2026-07-15T07:00:01.500Z', hook: 'guard-cross-project-write.js', event: 'PreToolUse', tool: 'Edit', mode: 'probe', kind: 'fork-liveness', reason: 'probe: Edit of a file while a live sibling session' }),
  ].join(''));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.strictEqual(hookBlocks.rows, 1, 'one block');
  assert.strictEqual(hookBlocks.probes, 1, 'one probe, apart');
  assert.deepStrictEqual(hookBlocks.probeKinds, { 'fork-liveness': 1 });
  assert.strictEqual(Object.keys(hookBlocks.byHook).length, 1, 'the probe is not a hook block row');
});

test('hook-blocks: every log-only row (any mode) is counted apart from the blocks', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [
    line({ ts: '2026-07-15T07:00:00.500Z', hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Read', reason: 'Blocked: whole-file Read of Big.cs' }),
    line({ ts: '2026-07-15T07:00:02.500Z', hook: 'guard-stop-contract.js', event: 'Stop', tool: '', mode: 'skip-tool-end', kind: 'tool-ended-turn', reason: 'skip: the turn ended on a tool call - logged, not judged' }),
  ].join(''));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.strictEqual(hookBlocks.rows, 1, 'one block');
  assert.deepStrictEqual(hookBlocks.probeKinds, { 'tool-ended-turn': 1 });
  assert.ok(!hookBlocks.byHook['guard-stop-contract.js'], 'a skip row is not a stop-contract block');
});

// The done gate and the root-cause trigger are LOG-ONLY probes (2026-09-25): guard-stop-contract.js
// writes where each skill was needed, and the analyzer counts what the session did about it.
const tool = (id: string, name: string, input: object, ts?: string) => ({
  type: 'assistant', timestamp: ts || '2026-07-15T07:00:00.000Z',
  message: { id: `m-${id}`, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id, name, input }] },
});
const doneRow = (detail: object) => line({ ts: '2026-07-15T07:00:05.000Z', hook: 'guard-stop-contract.js', event: 'Stop', tool: '', mode: 'probe', kind: 'done-gate',
  reason: 'probe: a done claim - logged, not held', detail: { claim: 'Fixed', file: 'src/a.js', run: null, skill: false, tests: 'declared', rule: null, outcome: 'unrun', ...detail } });
const redRow = (id: string, extra?: object) => line({ ts: '2026-07-15T07:00:01.000Z', hook: 'guard-stop-contract.js', event: 'PostToolUseFailure', tool: 'Bash', mode: 'probe', kind: 'root-cause',
  reason: 'probe: a red npm test run - logged, nothing injected', detail: { run: 'npm test', key: 'npm test', tool_use_id: id, agent: null, agent_type: null, ...(extra || {}) } });

// R3 (ECC comparison): communication-reminder.js writes one `kind: correction` probe row per correction
// turn, `injected` when ALFRED_CODE_CORRECTION_NUDGE=inject handed the save line back.
test('hook-blocks: correction probe rows are counted, split by whether the save line was injected', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  const corr = (injected: boolean, marker: string) => line({ ts: '2026-07-15T07:00:03.000Z', hook: 'communication-reminder.js', event: 'UserPromptSubmit', tool: '', mode: 'probe', kind: 'correction',
    injected, reason: 'probe: a correction turn - logged, nothing injected', detail: { marker, chars: 20 } });
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [corr(false, 'no'), corr(false, 'I meant'), corr(true, 'shorter')].join(''));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.deepStrictEqual(hookBlocks.correction, { turns: 3, injected: 1 });
  assert.strictEqual(hookBlocks.rows, 0, 'a probe is never a block');
  const text = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
  assert.match(text, /CORRECTION NUDGE \(probe\): 3 correction turn\(s\) - 1 with the save line injected, 2 logged only/);
  const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| correction nudge \| 3 \| 1 \| 2 \|/);
  const roll = JSON.parse(execFileSync('node', [SCRIPT, dir, '--hook-blocks', blocks, '--json'], { encoding: 'utf8' }));
  assert.deepStrictEqual(roll.probes.correction, { turns: 3, injected: 1 }, 'the rollup sums the corpus');
});

// 2026-11-22: the hook was guard-answer.js (guard-answer-length.js before 2026-10-20). A ledger row an older
// session wrote under either old file name counts beside the new name's: the probe is read by its kind, never by the hook's name.
test('hook-blocks: correction probe rows written under the old hook names still count beside the new name', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  const corr = (hook: string, injected: boolean) => line({ ts: '2026-07-15T07:00:03.000Z', hook, event: 'UserPromptSubmit', tool: '', mode: 'probe', kind: 'correction',
    injected, reason: 'probe: a correction turn - logged, nothing injected', detail: { marker: 'no', chars: 20 } });
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [corr('communication-reminder.js', false), corr('guard-answer.js', true), corr('guard-answer-length.js', false)].join(''));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.deepStrictEqual(hookBlocks.correction, { turns: 3, injected: 1 });
});

// R8 (ECC comparison): guard-stop-contract.js writes one `kind: rationalization` probe row when a close
// dismisses a failure in a turn that had a red run, a skipped test or an added skip marker.
test('hook-blocks: rationalization probe rows split by the evidence and by the kind of dismissal', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  const rat = (phrase: string, evidence: string) => line({ ts: '2026-07-15T07:00:04.000Z', hook: 'guard-stop-contract.js', event: 'Stop', tool: '', mode: 'probe', kind: 'rationalization',
    reason: 'probe: a dismissal after a red run - logged, not held', detail: { phrase, evidence, red: evidence === 'red' ? ['npm test'] : [], skipped: [], skipEdit: evidence === 'skip-edit' } });
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [
    rat('unrelated to my change', 'red'), rat('pre-existing failure', 'red'), rat('is flaky', 'skipped'),
    rat('transient connection failures', 'red'), rat('Skipping the e2e tests for now', 'skip-edit'),
  ].join(''));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.deepStrictEqual(hookBlocks.rationalization, { closes: 5, red: 3, skipped: 1, skipEdit: 1, preExisting: 1, unrelated: 1, flaky: 2, deferred: 1 });
  assert.strictEqual(hookBlocks.rows, 0, 'a probe is never a block');
  const text = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
  assert.match(text, /RATIONALIZATION \(probe\): 5 close\(s\) dismissing a failure - 3 after a red run, 1 after a skipped test, 1 after an added skip marker; 1 pre-existing, 1 unrelated to the change, 2 flaky or transient, 1 deferred/);
  const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| rationalization \| 5 \| 3 \| 1 \| 1 \| 1 \| 1 \| 2 \| 1 \|/);
  const roll = JSON.parse(execFileSync('node', [SCRIPT, dir, '--hook-blocks', blocks, '--json'], { encoding: 'utf8' }));
  assert.deepStrictEqual(roll.probes.rationalization, { closes: 5, red: 3, skipped: 1, skipEdit: 1, preExisting: 1, unrelated: 1, flaky: 2, deferred: 1 });
});

test('hook-blocks: done-gate probe rows split into ran, and unrun by rule, no tests, skill loaded and missed', () => {
  const dir = tmp();
  const file = fixture(dir, [bash('t1', 'echo'), result('t1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [
    doneRow({ outcome: 'ran', run: 'npm test' }),
    doneRow({ rule: 'CLAUDE.md: - Do not run the tests: they need the staging database.' }),
    doneRow({ rule: 'AGENTS.md: Tests must not be run by the agent.', tests: 'none-found' }),
    doneRow({ tests: 'none-found' }),
    doneRow({ skill: true }),
    doneRow({}),
    doneRow({ run: 'npm test' }),
  ].join(''));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.deepStrictEqual(hookBlocks.doneGate, { claims: 7, ran: 1, unrun: 6, byRule: 2, noTests: 1, skillLoaded: 1, inContext: 0, missed: 2 },
    'exclusive buckets, a rule first, then no tests, then a loaded skill, then one loaded earlier');
  assert.strictEqual(hookBlocks.rows, 0, 'a probe is never a block');
  const text = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
  assert.match(text, /DONE GATE \(probe\): 7 done claim\(s\) over an edit - 1 ran after the edit, 6 unrun: 2 excused by a rule, 1 with no tests found, 1 with the skill loaded, 0 with it loaded earlier, 2 MISSED/);
  const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| done gate \| 7 \| 1 \| 2 \| 1 \| 1 \| 0 \| 2 \|/);
});

test('hook-blocks: a root-cause probe is resolved against the transcript after the red run', () => {
  const dir = tmp();
  const red = { content: 'Exit code 1\nnot ok 1', is_error: true };
  // main: an edit before the load (after-fix), then a second streak with the skill already in context
  const file = fixture(dir, [
    tool('t1', 'Bash', { command: 'npm test' }), result('t1', red),
    tool('t2', 'Edit', { file_path: 'src/a.js', old_string: 'a', new_string: 'b' }), result('t2'),
    tool('t3', 'Skill', { skill: 'habits-root-cause' }), result('t3'),
    tool('t4', 'Bash', { command: 'dotnet build' }), result('t4', red),
    tool('t5', 'Edit', { file_path: 'src/b.cs', old_string: 'a', new_string: 'b' }), result('t5'),
  ]);
  const sub = path.join(dir, 'session', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const agent = (name: string, records: object[]) => fs.writeFileSync(path.join(sub, `agent-${name}.jsonl`), records.map(line).join(''));
  // a shell fix with no load: missed
  agent('a1', [tool('s1', 'Bash', { command: 'npm test' }), result('s1', red), tool('s2', 'Bash', { command: "sed -i 's/x/y/' src/b.js" }), result('s2')]);
  // a prose edit and a read, then nothing: no fix followed
  agent('a2', [tool('u1', 'Bash', { command: 'npm test' }), result('u1', red), tool('u2', 'Edit', { file_path: 'README.md', old_string: 'a', new_string: 'b' }), result('u2'),
    tool('u3', 'Read', { file_path: 'src/a.js' }), result('u3')]);
  // a seat whose definition preloads the skill
  agent('a3', [tool('v1', 'Bash', { command: 'dotnet test' }), result('v1', red), tool('v2', 'Edit', { file_path: 'src/c.cs', old_string: 'a', new_string: 'b' }), result('v2')]);
  // the skill loaded before the fix
  agent('a4', [tool('x1', 'Bash', { command: 'npm test' }), result('x1', red), tool('x2', 'Skill', { skill: 'alfred-code:habits-root-cause' }), result('x2'),
    tool('x3', 'Edit', { file_path: 'src/d.js', old_string: 'a', new_string: 'b' }), result('x3')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), [
    redRow('t1'), redRow('t4'), redRow('s1', { agent: 'a1' }), redRow('u1', { agent: 'a2' }),
    redRow('v1', { agent: 'a3', agent_type: 'alfred-code:dotnet-test-failure-resolver' }), redRow('x1', { agent: 'a4' }), redRow('nope'),
  ].join(''));
  // a scratch write under /tmp is no fix: the red run with only that after it had no fix
  agent('a5', [tool('y1', 'Bash', { command: 'npm test' }), result('y1', red), tool('y2', 'Write', { file_path: '/tmp/probe.js', content: '1' }), result('y2')]);
  fs.appendFileSync(path.join(blocks, 'session.jsonl'), redRow('y1', { agent: 'a5' }));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.deepStrictEqual(hookBlocks.rootCause, { streaks: 8, beforeFix: 1, inContext: 1, preloaded: 1, afterFix: 1, missed: 1, noFix: 2, unmatched: 1, intended: 0, testFirstRed: 0 });
  const text = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
  assert.match(text, /ROOT CAUSE \(probe\): 8 red streak\(s\) - 1 loaded before the fix, 1 already in context, 1 preloaded by the seat, 1 loaded after the fix, 1 MISSED, 2 with no fix after, 1 unmatched/);
});

test('hook-blocks: a shell fix through Monitor is a fix, like one through Bash (2.1.5 final review R8)', () => {
  // The analyzer read the shell route as Bash|PowerShell while every shell guard reads Bash|PowerShell|Monitor
  // (shell-writes.mts SHELL_TOOLS) - a Monitor edit after a red run read as 'no fix after'.
  const dir = tmp();
  const red = { content: 'Exit code 1\nnot ok 1', is_error: true };
  const file = fixture(dir, [
    tool('m1', 'Bash', { command: 'npm test' }), result('m1', red),
    tool('m2', 'Monitor', { command: "sed -i 's/x/y/' src/b.js", description: 'fix' }), result('m2'),
  ]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), redRow('m1'));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.strictEqual(hookBlocks.rootCause.missed, 1, 'the Monitor sed is the fix, made with no skill load');
  assert.strictEqual(hookBlocks.rootCause.noFix, 0);
});

test('hook-blocks: a fix is judged against the session\'s own cwd - inside it counts wherever it lives, outside it is scratch', () => {
  const dir = tmp();
  const red = { content: 'Exit code 1', is_error: true };
  const proj = path.join('/private/tmp', 'proj-under-tmp');
  const at = (r: object) => ({ ...r, cwd: proj });
  const file = fixture(dir, [
    at(tool('a1', 'Bash', { command: 'npm test' })), at(result('a1', red)),
    at(tool('a2', 'Write', { file_path: path.join(os.homedir(), 'elsewhere', 'probe.js'), content: '1' })), at(result('a2')),
    at(tool('a3', 'Skill', { skill: 'habits-root-cause' })), at(result('a3')),
    at(tool('a4', 'Edit', { file_path: path.join(proj, 'src', 'a.js'), old_string: 'a', new_string: 'b' })), at(result('a4')),
  ]);
  const sub = path.join(dir, 'session', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-b.jsonl'), [at(tool('b1', 'Bash', { command: 'npm test' })), at(result('b1', red)),
    at(tool('b2', 'Edit', { file_path: path.join(proj, 'src', 'b.js'), old_string: 'a', new_string: 'b' })), at(result('b2'))].map(line).join(''));
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), redRow('a1') + redRow('b1', { agent: 'b' }));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.strictEqual(hookBlocks.rootCause.beforeFix, 1, 'a write outside the cwd is scratch, so the load came before the fix');
  assert.strictEqual(hookBlocks.rootCause.missed, 1, 'a project file under /private/tmp is still the fix');
});

// Review I7: a done-gate skill loaded in an EARLIER turn is in context, not a trigger that failed.
test('hook-blocks: an unrun claim whose session loaded the done-gate skill earlier is counted in context, not missed', () => {
  const dir = tmp();
  const file = fixture(dir, [tool('k1', 'Skill', { skill: 'alfred-code:habits-done-gate' }, '2026-07-15T06:00:00.000Z'), result('k1')]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), doneRow({}) + line({ ...JSON.parse(doneRow({})), ts: '2026-07-15T05:00:00.000Z' }));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.strictEqual(hookBlocks.doneGate.inContext, 1, 'the claim after the load');
  assert.strictEqual(hookBlocks.doneGate.missed, 1, 'the claim before it');
});

// Review I5: a write the shell aims elsewhere through a cd or a variable, a denied edit, and a failed
// Skill call change nothing - none of them is a fix or a load.
test('hook-blocks: a shell write outside the cwd through a cd or a variable, a denied edit and a failed load are neither fix nor load', () => {
  const dir = tmp();
  const red = { content: 'Exit code 1', is_error: true };
  const proj = path.join(os.homedir(), 'proj-x');
  const at = (r: object) => ({ ...r, cwd: proj });
  const file = fixture(dir, [
    at(tool('c1', 'Bash', { command: 'npm test' })), at(result('c1', red)),
    at(tool('c2', 'Bash', { command: "cd /tmp/x && cat > p.js <<'EOF'\n1\nEOF" })), at(result('c2')),
    at(tool('c3', 'Bash', { command: 'echo 1 > "$TMPDIR/p.js"' })), at(result('c3')),
    at(tool('c4', 'Edit', { file_path: path.join(proj, 'src', 'a.js'), old_string: 'a', new_string: 'b' })), at(result('c4', { content: 'Edit operation blocked by hook', is_error: true })),
    at(tool('c5', 'Skill', { skill: 'habits-root-cause' })), at(result('c5', { content: 'Unknown skill', is_error: true })),
  ]);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  fs.writeFileSync(path.join(blocks, 'session.jsonl'), redRow('c1'));
  const { hookBlocks } = run([file, '--hook-blocks', blocks]);
  assert.strictEqual(hookBlocks.rootCause.noFix, 1, JSON.stringify(hookBlocks.rootCause));
});

test('hook-blocks: directory mode sums the probe rows of each session it reads, and no one else\'s', () => {
  const dir = tmp();
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  const sessionLedgers: [string, string[]][] = [['s-one', [doneRow({}), doneRow({ outcome: 'ran' })]], ['s-two', [doneRow({ tests: 'none-found' })]]];
  for (const [sid, rows] of sessionLedgers) {
    fs.writeFileSync(path.join(dir, `${sid}.jsonl`), [bash('t1', 'echo'), result('t1')].map(line).join(''));
    fs.writeFileSync(path.join(blocks, `${sid}.jsonl`), rows.join(''));
  }
  fs.writeFileSync(path.join(blocks, 's-other.jsonl'), doneRow({}));
  const out = run([dir, '--hook-blocks', blocks]);
  assert.deepStrictEqual(out.probes.doneGate, { claims: 3, ran: 1, unrun: 2, byRule: 0, noTests: 1, skillLoaded: 0, inContext: 0, missed: 1 });
  assert.deepStrictEqual(out.probes.rootCause, { streaks: 0, beforeFix: 0, inContext: 0, preloaded: 0, afterFix: 0, missed: 0, noFix: 0, unmatched: 0, intended: 0, testFirstRed: 0 });
  const text = execFileSync('node', [SCRIPT, dir, '--hook-blocks', blocks], { encoding: 'utf8' });
  assert.match(text, /DONE GATE \(probe\): 3 done claim\(s\)/);
  assert.ok(!('probes' in run([dir])), 'no --hook-blocks, no probe tally');
});

// R5: the Stop build check ships off and turns on 'after a measured week' - the done-gate probe is that
// measurement. Past 3 unexcused unrun claims in the newest 10 sessions, validate and status paste ONE row.
function turnCheckCorpus(counts: string[][], opts: { docsPath?: string; where?: (i: number) => string; settings?: string } = {}) {
  const dir = tmp();
  const sessions = path.join(dir, 'projects');
  const root = path.join(dir, 'proj');
  const docs = opts.docsPath || '.alfred/docs';
  const blocks = path.join(root, docs, 'hook-blocks');
  // 2.8.0: a session's ledger in the data root's statistics/ (opts.where(i) === 'statistics'), else the pre-2.8.0 docs root
  const stats = path.join(root, '.alfred', 'statistics', 'hook-blocks');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(blocks, { recursive: true });
  fs.mkdirSync(stats, { recursive: true });
  counts.forEach((rows, i) => {
    const sid = `s-${String(i).padStart(2, '0')}`;
    const file = path.join(sessions, `${sid}.jsonl`);
    fs.writeFileSync(file, [bash('t1', 'echo'), result('t1')].map(line).join(''));
    // index 0 is the NEWEST session
    const at = new Date(Date.UTC(2026, 8, 25) - i * 3600e3);
    fs.utimesSync(file, at, at);
    if (rows.length) fs.writeFileSync(path.join(opts.where && opts.where(i) === 'statistics' ? stats : blocks, `${sid}.jsonl`), rows.join(''));
  });
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  if (opts.settings !== undefined) fs.writeFileSync(path.join(root, '.claude', 'settings.json'), opts.settings);
  return { sessions, root, blocks };
}
const turnCheck = (c: { root: string; sessions: string }, extra: string[] = [], extraEnv: Record<string, string> = {}) => {
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(c.root, 'no-account') };
  delete env.ALFRED_CODE_TURN_CHECK; delete env.ALFRED_CODE_DOCS_PATH; delete env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE;
  Object.assign(env, extraEnv);
  const args = [SCRIPT, c.sessions, '--turn-check-advice', c.root, ...extra];
  return { json: JSON.parse(execFileSync('node', [...args, '--json'], { encoding: 'utf8', env })), text: execFileSync('node', args, { encoding: 'utf8', env }) };
};
const excused = [doneRow({ rule: 'CLAUDE.md: Do not run the tests.' }), doneRow({ tests: 'none-found' }), doneRow({ outcome: 'ran', run: 'npm test' })];

test('turn-check advice: 2 unexcused unrun claims in the newest 10 sessions stay silent; the rule, no-tests and ran rows never count', () => {
  const { json, text } = turnCheck(turnCheckCorpus([[doneRow({}), ...excused], [doneRow({ skill: true })], [], ...excused.map((r) => [r])]));
  assert.strictEqual(json.unchecked, 2, JSON.stringify(json));
  assert.strictEqual(json.advise, false);
  assert.strictEqual(text, '', 'one under the threshold prints nothing');
});

test('2.8.0 turn-check advice: statistics/hook-blocks is read, and the docs-root ledger of a session not moved yet', () => {
  const { json } = turnCheck(turnCheckCorpus([[doneRow({}), doneRow({})], [doneRow({})]], { where: (i) => (i === 0 ? 'statistics' : 'legacy') }));
  assert.strictEqual(json.unchecked, 3, JSON.stringify(json));
  assert.strictEqual(json.advise, true);
});

test('turn-check advice: exactly 3 prints the one row; 4 prints it too', () => {
  for (const n of [3, 4]) {
    const { json, text } = turnCheck(turnCheckCorpus([Array.from({ length: n }, () => doneRow({})), excused]));
    assert.strictEqual(json.unchecked, n);
    assert.strictEqual(json.advise, true);
    assert.strictEqual(text.trim().split('\n').length, 1, 'ONE row');
    assert.match(text, new RegExp(`^turn-check: advise - ${n} done claims over an edit had nothing run after it in the newest 2 sessions \\(threshold 3 per 10\\): set ALFRED_CODE_TURN_CHECK=1 to run the scoped build check at Stop\\n$`));
  }
});

test('turn-check advice: only the newest 10 sessions count - an 11th, older one is outside the window', () => {
  const counts = Array.from({ length: 11 }, (): string[] => []);
  counts[0] = [doneRow({}), doneRow({})];
  counts[10] = [doneRow({}), doneRow({})];
  const { json, text } = turnCheck(turnCheckCorpus(counts));
  assert.strictEqual(json.sessions, 10);
  assert.strictEqual(json.unchecked, 2, 'the 11th session is out of the window');
  assert.strictEqual(text, '');
});

test('turn-check advice: a project that already set ALFRED_CODE_TURN_CHECK=1 gets no row; a malformed settings file is no setting', () => {
  const over = [[doneRow({}), doneRow({}), doneRow({})]];
  const on = turnCheck(turnCheckCorpus(over, { settings: JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1' } }) }));
  assert.strictEqual(on.json.on, true);
  assert.strictEqual(on.json.advise, false);
  assert.strictEqual(on.text, '');
  const junk = turnCheck(turnCheckCorpus(over, { settings: '{not json' }));
  assert.strictEqual(junk.json.on, false);
  assert.strictEqual(junk.json.advise, true);
});

// T12c (AC22): TURN_CHECK is one of the stack's variables - the advice reads it through the loader, .variables included.
test('--turn-check-advice advises nothing when .variables holds TURN_CHECK=1', () => {
  const c = turnCheckCorpus([[doneRow({}), doneRow({}), doneRow({})]]);
  fs.mkdirSync(path.join(c.root, '.alfred'), { recursive: true });
  fs.writeFileSync(path.join(c.root, '.alfred', '.variables'), 'ALFRED_CODE_TURN_CHECK=1\n');
  const on = turnCheck(c);
  assert.strictEqual(on.json.on, true, JSON.stringify(on.json));
  assert.strictEqual(on.json.advise, false);
  assert.strictEqual(on.text, '');
});

// Matrix F-BOM follow-up (2.1.6, V1): the settings reads behind the advice go through the shared BOM-stripping reader - a BOM'd
// project settings file that already sets ALFRED_CODE_TURN_CHECK=1 read as no setting, so the row advised what was on.
test('turn-check advice: a BOM\'d settings file that sets ALFRED_CODE_TURN_CHECK=1 gets no row, and a BOM plus garbage is no setting (V1)', () => {
  const over = [[doneRow({}), doneRow({}), doneRow({})]];
  const on = turnCheck(turnCheckCorpus(over, { settings: '\uFEFF' + JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1' } }) }));
  assert.strictEqual(on.json.on, true);
  assert.strictEqual(on.json.advise, false);
  assert.strictEqual(on.text, '');
  const junk = turnCheck(turnCheckCorpus(over, { settings: '\uFEFF{not json' }));
  assert.strictEqual(junk.json.on, false);
  assert.strictEqual(junk.json.advise, true);
});

// Review finding 9: under the strict hook profile the Stop build check already runs, so there is nothing to
// advise. A hook reads the profile from its env; a command body's shell has none, so the account settings'
// pluginConfigs answers too: Claude Code writes the option there, and the settings page lists the files it is read from.
test('turn-check advice: the strict hook profile gets no row, from the hook env or the account pluginConfigs', () => {
  const over = [[doneRow({}), doneRow({}), doneRow({})]];
  const env = turnCheck(turnCheckCorpus(over), [], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'strict' });
  assert.strictEqual(env.json.advise, false, JSON.stringify(env.json));
  assert.strictEqual(env.text, '');
  const c = turnCheckCorpus(over);
  const account = path.join(c.root, 'no-account');
  fs.mkdirSync(account, { recursive: true });
  fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify({ pluginConfigs: { 'alfred-code@envoydev': { options: { hook_profile: 'strict' } } } }));
  assert.strictEqual(turnCheck(c).text, '', 'the account pluginConfigs says strict');
  fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify({ pluginConfigs: { 'alfred-code@envoydev': { options: { hook_profile: 'standard' } } } }));
  assert.match(turnCheck(c).text, /^turn-check: advise/, 'standard still advises');
  // minimal switches the build check off whatever TURN_CHECK says, so advising the key would do nothing
  const minimal = turnCheck(turnCheckCorpus(over), [], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' });
  assert.strictEqual(minimal.json.advise, false, JSON.stringify(minimal.json));
  assert.strictEqual(minimal.text, '');
});

// Review finding 10: the command bodies built the project's transcripts folder with `pwd | sed`, which Git
// Bash spells '-c-Users-...' while Claude Code names the folder from the NATIVE path ('C--Users-...'). The
// analyzer derives it itself, from its own cwd, when no folder is passed.
test('sessionsDirOf: the transcripts folder Claude Code names from a native path, a Windows one included', () => {
  assert.strictEqual(sessionsDirOf('C:\\Users\\me\\my repo', '/acct'), path.join('/acct', 'projects', 'C--Users-me-my-repo'));
  assert.strictEqual(sessionsDirOf('/Users/me/my.repo', '/acct'), path.join('/acct', 'projects', '-Users-me-my-repo'));
});

test('turn-check advice: with no folder passed, the project\'s own transcripts folder is derived from the cwd', () => {
  const c = turnCheckCorpus([[doneRow({}), doneRow({}), doneRow({})]]);
  const account = path.join(c.root, 'acct');
  const own = path.join(account, 'projects', fs.realpathSync(c.root).replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.renameSync(c.sessions, own);
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: account };
  delete env.ALFRED_CODE_TURN_CHECK; delete env.ALFRED_CODE_DOCS_PATH; delete env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; delete env.CLAUDE_CODE_SESSION_ID;
  const text = execFileSync('node', [SCRIPT, '--turn-check-advice', '.'], { encoding: 'utf8', env, cwd: c.root });
  assert.match(text, /^turn-check: advise - 3 done claims/);
});

test('turn-check advice: the ledger is found under the project\'s own docs root, and a missing corpus prints nothing', () => {
  const c = turnCheckCorpus([[doneRow({}), doneRow({}), doneRow({})]], { docsPath: 'notes/gen', settings: JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'notes/gen' } }) });
  assert.strictEqual(turnCheck(c).json.unchecked, 3, 'read from notes/gen/hook-blocks');
  const gone = { ...c, sessions: path.join(c.root, 'no-such-dir') };
  const out = turnCheck(gone);
  assert.strictEqual(out.json.sessions, 0);
  assert.strictEqual(out.text, '');
});

// ---------- the efficiency scorecard ----------
// Each row is a measured practice with a denominator; these pin the classifiers on synthetic
// transcripts so a regex drift cannot silently move a rate the observation week is read from.

const scAsst = (id: string, ts: string, u: object, content: object[], extra = {}) => line({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-sonnet-5', usage: u, content, ...extra } });
const scHuman = (ts: string, text: string) => line({ type: 'user', timestamp: ts, message: { content: text } });
const toolRes = (ts: string, id: string, text: string, isError?: boolean) => line({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) }] } });
const scBash = (id: string, cmd: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command: cmd } });
const scRead = (id: string, file: string) => ({ type: 'tool_use', id, name: 'Read', input: { file_path: file } });
const scT = (n: number) => `2026-07-15T07:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;
const endTurn = (id: string, ts: string, text: string) => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'text', text }], { stop_reason: 'end_turn' });

test("scorecard: a cache miss uses Claude Code's own rule, and the first request after a compaction is an expected rebuild", () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    scAsst('m1', scT(0), usage(10, 100000, 0, 5), []) +
    scAsst('m2', scT(1), usage(10, 500, 100000, 5), []) +          // read everything m1 cached: continuous
    scAsst('m3', scT(2), usage(10, 90000, 20000, 5), []) +         // re-processed 80.5k of 100.5k: a MISS
    line({ type: 'system', timestamp: scT(3), compactMetadata: { trigger: 'auto', preTokens: 110000, postTokens: 30000 } }) +
    line({ type: 'user', timestamp: scT(3), isCompactSummary: true, message: { content: 'summary' } }) +
    scAsst('m4', scT(4), usage(10, 30000, 0, 5), []) +             // the rebuild after the compaction: EXPECTED
    scAsst('m5', scT(5), usage(10, 100, 30000, 5), []),            // continuous again
  );
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.cacheMisses, 1);
  assert.strictEqual(e.cacheMissTokens, 90000);
  assert.strictEqual(e.cacheMissAt[0].reprocessed, 80500);
  assert.strictEqual(e.expectedRebuilds, 1);
  assert.strictEqual(e.expectedRebuildTokens, 30000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: build-dir reads and post-compaction re-reads are counted on both routes, once per file per compaction', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    scAsst('m1', scT(0), usage(1, 0, 100, 5), [scRead('t1', 'src/a.cs'), scRead('t2', 'node_modules/x/index.js'), scBash('t3', 'cat dist/main.js'), scBash('t4', "sed -n '1,20p' src/b.cs")]) +
    toolRes(scT(1), 't1', 'a'.repeat(400)) + toolRes(scT(1), 't2', 'b'.repeat(800)) + toolRes(scT(1), 't3', 'c'.repeat(200)) + toolRes(scT(1), 't4', 'd'.repeat(100)) +
    line({ type: 'system', timestamp: scT(2), compactMetadata: { trigger: 'auto' } }) +
    line({ type: 'user', timestamp: scT(2), isCompactSummary: true, message: { content: 'summary' } }) +
    scAsst('m2', scT(3), usage(1, 0, 100, 5), [scRead('t5', 'src/a.cs'), scRead('t6', 'src/c.cs'), scBash('t7', 'head -n 5 src/b.cs'), scRead('t8', 'src/a.cs')]) +
    toolRes(scT(4), 't5', 'a'.repeat(400)) + toolRes(scT(4), 't6', 'e'.repeat(300)) + toolRes(scT(4), 't7', 'd'.repeat(50)) + toolRes(scT(4), 't8', 'a'.repeat(400)),
  );
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.buildDirReads.calls, 2, 'the Read and the cat under a build dir');
  assert.strictEqual(e.buildDirReads.chars, 1000);
  assert.strictEqual(e.buildDirReads.paths['node_modules/x/index.js'], 800);
  assert.deepStrictEqual(e.compactionRereads, [{ ts: scT(2), candidates: 4, files: 2, chars: 450 }], 'a.cs once (its second post-compaction read is not a second re-read), b.cs via head');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: test runs split scoped from whole-suite, and a commit is checked only when a check sat within the window', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  let body = '';
  body += scAsst('m1', scT(0), usage(1, 0, 100, 5), [scBash('c1', 'dotnet test --filter FullyQualifiedName~Foo'), scBash('c2', 'dotnet test'), scBash('c3', 'npm run build')]);
  body += toolRes(scT(1), 'c1', 'x'.repeat(300)) + toolRes(scT(1), 'c2', 'y'.repeat(5000)) + toolRes(scT(1), 'c3', 'z'.repeat(100));
  body += scAsst('m2', scT(2), usage(1, 0, 100, 5), [scBash('g1', 'git commit -m first')]) + toolRes(scT(3), 'g1', '[main abc] first');
  // 45 unrelated calls push the last check out of the 40-call window
  const filler = []; for (let i = 0; i < 45; i++) filler.push(scBash(`f${i}`, `echo ${i}`));
  body += scAsst('m3', scT(4), usage(1, 0, 100, 5), filler);
  for (let i = 0; i < 45; i++) body += toolRes(scT(5), `f${i}`, String(i));
  body += scAsst('m4', scT(6), usage(1, 0, 100, 5), [scBash('g2', 'git commit -m second')]) + toolRes(scT(7), 'g2', '[main def] second');
  // the check and the commit in ONE call: checked
  body += scAsst('m5', scT(8), usage(1, 0, 100, 5), [scBash('g3', 'npm test -- src/a.spec.ts && git commit -m third')]) + toolRes(scT(9), 'g3', '12 passed\n[main ghi] third');
  fs.writeFileSync(file, body);
  const { main } = run([file]);
  const e = main.efficiency;
  assert.deepStrictEqual(e.checks.test, { calls: 3, chars: 300 + 5000 + '12 passed\n[main ghi] third'.length, scoped: 2, whole: 1 });
  assert.strictEqual(e.checks.build.calls, 1);
  assert.strictEqual(main.gitCommits, 3);
  assert.strictEqual(e.commitsChecked, 2);
  assert.deepStrictEqual(e.commitsUnchecked, [scT(6)]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Usage audit 2026-11-03 U02: a consuming project ran its own suites as `node <suite>.test.cjs` (66 runs), and with no
// arm for them the scorecard read 0 test runs and 7 backed green claims as unverified.
test('U02: node <suite>.test.[cm]?js and node --test forms score as test runs; a plain script or a syntax check does not', () => {
  const checks = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds;
  for (const cmd of ['node mobile.test.cjs', 'PAGE=stage-ui node mobile.test.cjs', 'timeout 300 node tests/guide-access.test.cjs 2>&1 | tail -5',
    'cd tests && node ./typing.test.mjs', 'node --unhandled-rejections=strict scripts/a.test.js', 'node --test-concurrency=1 --test scripts/a.test.js']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: true }], cmd);
  }
  for (const cmd of ['node --test', 'node --experimental-test-coverage --test']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: false }], cmd);
  }
  for (const cmd of ['node server.js', 'node scripts/test.js', 'node -c mobile.test.cjs', 'node --check a.test.js', 'node -e "require(1)" a.test.cjs',
    'node mobile.test.cjs.bak', 'cat mobile.test.cjs', 'grep -n x mobile.test.cjs']) {
    assert.deepStrictEqual(checks(cmd), [], cmd);
  }
});

// Audit 2026-11-03 m1: a node flag whose value is the next word (`-r ts-node/register`) ended the flag run, so the suite
// file after it read as the flag's value and the run as no test.
test('m1: a node flag taking the next word', () => {
  const checks = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds;
  for (const cmd of ['node -r ts-node/register a.test.js', 'node --env-file .env a.test.js', 'node --import tsx a.test.js', 'node --require ./setup.js --test scripts/a.test.js']) {
    assert.deepStrictEqual(checks(cmd), [{ kind: 'test', scoped: true }], cmd);
  }
  for (const cmd of ['node -r ts-node/register server.js', 'node --env-file .env -e "1" a.test.js', 'node --import tsx']) {
    assert.deepStrictEqual(checks(cmd), [], cmd);
  }
});

// Usage audit 2026-11-03 U02 (second half): a suite run as a loop over test files, `node "$f"`, or over ssh read as none.
test('U02: a loop over test files, node "$f", and ssh', () => {
  const tests = (cmd: string) => classifyChecks(maskQuotedShell(cmd), cmd, new Map()).kinds.filter((k) => k.kind === 'test');
  for (const cmd of ['for f in scripts/*.test.cjs; do node "$f"; done', 'for t in a.test.js b.test.mjs; do node $t || exit 1; done',
    'for f in tests/*.test.cjs\ndo\n  node "${f}"\ndone', "ssh host 'npm test'", 'ssh -p 2222 ci@box "cd app && npm test"']) {
    assert.strictEqual(tests(cmd).length, 1, cmd);
  }
  assert.deepStrictEqual(tests('for f in scripts/*.test.cjs; do node "$f"; done'), [{ kind: 'test', scoped: false }], 'a loop over a glob runs the suite');
  for (const cmd of ['node "$f"', 'for f in src/*.js; do node "$f"; done', "ssh host 'ls -la'", 'echo ssh host npm test', 'for f in a.test.js; do cat "$f"; done']) {
    assert.deepStrictEqual(tests(cmd), [], cmd);
  }
  // O4 (burn-down 2026-11-04): ssh joins its unquoted words into the remote command, so `ssh host npm test` runs it too;
  // an option that takes a value keeps it (`-p 2222`, `-i key`), a flag does not (`-v`)
  for (const cmd of ['ssh host npm test', 'ssh -p 2222 -v ci@box npm run test', 'ssh -i ~/.ssh/k -p2222 box node --test']) assert.strictEqual(tests(cmd).length, 1, cmd);
  for (const cmd of ['ssh host ls -la', 'ssh -v host', 'ssh -p 2222 box cat test.log']) assert.deepStrictEqual(tests(cmd), [], cmd);
  // Final review m4: the regex backtracked into reading an option's value as the host - `ssh -F cfg pytest` (host
  // `pytest`, no remote command) read as running pytest - and its overlapping option forms took exponential time on a
  // line that fails. ssh's own getopt rules now: a value option takes the rest of its word or the next word, flags group.
  for (const cmd of ['ssh -F cfg pytest', 'ssh -o K0=v user@host', 'ssh -vp 2222 npm', "ssh -o 'ProxyJump a b' host"]) assert.deepStrictEqual(tests(cmd), [], cmd);
  for (const cmd of ['ssh -vp 2222 box npm test', "ssh -o 'ProxyJump a b' box npm test", 'ssh -- box npm test']) assert.strictEqual(tests(cmd).length, 1, cmd);
  const slow = `ssh ${Array(28).fill('-pa').join(' ')} "`;
  const t0 = Date.now();
  assert.deepStrictEqual(tests(slow), []);
  assert.ok(Date.now() - t0 < 1000, `a failing 28-option line took ${Date.now() - t0}ms`);
});

// Usage audit 2026-11-03 U03: every free-text turn after a no-tool end_turn was an unheld-stop candidate, flow or not, and
// a commit whose receipt quoted the checks that ran read as unchecked.
test('U03: unheld stops need an open flow; a probe receipt counts as checked', () => {
  const dir = tmp();
  const free = path.join(dir, 'free.jsonl');
  fs.writeFileSync(free, scHuman(scT(0), 'what is in the readme?') + endTurn('a1', scT(1), 'It describes the install.') + scHuman(scT(2), 'and the license?'));
  assert.deepStrictEqual(run([free]).main.unheldStopCandidates, [], 'no flow open: no candidate');
  const flow = path.join(dir, 'flow.jsonl');
  let body = scHuman(scT(0), '<command-name>/task-solve</command-name>\n<command-args>fix the parser</command-args>');
  body += endTurn('b1', scT(1), 'Which parser do you mean, the CSV one or the JSON one?') + scHuman(scT(2), 'the CSV one');
  body += scAsst('b2', scT(3), usage(1, 0, 100, 5), [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/p/docs/work/plans/x.md', old_string: 'Approved: yes', new_string: 'Approved: yes\nCompleted: 2026-11-03' } }]);
  body += toolRes(scT(4), 'e1', 'ok') + endTurn('b3', scT(5), 'Stamped.') + scHuman(scT(6), 'thanks, now the readme');
  fs.writeFileSync(flow, body);
  assert.deepStrictEqual(run([flow]).main.unheldStopCandidates.map((c: { stopTs: string }) => c.stopTs), [scT(1)], 'inside the flow only, closed by its Completed: stamp');
  const commit = path.join(dir, 'commit.jsonl');
  const receipt = (probe: string) => `node "$R" commit --verified 'the diff' --authorized 'commit it' --probe '${probe}' --format none --findings none && git commit -qm x`;
  body = scHuman(scT(0), 'commit it');
  body += scAsst('c1', scT(1), usage(1, 0, 100, 5), [scBash('k1', receipt('npm test - 12 passed'))]) + toolRes(scT(2), 'k1', 'ok');
  body += scAsst('c2', scT(3), usage(1, 0, 100, 5), [scBash('k2', receipt('NOT RUN - no suite'))]) + toolRes(scT(4), 'k2', 'ok');
  body += scAsst('c3', scT(5), usage(1, 0, 100, 5), [scBash('k3', `printf 'COMMIT-GATE\\nprobe: dotnet test - 40 passed\\n' > .alfred/state/approvals/COMMIT-GATE --probe`)]) + toolRes(scT(6), 'k3', 'ok');
  body += scAsst('c4', scT(7), usage(1, 0, 100, 5), [scBash('k4', 'git commit -qm y')]) + toolRes(scT(8), 'k4', 'ok');
  fs.writeFileSync(commit, body);
  const e = run([commit]).main.efficiency;
  assert.strictEqual(e.commitsChecked, 2, 'the receipt with a probe in the same call, and one written before the commit');
  assert.deepStrictEqual(e.commitsUnchecked, [scT(3)], 'a NOT RUN probe checks nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

// PF1 (plan 2, Task 6): a plan folder's flow closes on the engine's `complete ok` line in its call's result.
test('PF1: unheld stops close on the plan script\'s complete line, never on a refused complete', () => {
  const dir = tmp();
  const flowWith = (out: string) => {
    let body = scHuman(scT(0), '<command-name>/task-solve</command-name>\n<command-args>fix the parser</command-args>');
    body += scAsst('p1', scT(1), usage(1, 0, 100, 5), [scBash('pc1', "node .claude/hooks/plan-status.js complete --plan csv <<'EOF'\nsuite: npm test - ok\nEOF")]) + toolRes(scT(2), 'pc1', out);
    body += endTurn('p2', scT(3), 'Closed.') + scHuman(scT(4), 'thanks, now the readme');
    return body;
  };
  const closed = path.join(dir, 'closed.jsonl');
  fs.writeFileSync(closed, flowWith('plan-status: complete ok - plan csv (.alfred/docs/work/plans/csv/)\nCompleted: 2026-11-13T10:42Z\n'));
  assert.deepStrictEqual(run([closed]).main.unheldStopCandidates, [], 'the flow is closed by the script');
  const refused = path.join(dir, 'refused.jsonl');
  fs.writeFileSync(refused, flowWith('plan-status: complete refused: task 2 is in_progress'));
  assert.deepStrictEqual(run([refused]).main.unheldStopCandidates.map((c: { stopTs: string }) => c.stopTs), [scT(3)], 'a refused complete closes nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('U02: a green claim after a node <suite>.test.cjs run in the same turn is backed', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  let body = scHuman(scT(0), 'run the mobile suite');
  body += scAsst('m1', scT(1), usage(1, 0, 100, 5), [scBash('c1', 'PAGE=stage-ui node mobile.test.cjs')]) + toolRes(scT(2), 'c1', 'ALL PASSED');
  body += scAsst('m2', scT(3), usage(1, 0, 100, 5), [{ type: 'text', text: 'The staged mobile suite passed on all 10 devices.' }], { stop_reason: 'end_turn' });
  fs.writeFileSync(file, body);
  const e = run([file]).main.efficiency;
  assert.strictEqual(e.checks.test.calls, 1);
  assert.strictEqual(e.checks.test.scoped, 1);
  assert.strictEqual(e.greenClaims, 1);
  assert.deepStrictEqual(e.unverifiedGreenClaims, [], 'the claim rests on the suite run the classifier now sees');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: a green claim with no check in its turn is listed, a checked or negated one is not; long answers and correction streaks count as the hook would', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  let body = '';
  body += scHuman(scT(0), 'do it');
  body += endTurn('m1', scT(1), 'Done. All tests pass now.');                       // no check this turn: UNVERIFIED
  body += scHuman(scT(2), 'ok');
  body += scAsst('m2', scT(3), usage(1, 0, 100, 5), [scBash('c1', 'npm test')]) + toolRes(scT(4), 'c1', '12 passed');
  body += endTurn('m3', scT(5), 'Tests pass, 12/12.');                              // the turn ran the check
  body += scHuman(scT(6), 'and?');
  body += endTurn('m4', scT(7), 'The tests do not pass yet - two failures remain.'); // negated: not a claim
  body += scHuman(scT(8), 'more');
  body += endTurn('m5', scT(9), 'word '.repeat(420));                              // 2,099 chars of prose: LONG
  // a correction streak: three short turns, each after a 1,500+ char answer
  for (let i = 0; i < 4; i++) {
    body += endTurn(`L${i}`, scT(10 + 2 * i), 'prose '.repeat(280));
    body += scHuman(scT(11 + 2 * i), 'no, shorter');
  }
  fs.writeFileSync(file, body);
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.greenClaims, 2);
  assert.deepStrictEqual(e.unverifiedGreenClaims, [scT(1)]);
  assert.strictEqual(e.longAnswers, 1, 'the 2,099-char answer; the four 1,680-char streak answers sit under the 1,800 cap');
  assert.strictEqual(e.overBudget, 5, 'over the rule\'s 900-char budget: the 2,099-char answer and the four 1,680-char ones');
  assert.strictEqual(e.correctionTurns, 4, 'every short turn after a merged 1,500+ char answer');
  assert.strictEqual(e.longAnswered, 4);
  assert.strictEqual(e.finalAnswers, 8);
  assert.deepStrictEqual(e.correctionStreaks, [scT(15)], 'recorded once, at the third short turn, not again at the fourth');
  fs.rmSync(dir, { recursive: true, force: true });
});

// The single-turn test is communication-reminder.js's own (the pinned copy): a short turn that follows an
// answer of ANY length and carries a correction marker. A status question after a long answer is no
// correction any more; a correction after a short answer now counts.
test('scorecard: corrections are the hook\'s marker test, not a short turn after a long answer', () => {
  const dir = tmp();
  let a = scHuman(scT(0), 'write it') + endTurn('a1', scT(1), 'prose '.repeat(280)) + scHuman(scT(2), 'how much time is left?');
  a += endTurn('a2', scT(3), 'About ten minutes.') + scHuman(scT(4), 'I meant the CI pipeline');
  a += endTurn('a3', scT(5), 'Switched to the CI pipeline.') + scHuman(scT(6), 'Are you still running?') + endTurn('a4', scT(7), 'No.');
  const fa = path.join(dir, 'a.jsonl');
  fs.writeFileSync(fa, a);
  const ea = run([fa]).main.efficiency;
  assert.strictEqual(ea.correctionTurns, 1, 'the streak view still counts the short turn after the long answer');
  assert.strictEqual(ea.correctionsSaved, 0);
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(4)], 'only the marked turn is a correction');
  fs.rmSync(dir, { recursive: true, force: true });
});

// Audit 2026-10-11 SD14, session 5e550021: the pinned copy carries the owner's wh-clause lookbehind, so the saved share
// and the hook's probe rate judge a request like 'check how it should be wired' the same way - no correction.
test('scorecard: a weak "it should" inside a wh-clause is no correction; standing alone it still is', () => {
  const dir = tmp();
  const prompts = ['check how it should be wired', 'find out which branch this should go to', 'it should be the staging branch', 'Check the log. It should be empty'];
  let a = scHuman(scT(0), 'start') + endTurn('a0', scT(1), 'Ready.');
  prompts.forEach((p, i) => { a += scHuman(scT(2 + 2 * i), p) + endTurn(`a${i + 1}`, scT(3 + 2 * i), 'Done.'); });
  const fa = path.join(dir, 'a.jsonl');
  fs.writeFileSync(fa, a);
  const ea = run([fa]).main.efficiency;
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(6), scT(8)], 'only the two standing-alone markers');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: a correction is saved when a memory store follows within three replies, and unsaved otherwise', () => {
  const dir = tmp();
  const store = (id: string, ts: string, name = 'mcp__plugin_alfred-memory_alfred-memory__memory_store') => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'tool_use', id: `t${id}`, name, input: { content: 'a lesson' } }]) + toolRes(ts, `t${id}`, 'stored'); // mcp-fixture
  const long = 'prose '.repeat(280);
  // Transcript A, hand-counted: correction 1 saved in the first reply; correction 2 saved in the
  // THIRD reply (still inside the window); correction 3 never saved over three replies.
  let a = scHuman(scT(0), 'write it') + endTurn('a1', scT(1), long) + scHuman(scT(2), 'no, shorter');
  a += store('a2', scT(3)) + endTurn('a3', scT(4), 'Saved, shorter now.');
  a += scHuman(scT(5), 'next') + endTurn('a4', scT(6), long) + scHuman(scT(7), 'wrong again');
  a += endTurn('a5', scT(8), 'Fixed.') + scHuman(scT(9), 'hm') + endTurn('a6', scT(10), 'Yes.') + scHuman(scT(11), 'ok');
  a += store('a7', scT(12)) + endTurn('a8', scT(13), 'Noted.');
  a += scHuman(scT(14), 'more') + endTurn('a9', scT(15), long) + scHuman(scT(16), 'no');
  a += endTurn('a10', scT(17), 'Right.') + scHuman(scT(18), 'x') + endTurn('a11', scT(19), 'Sure.') + scHuman(scT(20), 'y') + endTurn('a12', scT(21), 'Fine.');
  a += scHuman(scT(22), 'z') + store('a13', scT(23)) + endTurn('a14', scT(24), 'Late save.');
  // Transcript B: a save through the registration route's bare name counts (joined here, so the
  // shipped-name sweep of lint check 54 never reads it as a tool this repo ships); a correction the
  // session ended on, with no reply saving it, is unsaved.
  const bareStore = ['mcp', 'memory', 'memory_store'].join('__');
  let b = scHuman(scT(30), 'go') + endTurn('b1', scT(31), long) + scHuman(scT(32), 'not that');
  b += store('b2', scT(33), bareStore) + endTurn('b3', scT(34), 'Stored.');
  b += scHuman(scT(35), 'again') + endTurn('b4', scT(36), long) + scHuman(scT(37), 'still wrong');
  const fa = path.join(dir, 'a.jsonl');
  const fb = path.join(dir, 'b.jsonl');
  fs.writeFileSync(fa, a);
  fs.writeFileSync(fb, b);
  const ea = run([fa]).main.efficiency;
  assert.strictEqual(ea.correctionTurns, 3);
  assert.strictEqual(ea.correctionsSaved, 2);
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(16)]);
  const eb = run([fb]).main.efficiency;
  assert.strictEqual(eb.correctionTurns, 2);
  assert.strictEqual(eb.correctionsSaved, 1);
  assert.deepStrictEqual(eb.correctionsUnsaved, [scT(37)]);
  const md = execFileSync('node', [SCRIPT, fa, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /corrections saved to memory.*2 of 3 correction\(s\) saved within 3 replies; 1 unsaved \(33%\)/);
  // Over the run: the rollup carries each session's pair and the total the S2.2 threshold reads.
  const roll = run([dir]);
  const bySession = Object.fromEntries(roll.sessions.map((x: { session: string; corrections: unknown }) => [x.session, x.corrections]));
  assert.deepStrictEqual(bySession, { a: { saved: 2, total: 3 }, b: { saved: 1, total: 2 } });
  assert.deepStrictEqual(roll.corrections, { saved: 3, total: 5 });
  const rtxt = execFileSync('node', [SCRIPT, dir], { encoding: 'utf8' });
  assert.match(rtxt, /corr-saved/);
  assert.match(rtxt, /^\s+a\s.*\s2\/3\s*$/m);
  assert.match(rtxt, /^\s+TOTAL\s.*\s3\/5\s*$/m);
  assert.match(rtxt, /^corrections saved to memory over 2 sessions: 3 of 5; 2 unsaved \(40%\)$/m);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: a correction typed into an ask waits on a save like a typed prompt; an offered label never does (audit 2026-10-10 C15, 5e550041)', () => {
  const dir = tmp();
  const store = (id: string, ts: string) => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'tool_use', id: `t${id}`, name: 'mcp__plugin_alfred-memory_alfred-memory__memory_store', input: { content: 'a lesson' } }]) + toolRes(ts, `t${id}`, 'stored'); // mcp-fixture
  const questions = [{ question: 'Ship it?', header: 'Ship', multiSelect: false, options: [{ label: 'Ship (Recommended)', description: 'a' }, { label: 'Hold', description: 'b' }] }];
  const ask = (id: string, ts: string, answer: string, structured?: boolean) => scAsst(id, ts, usage(1, 0, 100, 5), [{ type: 'tool_use', id: `q${id}`, name: 'AskUserQuestion', input: { questions } }])
    + line({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: `q${id}`, content: `User has answered your questions: "Ship it?"="${answer}". You can now continue.` }] },
      ...(structured ? { toolUseResult: { questions, answers: { 'Ship it?': answer } } } : {}) });
  // a: typed correction (text form), saved next reply; a typed correction (structured form), never saved; an offered label.
  let a = scHuman(scT(0), 'go') + ask('a1', scT(1), 'why you bother me, just ship it') + store('a2', scT(2)) + endTurn('a3', scT(3), 'Saved.');
  a += scHuman(scT(4), 'next') + ask('a4', scT(5), 'no, I said hold the release', true) + endTurn('a5', scT(6), 'Held.');
  a += scHuman(scT(7), 'x') + endTurn('a6', scT(8), 'ok') + scHuman(scT(9), 'y') + endTurn('a7', scT(10), 'ok') + scHuman(scT(11), 'z') + endTurn('a8', scT(12), 'ok');
  a += scHuman(scT(13), 'w') + ask('a9', scT(14), 'Hold') + endTurn('a10', scT(15), 'Holding.');
  const fa = path.join(dir, 'a.jsonl');
  fs.writeFileSync(fa, a);
  const ea = run([fa]).main.efficiency;
  assert.strictEqual(ea.correctionsSaved, 1, 'the text-form typed correction, saved in the next reply');
  assert.deepStrictEqual(ea.correctionsUnsaved, [scT(5)], 'the structured-form typed correction, never saved; the offered label is no correction');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: dispatch overhead flags a seat whose input was mostly its own first-message context', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, scAsst('m1', scT(0), usage(1, 0, 100, 5), []));
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'),
    scAsst('a1', scT(1), usage(0, 0, 50000, 10), []) + scAsst('a2', scT(2), usage(0, 2000, 50000, 10), []));
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'aspnet-implementer' }));
  fs.writeFileSync(path.join(sub, 'agent-b1.jsonl'),
    scAsst('b1', scT(3), usage(0, 0, 10000, 10), []) + scAsst('b2', scT(4), usage(0, 40000, 10000, 10), []) + scAsst('b3', scT(5), usage(0, 0, 50000, 10), []));
  fs.writeFileSync(path.join(sub, 'agent-b1.meta.json'), JSON.stringify({ agentType: 'evidence-gatherer' }));
  const { dispatchOverhead: d } = run([file]);
  assert.strictEqual(d.seats, 2);
  assert.strictEqual(d.heavy, 1);
  assert.deepStrictEqual(d.heavySeats, [{ type: 'aspnet-implementer', msgs: 2, floor: 50000, share: 98 }]);
  assert.strictEqual(d.preloadTokens, 130000);
  assert.strictEqual(d.seatInputTokens, 212000);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Stack audit 2026-10-20 rules row 4: the answer budget is a HARD rule no hook enforces, so the scorecard counts the
// final answers over the rule's 900 chars of prose - at the budget is in, one over is out, and code, tables and command
// output never count - beside the old 1,800 count.
test('scorecard: final answers over the 900-char answer budget are counted as the rule counts prose, beside the 1,800 count', () => {
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  const exempt = '\n```\n' + 'x'.repeat(3000) + '\n```\n| a | b |\n|---|---|\n| ' + 'y'.repeat(2000) + ' |\n';
  let body = '';
  body += scHuman(scT(0), 'one');
  body += endTurn('b1', scT(1), 'a'.repeat(900));                 // at the budget: in
  body += scHuman(scT(2), 'two');
  body += endTurn('b2', scT(3), 'a'.repeat(901));                 // one over: counted
  body += scHuman(scT(4), 'three');
  body += endTurn('b3', scT(5), 'a'.repeat(899) + exempt);        // a code block and a table: exempt
  body += scHuman(scT(6), 'four');
  body += endTurn('b4', scT(7), 'a'.repeat(1801));                // over both
  fs.writeFileSync(file, body);
  const { main } = run([file]);
  const e = main.efficiency;
  assert.strictEqual(e.finalAnswers, 4);
  assert.strictEqual(e.overBudget, 2, 'the 901- and 1,801-char answers');
  assert.strictEqual(e.longAnswers, 1, 'the 1,801-char answer');
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| long answers \| 2 of 4 final answer\(s\) over the 900-char answer budget, 1 over 1\.8k chars of prose \(code, tables and command output exempt\) \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scorecard: the markdown skeleton carries the scorecard table and the efficiency verdict fill-in; the text report carries the block', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /## Efficiency scorecard/);
  assert.match(md, /\| cache continuity \| 0 miss\(es\)/);
  assert.match(md, /\| long answers \| 0 of 0 final answer/);
  assert.ok(md.indexOf('## Efficiency verdict - FILL IN') < md.indexOf('## Verdict - FILL IN'), 'the efficiency verdict precedes the skill verdict');
  assert.match(md, /TOKEN VERDICT/);
  assert.match(md, /EFFECTIVENESS/);
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /\nEFFICIENCY \(/);
  assert.match(txt, /checked commits\s+no commit/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- INVENTORY vs USE: the complement the report never had ---
// The analyzer counted consumption and never what was installed and never touched, so
// 'unused in this corpus' was an ad-hoc script every time it was asked. These fixtures pin
// one detection branch per layer plus the unused complement.

// A synthetic install: two skills reached three different ways, one never; an agent whose
// frontmatter PRELOADS a skill; an always-on rule, a path-scoped rule with a glob the session
// matches, one named only by the shell-route notice, and one nothing touches.
function writeInventory(root: string) {
  const claude = path.join(root, '.claude');
  const mk = (p: string) => fs.mkdirSync(p, { recursive: true });
  mk(path.join(claude, 'skills'));
  mk(path.join(claude, 'agents'));
  mk(path.join(claude, 'rules'));
  for (const s of ['alpha-skill', 'beta-skill', 'gamma-skill', 'delta-skill']) {
    mk(path.join(claude, 'skills', s));
    fs.writeFileSync(path.join(claude, 'skills', s, 'SKILL.md'), `---\nname: ${s}\ndescription: "fixture"\n---\n\nbody\n`);
  }
  fs.writeFileSync(path.join(claude, 'agents', 'demo-implementer.md'),
    '---\nname: demo-implementer\ndescription: fixture seat\nmodel: sonnet\nskills:\n  - gamma-skill\n  - demo-plugin:preloaded-helper\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'agents', 'unused-agent.md'), '---\nname: unused-agent\ndescription: never dispatched\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'baseline-demo.md'), '---\ndescription: always-on, no paths\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'demo-conventions.md'), '---\npaths: ["**/*.cs"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'shell-only-conventions.md'), '---\npaths: ["**/*.sql"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'other-conventions.md'), '---\npaths: ["**/*.{ts,tsx}"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { 'alfred-navigation': {}, 'alfred-documentation': {} } }));
  const pluginsFile = path.join(root, 'installed_plugins.json');
  fs.writeFileSync(pluginsFile, JSON.stringify({ version: 2, plugins: { 'demo-plugin@market': [{ scope: 'user' }], 'typescript-lsp@market': [{ scope: 'user' }], 'hooks-only-plugin@market': [{ scope: 'user' }] } }));
  return { claude, pluginsFile };
}

const invAsst = (id: string, ts: string, content: object[]) => ({
  type: 'assistant', timestamp: ts,
  message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content },
});
const use = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input });

function writeInventoryTranscript(dir: string, root: string, name: string) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, [
    // the transcript's own cwd - the machine that ran it. Present so the resolution is exercised.
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'do the thing' } }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'alpha-skill' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    // the slash route - a skill invoked as a command emits no Skill event at all
    line({ type: 'user', timestamp: '2026-07-15T07:01:00.000Z', parentUuid: 'p2', origin: { kind: 'slash_command' }, message: { content: '<command-name>/beta-skill</command-name>' } }),
    // a harness command must NOT open a skill row
    line({ type: 'user', timestamp: '2026-07-15T07:01:01.000Z', parentUuid: 'p3', origin: { kind: 'slash_command' }, message: { content: '<command-name>/model</command-name>' } }),
    line(invAsst('m2', '2026-07-15T07:02:00.000Z', [use('t2', 'Task', { subagent_type: 'demo-implementer', description: 'build one task' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:02:30.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'done' }] } }),
    // a governed file touched through a file tool - the glob proxy's input
    line(invAsst('m3', '2026-07-15T07:03:00.000Z', [use('t3', 'Edit', { file_path: `${root}/src/Foo.cs`, old_string: 'a', new_string: 'b' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:03:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: 'ok' }] } }),
    // the DIRECT attach record the harness writes when it loads the rule
    line({ type: 'attachment', timestamp: '2026-07-15T07:03:02.000Z', attachment: { type: 'nested_memory', path: `${root}/.claude/rules/demo-conventions.md`, displayPath: '.claude/rules/demo-conventions.md', content: { type: 'Project', content: 'body' } } }),
    // guard-read-whole-file's shell-route reminder names its rule, and nothing else does
    line({ type: 'attachment', timestamp: '2026-07-15T07:03:03.000Z', attachment: { type: 'hook_additional_context', hookName: 'guard-read-whole-file.js', content: ['This command touches files governed by `.claude/rules/shell-only-conventions.md`. Read the rule.'] } }),
    line(invAsst('m4', '2026-07-15T07:04:00.000Z', [use('t4', 'mcp__plugin_alfred-navigation_alfred-navigation__find_symbol', { name_path: 'Foo' })])), // mcp-fixture
    line({ type: 'user', timestamp: '2026-07-15T07:04:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't4', content: 'sym' }] } }),
    line(invAsst('m5', '2026-07-15T07:05:00.000Z', [use('t5', 'LSP', { method: 'definition' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:05:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't5', content: 'def' }] } }),
    // a plugin skill: the namespace is the plugin layer's evidence, and the skill row is observed
    line(invAsst('m6', '2026-07-15T07:06:00.000Z', [use('t6', 'Skill', { skill: 'demo-plugin:helper' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:06:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't6', content: 'ok' }] } }),
  ].join(''));
  return file;
}

interface InvRow { name: string; how: string[]; used: string; source: string; firstUse: string | null; sessionsUsed: number; installedIn: number; ofSessions: number }
const invRow = (rows: InvRow[], name: string): InvRow | undefined => rows.find((r) => r.name === name);

test('inventory vs use: every layer scores what was used, HOW it was observed, and what never was', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const file = writeInventoryTranscript(dir, root, 'session.jsonl');
  const { inventory } = run([file, '--inventory', claude, '--plugins', pluginsFile]);

  // --- skills: three routes in, three different columns
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'alpha-skill')).how, ['Skill call x1'], 'the Skill tool');
  assert.strictEqual(defined(invRow(inventory.skills, 'alpha-skill')).firstUse, '2026-07-15T07:00:10.000Z');
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'beta-skill')).how, ['slash command x1'], 'the slash route emits no Skill event');
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'gamma-skill')).how, ['preloaded via demo-implementer x1'],
    "a seat's frontmatter preload is paid for in full and shows zero calls - its own column, never the caller's");
  assert.strictEqual(defined(invRow(inventory.skills, 'delta-skill')).used, 'no');
  assert.strictEqual(invRow(inventory.skills, 'model'), undefined, '/model is the harness, not a skill');
  assert.strictEqual(defined(invRow(inventory.skills, 'demo-plugin:helper')).source, 'observed', 'a plugin skill is used but not in the project inventory');
  assert.deepStrictEqual(defined(invRow(inventory.skills, 'demo-plugin:preloaded-helper')).how, ['preloaded via demo-implementer x1']);

  // --- agents
  assert.deepStrictEqual(defined(invRow(inventory.agents, 'demo-implementer')).how, ['dispatched x1']);
  assert.strictEqual(defined(invRow(inventory.agents, 'unused-agent')).used, 'no');

  // --- rules: always-on is not a question a transcript can answer; the rest have two direct
  // records and a glob proxy under them
  assert.strictEqual(defined(invRow(inventory.rules, 'baseline-demo.md')).used, 'not observable');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'demo-conventions.md')).how.sort(),
    ['attached (transcript record) x1', 'glob proxy x1'], 'the attach record AND the proxy, never one instead of the other');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'shell-only-conventions.md')).how, ['shell-route notice x1'],
    'the shell route attaches no rule, so the guard notice is the only record there is');
  assert.strictEqual(defined(invRow(inventory.rules, 'other-conventions.md')).used, 'no');

  // --- plugins: a namespace, an LSP call, and one that ships only hooks and left no hook row
  assert.deepStrictEqual(defined(invRow(inventory.plugins, 'demo-plugin')).how.sort(), ['namespaced skill/command x1', 'preloaded skill x1'],
    "a plugin skill named in a seat's preload list is that plugin's body entering the seat, on its own evidence line");
  assert.deepStrictEqual(defined(invRow(inventory.plugins, 'typescript-lsp')).how, ['LSP call x1']);
  assert.strictEqual(defined(invRow(inventory.plugins, 'hooks-only-plugin')).used, 'no');

  // --- MCP
  assert.deepStrictEqual(defined(invRow(inventory.mcps, 'alfred-navigation')).how, ['calls x1']);
  assert.strictEqual(defined(invRow(inventory.mcps, 'alfred-documentation')).used, 'no');
  assert.match(inventory.source.skills_agents_rules, /^project /);
  assert.strictEqual(inventory.source.sessions, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory vs use: the corpus answer is used in N of M sessions, and the never-used set per layer', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const sessions = path.join(dir, 'sessions');
  fs.mkdirSync(sessions);
  writeInventoryTranscript(sessions, root, 'a.jsonl');
  // the second session touches nothing the first did
  fs.writeFileSync(path.join(sessions, 'b.jsonl'),
    line(invAsst('n1', '2026-07-16T07:00:00.000Z', [use('u1', 'Read', { file_path: `${root}/README.txt` })])));
  const { inventory } = run([sessions, '--inventory', claude, '--plugins', pluginsFile]);
  assert.strictEqual(inventory.source.sessions, 2);
  assert.strictEqual(defined(invRow(inventory.skills, 'alpha-skill')).sessionsUsed, 1, 'used in 1 of 2');
  assert.strictEqual(defined(invRow(inventory.skills, 'alpha-skill')).ofSessions, 2);
  assert.strictEqual(defined(invRow(inventory.skills, 'delta-skill')).used, 'no', 'never used across the corpus');
  assert.strictEqual(defined(invRow(inventory.rules, 'other-conventions.md')).used, 'no');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory vs use: the block renders in the text report, the skeleton and the rollup', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const file = writeInventoryTranscript(dir, root, 'session.jsonl');
  const args = ['--inventory', claude, '--plugins', pluginsFile];

  const txt = execFileSync('node', [SCRIPT, file, ...args], { encoding: 'utf8' });
  assert.match(txt, /\nINVENTORY vs USE \(/);
  assert.match(txt, /SKILLS - used 3 of 4 installed, \+2 used but in no inventory the run could read/);
  assert.match(txt, /unused \(1\): delta-skill/);
  assert.match(txt, /always-on - in every prompt, use not observable \(1\): baseline-demo\.md/);

  const md = execFileSync('node', [SCRIPT, file, ...args, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /## Inventory vs use/);
  assert.match(md, /### Skills \(used 3 of 4 installed, \+2 used but in no inventory the run could read\)/);
  assert.match(md, /\| alpha-skill \| installed \| 1\/1 \| yes \| Skill call x1 \| 2026-07-15T07:00:10\.000Z \|/);
  assert.match(md, /> unused \(1\): delta-skill/);
  assert.ok(md.indexOf('## Inventory vs use') < md.indexOf('## Tools ('), 'the complement sits with the surface tables, before the tools table');

  const sessions = path.join(dir, 'sessions');
  fs.mkdirSync(sessions);
  fs.copyFileSync(file, path.join(sessions, 'a.jsonl'));
  const roll = execFileSync('node', [SCRIPT, sessions, ...args], { encoding: 'utf8' });
  assert.match(roll, /\nINVENTORY vs USE \(/, 'directory mode carries the corpus answer');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory vs use: the glob subset covers **, *, ? and brace groups, and nothing else', () => {
  assert.ok(globToRe('**/*.cs').test('C:/Projects/app/src/Foo.cs'));
  assert.ok(globToRe('**/*.cs').test('Foo.cs'), 'a bare relative path still matches');
  assert.ok(!globToRe('**/*.cs').test('/app/src/Foo.csproj'));
  assert.ok(globToRe('**/*.{ts,tsx}').test('/app/src/app.tsx'), 'brace group');
  assert.ok(!globToRe('**/*.{ts,tsx}').test('/app/src/app.js'));
  assert.ok(globToRe('src/*.ts').test('src/a.ts'));
  assert.ok(!globToRe('src/*.ts').test('src/deep/a.ts'), 'a single star never crosses a separator');
  assert.ok(globToRe('**/file?.md').test('/x/file1.md'));
  // the frontmatter subset the loaders read: an inline array, a block list, a plain value
  const fm = parseFrontmatter('---\nname: demo\npaths: ["**/*.cs", "**/*.razor"]\nskills:\n  - one\n  - two\n---\nbody');
  assert.deepStrictEqual(fm.paths, ['**/*.cs', '**/*.razor']);
  assert.deepStrictEqual(fm.skills, ['one', 'two']);
  assert.strictEqual(fm.name, 'demo');
});

test('inventory vs use: a nested corpus is walked recursively, per project, and ledgers are not sessions', () => {
  // The collected-bundle layout is `<corpus>/<project>/<session-id>/<session-id>.jsonl` with the
  // ledgers beside it, and directory mode used to read only the files directly inside the folder
  // it was given: an empty TOTAL, no inventory block, and every ledger file a bogus session row.
  // Two projects, two different installs - the point of resolving the inventory per session.
  const dir = tmp();
  const corpus = path.join(dir, 'corpus');
  const mkSkill = (claude: string, name: string) => {
    fs.mkdirSync(path.join(claude, 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(claude, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: "fixture"\n---\n\nbody\n`);
  };
  const project = (name: string, skills: string[]) => {
    const root = path.join(dir, name);
    const claude = path.join(root, '.claude');
    for (const s of skills) mkSkill(claude, s);
    return root;
  };
  // `shared-skill` is installed in BOTH and used in ONE; `solo-skill` is installed in one project
  // only and never used; `absent-skill` exists nowhere and must never appear at all.
  const rootA = project('project-a', ['shared-skill', 'solo-skill']);
  const rootB = project('project-b', ['shared-skill']);

  const bundle = (proj: string, sid: string, root: string, records: object[]) => {
    const d = path.join(corpus, proj, sid);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, `${sid}.jsonl`), records.map(line).join(''));
    // the two ledger families a bundle carries - JSONL of the same shape, never a session
    fs.writeFileSync(path.join(d, `tool-usage-${sid}.jsonl`), line({ ts: '2026-07-15T07:00:00.000Z', tool: 'Read' }));
    fs.writeFileSync(path.join(d, `hook-blocks-${sid}.jsonl`), line({ ts: '2026-07-15T07:00:00.000Z', hook: 'guard-read-whole-file.js' }));
    // a dispatched seat's transcript belongs to its parent, never to the rollup as a session
    fs.mkdirSync(path.join(d, 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(d, 'subagents', 'agent-s1.jsonl'), line(invAsst('s1', '2026-07-15T07:09:00.000Z', [])));
    return d;
  };
  bundle('project-a', 'aaaaaaaa-1111-1111-1111-111111111111', rootA, [
    { type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: rootA, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } },
    invAsst('a1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'shared-skill' })]),
    { type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ]);
  bundle('project-b', 'bbbbbbbb-2222-2222-2222-222222222222', rootB, [
    { type: 'user', timestamp: '2026-07-16T07:00:00.000Z', cwd: rootB, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } },
    invAsst('b1', '2026-07-16T07:00:10.000Z', [use('t1', 'Read', { file_path: `${rootB}/README.md` })]),
    { type: 'user', timestamp: '2026-07-16T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ]);
  // a collection-level ledger folder: its files are named `<session-id>.jsonl` and are not sessions
  fs.mkdirSync(path.join(corpus, 'project-a', 'tools-usage'), { recursive: true });
  fs.writeFileSync(path.join(corpus, 'project-a', 'tools-usage', 'cccccccc-3333-3333-3333-333333333333.jsonl'),
    line({ ts: '2026-07-15T07:00:00.000Z', tool: 'Bash' }));

  const pluginsFile = path.join(dir, 'installed_plugins.json');
  fs.writeFileSync(pluginsFile, JSON.stringify({ version: 2, plugins: {} }));
  const out = run([corpus, '--plugins', pluginsFile]);

  assert.deepStrictEqual(out.sessions.map((x: { session: string }) => x.session).sort(),
    ['aaaaaaaa-1111-1111-1111-111111111111', 'bbbbbbbb-2222-2222-2222-222222222222'],
    'two sessions found two folders deep, and no ledger or seat transcript among them');
  assert.strictEqual(out.sessions.length, 2, 'and no third row for either seat transcript');
  assert.strictEqual(out.total.msgs, 4, "2 main msgs + each bundle's seat, counted under its parent - the TOTAL was empty before the walk recursed");
  const inv = out.inventory;
  assert.strictEqual(inv.source.sessions, 2);
  assert.strictEqual(inv.source.inventories, 2, 'two cwds resolved two project inventories, not one');

  const shared = defined(invRow(inv.skills, 'shared-skill'));
  assert.strictEqual(shared.installedIn, 2, 'installed in 2 of 2 sessions');
  assert.strictEqual(shared.sessionsUsed, 1, '... and used in 1');
  const solo = defined(invRow(inv.skills, 'solo-skill'));
  assert.strictEqual(solo.used, 'no');
  assert.strictEqual(solo.installedIn, 1, 'installed in one project only - the unused line must say so');
  assert.strictEqual(invRow(inv.skills, 'absent-skill'), undefined, 'a name nothing installed is not a non-use finding');

  const txt = execFileSync('node', [SCRIPT, corpus, '--plugins', pluginsFile], { encoding: 'utf8' });
  assert.match(txt, /SKILLS - used 1 of 2 installed/);
  assert.match(txt, /never used \(1\): solo-skill \(installed in 1\/2\)/,
    'the unused line carries the install count when the run spans installs that differ');
  assert.doesNotMatch(txt, /tool-usage-|hook-blocks-|agent-s1/, 'no ledger or seat row in the rollup table');
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- family A of the 2026-09-22 audit remediation: one test per fixed cluster ---

const cli = (args: string[]) => {
  const r = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

test('tool arguments are masked by credential SHAPE before any renderer prints them', () => {
  // The TOOLS side prints what a call ASKED FOR, so a Grep pattern that was a live token reached
  // the report and, through it, the bundle written under the project's docs path.
  const dir = tmp();
  const token = `ghp_${'A1b2C3d4E5f6G7h8I9j0'}kLmN`;
  const gitlab = `glpat-${'xY'.repeat(10)}`;
  const file = fixture(dir, [
    { type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'm1', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: token } }] } },
    { type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 'g1', content: 'x'.repeat(400) }] } },
    { type: 'assistant', timestamp: '2026-07-15T07:00:02.000Z', message: { id: 'm2', model: 'claude-sonnet-5', usage: usage(1, 0, 10, 1), content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: `curl -H "PRIVATE-TOKEN: ${gitlab}" https://example.invalid` } }] } },
    { type: 'user', timestamp: '2026-07-15T07:00:03.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'y'.repeat(600) }] } },
  ]);
  const { main } = run([file]);
  const labels = main.topResults.map((r: { label: string }) => r.label).join(' | ');
  assert.ok(!labels.includes(token), 'the GitHub token is not in the dump');
  assert.ok(!labels.includes(gitlab), 'and neither is the GitLab one');
  assert.match(labels, /<redacted credential \(\d+ chars\)>/, 'the row still says a credential was the argument');
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.ok(!md.includes(token) && !md.includes(gitlab), 'and no renderer prints it either');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('interrupts are counted on the parsed row, never on the raw line', () => {
  // Measured across one project's transcripts: 6 genuine interrupts against 7 raw-line hits, and
  // none of the 7 was one - the marker travels inside tool results and queued-command records.
  const dir = tmp();
  const file = fixture(dir, [
    bash('t1', 'grep interrupted transcript.jsonl'),
    { type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'transcript.jsonl:88: [Request interrupted by user]' }] } },
    { type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', attachment: { type: 'queued_command', prompt: '[Request interrupted by user for tool use]' } },
    { type: 'user', timestamp: '2026-07-15T07:00:03.000Z', parentUuid: 'p9', origin: { kind: 'human' }, message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.userInterrupts, 1, 'one real interrupt, not three');
  assert.strictEqual(main.lastInterruptTs, '2026-07-15T07:00:03.000Z');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a removal's own ls/test tail is not a tool error", () => {
  const dir = tmp();
  const file = fixture(dir, [
    bash('t1', 'rm -rf "$TMP/repo" && ls "$TMP/repo"'),
    { type: 'user', timestamp: '2026-07-15T07:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'ls: no such file or directory' }] } },
    bash('t2', 'ls /does/not/exist'),
    { type: 'user', timestamp: '2026-07-15T07:00:02.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'ls: no such file or directory' }] } },
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.toolCalls.Bash.errors, 1, 'only the unrelated ls is an error');
  assert.strictEqual(main.toolCalls.Bash.rmVerifyTails, 1, '... the verification tail is counted as what it is');
  assert.strictEqual(main.topResults.filter((r: { error?: boolean }) => r.error).length, 1, 'and the results list agrees');
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /1 shell call\(s\) ended on an ls\/test verifying an rm/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a test runner counts anywhere in the segment, and a config FILE name does not', () => {
  const dir = tmp();
  const file = fixture(dir, [
    bash('t1', './node_modules/.bin/jest src/foo.test.ts'),
    result('t1'),
    bash('t2', 'CI=1 npx jest --runInBand'),
    result('t2'),
    bash('t3', 'cat jest.config.js'),
    result('t3'),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.efficiency.checks.test.calls, 2, 'both runs count - the segment-start anchor scored 0');
  assert.strictEqual(main.efficiency.checks.test.scoped, 1, 'the one naming a test file is scoped');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a carried skill stamp ends at the next human turn that does not continue the run', () => {
  const dir = tmp();
  const asst = (id: string, ts: string, skill?: string | null) => ({ type: 'assistant', timestamp: ts, ...(skill ? { attributionSkill: skill } : {}), message: { id, model: 'claude-sonnet-5', usage: usage(1, 0, 100, 5), content: [] } });
  const file = fixture(dir, [
    asst('m1', '2026-07-15T07:00:00.000Z', 'demo-skill'),
    // 'continue' keeps the run going - the stamp survives it
    { type: 'user', timestamp: '2026-07-15T07:01:00.000Z', parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'continue' } },
    asst('m2', '2026-07-15T07:02:00.000Z', null),
    // a new request is a new phase - the carry stops here
    { type: 'user', timestamp: '2026-07-15T07:03:00.000Z', parentUuid: 'p2', origin: { kind: 'human' }, message: { content: 'now update the README and push the branch' } },
    asst('m3', '2026-07-15T07:04:00.000Z', null),
  ]);
  const { main } = run([file]);
  assert.strictEqual(main.skillAttribution['demo-skill'].msgs, 2, 'the stamped msg plus the one the continuation carried');
  assert.strictEqual(main.skillAttribution['demo-skill'].carriedMsgs, 1);
  assert.strictEqual(main.total.msgs, 3, 'the third message is still counted - it is just not the skill\'s');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("inventory: the session's own roster wins, and a stamp that postdates the session says so", () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  fs.mkdirSync(path.join(claude, 'skills', 'installed-later'), { recursive: true });
  fs.mkdirSync(path.join(claude, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'installed-later', 'SKILL.md'), '---\nname: installed-later\ndescription: "fixture"\n---\n\nbody\n');
  fs.writeFileSync(path.join(claude, 'rules', 'baseline-demo.md'), '---\ndescription: always-on\n---\n\nbody\n');
  // the install landed AFTER the session ran - the very drift that reported 44 skills to a session
  // whose own transcript proves `.claude` did not exist
  fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'source: x\nref: main\nsha: abcdef1234567890\nversion: 0.9.9\ninstalled: 2026-08-01T00:00:00Z\n');
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, [
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:01.000Z', attachment: { type: 'skill_listing', isInitial: true, skillCount: 2, names: ['roster-skill', 'other-roster-skill'], content: '- roster-skill: fixture\n- other-roster-skill: fixture\n' } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', attachment: { type: 'agent_listing_delta', isInitial: true, addedTypes: ['roster-agent'], removedTypes: [], addedLines: ['- roster-agent: fixture'] } }),
    line(invAsst('m1', '2026-07-15T07:00:10.000Z', [use('t1', 'Skill', { skill: 'roster-skill' })])),
    line({ type: 'user', timestamp: '2026-07-15T07:00:11.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
  ].join(''));
  const { inventory } = run([file]);
  const names = inventory.skills.map((r: { name: string }) => r.name).sort();
  assert.deepStrictEqual(names, ['other-roster-skill', 'roster-skill'], "the session's own roster is the installed set");
  assert.strictEqual(invRow(inventory.skills, 'installed-later'), undefined, 'a skill installed after the session is not reported as unused by it');
  assert.strictEqual(defined(invRow(inventory.skills, 'roster-skill')).used, 'yes');
  assert.strictEqual(defined(invRow(inventory.agents, 'roster-agent')).used, 'no');
  assert.match(inventory.source.skills_agents_rules, /from the session's own roster/);
  assert.match(inventory.vintage.inventoryWhy, /INSTALLED 2026-08-01T00:00:00Z .*AFTER this session/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory: a `<folder>:<name>` roster copy folds into the on-disk name, and the on-disk count prints beside the total', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  fs.mkdirSync(path.join(claude, 'skills', 'typescript'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'typescript', 'SKILL.md'), '---\nname: typescript\ndescription: "fixture"\n---\n\nbody\n');
  const file = path.join(dir, 'session.jsonl');
  const listing = (ts: string, names: string[]) => line({ type: 'attachment', timestamp: ts, cwd: root, attachment: { type: 'skill_listing', isInitial: true, skillCount: names.length, names, content: names.map((n) => `- ${n}: fixture\n`).join('') } });
  fs.writeFileSync(file, [
    listing('2026-07-15T07:00:00.000Z', ['typescript', 'init', 'security-review']),
    listing('2026-07-15T07:00:01.000Z', ['sub-folder:typescript']),
  ].join(''));
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.ok(!/of 4 installed/.test(txt), `the folder copy is no fourth skill:\n${txt}`);
  assert.match(txt, /SKILLS - used 0 of 3 installed \(1 on disk\)/);
  const { inventory } = run([file]);
  assert.deepStrictEqual(inventory.skills.map((r: { name: string }) => r.name).sort(), ['init', 'security-review', 'typescript']);
  fs.rmSync(dir, { recursive: true, force: true });
});

// The fold's edges: a `<p>:<n>` roster name folds only where a file backs `<n>` and `<p>` is no registered plugin.
function foldFixture(opts: { skills?: string[]; agents?: string[]; onDiskSkill?: string; onDiskAgent?: string }) {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const claude = path.join(root, '.claude');
  if (opts.onDiskSkill) {
    fs.mkdirSync(path.join(claude, 'skills', opts.onDiskSkill), { recursive: true });
    fs.writeFileSync(path.join(claude, 'skills', opts.onDiskSkill, 'SKILL.md'), `---\nname: ${opts.onDiskSkill}\ndescription: "fixture"\n---\n\nbody\n`);
  }
  if (opts.onDiskAgent) {
    fs.mkdirSync(path.join(claude, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(claude, 'agents', `${opts.onDiskAgent}.md`), `---\nname: ${opts.onDiskAgent}\ndescription: x\n---\n\nbody\n`);
  }
  const file = path.join(dir, 'session.jsonl');
  const rows = [line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } })];
  if (opts.skills) rows.push(line({ type: 'attachment', timestamp: '2026-07-15T07:00:01.000Z', cwd: root, attachment: { type: 'skill_listing', isInitial: true, skillCount: opts.skills.length, names: opts.skills, content: opts.skills.map((n) => `- ${n}: fixture\n`).join('') } }));
  if (opts.agents) rows.push(line({ type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', cwd: root, attachment: { type: 'agent_listing_delta', isInitial: true, addedTypes: opts.agents, removedTypes: [], addedLines: opts.agents.map((n) => `- ${n}: fixture`) } }));
  fs.writeFileSync(file, rows.join(''));
  return { dir, file };
}
const inventoryNames = (inventory: Record<string, { name: string }[]>, kind: string) => inventory[kind]!.map((r) => r.name).sort();

test('inventory fold: a roster name under a REGISTERED plugin stays a separate item', () => {
  const { dir, file } = foldFixture({ skills: ['typescript', 'demo-plug:typescript'], onDiskSkill: 'typescript' });
  const cfg = path.join(dir, 'cfg');
  fs.mkdirSync(path.join(cfg, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'demo-plug@demo-market': [{ scope: 'user', installPath: path.join(dir, 'none'), installedAt: '2026-07-01T00:00:00.000Z' }] } }));
  const out = JSON.parse(execFileSync('node', [SCRIPT, file, '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } }));
  assert.deepStrictEqual(inventoryNames(out.inventory, 'skills'), ['demo-plug:typescript', 'typescript'], 'the plugin\'s copy is its own item');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory fold: a roster name whose `<n>` is not on disk does not fold', () => {
  const { dir, file } = foldFixture({ skills: ['typescript', 'sub-folder:nothere'], onDiskSkill: 'typescript' });
  const { inventory } = run([file]);
  assert.deepStrictEqual(inventoryNames(inventory, 'skills'), ['sub-folder:nothere', 'typescript']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory fold: an agent roster name `<folder>:<name>` folds into the on-disk agent', () => {
  const { dir, file } = foldFixture({ agents: ['fixer', 'sub-folder:fixer'], onDiskAgent: 'fixer' });
  const { inventory } = run([file]);
  assert.deepStrictEqual(inventoryNames(inventory, 'agents'), ['fixer'], 'the folder copy is no second agent');
  fs.rmSync(dir, { recursive: true, force: true });
});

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
const navCall = (id: string, name: string, input = {}) => ({ type: 'tool_use', id, name, input });
function navTranscript(file: string, calls: { id: string }[], results: Record<string, { text: string; error?: boolean }> = {}) {
  let body = '';
  calls.forEach((c, n) => {
    body += scAsst(`m-${c.id}`, scT(2 * n), usage(1, 0, 100, 5), [c]);
    const r = results[c.id];
    body += toolRes(scT(2 * n + 1), c.id, r ? r.text : 'ok', r && r.error);
  });
  fs.writeFileSync(file, body);
}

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

// ---------- dollars: a dated list-price table, a cost per session and per seat ----------

test('price table: every row is complete, sourced and dated, and the page\'s stated multipliers hold', () => {
  const t = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'model-prices.json'), 'utf8'));
  assert.match(t.source, /^https:\/\/platform\.claude\.com\/docs\//);
  assert.match(t.fetched, /^\d{4}-\d{2}-\d{2}$/);
  const ids = t.models.map((m: { id: string }) => m.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'one row per model id');
  // The page states the cache columns as multipliers of the base input price: 1.25x for a
  // 5-minute write, 2x for a 1-hour write, 0.1x for a hit except the two it names. A refresh that
  // mistypes one column breaks here, not in a report.
  const hit: Record<string, number> = { 'claude-fable-5-2': 0.025, 'claude-mythos-5-2': 0.025, 'claude-fable-5-1': 0.025, 'claude-mythos-5-1': 0.025,
    'claude-opus-5-5': 0.05, 'claude-sonnet-5-5': 0.05 };
  const within = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  for (const m of t.models) {
    // the pre-4 generation is named version first (claude-3-5-haiku-20241022, per the deprecations page)
    assert.match(m.id, /^claude-(?:[a-z]+-\d+(?:-\d+)?|\d+-\d+-[a-z]+)$/, `${m.id}: a dateless API id`);
    for (const k of ['input', 'cache_write_5m', 'cache_write_1h', 'cache_read', 'output']) assert.ok(m[k] > 0, `${m.id}: ${k}`);
    assert.ok(within(m.cache_write_5m, 1.25 * m.input), `${m.id}: 5m write is 1.25x input`);
    assert.ok(within(m.cache_write_1h, 2 * m.input), `${m.id}: 1h write is 2x input`);
    assert.ok(within(m.cache_read, (hit[m.id] || 0.1) * m.input), `${m.id}: cache hit multiplier`);
    if (m.fast) assert.ok(m.fast.input > m.input && m.fast.output > m.output, `${m.id}: fast mode is a premium`);
    if (m.long_prompt) {
      const l = m.long_prompt;
      assert.ok(Number.isInteger(l.over) && l.over > 0, `${m.id}: long_prompt.over`);
      assert.ok(l.input > m.input && l.output > m.output, `${m.id}: a long prompt is a premium`);
      assert.ok(within(l.cache_write_5m, 1.25 * l.input) && within(l.cache_write_1h, 2 * l.input) && within(l.cache_read, 0.1 * l.input), `${m.id}: the long tier keeps the cache multipliers`);
    }
  }
  // 2.1.6 K3: every model the stack itself knows a context window for is priced - the shipped
  // model-windows.json is the stack's other model list, and a model on it with no row here reported every
  // one of its messages unpriced (claude-sonnet-5-5, on the page since 2026-09-28, had none).
  const windows = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'model-windows.json'), 'utf8')).models;
  for (const id of Object.keys(windows)) assert.ok(ids.includes(id), `${id}: in model-windows.json, so it needs a price row`);
  // ... and the reverse: a priced model with no window row takes the 1M default, above a 200k window's real edge.
  for (const id of ids) assert.ok(id in windows, `${id}: priced, so it needs a model-windows.json row`);
  // A retired model keeps its row after the page drops it, so an old transcript still prices and 'not on the pricing page' stays true.
  for (const id of ['claude-opus-4', 'claude-sonnet-4', 'claude-3-5-haiku']) assert.ok(ids.includes(id), `${id}: a retired row the table keeps`);
});

// A synthetic table with round prices, so every dollar below is counted by hand and stays true
// whatever the real table says after its next refresh.
function writePrices(dir: string) {
  const f = path.join(dir, 'prices.json');
  fs.writeFileSync(f, JSON.stringify({ source: 'https://example.test/pricing', fetched: '2026-01-01', models: [
    { id: 'claude-test-a', input: 1, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1, output: 5, fast: { input: 2, output: 10 } },
    { id: 'claude-test-b', input: 10, cache_write_5m: 12.5, cache_write_1h: 20, cache_read: 1, output: 50 },
  ] }));
  return f;
}
const costUsage = (i: number, cc: number, cr: number, out: number, split?: number[] | null, extra = {}) => ({ ...usage(i, cc, cr, out), ...(split ? { cache_creation: { ephemeral_5m_input_tokens: split[0], ephemeral_1h_input_tokens: split[1] } } : {}), ...extra });
const costAsst = (id: string, ts: string, model: string, u: object) => line({ type: 'assistant', timestamp: ts, message: { id, model, usage: u, content: [] } });
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-12, `${what}: ${a} vs ${b}`);

test('cost: a row priced by prompt length bills a message past its threshold at the long rates, input, reads and writes counted', () => {
  // claude-test-l: 1 / 1.25 / 2 / 0.1 / 5 up to 1000 prompt tokens, x5 past it.
  // m1 (prompt 100 + 400 written + 500 read = 1000, at the line): 100*1 + 400*1.25 + 500*0.1 + 10*5 = 700
  // m2 (prompt 1001 by its cache reads alone): 1*5 + 1000*0.5 + 10*25 = 755 -> together 1455 -> $0.001455
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    costAsst('m1', scT(0), 'claude-test-l', costUsage(100, 400, 500, 10, [400, 0])) +
    costAsst('m2', scT(1), 'claude-test-l', costUsage(1, 0, 1000, 10, [0, 0])));
  const prices = path.join(dir, 'prices.json');
  fs.writeFileSync(prices, JSON.stringify({ source: 'https://example.test/pricing', fetched: '2026-01-01', models: [
    { id: 'claude-test-l', input: 1, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1, output: 5,
      long_prompt: { over: 1000, input: 5, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5, output: 25 } },
  ] }));
  const out = run([file, '--prices', prices]);
  assert.ok(Math.abs(out.main.cost.usd - 0.001455) < 1e-12, String(out.main.cost.usd));
});

test('cost: priced once per message from the folded usage, split by cache TTL, fast mode scaled, unpriced named, seats summed', () => {
  // main m1 (claude-test-a, a dated id): three STREAMED rows of one message, output growing 10 ->
  //   200 -> 2000 while the input side repeats - folded once: in 1000, 5m write 1000, 1h write 3000,
  //   read 100000, out 2000 = 1000*1 + 1000*1.25 + 3000*2 + 100000*0.1 + 2000*5 = 28,250 -> $0.02825
  //   (a per-row sum would have billed 3000 in, 12000 written, 300000 read, 2210 out)
  // main m2 (claude-test-a[1m], fast, no split): write 1000 at the 5m rate, read 50000, out 1000,
  //   every input column x2 (fast input 2 / input 1), output at the fast 10:
  //   1000*1.25*2 + 50000*0.1*2 + 1000*10 = 22,500 -> $0.0225
  // main m3 (claude-mystery-9): unpriced, named with its message count
  // seat s1 aspnet-implementer (claude-test-b): 100*10 + 10000*1 + 100*50 = 16,000 -> $0.016
  // seat s2 evidence-gatherer (claude-test-b): 1000*50 = 50,000 -> $0.05
  // hand count: main $0.05075, seats $0.066, session $0.11675
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file,
    costAsst('m1', scT(0), 'claude-test-a-20260101', costUsage(1000, 4000, 100000, 10, [1000, 3000])) +
    costAsst('m1', scT(1), 'claude-test-a-20260101', costUsage(1000, 4000, 100000, 200, [1000, 3000])) +
    costAsst('m1', scT(2), 'claude-test-a-20260101', costUsage(1000, 4000, 100000, 2000, [1000, 3000])) +
    costAsst('m2', scT(3), 'claude-test-a[1m]', costUsage(0, 1000, 50000, 1000, null, { speed: 'fast' })) +
    costAsst('m3', scT(4), 'claude-mystery-9', costUsage(10, 0, 0, 10, [0, 0])) +
    line({ type: 'cost-state', timestamp: scT(5), totalCostUSD: 0.2, modelUsage: { 'claude-test-a': { inputTokens: 1000, outputTokens: 3000, cacheReadInputTokens: 150000, cacheCreationInputTokens: 5000 } } }));
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'agent-s1.jsonl'), costAsst('s1', scT(6), 'claude-test-b', costUsage(100, 0, 10000, 100, [0, 0])));
  fs.writeFileSync(path.join(sub, 'agent-s1.meta.json'), JSON.stringify({ agentType: 'aspnet-implementer' }));
  fs.writeFileSync(path.join(sub, 'agent-s2.jsonl'), costAsst('s2', scT(7), 'claude-test-b', costUsage(0, 0, 0, 1000, [0, 0])));
  fs.writeFileSync(path.join(sub, 'agent-s2.meta.json'), JSON.stringify({ agentType: 'evidence-gatherer' }));
  const prices = writePrices(dir);
  const out = run([file, '--prices', prices]);
  assert.strictEqual(out.main.total.output, 3010, 'the streamed rows fold to their last snapshot, never a per-row sum');
  assert.strictEqual(out.main.total.cacheRead, 150000);
  near(out.main.cost.usd, 0.05075, 'main');
  assert.deepStrictEqual(out.main.cost.unpriced, { 'claude-mystery-9': 1 });
  assert.strictEqual(out.main.cost.noSplitMsgs, 1);
  assert.strictEqual(out.main.cost.fastMsgs, 1);
  near(out.agents.find((a: { id: string }) => a.id === 's1').stats.cost.usd, 0.016, 'seat s1');
  near(out.cost.usd, 0.11675, 'session');
  near(out.cost.subagents, 0.066, 'seats');
  near(out.cost.byType['evidence-gatherer'], 0.05, 'seat type');
  const txt = execFileSync('node', [SCRIPT, file, '--prices', prices], { encoding: 'utf8' });
  assert.match(txt, /cost at list price\s+~\$0\.12 - main \$0\.05, subagents \$0\.07 over 2 seat\(s\) \(evidence-gatherer \$0\.05, aspnet-implementer \$0\.02\); cost-state billed \$0\.20; unpriced: claude-mystery-9 x1 msg - not on the pricing page \(fetched 2026-01-01\); 1 msg\(s\) with no cache-write split, billed at the 5-minute rate; 1 fast-mode msg\(s\)/);
  assert.match(txt, /tests: list price from https:\/\/example\.test\/pricing, fetched 2026-01-01/);
  assert.match(txt, /evidence-gatherer\s+1\s+1\.0k\s+0\s+1\s+\$0\.05/, 'the seat table carries a cost column');
  const md = execFileSync('node', [SCRIPT, file, '--prices', prices, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| agent type \| n \| output \| cache-read \| msgs \| cost \| wall \| top tools \|/);
  assert.match(md, /\| cost at list price \| ~\$0\.12 - main \$0\.05/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cost: a copied fork prefix is the parent\'s bill, a rollup carries a cost per session, a missing table says so', () => {
  const dir = tmp();
  const prices = writePrices(dir);
  // the parent's message (read 5000 at 0.1, out 1 at 5 = 505 -> $0.000505) is copied into the fork;
  // the fork's own message (out 100 at 5 = 500 -> $0.0005) is the fork's whole cost
  const parentRow = { type: 'assistant', timestamp: '2026-07-15T07:00:00.000Z', message: { id: 'p1', model: 'claude-test-a', usage: usage(0, 0, 5000, 1), content: [] } };
  const ownRow = { type: 'assistant', timestamp: '2026-07-15T07:10:00.000Z', message: { id: 'o1', model: 'claude-test-a', usage: usage(0, 0, 0, 100), content: [] } };
  const file = forkFixture(dir, {
    parentRows: [{ ...parentRow, sessionId: PARENT_SID, session_id: PARENT_SID }],
    ownRows: [{ ...parentRow, sessionId: OWN_SID, session_id: PARENT_SID }, { ...ownRow, sessionId: OWN_SID, session_id: OWN_SID }],
  });
  const out = run([file, '--prices', prices]);
  near(out.main.cost.usd, 0.0005, 'own');
  near(out.main.cost.prefixUsd, 0.000505, 'prefix');
  // rollup: one cost per session, the fork's own and the parent's own - the prefix is never billed twice
  const roll = run([dir, '--prices', prices]);
  const bySid = Object.fromEntries(roll.sessions.map((r: { session: string; cost: unknown }) => [r.session, r.cost]));
  near(bySid[OWN_SID], 0.0005, 'fork row');
  near(bySid[PARENT_SID], 0.000505, 'parent row');
  const rtxt = execFileSync('node', [SCRIPT, dir, '--prices', prices], { encoding: 'utf8' });
  assert.match(rtxt, /\bcost\b/);
  assert.match(rtxt, /\$0\.0005\b/);
  const none = execFileSync('node', [SCRIPT, file, '--prices', path.join(dir, 'absent.json')], { encoding: 'utf8' });
  assert.match(none, /cost at list price\s+price table unreadable/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- MCP failures: the calls a server answered with an error, per server, per session ----------

test('MCP failures: a server error counts per server across main and seats; a guard, a harness rejection and a decline do not', () => {
  // main: serena find_symbol ok | serena find_symbol ERROR (the server's own 'Error executing tool')
  //       serena get_symbols_overview ok | context7 query-docs ERROR (MCP timeout)
  //       context7 resolve-library-id: a guard denial -> REJECTED, never ran
  //       memory memory_search: an InputValidationError -> REJECTED by the harness, never ran
  //       chrome-control browser_click: the user declined -> an answer, not a failure
  // seat: serena find_symbol ERROR | firefox-control browser_navigate ok
  // hand count: 9 calls, 3 server errors (serena 2 of 4, context7 1 of 2), 2 rejected
  const dir = tmp();
  const file = path.join(dir, 'session.jsonl');
  const mcpName = (server: string, tool: string) => `mcp__plugin_${server}_${server}__${tool}`;
  navTranscript(file, [
    navCall('e1', mcpName('navigation', 'find_symbol'), { name_path: 'A' }),
    navCall('e2', mcpName('navigation', 'find_symbol'), { name_path: 'B' }),
    navCall('e3', mcpName('navigation', 'get_symbols_overview'), { relative_path: 'src/a.cs' }),
    navCall('e4', mcpName('documentation', 'query-docs'), { query: 'x' }),
    navCall('e5', mcpName('documentation', 'resolve-library-id'), { libraryName: 'y' }),
    navCall('e6', mcpName('memory', 'memory_search'), {}),
    navCall('e7', mcpName('chrome-control', 'browser_click'), { element: 'OK' }),
  ], {
    e2: { text: 'Error executing tool find_symbol: language server not running', error: true },
    e4: { text: 'MCP error -32001: Request timed out', error: true },
    e5: { text: 'Blocked: this call is gated [node "/x/hooks/guard-unapproved-dispatch.js"]', error: true },
    e6: { text: '<tool_use_error>InputValidationError: memory_search failed due to the following issue: query is required</tool_use_error>', error: true },
    e7: { text: "The user doesn't want to proceed with this tool use.", error: true },
  });
  const sub = path.join(dir, 'subagents');
  fs.mkdirSync(sub);
  navTranscript(path.join(sub, 'agent-s1.jsonl'), [
    navCall('f1', mcpName('navigation', 'find_symbol'), { name_path: 'C' }),
    navCall('f2', mcpName('firefox-control', 'browser_navigate'), { query: 'z' }),
  ], { f1: { text: 'Error executing tool find_symbol: timeout', error: true } });
  const { main, agents } = run([file]);
  assert.strictEqual(main.mcp.navigation.errors, 1);
  assert.strictEqual(main.mcp.documentation.errors, 1);
  assert.strictEqual(main.mcp.documentation.rejected, 1, 'a guard denial is a rejection, not a server failure');
  assert.strictEqual(main.mcp.memory.errors, 0);
  assert.strictEqual(main.mcp.memory.rejected, 1, 'a schema failure never reached the server');
  assert.strictEqual(main.mcp['chrome-control'].errors, 0, 'a decline is an answer');
  assert.strictEqual(agents[0].stats.mcp.navigation.errors, 1);
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /MCP failures\s+3 of 9 MCP call\(s\) returned an error: navigation 2\/4, documentation 1\/2; 2 more rejected before the server ran \(a guard or the harness\)/);
  const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
  assert.match(md, /\| navigation \| 4 \| [^|]+ \| 2 \|/, 'the MCP table counts server errors only');
  assert.match(md, /\| MCP failures \| 3 of 9 MCP call\(s\)/);
  // per session, in the rollup
  const roll = run([dir]);
  assert.deepStrictEqual(roll.sessions[0].mcp, { calls: 9, errors: 3 });
  const rtxt = execFileSync('node', [SCRIPT, dir], { encoding: 'utf8' });
  assert.match(rtxt, /mcp-err/);
  assert.match(rtxt, /\b3\/9\b/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('MCP failures: a session with no MCP call says so', () => {
  const dir = tmp();
  const file = writeFixture(dir);
  const txt = execFileSync('node', [SCRIPT, file], { encoding: 'utf8' });
  assert.match(txt, /MCP failures\s+no MCP call/);
  fs.rmSync(dir, { recursive: true, force: true });
});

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
  fs.cpSync(path.join(import.meta.dirname, 'fixtures', 'conformance', 'F1', 'violated'), dir, { recursive: true });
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
  fs.cpSync(path.join(import.meta.dirname, 'fixtures', 'conformance', 'D2', 'held'), dir, { recursive: true });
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
  fs.cpSync(path.join(import.meta.dirname, 'fixtures', 'conformance', 'N1', 'violated'), dir, { recursive: true });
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

test('rollup walk skips a collected bundle\'s data, tmp, docs, context and tool-results', () => {
  const corpus = fs.mkdtempSync(path.join(os.tmpdir(), 'au-collected-'));
  try {
    const put = (rel: string, text = line({ ts: '2026-11-01T10:00:00.000Z' })) => {
      const f = path.join(corpus, ...rel.split('/'));
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, text);
    };
    put('p/S/S.jsonl');
    put('p/S/collected.json', JSON.stringify({ collector: 1, session: 'S' }));
    for (const rel of ['data/statistics/docs-log.jsonl', 'tmp/a.jsonl', 'docs/b.jsonl', 'context/c.jsonl', 'tool-results/d.jsonl']) put(`p/S/${rel}`);
    // the same folder names with no collected.json beside them are walked as before
    put('p/plain/data/y.jsonl');
    const got = findSessionFiles(corpus).map((f) => path.relative(corpus, f).split(path.sep).join('/')).sort();
    assert.deepStrictEqual(got, ['p/S/S.jsonl', 'p/plain/data/y.jsonl']);
  } finally {
    fs.rmSync(corpus, { recursive: true, force: true });
  }
});

// ---------- a bundle the collector wrote (Task 10 of the usage-collector plan) ----------
// One fixture session with every store, collected into <root>/bundles/<sid> as the capture skill's consent shape does;
// `before(fx)` runs between the fixture and the collect.
function collectedBundle(t: TestContext, { before }: { before?: (fx: Fixture) => void } = {}) {
  const fx = makeSession({ stores: true }); t.after(fx.cleanup);
  if (before) before(fx);
  const out = path.join(fx.root, 'bundles', fx.sid);
  const r = collect(parseArgs([fx.transcript, '--out', out, '--tmp', fx.tmp]), { env: fx.env, now: fx.now });
  assert.strictEqual(r.code, 0, r.message);
  const receipt = JSON.parse(fs.readFileSync(path.join(out, 'collected.json'), 'utf8'));
  const primary = receipt.stores.filter((s: Store, i: number, all: Store[]) => all.findIndex((x: Store) => x.id === s.id) === i);
  return { fx, out, transcript: path.join(out, `${fx.sid}.jsonl`), receipt, primary };
}
const analyzeBundle = (b: ReturnType<typeof collectedBundle>, args: string[], target: string = b.transcript) =>
  execFileSync('node', [SCRIPT, target, ...args], { encoding: 'utf8', env: { ...process.env, ...b.fx.env } });
const countOf = (s: Store) => (s.rows !== undefined ? s.rows : s.files !== undefined ? s.files : '');

test('--report-md prints Evidence coverage from collected.json', (t) => {
  const b = collectedBundle(t);
  const lines = analyzeBundle(b, ['--report-md']).split('\n');
  const at = lines.indexOf('## Evidence coverage');
  assert.ok(at > lines.indexOf('## Environment'), 'after the Environment table');
  assert.ok(at < lines.indexOf('## Session vintage'), 'before the Session vintage');
  const head = lines.indexOf('| store | status | count | why |', at);
  assert.ok(head > at, 'the table head');
  const rows: string[] = [];
  for (let i = head + 2; lines[i]?.startsWith('|'); i++) rows.push(defined(lines[i]));
  assert.strictEqual(rows.length, b.primary.length, 'one row per store');
  b.primary.forEach((s: Store, i: number) => assert.ok(defined(rows[i]).startsWith(`| ${s.id} | ${s.status} | ${countOf(s)} |`), rows[i]));
  const json = JSON.parse(analyzeBundle(b, ['--json']));
  assert.strictEqual(json.evidence.rows.length, b.primary.length);
  assert.strictEqual(json.evidence.collectedAt, b.receipt.collectedAt);
  assert.deepStrictEqual(json.evidence.rows.find((r: Store) => r.id === 'tools-usage'), { id: 'tools-usage', status: b.primary.find((s: Store) => s.id === 'tools-usage').status, count: 2, why: b.primary.find((s: Store) => s.id === 'tools-usage').why || '' });
  const full = analyzeBundle(b, []);
  assert.ok(full.indexOf('EVIDENCE COVERAGE') > 0 && full.indexOf('EVIDENCE COVERAGE') < full.indexOf('\nTOKENS'), 'the full report: before TOKENS');
});

test('Evidence coverage names the files a store withheld', (t) => {
  // a plan the session wrote that binds a credential-named key: the docs row keeps its status, its why says one denied
  const b = collectedBundle(t, { before: (fx: Fixture) => fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), `# plan\n${'API_' + 'TOKEN'}=${'abcd' + '1234'}\n`) });
  assert.ok(b.receipt.stores.some((s: Store) => s.id === 'docs' && s.status === 'denied'), 'the fixture denies the plan');
  const row = JSON.parse(analyzeBundle(b, ['--json'])).evidence.rows.find((r: Store) => r.id === 'docs');
  assert.match(row.why, /1 denied/);
});

test('Evidence coverage says no collected.json sits beside the transcript, never that a native one predates the collector', () => {
  const dir = tmp();
  try {
    const file = writeFixture(dir);
    const md = execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' });
    assert.match(md, /^## Evidence coverage\n\nno collected\.json beside the transcript - stores beyond the transcript are unknown$/m);
    assert.doesNotMatch(md, /predates the collector/);
    assert.strictEqual(run([file]).evidence, null);
    fs.writeFileSync(path.join(dir, 'collected.json'), '{ not json');
    assert.match(execFileSync('node', [SCRIPT, file, '--report-md'], { encoding: 'utf8' }), /^collected\.json unreadable - stores beyond the transcript are unknown$/m);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the ledgers are read from the bundle by default and a flag wins', (t) => {
  const b = collectedBundle(t);
  const sid = b.fx.sid;
  const ledgersRow = (md: string) => md.split('\n').find((l) => l.startsWith('| Ledgers read |'));
  let md = analyzeBundle(b, ['--report-md']);
  assert.strictEqual(ledgersRow(md), `| Ledgers read | tool-usage: tool-usage-${sid}.jsonl (beside the transcript); hook-blocks: hook-blocks-${sid}.jsonl (beside the transcript) |`);
  assert.match(md, /^\| Hook ledger \| joined \(2 rows\) \|$/m);
  // the second copies gone: the bundle's data/ ledgers
  for (const n of [`tool-usage-${sid}.jsonl`, `hook-blocks-${sid}.jsonl`]) fs.rmSync(path.join(b.out, n));
  md = analyzeBundle(b, ['--report-md']);
  assert.strictEqual(ledgersRow(md), `| Ledgers read | tool-usage: data/statistics/tools-usage/${sid}.jsonl (data/); hook-blocks: data/statistics/hook-blocks/${sid}.jsonl (data/) |`);
  // a flag wins
  const other = path.join(b.fx.root, 'other.jsonl');
  fs.writeFileSync(other, line({ ts: '2026-11-01T10:30:00.000Z', session: sid, tool: 'Grep' }));
  md = analyzeBundle(b, ['--report-md', '--hook-log', other]);
  assert.strictEqual(ledgersRow(md), `| Ledgers read | tool-usage: ${other} (flag); hook-blocks: data/statistics/hook-blocks/${sid}.jsonl (data/) |`);
  assert.match(md, /^\| Hook ledger \| joined \(1 rows\) \|$/m);
  // none anywhere
  fs.rmSync(path.join(b.out, 'data'), { recursive: true, force: true });
  // AC-9 (2026-11-10): an absent tool-usage ledger says why - the instrument records only when switched on
  md = analyzeBundle(b, ['--report-md']);
  assert.strictEqual(ledgersRow(md), '| Ledgers read | tool-usage: none found (records only with ALFRED_CODE_INSTRUMENT=1, default 0); hook-blocks: none found |');
  assert.match(md, /^\| Hook ledger \| absent - identity attribution unavailable, not inferred; the tool-usage ledger records only with ALFRED_CODE_INSTRUMENT=1 \(default 0\) \|$/m);
});

test('the stamp falls back to the bundle\'s context/ copy', (t) => {
  const b = collectedBundle(t, { before: (fx: Fixture) => fx.write(path.join(fx.project, '.claude', 'alfred-code.stamp'), 'version: 9.9.9\nsha: 0123456789abcdef\ninstalled: 2026-10-30T00:00:00.000Z\n') });
  assert.ok(fs.existsSync(path.join(b.out, 'context', 'alfred-code.stamp')), 'the collector copied the stamp');
  fs.rmSync(b.fx.project, { recursive: true, force: true });   // the transcript's cwd is gone from this machine
  const md = analyzeBundle(b, ['--report-md']);
  assert.match(md, /^\| Stack install \| v9\.9\.9 \(0123456789ab\), stamped 2026-10-30T00:00:00\.000Z - installed before this session ran \|$/m);
  assert.match(md, /^\| Inventory source \| .*; stamp from the bundle's context\/ copy, read at collect time/m);
});

test('the rollup over a collected bundle\'s parent counts one session', (t) => {
  const b = collectedBundle(t);
  const got = run([path.dirname(b.out)]);
  assert.deepStrictEqual(got.sessions.map((s: { session: string }) => s.session), [b.fx.sid]);
});

test('Evidence coverage prints the store totals, and a verdict quoting them is clean', (t) => {
  const b = collectedBundle(t);
  const absent = b.primary.filter((s: Store) => s.status === 'absent').length;
  const totals = `${b.primary.length} stores, ${b.primary.length - absent} found, ${absent} absent`;
  assert.ok(analyzeBundle(b, []).includes(`collected ${b.receipt.collectedAt} - ${totals}`), 'the full report');
  const report = path.join(b.out, 'report-usage.md');
  analyzeBundle(b, ['--report-md', '--out', report]);
  const md = fs.readFileSync(report, 'utf8');
  assert.ok(md.includes(`written ${b.receipt.collectedAt}): ${totals}.`), 'the --report-md coverage line');
  const verdict = `## Verdict\n\nThe collector looked for ${b.primary.length} stores and found ${b.primary.length - absent} (Evidence coverage).\n`;
  fs.writeFileSync(report, `${md.slice(0, md.indexOf('## Waste analysis - FILL IN'))}${verdict}`);
  assert.strictEqual(cli(['--check-report', report]).status, 0, cli(['--check-report', report]).out);
});

test('--check-report is clean on a report quoting the coverage numbers', (t) => {
  // 37 tool results beside the fixture's two files: a count no other machine row prints
  const b = collectedBundle(t, { before: (fx: Fixture) => { for (let i = 0; i < 37; i++) fx.write(path.join(fx.folder, fx.sid, 'tool-results', `x${i}.txt`), 'r'); } });
  const report = path.join(b.out, 'report-usage.md');
  analyzeBundle(b, ['--report-md', '--out', report]);
  const md = fs.readFileSync(report, 'utf8');
  const folder = b.primary.find((s: Store) => s.id === 'session-folder');
  assert.strictEqual(countOf(folder), 39);
  const verdict = `## Verdict\n\nThe session folder held ${countOf(folder)} files (Evidence coverage row session-folder).\n`;
  fs.writeFileSync(report, `${md.slice(0, md.indexOf('## Waste analysis - FILL IN'))}${verdict}`);
  assert.strictEqual(cli(['--check-report', report]).status, 0);
  // the number is the coverage section's own: without the section the same line cites nothing
  const cut = md.slice(0, md.indexOf('## Evidence coverage')) + md.slice(md.indexOf('## Session vintage'), md.indexOf('## Waste analysis - FILL IN'));
  fs.writeFileSync(report, `${cut}${verdict}`);
  assert.notStrictEqual(cli(['--check-report', report]).status, 0);
});

// CI flake of 2026-11-04 (Ubuntu, 1 run in 30 here): a session id is a random UUID, and `c5e1896d-495b-4ce8-af39-...` lent the
// check a machine 39 - a number inside an id, a hash or a temp folder's name is part of a name, never a printed count.
test('--check-report reads no number out of a UUID, a hex hash or a name it is glued into', () => {
  const dir = tmp();
  const report = path.join(dir, 'report-usage.md');
  const sid = 'c5e1896d-495b-4ce8-af39-d7cff81b30e1';
  fs.writeFileSync(report, [
    `# Stack usage report - session \`${sid}\``, '',
    '## Inputs', '',
    `| Ledgers read | tool-usage-${sid}.jsonl; commit 39ab12cd; data root /tmp/collect-fx-Yk39Pc/x |`, '',
    '## Waste analysis - FILL IN', '',
    '- The session folder held 39 files.', '',
  ].join('\n'));
  const res = cli(['--check-report', report]);
  assert.strictEqual(res.status, 1, res.out);
  assert.match(res.out, /\b39\b/, 'the 39 cites no printed count');
  fs.writeFileSync(report, fs.readFileSync(report, 'utf8').replace('| Ledgers read |', '| Ledgers read | 39 files |'));
  assert.strictEqual(cli(['--check-report', report]).status, 0, 'a printed 39 still settles it');
  fs.rmSync(dir, { recursive: true, force: true });
});

// R164 (burn-down 2026-11-04): in the no-consent shape the analyzer reads <tmp>/<sid>, whose receipt says the text was
// copied, while the bundle's own collected.json says it was withheld - the report quoted the wrong one.
test('--receipt names the bundle\'s collected.json over the copy beside the transcript', (t) => {
  const b = collectedBundle(t);
  const held = path.join(b.fx.root, 'bundles-withheld', b.fx.sid);
  const r = collect(parseArgs([b.fx.transcript, '--out', held, '--tmp', b.fx.tmp, '--text', 'withhold']), { env: b.fx.env, now: b.fx.now });
  assert.strictEqual(r.code, 0, r.message);
  const heldReceipt = path.join(held, 'collected.json');
  const want = JSON.parse(fs.readFileSync(heldReceipt, 'utf8')).stores.filter((s: Store, i: number, all: Store[]) => all.findIndex((x: Store) => x.id === s.id) === i);
  assert.ok(want.some((s: Store, i: number) => s.status !== b.primary[i].status), 'the two receipts differ, so the test can tell them apart');
  const rows = JSON.parse(analyzeBundle(b, ['--json', '--receipt', heldReceipt])).evidence.rows;
  assert.deepStrictEqual(rows.map((x: Store) => [x.id, x.status]), want.map((s: Store) => [s.id, s.status]));
  const beside = JSON.parse(analyzeBundle(b, ['--json'])).evidence.rows;
  assert.deepStrictEqual(beside.map((x: Store) => [x.id, x.status]), b.primary.map((s: Store) => [s.id, s.status]), 'with no flag, the copy beside the transcript');
  const missing = path.join(b.fx.root, 'nope.json');
  assert.match(analyzeBundle(b, ['--report-md', '--receipt', missing]), /^--receipt \S*nope\.json not found - stores beyond the transcript are unknown$/m);
  const garbage = path.join(b.fx.root, 'garbage.json');
  fs.writeFileSync(garbage, '{ not json');
  assert.match(analyzeBundle(b, ['--report-md', '--receipt', garbage]), /^collected\.json unreadable - stores beyond the transcript are unknown$/m);
});

test('4c usage: the store rules join the inventory, a loader block names its rules, and a notice may name a store path', () => {
  const dir = tmp();
  const root = path.join(dir, 'proj');
  const { claude, pluginsFile } = writeInventory(root);
  const store = path.join(root, '.alfred', 'stack', 'rules');
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'store-always.md'), '---\ndescription: d\n---\n\nbody\n');
  fs.writeFileSync(path.join(store, 'store-scoped.md'), '---\npaths: ["**/*.py"]\n---\n\nbody\n');
  fs.writeFileSync(path.join(store, 'demo-conventions.md'), '---\npaths: ["**/*.go"]\n---\n\nthe native copy wins\n');
  const file = path.join(dir, 'session.jsonl');
  const block = 'Project rules, part 1 of 1 - binding instructions for this project\n\n## store-always (.alfred/stack/rules/store-always.md)\nbody\n\n'
    + '## store-always (.alfred/stack/rules/store-always.md) - continued\nmore\n\nEnd of project rules, part 1 of 1';
  fs.writeFileSync(file, [
    line({ type: 'user', timestamp: '2026-07-15T07:00:00.000Z', cwd: root, parentUuid: 'p1', origin: { kind: 'human' }, message: { content: 'go' } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:01.000Z', attachment: { type: 'hook_additional_context', hookName: 'rules-session.js', content: [block] } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:02.000Z', attachment: { type: 'hook_additional_context', hookName: 'guard-read-whole-file.js', content: ['This command touches files governed by `.alfred/stack/rules/store-scoped.md`. Read the rule.'] } }),
    line({ type: 'attachment', timestamp: '2026-07-15T07:00:03.000Z', attachment: { type: 'nested_memory', path: `${root}/.claude/rules/demo-conventions.md`, displayPath: '.claude/rules/demo-conventions.md', content: { type: 'Project', content: 'body' } } }),
  ].join(''));
  const { inventory } = run([file, '--inventory', claude, '--plugins', pluginsFile]);
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'store-always.md')).how, ['rule loader block x1'], 'one block per rule, a continued heading not counted again');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'store-scoped.md')).how, ['shell-route notice x1'], 'a notice naming a store path');
  assert.deepStrictEqual(defined(invRow(inventory.rules, 'demo-conventions.md')).how, ['attached (transcript record) x1'], 'a native load still counts');
  for (const n of ['store-scoped.md', 'demo-conventions.md']) assert.strictEqual(inventory.rules.filter((r: { name: string }) => r.name === n).length, 1, `${n} once`);
});

// --- W2 Task 2: the analyzer reads the usage scope (scripts/usage-scope.mts) ---

const SCOPE_HEAD = 1048576;

// The analyzer as a command, in `cwd` (a folder of the tree), on the tree's own config dir and HOME.
function usageCli(t: Tree, cwd: string, args: string[], after: Record<string, string> = {}) {
  const env = { ...process.env, ...t.env };
  for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_') || k === 'CLAUDE_CODE_SESSION_ID') delete env[k];
  Object.assign(env, after);
  try {
    const out = execFileSync('node', [SCRIPT, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out, err: '' };
  } catch (e) {
    if (!(e instanceof Error && 'status' in e)) throw e;
    return { code: typeof e.status === 'number' ? e.status : null, out: 'stdout' in e ? String(e.stdout || '') : '', err: 'stderr' in e ? String(e.stderr || '') : '' };
  }
}
const scopeTree = (extra = {}) => usageFx.tree({
  ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web'] } },
  'ws/api': { stamp: true, git: true, record: { parent: '..' } },
  'ws/web': { stamp: true, git: true, record: { parent: '..' } },
  ...extra,
});

test('startFolderOf: the first cwd row, head lines without one skipped', () => {
  const t = usageFx.tree({ api: { stamp: true } });
  assert.strictEqual(startFolderOf(usageFx.session(t, t('api'), 's1')), t('api'));
});

test('startFolderOf: an empty file, a missing file, one torn line and no cwd row are null, no throw', () => {
  const dir = tmp();
  const put = (name: string, text: string) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
  assert.strictEqual(startFolderOf(put('empty.jsonl', '')), null);
  assert.strictEqual(startFolderOf(path.join(dir, 'missing.jsonl')), null);
  assert.strictEqual(startFolderOf(put('torn.jsonl', '{"type":"user","cwd":"/x')), null);
  assert.strictEqual(startFolderOf(put('none.jsonl', line({ type: 'mode' }) + line({ type: 'user', message: {} }))), null);
  assert.strictEqual(startFolderOf(put('dir.jsonl.d', '')) , null);
});

test('startFolderOf: a first cwd row ending at the head bound, one byte under and one over: found, found, null', () => {
  const dir = tmp();
  const rowOf = (len: number) => {
    const bare = JSON.stringify({ type: 'user', cwd: '/w/été', pad: '' });
    const row = JSON.stringify({ type: 'user', cwd: '/w/été', pad: 'a'.repeat(len - Buffer.byteLength(bare)) });
    assert.strictEqual(Buffer.byteLength(row), len);
    return row;
  };
  const at = (len: number) => { const f = path.join(dir, `b${len}.jsonl`); fs.writeFileSync(f, rowOf(len) + '\n' + line({ type: 'mode' })); return startFolderOf(f); };
  assert.deepStrictEqual([at(SCOPE_HEAD), at(SCOPE_HEAD - 1), at(SCOPE_HEAD + 1)], ['/w/été', '/w/été', null]);
  // 3.12 #9: a row ending at one read step, one byte under and one over - and a file with no newline at all
  assert.deepStrictEqual([at(65536), at(65535), at(65537)], ['/w/été', '/w/été', '/w/été']);
  const bare = path.join(dir, 'bare.jsonl');
  fs.writeFileSync(bare, rowOf(70000));
  assert.strictEqual(startFolderOf(bare), '/w/été');
});

test('startFolderOf: a first cwd row in the first 64 KB costs no larger read, whatever follows it (3.12 #9)', (t) => {
  const dir = tmp();
  const f = path.join(dir, 'big.jsonl');
  fs.writeFileSync(f, line({ type: 'mode' }) + line({ type: 'user', cwd: '/w/a' }) + 'x'.repeat(3 * SCOPE_HEAD) + '\n');
  const real = fs.readSync;
  const asked: number[] = [];
  const spy = t.mock.method(fs, 'readSync', (fd: number, buf: NodeJS.ArrayBufferView, off: number, len: number, pos: fs.ReadPosition | null): number => { asked.push(len); return real(fd, buf, off, len, pos); });
  try { assert.strictEqual(startFolderOf(f), '/w/a'); } finally { spy.mock.restore(); }
  assert.ok(asked.length && asked.reduce((a, b) => a + b, 0) <= 65536, asked.join(','));
});

test('sessionsOf: two members sharing one folder each keep their own', () => {
  const t = usageFx.tree({
    w: { stamp: true, git: true, record: { role: 'root', children: ['web-admin', 'web/admin'] } },
    'w/web-admin': { stamp: true, git: true, record: { parent: '..' } },
    'w/web/admin': { stamp: true, git: true, record: { parent: '../..' } },
  });
  const a = usageFx.session(t, t('w/web-admin'), 's-dash');
  const b = usageFx.session(t, t('w/web/admin'), 's-slash');
  assert.strictEqual(path.dirname(a), path.dirname(b), 'one folder');
  const got = sessionsOf(usageScope(t('w'), { env: t.env }));
  const files = (rel: string) => defined(got.members.find((m) => m.rel === rel)).files;
  assert.deepStrictEqual([files('web-admin'), files('web/admin'), got.other], [[a], [b], 0]);
});

test('sessionsOf: an outsider\'s transcript in a member\'s folder counts once as other', () => {
  const t = usageFx.tree({
    w: { stamp: true, git: true, record: { role: 'root', children: ['app/old'] } },
    'w/app/old': { stamp: true, git: true, record: { parent: '../..' } },
  });
  const own = usageFx.session(t, t('w/app/old'), 's-own');
  usageFx.session(t, path.join(t('w'), 'app-old'), 's-out');
  const got = sessionsOf(usageScope(t('w'), { env: t.env }));
  assert.deepStrictEqual([defined(got.members.find((m) => m.rel === 'app/old')).files, got.other], [[own], 1]);
});

test('sessionsOf: a transcript with no cwd row is the first member\'s by rel whose folder holds it', () => {
  const t = usageFx.tree({
    w: { stamp: true, git: true, record: { role: 'root', children: ['web/admin', 'web-admin'] } },
    'w/web-admin': { stamp: true, git: true, record: { parent: '..' } },
    'w/web/admin': { stamp: true, git: true, record: { parent: '../..' } },
  });
  usageFx.session(t, t('w/web/admin'), 's-slash');
  const bare = usageFx.session(t, t('w/web-admin'), 's-none', { rows: [{ type: 'user', message: { content: 'x' } }] });
  const got = sessionsOf(usageScope(t('w'), { env: t.env }));
  assert.ok(defined(got.members.find((m) => m.rel === 'web-admin')).files.includes(bare));
  assert.ok(!defined(got.members.find((m) => m.rel === 'web/admin')).files.includes(bare));
});

test('sessionsOf: a cwd in another letter case, and one through a symlinked folder, is still the member\'s', () => {
  const t = scopeTree();
  const files = [];
  if (process.platform === 'darwin' || process.platform === 'win32') files.push(usageFx.session(t, t('ws/api'), 's-case', { cwd: t('ws/api').toUpperCase() }));
  if (process.platform !== 'win32') {
    const link = path.join(t.top, 'api-link');
    fs.symlinkSync(t('ws/api'), link);
    files.push(usageFx.session(t, t('ws/api'), 's-link', { cwd: link }));
  }
  const got = sessionsOf(usageScope(t('ws'), { env: t.env }));
  for (const f of files) assert.ok(defined(got.members.find((m) => m.rel === 'api')).files.includes(f), f);
  assert.strictEqual(got.other, 0);
});

test('--scope: the lines of a root with two children, one gone child and one outsider', () => {
  const t = scopeTree({ ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web', 'old'] } } });
  const f0 = usageFx.session(t, t('ws'), 's0');
  const f1 = usageFx.session(t, t('ws/api'), 's1');
  const f2 = usageFx.session(t, t('ws/web'), 's2');
  usageFx.session(t, t('ws'), 's-out', { cwd: path.join(t('ws'), 'elsewhere') });
  const r = usageCli(t, t('ws'), ['--scope']);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out, [
    'scope: 3 projects',
    `project: .\t${t('ws')}\t1`, `project: api\t${t('ws/api')}\t1`, `project: web\t${t('ws/web')}\t1`,
    'left-out: old\tgone',
    `session: s0\t.\t${f0}`, `session: s1\tapi\t${f1}`, `session: s2\tweb\t${f2}`,
    'other-start-folder: 1', '',
  ].join('\n'));
  const child = usageCli(t, t('ws/api'), ['--scope']);
  assert.strictEqual(child.out.split('\n')[0], 'scope: 1 projects');
  assert.strictEqual(child.out.split('\n').filter((l) => l.startsWith('project: ')).length, 1);
  assert.ok(!/^left-out: /m.test(child.out));
});

test('--scope at a root whose one child is left out: ignored, gone, naming another parent', () => {
  const cases: [TreeSpec, string][] = [
    [{ one: { stamp: true, git: true, record: { role: 'root', ignoredChildren: ['legacy'] } }, 'one/legacy': { stamp: true, git: true } }, 'left-out: legacy\tignored'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['old'] } } }, 'left-out: old\tgone'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['x'] } }, 'one/x': { stamp: true, git: true } }, 'left-out: x\tnames another parent'],
  ];
  for (const [spec, want] of cases) {
    const t = usageFx.tree(spec);
    const r = usageCli(t, t('one'), ['--scope']);
    const lines = r.out.split('\n');
    assert.deepStrictEqual([lines[0], lines.filter((l) => l.startsWith('project: ')).length, lines.filter((l) => l.startsWith('left-out: '))], ['scope: 1 projects', 1, [want]], want);
  }
});

test('--scope leaves the live session and each --exclude-session out of the counts and the session lines, naming each once (3.12 #6)', () => {
  const t = scopeTree();
  const f0 = usageFx.session(t, t('ws'), 's0');
  usageFx.session(t, t('ws'), 's-live');
  usageFx.session(t, t('ws/api'), 's-skip');
  const f1 = usageFx.session(t, t('ws/api'), 's1');
  const r = usageCli(t, t('ws'), ['--scope', '--exclude-session', 's-skip'], { CLAUDE_CODE_SESSION_ID: 's-live' });
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out, [
    'scope: 3 projects',
    `project: .\t${t('ws')}\t1`, `project: api\t${t('ws/api')}\t1`, `project: web\t${t('ws/web')}\t0`,
    `session: s0\t.\t${f0}`, `session: s1\tapi\t${f1}`,
    'excluded: s-live\t.\tCLAUDE_CODE_SESSION_ID', 'excluded: s-skip\tapi\t--exclude-session', '',
  ].join('\n'));
  // the rollup's own count per project agrees
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json', '--exclude-session', 's-skip'], { CLAUDE_CODE_SESSION_ID: 's-live' }));
  assert.deepStrictEqual(json.projects.map((p: { sessions: number }) => p.sessions), [1, 1, 0]);
});

test('--scope with a folder named: exit 1 with the usage lines, nothing on stdout', () => {
  const t = scopeTree();
  const r = usageCli(t, t('ws'), [t.config, '--scope']);
  assert.deepStrictEqual([r.code, r.out], [1, '']);
  assert.match(r.err, /^usage: analyze-usage\.js/m);
  assert.match(r.err, /--scope/);
});

test('--scope prints no row text and reads heads only', () => {
  const t = scopeTree();
  const scopeSessions: [string, string][] = [['ws', 's0'], ['ws/api', 's1']];
  for (const [rel, sid] of scopeSessions) {
    const f = usageFx.session(t, t(rel), sid, { rows: [{ type: 'user', cwd: t(rel), message: { role: 'user', content: 'W2-TEXT-MARK prompt' } }] });
    fs.appendFileSync(f, 'x'.repeat(2 * 1048576));
  }
  const r = usageCli(t, t('ws'), ['--scope']);
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!r.out.includes('W2-TEXT-MARK'));
  assert.ok(r.out.endsWith('\n') && r.out.split('\n').filter(Boolean).every((l) => /^(scope|project|left-out|session|excluded|other-start-folder|note): /.test(l)), r.out);
});

test('no path named, one project: the rollup, --json and --inventory equal the named folder\'s (a guard)', () => {
  const t = usageFx.tree({ solo: { stamp: true, git: true } });
  usageFx.session(t, t('solo'), 's1', { at: Date.parse('2026-11-01T10:00:00.000Z') });
  usageFx.session(t, t('solo'), 's2', { at: Date.parse('2026-11-01T11:00:00.000Z') });
  const folder = path.join(t.config, 'projects', usageFx.encode(t('solo')));
  for (const extra of [[], ['--json'], ['--inventory', path.join(t('solo'), '.claude')]]) {
    const bare = usageCli(t, t('solo'), extra);
    const named = usageCli(t, t('solo'), [folder, ...extra]);
    assert.strictEqual(bare.code, 0, bare.err);
    assert.strictEqual(bare.out, named.out, extra.join(' '));
  }
});

test('started in a sub-folder, the project\'s sessions are read and the note is printed', () => {
  const t = scopeTree();
  fs.mkdirSync(path.join(t('ws/api'), 'src'), { recursive: true });
  usageFx.session(t, t('ws/api'), 's-api');
  const r = usageCli(t, path.join(t('ws/api'), 'src'), []);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /s-api/);
  assert.match(r.out, /scope: started in src - the sessions read are those started at the project root/);
});

test('a named folder is read whole, whatever each transcript\'s cwd', () => {
  const t = scopeTree();
  usageFx.session(t, t('ws'), 's-own');
  usageFx.session(t, t('ws'), 's-other', { cwd: path.join(t('ws'), 'elsewhere') });
  const r = usageCli(t, t('ws'), [path.join(t.config, 'projects', usageFx.encode(t('ws')))]);
  assert.match(r.out, /s-own/);
  assert.match(r.out, /s-other/);
});

test('no transcript folder at all: exit 1 and the message of today (a guard)', () => {
  const t = usageFx.tree({ solo: { stamp: true, git: true } });
  const r = usageCli(t, t('solo'), []);
  assert.strictEqual(r.code, 1);
  assert.match(r.err, /ENOENT/);
});

// --- W2 Task 3: the split rollup and the per-project inventory ---

// The root `ws` with `api` and `web`, two sessions each at their own hour; `extra` adds tree entries.
function rollupTree(extra = {}, members = ['ws', 'ws/api', 'ws/web']) {
  const t = scopeTree(extra);
  let hour = 0;
  for (const rel of members) for (const n of [1, 2]) usageFx.session(t, t(rel), `s-${rel.replace('/', '-')}-${n}`, { at: Date.parse('2026-11-01T00:00:00.000Z') + 3600000 * ++hour });
  return t;
}
const rollupCli = (t: Tree, cwd: string, args: string[], env: Record<string, string> = {}) => {
  const r = usageCli(t, cwd, args, env);
  assert.strictEqual(r.code, 0, r.err);
  return r.out;
};
const afterTotal = (out: string) => out.slice(out.search(/^\s+TOTAL /m));
const inventoryBlocks = (out: string) => out.split(/\n(?=INVENTORY vs USE)/).slice(1);

test('rollup at a root: a project column, three SUBTOTAL rows, one TOTAL equal to their sum', () => {
  const t = rollupTree();
  const out = rollupCli(t, t('ws'), []);
  const lines = out.split('\n');
  assert.match(defined(lines[0]), /^project +session /);
  assert.match(out, /^api +s-ws-api-1 /m);
  assert.match(out, /^\. +s-ws-1 /m);
  const subs = lines.filter((l) => /^\s+SUBTOTAL /.test(l)).map((l) => l.trim().split(/\s+/)[1]);
  assert.deepStrictEqual(subs, ['.', 'api', 'web']);
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
  assert.ok(at(/^\s+SUBTOTAL web/) < at(/^\s+TOTAL /) && at(/^\s+SUBTOTAL \./) > at(/s-ws-web-1/));
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json']));
  const sum = (k: string) => json.projects.reduce((n: number, p: { total: Record<string, number> }) => n + defined(p.total[k]), 0);
  assert.deepStrictEqual([sum('output'), sum('msgs')], [json.total.output, json.total.msgs]);
  assert.ok(Math.abs(json.projects.reduce((n: number, p: { cost?: number }) => n + (p.cost || 0), 0) - (json.cost || 0)) < 1e-9);
});

test('rollup at a root: a left out line naming a gone child and an ignored project', () => {
  const t = rollupTree({ ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web', 'old'], ignoredChildren: ['legacy'] } }, 'ws/legacy': { stamp: true, git: true } });
  assert.match(afterTotal(rollupCli(t, t('ws'), [])), /^left out: old \(gone\), legacy \(ignored\)$/m);
});

test('rollup at a root: a member with no transcript folder has a SUBTOTAL row of zero and no left out entry', () => {
  const t = rollupTree({}, ['ws', 'ws/api']);
  const out = rollupCli(t, t('ws'), []);
  const web = out.split('\n').find((l) => /^\s+SUBTOTAL web /.test(l));
  assert.ok(web, out);
  assert.strictEqual(web.trim().split(/\s+/)[2], '0');
  assert.ok(!/^left out:/m.test(out));
});

test('rollup at a root whose one child is left out: today\'s shape, then left out: <rel> (<why>)', () => {
  const cases: [TreeSpec, string][] = [
    [{ one: { stamp: true, git: true, record: { role: 'root', ignoredChildren: ['legacy'] } }, 'one/legacy': { stamp: true, git: true } }, 'legacy (ignored)'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['old'] } } }, 'old (gone)'],
    [{ one: { stamp: true, git: true, record: { role: 'root', children: ['x'] } }, 'one/x': { stamp: true, git: true } }, 'x (names another parent)'],
  ];
  for (const [spec, want] of cases) {
    const t = usageFx.tree(spec);
    usageFx.session(t, t('one'), 's-one');
    const out = rollupCli(t, t('one'), []);
    assert.match(defined(out.split('\n')[0]), /^ {2}session /, want);
    assert.ok(!/SUBTOTAL/.test(out), want);
    assert.ok(afterTotal(out).split('\n').includes(`left out: ${want}`), out);
    const json = JSON.parse(rollupCli(t, t('one'), ['--json']));
    assert.deepStrictEqual([json.leftOut.length, 'projects' in json], [1, false], want);
  }
});

test('--json at a root: project on each session, projects of three, leftOut, and the counts per rel equal --scope\'s', () => {
  const t = rollupTree();
  usageFx.session(t, t('ws/api'), 's-ws-api-3');
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json']));
  assert.ok(json.sessions.every((s: { project?: unknown }) => typeof s.project === 'string'));
  assert.deepStrictEqual(json.projects.map((p: { rel: string }) => p.rel), ['.', 'api', 'web']);
  assert.deepStrictEqual([json.leftOut, json.otherStartFolder, json.inventory], [[], 0, null]);
  const scoped = Object.fromEntries(rollupCli(t, t('ws'), ['--scope']).split('\n').filter((l) => l.startsWith('project: ')).map((l) => [l.slice(9).split('\t')[0], Number(l.split('\t')[2])]));
  assert.deepStrictEqual(Object.fromEntries(json.projects.map((p: { rel: string; sessions: number }) => [p.rel, p.sessions])), scoped);
  assert.deepStrictEqual(scoped, { '.': 2, api: 3, web: 2 });
});

test('rollup inside a child, and in a standalone project: no project column, no SUBTOTAL, its own sessions alone', () => {
  const t = rollupTree({ solo: { stamp: true, git: true } });
  usageFx.session(t, t('solo'), 's-solo');
  const ownSessions: [string, string, string][] = [['ws/api', 's-ws-api-1', 's-ws-1'], ['solo', 's-solo', 's-ws-api-1']];
  for (const [rel, own, not] of ownSessions) {
    const out = rollupCli(t, t(rel), []);
    assert.match(defined(out.split('\n')[0]), /^ {2}session /, rel);
    assert.ok(out.includes(own) && !out.includes(not) && !/SUBTOTAL/.test(out), rel);
  }
});

test('rollup at a root: the live session and --exclude-session are left out in every member', () => {
  const t = rollupTree();
  const out = rollupCli(t, t('ws'), ['--exclude-session', 's-ws-web-2'], { CLAUDE_CODE_SESSION_ID: 's-ws-api-1' });
  assert.ok(!/^\S+ +s-ws-api-1 /m.test(out) && !/^\S+ +s-ws-web-2 /m.test(out), out);
  assert.match(out, /^excluded 2 sessions: /m);
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json', '--exclude-session', 's-ws-web-2'], { CLAUDE_CODE_SESSION_ID: 's-ws-api-1' }));
  assert.deepStrictEqual(json.projects.map((p: { sessions: number }) => p.sessions), [2, 1, 1]);
});

const putSkill = (dir: string, name: string) => {
  fs.mkdirSync(path.join(dir, '.claude', 'skills', name), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: Use when testing.\n---\nbody\n`);
};

test('inventory at a root: three blocks, each first line carrying its rel; a skill only api holds is in api\'s block alone', () => {
  const t = rollupTree();
  putSkill(t('ws/api'), 'api-only');
  putSkill(t('ws'), 'root-own');
  const blocks = inventoryBlocks(rollupCli(t, t('ws'), []));
  assert.deepStrictEqual(blocks.map((b: string) => defined(b.split('\n')[0]).slice(0, 'INVENTORY vs USE [api]'.length).replace(/ \(.*$/, '')), ['INVENTORY vs USE [.]', 'INVENTORY vs USE [api]', 'INVENTORY vs USE [web]']);
  assert.ok(defined(blocks[1]).includes('api-only') && !defined(blocks[0]).includes('api-only') && !defined(blocks[2]).includes('api-only'));
  // status cuts from the first `INVENTORY vs USE` line to the end: every block opens on one.
  assert.strictEqual(blocks.length, 3);
});

test('inventory at a root: a member with no session still gets its block, every name it installed unused (3.12 #5)', () => {
  const t = rollupTree({}, ['ws', 'ws/api']);
  putSkill(t('ws/web'), 'web-only');
  const out = rollupCli(t, t('ws'), []);
  const blocks = inventoryBlocks(out);
  assert.strictEqual(blocks.length, 3, out);
  assert.match(defined(defined(blocks[2]).split('\n')[0]), /^INVENTORY vs USE \[web\] \(what the install HAS - no session of this project in the run, so nothing was touched\)$/);
  assert.match(defined(blocks[2]), /^ {2}SKILLS - used 0 of 1 installed$/m);
  assert.match(defined(blocks[2]), /^ {4}unused \(1\): web-only$/m);
  assert.ok(!defined(blocks[0]).includes('web-only') && !defined(blocks[1]).includes('web-only'));
  const json = JSON.parse(rollupCli(t, t('ws'), ['--json']));
  const web = json.projects.find((p: { rel: string }) => p.rel === 'web');
  assert.deepStrictEqual([web.sessions, web.inventory.source.sessions, web.inventory.skills.map((s: { name: string; used: unknown }) => [s.name, s.used])], [0, 0, [['web-only', 'no']]]);
});

test('inventory, one project: the block\'s first line is today\'s', () => {
  const t = rollupTree();
  putSkill(t('ws/api'), 'api-only');
  const blocks = inventoryBlocks(rollupCli(t, t('ws/api'), []));
  assert.strictEqual(blocks.length, 1);
  assert.match(defined(defined(blocks[0]).split('\n')[0]), /^INVENTORY vs USE \(what the install HAS/);
});

test('--inventory <dir> at a root names the start project\'s set alone', () => {
  const t = rollupTree();
  putSkill(t('ws/api'), 'api-only');
  const blocks = inventoryBlocks(rollupCli(t, t('ws'), ['--inventory', path.join(t('ws/api'), '.claude')]));
  assert.ok(defined(blocks[0]).includes('api-only') && defined(blocks[1]).includes('api-only') && !defined(blocks[2]).includes('api-only'), blocks.join('\n----\n'));
});

test('chain rules: a joined child\'s rules layer holds a rule only its root\'s store holds, not one it ignores; a standalone project\'s is unchanged', () => {
  const t = rollupTree({
    'ws/api': { stamp: true, git: true, record: { parent: '..', ignore: { rule: ['root-ignored'] } } },
    solo: { stamp: true, git: true },
  });
  const store = path.join(t('ws'), '.alfred', 'stack', 'rules');
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'root-only.md'), '# root only\n');
  fs.writeFileSync(path.join(store, 'root-ignored.md'), '# ignored\n');
  fs.writeFileSync(path.join(store, 'root-scoped.md'), '---\npaths:\n  - "src/**"\n---\n# scoped\n');
  const rules = (rel: string) => JSON.parse(rollupCli(t, t(rel), ['--json'])).inventory.rules.map((r: { name: string }) => r.name);
  const api = rules('ws/api');
  assert.ok(api.includes('root-only.md') && api.includes('root-scoped.md') && !api.includes('root-ignored.md'), api.join(','));
  fs.mkdirSync(path.join(t('solo'), '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(t('solo'), '.claude', 'rules', 'own.md'), '# own\n');
  usageFx.session(t, t('solo'), 's-solo');
  assert.deepStrictEqual(rules('solo'), ['own.md']);
});

// --- W2 Task 4: the advisory per project ---

// The root `ws` with `api` and `web`; `claims[rel]` unexcused unrun done claims in one session of that member, its
// ledger in the member's own statistics/hook-blocks.
function adviceTree(claims: Record<string, number>, extra: TreeSpec = {}) {
  const t = scopeTree(extra);
  for (const [rel, n] of Object.entries(claims)) {
    const sid = `adv-${rel.replace('/', '-')}`;
    usageFx.session(t, t(rel), sid);
    const blocks = path.join(t(rel), '.alfred', 'statistics', 'hook-blocks');
    fs.mkdirSync(blocks, { recursive: true });
    fs.writeFileSync(path.join(blocks, `${sid}.jsonl`), Array.from({ length: n }, () => doneRow({})).join(''));
  }
  return t;
}
const advice = (t: Tree, rel: string, extra: string[] = []) => {
  const r = usageCli(t, t(rel), ['--turn-check-advice', '.', ...extra], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' });
  assert.strictEqual(r.code, 0, r.err);
  return r.out;
};
const adviseRe = (n: number) => new RegExp(`turn-check: advise - ${n} done claims over an edit`);

test('advice started in a sub-folder of the root reads the root\'s own ledgers, as at the root (review #1)', () => {
  const t = adviceTree({ ws: 4 });
  fs.mkdirSync(path.join(t('ws'), 'src'), { recursive: true });
  const r = usageCli(t, path.join(t('ws'), 'src'), ['--turn-check-advice', '.'], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' });
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /^\.: turn-check: advise - 4 done claims over an edit/m);
});

test('advice at a root: a member at the threshold prints its row prefixed with its rel, one under it prints nothing', () => {
  const t = adviceTree({ ws: 4, 'ws/api': 3, 'ws/web': 2 });
  const lines = advice(t, 'ws').trim().split('\n');
  assert.strictEqual(lines.length, 2, lines.join('\n'));
  assert.ok(defined(lines[0]).startsWith('.: ') && adviseRe(4).test(defined(lines[0])), lines[0]);
  assert.ok(defined(lines[1]).startsWith('api: ') && adviseRe(3).test(defined(lines[1])), lines[1]);
  const json = JSON.parse(advice(t, 'ws', ['--json']));
  assert.deepStrictEqual(json.map((a: { project: unknown; unchecked: unknown; advise: unknown }) => [a.project, a.unchecked, a.advise]), [['.', 4, true], ['api', 3, true], ['web', 2, false]]);
});

test('advice reads the switch per project: a child\'s own .variables, and a 1 read from the root\'s', () => {
  const t = adviceTree({ ws: 3, 'ws/api': 3 }, { 'ws/api': { stamp: true, git: true, record: { parent: '..' }, vars: 'ALFRED_CODE_TURN_CHECK=1\n' } });
  const lines = advice(t, 'ws').trim().split('\n');
  assert.deepStrictEqual(lines.map((l) => l.split(':')[0]), ['.']);
  const both = adviceTree({ ws: 3, 'ws/api': 3 }, { ws: { stamp: true, git: true, record: { role: 'root', children: ['api', 'web'] }, vars: 'ALFRED_CODE_TURN_CHECK=1\n' } });
  assert.strictEqual(advice(both, 'ws'), '');
});

test('advice in a child and in a standalone project: one unprefixed row, --json today\'s object (a guard)', () => {
  const t = adviceTree({ ws: 4, 'ws/api': 3 }, { solo: { stamp: true, git: true } });
  for (const rel of ['ws/api']) {
    const out = advice(t, rel);
    assert.match(out, /^turn-check: advise - 3 done claims/);
    assert.strictEqual(out.trim().split('\n').length, 1);
    const json = JSON.parse(advice(t, rel, ['--json']));
    assert.ok(!Array.isArray(json) && json.advise === true && !('project' in json));
  }
  const solo = adviceTree({ solo: 3 }, { solo: { stamp: true, git: true } });
  assert.match(advice(solo, 'solo'), /^turn-check: advise - 3 done claims/);
});

test('advice at a root: a member reads its own docs root, never the start session\'s launch DOCS_PATH (3.12 #4)', () => {
  const t = scopeTree();
  usageFx.session(t, t('ws/api'), 'adv-api');
  putLedger(path.join(t('ws/api'), 'notes', 'hook-blocks'), 'adv-api', [doneRow({}), doneRow({}), doneRow({})]);
  const r = usageCli(t, t('ws'), ['--turn-check-advice', '.'], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '', ALFRED_CODE_DOCS_PATH: 'notes' });
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!/^api: /m.test(r.out), r.out);
  fs.writeFileSync(path.join(t('ws/api'), '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'notes' } }));
  assert.match(usageCli(t, t('ws'), ['--turn-check-advice', '.'], { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' }).out, /^api: turn-check: advise - 3 done claims/m);
});

test('advice: a member with no transcript folder gives no row and no throw', () => {
  const t = adviceTree({ ws: 3 });
  assert.deepStrictEqual(advice(t, 'ws').trim().split('\n').map((l) => l.split(':')[0]), ['.']);
});

// --- W2 Task 6b: the probe lines per project and the seat file's root ---

// A session started in `rel` whose one Bash run `r-<sid>` went red; `cwd: false` drops every cwd field.
function redSession(t: Tree, rel: string, sid: string, { cwd = true }: { cwd?: boolean } = {}) {
  const at = '2026-11-01T10:00:00.000Z';
  const c = cwd ? { cwd: t(rel) } : {};
  return usageFx.session(t, t(rel), sid, { rows: [
    { type: 'user', timestamp: at, ...c, sessionId: sid, message: { role: 'user', content: 'go' } },
    { type: 'assistant', timestamp: at, ...c, sessionId: sid, message: { id: `m-${sid}`, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'tool_use', id: `r-${sid}`, name: 'Bash', input: { command: 'npm test' } }] } },
    { type: 'user', timestamp: at, ...c, sessionId: sid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `r-${sid}`, content: 'Exit code 1', is_error: true }] } },
  ] });
}
const putSeat = (dir: string, preload: boolean) => {
  fs.mkdirSync(path.join(dir, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'agents', 'fixer.md'), `---\nname: fixer\ndescription: x\n${preload ? 'skills:\n  - habits-root-cause\n' : ''}---\nbody\n`);
};
const putFolderSeat = (dir: string, preload: boolean) => {
  fs.mkdirSync(path.join(dir, '.claude', 'agents', 'fixer'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'agents', 'fixer', 'fixer.md'), `---\nname: fixer\ndescription: x\n${preload ? 'skills:\n  - habits-root-cause\n' : ''}---\nbody\n`);
};
const putLedger = (dir: string, sid: string, rows: string[]) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${sid}.jsonl`), rows.join('')); };
const statsOf = (root: string) => path.join(root, '.alfred', 'statistics', 'hook-blocks');

test('seat file: a child\'s session read from the root is scored against the child\'s own seat file', () => {
  const t = scopeTree();
  putSeat(t('ws/api'), true);
  const f = redSession(t, 'ws/api', 's-red');
  const blocks = path.join(t.home, 'blocks');
  putLedger(blocks, 's-red', [redRow('r-s-red', { agent_type: 'fixer' })]);
  const json = JSON.parse(rollupCli(t, t('ws'), [f, '--hook-blocks', blocks, '--json']));
  assert.strictEqual(json.hookBlocks.rootCause.preloaded, 1, JSON.stringify(json.hookBlocks.rootCause));
});

test('seat file: a seat held as a folder <name>/<name>.md is read for its preloads', () => {
  const t = scopeTree();
  putFolderSeat(t('ws/api'), true);
  const f = redSession(t, 'ws/api', 's-folder');
  const blocks = path.join(t.home, 'blocks');
  putLedger(blocks, 's-folder', [redRow('r-s-folder', { agent_type: 'fixer' })]);
  const json = JSON.parse(rollupCli(t, t('ws'), [f, '--hook-blocks', blocks, '--json']));
  assert.strictEqual(json.hookBlocks.rootCause.preloaded, 1, JSON.stringify(json.hookBlocks.rootCause));
});

test('seat file: two projects holding one seat name each read their own', () => {
  const t = scopeTree();
  putSeat(t('ws'), false);
  putSeat(t('ws/api'), true);
  redSession(t, 'ws', 's-root');
  redSession(t, 'ws/api', 's-api');
  putLedger(statsOf(t('ws')), 's-root', [redRow('r-s-root', { agent_type: 'fixer' })]);
  putLedger(statsOf(t('ws/api')), 's-api', [redRow('r-s-api', { agent_type: 'fixer' })]);
  const out = rollupCli(t, t('ws'), ['--hook-blocks', statsOf(t('ws'))]);
  assert.match(out, /^api: ROOT CAUSE \(probe\): 1 red streak\(s\) - 0 loaded before the fix, 0 already in context, 1 preloaded by the seat/m);
  assert.match(out, /^\.: ROOT CAUSE \(probe\): 1 red streak\(s\) - 0 loaded before the fix, 0 already in context, 0 preloaded by the seat/m);
});

test('seat file: a transcript with no cwd row reads the run\'s own folder (a guard)', () => {
  const t = scopeTree();
  putSeat(t('ws/api'), true);
  const f = redSession(t, 'ws/api', 's-bare', { cwd: false });
  const blocks = path.join(t.home, 'blocks');
  putLedger(blocks, 's-bare', [redRow('r-s-bare', { agent_type: 'fixer' })]);
  assert.strictEqual(JSON.parse(rollupCli(t, t('ws/api'), [f, '--hook-blocks', blocks, '--json'])).hookBlocks.rootCause.preloaded, 1);
});

test('--hook-blocks at a root: each member\'s probe lines carry its rel and come from its own ledger folder, then the totals equal to their sum', () => {
  const t = rollupTree();
  putLedger(statsOf(t('ws')), 's-ws-1', [doneRow({}), doneRow({}), doneRow({})]);
  putLedger(statsOf(t('ws/api')), 's-ws-api-1', [doneRow({}), doneRow({})]);
  const out = rollupCli(t, t('ws'), ['--hook-blocks', statsOf(t('ws'))]);
  assert.match(out, /^\.: DONE GATE \(probe\): 3 done claim\(s\)/m);
  assert.match(out, /^api: DONE GATE \(probe\): 2 done claim\(s\)/m);
  assert.match(out, /^DONE GATE \(probe\): 5 done claim\(s\)/m);
  assert.ok(!/^web: /m.test(out) && !/^probe lines: read from/m.test(out), out);
});

test('--hook-blocks at a root: a member\'s session with no ledger in either of its folders adds nothing, and the flag\'s folder is not read for it', () => {
  const t = rollupTree();
  putLedger(statsOf(t('ws')), 's-ws-1', [doneRow({})]);
  putLedger(statsOf(t('ws')), 's-ws-api-1', [doneRow({}), doneRow({})]);
  const out = rollupCli(t, t('ws'), ['--hook-blocks', statsOf(t('ws'))]);
  assert.ok(!/^api: /m.test(out), out);
  assert.match(out, /^DONE GATE \(probe\): 1 done claim\(s\)/m);
});

test('--hook-blocks at a root: a member\'s ledger still in its pre-2.8.0 docs folder is read', () => {
  const t = rollupTree();
  putLedger(path.join(t('ws/api'), '.alfred', 'docs', 'hook-blocks'), 's-ws-api-2', [doneRow({}), doneRow({})]);
  assert.match(rollupCli(t, t('ws'), ['--hook-blocks', statsOf(t('ws'))]), /^api: DONE GATE \(probe\): 2 done claim\(s\)/m);
});

test('--hook-blocks at a root: a member\'s pre-2.8.0 ledger under the docs root its own settings name is read, local first (3.12 #4)', () => {
  const env = (p: string) => JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: p } });
  const t = rollupTree({ 'ws/api': { stamp: true, git: true, record: { parent: '..' }, settings: env('notes') } });
  putLedger(path.join(t('ws/api'), 'notes', 'hook-blocks'), 's-ws-api-2', [doneRow({}), doneRow({})]);
  assert.match(rollupCli(t, t('ws'), ['--hook-blocks', statsOf(t('ws'))]), /^api: DONE GATE \(probe\): 2 done claim\(s\)/m);
  const l = rollupTree({ 'ws/api': { stamp: true, git: true, record: { parent: '..' }, settings: env('notes'), local: env('mine') } });
  putLedger(path.join(l('ws/api'), 'mine', 'hook-blocks'), 's-ws-api-2', [doneRow({}), doneRow({}), doneRow({})]);
  putLedger(path.join(l('ws/api'), 'notes', 'hook-blocks'), 's-ws-api-2', [doneRow({})]);
  assert.match(rollupCli(l, l('ws'), ['--hook-blocks', statsOf(l('ws'))]), /^api: DONE GATE \(probe\): 3 done claim\(s\)/m);
});

test('--hook-blocks at a root: the start session\'s own DOCS_PATH names no member\'s docs root (a guard)', () => {
  const t = rollupTree();
  putLedger(path.join(t('ws/api'), 'notes', 'hook-blocks'), 's-ws-api-2', [doneRow({}), doneRow({})]);
  assert.ok(!/^api: /m.test(rollupCli(t, t('ws'), ['--hook-blocks', statsOf(t('ws'))], { ALFRED_CODE_DOCS_PATH: 'notes' })));
});

test('--hook-blocks, one project and a named folder: the probe lines of today (a guard)', () => {
  const t = rollupTree();
  putLedger(statsOf(t('ws/api')), 's-ws-api-1', [doneRow({}), doneRow({})]);
  const bare = rollupCli(t, t('ws/api'), ['--hook-blocks', statsOf(t('ws/api'))]);
  const named = rollupCli(t, t('ws/api'), [path.join(t.config, 'projects', usageFx.encode(t('ws/api'))), '--hook-blocks', statsOf(t('ws/api'))]);
  assert.strictEqual(bare, named);
  assert.match(bare, /\n\nDONE GATE \(probe\): 2 done claim\(s\)/);
  assert.ok(!/^(\.|api): /m.test(bare));
});

// Guard prompt classes, T8: a block row carries `decision` ('ask' | 'deny' | 'park') and `run`; rows from before
// carry neither and are `unknown`, never a deny. One line per run, after the per-hook table.
function perRunFixture() {
  const dir = tmp();
  const file = writeFixture(dir);
  const blocks = path.join(dir, 'hook-blocks');
  fs.mkdirSync(blocks);
  const row = (extra: object) => line({ ts: '2026-07-15T07:00:00.000Z', hook: 'guard-cross-project-write.js', event: 'PreToolUse', tool: 'Write', reason: 'outside the project', ...extra });
  fs.writeFileSync(path.join(blocks, 'session.jsonl'),
    row({ decision: 'ask', cls: 'critical', run: 'R1' }) + row({ decision: 'ask', cls: 'critical', run: 'R1' }) +
    row({ decision: 'park', cls: 'routine', run: 'R1' }) + row({ decision: 'deny', cls: 'route', run: 'R1' }) +
    row({ decision: 'park', cls: 'routine', run: 'R2' }) +
    row({}) + row({}));
  return { dir, file, blocks };
}

test('hook-blocks per run: a run id named like an Object member is its own run, not the prototype\'s', () => {
  const { dir, file, blocks } = perRunFixture();
  try {
    const row = (extra: object) => line({ ts: '2026-07-15T07:00:00.000Z', hook: 'guard-cross-project-write.js', event: 'PreToolUse', tool: 'Write', reason: 'x', ...extra });
    fs.writeFileSync(path.join(blocks, 'session.jsonl'), row({ decision: 'park', run: 'constructor' }) + row({ decision: 'deny', run: '__proto__' }) + row({ decision: 'ask', run: 'toString' }));
    const { hookBlocks } = run([file, '--hook-blocks', blocks]);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(hookBlocks.byRun)), {
      constructor: { ask: 0, park: 1, deny: 0, unknown: 0 },
      ['__proto__']: { ask: 0, park: 0, deny: 1, unknown: 0 },
      toString: { ask: 1, park: 0, deny: 0, unknown: 0 },
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('hook-blocks per run: prompts, parked acts and denies are tallied per run; rows with no decision are unknown', () => {
  const { dir, file, blocks } = perRunFixture();
  try {
    const { hookBlocks } = run([file, '--hook-blocks', blocks]);
    assert.deepStrictEqual(hookBlocks.byRun, {
      R1: { ask: 2, park: 1, deny: 1, unknown: 0 },
      R2: { ask: 0, park: 1, deny: 0, unknown: 0 },
      'session:session': { ask: 0, park: 0, deny: 0, unknown: 2 },
    });
    const out = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
    assert.match(out, /^ {2}R1: 2 prompt\(s\), 1 parked, 1 denied$/m);
    assert.match(out, /^ {2}R2: 0 prompt\(s\), 1 parked, 0 denied$/m);
    assert.match(out, /^ {2}session:session: 0 prompt\(s\), 0 parked, 0 denied, 2 unknown$/m);
    const md = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks, '--report-md'], { encoding: 'utf8' });
    assert.match(md, /^- `R1`: 2 prompt\(s\), 1 parked, 1 denied$/m);
    assert.match(md, /^- `R2`: 0 prompt\(s\), 1 parked, 0 denied$/m);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('hook-blocks per run: a ledger from before the fields prints no per-run line', () => {
  const dir = tmp();
  try {
    const file = writeFixture(dir);
    const blocks = path.join(dir, 'hook-blocks');
    fs.mkdirSync(blocks);
    fs.writeFileSync(path.join(blocks, 'session.jsonl'), line({ ts: '2026-07-15T07:00:00.000Z', hook: 'guard-read-whole-file.js', event: 'PreToolUse', tool: 'Read', reason: 'whole-file Read of Big.cs' }));
    const out = execFileSync('node', [SCRIPT, file, '--hook-blocks', blocks], { encoding: 'utf8' });
    assert.ok(!/prompt\(s\)/.test(out), 'an old ledger keeps its old output');
    assert.ok(!/unknown/.test(out.split('HOOK BLOCKS')[1] || ''));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
