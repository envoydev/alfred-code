// Item 6 of the deferred guard limits (2026-12-18): the commit gate kept a pre-2.8.0 fallback for a copy of the hook with no
// layout.mts beside it, so a broken install passed a trivial commit and read receipts from flow/. A judged act now meets
// one refusal naming the update route, before any receipt, ledger or history file is read or written. The copy of
// stack/hooks/ below is that broken install.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
isolateHookSuite();

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-commit-no-layout-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const COPY = path.join(TMP, 'hooks');
fs.cpSync(HOOKS, COPY, { recursive: true });
fs.rmSync(path.join(COPY, 'layout.mts'));
const GUARD = path.join(COPY, 'guard-ungated-commit.js');
const REFUSAL = /the commit gate's layout module is missing beside it - run \/alfred-code:update/;

const TYPED = path.join(TMP, 'typed.jsonl');
fs.writeFileSync(TYPED, `${JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: 'commit it' } })}\n`);

const git = (dir: string, ...args: string[]) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });

// A repository with one commit and a staged change: one line (trivial), or three files of forty lines (not trivial).
function repoWith(kind: 'trivial' | 'feature'): string {
  const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
  git(dir, 'init', '-q'); git(dir, 'config', 'user.email', 't@example.com'); git(dir, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'seed'); git(dir, 'branch', '-M', 'main');
  if (kind === 'trivial') fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nchanged\n');
  else for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, `f${i}.txt`), Array.from({ length: 40 }, (_, k) => `line ${k}`).join('\n'));
  git(dir, 'add', '-A');
  return dir;
}

// A well-formed WAIVED receipt in the pre-2.8.0 flow/ folder: the fallback this item drops must not read it.
function seedFlowReceipt(dir: string): void {
  const flow = path.join(dir, '.alfred', 'docs', 'flow');
  fs.mkdirSync(flow, { recursive: true });
  fs.writeFileSync(path.join(flow, 'COMMIT-GATE'), 'WAIVED - "commit it"\n');
}

let n = 0;
function runCopy(dir: string, command: string) {
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'nl', tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: TYPED }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, NL_RUN: String(++n) } }));
}

test('item 6: with layout.mts missing, a trivial and a non-trivial commit are refused with the update route, and no flow/ or history/ file is read or written', () => {
  for (const kind of ['trivial', 'feature'] as const) {
    const dir = repoWith(kind);
    seedFlowReceipt(dir);
    const r = runCopy(dir, 'git commit -m x');
    assert.equal(r.status, 2, `${kind}: ${String(r.stderr)}`);
    assert.match(String(r.stderr), REFUSAL, kind);
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.alfred', 'docs', 'flow')), ['COMMIT-GATE'], `${kind}: no trivial ledger in flow/`);
    assert.equal(fs.existsSync(path.join(dir, '.alfred', 'docs', 'history')), false, kind);
  }
});

test('item 6: the refusal writes a block row under <docs root>/hook-blocks/', () => {
  const dir = repoWith('trivial');
  assert.equal(runCopy(dir, 'git commit -m x').status, 2);
  const rows = fs.readdirSync(path.join(dir, '.alfred', 'docs', 'hook-blocks')).flatMap((f) => fs.readFileSync(path.join(dir, '.alfred', 'docs', 'hook-blocks', f), 'utf8').split('\n').filter(Boolean));
  // A 'route' block's reason is its route (hook-prelude-host.mts ROUTE_LEAD); the branch names the cause.
  assert.ok(rows.some((row) => { const r = JSON.parse(row); return r.detail?.branch === 'layout-missing' && /run \/alfred-code:update/.test(String(r.reason)); }), rows.join('\n'));
});

// A clone one commit ahead of its remote, so a push has something to publish and the gate judges it.
function aheadRepo(): string {
  const base = fs.mkdtempSync(path.join(TMP, 'p-'));
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  const dir = path.join(base, 'repo');
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  git(dir, 'config', 'user.email', 't@example.com'); git(dir, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'seed'); git(dir, 'branch', '-M', 'main'); git(dir, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nchanged\n');
  git(dir, 'commit', '-qam', 'change');
  return dir;
}

test('item 6: with layout.mts missing, a push the gate judges is refused with the update route', () => {
  const r = runCopy(aheadRepo(), 'git push origin main');
  assert.equal(r.status, 2, String(r.stderr));
  assert.match(String(r.stderr), REFUSAL);
});

test('item 6: with layout.mts missing, acts the gate does not judge pass as today', () => {
  const dir = repoWith('trivial');
  assert.equal(runCopy(dir, 'git status').status, 0);
  assert.equal(runCopy(aheadRepo(), 'git push --dry-run origin main').status, 0, 'a push dry run is never gated');
  assert.equal(runCopy(dir, 'git commit --dry-run -m x').status, 0, 'a commit dry run is never gated');
});
