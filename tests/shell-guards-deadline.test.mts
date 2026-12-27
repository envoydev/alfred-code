// shell-guards suite, part 'deadline' - a dispatcher on a machine with no time to give refuses the call and says why,
// before Claude Code kills it with no reason. The clock is faked in the spawned process (performance.now), so no run
// here waits. Each guard is a stand-in in a copy of the hooks folder.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { blockText, verdictOf } from '../scripts/hook-test-env.mts';
import { onFailureFor, timeoutFor } from '../scripts/install/settings.mts';
import * as files from '../stack/hooks/file-guards-command.mts';
import { HOOKS, TMP, shell, project, bashPayload, ledgerRows } from './shell-guards-fixture.mts';

// the fake clock: it stands at CLOCK_AT until a stand-in guard moves it by CLOCK_ADD
const CLOCK = path.join(TMP, 'clock.mjs');
fs.writeFileSync(CLOCK, 'globalThis.clock = Number(process.env.CLOCK_AT || 0);\nperformance.now = () => globalThis.clock;\n');

const PASS = 'process.exit(0);';
const ADD = 'globalThis.clock += Number(process.env.CLOCK_ADD);\nprocess.exit(0);';
const DENY = "globalThis.clock += Number(process.env.CLOCK_ADD);\nprocess.stderr.write('Blocked: the stand-in says no.\\n');\nprocess.exit(2);";
const ASK = "globalThis.clock += Number(process.env.CLOCK_ADD);\nprocess.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'the stand-in asks' } }));\nprocess.exit(0);";

// a copy of the hooks whose guards are stand-ins: `over` names what each listed guard does, every other one passes
function copyWith(names: string[], over: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(TMP, 'late-'));
  fs.cpSync(HOOKS, dir, { recursive: true });
  for (const g of names) {
    fs.rmSync(path.join(dir, `${g}-command.mts`), { force: true });
    fs.writeFileSync(path.join(dir, `${g}.js`), `'use strict';\n${over[g] ?? PASS}\n`);
  }
  return dir;
}
function dispatch(entry: string, payload: Record<string, unknown>, dir: string, env: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', pathToFileURL(CLOCK).href, entry], {
    input: JSON.stringify(payload), encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env }, timeout: 20000,
  });
}
const slowRows = (dir: string) => ledgerRows(dir).filter((r) => r.kind === 'slow');

const LOOPS = [
  { name: 'shell', entry: 'shell-guards.js', guards: shell.RUN_ORDER, limit: () => shell.DEADLINE_MS,
    payload: (dir: string) => bashPayload('ls', dir) },
  { name: 'file', entry: 'file-guards.js', guards: files.RUN_ORDER.filter((g) => files.TOOLS.get(g)?.includes('Read')), limit: () => files.DEADLINE_MS,
    payload: (dir: string) => ({ ...bashPayload('ls', dir), tool_name: 'Read', tool_input: { file_path: path.join(dir, 'a.txt') } }) },
];

test('the limit is half of the row\'s own, in both dispatchers', () => {
  assert.strictEqual(shell.DEADLINE_MS, (timeoutFor('shell-guards.js', 'PreToolUse') * 1000) / 2);
  assert.strictEqual(files.DEADLINE_MS, (timeoutFor('file-guards.js', 'PreToolUse') * 1000) / 2);
});

// A starved machine needs more than 10s a guard: 32 calls were refused by a row that ran out, none for its own content.
test('a dispatcher row gives each guard the 30s the other blocking rows have, and stays closed', () => {
  assert.strictEqual(timeoutFor('shell-guards.js', 'PreToolUse'), 30 * shell.GUARDS.length);
  assert.strictEqual(timeoutFor('file-guards.js', 'PreToolUse'), 30 * files.GUARDS.length);
  for (const file of ['shell-guards.js', 'file-guards.js']) assert.strictEqual(onFailureFor(file, 'PreToolUse'), 'block', file);
});

for (const loop of LOOPS) {
  const [first, second] = loop.guards as [string, string];
  const run = (over: Record<string, string>, env: (limit: number) => Record<string, string>, label: string) => {
    const hooks = copyWith(loop.guards, over);
    const dir = project(`late-${loop.name}-${label}-`);
    const res = dispatch(path.join(hooks, loop.entry), loop.payload(dir), dir, env(loop.limit()));
    return { res, dir };
  };
  const refusedAt = (res: ReturnType<typeof dispatch>, guard: string, seconds: number) => {
    assert.strictEqual(verdictOf(res), 'deny', `${res.status} ${res.stdout} ${res.stderr}`);
    const text = blockText(res);
    assert.match(text, new RegExp(`out of time at ${guard} after ${seconds}s`));
    assert.match(text, /The machine is slow, nothing is wrong with the call\. Wait, then send the same call once more\. Do not split or reword it\./);
  };

  test(`${loop.name}: under and at the limit every guard runs and nothing changes`, () => {
    for (const [label, past] of [['under', -1], ['at', 0]] as const) {
      const { res, dir } = run({}, (limit) => ({ CLOCK_AT: String(limit + past) }), label);
      assert.strictEqual(res.status, 0, res.stderr);
      assert.strictEqual(res.stdout, '', res.stdout);
      assert.ok(slowRows(dir).every((r) => (r.detail as { branch?: string }).branch !== 'deadline'), label);
    }
  });
  test(`${loop.name}: one over the limit refuses before the first guard, with a slow row naming it`, () => {
    const { res, dir } = run({}, (limit) => ({ CLOCK_AT: String(limit + 1) }), 'over');
    refusedAt(res, first, Math.round((loop.limit() + 1) / 1000));
    const rows = slowRows(dir);
    assert.strictEqual(rows.length, 1, JSON.stringify(ledgerRows(dir)));
    assert.strictEqual(rows[0]?.hook, loop.entry);
    assert.strictEqual((rows[0]?.detail as { guard?: string }).guard, first);
  });
  test(`${loop.name}: a guard that eats the time refuses at the next one`, () => {
    const { res } = run({ [first]: ADD }, (limit) => ({ CLOCK_AT: '100', CLOCK_ADD: String(limit) }), 'eaten');
    refusedAt(res, second, Math.round((loop.limit() + 100) / 1000));
  });
  test(`${loop.name}: a guard that already refused keeps its reason alone`, () => {
    const { res } = run({ [first]: DENY }, (limit) => ({ CLOCK_AT: '100', CLOCK_ADD: String(limit) }), 'denied');
    assert.strictEqual(verdictOf(res), 2, String(res.stdout));
    assert.match(blockText(res), /the stand-in says no/);
    assert.doesNotMatch(blockText(res), /out of time/);
  });
  test(`${loop.name}: an ask already given is no refusal - the call is refused, the ask's reason beside it`, () => {
    const { res } = run({ [first]: ASK }, (limit) => ({ CLOCK_AT: '100', CLOCK_ADD: String(limit) }), 'asked');
    assert.strictEqual(verdictOf(res), 'deny', String(res.stdout));
    assert.match(blockText(res), /out of time/);
    assert.match(blockText(res), /the stand-in asks/);
  });
  test(`${loop.name}: a ledger that cannot be written still refuses`, () => {
    const hooks = copyWith(loop.guards, {});
    const dir = project(`late-${loop.name}-noledger-`);
    fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    fs.rmSync(path.join(dir, '.alfred', 'statistics'), { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, '.alfred', 'statistics'), 'a file where the folder goes');
    const res = dispatch(path.join(hooks, loop.entry), loop.payload(dir), dir, { CLOCK_AT: String(loop.limit() + 1) });
    refusedAt(res, first, Math.round((loop.limit() + 1) / 1000));
  });
}

test('shell: the sensitive runner\'s lines are not judged past the limit - the call is refused', () => {
  const hooks = copyWith(shell.RUN_ORDER, { [shell.RUN_ORDER.at(-1) as string]: ADD });
  const dir = project('late-runner-');
  const res = dispatch(path.join(hooks, 'shell-guards.js'), bashPayload('node guard-secret-value.js --with-sensitive -- "ls"', dir), dir, { CLOCK_AT: '100', CLOCK_ADD: String(shell.DEADLINE_MS) });
  assert.strictEqual(verdictOf(res), 'deny', `${res.stdout} ${res.stderr}`);
  assert.match(blockText(res), /out of time at the sensitive runner's lines/);
});
