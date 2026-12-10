// analyze-usage-seats.test.mts - the seat file of a child session and the hook-block lines at a root, and per run.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { test } from 'node:test';
import type { Tree } from './usage-fixture.mts';
import * as usageFx from './usage-fixture.mts';
import { SCRIPT, doneRow, line, putLedger, redRow, rollupCli, rollupTree, run, scopeTree, tmp, writeFixture } from './analyze-usage-shared-fixture.mts';

// The analyzer reads these keys from its environment, so a runner's own value would move the numbers the tests pin.
const ANALYZER_ENV_KEYS = ['CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE'];
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_') || ANALYZER_ENV_KEYS.includes(key)) delete process.env[key];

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
