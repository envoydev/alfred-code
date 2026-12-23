// tests/guard-ledger-fields.test.mts - the fields every guard block row carries (guard prompt classes, 2026-12-03, Task 6): the
// decision (ask, deny or park), the class and the run, so a count of prompts per run reads the ledger. One blocking payload per
// writer group, each spawned in a throwaway project; each asserts EXACTLY ONE row for the block, with the three fields.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { repo } from './docs-fixture.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { markerName } from '../scripts/run-dir-gate/marker.mts';
import { realLong } from '../scripts/test-paths.mts';

const SUITE = isolateHookSuite({ ownTmp: true });
if (SUITE.tmp === null) throw new Error('isolateHookSuite({ ownTmp: true }) returned no temp dir');
const SUITE_TMP = SUITE.tmp;

interface LedgerRow
{
  mode?: string;
  decision?: string;
  cls?: string;
  run?: string;
  reason?: string;
  hook?: string;
  kind?: string;
  tool_use_id?: string;
  detail?: { branch?: string; file?: string };
}

const ROOT = path.join(import.meta.dirname, '..');
const HOOKS = path.join(ROOT, 'stack', 'hooks');
const PLUGIN_HOOKS = path.join(ROOT, 'setup-plugin', 'hooks');
const DECISIONS = ['ask', 'deny', 'park'];
const CLASSES = ['route', 'critical', 'routine'];
const LEDGER_PARTS = ['.alfred', 'statistics', 'hook-blocks'];
let counter = 0;
const session = (): string => `ledger-fields-${process.pid}-${++counter}`;

// A throwaway project the stack counts as set up (an install record), with its own account dir.
function project(files: Record<string, string> = {}): string {
  const root = realLong(fs.mkdtempSync(path.join(SUITE_TMP, 'proj-')));
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'version: 3.14.2\n');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const envOf = (root: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...process.env, CLAUDE_PROJECT_DIR: root, CLAUDE_CONFIG_DIR: path.join(root, 'acct'), HOME: root, ...extra });
const spawnHook = (file: string, root: string, payload: object, extra: Record<string, string> = {}): SpawnSyncReturns<string> => spawnSync(process.execPath, [file], { cwd: root, input: JSON.stringify({ cwd: root, ...payload }), encoding: 'utf8', env: envOf(root, extra) });
const rowsOf = (root: string, sessionId: string): LedgerRow[] => {
  try { return fs.readFileSync(path.join(root, ...LEDGER_PARTS, `${sessionId}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)); }
  catch { return []; }
};
const pre = (tool: string, input: unknown, sessionId: string, extra: Record<string, unknown> = {}) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, session_id: sessionId, ...extra });

// The block's one row: its decision, its class and the run it belongs to.
function oneRowWithFields(all: LedgerRow[], cls: string, what: string): LedgerRow {
  // A dispatcher run past 1,000 ms adds its own 'slow' probe row by design (a cold start on a slow machine, 2026-12-07 Windows gate).
  const rows = all.filter((row) => row.kind !== 'slow');
  assert.strictEqual(rows.length, 1, `${what}: exactly one row per block, got ${JSON.stringify(rows.map((row) => [row.mode, row.decision, row.reason && row.reason.slice(0, 40)]))}`);
  const [row] = rows;
  assert.ok(row !== undefined);
  assert.ok(DECISIONS.includes(String(row.decision)), `${what}: decision ${row.decision}`);
  assert.ok(CLASSES.includes(String(row.cls)), `${what}: cls ${row.cls}`);
  assert.strictEqual(row.cls, cls, `${what}: class`);
  assert.ok(typeof row.run === 'string' && row.run.length > 0, `${what}: run ${row.run}`);
  return row;
}

test('catastrophic-rm: the row of a recursive delete of the home dir carries ask, critical and the run', () => {
  const root = project();
  const id = session();
  spawnHook(path.join(HOOKS, 'guard-catastrophic-rm.js'), root, pre('Bash', { command: 'rm -rf ~' }, id));
  const row = oneRowWithFields(rowsOf(root, id), 'critical', 'rm');
  assert.strictEqual(row.decision, 'ask');
  assert.strictEqual(row.run, `session:${id}`, 'no run marker: the session names the run');
});

test('catastrophic-rm: the run is the run marker\'s at: value where a marker stands', () => {
  const root = project();
  const id = session();
  const sessions = path.join(root, '.alfred', 'state', 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, `AUTO-RUN-${id}`), 'skill: alfred-code:solve-task\nprompt: 0123456789ab\nat: 2026-12-03T10:00:00.000Z\n');
  spawnHook(path.join(HOOKS, 'guard-catastrophic-rm.js'), root, pre('Bash', { command: 'rm -rf ~' }, id));
  assert.strictEqual(oneRowWithFields(rowsOf(root, id), 'critical', 'rm under a marker').run, '2026-12-03T10:00:00.000Z');
});

test('secret-value: a credential Read writes ONE row - a route deny - never an ask row beside the wrapper\'s', () => {
  const root = project({ 'config/creds.json': JSON.stringify({ apiToken: 'kq9ZtW3vLm8RxP2sNb4HcJd6' }) });
  const id = session();
  const call = pre('Read', { file_path: path.join(root, 'config', 'creds.json') }, id, { tool_use_id: 'toolu_one' });
  const r = spawnHook(path.join(HOOKS, 'guard-secret-value.js'), root, call);
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
  const row = oneRowWithFields(rowsOf(root, id), 'route', 'credential Read');
  assert.strictEqual(row.decision, 'deny');
  assert.strictEqual(row.mode, undefined, 'a block row, not a measurement row');
  assert.strictEqual(row.detail?.branch, 'read');
  assert.strictEqual(row.detail?.file, 'creds.json');
  assert.strictEqual(row.tool_use_id, 'toolu_one');
});

test('secret-value at guard level high: the Read is asked, and the ONE row says ask and carries the call id', () => {
  const root = project({ 'config/creds.json': JSON.stringify({ apiToken: 'kq9ZtW3vLm8RxP2sNb4HcJd6' }) });
  const id = session();
  const call = pre('Read', { file_path: path.join(root, 'config', 'creds.json') }, id, { tool_use_id: 'toolu_two' });
  const r = spawnHook(path.join(HOOKS, 'guard-secret-value.js'), root, call, { ALFRED_CODE_GUARD_LEVEL: 'high' });
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const row = oneRowWithFields(rowsOf(root, id), 'route', 'credential Read at level high');
  assert.deepStrictEqual([row.decision, row.tool_use_id, row.detail?.branch], ['ask', 'toolu_two', 'read']);
});

test('cross-project-write: a write outside the project carries its decision, class and run on its one row', () => {
  const root = project();
  const id = session();
  const outside = path.join(os.tmpdir(), 'ledger-fields-other-project', 'x.txt');
  spawnHook(path.join(HOOKS, 'guard-cross-project-write.js'), root, pre('Write', { file_path: outside, content: 'x' }, id));
  oneRowWithFields(rowsOf(root, id), 'critical', 'cross-project write');
});

test('data-class: a 200 KB csv read writes ONE row, after its verdict, with the fields', () => {
  const root = project({ 'data/orders.csv': 'a'.repeat(200 * 1024) });
  spawnSync('git', ['init', '-q'], { cwd: root });
  const id = session();
  const r = spawnHook(path.join(HOOKS, 'guard-data-class.js'), root, pre('Read', { file_path: path.join(root, 'data', 'orders.csv') }, id));
  assert.ok(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, r.stderr);
  const row = oneRowWithFields(rowsOf(root, id), 'critical', 'data-class');
  assert.match(String(row.reason), /^data-class /);
});

test('shell-guards: the foreground wait block writes ONE row with the route decision', () => {
  const root = project();
  const id = session();
  spawnHook(path.join(HOOKS, 'shell-guards.js'), root, pre('Bash', { command: 'until false; do sleep 1; done' }, id));
  const row = oneRowWithFields(rowsOf(root, id), 'route', 'shell-guards poll loop');
  assert.strictEqual(row.decision, 'deny');
  assert.strictEqual(row.detail?.branch, 'poll-loop');
});

test('shell-guards: a call that trips the poll-loop check and the rm guard writes one row for each block, each with its own fields', () => {
  const root = project();
  const id = session();
  spawnHook(path.join(HOOKS, 'shell-guards.js'), root, pre('Bash', { command: 'until false; do sleep 1; done; rm -rf ~' }, id));
  const rows = rowsOf(root, id).filter((row) => !row.mode);
  // One row per block: on Windows `~` also lies outside the project, so the cross-project guard blocks too and writes its own row.
  const hooks = rows.map((row) => row.hook);
  assert.strictEqual(new Set(hooks).size, hooks.length, `one row per block: ${JSON.stringify(rows.map((row) => [row.hook, row.decision, row.cls]))}`);
  assert.ok(rows.length === 2 || (process.platform === 'win32' && rows.length === 3), `two blocks, two rows (three on Windows): ${JSON.stringify(hooks)}`);
  const wait = rows.find((row) => row.detail && row.detail.branch === 'poll-loop');
  const rm = rows.find((row) => /catastrophic-rm/.test(row.hook || ''));
  assert.ok(wait && rm, JSON.stringify(rows.map((row) => row.hook)));
  assert.deepStrictEqual([wait.cls, wait.decision], ['route', 'deny'], 'the dispatcher\'s own block is a route deny');
  assert.deepStrictEqual([rm.cls, ['ask', 'park', 'deny'].includes(String(rm.decision))], ['critical', true], 'the rm guard\'s block is critical');
  for (const row of rows) assert.ok(typeof row.run === 'string' && row.run, `a run on each row: ${JSON.stringify(row)}`);
});

test('shell-guards: the dispatcher\'s probe row names its mode and carries no verdict fields', () => {
  const root = project();
  const id = session();
  spawnHook(path.join(HOOKS, 'shell-guards.js'), root, pre('Bash', { command: 'sleep 5', run_in_background: true }, id));
  // a dispatcher run past 1,000 ms adds its own 'slow' probe row by design
  const rows = rowsOf(root, id).filter((row) => row.kind !== 'slow');
  assert.deepStrictEqual(rows.map((row) => [row.mode, row.kind || row.detail?.branch]), [['probe', 'bg-note']], JSON.stringify(rows));
  const probe = rows[0];
  assert.ok(probe !== undefined);
  assert.deepStrictEqual([probe.decision, probe.cls, probe.run], [undefined, undefined, undefined]);
});

test('layer-table: the hold of an unpasted layer ask writes ONE row with the fields', () => {
  const root = project();
  const id = session();
  const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const say = (text: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const call = (toolId: string, name: string, input: unknown) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: toolId, name, input }] } });
  const result = (toolId: string, content: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content, is_error: false }] } });
  const ask = { questions: [{ question: 'Agents: keep the marked rows?', header: 'Agents', multiSelect: false, options: [{ label: 'Recommended', description: 'x' }, { label: 'All', description: 'y' }] }] };
  const rows = [typed('/alfred-code:init'), say('[step 5/12 - agents] adjust the agent roster'), call('t1', 'Bash', { command: 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table agents --recs r.json' }),
    result('t1', ' 1  x\ntotal: 43 agents - if fewer'), say('[step 6/12 - agents] the agents step.'), call('a9', 'AskUserQuestion', ask)];
  const transcript = path.join(root, 't.jsonl');
  fs.writeFileSync(transcript, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const r = spawnHook(path.join(PLUGIN_HOOKS, 'guard-layer-table.js'), root, pre('AskUserQuestion', ask, id, { tool_use_id: 'a9', transcript_path: transcript }));
  assert.ok(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, r.stderr);
  fs.rmSync(path.join(SUITE_TMP, `alfred-layer-printed-${id}-t1`), { force: true });
  oneRowWithFields(rowsOf(root, id), 'route', 'layer-table hold');
});

test('run-dir-gate: a deny of another session\'s run dir writes ONE row after its verdict, with the fields', () => {
  const root = project();
  const id = session();
  const dirOf = (owner: string): string => {
    const dir = fs.mkdtempSync(path.join(SUITE_TMP, 'alfred-code.'));
    fs.mkdirSync(path.join(dir, 'repo'));
    fs.writeFileSync(path.join(dir, 'run-session'), `${owner}\n`);
    return dir;
  };
  const own = dirOf(id);
  const other = dirOf('sess-other');
  fs.writeFileSync(path.join(SUITE_TMP, markerName(root)), `${own}\n`);
  const walk = path.join(root, 'walk.jsonl');
  const typedRow = { type: 'user', entrypoint: 'cli', timestamp: '2026-11-20T10:00:00Z', message: { role: 'user', content: '<command-message>alfred-code:update</command-message>\n<command-name>/alfred-code:update</command-name>' } };
  fs.writeFileSync(walk, `${JSON.stringify(typedRow)}\n`);
  const command = `node "${other}/repo/scripts/install/stamp.js" state .`;
  const r = spawnHook(path.join(PLUGIN_HOOKS, 'run-dir-gate.js'), root, pre('Bash', { command }, id, { transcript_path: walk }), { CLAUDE_PLUGIN_ROOT: ROOT, ALFRED_CODE_HOOKS_OFF: '', CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: '' });
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny', r.stderr);
  oneRowWithFields(rowsOf(root, id), 'route', 'run-dir-gate');
});

test('docs-session: a write to a plan stamped Completed: writes ONE row after its verdict, with the fields', () => {
  const plan = '# Plan: csv export\nGated: 2026-10-09\nApproved: 2026-10-09 - build inline\nCompleted: 2026-10-09\n\n## Tasks\n- [x] Task 1 - export\n';
  const r = repo({ files: { 'src/Api/Program.cs': 'app.Run();\n' } });
  try {
    r.write('.claude/docs/plans/csv-export.md', plan);
    const id = session();
    const edit = { file_path: `${r.root}/.claude/docs/plans/csv-export.md`, old_string: '- [x] Task 1 - export\n', new_string: '- [x] Task 1 - export\n- [ ] Task 2\n' };
    const out = r.hook(pre('Edit', edit, id), { CLAUDE_PROJECT_DIR: r.root });
    assert.ok(JSON.parse(out.stdout).hookSpecificOutput.permissionDecision, out.stderr);
    oneRowWithFields(rowsOf(r.root, id), 'route', 'docs-session');
  } finally { r.rm(); }
});

test('preferences-session: the first edit hold writes ONE row after its verdict, with the fields', () => {
  const root = project({ '.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md': '# Personal code preferences\n\nUpdated: 2026-10-21\n\n## C1 - No helpers\n<!-- id: c1 -->\n- Rule: put behaviour on the type.\n- Scope: every language\n',
    '.alfred/docs/preferences/watch.json': '{}\n', 'src/app.ts': 'export const x = 1;\n', '.gitignore': '.alfred/\n' });
  spawnSync('git', ['init', '-q', '-b', 'develop'], { cwd: root });
  const id = session();
  const r = spawnHook(path.join(HOOKS, 'preferences-session.js'), root, pre('Edit', { file_path: path.join(root, 'src', 'app.ts'), old_string: 'x', new_string: 'y' }, id), { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools,preferences-session:host' });
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny', r.stderr);
  oneRowWithFields(rowsOf(root, id), 'route', 'preferences-session');
});

test('stop-contract: a PreToolUse block carries the fields in place of the ask-only field', () => {
  const root = project();
  const id = session();
  const unmarked = { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'First', description: 'a' }, { label: 'Second', description: 'b' }] }] };
  const r = spawnHook(path.join(HOOKS, 'guard-stop-contract.js'), root, pre('AskUserQuestion', unmarked, id, { tool_use_id: 'toolu_stop' }));
  assert.ok(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, r.stderr);
  oneRowWithFields(rowsOf(root, id), 'route', 'stop-contract');
});
