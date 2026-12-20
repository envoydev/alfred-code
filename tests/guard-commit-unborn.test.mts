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
import { changedSince, editedAfterReview } from '../stack/hooks/guard-ungated-commit-steps-3.mts';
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

// The gate's git reads share one 8 s budget counted from its start (GIT_BUDGET_MS), and a read past it is refused with the
// retry text - the right answer on a busy machine, as in the full suite. A person runs the same commit again, so a call that
// expects a healthy git does the same, 3 tries in all. A real refusal carries other text and is never retried. Never wrap
// a call with a stub env: those cases test the retry refusal itself.
function untilNotRetry<T extends { status: number | null, stderr: string }>(call: () => T): T {
  let r = call();
  for (let tries = 1; tries < 3 && r.status === 2 && RETRY.test(r.stderr); tries++) r = call();
  return r;
}

function gate(dir: string, sid: string) {
  return untilNotRetry(() => legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash', tool_input: { command: 'git commit -m slice' }, cwd: dir, transcript_path: TYPED }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  })));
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
test('item 1: a startedAt that does not parse keeps the whole-tree bar', () => {
  const dir = unborn();
  record(dir, 's6', { startSha: '', startedAt: 'yesterday-ish' });
  assert.deepStrictEqual(run(dir, 's6', [5, 5, 6]), [0, 0, 0]);
});
test('item 1: a startedAt after the root commit (a timed-out start in an old repository) keeps the whole-tree bar', () => {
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
// The pick's time, 30 s ahead of the test's own start - never of the module's load: a slow runner spends that margin on
// the tests before, and files written after the pick then all read as changed after it (Windows CI, 2026-12-20).
const pickTime = () => Math.ceil(Date.now() / 1000) * 1000 + 30000;
const forty = () => Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');

function unbornWith3Files(): { dir: string } {
  const dir = unborn();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  git(dir, 'add', '-A');
  return { dir };
}
// The transcript is written before the receipt: a receipt older than the session reads as absent.
function pickThenReview(dir: string, T = pickTime()): string {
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
  const T = pickTime();
  const tp = pickThenReview(dir, T);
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
  assert.throws(() => changedSince(ctx, Date.now()), { status: 3 });
});

// A git read inside the post-review edit check that fails without a timeout must refuse the commit. The receipt carries `authorized:`, so
// the edit check is the first reader of the empty-tree set (an `answered:` pick reads it first in `changedSince`, and the call's cache
// serves the edit check after it). The stub fails the empty-tree read once the receipt's own unborn-branch check has run
// (`symbolic-ref --short HEAD`, no -q), which is the last read before that check.
test('item 4: a failed git read in the post-review edit check refuses the commit as unreadable, never exit 1', { skip: process.platform === 'win32' }, () => {
  const { dir } = unbornWith3Files();
  const tp = reviewedTranscript(dir, 'item4-edit', 10);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) touch(path.join(dir, f), 30);
  writeTypedReceipt(dir);
  const bin = fs.mkdtempSync(path.join(TMP, 'bin-'));
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const seen = path.join(bin, 'seen');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *' symbolic-ref --short HEAD') : > "${seen}";; esac\ncase "$*" in *hash-object*) [ -f "${seen}" ] && exit 128;; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  const plain = gateEnv(dir, 'item4', tp, {}, 'git commit -m feat');
  assert.equal(plain.status, 0, `the same commit with git answering passes: ${plain.stderr}`);
  const r = gateEnv(dir, 'item4', tp, { PATH: `${bin}${path.delimiter}${process.env.PATH}` }, 'git commit -m feat');
  assert.ok(fs.existsSync(seen), 'the stub saw the receipt check reach the unborn-branch read');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /could not be read here/);
});
// The same read with no shell stub, so every OS runs it: the empty-tree read answers 128 and editedAfterReview throws it to its caller,
// which refuses the commit (judgeReceipt's catch, held by the POSIX case above). Never an empty list, which would read as 'nothing changed'.
test('item 4: a failed empty-tree read in the post-review edit check refuses, on every OS', () => {
  const plain = fs.mkdtempSync(path.join(TMP, 'norepo-'));
  const ctx = { commitMatch: { index: 0 }, calls: [], root: plain, gitTop: plain, gitTimeout: () => 1000, gitTimedOut: () => false,
    gitSafe: (_argv: string[], opts: object) => [process.execPath, ['-e', 'process.exit(128)'], opts] } as unknown as UngatedCommitContext;
  assert.throws(() => editedAfterReview(ctx), { status: 128 });
});

// Deferred Part A ids of the last build (T2-m1, T2-m3, T3-m1, T3-m4, T4-m1, T4-m2, T4-m4): the gate's git-failure paths, pinned. A stub
// `git` first on the PATH either kills itself on the call it names (a signal and no status: the gate's timeout, at once, with the
// budget unspent) or exits 128 on it (any other failure). A POSIX stub, so Windows skips them.
const POSIX = { skip: process.platform === 'win32' && 'a POSIX stub git' };
const REAL_GIT = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
// A cut-off call, as a timeout leaves it: the process the guard started dies by a signal. A guard read through execSync starts
// `/bin/sh -c git ...`; macOS's sh execs git in its own place, but Linux's dash forks it, so a stub that kills only itself leaves dash
// to exit 137 - a failure, not a cut (CI ubuntu-24.04, 2026-12-20). So the stub kills a shell parent too, never any other parent.
const KILL = 'case "$(ps -o comm= -p $PPID)" in *sh) kill -9 $PPID;; esac; kill -9 $$';
// One shim: `caseBody` is the shell the stub runs first, then it hands every call that was not stopped to the real git. Returns the PATH
// env that puts the shim ahead of git.
function stubScript(caseBody: string): Record<string, string> {
  const bin = fs.mkdtempSync(path.join(TMP, 'stub-'));
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${caseBody}\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}
// A stub that acts on the call whose argv holds `words`, in that order.
function stubGit(words: string, how: 'kill' | 'fail'): Record<string, string> {
  return stubScript(`case " $* " in *" ${words} "*) ${how === 'kill' ? KILL : 'exit 128'};; esac`);
}
// A stub that exits 128 on the Nth call whose argv holds `words` only (a counter file beside it), every other call answering.
function stubGitNth(words: string, nth: number): Record<string, string> {
  const count = path.join(fs.mkdtempSync(path.join(TMP, 'count-')), 'count');
  return stubScript(`case " $* " in *" ${words} "*) n=$(cat "${count}" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "${count}"; [ $n -eq ${nth} ] && exit 128;; esac`);
}
function gateEnv(dir: string, sid: string, transcript: string, env: Record<string, string>, command = 'git commit -m slice') {
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: transcript }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env },
  }));
}
const RETRY = /Run the same commit again/;
const ledgerStarts = (dir: string, sid: string): string[] => fs.readFileSync(layout.statePath(dir, 'sessions', `trivial-${sid}`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.start).map((r) => r.start);

test('T2-m1: a record whose startSha is no string reads as no record, in both readers', () => {
  const bare = unborn();
  const bareExits = run(bare, 'm1a', [5, 5, 6]);
  const bareStarts = ledgerStarts(bare, 'm1a');
  const dir = unborn();
  record(dir, 'm1b', { startSha: 5, startedAt: BEFORE() });
  assert.deepStrictEqual(run(dir, 'm1b', [5, 5, 6]), bareExits, 'the same verdicts as no record');
  assert.deepStrictEqual(bareExits, [0, 0, 2]);
  assert.deepStrictEqual(ledgerStarts(dir, 'm1b'), bareStarts, 'the same ledger start row as no record');
  assert.deepStrictEqual(bareStarts, [EMPTY_SHA1]);
});

test('T2-m3: a rev-list timeout refuses the commit; another rev-list failure keeps the whole-tree bar', POSIX, () => {
  // the root commit is slice 1 (no env); the unborn-start record then makes slices 2 and 3 read `rev-list` for the start
  const sliceEnv = (dir: string, sid: string, n: number, env: Record<string, string>) => {
    const file = path.join(dir, 'a.txt');
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
    fs.appendFileSync(file, Array.from({ length: n }, (_, k) => `line ${have + k}\n`).join(''));
    git(dir, 'add', 'a.txt');
    const r = gateEnv(dir, sid, TYPED, env);
    if (r.status === 0) assert.equal(git(dir, 'commit', '-qm', 'slice').status, 0);
    return Number(r.status);
  };
  const timed = withRecord('m3a');
  assert.equal(slice(timed, 'm3a', 5), 0);
  const cut = stubGit('rev-list', 'kill');
  const r = (() => { fs.appendFileSync(path.join(timed, 'a.txt'), 'x\n'); git(timed, 'add', 'a.txt'); return gateEnv(timed, 'm3a', TYPED, cut); })();
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, RETRY, 'a rev-list the budget cut off is the gate\'s retry refusal');
  const failed = withRecord('m3b');
  assert.equal(slice(failed, 'm3b', 5), 0);
  const bad = stubGit('rev-list', 'fail');
  assert.deepStrictEqual([sliceEnv(failed, 'm3b', 5, bad), sliceEnv(failed, 'm3b', 6, bad)], [0, 0], 'a rev-list that fails otherwise keeps the whole-tree bar');
  const clean = withRecord('m3c');
  assert.deepStrictEqual(run(clean, 'm3c', [5, 5, 6]), [0, 0, 2], 'with git answering the cumulative bar refuses the third');
});

// An unborn repository holding three staged files named `names`, and an answered: receipt for them. Returns the dir and its transcript.
function unbornAnswered(): { dir: string, tp: string } {
  const { dir } = unbornWith3Files();
  const tp = pickThenReview(dir);
  writeAnsweredReceipt(dir);
  return { dir, tp };
}
const receiptFile = (dir: string) => layout.statePath(dir, 'approvals', 'COMMIT-GATE');

test('T3-m1: a symbolic-ref --short HEAD timeout refuses the commit; another failure names the problem', POSIX, () => {
  const { dir, tp } = unbornAnswered();
  assert.equal(untilNotRetry(() => gateEnv(dir, 'item4', tp, {}, 'git commit -m feat')).status, 0, 'with git answering the commit passes');
  const cut = gateEnv(dir, 'item4', tp, stubGit('symbolic-ref --short HEAD', 'kill'), 'git commit -m feat');
  assert.equal(cut.status, 2, cut.stderr);
  assert.match(cut.stderr, RETRY);
  const bad = gateEnv(dir, 'item4', tp, stubGit('symbolic-ref --short HEAD', 'fail'), 'git commit -m feat');
  assert.equal(bad.status, 2, bad.stderr);
  assert.match(bad.stderr, /the branch HEAD names could not be read \(git symbolic-ref --short HEAD failed\)/);
});

test('T3-m1: a for-each-ref timeout refuses the commit; another failure names the problem', POSIX, () => {
  const { dir, tp } = unbornAnswered();
  // an older writer's receipt: no unborn-branch: line, so the refs are read instead
  const file = receiptFile(dir);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').filter((l) => !/^unborn-branch:/.test(l)).join('\n'));
  assert.equal(untilNotRetry(() => gateEnv(dir, 'item4', tp, {}, 'git commit -m feat')).status, 0, 'with git answering, no ref holds a commit and the commit passes');
  const cut = gateEnv(dir, 'item4', tp, stubGit('for-each-ref', 'kill'), 'git commit -m feat');
  assert.equal(cut.status, 2, cut.stderr);
  assert.match(cut.stderr, RETRY);
  const bad = gateEnv(dir, 'item4', tp, stubGit('for-each-ref', 'fail'), 'git commit -m feat');
  assert.equal(bad.status, 2, bad.stderr);
  assert.match(bad.stderr, /the refs could not be read \(git for-each-ref failed\)/);
});

// A transcript with the user's 'commit it' and one review of the code, times given in minutes before now; the files' mtimes are set by the caller.
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
function reviewedTranscript(dir: string, name: string, reviewMin: number): string {
  const rows = [
    { type: 'user', timestamp: ago(reviewMin + 2), message: { role: 'user', content: 'commit it' } },
    { type: 'assistant', timestamp: ago(reviewMin), message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } },
    { type: 'assistant', timestamp: ago(reviewMin - 0.5), message: { content: [{ type: 'text', text: 'Findings: none' }] } },
  ];
  const tp = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(tp, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  return tp;
}
function writeTypedReceipt(dir: string, verified = 'task-verify-code over the change'): void {
  const r = spawnSync(process.execPath, [HELPER, 'commit', '--verified', verified, '--authorized', 'commit it', '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', 'none'],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
}
const touch = (file: string, minAgo: number) => { const t = (Date.now() - minAgo * 60_000) / 1000; fs.utimesSync(file, t, t); };

test('T3-m4: a barBase non-timeout throw on an unborn HEAD still refuses an over-count commit', POSIX, () => {
  const { dir } = unbornWith3Files();
  const tp = reviewedTranscript(dir, 'm4', 10);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) touch(path.join(dir, f), 30);
  writeTypedReceipt(dir); // spec: 3 files
  fs.writeFileSync(path.join(dir, 'd.txt'), forty()); touch(path.join(dir, 'd.txt'), 30);
  git(dir, 'add', 'd.txt');
  const plain = gateEnv(dir, 'm4', tp, {}, 'git commit -m feat');
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /claims 3 file\(s\) but this commit takes in 4/, 'with git answering, the count is what refuses');
  const bad = gateEnv(dir, 'm4', tp, stubGit('hash-object', 'fail'), 'git commit -m feat');
  assert.equal(bad.status, 2, bad.stderr);
  assert.match(bad.stderr, /could not be measured here/, 'the unmeasured first commit is gated, never let through');
  // the bar's own read (call 1) and the edit check's (call 3) answer; only the receipt judge's read of the empty tree (call 2) fails
  const judge = gateEnv(dir, 'm4', tp, stubGitNth('hash-object', 2), 'git commit -m feat');
  assert.equal(judge.status, 2, `a failed empty-tree read in the receipt judge let the over-count commit through: ${judge.stderr}`);
  assert.match(judge.stderr, /the empty tree this first commit is measured against could not be read here/);
});

test('T4-m2: editedAfterReview refuses a file changed after the review on an unborn HEAD', () => {
  const dir = unborn();
  for (const f of ['a.js', 'b.js', 'c.js']) fs.writeFileSync(path.join(dir, f), forty());
  git(dir, 'add', '-A');
  const tp = reviewedTranscript(dir, 'm2', 10);
  for (const f of ['b.js', 'c.js']) touch(path.join(dir, f), 20);
  touch(path.join(dir, 'a.js'), 20);
  writeTypedReceipt(dir);
  assert.equal(gateEnv(dir, 'm2', tp, {}, 'git commit -m feat').status, 0, 'every file older than the review: the commit passes');
  touch(path.join(dir, 'a.js'), 5);
  const r = gateEnv(dir, 'm2', tp, {}, 'git commit -m feat');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /a\.js changed after the last review of the code covering it started/);
  assert.doesNotMatch(r.stderr, /b\.js|c\.js/);
});

test('T4-m4: a swallowed git failure in versionsCommitted or stagedBlob does not pass a file changed after the review', POSIX, () => {
  const dir = seededAt('2026-01-01T00:00:00Z');
  const a = path.join(dir, 'a.js');
  const reviewed = `${forty()}\n`;
  fs.writeFileSync(a, 'seed\n'); git(dir, 'add', 'a.js');
  spawnSync('git', ['-C', dir, 'commit', '-qm', 'one'], { env: { ...process.env } });
  fs.writeFileSync(a, reviewed); // 40 lines over HEAD: past the trivial bar, so the receipt is judged
  const sid = 'm4b';
  const rows = [
    { type: 'user', timestamp: ago(62), message: { role: 'user', content: 'commit it' } },
    { type: 'assistant', timestamp: ago(60), message: { content: [{ type: 'tool_use', id: 'r0', name: 'Skill', input: { skill: 'review-code' } }] } },
    { type: 'assistant', timestamp: ago(59), message: { content: [{ type: 'text', text: 'Findings: none' }] } },
  ];
  const tp = path.join(dir, 'm4b.jsonl');
  fs.writeFileSync(tp, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  // the review starts: its snapshot holds the work tree's bytes
  const start = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-fresh-session-start.js')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sid, cwd: dir, tool_name: 'Skill', tool_use_id: 'r0', tool_input: { skill: 'review-code' } }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  });
  assert.equal(start.status, 0, start.stderr);
  // then an unreviewed version is staged and the reviewed text put back in the tree
  fs.writeFileSync(a, `${reviewed}unreviewed edit\n`); git(dir, 'add', 'a.js');
  fs.writeFileSync(a, reviewed); touch(a, 10);
  writeTypedReceipt(dir, 'review-code over the change');
  const gate = (env: Record<string, string> = {}) => gateEnv(dir, sid, tp, env, 'git commit -m feat');
  const plain = gate();
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /a\.js changed after the last review of the code covering it started/, 'with git answering, the staged version no review saw is refused');
  const bad = gate(stubGit('cat-file', 'fail'));
  assert.equal(bad.status, 2, `a failed staged read let the commit through: ${bad.stderr}`);
  assert.match(bad.stderr, /could not be read here/, 'the refusal names the unread files');
});

test('T4-m4: a staged removal still reads as a removal when cat-file fails', POSIX, () => {
  const dir = seededAt('2026-01-01T00:00:00Z');
  fs.writeFileSync(path.join(dir, 'gone.js'), forty()); git(dir, 'add', 'gone.js');
  spawnSync('git', ['-C', dir, 'commit', '-qm', 'two'], { env: { ...process.env } });
  git(dir, 'rm', '-q', 'gone.js');
  const tp = reviewedTranscript(dir, 'm4c', 10);
  writeTypedReceipt(dir);
  assert.equal(gateEnv(dir, 'm4c', tp, {}, 'git commit -m feat').status, 0, 'with git answering, a staged removal commits under its receipt');
  const bad = gateEnv(dir, 'm4c', tp, stubGit('cat-file', 'fail'), 'git commit -m feat');
  assert.equal(bad.status, 0, bad.stderr);
});

// Final fix wave (kg-findings, finding 1): the commit gate's count checks and its receipt-time check used to read a git failure that is
// not a timeout as 'nothing to measure' and skip themselves. A stub `git` that logs each call to `trace` and exits 128 on the Nth call
// whose argv holds `words` fails ONLY the measuring read, so the guards before it answer as with a healthy git.
function stubGitTraced(words: string, nth: number): { env: Record<string, string>, trace: string } {
  const bin = fs.mkdtempSync(path.join(TMP, 'stub-'));
  const count = path.join(bin, 'count');
  const trace = path.join(bin, 'trace');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$*" >> "${trace}"\ncase " $* " in *" ${words} "*) n=$(cat "${count}" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "${count}"; [ $n -eq ${nth} ] && exit 128;; esac\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
  return { env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` }, trace };
}
const MEASURE = '--numstat -z'; // the call `measure` makes for the files a commit takes in (`diff --cached --numstat -z`); the bar's own read spells `-z` first
// An unborn repository with a.txt, b.txt and c.txt (prose, which the receipt-time check skips) and d.js staged (4 files), a reviewed transcript and a typed receipt; `edit` rewrites the receipt before the gate reads it.
function overCountSetup(name: string, extra: string[], edit: (text: string) => string): { dir: string, tp: string } {
  const { dir } = unbornWith3Files();
  const tp = reviewedTranscript(dir, name, 10);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) touch(path.join(dir, f), 30);
  fs.writeFileSync(path.join(dir, 'd.js'), forty()); touch(path.join(dir, 'd.js'), 30);
  git(dir, 'add', 'd.js');
  const r = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'task-verify-code over the change', '--authorized', 'commit it', '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', 'none', ...extra],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
  const file = receiptFile(dir);
  fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
  return { dir, tp };
}
// How many calls with `words` a healthy run makes, from the trace of a run that fails none.
const callsWith = (trace: string, words: string) => fs.readFileSync(trace, 'utf8').split('\n').filter((l) => ` ${l} `.includes(` ${words} `)).length;
const GIT_FAILED = /could not be measured here - git failed/;

test('final wave F1: a spec: count under what the commit takes in is refused when the measuring git read fails without a timeout', POSIX, () => {
  const { dir, tp } = overCountSetup('f1a', [], (t) => t.replace(/^spec: \d+ files?/m, 'spec: 3 files'));
  const probe = stubGitTraced(MEASURE, 0); // never fails: the trace says which call is which
  const plain = gateEnv(dir, 'f1a', tp, probe.env, 'git commit -m feat');
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /claims 3 file\(s\) but this commit takes in 4/, 'with git answering, the count refuses');
  assert.equal(callsWith(probe.trace, MEASURE), 2, 'a refused healthy run reads the files twice: the bar, then the spec: count it refuses at - so call 2 is that site');
  const stub = stubGitTraced(MEASURE, 2);
  const r = gateEnv(dir, 'f1a', tp, stub.env, 'git commit -m feat');
  assert.ok(callsWith(stub.trace, MEASURE) >= 2, 'the stub reached call 2, the one it fails');
  assert.equal(r.status, 2, `a failed measuring read let the over-count commit through: ${r.stderr}`);
  assert.match(r.stderr, GIT_FAILED);
  assert.match(r.stderr, /spec: count/);
});

test('final wave F1: a security: over <N> files count under what the commit takes in is refused when the measuring git read fails without a timeout', POSIX, () => {
  const { dir, tp } = overCountSetup('f1b', ['--security', 'auth ok, secrets ok, injection ok, data-access n/a'], (t) => t.replace(/over \d+ files?/, 'over 3 files'));
  const probe = stubGitTraced(MEASURE, 0);
  const plain = gateEnv(dir, 'f1b', tp, probe.env, 'git commit -m feat');
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /security: covered 3 file\(s\) but this commit takes in 4/, 'with git answering, the security count refuses');
  assert.equal(callsWith(probe.trace, MEASURE), 3, 'a refused healthy run reads the files three times: the bar, the spec: count, then the security count it refuses at - so call 3 is that site');
  const stub = stubGitTraced(MEASURE, 3);
  const r = gateEnv(dir, 'f1b', tp, stub.env, 'git commit -m feat');
  assert.ok(callsWith(stub.trace, MEASURE) >= 3, 'the stub reached call 3, the one it fails');
  assert.equal(r.status, 2, `a failed measuring read let the under-counted security half through: ${r.stderr}`);
  assert.match(r.stderr, GIT_FAILED);
  assert.match(r.stderr, /security: count/);
});

test('final wave F1: the receipt-time check refuses when the measuring git read fails without a timeout, under a carried review', POSIX, () => {
  const { dir, tp } = overCountSetup('f1c', ['--carried', 'cycle-1, reviewed 2026-12-01'], (t) => t);
  touch(path.join(dir, 'd.js'), -10); // d.js is edited 10 minutes AFTER the receipt was written
  const probe = stubGitTraced(MEASURE, 0);
  const plain = gateEnv(dir, 'f1c', tp, probe.env, 'git commit -m feat');
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /d\.js changed after this receipt was written/, 'with git answering, the later edit refuses');
  assert.equal(callsWith(probe.trace, MEASURE), 3, 'a refused healthy run reads the files three times: the bar, the spec: count, then the receipt-time check it refuses at - so call 3 is that site');
  const stub = stubGitTraced(MEASURE, 3);
  const r = gateEnv(dir, 'f1c', tp, stub.env, 'git commit -m feat');
  assert.ok(callsWith(stub.trace, MEASURE) >= 3, 'the stub reached call 3, the one it fails');
  assert.equal(r.status, 2, `a failed measuring read skipped the receipt-time check: ${r.stderr}`);
  assert.match(r.stderr, GIT_FAILED);
  assert.match(r.stderr, /receipt/);
});

test('final wave F1: a timeout in the measuring read still refuses through the retry text, not the named problem', POSIX, () => {
  const { dir, tp } = overCountSetup('f1d', [], (t) => t.replace(/^spec: \d+ files?/m, 'spec: 3 files'));
  const bin = fs.mkdtempSync(path.join(TMP, 'stub-'));
  const count = path.join(bin, 'count');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ${MEASURE} "*) n=$(cat "${count}" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "${count}"; [ $n -eq 2 ] && kill -9 $$;; esac\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
  const r = gateEnv(dir, 'f1d', tp, { PATH: `${bin}${path.delimiter}${process.env.PATH}` }, 'git commit -m feat');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, RETRY);
});

// Deferred minor (prompt-closable, task 2): the trivial-ledger reader read a git failure that is not a timeout as 'no earlier rows' and
// returned [], so the cumulative bar fell back to the one commit's own set - looser than the ledger says. It now refuses like the other measuring reads.
const LEDGER_READ = '--name-only -z'; // the reader's own call: `diff --name-only -z <start> HEAD` (the staged-blob read spells `--no-renames` between the two)
// Appends n lines to a.txt and stages them: the next slice of the session.
function stageSlice(dir: string, n: number): void {
  const file = path.join(dir, 'a.txt');
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
  fs.appendFileSync(file, Array.from({ length: n }, (_, k) => `line ${have + k}\n`).join(''));
  git(dir, 'add', 'a.txt');
}
function ledgerReadSetup(sid: string): string {
  const dir = withRecord(sid);
  assert.deepStrictEqual(run(dir, sid, [5, 5]), [0, 0], 'two slices under the bar, each recorded as a trivial row');
  stageSlice(dir, 6); // the third slice: 16 lines in all, past the bar of 15
  return dir;
}

test('prompt-closable T2: a failed trivial-ledger read refuses the commit instead of leaving the earlier rows out', POSIX, () => {
  const dir = ledgerReadSetup('t2a');
  const probe = stubGitTraced(LEDGER_READ, 0); // never fails: the trace says how often the reader runs
  const plain = gateEnv(dir, 't2a', TYPED, probe.env);
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /does not hold|without the pre-commit gate receipt/, 'with git answering, the earlier rows put the third slice past the bar');
  assert.equal(callsWith(probe.trace, LEDGER_READ), 1, 'the reader runs once for the commit: call 1 is its read');
  const stub = stubGitTraced(LEDGER_READ, 1);
  const r = gateEnv(dir, 't2a', TYPED, stub.env);
  assert.ok(callsWith(stub.trace, LEDGER_READ) >= 1, 'the stub reached the reader call it fails');
  assert.equal(r.status, 2, `a failed ledger read loosened the bar and let the commit through: ${r.stderr}`);
  assert.match(r.stderr, GIT_FAILED);
  assert.match(r.stderr, /Blocked: git commit/);
});

test('prompt-closable T2: a timeout in the trivial-ledger read still refuses through the retry text', POSIX, () => {
  const dir = ledgerReadSetup('t2b');
  const r = gateEnv(dir, 't2b', TYPED, stubGit(LEDGER_READ, 'kill'));
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, RETRY);
});

// Deferred minors (prompt-closable, task 4, batch 1): the session-start reads. `sessionStart` read `merge-base` and `pinnedStart` read
// `rev-parse HEAD` with a bare catch, so a timeout there returned no start and the bar was measured without the session's earlier
// trivial commits - a looser bar. A timeout now refuses the commit with the retry text, a merge-base that failed otherwise is refused
// as unmeasured, and a merge-base that ran and found no common history (exit 1) keeps today's verdict.
// A born repository whose session record pins a start that is no ancestor of HEAD, so the gate must read `merge-base <start> HEAD`.
// `kind`: 'side' - a commit beside HEAD that shares the seed with it; 'orphan' - a root commit that shares nothing with HEAD.
function rewrittenStart(sid: string, kind: 'side' | 'orphan'): string {
  const dir = seededAt(BEFORE());
  const tree = git(dir, 'rev-parse', 'HEAD^{tree}').stdout.trim();
  const parent = kind === 'side' ? ['-p', git(dir, 'rev-parse', 'HEAD').stdout.trim()] : [];
  const start = git(dir, 'commit-tree', tree, ...parent, '-m', 'elsewhere').stdout.trim();
  record(dir, sid, { startSha: start, startedAt: BEFORE() });
  return dir;
}
// A stub that acts on a `merge-base` call: `ancestor` picks the `--is-ancestor` one or the plain one. `how`: kill (a timeout) or exit 128.
function stubMergeBase(ancestor: boolean, how: 'kill' | 'fail'): Record<string, string> {
  const act = how === 'kill' ? KILL : 'exit 128';
  const hit = ancestor ? '*" merge-base --is-ancestor "*' : '*" merge-base "*';
  const skip = ancestor ? '' : ` case " $* " in *" --is-ancestor "*) exec "${REAL_GIT}" "$@";; esac;`;
  return stubScript(`case " $* " in ${hit})${skip} ${act};; esac`);
}
function sliceWith(dir: string, sid: string, n: number, env: Record<string, string>): number {
  const file = path.join(dir, 'a.txt');
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
  fs.appendFileSync(file, Array.from({ length: n }, (_, k) => `line ${have + k}\n`).join(''));
  git(dir, 'add', 'a.txt');
  const r = gateEnv(dir, sid, TYPED, env);
  if (r.status === 0) assert.equal(git(dir, 'commit', '-qm', 'slice').status, 0);
  return Number(r.status);
}

test('prompt-closable T4 B1: with git answering, a rewritten start is read from merge-base and the third slice is refused', POSIX, () => {
  const dir = rewrittenStart('b1a', 'side');
  assert.deepStrictEqual([5, 5, 6].map((n) => sliceWith(dir, 'b1a', n, {})), [0, 0, 2]);
});

test('prompt-closable T4 B1: a timeout in the merge-base read of the session start refuses with the retry text', POSIX, () => {
  const dir = rewrittenStart('b1b', 'side');
  assert.equal(sliceWith(dir, 'b1b', 5, {}), 0);
  fs.appendFileSync(path.join(dir, 'a.txt'), 'x\n'); git(dir, 'add', 'a.txt');
  const r = gateEnv(dir, 'b1b', TYPED, stubMergeBase(false, 'kill'));
  assert.equal(r.status, 2, `a timed-out merge-base left the bar loose: ${r.stderr}`);
  assert.match(r.stderr, RETRY);
});

test('prompt-closable T4 B1: a timeout in the is-ancestor read of the session start refuses with the retry text', POSIX, () => {
  const dir = rewrittenStart('b1c', 'side');
  assert.equal(sliceWith(dir, 'b1c', 5, {}), 0);
  fs.appendFileSync(path.join(dir, 'a.txt'), 'x\n'); git(dir, 'add', 'a.txt');
  const r = gateEnv(dir, 'b1c', TYPED, stubMergeBase(true, 'kill'));
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, RETRY);
});

test('prompt-closable T4 B1: a merge-base that fails without a timeout is refused as unmeasured', POSIX, () => {
  const dir = rewrittenStart('b1d', 'side');
  assert.equal(sliceWith(dir, 'b1d', 5, {}), 0);
  fs.appendFileSync(path.join(dir, 'a.txt'), 'x\n'); git(dir, 'add', 'a.txt');
  const r = gateEnv(dir, 'b1d', TYPED, stubMergeBase(false, 'fail'));
  assert.equal(r.status, 2, `a failed merge-base left the bar loose: ${r.stderr}`);
  assert.match(r.stderr, GIT_FAILED);
});

test('prompt-closable T4 B1: a start that shares no history with HEAD (merge-base exit 1) keeps today\'s verdict, no refusal', POSIX, () => {
  const dir = rewrittenStart('b1e', 'orphan');
  assert.deepStrictEqual([5, 5, 6].map((n) => sliceWith(dir, 'b1e', n, {})), [0, 0, 0], 'no common history: the whole-tree bar, as before');
});

test('prompt-closable T4 B1: a timeout in the rev-parse that pins the ledger start refuses with the retry text', POSIX, () => {
  const dir = seededAt(BEFORE()); // no history record: the ledger pins HEAD at the first judged commit
  fs.appendFileSync(path.join(dir, 'a.txt'), 'x\n'); git(dir, 'add', 'a.txt');
  const r = gateEnv(dir, 'b1f', TYPED, stubGit('rev-parse HEAD', 'kill'));
  assert.equal(r.status, 2, `a timed-out pin read let the commit through: ${r.stderr}`);
  assert.match(r.stderr, RETRY);
});

// Fix round 1 (task 4 review, I1): the history record pins the start from CLAUDE_PROJECT_DIR's HEAD, but the gate runs git in the commit's own
// top. In a nested clone, a submodule or a workspace sibling that sha is no object there: `merge-base --is-ancestor` exits 128 ('Not a valid
// commit name'). That is no failure of git, only a start this repo does not hold, so it reads as no start (the whole-tree bar), as before B1.
// A timeout in the same read still refuses.
function nestedCommit(sid: string): { outer: string, nested: string } {
  const outer = seededAt(BEFORE());
  const elsewhere = seededAt(BEFORE());
  record(outer, sid, { startSha: git(elsewhere, 'rev-parse', 'HEAD').stdout.trim(), startedAt: BEFORE() });
  const nested = path.join(outer, 'nested');
  fs.mkdirSync(nested);
  git(nested, 'init', '-q');
  git(nested, 'config', 'user.email', 't@example.com');
  git(nested, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(nested, 'seed.txt'), 'seed\n');
  git(nested, 'add', 'seed.txt');
  assert.equal(git(nested, 'commit', '-qm', 'seed').status, 0);
  fs.appendFileSync(path.join(nested, 'seed.txt'), 'one\n');
  git(nested, 'add', 'seed.txt');
  return { outer, nested };
}
function gateNested(outer: string, nested: string, sid: string, env: Record<string, string> = {}) {
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash', tool_input: { command: 'git commit -m slice' }, cwd: nested, transcript_path: TYPED }),
    cwd: nested, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: outer, ...env },
  }));
}

test('prompt-closable T4 fix1: a start sha the commit\'s own repo does not hold (a nested repo) keeps the whole-tree bar - [5, 5, 6] slices each pass', POSIX, () => {
  const { outer, nested } = nestedCommit('f1a');
  const first = gateNested(outer, nested, 'f1a');
  assert.equal(first.status, 0, `a nested repo's small commit was refused: ${first.stderr}`);
  assert.equal(git(nested, 'commit', '-qm', 'one').status, 0);
  // no start, so no cumulative count applies: each slice is measured alone, and the third (6 lines) is no more than the bar allows alone
  const exits = [5, 5, 6].map((n) => {
    fs.appendFileSync(path.join(nested, 'seed.txt'), Array.from({ length: n }, (_, k) => `line ${k}\n`).join(''));
    git(nested, 'add', 'seed.txt');
    const r = gateNested(outer, nested, 'f1a');
    if (r.status === 0) assert.equal(git(nested, 'commit', '-qm', 'slice').status, 0);
    return r.status;
  });
  assert.deepStrictEqual(exits, [0, 0, 0], 'no start: no earlier slice counts');
});

test('prompt-closable T4 fix1: a timeout in the is-ancestor read of a nested repo still refuses with the retry text', POSIX, () => {
  const { outer, nested } = nestedCommit('f1b');
  const r = gateNested(outer, nested, 'f1b', stubMergeBase(true, 'kill'));
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, RETRY);
});

// PC-M3: an is-ancestor read that exits 128 is told apart by one more read, `rev-parse --verify --quiet <sha>^{commit}`: exit 1 means the
// repository holds no such object (a nested repo, a sibling) and keeps the whole-tree bar; any other failure - a corrupt object here - leaves
// the start unmeasured, and the commit is refused as such. No stub: the object is real and its file is overwritten.
test('PC-M3: a corrupt repo refuses, an absent start keeps the bar', () => {
  const dir = seededAt(BEFORE());
  const tree = git(dir, 'rev-parse', 'HEAD^{tree}').stdout.trim();
  const start = git(dir, 'commit-tree', tree, '-p', git(dir, 'rev-parse', 'HEAD').stdout.trim(), '-m', 'side').stdout.trim();
  record(dir, 'm3a', { startSha: start, startedAt: BEFORE() });
  const object = path.join(dir, '.git', 'objects', start.slice(0, 2), start.slice(2));
  fs.chmodSync(object, 0o644);
  fs.writeFileSync(object, 'not a zlib stream');
  fs.appendFileSync(path.join(dir, 'a.txt'), 'x\n');
  git(dir, 'add', 'a.txt');
  const corrupt = gate(dir, 'm3a');
  assert.equal(corrupt.status, 2, `a corrupt start object left the bar loose: ${corrupt.stderr}`);
  assert.match(corrupt.stderr, GIT_FAILED);
  const { outer, nested } = nestedCommit('m3b');
  const absent = gateNested(outer, nested, 'm3b');
  assert.equal(absent.status, 0, `an absent start object refused a nested repo's small commit: ${absent.stderr}`);
});

// DL-T4-m3: the empty-tree set is measured once for the call. The stub logs each git call; the passing item 4 case makes 5 `diff --cached
// --numstat -z` reads without the cache (the answered: check, the post-review edit check, the count and bar reads) and 4 with it.
test('item 4: an unborn answered: commit measures the empty-tree set once', { skip: process.platform === 'win32' }, () => {
  const { dir } = unbornWith3Files();
  const tp = pickThenReview(dir);
  writeAnsweredReceipt(dir);
  const bin = fs.mkdtempSync(path.join(TMP, 'bin-'));
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const trace = path.join(bin, 'trace');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$*" >> "${trace}"\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'item4', tool_name: 'Bash', tool_input: { command: 'git commit -m feat' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  }));
  assert.equal(r.status, 0, r.stderr);
  const sets = fs.readFileSync(trace, 'utf8').split('\n').filter((l) => l.endsWith('diff --cached --numstat -z'));
  assert.equal(sets.length, 4, sets.join('\n'));
});
