// shell-guards suite, part 'slow-and-cache' - the setup the parts share is in shell-guards-fixture.mts.
import assert from 'node:assert';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { blockText } from '../scripts/hook-test-env.mts';
import { repo } from './docs-fixture.mts';
import { require, HOOKS, DISPATCH, shell, TMP, git, project, PLUGIN_ROOT, run, bashPayload, ledgerRows, r, own } from './shell-guards-fixture.mts';

// ---------------------------------------------------------------------------------------------
// audit 2026-10-14 HK15: 86 dispatcher runs took 1s or more in a week (max 12,086ms) and no row named the guard that
// spent it - a run past 1,000ms now writes one probe row with each guard's ms
// ---------------------------------------------------------------------------------------------
test('HK15: slowProbe is null at 1,000ms and a probe row one over', () => {
  assert.strictEqual(shell.SLOW_MS, 1000);
  assert.strictEqual(shell.slowProbe({ guards: {} }, 1000), null, 'at the line');
  assert.strictEqual(shell.slowProbe({ guards: {} }, 999), null, 'under it');
  const row = shell.slowProbe({ startup_ms: 30, own_ms: 2, guards: { 'guard-catastrophic-rm': 1 } }, 1001);
  assert.deepStrictEqual(row, { mode: 'probe', kind: 'slow', reason: 'probe: slow - the dispatcher ran 1001ms',
    detail: { branch: 'slow', total_ms: 1001, startup_ms: 30, own_ms: 2, guards: { 'guard-catastrophic-rm': 1 } } });
});
test('HK15: a dispatcher run past 1s writes one slow row naming each guard\'s ms; a fast run and a repo never set up write none', () => {
  const copy = path.join(TMP, 'slowpoke');
  fs.cpSync(HOOKS, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'guard-read-whole-file-command.mts'), "'use strict';\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);\n");
  const dir = project('slow-');
  const res = spawnSync(process.execPath, [path.join(copy, 'shell-guards.js')], {
    input: JSON.stringify(bashPayload('ls', dir)), encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 15000,
  });
  assert.strictEqual(res.status, 0, res.stderr);
  const slow = ledgerRows(dir).filter((r) => r.kind === 'slow');
  assert.strictEqual(slow.length, 1, JSON.stringify(ledgerRows(dir)));
  const slowRow = slow[0];
  assert.ok(slowRow?.detail, 'the slow probe row carries its detail');
  const slowDetail = slowRow.detail;
  assert.strictEqual(slowRow.mode, 'probe');
  assert.strictEqual(slowRow.hook, 'shell-guards.js');
  assert.strictEqual(slowRow.tool, 'Bash');
  assert.ok((slowDetail.total_ms ?? 0) > 1000, `total ${slowDetail.total_ms}`);
  assert.ok((slowDetail.guards?.['guard-read-whole-file'] ?? 0) >= 1000, 'the stalled guard is named with its own ms');
  assert.deepStrictEqual(Object.keys(slowDetail.guards ?? {}).sort(), [...shell.GUARDS].sort(), 'every guard that ran');
  assert.ok(Number.isInteger(slowDetail.startup_ms) && Number.isInteger(slowDetail.own_ms));
  // the real dispatcher on an ordinary command stays under the line and writes nothing
  const fast = project('fast-');
  assert.strictEqual(run(DISPATCH, bashPayload('ls', fast), { cwd: fast, env: { CLAUDE_PROJECT_DIR: fast } }).status, 0);
  assert.deepStrictEqual(ledgerRows(fast).filter((r) => r.kind === 'slow' && (r.detail?.total_ms ?? 0) <= shell.SLOW_MS), [], 'no slow row for a run under the line - a loaded runner can take a cold run past it');
  // a repo never set up keeps its ledger empty (GATE 4)
  const bare = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'slow-unset-')));
  git(bare, 'init', '-q');
  spawnSync(process.execPath, [path.join(copy, 'shell-guards.js')], {
    input: JSON.stringify(bashPayload('ls', bare)), encoding: 'utf8', cwd: bare, env: { ...process.env, CLAUDE_PROJECT_DIR: bare, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT }, timeout: 15000,
  });
  assert.ok(!fs.existsSync(path.join(bare, '.alfred', 'statistics', 'hook-blocks')), 'no row where the stack was never set up');
});
// gate 2026-12-09: on a slow VM the in-process docs-session counted the dispatcher's boot and the guards ahead of it as its
// own run and wrote a second slow row. In-process its slow row counts from its own start, so a stall in another guard
// is the dispatcher's row alone.
test('HK15: a guard ahead of docs-session stalling past 3s gives the dispatcher\'s slow row, not a docs-session one', () => {
  const copy = path.join(TMP, 'slowpoke-docs');
  fs.cpSync(HOOKS, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'guard-read-whole-file-command.mts'), "'use strict';\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3200);\n");
  const dir = project('slow-docs-');
  const res = spawnSync(process.execPath, [path.join(copy, 'shell-guards.js')], {
    input: JSON.stringify(bashPayload('ls', dir)), encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 20000,
  });
  assert.strictEqual(res.status, 0, res.stderr);
  const slow = ledgerRows(dir).filter((r) => r.kind === 'slow');
  assert.deepStrictEqual(slow.map((r) => r.hook), ['shell-guards.js'], JSON.stringify(slow));
});
// The dispatcher compiles a guard itself, and keeps V8's cache for it, only where no `<guard>-command.mts` sits beside it. The
// force-push guard keeps its code in one, so the two cache tests copy the hooks and put a plain CommonJS stand-in of its name in
// the copy: it blocks the one push they send, with the sentence they look for.
const COMPILED_PUSH_GUARD = [
  '#!/usr/bin/env node',
  "'use strict';",
  "const payload = JSON.parse(require('fs').readFileSync(0, 'utf8'));",
  "if (/git push --force origin main/.test(String(payload.tool_input && payload.tool_input.command))) {",
  "  process.stderr.write('Blocked: rewriting or deleting a shared branch (main/master/develop) is forbidden.\\n');",
  '  process.exit(2);',
  '}',
  'process.exit(0);',
  '',
].join('\n');
function compiledHooksCopy(prefix: string): string {
  const hooks = fs.mkdtempSync(path.join(TMP, prefix));
  for (const f of fs.readdirSync(HOOKS)) if ((f.endsWith('.js') || f.endsWith('.mts')) || f.endsWith('.json')) fs.copyFileSync(path.join(HOOKS, f), path.join(hooks, f));
  fs.rmSync(path.join(hooks, 'guard-protected-force-push-command.mts'));
  fs.writeFileSync(path.join(hooks, 'guard-protected-force-push.js'), COMPILED_PUSH_GUARD);
  return hooks;
}
// Deep hooks review 2026-10-16: the dispatcher keeps V8's cached data per guard body under a key of its source and this
// Node. An edited guard compiles afresh (its new verdict, never the cached one), and a corrupt entry is a plain compile.
test('the compile cache never serves an edited guard, and a corrupt entry falls back to a plain compile', () => {
  const dir = project();
  const hooks = compiledHooksCopy('hooks-copy-');
  const cacheDir = fs.mkdtempSync(path.join(TMP, 'v8-'));
  const env = { CLAUDE_PROJECT_DIR: dir, TMPDIR: cacheDir, TMP: cacheDir, TEMP: cacheDir };
  const SHARED = /rewriting or deleting a shared branch/;
  const push = () => { const r = run(path.join(hooks, 'shell-guards.js'), bashPayload('git push --force origin main', dir), { cwd: dir, env }); return SHARED.test(`${blockText(r)}${r.stderr}`); };
  assert.ok(push(), 'a cold run blocks');
  const entries = () => fs.readdirSync(cacheDir).filter((f) => /^alfred-v8-guard-protected-force-push-[0-9a-f]{16}\.bin$/.test(f));
  assert.equal(entries().length, 1, 'and leaves one entry for the guard');
  assert.ok(push(), 'a warm run blocks the same');
  const guard = path.join(hooks, 'guard-protected-force-push.js');
  const src = fs.readFileSync(guard, 'utf8');
  fs.writeFileSync(guard, src.replace(/^(#!.*\n)?/, (m) => `${m}process.exit(0);\n`));
  assert.ok(!push(), 'the edited guard runs as edited - no stale entry');
  assert.equal(entries().length, 2, 'under a key of its own');
  fs.writeFileSync(guard, src);
  for (const f of entries()) fs.writeFileSync(path.join(cacheDir, f), 'not v8 data');
  assert.ok(push(), 'a corrupt entry is a plain compile with the same verdict');
});
// Hooks audit 2026-11-19 (B11-C1): V8 runs a cache entry after checking only the source's LENGTH, and the key is the hash
// of a public source, so on a temp dir every account shares another one could plant code the dispatcher would run.
// An entry is read only where its owner is this user and no other account can write it, and it is written as 0600.
test('trustedCacheEntry: a regular file this user owns and no other account can write, any file where there is no uid', () => {
  const stat = (over = {}) => ({ isFile: () => true, uid: 501, mode: 0o100600, ...over });
  assert.equal(shell.trustedCacheEntry(stat(), 501), true, 'its own entry');
  assert.equal(shell.trustedCacheEntry(stat({ mode: 0o100644 }), 501), true, 'readable by others is no risk');
  assert.equal(shell.trustedCacheEntry(stat({ uid: 502 }), 501), false, 'another account planted it');
  assert.equal(shell.trustedCacheEntry(stat({ mode: 0o100664 }), 501), false, 'its group can rewrite it');
  assert.equal(shell.trustedCacheEntry(stat({ mode: 0o100666 }), 501), false, 'anyone can rewrite it');
  assert.equal(shell.trustedCacheEntry(stat({ isFile: () => false }), 501), false, 'a link, a FIFO or a folder');
  assert.equal(shell.trustedCacheEntry(stat({ uid: 0, mode: 0o100666 }), undefined), true, 'no uid (Windows): a per-user temp dir');
});
test('a planted cache entry anyone could write never runs: the guard compiles afresh and blocks', { skip: typeof process.getuid !== 'function' && 'no uid on this platform' }, () => {
  const dir = project();
  const cacheDir = fs.mkdtempSync(path.join(TMP, 'v8-planted-'));
  const env = { CLAUDE_PROJECT_DIR: dir, TMPDIR: cacheDir, TMP: cacheDir, TEMP: cacheDir };
  const hooks = compiledHooksCopy('hooks-planted-');
  const guard = path.join(hooks, 'guard-protected-force-push.js');
  const text = fs.readFileSync(guard, 'utf8').replace(/^#!/, '//');
  const marker = path.join(cacheDir, 'planted-code-ran');
  const planted = new vm.Script(`(function (exports, require, module, __filename, __dirname) {${`require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');`.padEnd(text.length)}\n})`, { filename: guard });
  planted.runInThisContext();
  const key = crypto.createHash('sha1').update(`${process.version}\0${text}`).digest('hex').slice(0, 16);
  const entry = path.join(cacheDir, `alfred-v8-guard-protected-force-push-${key}.bin`);
  const SHARED = /rewriting or deleting a shared branch/;
  const push = () => { const r = run(path.join(hooks, 'shell-guards.js'), bashPayload('git push --force origin main', dir), { cwd: dir, env }); return SHARED.test(`${blockText(r)}${r.stderr}`); };
  fs.writeFileSync(entry, planted.createCachedData());
  fs.chmodSync(entry, 0o666);
  assert.ok(push(), 'an entry others can write is a plain compile: the force-push guard still blocks');
  assert.ok(!fs.existsSync(marker), 'and the planted code never ran');
  assert.equal(fs.lstatSync(entry).mode & 0o777, 0o600, 'the entry the run wrote back is its owner\'s alone');
  fs.rmSync(entry);
  const elsewhere = path.join(cacheDir, 'elsewhere.bin');
  fs.writeFileSync(elsewhere, planted.createCachedData(), { mode: 0o600 });
  fs.symlinkSync(elsewhere, entry);
  assert.ok(push(), 'a link in the entry\'s place is no entry');
  assert.ok(!fs.existsSync(marker), 'and its target never ran');
});
// Hooks audit 2026-11-19 (B11-C3, round 2): the save writes `<entry>.<pid>.tmp` first, and a write that followed a link
// planted at that name overwrote the link's target with V8 data. The tmp is created or the save is skipped.
test('the cache save never writes through a link at its tmp name, and saves once the name is free', { skip: process.platform === 'win32' && 'a link needs a privilege there' }, async () => {
  const cacheDir = fs.mkdtempSync(path.join(TMP, 'v8-tmp-link-'));
  const probe = path.join(cacheDir, 'probe-guard.js');
  const source = 'process.exit(0);\n';
  fs.writeFileSync(probe, source);
  const key = crypto.createHash('sha1').update(`${process.version}\0${source}`).digest('hex').slice(0, 16);
  const entry = path.join(cacheDir, `alfred-v8-probe-guard-${key}.bin`);
  const tmpName = `${entry}.${process.pid}.tmp`;
  const victim = path.join(cacheDir, 'victim.txt');
  fs.writeFileSync(victim, 'original\n');
  fs.symlinkSync(victim, tmpName);
  const saved = Object.fromEntries(['TMPDIR', 'TMP', 'TEMP'].map((k) => [k, process.env[k]]));
  for (const k of Object.keys(saved)) process.env[k] = cacheDir;
  try {
    assert.equal((await shell.runGuard(probe, Buffer.from('{}'))).code, 0, 'the guard runs');
    assert.equal(fs.readFileSync(victim, 'utf8'), 'original\n', 'the link\'s target is untouched');
    assert.ok(!fs.existsSync(entry), 'and the save is skipped');
    fs.unlinkSync(tmpName);
    assert.equal((await shell.runGuard(probe, Buffer.from('{}'))).code, 0, 'the guard runs again');
    assert.equal(fs.lstatSync(entry).mode & 0o777, 0o600, 'with the name free the entry is written, its owner\'s alone');
  }
  finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
