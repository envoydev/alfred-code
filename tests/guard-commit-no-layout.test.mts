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
import { LAYOUT_MISSING_BRANCH } from '../stack/hooks/guard-ungated-commit-constants.mts';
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
  // A 'route' block's reason is its route (hook-prelude-constants.mts ROUTE_LEAD); the branch names the cause.
  assert.ok(rows.some((row) => { const r = JSON.parse(row); return r.detail?.branch === LAYOUT_MISSING_BRANCH && /run \/alfred-code:update/.test(String(r.reason)); }), rows.join('\n'));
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

// Task 13 (T7-m1): the two acts that reach the gate by another door than a Bash `git commit` - a git server's `git_commit` (judged as a
// commit in the repo it names) and a forge merge - meet the same refusal.
function runCopyTool(dir: string, tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'nl', tool_name, tool_input, cwd: dir, transcript_path: TYPED, ...extra }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, NL_RUN: String(++n) } }));
}
const blockRows = (dir: string) => {
  const folder = path.join(dir, '.alfred', 'docs', 'hook-blocks');
  return fs.existsSync(folder) ? fs.readdirSync(folder).flatMap((f) => fs.readFileSync(path.join(folder, f), 'utf8').split('\n').filter(Boolean).map((row) => JSON.parse(row))) : [];
};

test('with layout.mts missing, an MCP git_commit and gh pr merge are refused with the update route', () => {
  const dir = repoWith('trivial');
  const commit = runCopyTool(dir, 'mcp__git__git_commit', { repo_path: dir, message: 'x' });
  assert.equal(commit.status, 2, String(commit.stderr));
  assert.match(String(commit.stderr), REFUSAL, 'the MCP commit');
  const mergeDir = aheadRepo();
  const merge = runCopy(mergeDir, 'gh pr merge 1 --merge');
  assert.equal(merge.status, 2, String(merge.stderr));
  assert.match(String(merge.stderr), REFUSAL, 'the forge merge');
  // the branch that refused each is the layout one, not a receipt or a stage read that happens to fail too
  assert.ok(blockRows(dir).some((r) => r.detail?.branch === LAYOUT_MISSING_BRANCH), 'the MCP commit wrote the layout-missing block row');
  assert.ok(blockRows(mergeDir).some((r) => r.detail?.branch === LAYOUT_MISSING_BRANCH), 'the merge wrote the layout-missing block row');
  assert.equal(runCopyTool(dir, 'mcp__git__git_add', { repo_path: dir, files: ['a.txt'] }).status, 0, 'control: an add commits nothing and passes');
});

// Task 13 (T7-m2): a commit in a scratch place - a checkout other than the project's own, on a detached HEAD, under the temp dir -
// needs no receipt while the install is whole (passUnjudgedCommit exits 0 there; the staged scan has already run). With no layout.mts the gate
// refuses every commit it judges before that exit (refuseNoLayout, ahead of loadHiddenChars, passUnjudgedCommit and measureBar), so a scratch commit is refused too: the
// gate cannot read its receipts or ledgers, and a broken install is not told apart from a scratch run.
test('with layout.mts missing, a scratch commit (temp dir, detached HEAD) is refused too', () => {
  const project = repoWith('trivial');
  const scratch = repoWith('feature');
  git(scratch, 'commit', '-qm', 'second');
  fs.writeFileSync(path.join(scratch, 'b.txt'), 'more\n');
  git(scratch, 'add', '-A');
  git(scratch, 'checkout', '-q', '--detach');
  assert.equal(git(scratch, 'symbolic-ref', '-q', 'HEAD').status, 1, 'the scratch repo sits on a detached HEAD');
  const from = (guard: string) => legacyBlock(spawnSync(process.execPath, [guard], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'nl', tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: scratch, transcript_path: TYPED }),
    cwd: scratch, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project, NL_RUN: String(++n) } }));
  const whole = from(path.join(HOOKS, 'guard-ungated-commit.js'));
  assert.equal(whole.status, 0, `control: with the layout beside it the scratch commit passes\n${String(whole.stderr)}`);
  const r = from(GUARD);
  assert.equal(r.status, 2, String(r.stderr));
  assert.match(String(r.stderr), REFUSAL);
  assert.ok(blockRows(project).concat(blockRows(scratch)).some((row) => row.detail?.branch === LAYOUT_MISSING_BRANCH), 'refused by the layout branch');
});

// DL-T7-m4: both refuse, and the wip refusal runs before the layout one, so the reason named is the wip one.
test('with layout.mts missing, a wip push onto main is refused with the wip reason first', () => {
  const dir = aheadRepo();
  git(dir, 'switch', '-q', '-c', 'wip/x');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nwip\n');
  git(dir, 'commit', '-qam', 'wip: x');
  const r = runCopy(dir, 'git push origin wip/x:main');
  assert.equal(r.status, 2, String(r.stderr));
  assert.doesNotMatch(String(r.stderr), REFUSAL, 'the wip reason comes first');
  assert.match(String(r.stderr), /wip/i);
  const rows = blockRows(dir);
  assert.ok(rows.length > 0 && rows.every((row) => row.detail?.branch !== LAYOUT_MISSING_BRANCH), JSON.stringify(rows.map((row) => row.detail)));
});
