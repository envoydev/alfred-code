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
import { isolateHookSuite, legacyBlock, userPick } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import * as layout from '../stack/hooks/layout.mts';
import * as receipts from '../stack/hooks/guard-ungated-commit-receipts.mts';
import { changedSince } from '../stack/hooks/guard-ungated-commit-steps-3.mts';
import type { UngatedCommitContext } from '../stack/hooks/guard-ungated-commit-context.mts';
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

// Item 4 (2026-12-18): an answered: pick before the review is measured against the files the commit takes in, and on an unborn
// HEAD that set is read off the empty tree, as the trivial bar reads it. The receipt comes from the real writer.
const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const PICK = 'Commit now (Recommended)';
// Whole-second time ahead of now, so the receipt stamped after the transcript is newer than every row in it.
const T = Math.ceil(Date.now() / 1000) * 1000 + 30000;
const forty = () => Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');

function unbornWith3Files(): { dir: string } {
  const dir = unborn();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  git(dir, 'add', '-A');
  return { dir };
}
// The transcript is written before the receipt: a receipt older than the session reads as absent.
function pickThenReview(dir: string): string {
  const at = (ms: number) => new Date(ms).toISOString();
  const rows = [
    { type: 'user', timestamp: at(T), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { answers: { 'Commit the change?': PICK } } },
    { type: 'assistant', timestamp: at(T + 10000), message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } },
    { type: 'assistant', timestamp: at(T + 15000), message: { content: [{ type: 'text', text: 'Findings: none' }] } },
  ];
  const tp = path.join(dir, 'item4.jsonl');
  fs.writeFileSync(tp, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  return tp;
}
function writeAnsweredReceipt(dir: string): void {
  const r = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'task-verify-code over the change', '--answered', PICK, '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', 'none'],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
}
function gateWithTranscript(dir: string, command: string, transcript: string) {
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'item4', tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: transcript }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  }));
}

test('item 4: an answered: pick before the review on an unborn HEAD, nothing changed after it, passes', () => {
  const { dir } = unbornWith3Files();
  const tp = pickThenReview(dir);
  writeAnsweredReceipt(dir);
  const r = gateWithTranscript(dir, 'git commit -m feat', tp);
  assert.equal(r.status, 0, r.stderr);
});
test('item 4: the same with a.txt changed after the pick is refused, naming a.txt', () => {
  const { dir } = unbornWith3Files();
  const tp = pickThenReview(dir);
  writeAnsweredReceipt(dir);
  fs.utimesSync(path.join(dir, 'a.txt'), (T + 5000) / 1000, (T + 5000) / 1000);
  const r = gateWithTranscript(dir, 'git commit -m feat', tp);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /a\.txt changed after it - ask again/);
});
test('item 4: changedSince throws when git fails for a reason other than an unborn HEAD', () => {
  const plain = fs.mkdtempSync(path.join(TMP, 'norepo-'));
  const ctx = { commitMatch: { index: 0 }, calls: [], root: plain, gitTop: plain, gitTimeout: () => 1000, gitTimedOut: () => false,
    gitSafe: (_argv: string[], opts: object) => [process.execPath, ['-e', 'process.exit(3)'], opts] } as unknown as UngatedCommitContext;
  assert.throws(() => changedSince(ctx, Date.now()));
});

// A git read inside the post-review edit check that fails without a timeout must refuse the commit. The stub fails the empty-tree read
// once the receipt's own unborn-branch check has run (`symbolic-ref --short HEAD`, no -q), which is the last read before that check.
test('item 4: a failed git read in the post-review edit check refuses the commit as unreadable, never exit 1', { skip: process.platform === 'win32' }, () => {
  const { dir } = unbornWith3Files();
  const tp = pickThenReview(dir);
  writeAnsweredReceipt(dir);
  const bin = fs.mkdtempSync(path.join(TMP, 'bin-'));
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const seen = path.join(bin, 'seen');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *' symbolic-ref --short HEAD') : > "${seen}";; esac\ncase "$*" in *hash-object*) [ -f "${seen}" ] && exit 128;; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'item4', tool_name: 'Bash', tool_input: { command: 'git commit -m feat' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  }));
  assert.ok(fs.existsSync(seen), 'the stub saw the receipt check reach the unborn-branch read');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /could not be read here/);
});
