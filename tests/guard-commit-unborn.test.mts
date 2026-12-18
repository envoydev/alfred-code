// Item 1 of the deferred guard limits (2026-12-18): the trivial bar is cumulative per session, and a session that began on
// an unborn HEAD has no start sha to count from. These cases run the real gate over a repository whose first slice is its
// root commit and compare the exit of each slice: the third slice of 5, 5, 6 lines passes the 15-line bar only when the
// session's start is read as the empty tree.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import * as layout from '../stack/hooks/layout.mts';
import * as receipts from '../stack/hooks/guard-ungated-commit-receipts.mts';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-commit-unborn-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const EMPTY_SHA1 = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const EMPTY_SHA256 = '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321';
const ROOT_DATE = '2020-01-01T00:00:00Z';
// A transcript holding one typed 'commit it' row: the trivial exit needs the user's commit word.
const TYPED = path.join(TMP, 'typed.jsonl');
fs.writeFileSync(TYPED, `${JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: 'commit it' } })}\n`);

const git = (dir: string, ...args: string[]) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
const BEFORE = () => new Date(Date.now() - 60_000).toISOString();

function sha256Supported(): boolean {
  const probe = fs.mkdtempSync(path.join(TMP, 'probe-'));
  return spawnSync('git', ['init', '-q', '--object-format=sha256', probe]).status === 0;
}

// A fresh repository holding no commit. `format` is 'sha256' for the 64-hex object format.
function unborn(format?: string): string {
  const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
  git(dir, 'init', '-q', ...(format ? [`--object-format=${format}`] : []));
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'test');
  return dir;
}

// A repository whose root commit was made at `when`, so a session record dated after it began on a born HEAD.
function seededAt(when: string): string {
  const dir = unborn();
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git(dir, 'add', 'seed.txt');
  spawnSync('git', ['-C', dir, 'commit', '-qm', 'seed'], { env: { ...process.env, GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } });
  return dir;
}

// A history record the way history-session.js writes it.
function record(dir: string, sid: string, body: unknown): void {
  const file = layout.statePath(dir, 'history', `${sid}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body));
}

function gate(dir: string, sid: string) {
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash', tool_input: { command: 'git commit -m slice' }, cwd: dir, transcript_path: TYPED }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  }));
}

// Appends n lines to a.txt, stages, asks the gate, and commits for real when it passes. Returns the gate's exit.
function slice(dir: string, sid: string, n: number): number {
  const file = path.join(dir, 'a.txt');
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
  fs.appendFileSync(file, Array.from({ length: n }, (_, k) => `line ${have + k}\n`).join(''));
  git(dir, 'add', 'a.txt');
  const r = gate(dir, sid);
  if (r.status === 0) {
    const c = git(dir, 'commit', '-qm', 'slice');
    assert.equal(c.status, 0, String(c.stderr));
  }
  return Number(r.status);
}

// One repository per case; each case runs the slices in order and compares the exits.
const run = (dir: string, sid: string, sizes: number[]) => sizes.map((n) => slice(dir, sid, n));
// A fresh unborn repository whose history record says the session began on an unborn HEAD a minute ago.
function withRecord(sid: string): string {
  const dir = unborn();
  record(dir, sid, { startSha: '', startedAt: BEFORE() });
  return dir;
}

test('item 1: an unborn-start record - 5, 5, 6 lines refuse the third slice', () => {
  const dir = unborn();
  record(dir, 's1', { startSha: '', startedAt: BEFORE() });
  assert.deepStrictEqual(run(dir, 's1', [5, 5, 6]), [0, 0, 2]);
});
test('item 1: an unborn-start record - 5, 5, 5 is at the bar and passes; 5, 5, 4 is under it', () => {
  assert.deepStrictEqual(run(withRecord('s2'), 's2', [5, 5, 5]), [0, 0, 0]);
  assert.deepStrictEqual(run(withRecord('s3'), 's3', [5, 5, 4]), [0, 0, 0]);
});
test('item 1: no history record - 5, 5, 6 refuses the third, and the ledger pins the empty tree as its start', () => {
  const dir = unborn();
  assert.deepStrictEqual(run(dir, 's4', [5, 5, 6]), [0, 0, 2]);
  const rows = fs.readFileSync(layout.statePath(dir, 'sessions', 'trivial-s4'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepStrictEqual(rows.filter((r) => r.start).map((r) => r.start), [EMPTY_SHA1]);
});
test('item 1: garbage JSON in the record reads as no record - the third is refused', () => {
  const dir = unborn();
  fs.mkdirSync(path.dirname(layout.statePath(dir, 'history', 's5.json')), { recursive: true });
  fs.writeFileSync(layout.statePath(dir, 'history', 's5.json'), 'not json');
  assert.deepStrictEqual(run(dir, 's5', [5, 5, 6]), [0, 0, 2]);
});
test('item 1: a startedAt that does not parse keeps the per-commit bar', () => {
  const dir = unborn();
  record(dir, 's6', { startSha: '', startedAt: 'yesterday-ish' });
  assert.deepStrictEqual(run(dir, 's6', [5, 5, 6]), [0, 0, 0]);
});
test('item 1: a startedAt after the root commit (a timed-out start in an old repository) keeps the per-commit bar', () => {
  const dir = seededAt(ROOT_DATE);
  record(dir, 's7', { startSha: '', startedAt: BEFORE() });
  assert.deepStrictEqual(run(dir, 's7', [5, 5, 6]), [0, 0, 0]);
});
test('item 1: a sha256 repository with no record - 5, 5, 6 refuses the third', { skip: !sha256Supported() }, () => {
  assert.deepStrictEqual(run(unborn('sha256'), 's8', [5, 5, 6]), [0, 0, 2]);
});
test('item 1: both empty-tree ids are known to the gate', () => {
  const ids = (receipts as { EMPTY_TREE_IDS?: ReadonlySet<string> }).EMPTY_TREE_IDS;
  assert.ok(ids?.has(EMPTY_SHA1));
  assert.ok(ids?.has(EMPTY_SHA256));
  assert.equal(ids?.size, 2);
});
