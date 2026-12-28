// Behavior tests for the commit and push gate (stack/hooks/guard-ungated-commit.js): the receipt's lines (head, spec,
// scope, format, findings, security and the user's consent or waiver), the review proof it reads from the transcript
// and the review snapshots, the staged scan, and how git calls, aliases and carried scripts are found in a command. Each
// case pins a real measured defect - both directions, since a false positive here is as costly as the miss it replaces.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
// Non-English text is generated from code points (foreignWords): no other language is written into this repo's code.
import { REVIEW_ROW, foreignWords, isolateHookSuite, legacyBlock, reviewedTranscript, userPick, blockText } from '../scripts/hook-test-env.mts';
import { loadManifest } from '../scripts/install/manifest.mts';
import { gitTimedOut } from '../stack/hooks/guard-ungated-commit-block.mts';
import { GIT_BUDGET_MS } from '../stack/hooks/guard-ungated-commit-constants.mts';
import { must } from '../scripts/test-assert.mts';
import { realLong } from '../scripts/test-paths.mts';
import { forty, runIn, scratchRepo } from './auto-run-fixture.mts';
import { ask as askAway, picked } from './auto-run-away-fixture.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { hookCpuMs } from './cpu-fixture.mts';
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
// ownTmp: the suite and every hook it spawns make their temp dirs under one dir of their own, removed after the run.
isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';

type Payload = Record<string, unknown>;
type Row = Record<string, unknown>;
interface HookRun { status: number | null; stdout: string; stderr: string }
type Git = (...a: string[]) => SpawnSyncReturns<string>;
type Env = Record<string, string>;
type PerGateRows = Array<[string, number, number]>;
interface ReceiptPieces { first?: string, auth?: string | null, head?: string | null, spec?: string | null, probe?: string | null, scope?: string | null, format?: string | null, findings?: string | null, security?: string | null, carried?: string | null }
type RunOpts = Omit<SpawnSyncOptionsWithStringEncoding, 'encoding'>;

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-commit-gate-'));

// Pin an empty account dir and a scratch project root for the whole run - a real machine's
// account settings and this checkout's own `.alfred/statistics/hook-blocks/` must never be touched by
// a test run (the same containment guard-hooks.test.mts's head applies).
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
delete process.env.ALFRED_CODE_CONTEXT_WINDOW_DEFAULT;
process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));
// A session where a review ran: every commit receipt needs one since 2026-10-22, so a case judging another of its lines
// runs the guard over this transcript unless it hands its own.
// The user typed 'commit it': a trivial commit needs that word too (N01, 2026-11-27).
const REVIEWED_TYPED = JSON.stringify({ type: 'user', timestamp: '2026-11-27T09:00:00Z', message: { role: 'user', content: 'commit it' } });
const REVIEWED = reviewedTranscript(TMP, [REVIEWED_TYPED]);

const gateFull = (dir: string, command: string, env: Env = {}) => runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command }, transcript_path: REVIEWED }, {
  env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env }, cwd: dir,
});
const gateIn = (dir: string, command: string, env: Env = {}) => gateFull(dir, command, env).status;

// A clone with a real upstream, so `git log @{u}..HEAD` / `git diff @{u}..HEAD` answer - the
// PUSH-GATE cases need both the nothing-to-publish exemption and the scope check's diff source.
function pushRepo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')], { encoding: 'utf8' });
  const dir = path.join(base, 'repo');
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir], { encoding: 'utf8' });
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
  return { dir, git };
}
// Whether this git cannot make a 64-hex repository (the skip reason), else false.
const sha256ScratchSkip = (): string | false => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sha256-probe-')); const ok = spawnSync('git', ['init', '-q', '--object-format=sha256', d]).status === 0; fs.rmSync(d, { recursive: true, force: true }); return ok ? false : 'git lacks --object-format=sha256'; };
// The commit receipt's formatter line (audit 2026-10-10 C18): every COMMIT-GATE fixture carries it.
const FMT_LINE = 'format: npx prettier --check - clean over 3 staged files';
const FMT = `${FMT_LINE}\nfindings: none`;
const headOf = (dir: string) => spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

// The conformant PUSH-GATE body, and the pieces each case overrides.
function pushReceipt(head: string, over: ReceiptPieces = {}) {
  return [
    over.first || 'VERIFIED the release',
    over.auth === null ? null : (over.auth || 'authorized: "push it"'),
    over.head === null ? null : `head: ${over.head || head}`,
    over.spec === null ? null : (over.spec || 'spec: 2 commits'),
    over.probe === null ? null : (over.probe || 'live-probe: `nx affected -t test` 40/40'),
    over.scope === null ? null : over.scope,
  ].filter((l) => l != null).join('\n') + '\n';
}
// An authorized: quote counts only as the user's own words (C3, 2026-11-27), so the user typed each quote a receipt of this
// suite carries. The rows open a transcript, dated before everything else in it, so no typed-turn order changes.
const typedQuotes = new Set(['commit it', 'push it', 'commit and push']);
const typedQuoteRows = () => [...typedQuotes].map((text) => JSON.stringify({ type: 'user', timestamp: '2000-01-01T00:00:00Z', message: { role: 'user', content: text } }));
const typeQuoteOf = (body: string) => {
  for (const m of String(body).matchAll(/^(?:authorized:|WAIVED -|(?:format|findings): (?:skipped|WAIVED) -)\s*"(.*)"\s*$/gm)) {
    const said = m[1] as string;
    if (typedQuotes.has(said)) continue;
    typedQuotes.add(said);
    typeQuotes();
  }
};
// Some rows quote a hold, so the last of them asks for the push again: the newest word on a push is a yes.
const PUSH_AGAIN = JSON.stringify({ type: 'user', timestamp: '2000-01-01T00:00:00Z', message: { role: 'user', content: 'push it' } });
const typeQuotes = () => fs.writeFileSync(REVIEWED, `${[REVIEW_ROW, ...typedQuoteRows(), PUSH_AGAIN, REVIEWED_TYPED].join('\n')}\n`);
typeQuotes();
const writeReceipt = (dir: string, name: string, body: string) => {
  const flow = path.join(dir, '.alfred', 'docs', 'flow');
  fs.mkdirSync(flow, { recursive: true });
  fs.writeFileSync(path.join(flow, name), body);
  typeQuoteOf(body);
};
// 2.8.0 layout: where every hook writes a receipt now; the pre-2.8.0 flow/ above is still read for the 2.x line.
const writeStateReceipt = (dir: string, name: string, body: string) => {
  const file = path.join(dir, '.alfred', 'state', 'approvals', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  typeQuoteOf(body);
  return file;
};

// ---------------------------------------------------------------------------------------------
// 1. gate-receipt-probe-scope
// ---------------------------------------------------------------------------------------------
test('guard-ungated-commit: a push whose diff spans two projects needs a scope: line that covers both', () => {
  const { dir, git } = pushRepo();
  fs.mkdirSync(path.join(dir, 'apps', 'auth'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'apps', 'consumer'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'apps', 'auth', 'a.ts'), forty());
  fs.writeFileSync(path.join(dir, 'apps', 'consumer', 'b.ts'), forty());
  git('add', '-A'); git('commit', '-qm', 'feat: auth + consumer');
  const head = headOf(dir);

  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { scope: null }));
  const noScope = gateFull(dir, 'git push');
  assert.equal(noScope.status, 2, 'no scope: line at all - the probe ran something and never said what it covered');
  assert.match(noScope.stderr, /auth.*consumer|consumer.*auth/, 'names the touched projects');

  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { scope: 'scope: nx test auth' }));
  const narrow = gateFull(dir, 'git push');
  assert.equal(narrow.status, 2, 'a probe scoped to one project against a two-project diff is blocked');
  assert.match(narrow.stderr, /consumer/, 'names the project the probe never ran');

  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { scope: 'scope: nx test auth, nx build consumer' }));
  assert.equal(gateIn(dir, 'git push'), 0, 'a scope naming every touched project passes');

  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { scope: 'scope: workspace' }));
  assert.equal(gateIn(dir, 'git push'), 0, 'a workspace-scope probe passes whatever the diff touches');
});

// ---------------------------------------------------------------------------------------------
// The push gate refuses a `wip:` commit onto a branch that is not wip/ (spec 2026-12-12-wip-push-gate-design), receipt or not.
// Synthetic names only: wip/demo-t1, feature-x, origin.
// ---------------------------------------------------------------------------------------------
let wipFile = 0;
const wipCommit = (dir: string, git: Git, subject = 'wip: demo step') => {
  fs.writeFileSync(path.join(dir, `w${++wipFile}.txt`), `${subject}\n`);
  git('add', '-A'); git('commit', '-qm', subject);
};
// A clone whose `develop` tracks origin/develop; `onDevelop` puts the wip commit there, else on wip/demo-t1 (current branch).
function wipRepo(onDevelop = true) {
  const p = pushRepo();
  p.git('checkout', '-q', '-b', 'develop'); p.git('push', '-q', '-u', 'origin', 'develop');
  if (!onDevelop) p.git('checkout', '-q', '-b', 'wip/demo-t1');
  wipCommit(p.dir, p.git);
  return p;
}
const withReceipt = (dir: string) => writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir)));
const WIP_REFUSAL = /wip commit '/;
const ALONE_ROUTE = /run the git \w[\w-]* alone, then push in its own command/;
// The route is the lead of a deny; guard level 'high' (this suite's) asks instead, so a route is read at the default level.
const routeText = (dir: string, command: string) => blockText(gateFull(dir, command, { ALFRED_CODE_GUARD_LEVEL: 'medium' }));
const notWipRefused = (r: HookRun, why: string) => {
  assert.equal(r.status, 0, `${why}: ${r.stderr}`);
  assert.doesNotMatch(r.stderr, WIP_REFUSAL, why);
};

test('a push that carries a wip: commit onto a branch that is not wip/ is refused, receipt or not', () => {
  const { dir, git } = pushRepo();
  git('checkout', '-q', '-b', 'develop'); git('push', '-q', '-u', 'origin', 'develop');
  wipCommit(dir, git);
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir)));
  const r = gateFull(dir, 'git push');
  assert.equal(r.status, 2, 'a valid receipt does not open a wip: commit onto develop');
  assert.match(r.stderr, /wip: demo step/, 'names the commit');
  assert.match(r.stderr, /develop/, 'names the destination');
  assert.match(routeText(dir, 'git push'), /take this route instead: push it to a wip\/ branch, or reword or squash the wip: commit, then push again/, 'gives the route');
});

test('wip push check: a wip/ branch push and a push into a wip/ destination are judged as before', () => {
  const { dir, git } = wipRepo(false);
  withReceipt(dir);
  notWipRefused(gateFull(dir, 'git push -u origin wip/demo-t1'), 'the wip branch itself');
  const onto = gateFull(dir, 'git push origin wip/demo-t1:develop');
  assert.equal(onto.status, 2, 'a wip/ source onto develop');
  assert.match(onto.stderr, /wip: demo step.*develop/s);
  notWipRefused(gateFull(dir, 'git push origin develop:wip/demo-t2'), 'a destination that is wip/');
  // the receipt still decides a wip branch push
  fs.rmSync(path.join(dir, '.alfred', 'state', 'approvals', 'PUSH-GATE'));
  const bare = gateFull(dir, 'git push -u origin wip/demo-t1');
  assert.equal(bare.status, 2, 'with no receipt the push half refuses, as today');
  assert.doesNotMatch(bare.stderr, WIP_REFUSAL);
});

test('wip push check: --repo names the remote, so the first word after it is a refspec', () => {
  const { dir } = wipRepo(false);
  withReceipt(dir);
  for (const command of ['git push --repo=origin wip/demo-t1:develop', 'git push --repo origin wip/demo-t1:develop']) {
    const r = gateFull(dir, command);
    assert.equal(r.status, 2, command);
    assert.match(r.stderr, /wip: demo step.*develop/s, command);
  }
});

test('wip push check: --all reads every branch, and a wip: commit already on the remote branch is not in the range', () => {
  const { dir } = wipRepo();
  withReceipt(dir);
  const all = gateFull(dir, 'git push --all');
  assert.equal(all.status, 2, 'develop holds a wip: commit');
  assert.match(all.stderr, WIP_REFUSAL);
  // the same commit, already on origin/develop, then a plain commit
  const second = wipRepo();
  second.git('push', '-q', 'origin', 'develop');
  wipCommit(second.dir, second.git, 'feat: later');
  withReceipt(second.dir);
  notWipRefused(gateFull(second.dir, 'git push'), 'a wip: commit the remote already holds');
});

test('wip push check: the push half off, a delete, a dry run and a first push with no wip commit are not refused by it', () => {
  const { dir } = wipRepo();
  const off = gateFull(dir, 'git push', { ALFRED_CODE_HOOKS_OFF: 'guard-ungated-commit:push' });
  assert.equal(off.status, 0, `guard-ungated-commit:push turns the check off with the push half: ${off.stderr}`);
  withReceipt(dir);
  notWipRefused(gateFull(dir, 'git push origin :develop'), 'a delete refspec');
  notWipRefused(gateFull(dir, 'git push --dry-run'), 'a dry run');
  notWipRefused(gateFull(dir, 'git push -n origin develop'), 'a short dry run');
  const fresh = pushRepo();
  fresh.git('checkout', '-q', '-b', 'feature-x');
  wipCommit(fresh.dir, fresh.git, 'feat: demo step');
  withReceipt(fresh.dir);
  notWipRefused(gateFull(fresh.dir, 'git push -u origin feature-x'), 'the first push of a branch with no wip: commit');
});

test('wip push check: a wip: commit already on a remote wip/ branch is read when a new branch carries it', () => {
  const { dir, git } = wipRepo(false);
  git('push', '-q', '-u', 'origin', 'wip/demo-t1');
  git('checkout', '-q', '-b', 'feature-x', 'wip/demo-t1');
  withReceipt(dir);
  const r = gateFull(dir, 'git push -u origin feature-x');
  assert.equal(r.status, 2, 'the remote wip/ branch does not count as holding the commit');
  assert.match(r.stderr, /wip: demo step.*feature-x/s);
});

test('wip push check: every push of a command is read, and a mover that names a wip branch must run alone', () => {
  const { dir, git } = wipRepo(false);
  git('branch', 'feature-x', 'develop');
  withReceipt(dir);
  const two = gateFull(dir, 'git push origin feature-x && git push origin wip/demo-t1:develop');
  assert.equal(two.status, 2, 'the second push is read');
  assert.match(two.stderr, WIP_REFUSAL);
  const chained = gateFull(dir, 'git merge wip/demo-t1 && git push');
  assert.equal(chained.status, 2);
  assert.match(routeText(dir, 'git merge wip/demo-t1 && git push'), ALONE_ROUTE);
  const alone = gateFull(dir, 'git merge wip/demo-t1');
  assert.equal(alone.status, 0, 'a merge alone publishes nothing');
  const maker = gateFull(dir, 'git checkout -b feature-y wip/demo-t1 && git push -u origin feature-y');
  assert.equal(maker.status, 2);
  assert.match(routeText(dir, 'git checkout -b feature-y wip/demo-t1 && git push -u origin feature-y'), ALONE_ROUTE);
  for (const command of ['git update-ref refs/heads/develop wip/demo-t1 && git push origin develop', 'git reset --hard refs/heads/wip/demo-t1 && git push', 'git switch -c feature-y origin/wip/demo-t1 && git push -u origin feature-y']) {
    const r = gateFull(dir, command);
    assert.equal(r.status, 2, command);
    assert.match(routeText(dir, command), ALONE_ROUTE, command);
  }
  const plain = pushRepo();
  withReceipt(plain.dir);
  notWipRefused(gateFull(plain.dir, 'git checkout -b feature-x && git push -u origin feature-x'), 'a branch made in the command, no wip: commit on HEAD');
});

test('wip push check: a push after a switch or checkout that moves HEAD must run alone when HEAD starts on a wip/ branch or the target holds a wip: commit', () => {
  const { dir } = wipRepo(false);
  withReceipt(dir);
  for (const command of ['git switch develop && git merge - && git push', 'git checkout develop && git merge @{-1} && git push']) {
    const r = gateFull(dir, command);
    assert.equal(r.status, 2, command);
    assert.match(routeText(dir, command), ALONE_ROUTE, command);
  }
  // develop holds the wip: commit and HEAD starts on a plain branch
  const held = wipRepo();
  held.git('checkout', '-q', '-b', 'feature-z', 'origin/develop');
  withReceipt(held.dir);
  const toHeld = 'git switch develop && git push';
  assert.equal(gateFull(held.dir, toHeld).status, 2, 'develop holds a wip: commit');
  assert.match(routeText(held.dir, toHeld), ALONE_ROUTE);
  // what this check leaves alone
  notWipRefused(gateFull(dir, 'git switch develop'), 'a switch alone publishes nothing');
  notWipRefused(gateFull(dir, 'git checkout -- w1.txt && git push'), 'a path checkout moves no branch');
  notWipRefused(gateFull(dir, 'git checkout HEAD -- w1.txt && git push'), 'a path checkout from a revision moves no branch');
  const clean = pushRepo();
  clean.git('checkout', '-q', '-b', 'develop'); clean.git('push', '-q', '-u', 'origin', 'develop');
  clean.git('checkout', '-q', '-b', 'feature-z');
  withReceipt(clean.dir);
  notWipRefused(gateFull(clean.dir, 'git switch develop && git push'), 'a clean develop, HEAD not on a wip/ branch');
  notWipRefused(gateFull(clean.dir, 'git push'), 'a push alone, no wip: commit');
});

test('wip push check: a branch whose upstream is a local branch is read against its remote branch', () => {
  const clean = pushRepo();
  clean.git('checkout', '-q', '-b', 'develop'); clean.git('push', '-q', '-u', 'origin', 'develop');
  clean.git('branch', '--set-upstream-to=main', 'develop');
  clean.git('checkout', '-q', '-b', 'feature-z');
  withReceipt(clean.dir);
  notWipRefused(gateFull(clean.dir, 'git switch develop && git push origin develop'), 'a clean develop whose upstream is a local branch');
  const held = wipRepo();
  held.git('branch', '--set-upstream-to=main', 'develop');
  held.git('checkout', '-q', '-b', 'feature-z', 'origin/develop');
  withReceipt(held.dir);
  const toHeld = 'git switch develop && git push origin develop';
  assert.equal(gateFull(held.dir, toHeld).status, 2, 'develop holds a wip: commit');
  assert.match(routeText(held.dir, toHeld), ALONE_ROUTE, 'read against origin/develop, not refused as unread');
  // no remote branch of the name: the commits no remote holds are read
  const first = pushRepo();
  first.git('checkout', '-q', '-b', 'develop'); wipCommit(first.dir, first.git);
  first.git('branch', '--set-upstream-to=main', 'develop');
  first.git('checkout', '-q', '-b', 'feature-z', 'main');
  withReceipt(first.dir);
  assert.match(routeText(first.dir, 'git switch develop && git push origin develop'), ALONE_ROUTE, 'a wip: commit no remote holds');
  const plain = pushRepo();
  plain.git('checkout', '-q', '-b', 'develop');
  plain.git('branch', '--set-upstream-to=main', 'develop');
  plain.git('checkout', '-q', '-b', 'feature-z');
  withReceipt(plain.dir);
  notWipRefused(gateFull(plain.dir, 'git switch develop && git push origin develop'), 'no remote develop and no wip: commit');
});

test('wip push check: --repo with a remote word after it, and --repo naming the remote of the range', () => {
  const clean = pushRepo();
  clean.git('checkout', '-q', '-b', 'feature-z');
  wipCommit(clean.dir, clean.git, 'feat: demo step');
  withReceipt(clean.dir);
  for (const command of ['git push --repo=origin origin feature-z', 'git push --repo origin origin feature-z']) notWipRefused(gateFull(clean.dir, command), command);
  // the remote read for the range is the --repo value: origin holds the wip: commit on develop, fork does not
  const { dir, git } = wipRepo(false);
  const fork = path.join(path.dirname(dir), 'fork.git');
  spawnSync('git', ['init', '-q', '--bare', fork], { encoding: 'utf8' });
  git('remote', 'add', 'fork', fork);
  git('push', '-q', 'fork', 'develop');
  git('push', '-q', 'origin', 'wip/demo-t1:develop');
  withReceipt(dir);
  const viaFork = 'git push --repo=fork wip/demo-t1:develop';
  assert.equal(gateFull(dir, viaFork).status, 2, 'fork/develop lacks the wip: commit');
  assert.match(gateFull(dir, viaFork).stderr, /wip: demo step.*develop/s);
  notWipRefused(gateFull(dir, 'git push --repo=origin wip/demo-t1:develop'), 'origin/develop already holds it');
});

test('wip push check: a switch to the previous branch is read as the branch it names', () => {
  const held = wipRepo();
  held.git('checkout', '-q', '-b', 'feature-z', 'origin/develop');
  withReceipt(held.dir);
  for (const command of ['git switch - && git push', 'git checkout - && git push', 'git checkout @{-1} && git push']) {
    assert.equal(gateFull(held.dir, command).status, 2, command);
    assert.match(routeText(held.dir, command), ALONE_ROUTE, command);
  }
  const clean = pushRepo();
  clean.git('checkout', '-q', '-b', 'develop'); clean.git('push', '-q', '-u', 'origin', 'develop');
  clean.git('checkout', '-q', '-b', 'feature-z');
  withReceipt(clean.dir);
  for (const command of ['git switch - && git push', 'git checkout @{-1} && git push']) notWipRefused(gateFull(clean.dir, command), command);
  const none = pushRepo();
  withReceipt(none.dir);
  notWipRefused(gateFull(none.dir, 'git switch - && git push'), 'no previous branch: the switch fails and moves nothing');
  // the previous branch is itself a wip/ branch: switching back to it and pushing HEAD elsewhere carries its commits
  const back = wipRepo(false);
  back.git('checkout', '-q', '-b', 'feature-z', 'origin/develop');
  withReceipt(back.dir);
  for (const command of ['git switch - && git push origin HEAD:develop', 'git checkout @{-1} && git push origin HEAD:develop']) {
    assert.equal(gateFull(back.dir, command).status, 2, command);
    assert.match(routeText(back.dir, command), ALONE_ROUTE, command);
  }
});

test('wip push check: from a wip/ branch a branch made from HEAD carries its commits, and a path checkout moves nothing', () => {
  const { dir } = wipRepo(false);
  withReceipt(dir);
  for (const command of ['git switch -c feature-q && git push origin HEAD', 'git checkout -b feature-q && git push -u origin HEAD']) {
    assert.equal(gateFull(dir, command).status, 2, command);
    assert.match(routeText(dir, command), ALONE_ROUTE, command);
  }
  for (const command of ['git checkout HEAD w1.txt && git push', 'git checkout . && git push', 'git checkout develop w1.txt w2.txt && git push']) notWipRefused(gateFull(dir, command), command);
  const plain = pushRepo();
  plain.git('checkout', '-q', '-b', 'feature-z');
  withReceipt(plain.dir);
  notWipRefused(gateFull(plain.dir, 'git checkout -b feature-x && git push -u origin feature-x'), 'off a wip/ branch a branch made from HEAD is allowed');
});

test('wip push check: a tag is no branch, and HEAD is read as the current branch', () => {
  const { dir, git } = wipRepo(false);
  git('tag', 'v1.0');
  withReceipt(dir);
  notWipRefused(gateFull(dir, 'git push origin v1.0'), 'a tag push');
  notWipRefused(gateFull(dir, 'git push -u origin HEAD'), 'HEAD on wip/demo-t1 goes to wip/demo-t1');
  const onDevelop = wipRepo();
  onDevelop.git('push', '-q', 'origin', 'develop');
  withReceipt(onDevelop.dir);
  notWipRefused(gateFull(onDevelop.dir, 'git push origin HEAD'), 'HEAD on develop with the wip: commit only on origin/develop');
});

test('wip push check: the subject in the reason is cut at 72 characters', () => {
  for (const length of [71, 72, 73]) {
    const { dir, git } = pushRepo();
    git('checkout', '-q', '-b', 'develop'); git('push', '-q', '-u', 'origin', 'develop');
    const subject = `wip: ${'x'.repeat(length - 5)}`;
    assert.equal(subject.length, length);
    wipCommit(dir, git, subject);
    withReceipt(dir);
    const r = gateFull(dir, 'git push');
    assert.equal(r.status, 2, String(length));
    assert.ok(r.stderr.includes(`'${subject.slice(0, 72)}'`), `${length}: the first 72 characters show`);
    assert.equal(r.stderr.includes(`'${subject}'`), length <= 72, `${length}: shown whole only up to 72`);
  }
});

// Audit 2026-10-08 row 46: the Monitor tool runs its command under the shell route; no test replayed a commit through it.
test('audit 2026-10-08: a commit through the Monitor tool is gated like one through Bash', () => {
  const dir = scratchRepo();
  const viaMonitor = (command: string) => runIn('guard-ungated-commit.js', { tool_name: 'Monitor', tool_input: { command } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  }).status;
  assert.equal(gateIn(dir, 'git add -A && git commit -m x'), 2, 'Bash');
  assert.equal(viaMonitor('git add -A && git commit -m x'), 2, 'Monitor');
  assert.equal(viaMonitor('git log --oneline -3'), 0, 'a read through Monitor passes');
});

test('audit 2026-10-08: a commit, merge or reset chained before a push on a level branch still needs the publish receipt', () => {
  const { dir, git } = pushRepo();
  assert.equal(gateIn(dir, 'git push'), 0, 'control: a push with nothing ahead of its upstream publishes nothing');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  const chained = gateFull(dir, 'git commit -am x && git push');
  assert.equal(chained.status, 2, `the commit runs first, so the push publishes it - exit ${chained.status}: ${chained.stderr}`);
  assert.match(chained.stderr, /publish gate receipt|PUSH-GATE/, 'blocked by the publish half');
  git('checkout', '-q', '-b', 'feature'); fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n'); git('add', '-A'); git('commit', '-qm', 'feat'); git('checkout', '-q', 'main');
  for (const c of ['git merge feature && git push', 'git pull && git push', 'git cherry-pick feature; git push', 'git reset --hard feature && git push']) {
    const r = gateFull(dir, c);
    assert.equal(r.status, 2, `${c} - exit ${r.status}`);
  }
  assert.equal(gateIn(dir, 'git status && git push'), 0, 'a read before the push moves nothing');
  assert.equal(gateIn(dir, 'git push && git merge feature'), 0, 'a mover AFTER the push is not what it publishes');
});

test('audit 2026-10-08: a push of another ref, a set or a tag is judged ahead even when HEAD is level', () => {
  const { dir, git } = pushRepo();
  git('checkout', '-q', '-b', 'feature'); fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n'); git('add', '-A'); git('commit', '-qm', 'feat');
  git('tag', 'v1'); git('checkout', '-q', 'main');
  for (const c of ['git push origin feature', 'git push origin feature:main', 'git push origin +feature:main', 'git push origin HEAD:release',
    'git push --all', 'git push --tags', 'git push origin --follow-tags', 'git push origin v1', 'git push -o ci.skip origin feature', 'git push origin :old']) {
    const r = gateFull(dir, c);
    assert.equal(r.status, 2, `${c} publishes what HEAD's upstream never shows - exit ${r.status}`);
  }
  for (const c of ['git push', 'git push origin', 'git push origin main', 'git push origin HEAD', 'git push origin main:main', 'git push -o ci.skip origin main', 'git push -u origin main']) {
    assert.equal(gateIn(dir, c), 0, `${c} pushes the level branch under its own name`);
  }
});

test('audit 2026-10-08: a first push names the projects its commits touch, with no upstream to diff', () => {
  const { dir, git } = pushRepo();
  git('checkout', '-q', '-b', 'two-projects');
  fs.mkdirSync(path.join(dir, 'apps', 'auth'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'apps', 'consumer'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'apps', 'auth', 'a.ts'), forty());
  fs.writeFileSync(path.join(dir, 'apps', 'consumer', 'b.ts'), forty());
  git('add', '-A'); git('commit', '-qm', 'feat: auth + consumer');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: null }));
  const r = gateFull(dir, 'git push -u origin two-projects');
  assert.equal(r.status, 2, `the first push spans two projects and the receipt names no scope - exit ${r.status}`);
  assert.match(r.stderr, /auth.*consumer|consumer.*auth/, 'names both projects');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: 'scope: workspace' }));
  assert.equal(gateIn(dir, 'git push -u origin two-projects'), 0, 'a workspace scope covers it');
});

// A repository in the 64-hex object format, dirty the way scratchRepo is; null where this git cannot make one.
function sha256ScratchRepo(): string | null {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-sha256-'));
  if (spawnSync('git', ['init', '-q', '--object-format=sha256', dir], { encoding: 'utf8' }).status !== 0) return null;
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, `${f}.txt`), forty());
  return dir;
}

test('a receipt in a sha256 repository names its 64-hex head, and the head is read whole', { skip: sha256ScratchSkip() }, () => {
  const dir = must(sha256ScratchRepo());
  const head = headOf(dir);
  assert.match(head, /^[0-9a-f]{64}$/, 'the repository is in the 64-hex format');
  const receipt = (h: string) => writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', 'authorized: "commit it"', `head: ${h}`, 'spec: 3 files', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
  receipt(head);
  const r = gateFull(dir, 'git commit -am x');
  assert.equal(r.status, 0, `a 64-hex head is a sha - ${r.stderr.slice(0, 200)}`);
  receipt('unknown');
  assert.equal(gateIn(dir, 'git commit -am x'), 2, 'a head that names no sha is still refused');
});

test('audit 2026-10-08: head: is the first sha word on its line, and a header: line is not it', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  const head = headOf(dir);
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { head: 'unknown' }));
  assert.equal(gateIn(dir, 'git push'), 2, "'head: unknown' names no sha - it passed before");
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { head: null }).replace('VERIFIED the release\n', `VERIFIED the release\nheader: ${head}\n`));
  assert.equal(gateIn(dir, 'git push'), 2, 'a header: line is no head: line');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { head: `${head.slice(0, 12)} (main)` }));
  assert.equal(gateIn(dir, 'git push'), 0, "a sha with the branch after it is that sha - '(main)' added hex letters before");
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { head: head.toUpperCase() }));
  assert.equal(gateIn(dir, 'git push'), 0, 'an upper-case sha is the same sha');
});

test('a publish receipt quoting words the user never typed meets the ask (C3), though the quote consents', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  // written past writeReceipt, which types each quote it carries
  const flow = path.join(dir, '.alfred', 'docs', 'flow');
  fs.mkdirSync(flow, { recursive: true });
  fs.writeFileSync(path.join(flow, 'PUSH-GATE'), pushReceipt(headOf(dir), { auth: 'authorized: "ship it to the remote"' }));
  const r = gateFull(dir, 'git push');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /not in any message the user typed/);
});

test('audit 2026-10-08: a WAIVED quote must waive the review, in the user\'s words', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  for (const [quote, want] of [['what time is it?', 2], ['push it', 2], ['skip the review', 0], ['just push', 0], ['push it anyway, no review', 0], [foreignWords(3, 11), 2]]) {
    writeReceipt(dir, 'PUSH-GATE', `WAIVED - "${quote}"\n`);
    assert.equal(gateIn(dir, 'git push'), want, `WAIVED - "${quote}"`);
  }
  const tp = path.join(dir, '..', 'waived-transcript.jsonl');
  fs.writeFileSync(tp, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Push?', options: [{ label: 'Skip the review and push', description: 'x' }] }] } }] } }) + '\n');
  writeReceipt(dir, 'PUSH-GATE', 'WAIVED - "Skip the review and push"\n');
  const r = runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git push' }, transcript_path: tp }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir });
  assert.equal(r.status, 2, 'an option label this run wrote is the model\'s sentence, not the user\'s waiver');
});

test('a waiver quote the user never typed waives nothing: the commit, the push, the format: and the findings: line', () => {
  const { dir, git } = pushRepo();
  const QUOTE = 'skip the review';
  fs.writeFileSync(path.join(dir, 'a.txt'), `${forty()}more\n`);
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  git('add', '-A');
  const tp = path.join(dir, '..', 'waiver-typed.jsonl');
  const row = (text: string) => JSON.stringify({ type: 'user', timestamp: '2000-01-01T00:00:00Z', message: { role: 'user', content: text } });
  const judge = (name: string, body: string, command: string, typed: string[]) => {
    fs.writeFileSync(tp, `${[REVIEW_ROW, ...typed.map(row)].join('\n')}\n`);
    writeReceipt(dir, name, body);
    return gateWith(dir, command, { transcript_path: tp });
  };
  const verified = (over: Record<string, string>) => commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', spec: 'spec: 2 files', ...over });
  const cases: [string, string, string, RegExp][] = [
    ['COMMIT-GATE', `WAIVED - "${QUOTE}"\n`, 'git commit -m x', /the WAIVED quote was not found in the user's messages/],
    ['COMMIT-GATE', verified({ format: `format: skipped - "${QUOTE}"` }), 'git commit -m x', /carries no clean verdict/],
    ['COMMIT-GATE', verified({ findings: `findings: skipped - "${QUOTE}"` }), 'git commit -m x', /with no waiver the user typed or picked/],
    ['PUSH-GATE', `WAIVED - "${QUOTE}"\n`, 'git push', /the WAIVED quote was not found in the user's messages/],
  ];
  for (const [name, body, command, why] of cases) {
    if (name === 'PUSH-GATE') git('commit', '-qm', 'next');
    const invented = judge(name, body, command, ['commit it', 'push it']);
    assert.equal(invented.status, 2, `${name}: ${body}`);
    assert.match(invented.stderr, why);
    const said = judge(name, body, command, [`Skip the review this time`, 'commit it', 'push it']);
    assert.equal(said.status, 0, `${name}, typed: ${said.stderr}`);
  }
});

test('audit 2026-10-08: a publish receipt written before this session began is absent, and the denial names the verb, never the command', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir)));
  const gate = path.join(dir, '.alfred', 'docs', 'flow', 'PUSH-GATE');
  const past = (Date.now() - 10 * 60 * 1000) / 1000;
  fs.utimesSync(gate, past, past);
  const tp = path.join(dir, '..', `session-${process.pid}.jsonl`);
  fs.writeFileSync(tp, '');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  fs.appendFileSync(tp, `${typedQuoteRows().join('\n')}\n`); // a live transcript has been written since its birth, so its ctime moved past it
  const st = fs.statSync(tp);
  if (process.platform === 'darwin') assert.ok(st.birthtimeMs && st.birthtimeMs !== st.ctimeMs, 'APFS reports a birthtime - the session case must run here');
  const push = (command: string) => runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command }, transcript_path: tp }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir });
  if (st.birthtimeMs && st.birthtimeMs !== st.ctimeMs) {
    assert.equal(push('git push').status, 2, 'another session\'s receipt opens no push in this one');
    fs.utimesSync(gate, Date.now() / 1000, Date.now() / 1000);
    assert.equal(push('git push').status, 0, 'one written in this session does');
  }
  fs.rmSync(gate);
  const masked = push('git push https://bob:tok3n-secret-value@example.invalid/x.git main');
  assert.equal(masked.status, 2);
  assert.doesNotMatch(masked.stderr, /tok3n-secret-value/, 'the denial never echoes a credential in a remote URL');
  assert.doesNotMatch(masked.stderr, /bob|example\.invalid/, 'and echoes no slice of the command at all (B7): the verb only');
  assert.match(masked.stderr, /^Blocked: git push without the publish gate receipt/m);
});

test('guard-ungated-commit: plain top-level folders are not projects - only a folder with its own manifest is', () => {
  const { dir, git } = pushRepo();
  // An ordinary repo: two top-level folders, no manifest of their own. A push spanning them is
  // workspace-wide by construction and must not demand a scope: line (this repo's own shape -
  // scripts/ + stack/ - would otherwise be gated on every push).
  for (const d of ['scripts', 'stack']) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, d, 'f.js'), forty());
  }
  git('add', '-A'); git('commit', '-qm', 'chore: two folders');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: null }));
  assert.equal(gateIn(dir, 'git push'), 0, 'folders without a manifest name no project');

  // Give each its own manifest and the same diff IS two projects.
  fs.writeFileSync(path.join(dir, 'scripts', 'package.json'), '{"name":"scripts"}\n');
  fs.writeFileSync(path.join(dir, 'stack', 'package.json'), '{"name":"stack"}\n');
  git('add', '-A'); git('commit', '-qm', 'chore: manifests');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: null }));
  const gated = gateFull(dir, 'git push');
  assert.equal(gated.status, 2, 'two manifest-owning folders are two projects');
  assert.match(gated.stderr, /scripts|stack/, 'names them');
});

// ab-HO3: the push scope leaves out what an act never commits - the docs root, and the data root's state/ and statistics/,
// as commitSet() does. A data root inside a manifest-owning folder read its own ledger rows as a second project.
test('ab-HO3: the push scope skips the data root state as it skips the docs root', () => {
  const { dir, git } = pushRepo();
  // an absolute value is the one form a hook still takes (the fixed root, 3.11.0): the data root inside tools/
  const env = { ALFRED_CODE_DATA_PATH: path.join(dir, 'tools', '.alfred') };
  const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  put('tools/package.json', '{}\n');
  put('apps/auth/a.ts', forty());
  git('add', '-A'); git('commit', '-qm', 'seed tools'); git('push', '-q');
  put('apps/auth/a.ts', `${forty()}\nmore\n`);
  put('tools/.alfred/state/sessions/trivial-x', 'row\n');
  put('tools/.alfred/statistics/hook-blocks/x.jsonl', '{}\n');
  git('add', '-A'); git('commit', '-qm', 'auth fix, the ledger rows ride along');
  const receipt = () => put('tools/.alfred/state/approvals/PUSH-GATE', pushReceipt(headOf(dir), { scope: null }));
  receipt();
  const r = gateFull(dir, 'git push', env);
  assert.equal(r.status, 0, `state/ and statistics/ name no project: ${r.stderr.slice(0, 300)}`);
  put('tools/cli.js', 'x\n');
  git('add', 'tools/cli.js'); git('commit', '-qm', 'tools change');
  receipt();
  assert.equal(gateIn(dir, 'git push', env), 2, 'a real change under tools/ is a second project');
});

test('guard-ungated-commit: a pure docs diff, and a NOT RUN probe, are not scope-gated at all', () => {
  const { dir, git } = pushRepo();
  fs.mkdirSync(path.join(dir, '.alfred', 'docs', 'architecture'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.alfred', 'docs', 'architecture', 'ARCHITECTURE.md'), forty());
  git('add', '-A'); git('commit', '-qm', 'docs: architecture notes');
  const docsHead = headOf(dir);
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(docsHead, { scope: null }));
  assert.equal(gateIn(dir, 'git push', { ALFRED_CODE_DOCS_PATH: '.alfred/docs' }), 0,
    'a docs-only diff touches no identifiable project - no scope: line required');

  fs.mkdirSync(path.join(dir, 'apps', 'auth'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'apps', 'consumer'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'apps', 'auth', 'a.ts'), forty());
  fs.writeFileSync(path.join(dir, 'apps', 'consumer', 'b.ts'), forty());
  git('add', '-A'); git('commit', '-qm', 'feat: auth + consumer');
  const head = headOf(dir);
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { scope: null, probe: 'live-probe: NOT RUN - no CI runner here' }));
  assert.equal(gateIn(dir, 'git push'), 0, 'a probe that ran nothing has nothing to scope - the base contract still gates NOT RUN honestly, just not on scope');
});

// ---------------------------------------------------------------------------------------------
// 2. security-review-receipt
// ---------------------------------------------------------------------------------------------
test('guard-ungated-commit: a VERIFIED security review must name its categories, not a bare no-findings nod', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const full = (first: string, over: ReceiptPieces = {}) => [
    first,
    'authorized: "commit it"',
    `head: ${head}`,
    'spec: 3 files',
    'live-probe: `npm test` 12/12',
    FMT,
    over.security === undefined ? null : over.security,
    over.carried === undefined ? null : over.carried,
  ].filter((l) => l != null).join('\n') + '\n';

  writeReceipt(dir, 'COMMIT-GATE', full('VERIFIED inline security review (auth path, 0 findings)'));
  const bare = gateFull(dir, 'git commit -am x');
  assert.equal(bare.status, 2, 'a security review claim with no category rows is not a review');
  assert.match(bare.stderr, /security:/);

  writeReceipt(dir, 'COMMIT-GATE', full('VERIFIED inline security review', { security: 'security: no findings' }));
  assert.equal(gateIn(dir, 'git commit -am x'), 2, 'a security: line that is just the same bare nod is still not a review');

  writeReceipt(dir, 'COMMIT-GATE', full('VERIFIED inline security review', { security: 'security: auth ok, secrets ok, injection ok, data-access n/a' }));
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'named category rows pass');

  writeReceipt(dir, 'COMMIT-GATE', full('VERIFIED security review carried from an earlier cycle', { carried: 'carried: cycle 4, reviewed 2026-09-20' }));
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'a carried security review names its categories in the EARLIER session, not this one');

  writeReceipt(dir, 'COMMIT-GATE', full('VERIFIED the pre-commit checkpoint'));
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'a receipt that never claims a security review is not held to this check at all');
});

// ---------------------------------------------------------------------------------------------
// 3. push-gate-merge-order
// ---------------------------------------------------------------------------------------------
test('guard-ungated-commit: a no-ff merge head must be the receipt\'s head, not the pre-merge tip', () => {
  const { dir, git } = pushRepo();
  const preMergeHead = headOf(dir);
  git('checkout', '-qb', 'feature');
  fs.writeFileSync(path.join(dir, 'feature.txt'), 'work\n');
  git('add', '-A'); git('commit', '-qm', 'feature work');
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-q', '-m', 'merge feature', 'feature');
  const mergeHead = headOf(dir);
  assert.notEqual(mergeHead, preMergeHead, 'the merge really did create a new head');

  writeReceipt(dir, 'PUSH-GATE', pushReceipt(preMergeHead));
  assert.equal(gateIn(dir, 'git push'), 2, 'a receipt naming the pre-merge tip does not cover the actual publish head');

  writeReceipt(dir, 'PUSH-GATE', pushReceipt(mergeHead));
  assert.equal(gateIn(dir, 'git push'), 0, 'a receipt naming the merge commit itself passes');
});

// ---------------------------------------------------------------------------------------------
// 7. hidden characters on an added line (ECC comparison R9 - the Trojan Source class)
// ---------------------------------------------------------------------------------------------
// A bidi override, a tag-block character or a zero-width mark reads one way to the reviewer and
// another to the compiler or the model. Written as escapes: lint check 32 sweeps scripts/ too.
test('guard-ungated-commit: a hidden character on an added line blocks, a byte-0 BOM does not', () => {
  const clean = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-hidden-'));
    const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
    git('add', '-A'); git('commit', '-qm', 'seed');
    return { dir, git };
  };
  const RLO = '\u202E';
  const TAG_A = String.fromCodePoint(0xE0041);
  const BOM = '\uFEFF';

  for (const [name, text, hex] of [
    ['bidi.js', `const access = 'user${RLO} // admin';\n`, '202E'],
    ['tag.md', `Read me.${TAG_A}\n`, 'E0041'],
    ['zw.cs', `var is\u200BAdmin = false;\n`, '200B'],
    ['bom.cs', `using System;\nvar a = 1;${BOM}\n`, 'FEFF'],
  ] satisfies Array<[string, string, string]>) {
    const { dir, git } = clean();
    fs.writeFileSync(path.join(dir, name), text);
    git('add', name);
    const r = gateFull(dir, 'git commit -m one');
    assert.equal(r.status, 2, `${name}: a hidden U+${hex} on an added line blocks`);
    assert.match(r.stderr, new RegExp(`${name.replace('.', '\\.')}:\\d+ - a hidden character U\\+${hex}`), `${name}: the hit names file, line and code point`);
    assert.match(r.stderr, /the user decides - they run the commit themselves/, `${name}: the user decides`);
    assert.doesNotMatch(r.stderr, /STAGED-SCAN-ALLOW/, `${name}: no receipt route`);
  }

  const { dir, git } = clean();
  fs.writeFileSync(path.join(dir, 'setup.ps1'), `${BOM}Write-Host 'hi'\n`);
  fs.writeFileSync(path.join(dir, 'Program.cs'), `${BOM}using System;\nconst string Rlo = "\\u202E";\n`);
  git('add', '-A');   // two files, so the trivial-diff exemption keeps the commit gate out of it
  assert.equal(gateIn(dir, 'git commit -m bom'), 0, 'a byte-0 BOM (a .ps1, or an editor-written .cs) and an escape written as text pass');
  git('commit', '-qm', 'bom');

  fs.writeFileSync(path.join(dir, 'late.js'), `const s = 'x${RLO}y';\n`);
  assert.equal(gateIn(dir, 'git commit -m nothing-staged'), 0, 'an untracked file the commit does not take in is not scanned');
  assert.equal(gateIn(dir, 'git add -A && git commit -m late'), 2, 'a chained add takes it in, so it is scanned');
  const allow = path.join(dir, '.alfred', 'docs', 'flow', 'STAGED-SCAN-ALLOW');
  fs.mkdirSync(path.dirname(allow), { recursive: true });
  fs.writeFileSync(allow, 'late.js:1\n');
  assert.equal(gateIn(dir, 'git add -A && git commit -m late'), 2, 'a receipt naming the hit opens nothing now (guards ask, D3)');
});

// A hit has a route - remove it and stage again - so the scan denies at the default guard level and prompts at level 'high' alone. The
// texts that describe it (the command file's comment, the checkpoint skill) follow this verdict.
test('the staged scan denies with its route at the default level, and asks at level high', () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.ts'), 'debugger;\n');
  git('add', '-A');
  const textAt = (level: string) => gateFull(dir, 'git commit -m x', { ALFRED_CODE_GUARD_LEVEL: level }).stderr;
  assert.match(textAt('medium'), /^Not asked - take this route instead: remove the flagged lines, stage again, then commit\n/);
  assert.match(textAt('high'), /^Blocked: the commit adds what must never land -\n {2}b\.ts:1 - a debugger statement\n/);
});

// The findings were handed over as the arguments of one call. Past about 125,000 of them it threw, into the catch that keeps what
// was found so far - nothing - and the scan said nothing.
test('the staged scan holds a commit with more findings than one call takes as arguments', () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.ts'), 'debugger;\n'.repeat(130_000));
  git('add', '-A');
  assert.match(gateFull(dir, 'git commit -m x', { ALFRED_CODE_GUARD_LEVEL: 'high' }).stderr, /^Blocked: the commit adds what must never land -\n {2}b\.ts:1 - a debugger statement\n/);
});

// O1 and M7 (inventory A, E-batch) pinned the STAGED-SCAN-ALLOW receipt's session and line rules. Guards ask (D3, 2026-11-25): no
// receipt opens the scan, so one case holds that whatever the receipt names, the scan blocks and prints no receipt lines.
test('O1/M7: no STAGED-SCAN-ALLOW receipt opens the scan, and the denial prints no receipt lines', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-o1-'));
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test'); git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  const hit = `const s = 'x${String.fromCodePoint(0x202E)}y';\n`;
  fs.writeFileSync(path.join(dir, 'late.js'), hit.repeat(21));
  git('add', 'late.js');
  const at = (session_id: string) => runIn('guard-ungated-commit.js', { tool_name: 'Bash', session_id, tool_input: { command: 'git commit -m late' }, transcript_path: REVIEWED },
    { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir });
  const allow = path.join(dir, '.alfred', 'state', 'approvals', 'STAGED-SCAN-ALLOW');
  fs.mkdirSync(path.dirname(allow), { recursive: true });
  for (const body of ['session: o1\nlate.js:1\n', 'session: o1\nlate.js\n', 'session: o1\n*\n', 'late.js:1\n', 'session: another-session\nlate.js:1\n']) {
    fs.writeFileSync(allow, body);
    const r = at('o1');
    assert.equal(r.status, 2, `a receipt of ${JSON.stringify(body)} opens nothing`);
    assert.match(r.stderr, SCAN_BLOCK);
    assert.doesNotMatch(r.stderr, /session: o1|STAGED-SCAN-ALLOW|retry the SAME/, 'the denial prints no receipt lines');
  }
});

// U26a (usage audit 2026-11-03): `git commit --amend --only` with no path and no -a rewrites the message alone - git takes
// nothing from the index - so a staged hit is not this act's.
test('U26a: a message-only amend --only judges no staged file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-u26a-'));
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test'); git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  fs.writeFileSync(path.join(dir, 'late.js'), `const s = 'x${String.fromCodePoint(0x202E)}y';\n`);
  git('add', 'late.js');
  assert.equal(gateIn(dir, 'git commit --amend --only -F -'), 0, 'the message alone takes nothing staged in');
  assert.equal(gateIn(dir, 'git commit --amend -o -m "a better message"'), 0, '-o is --only');
  const r = gateFull(dir, 'git commit --amend -F -');
  assert.equal(r.status, 2, 'without --only the amend takes the index in');
  assert.match(r.stderr, /late\.js:1 - a hidden character/, '... and scans it');
  assert.equal(gateIn(dir, 'git commit --amend --only -F - late.js'), 2, 'a named path is taken in and scanned');
});

// U26b (usage audit 2026-11-03, 5e550111 L329): 'commit' as the first half of a noun ('commit messages', 'commit description')
// neither consents nor refuses - the audit's quote opened 'Commit now' and was refused for a 'not' before 'at commit description'.
test('U26b: a noun use of commit neither consents nor refuses', () => {
  const dir = scratchRepo();
  const commit = (words: string) => {
    writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "${words}"`, `head: ${headOf(dir)}`, 'spec: 3 files', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
    return gateIn(dir, 'git commit -am x');
  };
  assert.equal(commit('Commit now but edit commit messages not to have this tab movement at commit description'), 0, 'the audit quote');
  assert.equal(commit('edit commit messages'), 2, 'a noun alone is no consent');
  assert.equal(commit('fix the commit message, do not commit yet'), 2, 'a refused verb still refuses');
  assert.equal(commit('commit it, the commit hash can change'), 0, 'a verb beside a noun use');
});

// U26c (usage audit 2026-11-03, 5e550111 L345): `git add -- ${=G1}` names its paths through a zsh split the gate cannot read
// before the command runs, so the commit is counted on the whole tree - by design - and the denial now names that word.
test('U26c: a path word built at run time counts the whole tree, and the denial names it', () => {
  const dir = scratchRepo();
  writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', 'authorized: "commit it"', `head: ${headOf(dir)}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
  const r = gateFull(dir, 'G1=$(echo a.txt)\ngit add -- ${=G1} && git commit -q -F m.txt');
  assert.equal(r.status, 2, 'the set is unknown before it runs');
  assert.match(r.stderr, /spec: claims 1 file\(s\) but this commit takes in \d+/);
  assert.match(r.stderr, /\$\{=G1\}/, 'the denial names the word it could not read');
});

// ---------------------------------------------------------------------------------------------
// the repo git runs in: a session whose shell sits in a git worktree of its project commits THERE
// ---------------------------------------------------------------------------------------------
test('guard-ungated-commit: a commit from a worktree is judged on the worktree, not the clean main checkout', () => {
  const main = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-main-'));
  const git = (dir: string, ...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git(main, 'init', '-q'); git(main, 'config', 'user.email', 't@example.com'); git(main, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(main, 'a.txt'), 'seed\n');
  git(main, 'add', '-A'); git(main, 'commit', '-qm', 'seed');
  fs.appendFileSync(path.join(main, '.git', 'info', 'exclude'), '.claude/\n'); // as a set-up project ignores it
  const wt = path.join(main, '.claude', 'worktrees', 'feat');
  git(main, 'worktree', 'add', '-q', '-b', 'feat', wt);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(wt, f), forty());
  const inWorktree = (command: string) => runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command }, cwd: wt, transcript_path: REVIEWED }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: main }, cwd: main,
  });
  assert.equal(inWorktree('git commit -am x').status, 2, 'the worktree diff is non-trivial - no receipt, blocked');
  writeReceipt(wt, 'COMMIT-GATE', ['VERIFIED the worktree change', 'authorized: "commit it"', `head: ${headOf(wt)}`,
    'spec: 3 files', 'live-probe: `npm test` 12/12', FMT].join('\n') + '\n');
  assert.equal(inWorktree('git commit -am x').status, 0, 'the receipt in the worktree opens it');

  const sub = path.join(main, 'src');
  fs.mkdirSync(sub);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(main, f), forty());
  writeReceipt(main, 'COMMIT-GATE', ['VERIFIED the main change', 'authorized: "commit it"', `head: ${headOf(main)}`,
    'spec: 3 files', 'live-probe: `npm test` 12/12', FMT].join('\n') + '\n');
  const fromSub = runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, cwd: sub, transcript_path: REVIEWED }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: main }, cwd: main,
  });
  assert.equal(fromSub.status, 0, 'a subfolder of the project still reads the project receipt');
});

// ---------------------------------------------------------------------------------------------
// the staged scan reads what the commit takes in (2026-09-26 hooks review): a commit naming its
// paths, a spaced or non-ASCII name, and a file past the cap beside a real hit
// ---------------------------------------------------------------------------------------------
const TOKEN = ['ghp', '0123456789abcdefghij0123456789abcdef'].join('_');
const SCAN_BLOCK = /Blocked: the commit adds what must never land/;
function scanRepo(files: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-scan-'));
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.claude/\n');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body);
  git('add', '-A'); git('commit', '-qm', 'seed');
  return { dir, git, write: (f: string, body: string | Buffer) => fs.writeFileSync(path.join(dir, f), body) };
}

test('guard-ungated-commit: a commit naming paths is scanned for what git commits from them', () => {
  // `commitScope` read only -a and a chained add, so `git commit <path>` - which stages that path's
  // working tree itself - committed a credential literal with exit 0.
  const { dir, git, write } = scanRepo({ 'a.js': 'const a = 1;\n', 'b.js': 'const b = 1;\n' });
  write('a.js', `const a = '${TOKEN}';\n`);
  for (const c of ['git commit a.js -m x', 'git commit -m x -- a.js', 'git commit -o a.js -m x', 'git commit --only -m x a.js',
    'git commit -i a.js -m x', 'git commit --include -m "fix; wip" a.js']) {
    const r = gateFull(dir, c);
    assert.match(r.stderr, SCAN_BLOCK, `the named path's working tree is committed: ${c}`);
    assert.match(r.stderr, /a\.js:1 - a credential-shaped literal/, `and the hit is named: ${c}`);
  }
  write('b.js', 'const b = 2;\n');
  assert.doesNotMatch(gateFull(dir, 'git commit b.js -m x').stderr, SCAN_BLOCK, 'a path the commit does not name is not in it');
  write('c.js', 'debugger;\n'); git('add', 'c.js');
  assert.doesNotMatch(gateFull(dir, 'git commit b.js -m x').stderr, SCAN_BLOCK, '--only leaves the rest of the index out');
  assert.match(gateFull(dir, 'git commit -i b.js -m x').stderr, /c\.js:1 - a debugger statement/, '--include takes the index as well');
  assert.match(gateFull(dir, 'git commit -m x').stderr, /c\.js:1/, 'a plain commit takes the index');
});

// 2026-12-07: the debugger check listed ts, tsx, js, jsx, mjs and cjs but not mts or cts.
test('guard-ungated-commit: a debugger statement in a staged .mts or .cts file is named', () => {
  const { dir, git, write } = scanRepo();
  write('d.mts', 'debugger;\n'); write('e.cts', 'debugger;\n'); git('add', 'd.mts', 'e.cts');
  const r = gateFull(dir, 'git commit -m x');
  assert.match(r.stderr, /d\.mts:1 - a debugger statement/, 'a .mts file');
  assert.match(r.stderr, /e\.cts:1 - a debugger statement/, 'a .cts file');
});

test('guard-ungated-commit: a chained add of a quoted name, a spaced name and a non-ASCII name are scanned', () => {
  // The chained add was split on whitespace before unquoting, and git's `+++ b/my file.js<TAB>` header
  // kept its TAB, so the extension tests missed and a STAGED-SCAN-ALLOW line never matched.
  const { dir, git, write } = scanRepo();
  write('cfg file.js', `module.exports = '${TOKEN}';\n`);
  const chained = gateFull(dir, 'git add "cfg file.js" && git commit -m x');
  assert.match(chained.stderr, /cfg file\.js:1 - a credential-shaped literal/, 'the quoted path of a chained add is taken in');
  git('add', '-A');
  write('my file.js', 'debugger;\n'); write('café.js', 'debugger;\n'); write('my notes.md', `token ${TOKEN}\n`);
  git('add', '-A');
  const r = gateFull(dir, 'git commit -m x');
  assert.match(r.stderr, /my file\.js:1 - a debugger statement/, 'a spaced name keeps its extension');
  assert.match(r.stderr, /café\.js:1 - a debugger statement/, 'a non-ASCII name is read as written');
  assert.match(r.stderr, /my notes\.md:1 - a credential-shaped literal/);
  writeReceipt(dir, 'STAGED-SCAN-ALLOW', ['cfg file.js', 'my file.js:1', 'café.js:1', 'my notes.md:1'].join('\n') + '\n');
  assert.match(gateFull(dir, 'git commit -m x').stderr, SCAN_BLOCK, 'a receipt naming every hit opens nothing');
});

test('guard-ungated-commit: a binary or oversize file is skipped, and a hit beside it still blocks', () => {
  // Over the 2MB cap the scan threw and returned no findings at all, so a credential in leak.js
  // committed beside one oversize (or binary, read raw as UTF-8) untracked file.
  const LIMIT = 2 * 1024 * 1024;
  const { dir, git, write } = scanRepo();
  write('huge.log', `token ${TOKEN}\n${'x'.repeat(LIMIT + 10)}\n`);
  write('blob.bin', Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(`\n${TOKEN}\n`)]));
  write('leak.js', `const t = '${TOKEN}';\n`);
  const loose = gateFull(dir, 'git add -A && git commit -m x');
  assert.match(loose.stderr, /leak\.js:1 - a credential-shaped literal/, 'the untracked hit beside them stands');
  assert.doesNotMatch(loose.stderr, /huge\.log|blob\.bin/, 'an oversize or binary file is skipped, not scanned');
  git('add', '-A');
  const staged = gateFull(dir, 'git commit -m x');
  assert.match(staged.stderr, /leak\.js:1 - a credential-shaped literal/, 'the staged hit beside them stands');
  assert.doesNotMatch(staged.stderr, /huge\.log|blob\.bin/, 'staged, they are skipped the same way');
  git('rm', '-q', '--cached', 'leak.js'); fs.rmSync(path.join(dir, 'leak.js'));
  assert.doesNotMatch(gateFull(dir, 'git commit -m x').stderr, SCAN_BLOCK, 'alone, a file past the cap is not scanned');
});

test('guard-ungated-commit: a joiner or mark a script needs is text, and the rest of the hidden class still blocks', () => {
  // `hidden-chars.mts` flagged a README emoji built with a ZWJ and a Persian ZWNJ as 'write it as an
  // escape', which Markdown and JSON prose cannot do. The commit scan and lint check 32 share the class.
  const { dir, git, write } = scanRepo();
  write('README.md', 'Built by a \u{1F468}\u200D\u{1F4BB}.\n');
  write('fa.json', '{ "want": "می\u200Cخواهم" }\n');
  write('he.md', 'שלום\u200F.\n');
  write('ar.md', 'مرحبا\u061C.\n');
  git('add', '-A');
  assert.doesNotMatch(gateFull(dir, 'git commit -m x').stderr, SCAN_BLOCK, 'an emoji ZWJ, a Persian ZWNJ, an RLM and an Arabic letter mark pass');
  // U+061C, the Arabic letter mark, is a bidi mark like the RLM: text beside a letter, hidden elsewhere (2.1.5 M16).
  write('d.js', 'const ok = "a\u061Cb";\n'); git('add', 'd.js');
  assert.match(gateFull(dir, 'git commit -m x').stderr, /d\.js:1 - a hidden character U\+61C/, 'an Arabic letter mark between ASCII letters blocks');
  git('rm', '-q', '--cached', 'd.js'); fs.rmSync(path.join(dir, 'd.js'));
  for (const [name, text, hex] of [['a.js', 'const ab = "a\u200Db";\n', '200D'], ['b.md', 'text \u202E here\n', '202E'], ['c.md', 'zero\u200Bwidth\n', '200B']] satisfies Array<[string, string, string]>) {
    write(name, text); git('add', name);
    assert.match(gateFull(dir, 'git commit -m x').stderr, new RegExp(`${name.replace('.', '\\.')}:1 - a hidden character U\\+${hex}`), `${name}: still blocks`);
    git('rm', '-q', '--cached', name); fs.rmSync(path.join(dir, name));
  }
});

// ---------------------------------------------------------------------------------------------
// 2.1.6 H2: the receipt's spec: and the trivial bar are measured against what THIS commit takes in
// (the index plus what -a, a chained add or the named paths take in), not the whole tree. The A/B runs
// hit 'the tree has M uncommitted' in 12 of 12 PR runs and 3 stopped: narrowing the commit never helped.
// ---------------------------------------------------------------------------------------------
const FORTY = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n') + '\n';
function specRepo() {
  const r = scanRepo({ 'a.txt': 'seed\n', 'b.txt': 'seed\n', 'c.txt': 'seed\n', 'd.txt': 'seed\n' });
  const spec = (n: string) => writeReceipt(r.dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', 'authorized: "commit it"',
    `head: ${headOf(r.dir)}`, `spec: ${n}`, 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
  return { ...r, spec };
}

test('guard-ungated-commit: spec: counts the files this commit takes in, not the rest of the tree (2.1.6 H2)', () => {
  const { dir, git, write, spec } = specRepo();
  write('a.txt', FORTY); write('b.txt', FORTY); git('add', 'a.txt', 'b.txt');
  write('d.txt', FORTY); // unrelated dirty work, left out of this commit
  spec('2 files - a.txt, b.txt');
  const two = gateFull(dir, 'git commit -m x');
  assert.strictEqual(two.status, 0, `two staged files beside one unrelated dirty file: ${two.stderr}`);
  write('c.txt', FORTY); git('add', 'c.txt');
  const three = gateFull(dir, 'git commit -m x');
  assert.strictEqual(three.status, 2, 'three staged against a two-file spec still blocks');
  assert.match(three.stderr, /spec: claims 2 file\(s\) but this commit takes in 3/, 'the denial names what the commit takes in');
  assert.strictEqual(gateFull(dir, 'git commit -m x -- a.txt b.txt').status, 0, 'naming two paths narrows the commit to them');
  assert.strictEqual(gateFull(dir, 'git commit -i d.txt -m x').status, 2, '--include takes the index and the named path');
});

test('guard-ungated-commit: -a and a chained add widen the counted set by what they take in (2.1.6 H2)', () => {
  const { dir, write, spec } = specRepo();
  write('a.txt', FORTY); write('b.txt', FORTY); write('c.txt', FORTY);
  write('new.txt', FORTY); // untracked - -a never takes it
  spec('2 files');
  assert.strictEqual(gateFull(dir, 'git commit -am x').status, 2, '-a counts the three dirty tracked files');
  spec('3 files');
  const all = gateFull(dir, 'git commit -am x');
  assert.strictEqual(all.status, 0, `-a leaves the untracked file out: ${all.stderr}`);
  spec('3 files');
  const added = gateFull(dir, 'git add new.txt && git commit -am x');
  assert.strictEqual(added.status, 2, 'a chained add of new.txt counts it');
  assert.match(added.stderr, /this commit takes in 4/);
  spec('1 file');
  assert.strictEqual(gateFull(dir, 'git add new.txt && git commit -m x -- new.txt').status, 0, 'git add x && git commit x counts x alone');
});

test('guard-ungated-commit: a commit the guard cannot read the set of is measured on the whole tree (2.1.6 H2)', () => {
  const { dir, git, write, spec } = specRepo();
  write('a.txt', FORTY); git('add', 'a.txt');
  write('b.txt', FORTY); // dirty, unstaged
  spec('1 file');
  assert.strictEqual(gateFull(dir, 'git commit -m x').status, 0, 'the index alone is one file');
  const moved = gateFull(dir, 'git rm -q c.txt && git commit -m x');
  assert.strictEqual(moved.status, 2, 'a chained git rm moves the index in a way the guard cannot see before it runs');
  assert.match(moved.stderr, /this commit takes in 2/, '... so the whole tree is counted, as before');
  assert.strictEqual(gateFull(dir, 'C=commit; git $C -m x').status, 2, 'an opaque subcommand is counted on the whole tree');
});

// Brace expansion builds the subcommand the way a variable does: the shell runs `git commit -m x`, and the reader saw one word.
test('guard-ungated-commit: a git word with a brace is an opaque call and gates like a commit', () => {
  const { dir, write, spec } = specRepo();
  write('a.txt', FORTY);
  spec('1 file');
  for (const command of ['git {commit,-m,x}', 'git c{ommi,}t -m x', 'git {-c,core.x=y} commit -m x', 'git {commit,--amend,-m,x}'])
    assert.strictEqual(gateFull(dir, command).status, 2, command);
  assert.strictEqual(gateFull(dir, 'git status').status, 0, 'a plain read still runs');
});

test('guard-ungated-commit: with no session start to read, the trivial bar is the whole tree (2.1.6 review M2)', () => {
  // The review split a 60-line feature into six `git add featN.js && git commit` steps: the base gated all six, a
  // bar measured on each commit passed all six. The bar is cumulative per session (session-scope.test.mts); a payload
  // with no session record falls back to the whole tree, where a slice gates and so does a staged one-liner beside
  // unrelated dirty work.
  const { dir, git, write } = specRepo();
  for (let n = 1; n <= 6; n++) write(`feat${n}.js`, Array.from({ length: 10 }, (_, i) => `f${n}_${i}`).join('\n') + '\n');
  assert.strictEqual(gateFull(dir, 'git add feat1.js && git commit -m "feat: part 1"').status, 2, 'one 10-line slice of a 60-line change gates');
  for (let n = 1; n <= 6; n++) fs.rmSync(path.join(dir, `feat${n}.js`));
  write('d.txt', FORTY); // a big unrelated edit, not in this commit
  write('a.txt', 'seed\nfix\n'); git('add', 'a.txt');
  assert.strictEqual(gateFull(dir, 'git commit -m typo').status, 2, 'with no session start, a staged one-liner beside a big unrelated edit gates');
  git('checkout', '--', 'd.txt');
  assert.strictEqual(gateFull(dir, 'git commit -m typo').status, 0, 'alone in the tree, the one-liner is trivial');
});

// ---------------------------------------------------------------------------------------------
// 2.1.6 review B1: every path an add or a commit names is placed where ITS git call runs - the payload cwd, a cd
// before it, its own -C - and a path the guard cannot place (a word the shell expands, an add fed by xargs, an
// interactive add or commit) sends the count to the whole tree. Placed from the repo top instead, a subfolder path
// matched nothing: 11 commit shapes passed with no receipt and a 1-file spec covered a 2-file commit.
// ---------------------------------------------------------------------------------------------
const nLines = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${tag} ${i}`).join('\n') + '\n';
function b1Repo() {
  const r = scanRepo({ 'a.js': nLines(10, 'old'), 'one.js': 'one\n', 'c.js': 'c\n' });
  fs.mkdirSync(path.join(r.dir, 'sub'));
  r.write('sub/big.js', nLines(100, 'old')); r.write('sub/two.js', nLines(50, 'old'));
  r.git('add', '-A'); r.git('commit', '-qm', 'sub');
  r.write('sub/big.js', nLines(100, 'new')); r.write('sub/two.js', nLines(50, 'new'));
  r.write('a.js', nLines(10, 'new')); r.write('one.js', 'one\ntwo\n'); r.write('new1.js', nLines(40, 'n'));
  // the tree: sub/big.js, sub/two.js, a.js, one.js and the untracked new1.js - 5 files
  const at = (cwd: string, command: string) => runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command }, cwd: path.join(r.dir, cwd), transcript_path: REVIEWED },
    { env: { ...process.env, CLAUDE_PROJECT_DIR: r.dir }, cwd: r.dir });
  const spec = (n: string) => writeReceipt(r.dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', 'authorized: "commit it"', `head: ${headOf(r.dir)}`,
    `spec: ${n}`, 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
  return { ...r, at, spec };
}
const B1_ROWS: Array<[string, string, string, number]> = [
  // [id, payload cwd, command, what this commit takes in]
  ['T1', 'sub', 'git add big.js && git commit -m x', 1],
  ['T2', '.', 'cd sub && git add big.js && git commit -m x', 1],
  ['T3', 'sub', 'git commit -m x -- big.js', 1],
  ['T4', 'sub', 'git commit -m x big.js two.js', 2],
  ['T5', '.', 'git -C sub add big.js && git -C sub commit -m x', 1],
  ['T6', '.', 'git diff --name-only | xargs git add && git commit -m x', 5],
  ['T7', '.', 'git add $(git diff --name-only) && git commit -m x', 5],
  ['T8', '.', 'F=sub/big.js; git add "$F" && git commit -m x', 5],
  ['T9', '.', 'F=sub/big.js; git commit -m x -- "$F"', 5],
  ['T10', '.', 'yes | git commit -p -m x', 5],
  ['T11', '.', 'yes | git add -p && git commit -m x', 5],
];
for (const [id, cwd, command, takes] of B1_ROWS) {
  test(`guard-ungated-commit: ${id} - \`${command}\` from ${cwd === '.' ? 'the root' : cwd} is gated, and counted as ${takes} (2.1.6 review B1)`, () => {
    const r = b1Repo();
    assert.strictEqual(r.at(cwd, command).status, 2, 'no receipt: the commit is gated');
    r.spec('0 files');
    const probe = r.at(cwd, command);
    assert.strictEqual(probe.status, 2);
    assert.match(probe.stderr, new RegExp(`this commit takes in ${takes} `), `the set this commit takes in: ${takes}`);
  });
}
test('guard-ungated-commit: S2-S4 - a 1-file spec does not cover a 2-file commit named from a subfolder or fed by xargs (2.1.6 review B1)', () => {
  const r = b1Repo();
  r.spec('1 file');
  for (const [id, cwd, command, takes] of [['S2', '.', 'cd sub && git add big.js two.js && git commit -m x', 2],
    ['S3', 'sub', 'git commit -m x -- big.js two.js', 2], ['S4', '.', 'git diff --name-only | xargs git add && git commit -m x', 5]] satisfies Array<[string, string, string, number]>) {
    const out = r.at(cwd, command);
    assert.strictEqual(out.status, 2, `${id}: blocked`);
    assert.match(out.stderr, new RegExp(`spec: claims 1 file\\(s\\) but this commit takes in ${takes} `), `${id}: counted as ${takes}`);
  }
  r.spec('2 files');
  assert.strictEqual(r.at('sub', 'git commit -m x -- big.js two.js').status, 0, 'a spec covering the two named files passes');
});
test('guard-ungated-commit: named paths that resolve to nothing while the tree is dirty count the whole tree (2.1.6 review B1)', () => {
  const r = b1Repo();
  r.spec('0 files');
  assert.match(r.at('.', 'git commit -m x -- sub/nosuch.js').stderr, /this commit takes in 5 /, 'the backstop');
});

// 2.1.6 H3: the commit checkpoint fires on 'open the PR', but the receipt's consent verbs did not read a pull request
// being opened - a user's own 'open the PR' was refused as consent. A bare mention of a PR still asks for nothing.
test('guard-ungated-commit: opening a pull request is consent to publish, a bare PR mention is not (2.1.6 H3)', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const push = (words: string) => {
    writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "${words}"` }));
    return gateIn(dir, 'git push');
  };
  // the real asks - m2 (review-216-hooks.md): a word between the article and the noun, and 'up' after the verb
  for (const words of ['open the PR', 'open a PR', 'create a pull request', 'raise a PR', 'raise a PR for it', 'please submit the pull request',
    'opening the PR now is fine', 'go ahead and open the pull request', 'open a draft PR', 'open up a PR', 'raise a new PR']) {
    assert.strictEqual(push(words), 0, `consent: ${words}`);
  }
  // m1: the review's 18 sentences about a PR that ask for nothing - an editing verb (make, file), the noun followed by
  // what is ABOUT the PR, a question, a negation
  for (const words of ['the PR is open', 'did you open the PR?', "don't open a PR", 'PR review', 'open the PR in the browser',
    'make the PR description shorter', 'create a PR template', 'file a PR comment on line 4', 'look at the PR',
    'never open a pull request for this',
    'PR', 'what does the PR say?', 'the pull request looks odd', 'open the file']) {
    assert.strictEqual(push(words), 2, `no consent: ${words}`);
  }
});

// ---------------------------------------------------------------------------------------------
// 2.1.6 review T20: a git ALIAS runs another git command (or, with `!`, a shell command) and git resolves it before
// it runs - `git ci -m x` with `alias.ci = commit` committed ungated on both trees. The guard now expands an alias
// the way git does, where the call runs, before any check reads the command.
// ---------------------------------------------------------------------------------------------
function aliasRepo(aliases: Record<string, string>) {
  const r = scanRepo({ 'a.js': nLines(10, 'old') });
  for (const [name, value] of Object.entries(aliases)) r.git('config', `alias.${name}`, value);
  r.write('a.js', nLines(10, 'new')); r.write('b.js', nLines(40, 'b')); r.git('add', 'a.js', 'b.js'); // 2 files, 60 lines staged
  return r;
}
test('guard-ungated-commit: a git alias for commit is judged as the commit it runs (2.1.6 review T20)', () => {
  const { dir } = aliasRepo({ ci: 'commit', cm: 'commit -m', c: 'ci', st: 'status' });
  assert.strictEqual(gateIn(dir, 'git ci -m x'), 2, 'alias.ci = commit');
  assert.strictEqual(gateIn(dir, 'git cm "feat: x"'), 2, 'an alias carrying its own arguments (co-style)');
  assert.strictEqual(gateIn(dir, 'git c -m x'), 2, 'an alias of an alias');
  assert.strictEqual(gateIn(dir, 'cd . && git -c core.pager=cat ci -m x'), 2, 'behind a cd and a global flag');
  assert.strictEqual(gateIn(dir, 'git st'), 0, 'an alias for a read runs as the read');
  assert.strictEqual(gateIn(dir, 'git frobnicate'), 0, 'a word that is no alias stays what it was');
});
test('guard-ungated-commit: a git alias for push or add is judged as what it runs (2.1.6 review T20)', () => {
  const { dir, write } = aliasRepo({ p: 'push', a: 'add', ci: 'commit' });
  assert.strictEqual(gateIn(dir, 'git p'), 2, 'alias.p = push - the publish gate');
  write('c.js', nLines(5, 'c'));
  writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', 'authorized: "commit it"', `head: ${headOf(dir)}`, 'spec: 2 files', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
  const added = gateFull(dir, 'git a c.js && git ci -m x');
  assert.strictEqual(added.status, 2, 'the aliased add takes c.js in');
  assert.match(added.stderr, /this commit takes in 3 /);
});
test('guard-ungated-commit: a ! shell alias is judged as the command it runs, and one that cannot be read gates (2.1.6 review T20)', () => {
  const { dir } = aliasRepo({ save: '!git add -A && git commit -m wip', run: '!f() { git "$@"; }; f', hi: '!echo hi' });
  assert.strictEqual(gateIn(dir, 'git save'), 2, 'the shell alias commits');
  assert.strictEqual(gateIn(dir, 'git run commit -m x'), 2, 'its git subcommand is a variable: unjudgeable, gated like a commit');
  assert.strictEqual(gateIn(dir, 'git hi'), 0, 'a shell alias that commits nothing passes');
  // a lookup git cannot answer (anything but 0 or 1 - 1 is 'no such alias') fails closed: the call gates as a commit.
  // The stub is a POSIX sh script named `git` on PATH; Windows resolves git.exe through PATHEXT and never runs it.
  if (process.platform === 'win32') return;
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'git-stub-'));
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"config"*"alias"*) exit 128;; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  assert.strictEqual(gateIn(dir, 'git ci -m x', { PATH: `${bin}${path.delimiter}${process.env.PATH}` }), 2, 'an alias lookup that fails gates');
  assert.strictEqual(gateIn(dir, 'git status', { PATH: `${bin}${path.delimiter}${process.env.PATH}` }), 0, 'a builtin needs no lookup');
  fs.rmSync(bin, { recursive: true, force: true });
});

// 2.1.6 review re-verify N2: alias expansion failed open on hostile shapes, and a commit inside a script handed to a
// shell was quoted text to the guard. N4 (its shell half): a literal script piped to a shell is judged as the commands
// it carries.
test('guard-ungated-commit: a git call inside a script handed to a shell is judged (2.1.6 re-verify N2, N4)', () => {
  const { dir } = aliasRepo({ sv: "!sh -c 'git add -A && git commit -m wip'" });
  assert.strictEqual(gateIn(dir, 'git sv'), 2, 'a ! alias running sh -c whose script commits');
  assert.strictEqual(gateIn(dir, "bash -c 'git commit -m x'"), 2, 'bash -c typed directly');
  assert.strictEqual(gateIn(dir, "echo 'git commit -m x' | sh"), 2, 'a literal piped to sh');
  assert.strictEqual(gateIn(dir, "sh <<'EOF'\ngit commit -m x\nEOF"), 2, 'a heredoc into sh');
  assert.strictEqual(gateIn(dir, "echo 'git commit -m x'"), 0, 'an echo alone runs nothing');
  assert.strictEqual(gateIn(dir, "docker exec app sh -c 'git commit -m x'"), 0, 'a script that runs elsewhere is not this repo');
});
test('guard-ungated-commit: an alias past the walk gates, and one set on the command line or in the environment is read (2.1.6 re-verify N2)', () => {
  const chain: Record<string, string> = { c7: 'commit' };
  for (let n = 1; n < 7; n++) chain[`c${n}`] = `c${n + 1}`;
  const { dir } = aliasRepo(chain);
  assert.strictEqual(gateIn(dir, 'git c1 -m x'), 2, 'a 7-deep chain: past the bound the call gates, unread');
  assert.strictEqual(gateIn(dir, 'git -c alias.zz=commit zz -m x'), 2, 'an alias set with -c on the call');
  assert.strictEqual(gateIn(dir, 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.zz GIT_CONFIG_VALUE_0=commit git zz -m x'), 2, 'GIT_CONFIG_* in front of the call');
  assert.strictEqual(gateIn(dir, "GIT_CONFIG_PARAMETERS=\"'alias.zz=commit'\" git zz -m x"), 2, 'GIT_CONFIG_PARAMETERS in front of the call');
  assert.strictEqual(gateIn(dir, 'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.zz GIT_CONFIG_VALUE_0=commit; git zz -m x'), 2, 'exported earlier in the command');
  assert.strictEqual(gateIn(dir, 'git -c alias.zz=status zz'), 0, 'a -c alias for a read runs as the read');
  assert.strictEqual(gateIn(dir, 'git c7'), 2, 'the chain end itself is the commit');
});

// 2.1.6 review re-verify N3: three negated statements still read as consent, and three asks were refused - "let's"
// cut at its apostrophe, and the imperfective imperatives.
test('guard-ungated-commit: consent reads the whole quote, and a negation or a question in its clause refuses it (2.1.6 re-verify N3)', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const push = (words: string) => {
    writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "${words}"` }));
    return gateIn(dir, 'git push');
  };
  for (const words of ["let's open a PR", 'push it, no need to wait for CI', 'yes, open the PR']) {
    assert.strictEqual(push(words), 0, `consent: ${words}`);
  }
  for (const words of ['I do not think we should open a PR yet', 'no need to open a PR', 'open a PR? not yet', "don't push yet",
    'never commit this']) {
    assert.strictEqual(push(words), 2, `no consent: ${words}`);
  }
});

// 2.1.6 re-verify 2 R2-M3: the N3 reading refused real consent - a deferral anywhere refused the whole quote, and a
// clause ran across a spaced dash or 'but' ('commit now, push later', 'no need to ask - just commit it') - while 23 of 24
// refusals still read as consent ('push is not needed', 'stop committing', 'why did you push?', 'hold the commit'). The
// reviewer's English quotes (25 of its 46; the Ukrainian ones left with the English-only ruling of 2026-10-16) through a
// real receipt and `git commit -am x`. R2-m4: the three
// holdouts its fix still read as consent. And consent is per gate class: 'commit it, don't push' opens the commit only.
const R2_CONSENTS = ['commit now, push later', "commit it, I'll open the PR later", 'no need to ask - just commit it', 'No problem - commit it',
  'never mind the lint warning - push it', 'not sure about the name but commit it', 'no issues - ship it', 'commit and push; we can tidy up later',
  "don't forget to commit", "I don't mind - push it", 'commit it', 'go ahead and push'];
const R2_REFUSALS = ['push is not needed', "commit isn't what I asked for", 'committing now would be a mistake', 'stop committing',
  'stop pushing to main', 'why did you push?', 'who told you to commit?', 'commit after I review it', 'push tomorrow, not today',
  'yes, but do not commit', 'hold the commit', 'wait with the push', 'the commit message has a typo'];
const R2_HOLDOUT_REFUSALS = ['I will commit it myself', 'commit is broken'];
test('guard-ungated-commit: consent is read per clause and per gate - 25 quotes through a real commit (2.1.6 re-verify 2 R2-M3, R2-m4)', () => {
  assert.equal(R2_CONSENTS.length + R2_REFUSALS.length, 25);
  const dir = scratchRepo();
  const commit = (words: string) => {
    writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "${words}"`, `head: ${headOf(dir)}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
    return gateIn(dir, 'git commit -am x');
  };
  const wrong = [];
  for (const words of R2_CONSENTS) if (commit(words) !== 0) wrong.push(`refused: ${words}`);
  for (const words of [...R2_REFUSALS, ...R2_HOLDOUT_REFUSALS]) if (commit(words) !== 2) wrong.push(`accepted: ${words}`);
  assert.deepStrictEqual(wrong, []);
});
test('guard-ungated-commit: a negated verb of the gate\'s own class refuses that gate only (2.1.6 re-verify 2 R2-M3)', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const push = (words: string) => { writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "${words}"` })); return gateIn(dir, 'git push'); };
  const commit = (words: string) => {
    writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "${words}"`, `head: ${head}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
    return gateIn(dir, 'git commit -am x');
  };
  assert.strictEqual(commit("commit it, don't push"), 0, 'the commit is asked for');
  assert.strictEqual(push("commit it, don't push"), 2, '... and the push refused');
  assert.strictEqual(push('yes, but never force-push'), 2, 'a refused force-push refuses the push gate');
  assert.strictEqual(commit('yes, but never force-push'), 0, '... and leaves the commit consented');
  assert.strictEqual(push('open the PR, but do not merge it'), 2, 'a refused merge refuses the push gate');
  assert.strictEqual(push('I will push it myself'), 2, 'the user keeping the act is no consent to it');
  assert.strictEqual(push('push is fine'), 0, 'a verb followed by a positive state is consent');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "commit it, don't push"` }));
  assert.match(gateFull(dir, 'git push').stderr, /carries no publish verb left standing \(push, merge, release, ship\) and opens no pull request/, 'the push gate names its own verb class');
  writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "push it, don't commit"`, `head: ${head}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
  assert.match(gateFull(dir, 'git commit -am x').stderr, /carries no commit verb left standing/, 'the commit gate names its own');
});

// 2.1.6 re-verify 3 R3-M1: a consent for one gate opened the other - a standing commit verb consented to a push
// ('commit it' in a PUSH-GATE receipt) - and a bare 'no' after the verb was not read ('commit yes, push no'). R3-m1:
// the Ukrainian publish verbs were no consent verbs at all (gone with them, 2026-10-16). 'push after CI' names a condition that holds
// only after the push (CI runs on it), so it consents to nothing now. Each phrase is judged on both gates:
// [words, COMMIT-GATE, PUSH-GATE], 0 = consent, 2 = refused - 20 phrases, 40 per-gate cells.
const R3_PER_GATE: PerGateRows = [
  // a commit-only answer opens the commit and never the push (5)
  ['commit it', 0, 2], ['go ahead and commit', 0, 2], ['yes, commit this', 0, 2], ['commit it and stop there', 0, 2], ['commit only', 0, 2],
  // a bare no after the verb answers it (2)
  ['commit yes, push no', 0, 2], ['commit no, push yes', 2, 0],
  // a publish conditioned on CI, which runs on the push itself (1)
  ['push after CI', 2, 2],
  // the rest of the grid (12)
  ['yes', 0, 0], ['go ahead', 0, 0], ['push it', 0, 0], ['commit and push', 0, 0], ['ship it', 0, 0], ['merge it', 0, 0],
  ['open the PR', 0, 0], ['approved', 0, 0],
  ["commit it, don't push", 0, 2], ["push it, don't commit", 2, 0], ['do not push', 2, 2],
  ['yes, commit and open a PR', 0, 0],
];
// The implementer's own holdout phrases (re-verify 2, the 26 English ones of its 36), both gates - the commit-only ones now refuse the push, and a
// publish conditioned on CI consents to nothing.
const R2_HOLDOUT_PER_GATE: PerGateRows = [
  ['ok, commit', 0, 2], ['go ahead and commit', 0, 2], ['looks good, commit and push', 0, 0], ['sure - push it', 0, 0],
  ['please merge it', 0, 0],
  ['commit it now', 0, 2], ['yes', 0, 0], ['approved', 0, 0], ['do the commit', 0, 2], ['make a commit and push it', 0, 0],
  ['Stop the dev server and commit', 0, 2], ['tests pass, so push', 0, 0],
  ['commit it yourself', 0, 2], ['push when CI is green', 2, 2],
  ["don't commit yet", 2, 2], ['do not push', 2, 2], ['no commit today', 2, 2], ['never push to main', 2, 2],
  ['the push failed', 2, 2], ['was the commit signed?', 2, 2], ['I will push it later', 2, 2],
  ['commit? no', 2, 2], ['hold off on the push', 2, 2], ['stop pushing', 2, 2],
  ['who pushed this?', 2, 2], ['I committed it already', 2, 2],
];
function perGateWrong(rows: PerGateRows) {
  const dir = scratchRepo();
  const head = headOf(dir);
  const push = (words: string) => { writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "${words}"` })); return gateIn(dir, 'git push'); };
  const commit = (words: string) => {
    writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "${words}"`, `head: ${head}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
    return gateIn(dir, 'git commit -am x');
  };
  const wrong = [];
  for (const [words, c, p] of rows) {
    const gotC = commit(words);
    const gotP = push(words);
    if (gotC !== c) wrong.push(`COMMIT-GATE ${words}: ${gotC} want ${c}`);
    if (gotP !== p) wrong.push(`PUSH-GATE ${words}: ${gotP} want ${p}`);
  }
  return wrong;
}
test('guard-ungated-commit: each gate consents on its own act - 40 per-gate cells (2.1.6 re-verify 3 R3-M1, R3-m1)', () => {
  assert.equal(R3_PER_GATE.length * 2, 40);
  assert.deepStrictEqual(perGateWrong(R3_PER_GATE), []);
});
test('guard-ungated-commit: the 26 holdout phrases hold on both gates (2.1.6 re-verify 3 R3-M1)', () => {
  assert.equal(R2_HOLDOUT_PER_GATE.length, 26);
  assert.deepStrictEqual(perGateWrong(R2_HOLDOUT_PER_GATE), []);
});
// L2-05 (fix wave 2026-11-28): 'land' is a commit verb, so 'Commit it. Then we land the PR later.' refused its own commit through the
// deferral on 'land'. A 'land' whose object is a PR, MR, pull request or branch is a publish verb: its deferral refuses the push only.
test("guard-ungated-commit: a deferred 'land the PR' does not refuse the commit before it (L2-05)", () => {
  assert.deepStrictEqual(perGateWrong([
    ['Commit it. Then we land the PR later.', 0, 2], ['Commit it. Then we land the branch later.', 0, 2], ['Commit it, and land the pull request later.', 0, 2],
    ['Commit it. We merge the MR later.', 0, 2],
    ['land the PR', 0, 0], ['land it', 0, 0],
    ['land it later', 2, 2], ['land the change later', 2, 2],
  ]), []);
});
// L2-05 (r1, wave 2026-11-28): one word may stand between the article and the noun - 'the release branch', 'the fix PR'.
test("guard-ungated-commit: a deferred 'land the release branch' does not refuse the commit before it (L2-05 r1)", () => {
  assert.deepStrictEqual(perGateWrong([
    ['Commit it, then land the release branch later.', 0, 2], ['Commit it. Then we land the feature branch later.', 0, 2], ['Commit it, and land the fix PR later.', 0, 2],
    ['Commit it, then land the PR later.', 0, 2],
    ['land it later', 2, 2], ['land the change later', 2, 2],
  ]), []);
});
// GAP (r1, wave 2026-11-28): a wait on review, approval, sign-off, QA or testing defers a publish verb like a wait on CI, a merge included.
test("guard-ungated-commit: a land, push or merge that waits on review defers the push and keeps the commit (r1 gap)", () => {
  assert.deepStrictEqual(perGateWrong([
    ['Commit it. We land the PR after review.', 0, 2], ['Commit it. We push after the approval.', 0, 2], ['Commit it. We merge after sign-off.', 0, 2],
    ['Commit it. We release after QA.', 0, 2], ['Commit it. We ship after testing.', 0, 2],
    ['Commit it. We land the PR.', 0, 0], ['commit it and push', 0, 0],
  ]), []);
});
// R4-m1: 'once CI is green' was a deferral for every verb, so 'merge it once CI is green' - the ordinary way to ask for a
// merge that waits on CI - was refused at the PUSH-GATE. A push, publish, release or ship still waits on CI; a merge
// is the act that CI gates and consents.
test('guard-ungated-commit: a merge that waits on CI consents to the merge, a push that waits on CI does not (2.1.6 re-verify 4 R4-m1)', () => {
  assert.deepStrictEqual(perGateWrong([
    ['merge it once CI is green', 0, 0], ['merge when the checks pass', 0, 0], ['please merge it after the pipeline is green', 0, 0],
    ['push it once CI is green', 2, 2], ['release after the checks pass', 2, 2], ['ship it when CI is green', 2, 2],
    ['merge it later', 2, 2], ['merge it, not yet', 2, 2],
  ]), []);
});
test('guard-ungated-commit: the push denial says what the push gate reads (2.1.6 re-verify 3 R3-M1)', () => {
  const dir = scratchRepo();
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { auth: 'authorized: "commit it"' }));
  assert.match(gateFull(dir, 'git push').stderr, /a commit-only answer \('commit it'\) consents to no push/);
});
// 2.1.6 re-verify 3 R3-m10: the consent reader walked every clause bound for every verb, quadratic on a long quote. A
// quote past 1,000 characters is no answer; at the cap it is read.
test('guard-ungated-commit: an authorized: quote past 1,000 characters is no answer (2.1.6 re-verify 3 R3-m10)', () => {
  const dir = scratchRepo();
  const commit = (words: string) => {
    writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "${words}"`, `head: ${headOf(dir)}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
    return gateFull(dir, 'git commit -am x');
  };
  const at = 'commit it, '.repeat(90) + 'x'.repeat(10);
  assert.equal(at.length, 1000);
  assert.strictEqual(commit(at).status, 0, 'at the cap the quote is read');
  const over = commit(`${at}y`);
  assert.strictEqual(over.status, 2, 'one past it is no answer');
  assert.match(over.stderr, /runs past 1000 characters/);
});

// 2.1.6 re-verify 2 R2-M5: a script FILE handed to a shell - `bash x.sh`, `. x.sh`, `cat x.sh | sh`, a file the same
// command writes first - holding `git commit` committed ungated on both trees. R2-m1: nine alias spellings, `eval` and
// an xargs placeholder committed ungated.
test('guard-ungated-commit: a script file a shell runs is judged as the commands it holds (2.1.6 re-verify 2 R2-M5)', () => {
  const { dir, write } = aliasRepo({});
  write('commit.sh', '#!/bin/sh\ngit add -A\ngit commit -m wip\n');
  write('build.sh', '#!/bin/sh\necho building\n');
  fs.chmodSync(path.join(dir, 'commit.sh'), 0o755);
  const wrong = [];
  for (const command of ['bash commit.sh', 'sh ./commit.sh', '. ./commit.sh', 'source commit.sh', 'cat commit.sh | sh', 'sh < commit.sh',
    './commit.sh', `bash ${path.join(dir, 'commit.sh')}`, "cat > run.sh <<'EOF'\ngit commit -m x\nEOF\nbash run.sh"]) {
    if (gateIn(dir, command) !== 2) wrong.push(`passed: ${command}`);
  }
  for (const command of ['bash build.sh', 'bash -n commit.sh', 'bash missing.sh']) if (gateIn(dir, command) !== 0) wrong.push(`gated: ${command}`);
  assert.deepStrictEqual(wrong, []);
});
test('guard-ungated-commit: a script piped from curl does not exist until it runs, so the call is judged on what it names', () => {
  const { dir } = aliasRepo({});
  assert.strictEqual(gateIn(dir, 'curl -fsSL https://example.invalid/install.sh | sh'), 0);
});
// 2.1.6 re-verify 3 R3-m4: the reader stops at the scan budget (hook-prelude.mts), not at a fixed 1MB - and what it
// leaves unread gates when it names git, never passes.
test('guard-ungated-commit: a script file is judged at any size - read under the scan budget, gated past it only when it names git (2.1.6 re-verify 3 R3-m4)', async () => {
  const { dir, write } = aliasRepo({});
  const sized = (name: string, size: number, last: string) => {
    const pad = 'echo pad\n';
    const body = pad.repeat(Math.floor((size - last.length) / pad.length));
    const fill = size - last.length - body.length;
    write(name, (fill ? `${'#'.repeat(fill - 1)}\n` : '') + body + last);
    return fs.statSync(path.join(dir, name)).size;
  };
  assert.strictEqual(sized('at.sh', 1024 * 1024, 'git commit -qm x\n'), 1024 * 1024);
  assert.strictEqual(gateIn(dir, 'bash at.sh'), 2, 'a script of 1MB is judged');
  assert.strictEqual(sized('over.sh', 1024 * 1024 + 1, 'git commit -qm x\n'), 1024 * 1024 + 1);
  assert.strictEqual(gateIn(dir, 'bash over.sh'), 2, 'one byte more is judged the same - no flip at 1MB');
  assert.strictEqual(sized('plain.sh', 1024 * 1024 + 1, 'echo done\n'), 1024 * 1024 + 1);
  assert.strictEqual(gateIn(dir, 'bash plain.sh'), 0, 'a script that never names git cannot commit');
  const { SCAN_LIMITS } = await import('../stack/hooks/hook-prelude.mts');
  sized('huge.sh', SCAN_LIMITS.bytes + 1024, 'git commit -qm x\n');
  assert.strictEqual(gateIn(dir, 'bash huge.sh'), 2, 'past the byte budget, a script naming git gates unread');
  sized('huge-plain.sh', SCAN_LIMITS.bytes + 1024, 'echo done\n');
  assert.strictEqual(gateIn(dir, 'bash huge-plain.sh'), 0, 'past it, one that never names git cannot commit');
});
test('guard-ungated-commit: every spelling of an alias call is expanded (2.1.6 re-verify 2 R2-m1)', () => {
  const { dir } = aliasRepo({ ci: 'commit' });
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alias-home-'));
  fs.writeFileSync(path.join(home, '.gitconfig'), '[alias]\n\thh = commit\n');
  const wrong = [];
  for (const command of ['git -P ci -qm x', 'git -p ci -qm x', `${realGit} ci -qm x`, '\\git ci -qm x', 'git --git-dir .git ci -qm x',
    'git --work-tree . ci -qm x', 'git --git-dir .git commit -qm x', 'V=commit git --config-env=alias.zz=V zz -qm x',
    'git config alias.yy commit && git yy -qm x', `HOME=${home} git hh -qm x`, "eval 'git commit -qm x'", 'xargs -I% git % -qm x <<< commit',
    'git --work-tree . commit -qm x', `${realGit} push`, '\\git push', 'git --work-tree . push', 'git -P --git-dir .git push']) {
    if (gateIn(dir, command) !== 2) wrong.push(`passed: ${command}`);
  }
  for (const command of ['git -P log -1', 'git config alias.yy status && git yy', "eval 'git status'"]) if (gateIn(dir, command) !== 0) wrong.push(`gated: ${command}`);
  fs.rmSync(home, { recursive: true, force: true });
  assert.deepStrictEqual(wrong, []);
});

// 2.1.6 re-verify 3 R3-M4: the git option regexes backtracked exponentially - `git` + 36 x ' -c' + '; git push' took 67s
// through the hook and 24 x ' --git-dir' timed out, stalling every shell call. The options are walked word by word now
// (shell-writes.mts gitCalls), in the one call finder both guards read. The bound is a sanity check ten times the 1s the
// review asked for, spawn included, so a loaded machine never flips it; the exponential form took minutes.
test('guard-ungated-commit: a run of git options is walked, not matched - 40 x -c and 40 x --git-dir before a push gate, well inside a sanity bound (2.1.6 re-verify 3 R3-M4)', () => {
  const { dir } = aliasRepo({});
  const wrong = [];
  for (const opt of [' -c', ' --git-dir']) {
    const t0 = Date.now();
    const status = gateIn(dir, `git${opt.repeat(40)}; git push`);
    const took = Date.now() - t0;
    if (status !== 2 || took >= 10000) wrong.push(`${opt.trim()} x 40: exit ${status} in ${took}ms`);
  }
  assert.deepStrictEqual(wrong, []);
});
// R3-m6: the command word was matched as the literal `git` - a quoted, escaped, split or case-changed spelling, a
// variable holding it and a Windows `.exe` name committed or published ungated. The word is normalised the way the
// shell reads it before it is compared (case folded where the file system folds it: macOS and Windows).
test('guard-ungated-commit: git is found however the command word is spelled (2.1.6 re-verify 3 R3-m6)', () => {
  const { dir } = aliasRepo({});
  const caseless = process.platform === 'darwin' || process.platform === 'win32';
  const wrong = [];
  for (const command of ["'git' commit -qm x", '"git" push -q', 'g\\it commit -qm x', 'gi""t push -q', 'GIT=git; $GIT commit -qm x',
    'git.exe commit -qm x', ...(caseless ? ['Git commit -qm x', 'GIT push -q'] : [])]) {
    if (gateIn(dir, command) !== 2) wrong.push(`passed: ${command}`);
  }
  assert.deepStrictEqual(wrong, []);
});
// R3-m7: git anywhere in the text gated - an echo, a file name, a grep pattern and a script's own arguments named no
// git call, and a commit dry run commits nothing. Only a command word is a call now.
test('guard-ungated-commit: git in an argument position is no git call, and a commit dry run commits nothing (2.1.6 re-verify 3 R3-m7)', () => {
  const { dir } = aliasRepo({ ci: 'commit' });
  const wrong = [];
  for (const command of ['echo /usr/bin/git push', 'echo git ci', 'echo git push', 'echo git commit -m x', 'ls docs/git commit.md',
    'grep -c git push.log', 'npm run lint -- --fix git commit', 'git commit --dry-run -m x']) {
    if (gateIn(dir, command) !== 0) wrong.push(`gated: ${command}`);
  }
  assert.deepStrictEqual(wrong, []);
});
// R4-M2: the linear parser knew only the wrappers it lists, so a runner in front of git (`xcrun git push`, `arch -arm64
// git commit`, `bundle exec`, `direnv exec .`, `op run --`) was no git call and published ungated - the base gated any
// word sequence that reached git. A bare `git` word after a head that is not a data head (echo, grep, ls, npm ...) is the
// call; `echo git push` and `grep git log` stay text.
test('guard-ungated-commit: git behind a runner the parser does not list is still the call (2.1.6 re-verify 4 R4-M2)', () => {
  const { dir } = aliasRepo({});
  const wrong = [];
  for (const command of ['xcrun git push -q', 'arch -arm64 git push -q', 'arch -x86_64 git commit -qm x', 'xcrun git commit -qm x',
    'op run -- git push -q', 'direnv exec . git push -q', 'mise x -- git push -q', 'aws-vault exec dev -- git push -q',
    'bundle exec git push -q', 'pnpm exec git push -q', 'yarn run git push -q', 'taskset -c 0 git push -q',
    'flock /tmp/l git push -q', 'setsid git push -q', 'rtk git commit -qm x']) {
    if (gateIn(dir, command) !== 2) wrong.push(`passed: ${command}`);
  }
  for (const command of ['echo git push', 'printf "%s\\n" git commit', 'grep git log', 'man git commit', 'cat git push.txt', 'ls git commit.md',
    'npm run lint -- --fix git commit', 'yarn run build git push', 'gh pr view git push', 'node script.js git commit', 'cd git push', 'touch git push', 'rg git push', 'sed -n p git push']) {
    if (gateIn(dir, command) !== 0) wrong.push(`gated: ${command}`);
  }
  assert.deepStrictEqual(wrong, []);
});

// ---------------------------------------------------------------------------------------------
// audit 2026-10-10 (C01, C17, C18): the commit guard's whole-session reads and the receipt's batch, scope and format lines
// ---------------------------------------------------------------------------------------------
const writeTranscript = (dir: string, name: string, rows: Array<string | Row>, { quotesTyped = true } = {}) => {
  const tp = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(tp, [...(quotesTyped ? [...typedQuoteRows(), PUSH_AGAIN] : []), ...rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r)))].join('\n') + '\n');
  return tp;
};
const commitReceipt = (head: string, over: ReceiptPieces = {}) => [
  over.first || 'VERIFIED task-verify-code passed',
  over.auth || 'authorized: "commit it"',
  `head: ${head}`,
  over.spec || 'spec: 3 files',
  'live-probe: NOT RUN - fixture',
  over.format === null ? null : (over.format || FMT_LINE),
  over.findings === null ? null : (over.findings || 'findings: none'),
].filter((l) => l != null).join('\n') + '\n';
// A review's result line: a review skill counts once one follows its call (2026-10-22, the user's 'Fix ALL left gaps') -
// `Findings:` for review-code, review-security and the verify skills, a loop's `Outcome:`.
const resultRow = (ts?: string | Date, text = 'Findings: none') => ({ type: 'assistant', ...(ts ? { timestamp: ts instanceof Date ? ts.toISOString() : ts } : {}), message: { content: [{ type: 'text', text }] } });
const gateWith = (dir: string, command: string, extra = {}, env = {}) => runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command }, transcript_path: REVIEWED, ...extra }, {
  env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env }, cwd: dir,
});

test('audit 2026-10-10 C01: a verify Skill call past the old 256KB tail still counts as run in this session', () => {
  const dir = scratchRepo();
  const skill = { type: 'assistant', message: { id: 'm0', content: [{ type: 'tool_use', id: 't0', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  // 1.3MB of later rows between the Skill call and the commit (5e550024: the call sat 1.33MB back)
  const filler = Array.from({ length: 1300 }, (_, i) => ({ type: 'assistant', message: { id: `f${i}`, content: [{ type: 'text', text: 'x'.repeat(1000) }] } }));
  const tp = writeTranscript(dir, 'far-skill', [skill, resultRow(), ...filler]);
  const launched = writeTranscript(dir, 'far-launched', [skill, ...filler]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir)));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: tp }).status, 0, 'the Skill call 1.3MB back is in this session');
  const unfinished = gateWith(dir, 'git commit -am x', { transcript_path: launched });
  assert.equal(unfinished.status, 2, 'a call with no result line after it only launched (2026-10-22)');
  assert.match(unfinished.stderr, /names verify-code, but no run of it in this session reached its result line/);
  // The D8 probe of 2026-11-04: a run reviewed inline, kept its verdict in thinking, retried the same commit and gave
  // up after the second refusal. The refusal names the one move that clears it.
  assert.match(unfinished.stderr, /print the review's report in your reply - its `Findings:` line as text, never only in thinking - then commit again/);
  const none = writeTranscript(dir, 'no-skill', filler);
  // the receipt is this session's own: written after its transcript began (audit 2026-10-20 H4)
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir)));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: none });
  assert.equal(r.status, 2, 'a session with no Skill call anywhere is still refused');
  assert.match(r.stderr, /reached its result line/);
  // the tool-usage ledger is no evidence (2026-10-22, the user's 'Fix ALL left gaps'): its row carries no target, no
  // result and no refusal
  const ledger = path.join(dir, '.alfred', 'statistics', 'tools-usage');
  fs.mkdirSync(ledger, { recursive: true });
  fs.writeFileSync(path.join(ledger, 'sess-ledger.jsonl'), JSON.stringify({ ts: 'x', session: 'sess-ledger', tool: 'Skill', detail: 'task-verify-code', cwd: dir }) + '\n');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: none, session_id: 'sess-ledger' }).status, 2, 'a ledger Skill row is no run');
  // a malformed transcript fails toward the refusal, never a crash
  const bad = writeTranscript(dir, 'garbage', ['{not json', 'also not']);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir)));
  const garbage = gateWith(dir, 'git commit -am x', { transcript_path: bad });
  assert.equal(garbage.status, 2, 'garbage reads as no Skill call');
  assert.match(garbage.stderr, /reached its result line/);
});

test('audit 2026-10-10 C17: the user\'s own typed words are their consent even when an option label spells them too', () => {
  const dir = scratchRepo();
  const ask = { type: 'assistant', message: { id: 'q1', content: [{ type: 'tool_use', id: 'u1', name: 'AskUserQuestion', input: { questions: [{ question: 'Next?', options: [{ label: 'Commit and push', description: 'x' }, { label: 'Commit to develop', description: 'y' }] }] } }] } };
  const picked = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Commit to develop' }] } };
  const typed = { type: 'user', message: { role: 'user', content: 'commit and push' } };
  const withTyped = writeTranscript(dir, 'typed', [REVIEW_ROW, ask, picked, typed]);
  const noTyped = writeTranscript(dir, 'label-only', [REVIEW_ROW, ask, picked], { quotesTyped: false });
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', auth: 'authorized: "commit and push"' }));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: withTyped }).status, 0, 'the user typed it in a turn of their own');
  const r = gateWith(dir, 'git commit -am x', { transcript_path: noTyped });
  assert.equal(r.status, 2, 'with no typed turn carrying it, the quote is still the model\'s own label');
  assert.match(r.stderr, /option label THIS run wrote/);
  // a meta row (a skill body) carrying the words is no typed turn
  const meta = writeTranscript(dir, 'meta', [REVIEW_ROW, ask, picked, { type: 'user', isMeta: true, message: { role: 'user', content: 'commit and push' } }], { quotesTyped: false });
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: meta }).status, 2, 'a meta row is not the user typing');
});

test('audit 2026-10-10 C17: one receipt covers a reviewed batch - head: an ancestor of HEAD passes inside the reviewed set', () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const reviewed = headOf(dir);
  // the review covered a.txt, b.txt, c.txt (3 files); commit 1 takes a.txt + b.txt, commit 2 c.txt
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(reviewed, { first: 'VERIFIED the checkpoint' }));
  const gate = path.join(dir, '.alfred', 'docs', 'flow', 'COMMIT-GATE');
  // A receipt REWRITTEN below is the same review re-spelled, so it keeps the first one's time: the guard refuses a commit
  // made more than 2s before the receipt it is judged under, and a slow runner (the gate's Windows leg) crossed that.
  const writtenAt = fs.statSync(gate).mtime;
  const sameReview = () => fs.utimesSync(gate, writtenAt, writtenAt);
  assert.equal(gateIn(dir, 'git add a.txt b.txt && git commit -m one'), 0, 'commit 1 under the receipt');
  git('add', 'a.txt', 'b.txt'); git('commit', '-qm', 'one');
  assert.equal(gateIn(dir, 'git add c.txt && git commit -m two'), 0, 'commit 2: head: is an ancestor and the batch stays inside 3 files');
  // a fourth file the review never covered pushes the batch past spec:
  fs.writeFileSync(path.join(dir, 'd.txt'), forty());
  const over = gateFull(dir, 'git add c.txt d.txt && git commit -m two');
  assert.equal(over.status, 2, 'the batch now takes in 4 files against a 3-file spec');
  assert.match(over.stderr, /more than the 3 its spec: covered/);
  // a spec naming its paths is read by path
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(reviewed, { first: 'VERIFIED the checkpoint', spec: 'spec: 3 files - a.txt, b.txt, c.txt' }));
  sameReview();
  assert.equal(gateIn(dir, 'git add c.txt && git commit -m two'), 0, 'every file named');
  const named = gateFull(dir, 'git add c.txt d.txt && git commit -m two');
  assert.equal(named.status, 2, 'd.txt is not among the named paths');
  assert.match(named.stderr, /d\.txt, which spec: never names/);
  // a head that is no ancestor (another branch's commit) is a different commit
  git('checkout', '-qb', 'side', reviewed); fs.writeFileSync(path.join(dir, 'e.txt'), 'e\n'); git('add', 'e.txt'); git('commit', '-qm', 'side');
  const side = headOf(dir); git('checkout', '-q', '-');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(side, { first: 'VERIFIED the checkpoint' }));
  assert.match(gateFull(dir, 'git add c.txt && git commit -m two').stderr, /the review ran against a different commit/, 'not an ancestor');
  // a commit made BEFORE the receipt was written was never under it
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(reviewed, { first: 'VERIFIED the checkpoint' }));
  const future = Date.now() / 1000 + 60; fs.utimesSync(gate, future, future); // the receipt reads as written after commit 1
  assert.match(gateFull(dir, 'git add c.txt && git commit -m two').stderr, /made before this receipt was written/, 'an older commit is outside the receipt');
});

test('hooks audit 2026-12-25 B4-12: a project folder with an accent counts as a touched project', () => {
  const { dir, git } = pushRepo();
  for (const app of ['caf\u00e9', 'consumer']) {
    fs.mkdirSync(path.join(dir, 'apps', app), { recursive: true });
    fs.writeFileSync(path.join(dir, 'apps', app, 'a.ts'), forty());
  }
  git('add', '-A'); git('commit', '-qm', 'feat: two apps');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: null }));
  const r = gateFull(dir, 'git push');
  assert.equal(r.status, 2, 'two projects and no scope: line');
  assert.match(r.stderr.normalize('NFC'), /caf\u00e9/, 'the denial names the folder as it is written');
});

test('audit 2026-10-10 C17: a single-project push needs no scope: line', () => {
  const { dir, git } = pushRepo();
  fs.mkdirSync(path.join(dir, 'libs', 'feature-admin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'libs', 'feature-admin', 'a.ts'), forty());
  git('add', '-A'); git('commit', '-qm', 'feat: admin');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: null }));
  assert.equal(gateIn(dir, 'git push'), 0, 'one project touched - the probe needs no scope line');
});

test('audit 2026-10-10 C18: a commit receipt carries the formatter check and its clean verdict', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const at = (format: string | null) => { writeReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { first: 'VERIFIED the checkpoint', format })); return gateFull(dir, 'git commit -am x'); };
  const none = at(null);
  assert.equal(none.status, 2, 'no format: line');
  assert.match(none.stderr, /no format: line - a commit receipt records the formatter CHECK/);
  assert.equal(at('format: npx prettier --check - 2 files need formatting').status, 2, 'a format line with no clean verdict');
  assert.equal(at('format: npx prettier --check src - clean over 3 staged files').status, 0, 'the check and its clean verdict');
  assert.equal(at('format: dotnet format --verify-no-changes - Clean over 3 staged files').status, 0, 'case does not matter');
  assert.equal(at('format: skipped - "skip the formatter, just commit"').status, 0, 'the user\'s quoted waiver stands in');
  assert.equal(at('format: skipped - "what time is it?"').status, 2, 'a quote that waives nothing does not');
  // the publish receipt is not held to it
  const { dir: pdir, git } = pushRepo();
  fs.writeFileSync(path.join(pdir, 'b.txt'), forty()); git('add', '-A'); git('commit', '-qm', 'b');
  writeReceipt(pdir, 'PUSH-GATE', pushReceipt(headOf(pdir)));
  assert.equal(gateIn(pdir, 'git push'), 0, 'a push receipt needs no format: line');
});

// ---------------------------------------------------------------------------------------------
// audit 2026-10-10 (T4 cross-track: C30, C17, C18): the receipt's findings: line, its security count, a review older than
// the staged files, an ask answered before the review, and the denial naming the picked option
// ---------------------------------------------------------------------------------------------
test('audit 2026-10-10 C30: a commit receipt carries the review\'s findings: line', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const at = (findings: string | null) => { writeReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { first: 'VERIFIED the checkpoint', findings })); return gateFull(dir, 'git commit -am x'); };
  const none = at(null);
  assert.equal(none.status, 2, 'no findings: line');
  assert.match(none.stderr, /no findings: line - a commit receipt carries the review's Findings field/);
  assert.equal(at('findings:').status, 2, 'an empty findings: line');
  assert.equal(at('findings: none').status, 0);
  assert.equal(at('findings: 0 BLOCKER, 0 MATERIAL, 2 MINOR').status, 0, 'a count by severity');
  assert.equal(at('findings: skipped - "skip the review, just commit"').status, 0, 'the user\'s quoted waiver');
  assert.equal(at('findings: skipped - "what time is it?"').status, 2, 'a quote that waives nothing');
  assert.equal(at('findings: none\nreviewer-note: an unknown line').status, 0, 'an unknown line is never refused');
});

test('audit 2026-10-10 C18: security: over <N> files is held to what the commit takes in', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const at = (sec: string) => {
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { first: 'VERIFIED the checkpoint and the security review', spec: `spec: 3 files\n${sec}` }));
    return gateFull(dir, 'git add -A && git commit -m x');
  };
  const short = at('security: auth ok, secrets ok - over 1 files');
  assert.equal(short.status, 2, 'the security half read 1 of 3 files');
  assert.match(short.stderr, /security: covered 1 file\(s\) but this commit takes in 3/);
  assert.equal(at('security: auth ok, secrets ok - over 3 files').status, 0);
  assert.equal(at('security: auth ok, secrets ok').status, 0, 'no count: not compared');
});

test('audit 2026-10-10 C17: a receipt written before a staged file last changed does not cover it', () => {
  const dir = scratchRepo('js');
  const head = headOf(dir);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { first: 'VERIFIED the checkpoint' }));
  const receipt = path.join(dir, '.alfred', 'docs', 'flow', 'COMMIT-GATE');
  // a.js moves a minute past the receipt, rather than the receipt a minute back: that would predate the session (H4)
  const aTxt = path.join(dir, 'a.js');
  const written = fs.statSync(aTxt).mtime;
  const later = new Date(Date.now() + 60 * 1000);
  fs.utimesSync(aTxt, later, later);
  const r = gateFull(dir, 'git commit -am x');
  assert.equal(r.status, 2, 'a.js changed after the receipt');
  assert.match(r.stderr, /a\.js changed after this receipt was written - the review never saw that version/);
  fs.utimesSync(aTxt, written, written);
  fs.utimesSync(receipt, new Date(), new Date());
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'a receipt written after the last edit');
  // inside the clock slack
  const now = Date.now();
  fs.utimesSync(receipt, new Date(now - 1000), new Date(now - 1000));
  fs.utimesSync(path.join(dir, 'a.js'), new Date(now), new Date(now));
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'one second apart is within the 2s slack');
});

test('audit 2026-10-10 C17: an answered: ask that came before every review is no consent to the reviewed commit', () => {
  const dir = scratchRepo();
  // the edits came before the 09:10 review these rows date, so the review saw them (the freshness check, 2026-10-22)
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.utimesSync(path.join(dir, f), new Date('2026-10-10T08:00:00Z'), new Date('2026-10-10T08:00:00Z'));
  const answer = (ts: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Commit the fix now?', options: [{ label: 'Commit (Recommended)' }, { label: 'Hold' }] }], answers: { 'Commit the fix now?': 'Commit (Recommended)' } } });
  const review = (ts: string) => ({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } });
  const early = writeTranscript(dir, 'ask-first', [answer('2026-10-10T09:17:02Z'), review('2026-10-10T09:25:41Z'), resultRow('2026-10-10T09:28:00Z')]);
  const late = writeTranscript(dir, 'review-first', [review('2026-10-10T09:10:00Z'), resultRow('2026-10-10T09:12:00Z'), answer('2026-10-10T09:17:02Z')]);
  const seat = writeTranscript(dir, 'seat-first', [{ type: 'assistant', timestamp: '2026-10-10T09:10:00Z', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'alfred-code:aspnet-verifier', prompt: 'review the change: `git diff HEAD`' } }] } },
    { type: 'user', timestamp: '2026-10-10T09:12:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a1', content: 'VERIFIED - no findings' }] } }, answer('2026-10-10T09:17:02Z')]);
  const noReview = writeTranscript(dir, 'no-review', [answer('2026-10-10T09:17:02Z')]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', auth: 'answered: Commit (Recommended)' }));
  // feedback 2026-12-07: a pick before a clean review, with no file changed after it, is consent to the same diff
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: early }).status, 0, 'no file changed after the pick: it stands');
  // a file changed after the pick (a review fix) - the review still saw it, at 09:20 before the 09:25 review
  fs.utimesSync(path.join(dir, 'a.txt'), new Date('2026-10-10T09:20:00Z'), new Date('2026-10-10T09:20:00Z'));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: early });
  assert.equal(r.status, 2, 'the ask was answered before the review ran, and a file changed after it (5e550044)');
  assert.match(r.stderr, /was answered before any review ran in this session, and a\.txt changed after it/);
  fs.utimesSync(path.join(dir, 'a.txt'), new Date('2026-10-10T08:00:00Z'), new Date('2026-10-10T08:00:00Z'));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: late }).status, 0, 'review, then the ask');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: seat }).status, 0, 'a verifier seat counts as the review');
  const unreviewed = gateWith(dir, 'git commit -am x', { transcript_path: noReview });
  assert.equal(unreviewed.status, 2, 'no review in the transcript: the ask is not judged, the receipt is refused (2026-10-22)');
  assert.match(unreviewed.stderr, /names no review and no review ran in this session/);
});

// An answer guard-stop-contract writes for an away user is a hook's, so it consents to nothing: not a commit, not a push, not a deletion.
test('the answer an auto-run hook writes is no consent for the commit gate, the push gate or a deletion', () => {
  const question = 'Approve the plan? Each stage ends in a local commit.';
  const written = askAway([picked(question, 'Approve - run it in this session')]).r;
  const label = (JSON.parse(written.stdout) as { hookSpecificOutput: { updatedInput: { answers: Record<string, string> } } }).hookSpecificOutput.updatedInput.answers[question] ?? '';
  assert.equal(label, 'Approve - run it in this session (Recommended)', 'the first hook answers the approval');
  const rows = (source: string, picked = label) => [
    { type: 'assistant', timestamp: '2026-10-10T09:10:00Z', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } },
    resultRow('2026-10-10T09:12:00Z'),
    { type: 'user', timestamp: '2026-10-10T09:17:02Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(source), toolUseResult: { answers: { [question]: picked } } },
  ];
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), 'one\n'); git('add', '-A'); git('commit', '-qm', 'second');
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  for (const f of ['a.txt', 'b.txt']) fs.utimesSync(path.join(dir, f), new Date('2026-10-10T08:00:00Z'), new Date('2026-10-10T08:00:00Z'));
  const head = headOf(dir);
  // the transcripts first: a receipt written before the session began is absent
  const byHook = writeTranscript(dir, 'hook-answer', rows('hook'));
  const personRows = writeTranscript(dir, 'person-answer', rows('user_temporary'));
  writeStateReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { first: 'VERIFIED the checkpoint', auth: `answered: ${label}` }));
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `answered: ${label}`, spec: 'spec: 1 commit', probe: 'live-probe: NOT RUN - fixture' }));
  for (const command of ['git commit -am x', 'git push']) {
    const r = gateWith(dir, command, { transcript_path: byHook });
    assert.equal(r.status, 2, `${command}: ${r.stderr.slice(0, 200)}`);
  }
  // the label the hook takes is no yes to a commit even from a person
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: personRows }).stderr, /was not a yes to this commit/);
  // the control: the same receipt opens the commit on a commit label, so the refusals above are about the label the hook wrote
  const commit = 'Commit (Recommended)';
  const person = writeTranscript(dir, 'person-commit', rows('user_temporary', commit));
  writeStateReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { first: 'VERIFIED the checkpoint', auth: `answered: ${commit}` }));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: person }).status, 0, 'a person\'s pick');
  const removal = runIn('shell-guards.js', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf .git' }, transcript_path: byHook }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir });
  assert.equal(removal.status, 2, `a deletion still asks: ${removal.stderr.slice(0, 200)}`);
});

// H3 (file-splits): the publish block of a commit-and-push reads the commit caches early, through the PUSH-GATE receipt's answered: pick. Before the
// lift, that read hit a `let` not yet run (a ReferenceError, exit 1, the command went on); now the caches are fields of the call's context, so the
// read works and the pick that came before every review gets its ask. A push alone is not pinned here.
test('H3: a commit-and-push whose PUSH-GATE answered: pick came before the first review asks, where it once crashed and passed', () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), 'one\n'); git('add', '-A'); git('commit', '-qm', 'second');
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, `${f}.txt`), forty());
  const head = headOf(dir);
  const answer = { type: 'user', timestamp: '2026-10-10T09:17:02Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Push the fix now?', options: [{ label: 'Push now (Recommended)' }, { label: 'Hold' }] }], answers: { 'Push the fix now?': 'Push now (Recommended)' } } };
  const review = { type: 'assistant', timestamp: '2026-10-10T09:25:41Z', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  // the transcript first: a receipt written before the session began is absent
  const tp = writeTranscript(dir, 'pick-before-review', [answer, review, resultRow('2026-10-10T09:28:00Z')]);
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: 'answered: Push now (Recommended)', spec: 'spec: 1 commit', probe: 'live-probe: NOT RUN - fixture' }));
  writeStateReceipt(dir, 'COMMIT-GATE', commitReceipt(head, { auth: 'authorized: "commit and push"' }));
  const r = gateWith(dir, 'git commit -am x && git push', { transcript_path: tp });
  // legacyBlock turns the guard's ask into the exit 2 and stderr text the rest of this file reads; a crash would be exit 1 with a ReferenceError
  assert.equal(r.status, 2, `an ask, not a crash: ${r.stderr.slice(0, 300)}`);
  assert.doesNotMatch(r.stderr, /ReferenceError/);
  assert.match(r.stderr, /was answered before any review ran in this session/);
});

// P1 (file-splits): a `git push` ALONE has no commit in the command, so `ctx.commitMatch` is null. The same PUSH-GATE `answered:` pick that
// came before the first review made `changedSince` read `commitSet`, which read `commitMatch.index` and threw a TypeError: the hook exited 1,
// which does not block, and the push ran with no gate (through the dispatcher the throw became exit 0 and a non-blocking systemMessage, so the push
// ran there too). P2: what a push sends is the local commits no remote holds, so a push alone judges those, never the uncommitted tree.
// `commitAfterPick` dates the fixture's unpushed commit after the pick (2026-10-10), else before it; the three files are dirty, fresh, either way.
function pushAlonePick(pickAfterReview: boolean, commitAfterPick = false) {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), 'one\n'); git('add', '-A');
  spawnSync('git', ['-C', dir, 'commit', '-qm', 'second'], { encoding: 'utf8', env: { ...process.env, ...(commitAfterPick ? {} : { GIT_COMMITTER_DATE: '2026-10-09T00:00:00Z' }) } });
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, `${f}.txt`), forty());
  const head = headOf(dir);
  const answer = (ts: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Push the fix now?', options: [{ label: 'Push now (Recommended)' }, { label: 'Hold' }] }], answers: { 'Push the fix now?': 'Push now (Recommended)' } } });
  const review = (ts: string) => ({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } });
  const rows = pickAfterReview
    ? [review('2026-10-10T09:17:02Z'), resultRow('2026-10-10T09:18:00Z'), answer('2026-10-10T09:25:41Z')]
    : [answer('2026-10-10T09:17:02Z'), review('2026-10-10T09:25:41Z'), resultRow('2026-10-10T09:28:00Z')];
  const tp = writeTranscript(dir, pickAfterReview ? 'push-alone-pick-after' : 'push-alone-pick-before', rows);
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: 'answered: Push now (Recommended)', spec: 'spec: 1 commit', probe: 'live-probe: NOT RUN - fixture' }));
  return { dir, tp };
}

test('P2: a push alone asks when a commit made after an answered-before-review pick is not on any remote, naming that commit\'s file', () => {
  const { dir, tp } = pushAlonePick(false, true);
  const r = gateWith(dir, 'git push', { transcript_path: tp });
  assert.equal(r.status, 2, `an ask, not a crash (exit 1 ran the push ungated): ${r.stderr.slice(0, 300)}`);
  assert.doesNotMatch(r.stderr, /TypeError/);
  assert.match(r.stderr, /was answered before any review ran in this session, and b\.txt changed after it/, 'the commit\'s file, not the dirty a.txt or c.txt');
});

test('P2: a push alone is not asked for an uncommitted file touched after the pick - the push does not send it', () => {
  const { dir, tp } = pushAlonePick(false);
  fs.writeFileSync(path.join(dir, 'scratch.txt'), 'new\n');
  const r = gateWith(dir, 'git push', { transcript_path: tp });
  assert.equal(r.status, 0, `the only unpushed commit is older than the pick: ${r.stderr.slice(0, 300)}`);
});

test('P2: a commit-and-push still asks for a file changed after the pick, though no unpushed commit is newer than it', () => {
  const { dir, tp } = pushAlonePick(false);
  writeStateReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { auth: 'authorized: "commit and push"' }));
  const r = gateWith(dir, 'git commit -am x && git push', { transcript_path: tp });
  assert.equal(r.status, 2, `the commit takes the dirty files in: ${r.stderr.slice(0, 300)}`);
  assert.match(r.stderr, /was answered before any review ran in this session, and [abc]\.txt/);
});

// P2 round 1: a push sends its own sources, not HEAD. `main` (HEAD) holds one unpushed commit made BEFORE the pick; `feat` holds one made AFTER it.
// The question says what a push that does more than send one branch needs said ('push all', 'tags'): without it the pick is no word.
function branchPick(question = 'Push the fix now?') {
  const { dir, git } = pushRepo();
  const at = (date: string, ...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date } });
  fs.writeFileSync(path.join(dir, 'b.txt'), 'one\n'); git('add', '-A'); at('2026-10-09T00:00:00Z', 'commit', '-qm', 'old');
  git('switch', '-qc', 'feat');
  fs.writeFileSync(path.join(dir, 'f.txt'), 'fix\n'); git('add', '-A'); git('commit', '-qm', 'review fix after the pick');
  git('switch', '-q', 'main');
  const answer = { type: 'user', timestamp: '2026-10-10T09:17:02Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question, options: [{ label: 'Push now (Recommended)' }, { label: 'Hold' }] }], answers: { [question]: 'Push now (Recommended)' } } };
  const review = { type: 'assistant', timestamp: '2026-10-10T09:25:41Z', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  const tp = writeTranscript(dir, 'branch-pick', [answer, review, resultRow('2026-10-10T09:28:00Z')]);
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { auth: 'answered: Push now (Recommended)', spec: 'spec: 1 commit', probe: 'live-probe: NOT RUN - fixture' }));
  return { dir, tp };
}

test('P2 round 1: a push of a named branch other than HEAD asks for that branch\'s post-pick commit', () => {
  const { dir, tp } = branchPick();
  const r = gateWith(dir, 'git push origin feat', { transcript_path: tp });
  assert.equal(r.status, 2, `the fix on feat ships with the push: ${r.stderr.slice(0, 300)}`);
  assert.match(r.stderr, /was answered before any review ran in this session, and f\.txt changed after it/);
});

test('P2 round 1: git push --all asks for the post-pick commit of a branch that is not HEAD', () => {
  const { dir, tp } = branchPick('Push all to origin?');
  const r = gateWith(dir, 'git push --all origin', { transcript_path: tp });
  assert.equal(r.status, 2, `the fix on feat ships with the push: ${r.stderr.slice(0, 300)}`);
  assert.match(r.stderr, /and f\.txt changed after it/);
});

test('P2 round 1: a push of HEAD under another name still measures HEAD, and a push of a branch holding no post-pick commit passes', () => {
  const { dir, tp } = branchPick();
  // HEAD (main) holds only the pre-pick commit, so it passes whatever name it is sent under
  assert.equal(gateWith(dir, 'git push origin HEAD:refs/heads/x', { transcript_path: tp }).status, 0, 'HEAD sends only the old commit');
  assert.equal(gateWith(dir, 'git push origin main', { transcript_path: tp }).status, 0, 'main sends only the old commit - feat\'s fix is not on it');
  spawnSync('git', ['-C', dir, 'switch', '-q', 'feat'], { encoding: 'utf8' });
  const head = gateWith(dir, 'git push origin HEAD:refs/heads/x', { transcript_path: tp });
  assert.equal(head.status, 2, `HEAD is feat now: ${head.stderr.slice(0, 300)}`);
  assert.match(head.stderr, /and f\.txt changed after it/);
});

test('P2 round 2: a pushed branch named like a top-level file is read as a revision, not refused as ambiguous', () => {
  const { dir, tp } = branchPick();
  fs.writeFileSync(path.join(dir, 'main'), 'a file named like the branch\n');
  const r = gateWith(dir, 'git push origin main', { transcript_path: tp });
  assert.equal(r.status, 0, `main holds only the pre-pick commit: ${r.stderr.slice(0, 300)}`);
});

test('P2 round 2: a push of a tag whose commit was made after the pick asks, by name, by refs/tags/ and by --tags', () => {
  const { dir, tp } = branchPick('Push the fix and the tags now?');
  spawnSync('git', ['-C', dir, 'tag', 'v1', 'feat'], { encoding: 'utf8' });
  for (const command of ['git push origin v1', 'git push origin refs/tags/v1', 'git push --tags', 'git push --tags origin']) {
    const r = gateWith(dir, command, { transcript_path: tp });
    assert.equal(r.status, 2, `${command}: the fix under the tag ships with the push: ${r.stderr.slice(0, 300)}`);
    assert.match(r.stderr, /and f\.txt changed after it/, command);
  }
  assert.equal(gateWith(dir, 'git push origin main', { transcript_path: tp }).status, 0, 'a push of main sends no tag');
});

test('P2 round 3: a push whose destination is a tag measures its source', () => {
  const { dir, tp } = branchPick('Push the fix now, and delete x?');
  spawnSync('git', ['-C', dir, 'tag', 'v1', 'feat'], { encoding: 'utf8' });
  for (const command of ['git push origin v1:refs/tags/v1', 'git push origin feat:refs/tags/x', 'git push origin +feat:refs/tags/x']) {
    const r = gateWith(dir, command, { transcript_path: tp });
    assert.equal(r.status, 2, `${command}: the fix under the tag ships with the push: ${r.stderr.slice(0, 300)}`);
    // a pick opens no refspec with two different sides, so it is held before the measure
    assert.match(r.stderr, /was not a yes to this push/, command);
  }
  assert.equal(gateWith(dir, 'git push origin :refs/tags/x', { transcript_path: tp }).status, 0, 'a colon with no source deletes: it sends no commit');
});

// Final fix wave I1: a push option's value read as the delete flag skipped the tag's measure.
test('final fix wave I1: a push option whose value holds a d is no delete, so the tag is still measured', () => {
  const { dir, tp } = branchPick('Push the fix and the tags now, and delete v1?');
  spawnSync('git', ['-C', dir, 'tag', 'v1', 'feat'], { encoding: 'utf8' });
  for (const command of ['git push -o -d origin refs/tags/v1', 'git push -odraft origin v1:refs/tags/v1', 'git push --push-option=ci -o ci.skip origin refs/tags/v1']) {
    const r = gateWith(dir, command, { transcript_path: tp });
    assert.equal(r.status, 2, `${command}: the fix under the tag ships with the push: ${r.stderr.slice(0, 300)}`);
    // the two-sided refspec is held for the pick before the measure
    assert.match(r.stderr, command.includes(':') ? /was not a yes to this push/ : /and f\.txt changed after it/, command);
  }
  for (const command of ['git push origin feat', 'git push -o -d origin feat', 'git push -odraft origin feat', 'git push -o ci.skip origin feat']) {
    const r = gateWith(dir, command, { transcript_path: tp });
    assert.equal(r.status, 2, `round 1 I-1, ${command}: a branch push gets the plain push's verdict: ${r.stderr.slice(0, 300)}`);
  }
  assert.equal(gateWith(dir, 'git push -o ci.skip origin -d refs/tags/v1', { transcript_path: tp }).status, 0, 'a real delete after an option still sends no commit');
  assert.equal(gateWith(dir, 'git push origin -- refs/tags/v1 -d', { transcript_path: tp }).status, 2, 'a word after -- is no flag');
});

test('P2 round 3: deleting a tag sends no commit, whether the tag is local or not', () => {
  const { dir, tp } = branchPick('Delete the tag v1 and push the fix now?');
  const gone = gateWith(dir, 'git push origin --delete refs/tags/v1', { transcript_path: tp });
  assert.equal(gone.status, 0, `no local tag: nothing to read, nothing sent: ${gone.stderr.slice(0, 300)}`);
  spawnSync('git', ['-C', dir, 'tag', 'v1', 'feat'], { encoding: 'utf8' });
  for (const command of ['git push origin --delete refs/tags/v1', 'git push origin -d refs/tags/v1']) {
    const r = gateWith(dir, command, { transcript_path: tp });
    assert.equal(r.status, 0, `${command}: a delete sends no commit: ${r.stderr.slice(0, 300)}`);
  }
});

test('P2: a forge merge asks for a commit made after the pick that no remote holds', () => {
  const { dir, tp } = pushAlonePick(false, true);
  const r = gateWith(dir, 'gh pr merge 1 --merge', { transcript_path: tp });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /was answered before any review ran in this session, and b\.txt changed after it/);
});

test('P1: a push alone whose pick came after the review keeps its verdict', () => {
  const { dir, tp } = pushAlonePick(true);
  const r = gateWith(dir, 'git push', { transcript_path: tp });
  assert.equal(r.status, 0, `the pick followed the review: ${r.stderr.slice(0, 300)}`);
});

// P1 round 1: an answered: pick before the first review is measured through `commitSet`, whose `git rev-parse --verify -q HEAD` throws on an unborn
// HEAD and outside a repo. That throw ended the hook with exit 1, which does not block, so the publish ran ungated. The receipt is refused now.
function unmeasuredPick(kind: 'orphan' | 'norepo') {
  const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), `p1-${kind}-`)));
  // a merge in a repository written on the call needs it said
  const question = kind === 'norepo' ? 'It lives in o/r. Publish now?' : 'Publish now?';
  if (kind === 'orphan') { spawnSync('git', ['init', '-q', dir], { encoding: 'utf8' }); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); }
  const answer = { type: 'user', timestamp: '2026-10-10T09:17:02Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question, options: [{ label: 'Publish now (Recommended)' }, { label: 'Hold' }] }], answers: { [question]: 'Publish now (Recommended)' } } };
  const review = { type: 'assistant', timestamp: '2026-10-10T09:25:41Z', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  const tp = writeTranscript(dir, 'unmeasured', [answer, review, resultRow('2026-10-10T09:28:00Z')]);
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt('a'.repeat(40), { auth: 'answered: Publish now (Recommended)', spec: 'spec: 1 commit', probe: 'live-probe: NOT RUN - fixture' }));
  return { dir, tp };
}

// refuseWipPush ends this one before the receipt is judged (its unread-range refusal), so it pins only 'no exit 1'; it guards the day that helper file is absent.
test('P1 round 1: a git push from an unborn HEAD is refused by the wip push check first, and never exits 1', () => {
  const { dir, tp } = unmeasuredPick('orphan');
  const r = gateWith(dir, 'git push origin main', { transcript_path: tp });
  assert.equal(r.status, 2, `an ask, not a crash: ${r.stderr.slice(0, 300)}`);
  assert.doesNotMatch(r.stderr, /rev-parse|Command failed/);
});

test('P1 round 1: a forge merge from an unborn HEAD with an answered-before-review pick is asked, never an exit 1', () => {
  const { dir, tp } = unmeasuredPick('orphan');
  for (const command of ['gh pr merge 1 --merge', 'gh pr create --fill']) {
    const r = gateWith(dir, command, { transcript_path: tp });
    assert.equal(r.status, 2, `${command}: an ask, not a crash: ${r.stderr.slice(0, 300)}`);
    assert.match(r.stderr, /could not be read here/);
  }
});

test('P1 round 1: a forge merge outside any repo with an answered-before-review pick is asked, never an exit 1', () => {
  const { dir, tp } = unmeasuredPick('norepo');
  const r = gateWith(dir, 'gh pr merge 1 --merge -R o/r', { transcript_path: tp });
  assert.equal(r.status, 2, `an ask, not a crash: ${r.stderr.slice(0, 300)}`);
  assert.match(r.stderr, /could not be read here/);
});

// Final fix wave C1: a repository with no commit yet let its first commit through ungated, since `barSet`'s HEAD read threw and its catch exited 0.
// The staged change is measured against the empty tree now, and judged as every other commit is.
function unbornRepo(fileCount: number, lines: () => string) {
  const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'unborn-')));
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'test');
  for (const f of ['a', 'b', 'c'].slice(0, fileCount)) fs.writeFileSync(path.join(dir, `${f}.txt`), lines());
  return { dir, git };
}

test('final fix wave C1: a first commit of a feature in a repository with no commit is judged like one over a seed', () => {
  const { dir, git } = unbornRepo(3, forty);
  git('add', '-A');
  const staged = gateFull(dir, 'git commit -m feat');
  assert.equal(staged.status, 2, `the unborn first commit is gated: ${staged.stderr.slice(0, 300)}`);
  assert.match(staged.stderr, /without the pre-commit gate receipt/);
  const seeded = scratchRepo();
  spawnSync('git', ['-C', seeded, 'add', '-A'], { encoding: 'utf8' });
  const over = gateFull(seeded, 'git commit -m feat');
  assert.equal(over.status, staged.status, 'the same verdict the seeded repo gets');
  assert.equal(blockText(staged).split('\n')[0]!.replace(/\d+/g, 'N'), blockText(over).split('\n')[0]!.replace(/\d+/g, 'N'), 'with the same first line');
  const chained = gateFull(dir, 'git add -A && git commit -m feat');
  assert.equal(chained.status, 2, `a chained add and commit: ${chained.stderr.slice(0, 300)}`);
});

test('final fix wave C1: a tiny first commit gets the verdict a tiny commit over a seed gets, and a commit outside any repository passes', () => {
  const { dir, git } = unbornRepo(1, () => 'one\n');
  git('add', '-A');
  assert.equal(gateIn(dir, 'git commit -m typo'), 0, 'a one-line first commit with the user\'s word passes as a trivial one');
  const seeded = unbornRepo(1, () => 'seed\n');
  seeded.git('add', '-A'); seeded.git('commit', '-qm', 'seed');
  fs.writeFileSync(path.join(seeded.dir, 'a.txt'), 'seed\ntwo\n');
  assert.equal(gateIn(seeded.dir, 'git commit -am typo'), 0, 'control: the same over a seed');
  const none = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'norepo-')));
  assert.equal(gateIn(none, 'git commit -m x'), 0, 'outside any repository there is nothing to measure');
});

test('round 1 O-1: a first commit that names its paths is scanned for what it adds, as the plain one is', () => {
  const { dir, git } = unbornRepo(1, () => `const a = '${TOKEN}';\n`);
  git('add', '-A');
  const plain = gateFull(dir, 'git commit -m typo');
  assert.match(plain.stderr, SCAN_BLOCK, 'control: the plain first commit is scanned');
  for (const c of ['git commit -m typo a.txt', 'git commit -m typo --only a.txt', 'git commit -m typo --include a.txt']) {
    const r = gateFull(dir, c);
    assert.equal(r.status, 2, `${c}: ${r.stderr.slice(0, 300)}`);
    assert.match(r.stderr, SCAN_BLOCK, c);
    assert.match(r.stderr, /a\.txt:1 - a credential-shaped literal/, c);
  }
});

test('2026-10-22 own reviewers: review-code and review-security are reviews the gate reads, the built-in is not, and the denial names ours', () => {
  const dir = scratchRepo();
  const answer = (ts: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Commit the fix now?', options: [{ label: 'Commit (Recommended)' }, { label: 'Hold' }] }], answers: { 'Commit the fix now?': 'Commit (Recommended)' } } });
  const skill = (ts: string, name: string) => ({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: name } }] } });
  const ours = ['review-code', 'review-security'].map((name) => [name, writeTranscript(dir, `ask-first-${name}`, [answer('2026-10-22T09:17:02Z'), skill('2026-10-22T09:25:41Z', name), resultRow('2026-10-22T09:28:00Z')])]);
  const builtin = writeTranscript(dir, 'ask-first-builtin', [answer('2026-10-22T09:17:02Z'), skill('2026-10-22T09:25:41Z', 'security-review')]);
  const silent = writeTranscript(dir, 'no-skill', [{ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'x' }] } }]);
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', auth: 'answered: Commit (Recommended)' }));
  for (const [name, tp] of ours) {
    const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
    assert.equal(r.status, 2, `${name} is a review: the ask came before it`);
    assert.match(r.stderr, /was answered before any review ran in this session/);
  }
  const builtinOnly = gateWith(dir, 'git commit -am x', { transcript_path: builtin });
  assert.equal(builtinOnly.status, 2, 'the built-in is no review the gate reads: the ask is not judged, and no review ran');
  assert.match(builtinOnly.stderr, /names no review and no review ran in this session/);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const replay = gateWith(dir, 'git commit -am x', { transcript_path: silent });
  assert.equal(replay.status, 2, 'a receipt naming review-code with no Skill call is a replay');
  assert.match(replay.stderr, /names review-code, but no run of it in this session reached its result line/);
  // the user's TYPED review is the run too: `/review-code` arrives as a command-name row, never a Skill tool call
  for (const name of ['review-code', 'review-security']) {
    // the transcript first: a receipt written before the session began is absent
    const typed = writeTranscript(dir, `typed-${name}`, [{ type: 'user', message: { role: 'user', content: `<command-name>/${name}</command-name>` } }, resultRow()]);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${name} inline` }) + 'security: auth ok, secrets ok, injection ok, data-access n/a - over 9 files\n');
    const r = gateWith(dir, 'git commit -am x', { transcript_path: typed });
    assert.doesNotMatch(r.stderr, /reached its result line/, `a typed /${name} is the review run`);
    assert.equal(r.status, 0, `and the receipt stands: ${r.stderr.slice(0, 200)}`);
  }
  const bare = gateFull(scratchRepo(), 'git commit -am x');
  assert.equal(bare.status, 2, 'no receipt');
  assert.match(bare.stderr, /task-verify-code or review-code, plus review-security/, 'the denial names our reviews');
  assert.doesNotMatch(bare.stderr, /\/security-review|\/code-review/, 'never the built-in');
});

test('2026-10-22 review proof: a VERIFIED line naming a review needs a run of that review, never any skill load', () => {
  const dir = scratchRepo();
  const skill = (id: string, name: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Skill', input: { skill: name } }] } });
  const SEC = 'security: auth ok, secrets ok, injection ok, data-access n/a - over 3 files\n';
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const other = writeTranscript(dir, 'other-skill', [skill('a', 'javascript'), resultRow()]);
  const typedOther = writeTranscript(dir, 'typed-other', [{ type: 'user', message: { role: 'user', content: '<command-name>/habits-root-cause</command-name>' } }]);
  const secOnly = writeTranscript(dir, 'sec-only', [skill('a', 'review-security'), resultRow()]);
  const both = writeTranscript(dir, 'both', [skill('a', 'review-code'), resultRow(), skill('b', 'review-security'), resultRow()]);
  const spaced = writeTranscript(dir, 'namespaced', [skill('a', 'alfred-code:review-code'), resultRow()]);
  const taskVerify = writeTranscript(dir, 'task-verify', [skill('a', 'task-verify-code'), resultRow()]);
  const none = writeTranscript(dir, 'none', [{ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'x' }] } }]);
  // the result line, 2026-10-22 (the user's 'Fix ALL left gaps'): a review counts once its line follows the call
  const launched = writeTranscript(dir, 'launched', [skill('a', 'review-code')]);
  const before = writeTranscript(dir, 'line-before', [resultRow(), skill('a', 'review-code')]);
  const prose = writeTranscript(dir, 'prose', [skill('a', 'review-code'), resultRow(undefined, 'No findings so far, still reading.')]);
  const bold = writeTranscript(dir, 'bold', [skill('a', 'review-code'), resultRow(undefined, 'table\n\n**Findings:** 1 BLOCKER, 0 MATERIAL, 0 MINOR')]);
  const abandoned = writeTranscript(dir, 'abandoned', [skill('a', 'review-security'), skill('b', 'review-code'), resultRow()]);
  const seatReport = writeTranscript(dir, 'seat-report', [skill('a', 'review-code'),
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'v1', name: 'Agent', input: { subagent_type: 'alfred-code:node-verifier', prompt: 'review `git diff HEAD`' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'v1', content: [{ type: 'text', text: 'table\nFindings: none\nstatus: SIGNED_OFF' }] }] } }]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  for (const tp of [other, typedOther]) {
    const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
    assert.equal(r.status, 2, 'another skill\'s load is not the review the receipt names');
    assert.match(r.stderr, /names review-code, but no run of it in this session reached its result line/);
  }
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: spaced }).status, 0, 'a namespaced review-code is the run');
  for (const [tp, why] of [[launched, 'a review that only launched'], [before, 'a result line before the call'], [prose, 'prose naming no result field']]) {
    const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
    assert.equal(r.status, 2, why);
    assert.match(r.stderr, /reached its result line/, why);
  }
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: bold }).status, 0, 'a bold Findings line is the result');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: seatReport }).status, 0, 'the report of a seat the review sent carries its result');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code + review-security inline' }) + SEC);
  const half = gateWith(dir, 'git commit -am x', { transcript_path: secOnly });
  assert.equal(half.status, 2, 'each review the line names must have run');
  assert.match(half.stderr, /names review-code, but no run of it/);
  assert.doesNotMatch(half.stderr, /names review-code, review-security/, 'only the missing one is named');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: both }).status, 0, 'both ran');
  const left = gateWith(dir, 'git commit -am x', { transcript_path: abandoned });
  assert.equal(left.status, 2, 'the line closes the newest open review only: the security review left open never reported');
  assert.match(left.stderr, /names review-security, but no run of it/);
  // a legacy spelling still needs a verify skill: verify-code is met by task-verify-code, never by another skill
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED verify-code passed' }));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: taskVerify }).status, 0, 'task-verify-code is a verify-code run');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: other }).status, 2, 'javascript is not');
  // the tool-usage ledger is no evidence (2026-10-22)
  const ledger = path.join(dir, '.alfred', 'statistics', 'tools-usage');
  fs.mkdirSync(ledger, { recursive: true });
  fs.writeFileSync(path.join(ledger, 'sess-rc.jsonl'), JSON.stringify({ ts: 'x', session: 'sess-rc', tool: 'Skill', detail: 'review-code', cwd: dir }) + '\n');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: none, session_id: 'sess-rc' }).status, 2, 'a ledger row for review-code is no run');
  // every old spelling the manifest renames into a review is a run of it, and a receipt naming one is met by today's run
  const renamed = loadManifest(path.join(import.meta.dirname, '..')).renamed;
  const REVIEWS = /^(?:task-verify-(?:code|plan)|loop-(?:quality|code-quality|architecture-quality|test-coverage(?:-quality)?)|review-(?:code|security))$/;
  const rows = Object.entries(renamed.skills).filter(([, now]) => REVIEWS.test(now));
  assert.ok(rows.length >= 11, 'the manifest renames the reviews');
  for (const [old, now] of rows) {
    // a plan review reads no code: its session ran one of the code too, so the named check is what these cases judge
    const plus = /verify-plan$/.test(now) ? [REVIEW_ROW] : [];
    // a loop's result is its Outcome line, which names its type, every other review's its Findings line
    const done = resultRow(undefined, /^loop-/.test(now) ? `**Outcome**: ${renamed.topics[old] ?? now.replace(/^loop-/, '')} SATISFIED on round 1` : 'Findings: none');
    // the three loops are one run of several types: its receipt line names the type, and a call of it proves by the run file
    const type = renamed.topics[old] ?? '';
    const named = now === 'loop-quality' ? `${now} ${type}` : now;
    const typed = writeTranscript(dir, `old-${old}`, [...plus, { type: 'user', message: { role: 'user', content: `<command-name>/${old}</command-name>` } }, done]);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${named} passed` }));
    // 'loop-quality' is today's run of several types: typed, it proves by the run file of its session
    if (old === 'loop-quality') tookRun(dir, `typed-${old}`, [[dir, 'c:done']]);
    assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: typed, session_id: `typed-${old}` }).status, 0, `a typed /${old} is a ${now} run`);
    const today = writeTranscript(dir, `new-${old}`, [...plus, skill('a', now), done]);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${old} passed` }));
    if (now === 'loop-quality') tookRun(dir, `today-${old}`, [[dir, `${type[0]}:done`]]);
    assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: today, session_id: `today-${old}` }).status, 0, `a receipt naming ${old} is met by ${now}`);
    if (/^loop-/.test(now)) {
      const wrong = writeTranscript(dir, `wrong-${old}`, [...plus, skill('a', now), resultRow()]);
      writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${named} passed` }));
      assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: wrong }).status, 2, `a Findings line is no ${now} result`);
    }
  }
});

// 2026-11-04, the prose A/B's checkpoint case 5e550112: the checkpoint loaded review-code, review-security and the done
// gate back to back and was refused three times. A text block is one result line however many `Findings` lines it holds
// (a report's `**Findings:**` header and its closing `Findings:` line are one review's), so each review's report needs a
// reply of its own, and the refusal says so.
test('a text block is one result line: a second review needs a reply of its own', () => {
  const dir = scratchRepo();
  const skill = (id: string, name: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Skill', input: { skill: name } }] } });
  const SEC = 'security: auth ok, secrets ok, injection ok, data-access n/a - over 3 files\n';
  const loads = [skill('a', 'review-code'), skill('b', 'review-security'), skill('c', 'habits-done-gate')];
  const oneBlock = writeTranscript(dir, 'one-block', [...loads,
    resultRow(undefined, '## review-code\n**Findings:**\n| # | file |\nFindings: 0 BLOCKER, 0 MATERIAL, 2 MINOR\n\n## review-security\nFindings: none')]);
  const twoReplies = writeTranscript(dir, 'two-replies', [...loads,
    resultRow(undefined, '## review-code\nFindings: 0 BLOCKER, 0 MATERIAL, 2 MINOR'), resultRow(undefined, '## review-security\nFindings: none')]);
  const noLine = writeTranscript(dir, 'no-line', [...loads, resultRow(undefined, 'The review found nothing blocking.')]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code and review-security over the change' }) + SEC);
  const one = gateWith(dir, 'git commit -am x', { transcript_path: oneBlock });
  assert.equal(one.status, 2, 'one block closes one review, however many Findings lines it holds');
  assert.match(one.stderr, /names review-code, but no run of it/);
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: twoReplies }).status, 0, 'a reply per report closes both');
  const none = gateWith(dir, 'git commit -am x', { transcript_path: noLine });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /names review-code, review-security, but no run of them/);
  assert.match(none.stderr, /print each review's report as text in a reply of its own - its `Findings:` line, never only in thinking - then commit again/);
  assert.match(none.stderr, /or write the receipt with the checkpoint's receipt\.js in its own call after the reviews, its output shown and no seat they sent still running: that call's `wrote` line is their result line; then commit in the next call/);
});

// 2026-11-04, the commit-path A/B's smoke (4 of 4 runs, both arms): the reviews' reports land in thinking, which the
// transcript stores empty, so no `Findings:` line ever reaches it. The checkpoint's receipt writer, run after the reviews,
// carries their Findings field in `--findings`: that call is their result line once the writer said it wrote the commit
// receipt. Only `node <receipt.js> commit` counts - the script by its path or through a variable the same command set to
// it - never an echo, another script, a dry run or a push receipt.
const CP_PATH = '.claude/skills/habits-commit-checkpoint/scripts/receipt.js';
const CP_ARGS = "--verified 'review-code and review-security over the change' --authorized 'commit it' --probe 'npm test' --format 'npm run format - clean' --findings 'review-code none; review-security none' --security 'auth ok'";
const CP_RECEIPT = `R="${CP_PATH}"\nnode "$R" commit ${CP_ARGS}`;
const CP_WROTE = 'wrote .alfred/state/approvals/COMMIT-GATE:\nVERIFIED review-code and review-security over the change\n';
const cpSkill = (id: string, name: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Skill', input: { skill: name } }] } });
const cpBash = (id: string, command: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Bash', input: { command } }] } });
const cpResult = (id: string, text: string | Row[], error?: boolean) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${id}`, content: text, ...(error ? { is_error: true } : {}) }] } });
const CP_REVIEWS = [cpSkill('a', 'review-code'), cpSkill('b', 'review-security'), cpSkill('c', 'habits-done-gate')];
const CP_SEC = 'security: auth ok, secrets ok, injection ok, data-access n/a - over 3 files\n';

test('the receipt writer run after the reviews is their result line', () => {
  const dir = scratchRepo();
  const after = (name: string, command: string, text: string | null = CP_WROTE, error?: boolean) => writeTranscript(dir, name, [...CP_REVIEWS, cpBash('r', command), ...(text === null ? [] : [cpResult('r', text, error)])]);
  // every transcript first: a receipt counts only when written after its session began
  const counted = {
    'a variable': after('variable', CP_RECEIPT),
    'its path': after('direct', `node ${CP_PATH} commit ${CP_ARGS}`),
    'a braced variable': after('braces', CP_RECEIPT.replace('"$R"', '"${R}"')),
    'a node flag': after('flags', CP_RECEIPT.replace('node "$R"', 'node --no-warnings "$R"')),
    'node.exe': after('exe', CP_RECEIPT.replace('node "$R"', 'node.exe "$R"')),
    'a continued line': after('continued', CP_RECEIPT.replace('"$R" commit', '"$R" \\\n  commit')),
  };
  // the command-side checks are isolated: each of these gets the writer's own success line
  const missed = {
    'a refused call': after('refused', CP_RECEIPT, 'receipt.js: missing --format', true),
    'a call with no result': after('no-result', CP_RECEIPT, null),
    'a result with no wrote line': after('no-wrote', CP_RECEIPT, 'receipt.js: nothing to write'),
    'a push receipt': after('push', CP_RECEIPT.replace(' commit ', ' push ')),
    'a dry run': after('dry', `${CP_RECEIPT} --dry-run`),
    'an echo': after('echo', `echo node ${CP_PATH} commit ${CP_ARGS}`),
    'another script': after('other', `cat ${CP_PATH}; node build.js commit ${CP_ARGS}`),
    'a variable never set to it': after('unset', CP_RECEIPT.replace('node "$R"', 'node "$X"')),
    'a receipt before the reviews': writeTranscript(dir, 'before', [cpBash('r', CP_RECEIPT), cpResult('r', CP_WROTE), ...CP_REVIEWS]),
  };
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code and review-security over the change' }) + CP_SEC);
  const run = (tp: string) => gateWith(dir, 'git commit -am x', { transcript_path: tp });
  for (const [name, tp] of Object.entries(counted)) {
    const r = run(tp);
    assert.equal(r.status, 0, `${name}: ${r.stderr.slice(0, 300)}`);
  }
  for (const [name, tp] of Object.entries(missed)) {
    const r = run(tp);
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /names review-code, review-security, but no run of them/, name);
  }
});

// A seat sent after a review and still running when the receipt is written means the review had not finished: the
// receipt closes it only once every seat sent after it reported - a foreground result, a completed notification. A
// call refused with an error result never ran and holds nothing; a seat sent before the review is not its seat.
test('a seat still running when the receipt is written holds its review open', () => {
  const dir = scratchRepo();
  const agent = (id: string, bg?: boolean) => ({ type: 'assistant', message: { id: `m${id}`, content: [{ type: 'tool_use', id, name: 'Agent',
    input: { subagent_type: 'general-purpose', prompt: 'review the diff', ...(bg ? { run_in_background: true } : {}) } }] } });
  const launched = (id: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
    content: [{ type: 'text', text: 'Async agent launched successfully. agentId: x' }] }] }, toolUseResult: { status: 'async_launched' } });
  const note = (id: string, status: string) => ({ type: 'user', message: { role: 'user',
    content: `<task-notification>\n<task-id>x1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>Agent done</summary>\n</task-notification>` } });
  const report = (id: string, error?: boolean) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
    content: error ? 'refused by a hook' : 'No blocking issues.', ...(error ? { is_error: true } : {}) }] } });
  const write = [cpBash('r', CP_RECEIPT), cpResult('r', CP_WROTE)];
  const held = {
    'a background seat still running': [...CP_REVIEWS, agent('s', true), launched('s'), ...write],
    'a seat that reported after the receipt': [...CP_REVIEWS, agent('s', true), launched('s'), ...write, note('s', 'completed')],
    'a seat that failed': [...CP_REVIEWS, agent('s', true), launched('s'), note('s', 'failed'), ...write],
    'a foreground seat with no result': [...CP_REVIEWS, agent('s'), ...write],
  };
  const closed = {
    'a seat that reported before the receipt': [...CP_REVIEWS, agent('s', true), launched('s'), note('s', 'completed'), ...write],
    'a foreground report': [...CP_REVIEWS, agent('s'), report('s'), ...write],
    'a refused seat call': [...CP_REVIEWS, agent('s'), report('s', true), ...write],
    'a seat sent before the reviews': [agent('s', true), launched('s'), ...CP_REVIEWS, ...write],
  };
  const tp: Record<string, string> = {};
  for (const [name, rows] of Object.entries({ ...held, ...closed })) tp[name] = writeTranscript(dir, name.replace(/\W+/g, '-'), rows);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code and review-security over the change' }) + CP_SEC);
  for (const name of Object.keys(held)) {
    const r = gateWith(dir, 'git commit -am x', { transcript_path: tp[name] });
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /names review-code, review-security, but no run of them/, name);
  }
  for (const name of Object.keys(closed)) {
    const r = gateWith(dir, 'git commit -am x', { transcript_path: tp[name] });
    assert.equal(r.status, 0, `${name}: ${r.stderr.slice(0, 300)}`);
  }
});

// A loop's result line is `Outcome:`, never a receipt's findings: the receipt writer closes no loop, and the refusal
// asks for the loop's own line without offering the receipt route.
test('the receipt writer closes no loop review', () => {
  const dir = scratchRepo();
  const tp = writeTranscript(dir, 'loop', [cpSkill('l', 'loop-test-coverage-quality'), // legacy
    cpBash('r', `node ${CP_PATH} commit --verified x --findings 'none'`), cpResult('r', CP_WROTE)]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED loop-test-coverage-quality over the change' })); // legacy
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /names loop-test-coverage-quality, but no run of it/); // legacy
  assert.match(r.stderr, /print the review's report in your reply - its `Outcome:` line as text, never only in thinking - then commit again/);
  assert.doesNotMatch(r.stderr, /receipt\.js in its own call/);
});

// 2026-10-29: the coverage loop's last own name; a VERIFIED line naming either spelling of an older copy is met by its run.
test('a VERIFIED line naming loop-test-coverage-quality is met by its run', () => { // legacy
  const dir = scratchRepo();
  const skill = (id: string, name: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Skill', input: { skill: name } }] } });
  const ran = writeTranscript(dir, 'coverage-loop', [skill('a', 'loop-test-coverage-quality'), resultRow(undefined, '**Outcome**: SATISFIED on round 1')]); // legacy
  // the first name, on an older copy: read from the rename map, its one home
  const { renamed } = loadManifest(path.join(import.meta.dirname, '..'));
  const olds = Object.keys(renamed.skills).filter((k) => renamed.topics[k] === 'test-coverage-quality' && renamed.skills[k] === 'loop-quality' && !/^(alfred|project)-/.test(k));
  assert.ok(olds.length >= 2, 'the map renames the loop');
  for (const named of olds) {
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${named} passed` }));
    const r = gateWith(dir, 'git commit -am x', { transcript_path: ran });
    assert.equal(r.status, 0, `VERIFIED ${named}: ${r.stderr}`);
  }
  // the name is read as a review: a session that ran only another review does not meet it
  const other = writeTranscript(dir, 'other-review', [skill('b', 'review-code'), resultRow()]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED loop-test-coverage-quality passed' })); // legacy
  const unmet = gateWith(dir, 'git commit -am x', { transcript_path: other });
  assert.equal(unmet.status, 2, 'a review-code run is no coverage loop run');
  assert.match(unmet.stderr, /names loop-test-coverage-quality, but no run of it/); // legacy
});

// A line that names an old loop, or loop-quality with a type, needs a unit of that type that ended: its own result line names the type.
// loop-quality alone needs any unit that ended. `loop-code-quality` meets loop-quality as it did when that was its older name. // legacy
// The run file of a quality run `sid` took, at `root`: a unit as `[folder, '<a|c|t>:<state>']`. `done` and `ok` carry a verdict recorded
// by `by` at `verdictAt`, `ok` on an open unit; `work` is a started unit and `bare` a done one, both with none. `takers` are the
// sessions that took the run, in order.
let runSeq = 0;
const TYPE = { a: 'architecture-quality', c: 'code-quality', t: 'test-coverage-quality' } as const;
const tookRun = (root: string, sid: string, units: ReadonlyArray<readonly [string, string, string?, string[]?]>, { takers = [sid], by = sid, args = 'x', released = '', target = '', verdictAt = new Date(Date.now() + 60000).toISOString(), takenAt = '' } = {}) => {
  // taken after every call a fixture writes, as a run is
  const at = new Date().toISOString();
  const n = ++runSeq;
  const id = `20261222-100000-${n.toString(16).padStart(4, '0')}`;
  const file = path.join(root, '.alfred', 'state', 'quality-runs', `${id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ id, at, skill: 'loop', root: fs.realpathSync.native(root), args, target, staged: false, mode: '', modeSaid: '', commit: '', commitFrom: '', typedCommit: '', opened: true,
    session: takers.at(-1), transcript: '', released, takers: takers.map((session) => ({ session, at: takenAt || at, n })),
    units: units.map(([dir, unit, when = verdictAt, leave = []], i) => { const [type, state] = unit.split(':') as [keyof typeof TYPE, string]; return { leave, n: i + 1, project: '', root: fs.realpathSync.native(dir), part: TYPE[type], id: 'x', state: state === 'work' || state === 'ok' ? 'open' : state === 'bare' ? 'done' : state, note: '', baseline: '', round: state === 'work' || state === 'ok' ? 1 : 0, ...(state === 'done' || state === 'ok' ? { verdict: 'SATISFIED', verdictAt: when, verdictBy: by } : {}) }; }) }));
  return id;
};

test('a loop-quality run meets the types of its units that ended, and no other', () => {
  const dir = scratchRepo();
  const ended = (...units: string[]) => units.map((unit) => resultRow(undefined, `**Outcome**: ${unit} on round 1\n**Resolved** - x`));
  const Q = 'loop-quality', A = 'loop-architecture-quality', C = 'loop-code-quality', T = 'loop-test-coverage-quality'; // legacy
  const called = (name: string, args: string) => ({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: name, args } }] } });
  const typed = (name: string, args: string) => ({ type: 'user', message: { role: 'user', content: `<command-name>/${name}</command-name>\n<command-args>${args}</command-args>` } });
  const reviewed = [called('review-code', ''), resultRow(undefined, 'Findings: none')];
  // each row: the transcript, the units of the run each loop-quality call planned, the lines that open the commit and those that do not
  const rows: Array<[string, Row[], string[], string[], string[]]> = [
    ['one of three ended', [typed(Q, ''), ...ended('architecture SATISFIED')], ['a:done c:open t:open'], [A, 'loop-quality architecture'],
      [Q, C, T, 'loop-quality tests', 'loop-quality architecture, code', 'loop-quality: tests', 'loop-quality - tests', 'loop-quality on tests', 'loop-quality for code and tests', 'loop-quality architecture and tests passed',
        'loop-quality run (tests)', 'loop-quality with code', 'loop-quality all types', 'loop-quality\u2019s tests', 'loop-quality app tests', 'loop-quality **tests**', 'loop-quality `tests`',
        'loop-quality (all: architecture, code, tests)', 'tests loop-quality', 'loop-quality unit tests']],
    ['two ended and one blocked', [typed(Q, ''), ...ended('architecture SATISFIED'), ...reviewed, ...ended('code PLATEAU'), resultRow(undefined, 'Blocked: app tests - red baseline')], ['a:done c:done t:blocked'], [A, C, 'loop-quality architecture and code', 'npm test passes; loop-quality code', 'loop-quality code passed, tests green'], [T, Q]],
    ['each ended, in one text', [typed(Q, 'all'), resultRow(undefined, '**Outcome**: architecture SATISFIED on round 1\n\n**Outcome**: code SATISFIED on round 1\n\n**Outcome**: tests SATISFIED on round 1')], ['a:done c:done t:done'], [Q, A, C, T], []],
    ['the unit in work, its verdict recorded', [typed(Q, 'code, tests'), ...ended('code SATISFIED')], ['c:ok t:open'], [C], [T, Q]],
    ['a line and no verdict', [typed(Q, 'code'), ...ended('code SATISFIED', 'code SATISFIED')], ['c:work'], [], [C, Q]],
    ['a verdict and no line', [typed(Q, 'code')], ['c:ok'], [], [C, Q]],
    ['done with no verdict', [typed(Q, 'code'), ...ended('code SATISFIED')], ['c:bare'], [], [C, Q]],
    ['a line for a unit not yet in work', [typed(Q, 'code, tests'), ...ended('tests SATISFIED')], ['c:work t:open'], [], [T, C, Q]],
    ['a line for a unit not started', [typed(Q, 'code'), ...ended('code SATISFIED')], ['c:open'], [], [C, Q]],
    ['a line that names no type', [typed(Q, 'tests'), ...ended('SATISFIED')], ['t:open'], [], [Q, T, A, C]],
    ['a type the run does not hold', [called(Q, 'tests'), ...ended('code SATISFIED')], ['t:open'], [], [Q, C, T]],
    ['the one type of the run ended', [typed(Q, 'code'), ...ended('code SATISFIED')], ['c:done'], [Q, C, 'loop-quality code'], [T]],
    ['blocked, on an Outcome line', [typed(Q, 'code'), resultRow(undefined, '**Outcome**: code BLOCKED on round 1')], ['c:blocked'], [], [Q, C]],
    ['no run file for the call', [typed(Q, 'code'), ...ended('code SATISFIED')], [], [], [Q, C]],
    ['one call, two runs taken', [typed(Q, 'code'), ...ended('code SATISFIED')], ['c:done', 'c:done'], [Q, C], []],
    ['two calls, one run taken', [typed(Q, 'code'), typed(Q, 'code'), ...ended('code SATISFIED')], ['c:done'], [Q, C], []],
    ['launched, nothing ended', [typed(Q, 'code')], ['c:open'], [], [Q, C]],
    ['the old code loop', [typed(C, ''), ...ended('SATISFIED')], [], [C, Q], [A]],
    ['the old architecture loop', [typed(A, ''), ...ended('SATISFIED')], [], [A], [Q, C]],
    ['an old loop behind a new one', [typed(Q, 'tests'), ...ended('tests SATISFIED'), typed(A, ''), ...ended('code SATISFIED')], ['t:done'], [Q, T, A], [C]],
    ['alfred-loop-quality, another type ended', [typed('alfred-loop-quality', 'tests'), ...ended('tests SATISFIED')], ['t:done'], [T], [C, 'alfred-loop-quality']], // legacy
    ['alfred-loop-quality, the code type ended', [typed('alfred-loop-quality', 'code'), ...ended('code SATISFIED')], ['c:done'], [C, 'alfred-loop-quality'], [T]], // legacy
  ];
  for (const [name, turns, runs, met, unmet] of rows) {
    const sid = name.replace(/\W+/g, '-');
    runs.forEach((units) => tookRun(dir, sid, units.split(' ').map((u) => [dir, u] as const)));
    const tp = writeTranscript(dir, sid, turns);
    for (const line of [...met, ...unmet]) {
      writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${line} passed` }));
      const r = gateWith(dir, 'git commit -am x', { transcript_path: tp, session_id: sid });
      assert.equal(r.status, met.includes(line) ? 0 : 2, `${name} against '${line}': ${r.stderr.slice(0, 300)}`);
      if (!met.includes(line)) assert.match(r.stderr, /but no run of/);
    }
  }
});

test('a loop-quality run proves its types for the projects it ran on, and for no other repository', () => {
  const Q = 'loop-quality', C = 'loop-code-quality'; // legacy
  const typed = (args: string, cwd?: string) => ({ type: 'user', ...(cwd ? { cwd } : {}), message: { role: 'user', content: `<command-name>/${Q}</command-name>\n<command-args>${args}</command-args>` } });
  const done = resultRow(undefined, '**Outcome**: code SATISFIED on round 1');
  // a root with two joined projects, each a repository of its own
  const root = realLong(scratchRepo());
  const install = (dir: string, record: object) => {
    for (const [file, text] of [['.claude/alfred-code.stamp', 'version: 3.29.0\n'], ['.alfred/workspace.json', JSON.stringify(record)]] as const) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    }
  };
  install(root, { children: ['app', 'backend'], includedChildren: ['app', 'backend'] });
  for (const name of ['app', 'backend']) { fs.renameSync(scratchRepo(), path.join(root, name)); install(path.join(root, name), { parent: '..' }); }
  const [app, backend] = ['app', 'backend'].map((name) => path.join(root, name)) as [string, string];
  const commit = (name: string, repo: string, rows: Row[], extra = {}) => {
    const tp = writeTranscript(root, name, rows);
    writeReceipt(repo, 'COMMIT-GATE', commitReceipt(headOf(repo), { first: `VERIFIED ${C} passed` }));
    return runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, transcript_path: tp, cwd: repo, ...extra }, { env: { ...process.env, CLAUDE_PROJECT_DIR: repo }, cwd: repo });
  };
  const opens = (r: { status: number | null; stderr: string }, name: string) => assert.equal(r.status, 0, `${name}: ${r.stderr.slice(0, 400)}`);
  const refused = (r: { status: number | null; stderr: string }, name: string, says: RegExp) => { assert.equal(r.status, 2, name); assert.match(r.stderr, says, name); };
  const call = (name: string, repo: string, sid: string, rows: Row[] = [typed('code', root), done]) => commit(name, repo, rows, { session_id: sid });
  tookRun(root, 'one', [[app, 'c:done']]);
  opens(call('app', app, 'one'), 'the project the run was on');
  refused(call('other', backend, 'one'), 'another project', /loop-quality run here ran on app, not on backend/);
  refused(call('no-file', app, 'none', [typed('code app', root), done]), 'words alone', /but no run of/);
  // only the units that ended: two projects of one run, and one line
  tookRun(root, 'both', [[app, 'c:done'], [backend, 'c:open']]);
  opens(call('both-app', app, 'both'), 'the unit that ended');
  refused(call('both-backend', backend, 'both'), 'the unit that did not', /but no run of it/);
  // two runs of the same words, the second only planned: each call has its own run
  tookRun(root, 'twice', [[app, 'c:done']]);
  tookRun(root, 'twice', [[backend, 'c:open']]);
  const twice = [typed('code', root), done, typed('code', root)];
  refused(call('twice-backend', backend, 'twice', twice), 'the run that only planned', /but no run of/);
  // a resume: the units an earlier session recorded, and the one this session did
  tookRun(root, 'r2', [[app, 'c:done'], [backend, 't:open']], { takers: ['r1', 'r2'], by: 'r1' });
  opens(call('resumed', app, 'r2', [typed('resume', root), done]), 'a resumed run');
  refused(call('resumed-backend', backend, 'r2', [typed('resume', root), done]), 'a resumed run, its open unit', /but no run of/);
  // no line opens a unit: a header and a closing line of the other one, and then its verdict
  const work = tookRun(root, 'r4', [[app, 'c:done'], [backend, 'c:work']]);
  refused(call('own-line', backend, 'r4', [typed('code', root), done, done]), 'another unit\'s lines', new RegExp(`quality-run\\.js'? set ${work} 2 --verdict `));
  tookRun(root, 'r5', [[app, 'c:done'], [backend, 'c:ok']]);
  opens(call('verdict', backend, 'r5'), 'the unit in work with its verdict');
  // each condition of the proof
  tookRun(root, 'n1', [[app, 'c:work'], [backend, 'c:ok']]);
  refused(call('not-in-work', backend, 'n1'), 'an open unit that is not the one in work', /but no run of/);
  tookRun(root, 'c1', [[app, 'c:done']], { takers: ['c1', 'c2'], by: 'c2' });
  refused(call('later', app, 'c1'), 'a later taker\'s verdict', /but no run of/);
  tookRun(root, 'g1', [[app, 'c:done'], [backend, 'c:ok']], { released: '2026-12-22T11:00:00.000Z' });
  opens(call('released-done', app, 'g1'), 'a released run, the unit that ended');
  refused(call('released-open', backend, 'g1'), 'a released run, its open unit', /but no run of/);
  tookRun(root, 'z1', [[app, 'c:done']], { by: 'zz' });
  refused(call('stranger', app, 'z1'), 'a verdict of a session that never had the run', /but no run of/);
  tookRun(root, 'h1', [[app, 'c:ok']], { takers: ['h1', 'h2'] });
  opens(call('held', app, 'h1'), 'a run this session held, its own verdict');
  // the review's time is the verdict's (a code file: an edit to prose voids no review)
  fs.writeFileSync(path.join(app, 'x.ts'), forty());
  spawnSync('git', ['-C', app, 'add', 'x.ts']);
  tookRun(root, 'e1', [[app, 'c:done']], { verdictAt: '2026-01-01T00:00:00.000Z' });
  refused(call('edited', app, 'e1'), 'a file changed after the verdict', /changed after the last review/);
  // the old spelling with the words a run here took is that run; with others it is the old code loop
  const old = (args: string) => [{ type: 'user', message: { role: 'user', content: `<command-name>/alfred-${Q}</command-name>\n<command-args>${args}</command-args>` } }, done];
  tookRun(root, 'a1', [[app, 'c:done']], { args: 'code app' });
  opens(call('old-app', app, 'a1', old('code app')), 'the old spelling of a run here');
  refused(call('old-backend', backend, 'a1', old('code  app')), 'and no other repository', /ran on app, not on backend/);
  opens(call('old-loop', backend, 'a1', old('src')), 'the old code loop');
  // a linked worktree of the project is its repository
  tookRun(root, 'tree', [[app, 'c:done']]);
  const tree = path.join(root, 'app-wt');
  spawnSync('git', ['-C', app, 'worktree', 'add', '-q', tree, '-b', 'wt']);
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(tree, `${f}.txt`), forty());
  opens(call('worktree', tree, 'tree'), 'a linked worktree');
  if (process.platform === 'win32') return;
  const shim = fs.mkdtempSync(path.join(os.tmpdir(), 'no-common-dir-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\ncase "$*" in *git-common-dir*) exit 1;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
  const tp = writeTranscript(root, 'mute', [typed('code', root), done]);
  writeReceipt(app, 'COMMIT-GATE', commitReceipt(headOf(app), { first: `VERIFIED ${C} passed` }));
  const mute = runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, transcript_path: tp, cwd: app, session_id: 'one' }, { env: { ...process.env, CLAUDE_PROJECT_DIR: app, PATH: `${shim}${path.delimiter}${process.env.PATH}` }, cwd: app });
  fs.rmSync(shim, { recursive: true });
  refused(mute, 'git cannot name the repository', /git cannot name the repository of app/);
  assert.doesNotMatch(mute.stderr, /not on app/);
});
// Each unit's verdict is a review of its own: its time, its folder and target, and for a tests unit the test files alone. A line that
// names types counts the verdicts of those types.
test('a loop-quality unit covers what its own type reviewed, as of its own verdict', () => {
  const start = Date.now() - 200 * 60000;
  const at = (minute: number) => new Date(start + minute * 60000).toISOString();
  const FILES = ['src/a.ts', 'src/b.ts', 'other.ts', 'tests/a.test.ts', 'app/x.ts', 'backend/y.ts'];
  const world = (edits: Record<string, number> = {}, staged = FILES) => {
    const dir = realLong(scratchRepo());
    for (const file of new Set([...FILES, ...staged])) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), file === 'package.json' ? `{ "name": "a" }\n` : forty());
      fs.utimesSync(path.join(dir, file), new Date(at(edits[file] ?? 5)), new Date(at(edits[file] ?? 5)));
    }
    for (const file of ['a.txt', 'b.txt', 'c.txt']) fs.rmSync(path.join(dir, file));
    spawnSync('git', ['-C', dir, 'add', '--', ...staged]);
    return dir;
  };
  const call = (minute: number) => ({ type: 'user', timestamp: at(minute), message: { role: 'user', content: '<command-name>/loop-quality</command-name>\n<command-args>code, tests</command-args>' } });
  const lines = (...types: string[]) => types.map((type) => resultRow(at(60), `**Outcome**: ${type} SATISFIED on round 1`));
  const commit = (dir: string, sid: string, claim: string, { rows = [call(0), ...lines('architecture', 'code', 'tests')] as Row[], over = {} as ReceiptPieces, hooks = '' } = {}) => {
    const tp = writeTranscript(dir, sid, rows);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED loop-quality ${claim}passed`, spec: `spec: ${spawnSync('git', ['-C', dir, 'diff', '--cached', '--name-only'], { encoding: 'utf8' }).stdout.trim().split('\n').length} files`, ...over }));
    const payload = { tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, transcript_path: tp, cwd: dir, session_id: sid };
    const opts = { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir };
    return hooks ? legacyBlock(spawnSync(process.execPath, [path.join(hooks, 'guard-ungated-commit.js')], { input: JSON.stringify(payload), encoding: 'utf8', ...opts })) : runIn('guard-ungated-commit.js', payload, opts);
  };
  const opens = (r: { status: number | null; stderr: string }, name: string) => assert.equal(r.status, 0, `${name}: ${r.stderr.slice(0, 600)}`);
  const held = (r: { status: number | null; stderr: string }, name: string, ...says: RegExp[]) => { assert.equal(r.status, 2, name); for (const re of says) assert.match(r.stderr, re, name); };
  const two = (dir: string, sid: string) => tookRun(dir, sid, [[dir, 'c:done', at(10)], [dir, 't:done', at(60)]]);
  // a code edit between the code verdict and the tests verdict
  let dir = world({ 'src/a.ts': 30 });
  two(dir, 'e1');
  held(commit(dir, 'e1', 'code and tests '), 'code, edit, tests', /src\/a\.ts changed after/, /the code verdict at \d\d:\d\d came before/, /a tests verdict covers test files alone/);
  held(commit(dir, 'e1', 'code '), 'the same, the line names code', /src\/a\.ts changed after/);
  // two projects of one repository
  dir = world({ 'app/x.ts': 30 });
  tookRun(dir, 'm1', [[path.join(dir, 'app'), 'c:done', at(10)], [path.join(dir, 'backend'), 'c:done', at(60)], [dir, 'c:done', at(60), ['app', 'backend']]]);
  held(commit(dir, 'm1', 'code '), 'the other project\'s later verdict', /app\/x\.ts changed after/);
  // a later architecture unit
  dir = world({ 'src/a.ts': 30 });
  tookRun(dir, 'a1', [[dir, 'c:done', at(10)]]);
  tookRun(dir, 'a1', [[dir, 'a:done', at(60)]]);
  held(commit(dir, 'a1', 'code '), 'a later architecture verdict', /src\/a\.ts changed after/, /the architecture verdict counts where the line names architecture/);
  opens(commit(dir, 'a1', 'code and architecture '), 'the line names it');
  // honest: code then tests, no edit between, and the test file the tests unit wrote
  dir = world({ 'tests/a.test.ts': 30 });
  two(dir, 'h1');
  opens(commit(dir, 'h1', 'code and tests '), 'code then tests');
  opens(commit(dir, 'h1', ''), 'every type');
  // a unit's own edit before its verdict, and its target
  dir = world({ 'src/a.ts': 30, 'tests/a.test.ts': 30 }, ['src/a.ts', 'src/b.ts', 'tests/a.test.ts']);
  tookRun(dir, 't1', [[dir, 'c:done', at(60)]], { target: 'src' });
  opens(commit(dir, 't1', 'code '), 'the target and the test files');
  dir = world({ 'other.ts': 30 });
  tookRun(dir, 't2', [[dir, 'c:done', at(60)]], { target: 'src' });
  held(commit(dir, 't2', 'code '), 'outside the target', /other\.ts/);
  // the ask that opens the run is answered before every verdict: it is judged against the call's start, the files against the verdict
  const ask = (minute: number) => [
    { type: 'assistant', timestamp: at(minute), message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Commit?', options: [{ label: 'Commit each unit', description: 'd' }, { label: 'Leave it to me', description: 'd' }] }] } }] } },
    { type: 'user', timestamp: at(minute + 0.5), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'User has answered your questions: "Commit?"="Commit each unit"' }] }, toolUseResult: { questions: [{ question: 'Commit?', options: [{ label: 'Commit each unit', description: 'd' }, { label: 'Leave it to me', description: 'd' }] }], answers: { 'Commit?': 'Commit each unit' } } }];
  const answered = { auth: 'answered: Commit each unit' };
  dir = world({ 'src/a.ts': 30 });
  tookRun(dir, 'q1', [[dir, 'c:done', at(60)]]);
  opens(commit(dir, 'q1', 'code ', { rows: [call(0), ...ask(1), ...lines('code')], over: answered }), 'the opening ask');
  held(commit(dir, 'q1', 'code ', { rows: [...ask(1), call(2), ...lines('code')], over: answered }), 'answered before the call', /answered before any review ran/);
  // the run's start is its own call's, not an earlier loop call's that took nothing
  dir = world({ 'src/a.ts': 30 });
  tookRun(dir, 'q2', [[dir, 'c:done', at(60)]]);
  const nothing = { type: 'user', timestamp: at(0), message: { role: 'user', content: '<command-name>/loop-quality</command-name>\n<command-args>code nope</command-args>' } };
  held(commit(dir, 'q2', 'code ', { rows: [nothing, ...ask(1), call(10), ...lines('code')], over: answered }), 'an ask before the call that took the run', /answered before any review ran/);
  // a take with no readable time proves no order, so what changed since the pick is measured
  dir = world({ 'src/a.ts': 30 });
  tookRun(dir, 'q3', [[dir, 'c:done', at(60)]], { takenAt: 'x' });
  held(commit(dir, 'q3', 'code ', { rows: [...ask(1), call(10), ...lines('code')], over: answered }), 'a take with no readable time', /answered before any review ran/);
  // a target is read as plan stored it: a glob as a glob, and a path with a space as one
  dir = world({ 'src/a.ts': 30, 'my dir/z.ts': 30 }, ['src/a.ts', 'src/b.ts', 'my dir/z.ts', 'tests/a.test.ts']);
  tookRun(dir, 'g1', [[dir, 'c:done', at(60)]], { target: 'src/*.ts "my dir"' });
  opens(commit(dir, 'g1', 'code '), 'a glob and a quoted path');
  dir = world({ 'other.ts': 30 });
  tookRun(dir, 'g2', [[dir, 'c:done', at(60)]], { target: 'src/*.ts' });
  held(commit(dir, 'g2', 'code '), 'outside the glob', /other\.ts/);
  // what a tests unit writes in ordinary work
  const WRITES = ['vitest.config.ts', 'jest.config.js', 'playwright.config.ts', 'cypress.config.mjs', 'karma.conf.js', 'src/test-setup.ts', 'setup-tests.js', 'src/setupTests.ts', 'fixtures/order.ts', 'src/__fixtures__/order.ts', 'mocks/x.ts', 'src/OrderTest.php', 'src/a.test.vue', 'src/a.spec.svelte', 'src/order_test.ts'];
  dir = world(Object.fromEntries(WRITES.map((file) => [file, 30])), [...WRITES, 'src/b.ts']);
  two(dir, 'w1');
  opens(commit(dir, 'w1', 'code and tests '), 'a tests unit\'s own files');
  dir = world({ 'package.json': 30 }, ['package.json', 'src/b.ts']);
  two(dir, 'w2');
  held(commit(dir, 'w2', 'code and tests '), 'a manifest is product code', /package\.json/);
  // a line that names a review and no loop is not carried by a loop unit
  dir = world({ 'src/a.ts': 30 });
  tookRun(dir, 'v1', [[dir, 'c:done', at(60)]]);
  const reviewed = [{ type: 'user', timestamp: at(5), message: { role: 'user', content: '<command-name>/review-code</command-name>' } }, resultRow(at(8)), call(9), ...lines('code')];
  held(commit(dir, 'v1', '', { rows: reviewed, over: { first: 'VERIFIED review-code passed' } }), 'review-code alone', /src\/a\.ts changed after/, /the code verdict counts where the line names code/);
  opens(commit(dir, 'v1', '', { rows: reviewed, over: { first: 'VERIFIED review-code and loop-quality code passed' } }), 'the loop named beside it');
  opens(commit(dir, 'v1', '', { rows: reviewed, over: { first: 'VERIFIED the checkpoint' } }), 'no review named');
  if (process.platform === 'win32') return;
  // the printed call runs as printed, with the word behind it, from any folder: the plugin's hooks and a copy in the project
  const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hook copy-')), 'hooks');
  fs.cpSync(path.join(import.meta.dirname, '..', 'stack', 'hooks'), copy, { recursive: true });
  for (const [sid, hooks] of [['p1', ''], ['p2', copy]] as const) {
    dir = world();
    const id = tookRun(dir, sid, [[dir, 'c:work']]);
    const printed = /recorded verdict: (cd '.*?' && node '.*?' set \S+ 1 --verdict) followed by the word its report gives: SATISFIED, PLATEAU or CAPPED/.exec(commit(dir, sid, 'code ', { hooks }).stderr)?.[1] ?? '';
    assert.ok(printed.includes(id) && (!hooks || printed.includes(fs.realpathSync.native(hooks))), `the call: ${printed}`);
    const ran = spawnSync('sh', ['-c', `${printed} SATISFIED`], { cwd: os.tmpdir(), encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid } });
    assert.equal(ran.stdout.trim(), 'unit 1: verdict SATISFIED', ran.stderr);
    opens(commit(dir, sid, 'code ', { hooks }), 'the gate behind it');
  }
});
// What the refusal says of a type it read out of the line: the word, and the ';' that takes it out of the claim.
test('a refused type names the word it was read from, and pushes for no report that was not made', () => {
  const dir = scratchRepo();
  tookRun(dir, 'word', [[dir, 'c:done']]);
  const tp = writeTranscript(dir, 'word', [{ type: 'user', message: { role: 'user', content: '<command-name>/loop-quality</command-name>\n<command-args>code</command-args>' } }, resultRow(undefined, '**Outcome**: code SATISFIED on round 1')]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED loop-quality code/coverage passed' }));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp, session_id: 'word' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /'coverage' was read as the loop-test-coverage-quality type - where it claimed no run, split the line with ';' before it/); // legacy
  assert.doesNotMatch(r.stderr, /print the review's report|meets it/);
});

// 2026-10-22, a side agent's note on the fix above: a VERIFIED line naming NO review skipped that check, so `VERIFIED the
// checkpoint` passed with no review in the session. The user's ruling 'Need any review run': any wording passes once a
// review of the code ran; a carried review and the user's waiver need none. A whitespace-only diff needed none until the
// user's 'Fix ALL left gaps' (2026-10-22): git's -w reads `rm -rf / tmp` for `/tmp` as no change.
// Review 2026-10-23: the review words came from an unguarded top-level require, so a prelude without them (one older
// than this hook) threw outside any try - and the dispatcher fails a throwing guard open, passing every commit. Now
// no review is seen: the checks that need one refuse, and a carried review still passes.
test('review 2026-10-23: a prelude without the review words refuses what needs a review, never crashes open', () => {
  const dir = scratchRepo();
  const hooks = fs.mkdtempSync(path.join(os.tmpdir(), 'old-prelude-'));
  for (const f of fs.readdirSync(HOOKS)) if (/\.(?:js|mts|json)$/.test(f)) fs.copyFileSync(path.join(HOOKS, f), path.join(hooks, f));
  const words = ['bareSkill', 'reviewKind', 'REVIEW_SKILL', 'REVIEW_SEAT', 'codeReviewCall', 'reviewTargets', 'reviewCovers', 'briefTargets', 'REVIEW_PROOF', 'reviewProof', 'REVIEW_SNAPSHOT', 'snapshotReview', 'readReviewSnapshots', 'heldByReview', 'outcomeParts', 'reviewsMet', 'reviewsAsked'];
  // an ES module's exports cannot be deleted after load: the copy declares each word without exporting it - or, where the word moved
  // to a part file, drops it from the `export { ... } from` list of hook-prelude.mts
  const preludeFile = path.join(hooks, 'hook-prelude.mts');
  let preludeText = fs.readFileSync(preludeFile, 'utf8');
  for (const k of words) {
    const declared = new RegExp(`^export (?=(?:async )?(?:function|const|let) ${k}\\b)`, 'm');
    const listed = new RegExp(`(export \\{[^}]*?)\\b${k}\\b,?\\s*([^}]*\\} from)`);
    assert.ok(declared.test(preludeText) || listed.test(preludeText), `the copy exports ${k}`);
    preludeText = declared.test(preludeText) ? preludeText.replace(declared, '') : preludeText.replace(listed, '$1$2');
  }
  fs.writeFileSync(preludeFile, preludeText);
  const gate = (): HookRun => legacyBlock(spawnSync(process.execPath, [path.join(hooks, 'guard-ungated-commit.js')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, transcript_path: REVIEWED }), encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  }));
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const r = gate();
  assert.equal(r.status, 2, `a reviewed transcript under an old prelude is refused, not crashed (${r.stderr.slice(0, 200)})`);
  assert.match(r.stderr, /names no review and no review ran in this session/);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }) + 'carried: c1, reviewed 2026-10-21\n');
  assert.equal(gate().status, 0, 'a carried review needs no run here');
  fs.rmSync(hooks, { recursive: true, force: true });
});

test('2026-10-22 review proof: a commit receipt naming no review needs some review of the code in the session', () => {
  const dir = scratchRepo();
  const skill = (id: string, name: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Skill', input: { skill: name } }] } });
  const seat = { type: 'assistant', message: { id: 's', content: [{ type: 'tool_use', id: 'ts', name: 'Agent', input: { subagent_type: 'alfred-code:node-verifier', prompt: 'review the change: `git diff HEAD`' } }] } };
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const other = writeTranscript(dir, 'nr-other', [skill('a', 'javascript')]);
  const plan = writeTranscript(dir, 'nr-plan', [skill('a', 'task-verify-plan'), resultRow()]);
  const reviewed = writeTranscript(dir, 'nr-reviewed', [skill('a', 'review-security'), resultRow()]);
  const seated = writeTranscript(dir, 'nr-seat', [seat, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'ts', content: 'VERIFIED - no findings' }] } }]);
  const typed = writeTranscript(dir, 'nr-typed', [{ type: 'user', message: { role: 'user', content: '<command-name>/alfred-code:loop-code-quality</command-name>' } }, resultRow(undefined, '**Outcome**: SATISFIED on round 2')]); // legacy
  const typedOpen = writeTranscript(dir, 'nr-typed-open', [{ type: 'user', message: { role: 'user', content: '<command-name>/alfred-code:loop-code-quality</command-name>' } }]); // legacy
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }));
  for (const [tp, why] of [[other, 'only another skill ran'], [plan, 'a plan review reads no code'], [typedOpen, 'a typed loop with no Outcome line yet']]) {
    const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
    assert.equal(r.status, 2, why);
    assert.match(r.stderr, /names no review and no review ran in this session - run review-code/);
  }
  for (const [tp, why] of [[reviewed, 'a review skill'], [seated, 'a verifier seat'], [typed, 'the user typed a quality loop']]) {
    assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: tp }).status, 0, why);
  }
  // a line naming only the plan review names no review of the code
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED task-verify-plan passed' }));
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: plan }).stderr, /names no review and no review ran/);
  // the tool-usage ledger is no review (2026-10-22), and a review carried from an earlier cycle needs no run here
  const ledger = path.join(dir, '.alfred', 'statistics', 'tools-usage');
  fs.mkdirSync(ledger, { recursive: true });
  fs.writeFileSync(path.join(ledger, 'sess-nr.jsonl'), JSON.stringify({ ts: 'x', session: 'sess-nr', tool: 'Skill', detail: 'task-verify-code', cwd: dir }) + '\n');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }));
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: other, session_id: 'sess-nr' }).stderr, /names no review and no review ran/, 'a ledger row for task-verify-code');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }) + 'carried: c2, reviewed 2026-10-21\n');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: other }).status, 0, 'a carried review');

  // a whitespace-only diff is no exemption: spacing inside a string, or between two words a shell reads, is code
  const ws = scanRepo({ 'a.js': nLines(20, 'const a ='), 'b.js': nLines(20, 'const b ='), 'c.sh': nLines(20, 'rm -rf /tmp') });
  const wsOther = writeTranscript(ws.dir, 'ws-other', [skill('a', 'javascript')]);
  for (const f of ['a.js', 'b.js']) ws.write(f, fs.readFileSync(path.join(ws.dir, f), 'utf8').replace(/ =/g, '  =').replace(/\n/g, '\n\n'));
  ws.write('c.sh', fs.readFileSync(path.join(ws.dir, 'c.sh'), 'utf8').replace(/\/tmp/g, '/ tmp'));
  writeReceipt(ws.dir, 'COMMIT-GATE', commitReceipt(headOf(ws.dir), { first: 'VERIFIED formatting-only sweep' }));
  const sweep = gateWith(ws.dir, 'git commit -am x', { transcript_path: wsOther });
  assert.equal(sweep.status, 2, 'a whitespace-only sweep needs a review like any change');
  assert.match(sweep.stderr, /names no review and no review ran in this session - run review-code/);
  assert.doesNotMatch(sweep.stderr, /changes only whitespace/, 'and the denial offers no spacing exemption');

  // the push gate's line names what is published, never a review: not judged here
  const p = pushRepo();
  fs.writeFileSync(path.join(p.dir, 'a.txt'), 'seed\nmore\n');
  p.git('commit', '-qam', 'ahead');
  const pushTp = writeTranscript(p.dir, 'push-other', [skill('a', 'javascript')]);
  writeReceipt(p.dir, 'PUSH-GATE', pushReceipt(headOf(p.dir)));
  assert.equal(gateWith(p.dir, 'git push', { transcript_path: pushTp }).status, 0, 'a push receipt naming no review stands');
});

// 2026-10-22, a second side note: any review in the session counted, so one review early in a long session covered a
// commit of work edited hours after it. The user's ruling 'After the last edit': the newest review of the code started
// after the last change to every file the commit takes in.
test('2026-10-22 review proof: the newest review of the code started after the last edit to what is committed', () => {
  const dir = scratchRepo('js');
  const now = Date.now();
  const min = (n: number) => new Date(now - n * 60 * 1000);
  // a review skill's call, then its result line
  const skill = (ago: number, name: string) => [{ type: 'assistant', timestamp: min(ago).toISOString(), message: { content: [{ type: 'tool_use', id: `s${ago}${name}`, name: 'Skill', input: { skill: name } }] } },
    resultRow(min(ago - 1))];
  const seat = (ago: number) => ({ type: 'assistant', timestamp: min(ago).toISOString(), message: { content: [{ type: 'tool_use', id: `a${ago}`, name: 'Agent', input: { subagent_type: 'alfred-code:node-verifier', prompt: 'review the change: `git diff HEAD`' } }] } });
  const edit = (ago: number) => fs.utimesSync(path.join(dir, 'a.js'), min(ago), min(ago));
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const early = writeTranscript(dir, 'fr-early', [...skill(60, 'review-code')]);
  const again = writeTranscript(dir, 'fr-again', [...skill(60, 'review-code'), ...skill(5, 'review-code')]);
  const planLate = writeTranscript(dir, 'fr-plan', [...skill(60, 'review-code'), ...skill(5, 'task-verify-plan')]);
  const seatLate = writeTranscript(dir, 'fr-seat', [...skill(60, 'review-code'), seat(5), { type: 'user', timestamp: min(4).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a5', content: 'VERIFIED - no findings' }] } }]);
  const lateOpen = writeTranscript(dir, 'fr-open', [...skill(60, 'review-code'), ...skill(5, 'review-code').slice(0, 1)]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  edit(120);
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: early }).status, 0, 'the edit came before the review');
  edit(10);
  const stale = gateWith(dir, 'git commit -am x', { transcript_path: early });
  assert.equal(stale.status, 2, 'an edit after the review: no review saw that version');
  assert.match(stale.stderr, /a\.js changed after the last review of the code covering it started \(\d\d:\d\d\) - no review saw that version; run review-code on it/);
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: again }).status, 0, 'a review run after the edit');
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: planLate }).stderr, /a\.js changed after the last review/, 'a later plan review reads no code');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: seatLate }).status, 0, 'a verifier seat after the edit');
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: lateOpen }).stderr, /a\.js changed after the last review/, 'a later review with no result line yet');
  // the ledger's row is no review (2026-10-22)
  const ledger = path.join(dir, '.alfred', 'statistics', 'tools-usage');
  fs.mkdirSync(ledger, { recursive: true });
  fs.writeFileSync(path.join(ledger, 'sess-fr.jsonl'), JSON.stringify({ ts: min(5).toISOString(), session: 'sess-fr', tool: 'Skill', detail: 'review-code', cwd: dir }) + '\n');
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: early, session_id: 'sess-fr' }).stderr, /a\.js changed after the last review/, 'a ledger row after the edit');
  // a carried review is judged where it ran
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }) + 'carried: c2, reviewed 2026-10-21\n');
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: early }).status, 0, 'a carried review');
  // and a whitespace-only sweep after the review is a version no review saw, like any edit (2026-10-22)
  const ws = scanRepo({ 'a.js': nLines(20, 'const a ='), 'b.js': nLines(20, 'const b ='), 'c.js': nLines(20, 'const c =') });
  const wsEarly = writeTranscript(ws.dir, 'ws-early', [...skill(60, 'review-code')]);
  for (const name of ['a.js', 'b.js', 'c.js']) ws.write(name, fs.readFileSync(path.join(ws.dir, name), 'utf8').replace(/ =/g, '  ='));
  writeReceipt(ws.dir, 'COMMIT-GATE', commitReceipt(headOf(ws.dir), { first: 'VERIFIED review-code inline' }));
  assert.match(gateWith(ws.dir, 'git commit -am x', { transcript_path: wsEarly }).stderr, /a\.js, b\.js, c\.js changed after the last review/, 'a whitespace-only sweep after the review');
});

// 2026-10-22, a third side note: the rule above read a file's time, so a rewrite after the review that left the code as
// it was - a stash and pop, a branch round-trip, a formatter's spacing - asked for the review again. The user's ruling
// 'Snapshot at review': when a review of the code starts, the session-start guard records what each changed file
// holds, and a file whose content still matches passes - byte for byte only since the user's 'Fix ALL left gaps'.
test('2026-10-22 review proof: a file rewritten after the review with its code unchanged still passes', () => {
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const sid = 'sess-snap';
  const start = (input: Payload, session = sid) => runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: session, cwd: dir, ...input }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  // one snapshot file per call: review-snapshot-<session>@<call>.json (review 2026-10-23)
  const sessions = path.join(dir, '.alfred', 'state', 'sessions');
  const snapshots = (session: string) => { try { return fs.readdirSync(sessions).filter((n: string) => n.startsWith(`review-snapshot-${session}@`) && n.endsWith('.json')); } catch { return []; } };
  const a = path.join(dir, 'a.js');
  const body = fs.readFileSync(a, 'utf8');
  const rewrite = (text: string) => { fs.writeFileSync(a, text); fs.utimesSync(a, ago(10), ago(10)); };
  // the transcript first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const early = writeTranscript(dir, 'sn-early', [{ type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 's60', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(59))]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const gate = (session = sid) => gateWith(dir, 'git commit -am x', { transcript_path: early, session_id: session });
  rewrite(body);
  assert.equal(gate().status, 2, 'no snapshot holds the content: the time decides');
  // the review starts, and the hook records what a.js holds
  start({ tool_name: 'Skill', tool_use_id: 's60', tool_input: { skill: 'review-code' } });
  assert.deepEqual(snapshots(sid), ['review-snapshot-sess-snap@s60.json'], 'a review-code call writes its own snapshot file');
  rewrite(body);
  assert.equal(gate().status, 0, 'the same bytes rewritten after the review (a stash and pop)');
  rewrite(body.replace(/\n/g, ' \n\n'));
  assert.equal(gate().status, 2, 'spacing and blank lines are a version no review saw (byte for byte only, 2026-10-22)');
  rewrite(`${body}\nline 40`);
  const edited = gate();
  assert.equal(edited.status, 2, 'a changed token is a version no review saw');
  assert.match(edited.stderr, /a\.js changed after the last review of the code covering it started/);
  rewrite(body);
  assert.equal(gate('sess-other').status, 2, 'another session\'s snapshot is not this one\'s review');
  // a snapshot whose call never reached its result line vouches for nothing: an older review counted, s60 did not
  const open = writeTranscript(dir, 'sn-open', [{ type: 'assistant', timestamp: ago(120).toISOString(), message: { content: [{ type: 'tool_use', id: 's120', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(119)), { type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 's60', name: 'Skill', input: { skill: 'review-code' } }] } }]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const unproven = gateWith(dir, 'git commit -am x', { transcript_path: open, session_id: sid });
  assert.equal(unproven.status, 2, 'the snapshot of a review with no result line');
  assert.match(unproven.stderr, /a\.js changed after the last review of the code covering it started/);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  // only a review of the code takes one: the plan review and a seat that writes take none; a verifier seat and the
  // typed command do
  for (const [input, session, taken, why] of [
    [{ tool_name: 'Skill', tool_input: { skill: 'task-verify-plan' } }, 'sess-plan', false, 'a plan review'],
    [{ tool_name: 'Agent', tool_input: { subagent_type: 'alfred-code:node-implementer', prompt: 'x' } }, 'sess-impl', false, 'an implementer seat'],
    [{ tool_name: 'Agent', tool_input: { subagent_type: 'alfred-code:node-verifier', prompt: 'review `git diff HEAD`' } }, 'sess-seat', true, 'a verifier seat'],
    [{ hook_event_name: 'UserPromptExpansion', command_name: 'alfred-code:loop-code-quality', prompt: '/alfred-code:loop-code-quality' }, 'sess-typed', true, 'a typed quality loop'], // legacy
  ] satisfies Array<[Payload, string, boolean, string]>) {
    start(input, session);
    assert.equal(snapshots(session).length > 0, taken, why);
  }
});

// 2026-10-22, a fourth side note: both spacing exemptions read indentation as spacing, and in Python, YAML or a Makefile
// it is code - a line moved out of an `if`, a key one level up. The user's ruling 'Exact for those types' closed those
// formats; the user's 'Fix ALL left gaps' closed the rest: spacing inside a string, or `rm -rf / tmp` for `/tmp`, is code
// in any format, so neither exemption is left - a whitespace-only commit needs a review, a snapshot matches byte for byte.
test('2026-10-22 review proof: spacing is a change in every format', async () => {
  // forty lines each: a smaller change is under the trivial bar and needs no receipt at all
  const rows = (fn: (i: number) => string) => Array.from({ length: 40 }, (_, i) => fn(i)).join('');
  const py = `def f(x):\n    if x:\n${rows((i) => `        a${i} = ${i}\n`)}    return x\n`;
  const moved = `def f(x):\n    if x:\n${rows((i) => `    a${i} = ${i}\n`)}    return x\n`;
  const sh = rows((i) => `rm -rf /tmp/build${i}\n`);
  const ws = scanRepo({ 'job.py': py, 'ci.yml': `jobs:\n  build:\n${rows((i) => `    k${i}: ${i}\n`)}`, 'Makefile': `all:\n${rows((i) => `\techo ${i}\n`)}`, 'a.js': nLines(40, 'const a ='), 'clean.sh': sh });
  const other = writeTranscript(ws.dir, 'wm-other', [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'j', name: 'Skill', input: { skill: 'javascript' } }] } }]);
  const sweep = () => {
    writeReceipt(ws.dir, 'COMMIT-GATE', commitReceipt(headOf(ws.dir), { first: 'VERIFIED formatting-only sweep' }));
    return gateWith(ws.dir, 'git commit -am x', { transcript_path: other });
  };
  for (const [file, body, why] of [['job.py', moved, 'lines moved out of an if'], ['ci.yml', `jobs:\n  build:\n${rows((i) => `  k${i}: ${i}\n`)}`, 'YAML keys one level up'],
    ['Makefile', `all:\n${rows((i) => `        echo ${i}\n`)}`, 'recipe tabs made spaces'], ['a.js', nLines(40, 'const a  ='), 'spacing in a .js file'],
    ['clean.sh', sh.replace(/\/tmp/g, '/ tmp'), 'a space that splits one shell word in two']] satisfies Array<[string, string, string]>) {
    const before = fs.readFileSync(path.join(ws.dir, file), 'utf8');
    ws.write(file, body);
    const r = sweep();
    assert.equal(r.status, 2, `${why} is no formatting-only sweep`);
    assert.match(r.stderr, /names no review and no review ran/);
    ws.write(file, before);
  }

  // the snapshot: a file matches what the review saw only byte for byte, whatever its format
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const sid = 'sess-indent';
  const p = path.join(dir, 'job.py');
  const j = path.join(dir, 'a.js');
  fs.writeFileSync(p, py);
  const early = writeTranscript(dir, 'wm-early', [{ type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 's60', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(59))]);
  runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: sid, cwd: dir, tool_name: 'Skill', tool_use_id: 's60', tool_input: { skill: 'review-code' } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  // the snapshot's git calls run under a 5s timeout: a loaded machine (the Windows VM under the whole suite) misses it,
  // writes none, and the time rule then refuses the same bytes - say so instead of a bare exit 2
  const { readReviewSnapshots } = await import('../stack/hooks/hook-prelude.mts');
  assert.equal(readReviewSnapshots(dir, sid, { ...process.env, CLAUDE_PROJECT_DIR: dir }).length, 1,
    'the review snapshot was written (its git calls have 5s each - a loaded machine can miss it)');
  const text = fs.readFileSync(j, 'utf8');
  const gate = (file: string, body: string) => {
    fs.writeFileSync(file, body); fs.utimesSync(file, ago(10), ago(10));
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
    return gateWith(dir, 'git add job.py && git commit -am x', { transcript_path: early, session_id: sid });
  };
  const same = gate(p, py);
  assert.equal(same.status, 0, `the same bytes pass - hook said: ${same.stderr}`);
  const indent = gate(p, moved);
  assert.equal(indent.status, 2, 'a line moved out of the if is a version no review saw');
  assert.match(indent.stderr, /job\.py changed after the last review of the code/);
  gate(p, py);
  const spaced = gate(j, text.replace(/ /g, '  '));
  assert.equal(spaced.status, 2, 'spacing in a text file is a version no review saw too');
  assert.match(spaced.stderr, /a\.js changed after the last review of the code/);
});

// 2026-10-22, a fifth side note: the scan counted a review's CALL, and a call another hook refused still sits in the
// transcript - the fresh-session gate refusing review-code late in a long session left a 'review' the commit check
// trusted, and its snapshot with it. A call whose result is an error (a hook's denial, an unknown skill) is no review:
// not for the named review, the no-name rule, the freshness rule or the snapshot - and takes no result line after it.
test('2026-10-22 review proof: a review call another hook refused is no review', () => {
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const call = (id: string, n: number, name: string, tool = 'Skill') => ({ type: 'assistant', timestamp: ago(n).toISOString(), message: { content: [{ type: 'tool_use', id, name: tool,
    input: tool === 'Skill' ? { skill: name } : { subagent_type: name, prompt: 'x' } }] } });
  const result = (id: string, n: number, error?: boolean) => ({ type: 'user', timestamp: ago(n).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
    ...(error ? { is_error: true, content: `PreToolUse:Skill hook error: [node guard-fresh-session-start.js]: a fresh session first` } : { content: 'Launching skill' }) }] } });
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const refused = writeTranscript(dir, 'rf-skill', [call('r1', 5, 'review-code'), result('r1', 5, true)]);
  const refusedThenLine = writeTranscript(dir, 'rf-line', [call('r1', 5, 'review-code'), result('r1', 5, true), resultRow(ago(4))]);
  const refusedSeat = writeTranscript(dir, 'rf-seat', [call('r2', 5, 'alfred-code:node-verifier', 'Agent'), result('r2', 5, true)]);
  const ranEarly = writeTranscript(dir, 'rf-early', [call('r0', 60, 'review-code'), result('r0', 60, false), resultRow(ago(59)), call('r1', 5, 'review-code'), result('r1', 5, true)]);
  const ran = writeTranscript(dir, 'rf-ran', [call('r0', 60, 'review-code'), result('r0', 60, false), resultRow(ago(59)), call('r3', 5, 'review-code'), result('r3', 5, false), resultRow(ago(4))]);
  const gate = (first: string, tp: string, session?: string) => {
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first }));
    return gateWith(dir, 'git commit -am x', { transcript_path: tp, ...(session ? { session_id: session } : {}) });
  };
  for (const f of ['a.js', 'b.js', 'c.js']) fs.utimesSync(path.join(dir, f), ago(120), ago(120));   // edited before every review
  assert.match(gate('VERIFIED review-code inline', refused).stderr, /names review-code, but no run of it in this session reached its result line/, 'a refused review-code is not the run the line names');
  assert.match(gate('VERIFIED review-code inline', refusedThenLine).stderr, /reached its result line/, 'and a result line after it is no one\'s');
  assert.match(gate('VERIFIED the checkpoint', refused).stderr, /names no review and no review ran/, 'nor some review of the code');
  assert.match(gate('VERIFIED the checkpoint', refusedSeat).stderr, /names no review and no review ran/, 'a refused verifier seat neither');
  fs.utimesSync(path.join(dir, 'a.js'), ago(10), ago(10));
  assert.match(gate('VERIFIED review-code inline', ranEarly).stderr, /a\.js changed after the last review of the code/, 'the refused call is not the newest review');
  assert.equal(gate('VERIFIED review-code inline', ran).status, 0, 'a review whose result came back clears it');
  // and the snapshot the refused call took holds nothing: the file's time decides
  runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: 'sess-rf', cwd: dir, tool_name: 'Skill', tool_use_id: 'r1', tool_input: { skill: 'review-code' } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  assert.match(gate('VERIFIED review-code inline', ranEarly, 'sess-rf').stderr, /a\.js changed after the last review/, 'the refused call\'s snapshot');
  assert.equal(gate('VERIFIED review-code inline', ran, 'sess-rf').status, 0, 'a snapshot whose call ran is the review\'s');
});

// 2026-10-22, a sixth side note: the check compared times only, so a review pointed at one file cleared every file the
// commit took in, and its snapshot recorded files it never read. The user's ruling 'Match path targets': review-code and
// review-security cover the paths their arguments name (a folder what it holds; a branch or a PR none of the uncommitted
// change); no target argument, task-verify-code and a loop cover the whole change. A seat covers what its brief names
// (the user's 'Fix ALL left gaps', 2026-10-22): a `git diff` of the whole change, else the paths it names, else nothing.
test('2026-10-22 review proof: a review pointed at paths covers those paths alone', () => {
  const dir = scratchRepo('js');
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.writeFileSync(path.join(dir, 'lib', 'x.js'), 'x\n');
  git('add', 'lib/x.js'); git('commit', '-qm', 'lib', '--', 'lib/x.js');
  fs.writeFileSync(path.join(dir, 'lib', 'x.js'), forty());
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  for (const f of ['a.js', 'lib/x.js']) fs.utimesSync(path.join(dir, f), ago(10), ago(10));
  let id = 0;
  // a review skill's call, then its result line
  const review = (n: number, name: string, args?: string) => [{ type: 'assistant', timestamp: ago(n).toISOString(), message: { content: [{ type: 'tool_use', id: `pt${id++}`, name: 'Skill',
    input: args === undefined ? { skill: name } : { skill: name, args } }] } }, resultRow(ago(n - 1))];
  const seatRow = (n: number, prompt: string) => ({ type: 'assistant', timestamp: ago(n).toISOString(), message: { content: [{ type: 'tool_use', id: `ps${id}`, name: 'Agent', input: { subagent_type: 'alfred-code:node-verifier', prompt } }] } });
  const seat = (n: number, prompt: string) => [seatRow(n, prompt), { type: 'user', timestamp: ago(n - 1).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `ps${id++}`, content: 'VERIFIED - no findings' }] } }];
  const typed = (n: number, args?: string) => [{ type: 'user', timestamp: ago(n).toISOString(), message: { role: 'user', content: `<command-message>review-code</command-message>\n<command-name>/review-code</command-name>\n<command-args>${args}</command-args>` } }, resultRow(ago(n - 1))];
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const tps: Record<string, string> = {};
  for (const [k, rows] of Object.entries({
    early: [...review(60, 'review-code')],
    oneFile: [...review(60, 'review-code'), ...review(5, 'review-code', 'a.js')],
    folder: [...review(60, 'review-code'), ...review(5, 'review-code', 'lib')],
    both: [...review(5, 'review-code', 'a.js lib/x.js --depth quick')],
    onlyOne: [...review(5, 'review-code', 'a.js')],
    branch: [...review(60, 'review-code'), ...review(5, 'review-code', 'develop')],
    security: [...review(60, 'review-code'), ...review(5, 'review-security', 'lib/x.js')],
    typedOne: [...review(60, 'review-code'), ...typed(5, 'lib/x.js')],
    whole: [...review(60, 'review-code', 'a.js'), ...review(5, 'review-code', '--depth deep')],
    planned: [...review(60, 'review-code', 'a.js'), ...review(5, 'task-verify-code', 'plan-1')],
    seatWhole: [...review(60, 'review-code', 'a.js'), ...seat(5, 'Read the change with `git diff HEAD` and review it.')],
    seatPath: [...review(5, 'review-code', 'a.js'), ...seat(5, 'Review `git diff HEAD -- lib/x.js` (lib/x.js:3).')],
    seatOne: [...review(60, 'review-code', 'lib/x.js'), ...seat(5, 'review a.js')],
    seatNone: [...review(60, 'review-code', 'a.js'), ...seat(5, 'review the parser change')],
    seatRange: [...review(60, 'review-code', 'a.js'), ...seat(5, 'review `git diff main..HEAD`')],
  })) tps[k] = writeTranscript(dir, `pt-${k}`, rows);
  // The gate's own timeout refusal is retried twice, as a person would: a slow runner spends the 8 s git budget on some of these
  // twenty calls (CI windows-2025, 2026-12-20, 25 s for the test), and the verdict under test is the one git answers.
  const gate = (k: string, session?: string) => {
    for (let i = 0; ; i++) {
      writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
      const r = gateWith(dir, 'git commit -am x', { transcript_path: tps[k], ...(session ? { session_id: session } : {}) });
      if (i < 2 && r.status === 2 && /ran past their \d+s budget/.test(r.stderr)) continue;
      return r;
    }
  };
  const refuses = (k: string, re: RegExp, why: string) => { const r = gate(k); assert.equal(r.status, 2, why); assert.match(r.stderr, re, why); return r; };
  refuses('early', /a\.js, lib\/x\.js changed after the last review of the code covering them started/, 'an edit after the whole-change review');
  const one = refuses('oneFile', /^.*lib\/x\.js changed after the last review of the code covering it started/m, 'a review of a.js leaves lib/x.js stale');
  assert.doesNotMatch(one.stderr, /a\.js, lib/, 'and names only the file it did not cover');
  refuses('folder', /a\.js changed after the last review of the code covering it started/, 'a folder target covers what it holds, nothing else');
  assert.equal(gate('both').status, 0, 'a review naming both files');
  refuses('onlyOne', /lib\/x\.js is in no review of the code this session ran \(the last, at \d\d:\d\d, was pointed at other paths, or was a seat whose brief named none of it/, 'a file no review covered');
  refuses('branch', /a\.js, lib\/x\.js changed after the last review of the code covering them started/, 'a branch target covers none of the uncommitted change');
  refuses('security', /a\.js changed after the last review of the code covering it/, 'review-security reads its target the same way');
  refuses('typedOne', /a\.js changed after the last review of the code covering it/, 'and so does the typed command');
  for (const k of ['whole', 'planned', 'seatWhole']) assert.equal(gate(k).status, 0, `${k}: covers the whole change`);
  assert.equal(gate('seatPath').status, 0, 'a seat whose brief names lib/x.js covers it, beside a review of a.js');
  refuses('seatOne', /lib\/x\.js changed after the last review of the code covering it/, 'a seat whose brief names a.js covers a.js alone');
  refuses('seatNone', /lib\/x\.js/, 'a seat whose brief names no path and no git diff covers nothing');
  refuses('seatRange', /lib\/x\.js/, 'a diff of a commit range reads none of the uncommitted change');
  // the snapshot of a review pointed at paths holds only those
  const start = (session: string, args: string, toolUseId: string) => runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: session, cwd: dir, tool_name: 'Skill', tool_use_id: toolUseId, tool_input: { skill: 'review-code', args } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  // the snapshot is the early transcript's own call (pt0), so it counts once that call reported
  start('sess-pt', 'a.js', 'pt0');
  const held = fs.readFileSync(path.join(dir, '.alfred', 'state', 'sessions', 'review-snapshot-sess-pt@pt0.json'), 'utf8');
  assert.match(held, /a\.js"/, 'the snapshot holds the file the review was pointed at');
  assert.doesNotMatch(held, /x\.js"/, 'and not a file it never read');
  for (const f of ['a.js', 'lib/x.js']) { fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f))); fs.utimesSync(path.join(dir, f), ago(10), ago(10)); }
  const rewritten = gate('early', 'sess-pt');
  assert.equal(rewritten.status, 2, 'a rewrite of the file the snapshot never held is judged by its time');
  assert.match(rewritten.stderr, /^.*lib\/x\.js changed after the last review/m);
  assert.doesNotMatch(rewritten.stderr, /a\.js, lib/, 'while the file it held passes');
});

// 2026-10-22, a seventh side note: a review seat counted from its dispatch, so one still running - or sent to the
// background, whose result is only a launch notice - cleared a commit before it reported. The user's ruling 'Seats must
// finish': a foreground seat counts at its result row, a background one at its completed task notification; its snapshot
// counts from then too. A Skill review counts at its result line (the test above).
test('2026-10-22 review proof: a review seat counts once it has reported', () => {
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  for (const f of ['a.js', 'b.js', 'c.js']) fs.utimesSync(path.join(dir, f), ago(120), ago(120));
  const BRIEF = 'review the change: `git diff HEAD`';
  const dispatch = (id: string, n: number, bg?: boolean) => ({ type: 'assistant', timestamp: ago(n).toISOString(), message: { content: [{ type: 'tool_use', id, name: 'Agent',
    input: { subagent_type: 'alfred-code:node-verifier', prompt: BRIEF, ...(bg ? { run_in_background: true } : {}) } }] } });
  const result = (id: string, n: number, content: unknown, extra = {}) => ({ type: 'user', timestamp: ago(n).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, ...extra });
  const launched = (id: string, n: number) => result(id, n, [{ type: 'text', text: 'Async agent launched successfully. agentId: x' }], { toolUseResult: { status: 'async_launched' } });
  const note = (id: string, n: number, status: string) => ({ type: 'user', timestamp: ago(n).toISOString(), message: { role: 'user',
    content: `<task-notification>\n<task-id>x1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<output-file>/tmp/x1.output</output-file>\n<status>${status}</status>\n<summary>Agent done</summary>\n</task-notification>` } });
  // the transcripts first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const running = writeTranscript(dir, 'sf-running', [dispatch('v1', 5)]);
  const reported = writeTranscript(dir, 'sf-reported', [dispatch('v1', 5), result('v1', 4, 'VERIFIED - no findings')]);
  const background = writeTranscript(dir, 'sf-bg', [dispatch('v2', 5, true), launched('v2', 5)]);
  const bgDone = writeTranscript(dir, 'sf-bg-done', [dispatch('v2', 5, true), launched('v2', 5), note('v2', 3, 'completed')]);
  const bgFailed = writeTranscript(dir, 'sf-bg-failed', [dispatch('v2', 5, true), launched('v2', 5), note('v2', 3, 'failed')]);
  const otherDone = writeTranscript(dir, 'sf-bg-other', [dispatch('v2', 5, true), launched('v2', 5), note('v9', 3, 'completed')]);
  const gate = (tp: string, session?: string) => {
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }));
    return gateWith(dir, 'git commit -am x', { transcript_path: tp, ...(session ? { session_id: session } : {}) });
  };
  for (const [tp, why] of [[running, 'a seat still running'], [background, 'a background seat that only launched'], [bgFailed, 'a background seat that failed'],
    [otherDone, 'another task\'s notification']] satisfies Array<[string, string]>) {
    assert.match(gate(tp).stderr, /names no review and no review ran in this session/, why);
  }
  assert.equal(gate(reported).status, 0, 'a foreground seat that reported');
  assert.equal(gate(bgDone).status, 0, 'a background seat whose notification says completed');
  // the snapshot a running seat's dispatch took vouches for nothing until it reports
  const early = writeTranscript(dir, 'sf-snap', [{ type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 'r0', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(59)), dispatch('v3', 5)]);
  const earlyDone = writeTranscript(dir, 'sf-snap-done', [{ type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 'r0', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(59)), dispatch('v3', 5), result('v3', 4, 'VERIFIED - no findings')]);
  runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: 'sess-sf', cwd: dir, tool_name: 'Agent', tool_use_id: 'v3', tool_input: { subagent_type: 'alfred-code:node-verifier', prompt: BRIEF } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  for (const f of ['a.js', 'b.js', 'c.js']) { fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f))); fs.utimesSync(path.join(dir, f), ago(10), ago(10)); }
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  assert.match(gateWith(dir, 'git commit -am x', { transcript_path: early, session_id: 'sess-sf' }).stderr, /a\.js changed after the last review of the code/, 'the running seat\'s snapshot');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: earlyDone, session_id: 'sess-sf' }).status, 0, 'and once it reported, its time and its snapshot count');
});

// 2026-10-22, a gap found in the close of the rulings above: the snapshot read the work tree, while a plain commit takes
// the index - staging an unreviewed version, then putting the reviewed text back in the tree, passed. A file whose index
// stages a version of its own passes the snapshot only when a review saw both.
test('2026-10-22 review proof: a staged version no review saw is refused though the tree holds the reviewed one', () => {
  const dir = scratchRepo('js');
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const a = path.join(dir, 'a.js');
  const reviewed = fs.readFileSync(a, 'utf8');
  // the transcript first: a receipt written before the session began is absent (audit 2026-10-20 H4)
  const early = writeTranscript(dir, 'st-early', [{ type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 'r0', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(59))]);
  runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: 'sess-st', cwd: dir, tool_name: 'Skill', tool_use_id: 'r0', tool_input: { skill: 'review-code' } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  const gate = () => {
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
    return gateWith(dir, 'git commit -m x', { transcript_path: early, session_id: 'sess-st' });
  };
  // stage a version the review never saw, then put the reviewed text back in the tree
  fs.writeFileSync(a, `${reviewed}\nline 40 unreviewed`); git('add', 'a.js');
  fs.writeFileSync(a, reviewed); fs.utimesSync(a, ago(10), ago(10));
  const staged = gate();
  assert.equal(staged.status, 2, 'the index holds a version no review saw');
  assert.match(staged.stderr, /a\.js changed after the last review of the code covering it started/);
  // once the index holds the reviewed version too, the snapshot vouches for what is committed
  git('add', 'a.js'); fs.utimesSync(a, ago(10), ago(10));
  assert.equal(gate().status, 0, 'index and tree both hold what the review saw');
  // a file gone from the tree whose index still stages a version of its own is judged by that version (the user's 'Fix
  // ALL left gaps', 2026-10-22: the time check skipped a file it could not stat)
  fs.writeFileSync(a, `${reviewed}\nline 40 unreviewed`); git('add', 'a.js'); fs.unlinkSync(a);
  const gone = gate();
  assert.equal(gone.status, 2, 'a staged version no review saw, the tree file deleted');
  assert.match(gone.stderr, /a\.js changed after the last review of the code covering it started/);
  fs.writeFileSync(a, reviewed); git('add', 'a.js'); fs.unlinkSync(a);
  assert.equal(gate().status, 0, 'the staged version the review saw, the tree file deleted');
});

test('audit 2026-10-10 C17: a refused consent quote names the option the user picked', () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), forty()); git('add', '-A'); git('commit', '-qm', 'b');
  // the transcript first: a PUSH-GATE written before the session began is absent
  const tp = writeTranscript(dir, 'picked', [{ type: 'user', timestamp: '2026-10-10T14:52:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Publish now?', options: [{ label: 'Publish (Recommended)' }, { label: 'Hold' }] }], answers: { 'Publish now?': 'Publish (Recommended)' } } }]);
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { auth: 'authorized: "commit and oush to develop"' }));
  const r = gateWith(dir, 'git push', { transcript_path: tp });
  assert.equal(r.status, 2, 'a typo carries no publish verb (5e550064)');
  assert.match(r.stderr, /this session's latest ask was answered "Publish \(Recommended\)"; a picked option is written `answered: Publish \(Recommended\)`/);
});

// Audit 2026-10-11 SD16, session 5e550009: a throwaway replay commit in a DETACHED scratch worktree (`cd "$WT"`, WT
// assigned in the same command) was judged in the project's 39-file tree and held for its receipt.
test('audit 2026-10-11 SD16: a literal cd "$WT" is followed, and a detached scratch worktree under the temp dir is no project history', () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sd-scratch-')));
  const detachedWt = path.join(scratch, 'replay');
  git('worktree', 'add', '-q', '--detach', detachedWt);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(detachedWt, f), forty());
  assert.equal(gateIn(dir, `WT=${detachedWt}; cd "$WT" && git add -A && git commit -qm replay`), 0, 'the measured scratch commit');
  assert.equal(gateIn(dir, `cd ${detachedWt} && git commit -qam replay`), 0, 'a literal cd too');
  assert.equal(gateIn(dir, `git -C ${detachedWt} commit -qam replay`), 0, 'and -C');
  // the cd resolution on its own: a worktree on a BRANCH is gated in its own tree
  const clean = scratchRepo();
  spawnSync('git', ['-C', clean, 'checkout', '-q', '--', '.'], { encoding: 'utf8' });
  for (const f of ['b.txt', 'c.txt']) fs.rmSync(path.join(clean, f), { force: true });
  const branchWt = path.join(scratch, 'feature');
  spawnSync('git', ['-C', clean, 'worktree', 'add', '-q', '-b', 'feature', branchWt], { encoding: 'utf8' });
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(branchWt, f), forty());
  assert.equal(gateIn(clean, `WT=${branchWt}; cd "$WT" && git add -A && git commit -qm feature`), 2, 'a branch worktree is real history: gated in ITS tree (the clean project would pass)');
  assert.equal(gateIn(clean, 'WT=$(mktemp -d); cd "$WT" && git commit -qam x'), 0, 'a computed cd stays unread: the clean project is judged');
  assert.equal(gateIn(dir, 'WT=$(mktemp -d); cd "$WT" && git commit -qam x'), 2, '... and the dirty one is gated');
  assert.equal(gateIn(dir, `cd "$WT" && git commit -qam x; WT=${detachedWt}`), 2, 'an assignment AFTER the cd is not its value');
  // the staged scan still runs in a scratch tree
  fs.writeFileSync(path.join(detachedWt, 'd.txt'), '<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> other\n');
  assert.equal(gateIn(dir, `cd ${detachedWt} && git add -A && git commit -qm replay`), 2, 'a conflict marker is still caught');
});

// Deep hooks review 2026-10-16 (the user's ruling: the hooks read English only): a quote holding any letter outside ASCII is
// no consent on either gate - the old non-English word lists had read 'committed, no push' and 'I committed the changes, check' as consent -
// and the denial routes to an ask; a waiver can be a picked option too, while someone is at the terminal.
test('deep review: a non-English quote is no consent and names the answered: route; a waiver can be picked', () => {
  const dir = scratchRepo();
  const head = headOf(dir);
  const push = (words: string) => { writeReceipt(dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "${words}"` })); return gateFull(dir, 'git push'); };
  const commit = (words: string) => {
    writeReceipt(dir, 'COMMIT-GATE', ['VERIFIED the checkpoint', `authorized: "${words}"`, `head: ${head}`, 'spec: 1 file', 'live-probe: NOT RUN - fixture', FMT].join('\n') + '\n');
    return gateFull(dir, 'git commit -am x');
  };
  for (const words of [foreignWords(1, 21), foreignWords(4, 22), foreignWords(3, 23), foreignWords(2, 24), `commit ${foreignWords(1, 25)}`, `${foreignWords(2, 26)} commit`, 'commit the café fix']) {
    const c = commit(words);
    assert.equal(c.status, 2, `commit gate: ${words}`);
    assert.match(c.stderr, /is not in English - the gate reads a quote in English only; ask with AskUserQuestion/, words);
    assert.equal(push(words).status, 2, `push gate: ${words}`);
  }
  assert.equal(commit('commit it').status, 0, 'English consent is unchanged');
  // WAIVED - answered: <label>
  const { dir: pdir } = pushRepo();
  fs.writeFileSync(path.join(pdir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', pdir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  const tp = writeTranscript(pdir, 'waiver', [{ type: 'user', timestamp: '2026-10-16T10:00:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] }, ...userPick(), toolUseResult: { answers: { 'Push without the review?': 'Skip the review and push' } } }]);
  const waive = (line: string, env = {}) => { writeReceipt(pdir, 'PUSH-GATE', `${line}\n`); return gateWith(pdir, 'git push', { transcript_path: tp }, env); };
  assert.equal(waive('WAIVED - answered: Skip the review and push').status, 0, 'a waiver the user picked');
  const none = waive('WAIVED - answered: Skip the lint and push');
  assert.equal(none.status, 2, 'a label no ask answered');
  assert.match(none.stderr, /matches no ask answered in this session/);
  const nothing = waive('WAIVED - answered: Push now');
  assert.equal(nothing.status, 2, 'a label that skips nothing');
  assert.match(nothing.stderr, /skips no review/);
  assert.equal(waive(`WAIVED - "${foreignWords(3, 27)}"`).status, 2, 'a non-English waiver quote');
  assert.equal(waive('WAIVED - answered: Skip the review and push', { ALFRED_CODE_UNATTENDED: '1' }).status, 2, 'nobody at the terminal');
});

// Audit 2026-10-20 H4: the COMMIT-GATE receipt had no session floor while PUSH-GATE did, so a WAIVED receipt (no head:)
// written in one session opened every session's commits for 2h. Both gates now read a receipt written before this
// session began as absent (the transcript's birthtime, where the filesystem reports one).
test('audit 2026-10-20 H4: a commit receipt written before this session began is absent - waived or verified', (t) => {
  const dir = scratchRepo();
  const tp = path.join(dir, '..', `h4-session-${process.pid}.jsonl`);
  // a leftover from an earlier run under the same pid keeps its old birth time through a truncate: start fresh
  fs.rmSync(tp, { force: true });
  fs.writeFileSync(tp, '');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  fs.appendFileSync(tp, `${[REVIEW_ROW, ...typedQuoteRows(), JSON.stringify({ type: 'user', timestamp: '2000-01-01T00:00:00Z', message: { role: 'user', content: 'skip the review and just commit it' } })].join('\n')}\n`); // the session ran the review: a fresh VERIFIED receipt needs one
  const st = fs.statSync(tp);
  if (!(st.birthtimeMs && st.birthtimeMs !== st.ctimeMs)) { t.skip('no birthtime on this file system: the session floor is unknown'); return; }
  const gate = path.join(dir, '.alfred', 'docs', 'flow', 'COMMIT-GATE');
  const commit = () => runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, transcript_path: tp }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir });
  const past = (Date.now() - 10 * 60 * 1000) / 1000;
  for (const body of [
    ['WAIVED - "skip the review and just commit it"', 'format: WAIVED - "skip the review and just commit it"', 'findings: skipped - "skip the review and just commit it"'],
    ['VERIFIED the checkpoint', 'authorized: "commit it"', `head: ${headOf(dir)}`, 'spec: 3 files', 'live-probe: NOT RUN - fixture', FMT],
  ]) {
    writeReceipt(dir, 'COMMIT-GATE', body.join('\n') + '\n');
    fs.utimesSync(gate, Date.now() / 1000, Date.now() / 1000);
    const fresh = commit();
    assert.equal(fresh.status, 0, `${body[0]}: written in this session, it opens the commit - ${fresh.stderr}`);
    fs.utimesSync(gate, past, past);
    const old = commit();
    assert.equal(old.status, 2, `${body[0]}: another session's receipt opens no commit in this one`);
    assert.match(old.stderr, /written before this session began/);
  }
});

// ---------------------------------------------------------------------------------------------
// 2.8.0 layout: the receipts live in <data root>/state/approvals/
// ---------------------------------------------------------------------------------------------
test('2.8.0 layout: a COMMIT-GATE receipt under state/approvals/ opens the commit', () => {
  const dir = scratchRepo();
  writeStateReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }));
  assert.equal(gateIn(dir, 'git add a.txt b.txt c.txt && git commit -m x'), 0);
});

test('2.8.0 layout: a receipt only under the legacy flow/ still opens it (the 2.x skew: a 2.7.0 skill copy wrote it)', () => {
  const dir = scratchRepo();
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }));
  assert.equal(gateIn(dir, 'git add a.txt b.txt c.txt && git commit -m x'), 0);
});

test('2.8.0 layout: the denial names state/approvals/COMMIT-GATE', () => {
  const dir = scratchRepo();
  const r = gateFull(dir, 'git add a.txt b.txt c.txt && git commit -m x');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /write \S*\.alfred[\\/]state[\\/]approvals[\\/]COMMIT-GATE/);
  assert.doesNotMatch(r.stderr, /flow[\\/]COMMIT-GATE/);
});

test('2.8.0 layout: a shell write to .alfred/state/approvals/COMMIT-GATE is read as a receipt write', () => {
  const dir = scratchRepo();
  const atomic = commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }).trim().replace(/\n/g, '\\n');
  assert.equal(gateIn(dir, `mkdir -p .alfred/state/approvals && printf '${atomic}\\n' > .alfred/state/approvals/COMMIT-GATE && git add a.txt b.txt c.txt && git commit -m x`), 0);
});

test('2.8.0 layout: a PUSH-GATE receipt under state/approvals/ opens the push, and the denial names it', () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  git('add', '-A'); git('commit', '-qm', 'feat: b');
  const denied = gateFull(dir, 'git push');
  assert.equal(denied.status, 2, 'ahead of upstream with no receipt');
  assert.match(denied.stderr, /\.alfred[\\/]state[\\/]approvals[\\/]PUSH-GATE/);
  writeStateReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir)));
  assert.equal(gateIn(dir, 'git push'), 0);
});

// ---------- the burn-down of 2026-11-04 (O8, O9, O10) ----------
// O8 / O10 (the user, 2026-11-04): a consuming project's session, on 3.7.1, ran its reviews, compacted, and its commit
// was refused - the reviews' reports had stayed in thinking, which the transcript stores empty, so no `Findings:` line
// reached it. 3.8.0's receipt writer is their result line (8889292a); this pins it across a compaction boundary.
const thinking = (id: string) => ({ type: 'assistant', message: { id: `th${id}`, content: [{ type: 'thinking', thinking: '', signature: 'sig' }] } });
const boundary = { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: 180000 } };
const summary = { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued from a previous conversation. The reviews ran.' } };
const O10_REVIEWS = [cpSkill('v1', 'task-verify-code'), thinking('1'), boundary, summary, cpSkill('v2', 'task-verify-code'), thinking('2')];
const O10_ARGS = "--verified 'task-verify-code over the change' --authorized 'commit it' --probe 'npm test' --format 'npm run format - clean' --findings 'task-verify-code none'";
const O10_WROTE = 'wrote .alfred/state/approvals/COMMIT-GATE:\nVERIFIED task-verify-code over the change\n';

test('reviews whose reports stayed in thinking, across a compaction, are credited by the receipt writer after them', () => {
  const dir = scratchRepo();
  const tp = writeTranscript(dir, 'o10-credited', [...O10_REVIEWS, cpBash('r', `node ${CP_PATH} commit ${O10_ARGS}`), cpResult('r', O10_WROTE)]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED task-verify-code over the change' }));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(r.status, 0, r.stderr.slice(0, 400));
});

test('a review whose report never reached any text, seat report or receipt writer still refuses', () => {
  const dir = scratchRepo();
  const tp = writeTranscript(dir, 'o10-unseen', O10_REVIEWS);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED task-verify-code over the change' }));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(r.status, 2);
  // the guard names a review by its kind - task-verify-code is read as verify-code
  assert.match(r.stderr, /names verify-code, but no run of it/);
});

// O9 (the user, 2026-11-04): a WAIVED receipt quoting the owner's permission to commit (no review-skip words) was refused
// while the reviews already run could not be credited - the refusal named the waiver words and never the receipt route,
// so the session went round in circles. When a Findings review ran unseen, the refusal names the route too.
test('the WAIVED refusal names the receipt route when a review ran unseen', () => {
  const dir = scratchRepo();
  const quote = 'I allow you to ' + 'commit, push';
  const unseen = writeTranscript(dir, 'o9-unseen', [cpSkill('a', 'review-code'), thinking('a')]);
  const none = writeTranscript(dir, 'o9-none', [cpSkill('a', 'review-code'), cpResult('a', 'Launching skill: review-code'), resultRow(undefined, 'Findings: none')]);
  writeReceipt(dir, 'COMMIT-GATE', `WAIVED - "${quote}"\n`);
  const r = gateWith(dir, 'git commit -am x', { transcript_path: unseen });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /waives nothing/);
  assert.match(r.stderr, /review-code ran in this session but no result line reached the transcript/);
  assert.match(r.stderr, /write the receipt with the checkpoint's receipt\.js in its own call after the review/);
  const s = gateWith(dir, 'git commit -am x', { transcript_path: none });
  assert.equal(s.status, 2);
  assert.match(s.stderr, /waives nothing/);
  // the denial's fixed footer names receipt.js for every refusal; the route sentence is what an unseen review adds
  assert.doesNotMatch(s.stderr, /ran in this session but no result line reached/, 'no review left unseen, no route');
});

// The run's own answer consents to nothing it does: a pick a hook gave is no word for a commit, a push or a merge. A row whose
// source cannot be read still counts, a limit: only a row that names a hook is left out.
test('a pick a hook gave opens no commit, push or merge; a person\'s and one of unread source do', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'b.txt'), Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'));
  spawnSync('git', ['-C', dir, 'add', 'b.txt'], { encoding: 'utf8' });
  let n = 0;
  const judged = (gate: 'COMMIT-GATE' | 'PUSH-GATE', command: string, question: string, label: string, source: string | null) => {
    const row = { type: 'user', timestamp: '2026-11-13T10:00:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] },
      ...(source === null ? {} : userPick(source)), toolUseResult: { questions: [{ question, options: [{ label }, { label: 'Hold' }] }], answers: { [question]: label } } };
    const reviewRows = [cpSkill('a', 'review-code'), cpResult('a', 'Launching skill: review-code'), resultRow('2026-11-13T09:00:00Z', 'Findings: none')];
    const tp = writeTranscript(dir, `hook-pick-${++n}`, [...reviewRows, row], { quotesTyped: false });
    const auth = `answered: ${label}`;
    writeReceipt(dir, gate, gate === 'PUSH-GATE' ? pushReceipt(headOf(dir), { auth }) : commitReceipt(headOf(dir), { first: 'VERIFIED review-code', auth, spec: 'spec: 1 files' }));
    return gateWith(dir, command, { transcript_path: tp });
  };
  for (const [gate, command, question, label] of [['PUSH-GATE', 'git push', 'Push now?', 'Push (Recommended)'], ['COMMIT-GATE', 'git commit -m x', 'Commit now?', 'Commit now (Recommended)'],
    ['PUSH-GATE', 'gh pr merge 5 --merge', 'Merge pull request 5?', 'Merge (Recommended)']] as const) {
    const byHook = judged(gate, command, question, label, 'hook');
    assert.equal(byHook.status, 2, `${command}: a hook picked it\n${byHook.stderr}`);
    for (const source of ['user_temporary', null]) {
      const person = judged(gate, command, question, label, source);
      assert.equal(person.status, 0, `${command}: ${source}\n${person.stderr}`);
    }
  }
});

// ---- D25 (mode commands v2 stage 3, Task 5): a picked waiver counts only when its own row says a person picked it ----
test('D25: a skip label a hook answered is no waiver; the user\'s is; a hook\'s pick is no answered: consent; no prelude, no waiver', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  const SKIP = 'Skip the review and push';
  const tpOf = (name: string, source: string, label = SKIP, q = 'Push without the review?') => writeTranscript(dir, name, [{ type: 'user', timestamp: '2026-11-13T10:00:00Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] }, ...userPick(source), toolUseResult: { answers: { [q]: label } } }]);
  const waive = (tp: string, run = runIn) => { writeReceipt(dir, 'PUSH-GATE', `WAIVED - answered: ${SKIP}\n`);
    return run('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git push' }, transcript_path: tp }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir }); };
  const byHook = waive(tpOf('d25-hook', 'hook'));
  assert.equal(byHook.status, 2, 'a hook picked the skip');
  assert.match(byHook.stderr, /the answered: waiver was picked by no person \(a hook gave that answer\) - a skipped review needs the user/);
  assert.equal(waive(tpOf('d25-user', 'user_temporary')).status, 0, 'the user picked the skip');
  // no other test's typed quotes here: one of them refuses a push, and a hook's pick lifts no person's no
  const consentTp = writeTranscript(dir, 'd25-consent', [{ type: 'user', timestamp: '2026-11-13T10:00:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] },
    ...userPick('hook'), toolUseResult: { answers: { 'Push now?': 'Push (Recommended)' } } }], { quotesTyped: false });   // the transcript first: a receipt older than the session is absent
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { auth: 'answered: Push (Recommended)' }));
  const consent = gateWith(dir, 'git push', { transcript_path: consentTp });
  assert.equal(consent.status, 2, `a hook's pick is no answered: consent\n${consent.stderr}`);
  assert.match(consent.stderr, /was not a yes to this push/);
  // a prelude older than this gate (no byUser) reads no answer as a person's - a gate with no prelude at all judges
  // nothing, since shell-writes.mts needs it (its stated fail-open)
  const older = fs.mkdtempSync(path.join(TMP, 'older-prelude-'));
  fs.cpSync(HOOKS, older, { recursive: true });
  const preludeCopy = path.join(older, 'hook-prelude.mts');
  const current = fs.readFileSync(preludeCopy, 'utf8');
  // byUser moved to a part file: the copy drops it from the `export { ... } from` list of hook-prelude.mts
  const withoutByUser = current.replace(/(export \{[^}]*?)\bbyUser\b,?\s*([^}]*\} from)/, '$1$2');
  assert.notEqual(withoutByUser, current, 'the copy lost its byUser export');
  fs.writeFileSync(preludeCopy, withoutByUser);
  const runOlder = (hook: string, payload: Payload, opts: RunOpts): HookRun => legacyBlock(spawnSync(process.execPath, [path.join(older, hook)], { input: JSON.stringify(payload), encoding: 'utf8', ...opts }));
  const refused = waive(tpOf('d25-older', 'user_temporary'), runOlder);
  assert.equal(refused.status, 2, 'a prelude with no byUser: the skip is refused');
  assert.match(refused.stderr, /picked by no person/);
});

// ---- item 5 (deferred limits): the unattended check in answeredWaiver reads a failure as nobody present ----
// D25's runOlder as a top-level helper: runs a hook file from a copied hooks folder, same signature as runIn.
const runOlderIn = (folder: string) => (hook: string, payload: Payload, opts: RunOpts): HookRun =>
  legacyBlock(spawnSync(process.execPath, [path.join(folder, hook)], { input: JSON.stringify(payload), encoding: 'utf8', ...opts }));

test('item 5: unattendedStrict reads a throw inside the check as nobody present; unattended keeps reading it as present', async () => {
  const host = await import('../stack/hooks/hook-prelude.mts');
  const broken = new Proxy({}, { get() { throw new Error('env read failed'); } }) as NodeJS.ProcessEnv;
  assert.equal(host.unattended({}, broken), false);
  assert.equal(host.unattendedStrict({}, broken), true);
  assert.equal(host.unattendedStrict({}, {}), false, 'a clean read with nobody away is presence');
});
test('item 5: a user-picked answered: waiver is refused under a prelude without unattendedStrict, and passes with it', () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  const SKIP = 'Skip the review and push';
  const tpOf = (name: string, source: string, label = SKIP, q = 'Push without the review?') => writeTranscript(dir, name, [{ type: 'user', timestamp: '2026-11-13T10:00:00Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] }, ...userPick(source), toolUseResult: { answers: { [q]: label } } }]);
  const waive = (tp: string, run = runIn) => { writeReceipt(dir, 'PUSH-GATE', `WAIVED - answered: ${SKIP}\n`);
    return run('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git push' }, transcript_path: tp }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir }); };
  assert.equal(waive(tpOf('i5-intact', 'user_temporary')).status, 0, 'intact prelude, user present: as today');
  const older = fs.mkdtempSync(path.join(TMP, 'no-strict-'));
  fs.cpSync(HOOKS, older, { recursive: true });
  const file = path.join(older, 'hook-prelude.mts');
  const text = fs.readFileSync(file, 'utf8');
  const without = text.replace(/(export \{[^}]*?)\bunattendedStrict\b,?\s*([^}]*\} from)/, '$1$2');
  assert.notEqual(without, text, 'the copy lost its unattendedStrict export');
  fs.writeFileSync(file, without);
  const r = waive(tpOf('i5-older', 'user_temporary'), runOlderIn(older));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /the answered: waiver was given while auto-run is on or in print mode/);
});

// A failed read inside the check - not a missing file - reads as nobody present for the picked waiver (item 5, fix round 1).
const cannotChmod = process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0);
test('item 5: a stamp that exists but cannot be read refuses the picked waiver; unattended keeps reading it as no stamp', { skip: cannotChmod }, async () => {
  const host = await import('../stack/hooks/hook-prelude.mts');
  const { dir } = pushRepo();
  const stamp = path.join(dir, '.alfred', 'state', 'approvals', 'APPROVAL');
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  fs.writeFileSync(stamp, 'AUTO - "keep going"\nsession: s1\n');
  fs.chmodSync(stamp, 0o000);
  try {
    const payload = { cwd: dir, session_id: 's1' };
    const env = { CLAUDE_PROJECT_DIR: dir } as NodeJS.ProcessEnv;
    assert.equal(host.unattended(payload, env), false, 'a stamp it cannot read is no stamp, as today');
    assert.equal(host.unattendedStrict(payload, env), true, 'the strict read throws on EACCES and reads nobody present');
    assert.equal(host.unattendedStrict(payload, { CLAUDE_PROJECT_DIR: path.join(dir, 'no-such-folder') } as NodeJS.ProcessEnv), false, 'a missing stamp stays absent');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
    spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
    const SKIP = 'Skip the review and push';
    const tp = writeTranscript(dir, 'i5-stamp', [{ type: 'user', timestamp: '2026-11-13T10:00:00Z',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers: { 'Push without the review?': SKIP } } }]);
    writeReceipt(dir, 'PUSH-GATE', `WAIVED - answered: ${SKIP}\n`);
    const r = runIn('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git push' }, transcript_path: tp, session_id: 's1' }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /the answered: waiver was given while auto-run is on or in print mode/);
  } finally { fs.chmodSync(stamp, 0o600); }
});
test('item 5: a transcript that exists but cannot be opened is a throw for the strict read and print mode for no one else', { skip: cannotChmod }, async () => {
  const host = await import('../stack/hooks/hook-prelude.mts');
  const tp = path.join(fs.mkdtempSync(path.join(TMP, 'i5-tp-')), 't.jsonl');
  fs.writeFileSync(tp, JSON.stringify({ type: 'user', entrypoint: 'sdk-cli' }) + '\n');
  const env = { CLAUDE_PROJECT_DIR: path.dirname(tp) } as NodeJS.ProcessEnv;   // CLAUDE_CODE_ENTRYPOINT unset: the transcript decides
  assert.equal(host.unattendedStrict({ transcript_path: tp }, env), true, 'readable: print mode');
  fs.chmodSync(tp, 0o000);
  try {
    assert.equal(host.printMode({ transcript_path: tp }, env), false, 'plain printMode keeps its old answer');
    assert.equal(host.unattended({ transcript_path: tp }, env), false, 'plain unattended keeps its old answer');
    assert.throws(() => host.printMode({ transcript_path: tp }, env, true), /EACCES/);
    assert.equal(host.unattendedStrict({ transcript_path: tp }, env), true, 'the strict read reads a failed open as nobody present');
    assert.equal(host.unattendedStrict({ transcript_path: path.join(path.dirname(tp), 'gone.jsonl') }, env), false, 'a missing transcript stays absent');
  } finally { fs.chmodSync(tp, 0o600); }
});

// The same two failed reads with no chmod, so root and Windows run them: a directory where the file should be fails the read with EISDIR (DL-T6-m4).
// A directory at the stamp path is no stamp file (approvalStamp tests isFile before it opens anything), so it stays absent for the strict read too: a
// stamp that cannot be opened needs a file the process may not read, which only the chmod case above builds.
test('item 5: a stamp path that is a directory reads as no stamp, for the plain and the strict read', async () => {
  const host = await import('../stack/hooks/hook-prelude.mts');
  const { dir } = pushRepo();
  fs.mkdirSync(path.join(dir, '.alfred', 'state', 'approvals', 'APPROVAL'), { recursive: true });
  const payload = { cwd: dir, session_id: 's1' };
  const env = { CLAUDE_PROJECT_DIR: dir } as NodeJS.ProcessEnv;
  assert.equal(host.unattended(payload, env), false, 'no stamp: someone is present');
  assert.equal(host.unattendedStrict(payload, env), false, 'no stamp: the strict read has nothing to fail on');
});
test('item 5: a transcript path that is a directory is a throw for the strict read and print mode for no one else', async () => {
  const host = await import('../stack/hooks/hook-prelude.mts');
  const asDir = fs.mkdtempSync(path.join(TMP, 'i5-tp-dir-'));
  const env = { CLAUDE_PROJECT_DIR: asDir } as NodeJS.ProcessEnv;   // CLAUDE_CODE_ENTRYPOINT unset: the transcript decides
  assert.equal(host.printMode({ transcript_path: asDir }, env), false, 'plain printMode keeps its old answer');
  assert.equal(host.unattended({ transcript_path: asDir }, env), false, 'plain unattended keeps its old answer');
  assert.throws(() => host.printMode({ transcript_path: asDir }, env, true), /EISDIR/);
  assert.equal(host.unattendedStrict({ transcript_path: asDir }, env), true, 'the strict read reads a failed open as nobody present');
});

// Task 13 (T6-m2): a throw inside userAway, which presenceRead reaches only once a live stamp is found. A directory as the
// transcript does not reach it - userAway's own reads catch their failures - so the throw is armed on the payload's
// `transcript_path` getter: it counts every read, and throws from the first read userAway itself makes.
test('a throw inside userAway reads as present for unattended and absent for unattendedStrict', async () => {
  const host = await import('../stack/hooks/hook-prelude.mts');
  const presence = await import('../stack/hooks/hook-prelude-presence.mts');
  const transcript = await import('../stack/hooks/hook-prelude-transcript.mts');
  const { dir } = pushRepo();
  const stamp = path.join(dir, '.alfred', 'state', 'approvals', 'APPROVAL');
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  fs.writeFileSync(stamp, 'AUTO - "keep going"\nsession: s1\n');
  const asDir = fs.mkdtempSync(path.join(TMP, 't13-tp-dir-'));   // a transcript path that is a directory
  const env = { CLAUDE_PROJECT_DIR: dir } as NodeJS.ProcessEnv;
  const probe = (throwFrom: number) => {
    const state = { reads: 0, thrownIn: '' };
    const payload = { cwd: dir, session_id: 's1', get transcript_path() { if (++state.reads >= throwFrom) { const e = new Error('armed throw'); state.thrownIn = String(e.stack); throw e; } return asDir; } };
    return { state, payload };
  };
  // reads clockAway makes alone, and reads the whole presence check makes with nothing armed
  const alone = probe(Infinity);
  assert.equal(transcript.clockAway(alone.payload), true, 'a directory reads as no typed row: away');
  const whole = probe(Infinity);
  assert.equal(presence.unattendedStrict(whole.payload, env), true, 'nothing armed: a live stamp and nobody typing is away');
  const armedAt = whole.state.reads - alone.state.reads + 1;   // the first read that belongs to clockAway
  assert.ok(armedAt > 1, 'the stamp read comes first');
  assert.throws(() => transcript.clockAway(probe(1).payload), /armed throw/, 'the branch under test: clockAway itself throws');
  const loose = probe(armedAt);
  assert.equal(presence.unattended(loose.payload, env), false, 'the loose read treats the throw as someone present');
  assert.ok(loose.state.reads >= armedAt, 'the loose read reached clockAway');
  const strict = probe(armedAt);
  assert.equal(presence.unattendedStrict(strict.payload, env), true, 'the strict read treats the throw as nobody present');
  assert.ok(strict.state.reads >= armedAt, 'the strict read reached clockAway');
  assert.match(strict.state.thrownIn, /at clockAway /, 'the throw came from inside clockAway, by its stack');
  assert.match(loose.state.thrownIn, /at clockAway /, 'and so did the loose read\'s');
});

// Task 13 (T6-m3): the standing auto-run (the mode file's own ALFRED_CODE_AUTO_RUN=1) is read through mode-settings.mts. A copy of
// the hooks with that module unloadable cannot tell whether auto-run stands, and a picked waiver is a skipped review that needs the
// user: the strict presence read must not take 'no standing run' from the failure.
test('a mode-settings throw on the strict path never waives the review', async () => {
  const { dir } = pushRepo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n');
  spawnSync('git', ['-C', dir, 'commit', '-qam', 'next'], { encoding: 'utf8' });
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
  const SKIP = 'Skip the review and push';
  const tp = writeTranscript(dir, 't13-m3', [{ type: 'user', timestamp: '2026-11-13T10:00:00Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers: { 'Push without the review?': SKIP } } }]);
  const waive = (run = runIn) => { writeReceipt(dir, 'PUSH-GATE', `WAIVED - answered: ${SKIP}\n`);
    return run('guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git push' }, transcript_path: tp, session_id: 's-t13' }, { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir }); };
  const intact = fs.mkdtempSync(path.join(TMP, 't13-intact-'));
  fs.cpSync(HOOKS, intact, { recursive: true });
  const control = waive(runOlderIn(intact));
  assert.equal(control.status, 2, `control: with the standing auto-run read, the picked waiver is refused\n${control.stderr}`);
  assert.match(control.stderr, /the answered: waiver was given while auto-run is on or in print mode/);
  const broken = fs.mkdtempSync(path.join(TMP, 't13-broken-'));
  fs.cpSync(HOOKS, broken, { recursive: true });
  fs.rmSync(path.join(broken, 'mode-settings.mts'));
  const r = waive(runOlderIn(broken));
  assert.equal(r.status, 2, `the picked waiver must not pass with mode-settings.mts unloadable\n${r.stderr}`);
  assert.match(r.stderr, /the answered: waiver was given while auto-run is on or in print mode/, 'refused by the presence check, not by another branch');
});

// ---- review proof 3.12: what a receipt write proves - the pipe cases (A) and the kind cases (B) ----
// A consuming project's commit was refused after its review: the receipt writer ran through `| tail -n 3`, which cut
// the `wrote ... COMMIT-GATE` line, and an earlier receipt had closed every open review whatever it named. The receipt
// file's own time inside the call's window now proves the write (D3), and a receipt closes only the review kinds it
// speaks for (D2).
// A whole-second file time just ahead of now, so the stamped receipt is newer than every transcript written before it.
// M sits 30s ahead: the gate reads a receipt stamped before its transcript was created as another session's, and a slow
// Windows VM took up to 6s to write one test's repos and transcripts - a 2s lead failed A5 and A10 there (2026-11-19).
const rpTime = () => Math.ceil(Date.now() / 1000) * 1000 + 30000;
const rpAt = (row: Row, ms: number) => ({ ...row, timestamp: new Date(ms).toISOString() });
const rpArgs = (verified: string, extra = '') => `--verified '${verified}' --authorized 'commit it' --probe 'npm test' --format 'npm run format - clean' --findings 'none'${extra}`;
const rpCmd = (verified = 'review-code over the change', extra = '', tail = '') => `R="${CP_PATH}"\nnode "$R" commit ${rpArgs(verified, extra)}${tail}`;
const RP_PIPED = rpCmd(undefined, '', ' | tail -n 3');
const RP_WROTE = 'wrote .alfred/state/approvals/COMMIT-GATE:\nVERIFIED review-code over the change\n';
const RP_TAIL3 = 'live-probe: npm test\nformat: npm run format - clean\nfindings: none\n';   // what `| tail -n 3` leaves: no wrote line
const RP_REFUSED = 'receipt: missing --format\nrc=2';                                         // a refused writer behind `; echo rc=$?`
const rpDisk = (dir: string, first: string, more = '') => writeStateReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${first}` }) + more);
const rpStamp = (file: string, ms: number) => fs.utimesSync(file, new Date(ms), new Date(ms));
const rpCommit = (dir: string, tp: string, extra = {}, command = 'git commit -am x') => gateWith(dir, command, { transcript_path: tp, ...extra });
const rpUnproven = (names: string) => new RegExp(`names ${names}, but no run of (?:it|them)`);
const rpSeat = (ts?: string) => ({ type: 'assistant', ...(ts ? { timestamp: ts } : {}), message: { id: 'mag1', content: [{ type: 'tool_use', id: 'ag1', name: 'Agent', input: { subagent_type: 'general-purpose', prompt: 'review the diff' } }] } });
const rpPass = (r: HookRun, name: string) => assert.equal(r.status, 0, `${name}: ${r.stderr.slice(0, 300)}`);
const rpRefused = (r: HookRun, re: RegExp, name: string) => { assert.equal(r.status, 2, name); assert.match(r.stderr, re, name); };
const rpShell = (id: string, tool: string, command: string) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: tool, input: { command } }] } });
const rpTyped = (name: string, ts?: string) => ({ type: 'user', ...(ts ? { timestamp: ts } : {}), message: { role: 'user', content: `<command-name>/${name}</command-name>\n<command-args></command-args>` } });
// The detail of the newest block row the session wrote, undefined when that row carries none.
const rpBlockDetail = (dir: string, sid: string): unknown => {
  const row: unknown = JSON.parse(fs.readFileSync(path.join(dir, '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`), 'utf8').trim().split('\n').pop() ?? '');
  return typeof row === 'object' && row !== null && 'detail' in row ? row.detail : undefined;
};

test('review proof 3.12: a receipt write whose output a pipe cut or hid is proven by the receipt file', () => {
  const M = rpTime();
  const review = cpSkill('a', 'review-code');
  const timed = (call: Row, result: Row, at = M - 500, back = M + 500) => [review, rpAt(call, at), rpAt(result, back)];
  const dir = scratchRepo();
  const cases = {
    A1: timed(cpBash('r', RP_PIPED), cpResult('r', RP_TAIL3)),
    'A1 array result': timed(cpBash('r', RP_PIPED), cpResult('r', [{ type: 'text', text: RP_TAIL3 }])),
    A2: timed(cpBash('r', rpCmd(undefined, '', ' >/dev/null 2>&1')), cpResult('r', '')),
    A3: timed(rpShell('r', 'PowerShell', `node ${CP_PATH} commit ${rpArgs('review-code over the change')} | Select-Object -Last 3`), cpResult('r', RP_TAIL3)),
    A11: [review, rpAt(cpBash('r1', RP_PIPED), M - 10000), rpAt(cpResult('r1', RP_TAIL3), M - 9000), rpAt(cpBash('r2', RP_PIPED), M - 500), rpAt(cpResult('r2', RP_TAIL3), M + 500)],
  } satisfies Record<string, Array<string | Row>>;
  const tps = Object.fromEntries(Object.entries(cases).map(([name, rows]) => [name, writeTranscript(dir, `rp-${name.replace(/\W+/g, '-')}`, rows)]));
  // A12: a receipt only in the pre-2.8.0 flow/ place, and one in both places - the file the gate judges is the one timed.
  // Its repos and transcripts are made here, before any commit runs: made after the five commits below, their files
  // were newer than M on Windows (about 6s for the five) and the gate read the receipt as stale.
  const flowOnly = scratchRepo();
  const tpFlow = writeTranscript(flowOnly, 'rp-a12-flow', cases.A1);
  const both = scratchRepo();
  const tpBoth = writeTranscript(both, 'rp-a12-both', cases.A1);
  rpStamp(rpDisk(dir, 'review-code over the change'), M);
  for (const [name, tp] of Object.entries(tps)) rpPass(rpCommit(dir, tp), name);
  writeReceipt(flowOnly, 'COMMIT-GATE', commitReceipt(headOf(flowOnly), { first: 'VERIFIED review-code over the change' }));
  rpStamp(path.join(flowOnly, '.alfred', 'docs', 'flow', 'COMMIT-GATE'), M);
  rpPass(rpCommit(flowOnly, tpFlow), 'A12 flow/ only');
  writeReceipt(both, 'COMMIT-GATE', commitReceipt(headOf(both), { first: 'VERIFIED review-code over the change' }));
  const flowFile = path.join(both, '.alfred', 'docs', 'flow', 'COMMIT-GATE');
  const stateFile = rpDisk(both, 'review-code over the change');
  rpStamp(stateFile, M); rpStamp(flowFile, M - 3600000);
  rpPass(rpCommit(both, tpBoth), 'A12 both places, state/approvals/ in the window');
  rpStamp(stateFile, M + 60000); rpStamp(flowFile, M);
  rpRefused(rpCommit(both, tpBoth), rpUnproven('review-code'), 'A12 both places, the judged file outside the window');
});

test('review proof 3.12: the window runs from the call row minus 2s to the result row plus 2s', () => {
  const M = rpTime();
  const dir = scratchRepo();
  const points: Array<[string, number, number, number]> = [['call at mtime + 2000', M + 2000, M + 3000, 0], ['call at mtime + 2001', M + 2001, M + 3001, 2], ['call at mtime + 1999', M + 1999, M + 2999, 0],
    ['result at mtime - 2000', M - 3000, M - 2000, 0], ['result at mtime - 2001', M - 3001, M - 2001, 2], ['result at mtime - 1999', M - 2999, M - 1999, 0]];
  const tps = points.map(([name, call, back], i): [string, string] => [name, writeTranscript(dir, `rp-a4-${i}`, [cpSkill('a', 'review-code'), rpAt(cpBash('r', RP_PIPED), call), rpAt(cpResult('r', RP_TAIL3), back)])]);
  rpStamp(rpDisk(dir, 'review-code over the change'), M);
  points.forEach(([, , , status], i) => {
    const [name, tp] = must(tps[i]);
    const r = rpCommit(dir, tp);
    assert.equal(r.status, status, `${name}: ${r.stderr.slice(0, 300)}`);
    if (status === 2) assert.match(r.stderr, rpUnproven('review-code'), name);
  });
});

test('review proof 3.12: no receipt file inside the call\'s window is no proof', () => {
  const M = rpTime();
  const dir = scratchRepo();
  const review = cpSkill('a', 'review-code');
  const echoed = rpCmd(undefined, '', '; echo rc=$?');
  const cases: Array<[string, Array<string | Row>, boolean]> = [
    ['A5 the file is older than the call', [review, rpAt(cpBash('r', echoed), M + 60000), rpAt(cpResult('r', RP_REFUSED), M + 61000)], false],
    ['A6 the file was written after the result', [review, rpAt(cpBash('r', echoed), M - 60000), rpAt(cpResult('r', RP_REFUSED), M - 59000)], false],
    ['A9 an error result', [review, rpAt(cpBash('r', RP_PIPED), M - 500), rpAt(cpResult('r', RP_TAIL3, true), M + 500)], false],
    ['A7 no timestamp on either row', [review, cpBash('r', RP_PIPED), cpResult('r', RP_TAIL3)], false],
    ['A7 a call timestamp that does not parse', [review, { ...cpBash('r', RP_PIPED), timestamp: 'soon' }, rpAt(cpResult('r', RP_TAIL3), M + 500)], false],
    ['A7 an empty result timestamp', [review, rpAt(cpBash('r', RP_PIPED), M - 500), { ...cpResult('r', RP_TAIL3), timestamp: '' }], false],
    ['A7 untimed rows with the wrote line', [review, cpBash('r', rpCmd()), cpResult('r', RP_WROTE)], true],
    ['B13 a seat that never reports', [review, rpSeat(), rpAt(cpBash('r', RP_PIPED), M - 500), rpAt(cpResult('r', RP_TAIL3), M + 500)], false],
  ];
  const tps = cases.map(([, rows], i) => writeTranscript(dir, `rp-none-${i}`, rows));
  const receipt = rpDisk(dir, 'review-code over the change');
  rpStamp(receipt, M);
  cases.forEach(([name, , passes], i) => {
    const r = rpCommit(dir, must(tps[i]));
    if (passes) rpPass(r, name); else rpRefused(r, rpUnproven('review-code'), name);
  });
  fs.rmSync(receipt);
  rpRefused(rpCommit(dir, writeTranscript(dir, 'rp-a8', [review, rpAt(cpBash('r', RP_PIPED), M - 500), rpAt(cpResult('r', RP_TAIL3), M + 500)])),
    /without the pre-commit gate receipt/, 'A8 no receipt file');
});

// Card item 6 (A6, a field session): 11 blocks in 18 minutes, the same commit retried after the same refusal - the model re-ran
// the commit instead of the review. From the second identical block of a session on, the text is the refusal's first line
// and the one next step, never the whole explanation again.
test('commit gate: a second identical block says the one next step and stops repeating the explanation (A6)', () => {
  const dir = scratchRepo();
  const tp = writeTranscript(dir, 'loop-a6', []);
  const first = rpCommit(dir, tp, { session_id: 'loop-a6' });
  rpRefused(first, /without the pre-commit gate receipt/, 'the first block');
  assert.match(first.stderr, /Run the checkpoint first/, 'the first block explains');
  const second = rpCommit(dir, tp, { session_id: 'loop-a6' });
  rpRefused(second, /without the pre-commit gate receipt/, 'the second block');
  assert.match(second.stderr, /the same refusal as before - running the commit again changes nothing\. The one next step: /);
  assert.doesNotMatch(second.stderr, /Run the checkpoint first/, 'no second explanation');
  assert.match(rpCommit(dir, tp, { session_id: 'loop-a6-other' }).stderr, /Run the checkpoint first/, 'another session gets it in full');
});

test('review proof 3.12: of two receipt calls the file proves the one that wrote it', () => {
  const M = rpTime();
  const one = scratchRepo();
  const tp1 = writeTranscript(one, 'rp-a10-1', [cpSkill('a', 'review-code'),
    rpAt(cpBash('r1', rpCmd(undefined, '', '; echo rc=$?')), M - 10000), rpAt(cpResult('r1', RP_REFUSED), M - 9000),
    rpAt(cpBash('r2', RP_PIPED), M - 500), rpAt(cpResult('r2', RP_TAIL3), M + 500)]);
  // the first write closes review-code; a review loaded after it stays open, and the refused second call proves nothing.
  // Both repos and transcripts are made before either commit runs: made after the first commit, the second transcript
  // was newer than M on the Windows VM (3.4s for the test) and the gate read its receipt as written before the session.
  const two = scratchRepo();
  const both = `R="${CP_PATH}"\nnode "$R" commit ${CP_ARGS}`;
  const tp2 = writeTranscript(two, 'rp-a10-2', [cpSkill('a', 'review-code'),
    rpAt(cpBash('r1', `${both} | tail -n 3`), M - 500), rpAt(cpResult('r1', RP_TAIL3), M + 500),
    cpSkill('s', 'review-security'),
    rpAt(cpBash('r2', `${both}; echo rc=$?`), M + 5000), rpAt(cpResult('r2', RP_REFUSED), M + 6000)]);
  rpStamp(rpDisk(one, 'review-code over the change'), M);
  rpPass(rpCommit(one, tp1), 'A10 the later piped call wrote it');
  rpStamp(rpDisk(two, 'review-code and review-security over the change', CP_SEC), M);
  rpRefused(rpCommit(two, tp2), /names review-security, but no run of it/, 'A10 the later review stays open');
});

test('review proof 3.12: a receipt closes the reviews it speaks for', () => {
  const dir = scratchRepo('js');
  const wrote = (command: string) => [cpBash('r', command), cpResult('r', RP_WROTE)];
  const run = (name: string, rows: Array<string | Row>, verified: string) => {
    const tp = writeTranscript(dir, `rp-close-${name.replace(/\W+/g, '-')}`, rows);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${verified}` }));
    rpPass(rpCommit(dir, tp), name);
  };
  const V = `V='review-code and task-verify-plan over the change'\nR="${CP_PATH}"\nnode "$R" commit --verified "$V" --authorized 'commit it' --probe 'npm test' --format 'npm run format - clean' --findings 'none'`;
  run('B1', [cpSkill('a', 'review-code'), thinking('a'), ...wrote(rpCmd())], 'review-code over the change');
  run('B7', [cpSkill('a', 'task-verify-code'), ...wrote(rpCmd())], 'task-verify-code over the change');
  run('B7 mirror', [cpSkill('a', 'review-code'), ...wrote(rpCmd('task-verify-code over the change'))], 'review-code over the change');
  run('B10 no receipt call', [cpSkill('a', 'review-code'), resultRow()], 'review-code over the change');
  run('B10 receipt then result', [cpSkill('a', 'review-code'), ...wrote(rpCmd()), resultRow()], 'review-code over the change');
  run('B10 result then receipt', [cpSkill('a', 'review-code'), resultRow(), ...wrote(rpCmd())], 'review-code over the change');
  run('B11 a typed review', [rpTyped('review-code'), ...wrote(rpCmd())], 'review-code over the change');
  run('B12 the names in a variable', [cpSkill('a', 'review-code'), cpSkill('p', 'task-verify-plan'), ...wrote(V)], 'review-code and task-verify-plan over the change');
  // the fix flow: a first review, a fix, a second review of the fix - the three files in the commit
  const fixFlow = (id: string, first: string, printed: boolean, named: string, withReceipt = true) => {
    const repo = scratchRepo('js');
    spawnSync('git', ['-C', repo, 'add', 'a.js', 'b.js', 'c.js']);
    const now = Date.now();
    const min = (n: number) => new Date(now - n * 60000);
    for (const f of ['b.js', 'c.js']) fs.utimesSync(path.join(repo, f), min(120), min(120));
    fs.utimesSync(path.join(repo, 'a.js'), min(30), min(30));   // the fix, after the first review started
    const sk = (i: string, name: string, ago: number, args?: string) => ({ type: 'assistant', timestamp: min(ago).toISOString(), message: { id: i, content: [{ type: 'tool_use', id: `t${i}`, name: 'Skill', input: { skill: name, ...(args ? { args } : {}) } }] } });
    const tp = writeTranscript(repo, id, [sk('1', first, 60), sk('2', 'review-code', 20, 'a.js'), ...(printed ? [resultRow(min(19))] : []),
      ...(withReceipt ? [cpBash('r', rpCmd(`${named} over the change`)), cpResult('r', RP_WROTE)] : [])]);
    writeReceipt(repo, 'COMMIT-GATE', commitReceipt(headOf(repo), { first: `VERIFIED ${named} over the change` }));
    return rpCommit(repo, tp, {}, 'git commit -m x');
  };
  rpPass(fixFlow('rp-b5', 'review-code', false, 'review-code'), 'B5');
  rpPass(fixFlow('rp-b6', 'review-code', true, 'review-code'), 'B6');
  rpRefused(fixFlow('rp-b6-open', 'review-code', true, 'review-code', false), /b\.js, c\.js are in no review of the code this session ran/, 'B6 with no receipt call');
  rpPass(fixFlow('rp-b18', 'task-verify-code', false, 'task-verify-code'), 'B18');
});

test('review proof 3.12: a receipt closes no review of a kind it does not speak for', () => {
  const dir = scratchRepo();
  const wrote = (command: string) => [cpBash('r', command), cpResult('r', RP_WROTE)];
  const NONE = wrote(rpCmd('the checkpoint over the change'));
  const run = (name: string, rows: Array<string | Row>, verified: string, more: string, refusal?: RegExp) => {
    const tp = writeTranscript(dir, `rp-kind-${name.replace(/\W+/g, '-')}`, rows);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: `VERIFIED ${verified}` }) + more);
    const r = rpCommit(dir, tp);
    if (refusal) rpRefused(r, refusal, name); else rpPass(r, name);
  };
  const rs = [cpSkill('a', 'review-code'), cpSkill('s', 'review-security')];
  run('B2', [cpSkill('a', 'review-code'), cpSkill('p', 'task-verify-plan'), ...wrote(rpCmd())], 'review-code and task-verify-plan over the change', '', /names verify-plan, but no run of it/);
  run('B3 --security', [...rs, ...wrote(rpCmd(undefined, " --security 'auth ok'"))], 'review-code and review-security over the change', CP_SEC);
  run('B3 --security=', [...rs, ...wrote(rpCmd(undefined, ' --security=auth-ok'))], 'review-code and review-security over the change', CP_SEC);
  run('B3 named in --findings', [...rs, ...wrote(rpCmd().replace("--findings 'none'", "--findings 'review-code none; review-security none'"))], 'review-code and review-security over the change', CP_SEC);
  run('B3 not named', [...rs, ...wrote(rpCmd())], 'review-code and review-security over the change', CP_SEC, /names review-security, but no run of it/);
  run('B4 (i)', [cpSkill('a', 'review-code'), ...NONE], 'review-code over the change', '');
  run('B4 (ii)', [cpSkill('a', 'review-code'), resultRow(), cpSkill('p', 'task-verify-plan'), ...NONE], 'review-code and task-verify-plan over the change', '', /names verify-plan, but no run of it/);
  run('B4 (iii)', [cpSkill('a', 'review-code'), resultRow(), cpSkill('s', 'review-security'), ...NONE], 'review-code and review-security over the change', CP_SEC, /names review-security, but no run of it/);
});

const RP_NO_REVIEW = [cpBash('r', rpCmd()), cpResult('r', RP_WROTE)];
test('review proof 3.12: a receipt with no review before it, or after a refused review call, closes nothing', () => {
  const dir = scratchRepo();
  const none = writeTranscript(dir, 'rp-b8', RP_NO_REVIEW);
  const refused = writeTranscript(dir, 'rp-b9', [cpSkill('a', 'review-code'), cpResult('a', 'refused by a hook', true), ...RP_NO_REVIEW]);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code over the change' }));
  rpRefused(rpCommit(dir, none), rpUnproven('review-code'), 'B8 no review in the session');
  rpRefused(rpCommit(dir, refused), rpUnproven('review-code'), 'B9 a refused review call');
});

test('review proof 3.12: a Cursor payload is not judged', () => {
  const dir = scratchRepo();
  const tp = writeTranscript(dir, 'rp-b14', RP_NO_REVIEW);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code over the change' }));
  const r = rpCommit(dir, tp, { cursor_version: '1.7.0' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});

test('review proof 3.12: the consent order keeps the start of a review a receipt followed but did not speak for', () => {
  const dir = scratchRepo();
  // edited after the 09:17 answer and before the 09:25 review: a pick with no edit after it stands (feedback 2026-12-07)
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.utimesSync(path.join(dir, f), new Date('2026-10-10T09:20:00Z'), new Date('2026-10-10T09:20:00Z'));
  const answer = (ts: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Commit the fix now?', options: [{ label: 'Commit (Recommended)' }, { label: 'Hold' }] }], answers: { 'Commit the fix now?': 'Commit (Recommended)' } } });
  const sk = (id: string, name: string, ts: string) => ({ ...cpSkill(id, name), timestamp: ts });
  const tail = [answer('2026-10-10T09:17:02Z'), sk('a', 'review-code', '2026-10-10T09:25:41Z'), cpBash('r', rpCmd()), cpResult('r', RP_WROTE)];
  const cases: Array<[string, Array<string | Row>, boolean]> = [
    ['a plan review before the answer', [sk('p', 'task-verify-plan', '2026-10-10T09:10:00Z')], true],
    ['a security review before the answer', [sk('s', 'review-security', '2026-10-10T09:10:00Z')], true],
    ['a typed plan review before the answer', [rpTyped('task-verify-plan', '2026-10-10T09:10:00Z')], true],
    ['a plan review a running seat holds', [sk('p', 'task-verify-plan', '2026-10-10T09:10:00Z'), rpSeat('2026-10-10T09:11:00Z')], false],
    ['no review before the answer', [], false],
  ];
  const tps = cases.map(([, before], i) => writeTranscript(dir, `rp-b15-${i}`, [...before, ...tail]));
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code over the change', auth: 'answered: Commit (Recommended)' }));
  cases.forEach(([name, , passes], i) => {
    const r = rpCommit(dir, must(tps[i]));
    if (passes) {
      rpPass(r, name);
      assert.doesNotMatch(r.stderr, /answered before any review ran/, name);
    } else rpRefused(r, /was answered before any review ran in this session/, name);
  });
});

test('git timeout: a call cut by its timeout is told from any other git failure', () => {
  const cut = Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' });
  const killed = Object.assign(new Error('Command failed'), { signal: 'SIGTERM', status: null });
  const failed = Object.assign(new Error('Command failed'), { signal: null, status: 128 });
  assert.equal(gitTimedOut(cut), true);
  assert.equal(gitTimedOut(killed), true);
  assert.equal(gitTimedOut(failed), false, 'not a repo, or a bad ref: git answered');
  assert.equal(gitTimedOut('ETIMEDOUT'), false, 'no Error, no verdict');
});

// A slow machine (gate 2026-12-08: a Windows VM under load) cut the commit set's `git diff`, and the guard let the commit
// through unread. The stub git sleeps past the guard's timeout on `diff` alone; Windows cannot run it, since execFileSync
// finds git.exe and never a script.
// Review of 3.23.1: an output past maxBuffer (ENOBUFS) is killed with a signal too, but a retry overflows again - no timeout.
test('git timeout: an output overflow is no timeout', () => {
  assert.equal(gitTimedOut(Object.assign(new Error('spawnSync git ENOBUFS'), { code: 'ENOBUFS', signal: 'SIGTERM', status: null })), false);
});

test('git timeout: a commit whose git diff outlasts the timeout is refused with a retry, never let through', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const dir = scratchRepo();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-git-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = diff ] && sleep 16; done\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const r = gateWith(dir, 'git commit -am x', {}, { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /git reads ran past their 8s budget/);
  assert.match(r.stderr, /Run the same commit again/);
});

// The gate's git reads share one budget from the process start, so a slow machine meets the retry refusal before the host's
// own timeout drops the verdict. A stub git sleeps 2 s on every call, so the unbudgeted run is far past the bound; Windows cannot run it as git.
const slowGitBin = (seconds: number) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-git-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nsleep ${seconds}\nexec '${real}' "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
};

test('git budget: a commit on a slow git is refused with a retry inside the budget, by the dispatcher route', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const dir = scratchRepo();
  const env = slowGitBin(2);
  const at = Date.now();
  const r = runIn('shell-guards.js', { tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, transcript_path: REVIEWED, cwd: dir }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env }, cwd: dir,
  });
  const ms = Date.now() - at;
  assert.ok(ms <= GIT_BUDGET_MS + 1500, `the dispatcher took ${ms} ms, past the ${GIT_BUDGET_MS} ms budget`);
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Run the same commit again/);
});

// A preload that holds the process for `ms` before its entry runs: the boot time a loaded machine spends before the gate starts.
const bootDelay = (ms: number) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'boot-delay-')), 'delay.cjs');
  fs.writeFileSync(file, `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms});\n`);
  return { NODE_OPTIONS: `--require ${file}` };
};

test('git budget: the dispatcher\'s boot does not eat the gate\'s budget, the gate counts from its own start', { skip: process.platform === 'win32' && 'a POSIX preload path' }, () => {
  const dir = scratchRepo();
  // the dispatcher is held past the whole budget before it starts; counted from the process start the gate would have no time left
  const r = runIn('shell-guards.js', { tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, transcript_path: REVIEWED, cwd: dir }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...bootDelay(GIT_BUDGET_MS + 1000) }, cwd: dir,
  });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /without the pre-commit gate receipt/, 'the gate read git and judged the commit');
  assert.doesNotMatch(r.stderr, /Run the same commit again/, 'no timeout refusal from a budget spent before the gate began');
});

test('git budget: the gate as its own process (the MCP row) counts from the process start', { skip: process.platform === 'win32' && 'a POSIX preload path' }, () => {
  const dir = scratchRepo();
  spawnSync('git', ['-C', dir, 'add', '-A'], { encoding: 'utf8' });
  const r = runIn('guard-ungated-commit.js', { tool_name: 'mcp__git__git_commit', tool_input: { repo_path: dir, message: 'x' }, transcript_path: REVIEWED }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...bootDelay(GIT_BUDGET_MS + 1000) }, cwd: dir,
  });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Run the same commit again/, 'a boot that spent the budget is the retry refusal');
});

test('git budget: an MCP git_commit on a slow git is refused with a retry inside the budget', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const dir = scratchRepo();
  spawnSync('git', ['-C', dir, 'add', '-A'], { encoding: 'utf8' });
  const env = slowGitBin(2);
  const at = Date.now();
  const r = runIn('guard-ungated-commit.js', { tool_name: 'mcp__git__git_commit', tool_input: { repo_path: dir, message: 'x' }, transcript_path: REVIEWED }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env }, cwd: dir,
  });
  const ms = Date.now() - at;
  assert.ok(ms <= GIT_BUDGET_MS + 1500, `the MCP route took ${ms} ms, past the ${GIT_BUDGET_MS} ms budget`);
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Run the same commit again/);
});

// A git call cut off at once: the stub kills itself on the call whose arguments carry `<flag>` in that order, so the guard sees a signal and no status (a timeout)
// with the budget still unspent - a later git call answers, and only a read that rethrows the cut decides the verdict.
const killedCallGitBin = (flag: string) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'killed-git-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ${flag} "*) kill -9 $$;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
};
// A git call that outlasts what is left of the budget is a timeout, and a read that swallowed it let the commit through: a
// stub git sleeps only on the call that carries `<flag>`, so the budget is spent at that phase and no other.
const slowCallGitBin = (flag: string) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-git-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ${flag} "*) exec sleep 12;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
};

test('git budget: a timeout reading the staged version refuses the commit, never passes the reviewed tree text', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const dir = scratchRepo('js');
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const a = path.join(dir, 'a.js');
  const reviewed = fs.readFileSync(a, 'utf8');
  const early = writeTranscript(dir, 'bt-early', [{ type: 'assistant', timestamp: ago(60).toISOString(), message: { content: [{ type: 'tool_use', id: 'r0', name: 'Skill', input: { skill: 'review-code' } }] } },
    resultRow(ago(59))]);
  runIn('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: 'sess-bt', cwd: dir, tool_name: 'Skill', tool_use_id: 'r0', tool_input: { skill: 'review-code' } }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  fs.writeFileSync(a, `${reviewed}\nline 40 unreviewed`); git('add', 'a.js');
  fs.writeFileSync(a, reviewed); fs.utimesSync(a, ago(10), ago(10));
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const gate = (env: Env = {}) => gateWith(dir, 'git commit -m x', { transcript_path: early, session_id: 'sess-bt' }, env);
  assert.match(gate().stderr, /a\.js changed after the last review of the code covering it started/, 'with git answering, the staged version no review saw is refused');
  // the index is listed once (`diff --cached --name-only --no-renames -z`), where it was asked per file before W1.2
  const r = gate(slowCallGitBin('--name-only --no-renames'));
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Run the same commit again/, 'the budget spent on the index read is the retry refusal');
});

test('git budget: a timeout reading the trivial ledger refuses the commit, never drops the earlier commits\' churn', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const start = headOf(dir);
  // an earlier commit of the session changed 30 lines of a.txt; the ledger holds its row beside the pinned start
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  git('add', 'a.txt'); git('commit', '-qm', 'earlier');
  const ledger = path.join(dir, '.alfred', 'state', 'sessions', 'trivial-sess-lg');
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.writeFileSync(ledger, `${JSON.stringify({ start })}\n${JSON.stringify({ head: start, files: { 'a.txt': 40 }, at: new Date().toISOString() })}\n`);
  fs.writeFileSync(path.join(dir, 'b.txt'), 'seed\nsecond\n'); git('add', 'b.txt');
  const gate = (env: Env = {}) => gateWith(dir, 'git commit -m x', { session_id: 'sess-lg' }, env);
  const bar = gate();
  assert.equal(bar.status, 2, 'with git answering, the earlier 40 lines and this one pass the trivial bar together');
  assert.match(bar.stderr, /without the pre-commit gate receipt/, 'the bar\'s own refusal fired, not a retry');
  assert.doesNotMatch(bar.stderr, /Run the same commit again/);
  const r = gate(slowCallGitBin('--name-only'));
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Run the same commit again/, 'the budget spent on the ledger read is the retry refusal');
});

// batchProblem counts this commit's own files against the batch's spec: a timeout reading that set dropped them, so the batch
// read as the earlier commits alone and a commit over the reviewed set passed (final review of the session-analysis branch).
test('git budget: a timeout counting this commit against a batch receipt refuses the commit, never counts the earlier commits alone', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const reviewed = headOf(dir);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(reviewed, { first: 'VERIFIED the checkpoint', spec: 'spec: 2 files' }));
  const gate = path.join(dir, '.alfred', 'docs', 'flow', 'COMMIT-GATE');
  const writtenAt = fs.statSync(gate).mtime;
  git('add', 'a.txt', 'b.txt'); git('commit', '-qm', 'one');
  fs.utimesSync(gate, writtenAt, writtenAt);
  // commit 2 takes c.txt: with the earlier two that is 3 files against a 2-file spec
  git('add', 'c.txt');
  const answering = gateFull(dir, 'git commit -m two');
  assert.equal(answering.status, 2, 'with git answering, the batch takes in 3 files against a 2-file spec');
  assert.match(answering.stderr, /more than the 2 its spec: covered/);
  const r = gateWith(dir, 'git commit -m two', {}, killedCallGitBin('diff --cached --numstat -z'));
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Run the same commit again/, 'a cut on this commit\'s own set is the retry refusal');
  assert.doesNotMatch(r.stderr, /more than the 2 its spec: covered/, 'no count made of the earlier commits alone');
});

test('git budget: a timeout in the push gate\'s receipt read refuses the push with the push retry text', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), forty()); git('add', '-A'); git('commit', '-qm', 'b');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: 'scope: workspace' }));
  assert.equal(gateIn(dir, 'git push'), 0, 'with git answering, the receipt holds and the push passes');
  const r = gateFull(dir, 'git push', slowCallGitBin('--name-only'));
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /git push - the guard's git reads ran past their 8s budget/);
  assert.match(r.stderr, /Run the same command again/);
  assert.doesNotMatch(r.stderr, /same commit/, 'the push refusal does not name a commit');
});

test('git budget: a timeout in the push gate\'s receipt read names a forge merge, never a push', { skip: process.platform === 'win32' && 'a POSIX stub git' }, () => {
  const { dir, git } = pushRepo();
  fs.writeFileSync(path.join(dir, 'b.txt'), forty()); git('add', '-A'); git('commit', '-qm', 'b');
  writeReceipt(dir, 'PUSH-GATE', pushReceipt(headOf(dir), { scope: 'scope: workspace' }));
  assert.equal(gateIn(dir, 'gh pr merge 7 --squash'), 0, 'with git answering, the receipt holds and the merge passes');
  const r = gateFull(dir, 'gh pr merge 7 --squash', slowCallGitBin('--name-only'));
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /Blocked: merge - the guard's git reads ran past their 8s budget/);
  assert.doesNotMatch(r.stderr, /git push/, 'a forge merge is not called a push');
  assert.doesNotMatch(r.stderr, /same commit/);
});

test('review not counted: the list stops at three reviews, then counts the rest', () => {
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const rows: Row[] = [];
  for (let i = 0; i < 5; i++) {
    rows.push({ type: 'assistant', timestamp: ago(50 - i * 5).toISOString(), message: { content: [{ type: 'tool_use', id: `m${i}`, name: 'Skill', input: { skill: 'review-code', args: `word${i}` } }] } });
    rows.push(resultRow(ago(49 - i * 5)));
  }
  const tp = writeTranscript(dir, 'nc-many', rows);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.equal((r.stderr.match(/the review at \d\d:\d\d was pointed at/g) || []).length, 3, 'three reviews are named');
  assert.match(r.stderr, /and 2 more/);
});

// The refusal names why a LATER review did not count, since the model reads only the older time and runs the same review again.
test('review not counted: a later review pointed at free text names no path, and says so', () => {
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const call = (id: string, n: number, args?: string) => ({ type: 'assistant', timestamp: ago(n).toISOString(), message: { content: [{ type: 'tool_use', id, name: 'Skill',
    input: args === undefined ? { skill: 'review-code' } : { skill: 'review-code', args } }] } });
  const tp = writeTranscript(dir, 'nc-free', [call('c1', 30), resultRow(ago(29)), call('c2', 10, 'the staged changes'), resultRow(ago(9))]);
  for (const f of ['a.js', 'b.js', 'c.js']) fs.utimesSync(path.join(dir, f), ago(120), ago(120));
  fs.utimesSync(path.join(dir, 'a.js'), ago(20), ago(20));
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /a\.js changed after the last review of the code covering it started/);
  assert.match(r.stderr, /pointed at .* names no path/);
  assert.match(r.stderr, /the staged changes/);
});

test('review not counted: a later review that ends in prose with no Findings line says so', () => {
  const dir = scratchRepo('js');
  const ago = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const call = (id: string, n: number) => ({ type: 'assistant', timestamp: ago(n).toISOString(), message: { content: [{ type: 'tool_use', id, name: 'Skill', input: { skill: 'review-code' } }] } });
  const tp = writeTranscript(dir, 'nc-prose', [call('c1', 30), resultRow(ago(29)), call('c2', 10), resultRow(ago(9), 'No findings.')]);
  for (const f of ['a.js', 'b.js', 'c.js']) fs.utimesSync(path.join(dir, f), ago(120), ago(120));
  fs.utimesSync(path.join(dir, 'a.js'), ago(20), ago(20));
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline' }));
  const r = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(r.status, 2, r.stderr.slice(0, 300));
  assert.match(r.stderr, /a\.js changed after the last review of the code covering it started/);
  assert.match(r.stderr, /no `Findings:` line/);
});

test('review proof 3.12: the WAIVED hint names no plan review', () => {
  const dir = scratchRepo();
  const quote = 'I allow you to ' + 'commit, push';
  const tp = writeTranscript(dir, 'rp-b16', [cpSkill('p', 'task-verify-plan'), thinking('p')]);
  writeReceipt(dir, 'COMMIT-GATE', `WAIVED - "${quote}"\n`);
  const r = rpCommit(dir, tp);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /waives nothing/);
  assert.doesNotMatch(r.stderr, /ran in this session but no result line reached/);
});

test('review proof 3.12: the block row of a review-proof refusal carries its branch', () => {
  const named = scratchRepo('js');
  const tpNamed = writeTranscript(named, 'rp-b17-named', RP_NO_REVIEW);
  writeReceipt(named, 'COMMIT-GATE', commitReceipt(headOf(named), { first: 'VERIFIED review-code over the change' }));
  rpRefused(rpCommit(named, tpNamed, { session_id: 'rp-b17-named' }), rpUnproven('review-code'), 'B17 unproven');
  assert.deepEqual(rpBlockDetail(named, 'rp-b17-named'), { branch: 'review-unproven' });
  const stale = scratchRepo('js');
  const now = Date.now();
  const min = (n: number) => new Date(now - n * 60000);
  const tpStale = writeTranscript(stale, 'rp-b17-stale', [{ ...cpSkill('a', 'review-code'), timestamp: min(60).toISOString() }, resultRow(min(59))]);
  writeReceipt(stale, 'COMMIT-GATE', commitReceipt(headOf(stale), { first: 'VERIFIED review-code over the change' }));
  fs.utimesSync(path.join(stale, 'a.js'), min(10), min(10));
  const r = rpCommit(stale, tpStale, { session_id: 'rp-b17-stale' });
  rpRefused(r, /a\.js changed after the last review/, 'B17 stale');
  assert.deepEqual(rpBlockDetail(stale, 'rp-b17-stale'), { branch: 'review-stale' });
  fs.rmSync(path.join(stale, '.alfred', 'docs', 'flow', 'COMMIT-GATE'));
  rpRefused(rpCommit(stale, tpStale, { session_id: 'rp-b17-none' }), /without the pre-commit gate receipt/, 'B17 no receipt');
  assert.equal(rpBlockDetail(stale, 'rp-b17-none'), undefined);
});

// A4 (session audit 2026-11-27): a compact start lifts only the docs and preferences read holds. The commit gate is a hold that
// protects: it still asks after the compact start, and a receipt still passes it.
test('A4: a compact start of the docs and preferences hooks leaves the commit gate asking', () => {
  const dir = scratchRepo();
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  assert.equal(gateWith(dir, 'git commit -am x').status, 2, 'no receipt: refused before the compact start');
  for (const hook of ['docs-session.js', 'preferences-session.js']) {
    const r = runIn(hook, { hook_event_name: 'SessionStart', session_id: 'a4-commit-gate', source: 'compact', cwd: dir }, { env, cwd: dir });
    assert.equal(r.status, 0, r.stderr.slice(0, 400));
  }
  assert.equal(gateWith(dir, 'git commit -am x').status, 2, 'no receipt: refused after the compact start too');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the change' }));
  assert.equal(gateWith(dir, 'git commit -am x').status, 0, 'a receipt still passes it');
});

// B7 (session audit 2026-11-27, T08): a command substitution that only reads git is no publish. `P=($(git diff --name-only));
// git add -- "${P[@]}" && git commit` was asked about as a publish, and the reason quoted a slice of the command.
test('B7: a git read in a command substitution is no publish, and one that pushes still is', () => {
  const dir = scratchRepo();
  const reads = [
    'P=($(git diff --name-only)); git add -- "${P[@]}" && git commit -m x',
    'P=($(git ls-files --modified)); git add -- "${P[@]}" && git commit -m x',
    'P=($(git status --porcelain)); git add -- "${P[@]}" && git commit -m x',
    'S=$(git log -1 --format=%s); git add -- a.txt && git commit -m "$S"',
    'B=$(git branch --show-current); git add -- a.txt && git commit -m "on $B"',
  ];
  for (const command of reads) {
    const r = gateFull(dir, command);
    assert.match(r.stderr, /without the pre-commit gate receipt/, `${command}: the commit half still asks`);
    assert.doesNotMatch(r.stderr, /publish gate/, `${command}: no publish gate`);
  }
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the change' }));
  for (const command of reads) assert.equal(gateWith(dir, command).status, 0, `${command}: a commit receipt opens it`);
  const gone = scratchRepo();
  const pushes = [
    'P=($(git push origin main)); git commit -m x',
    'P=($(git log -1; git push)); git commit -m x',
    'P=($(git diff --name-only | xargs git push)); git commit -m x',
    'P=($(git status > out.txt)); git commit -m x',
  ];
  for (const command of pushes) {
    const r = gateWith(gone, command);
    assert.match(r.stderr, /publish gate receipt/, `${command}: still a publish`);
  }
});

test('B7: a block reason names the verb that made the act a publish, never a slice of the command', () => {
  const dir = scratchRepo();
  const hidden = gateFull(dir, 'P=($(git push --force-with-lease origin acme-feature)); git commit -m x');
  assert.match(hidden.stderr, /^Blocked: a git call that may push without the publish gate receipt/m, 'a push the reader never opened');
  assert.doesNotMatch(hidden.stderr, /acme-feature|force-with-lease|\$\(/, 'no slice of the command');
  // the push check reads the pushed range first, so the branch exists (a source that resolves to nothing is 'git cannot read the pushed range')
  spawnSync('git', ['-C', dir, 'branch', 'acme-feature'], { encoding: 'utf8' });
  const plain = gateFull(dir, 'git push origin acme-feature');
  assert.match(plain.stderr, /^Blocked: git push without the publish gate receipt/m);
  assert.doesNotMatch(plain.stderr, /acme-feature/);
});

// B15 (session audit 2026-11-27, S10): an edit to prose files only after the review keeps the review and the receipt. A code
// or test file still voids both.
test('B15: a prose edit after the review keeps the receipt, and a code edit voids it', () => {
  const { dir, git, write } = scanRepo({ 'README.md': nLines(40, 'readme'), 'x.js': nLines(40, 'const x ='), 'notes.txt': nLines(40, 'note') });
  fs.mkdirSync(path.join(dir, 'docs'));
  write('docs/guide.md', nLines(40, 'guide'));
  git('add', '-A'); git('commit', '-qm', 'docs');
  const now = Date.now();
  const min = (n: number) => new Date(now - n * 60 * 1000);
  const touch = (rel: string, ago: number) => fs.utimesSync(path.join(dir, rel), min(ago), min(ago));
  const skill = [{ type: 'assistant', timestamp: min(60).toISOString(), message: { content: [{ type: 'tool_use', id: 'b15review', name: 'Skill', input: { skill: 'review-code' } }] } }, resultRow(min(59))];
  const tp = writeTranscript(dir, 'b15', skill);
  for (const rel of ['README.md', 'docs/guide.md', 'x.js', 'notes.txt']) write(rel, `${fs.readFileSync(path.join(dir, rel), 'utf8')}edited\n`);
  touch('x.js', 120);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline', spec: 'spec: 4 files' }));
  for (const rel of ['README.md', 'docs/guide.md', 'notes.txt']) touch(rel, 10);
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: tp }).status, 0, 'prose edits after the review');
  touch('x.js', 10);
  const stale = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(stale.status, 2, 'a code edit after the review');
  assert.match(stale.stderr, /x\.js changed after the last review of the code covering it started/);
  assert.doesNotMatch(stale.stderr, /README\.md|guide\.md|notes\.txt/, 'the prose files are not named');
  git('checkout', '-q', '--', '.');
});

test('B15: a prose file edited after the receipt was written keeps the receipt, and a code file voids it', () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# changes\n');
  fs.writeFileSync(path.join(dir, 'lib.js'), 'const lib = 1;\n');
  git('add', 'CHANGELOG.md', 'lib.js');
  git('commit', '-qm', 'changelog and lib');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint' }));
  const later = new Date(Date.now() + 60 * 1000);
  const edit = (name: string, body: string) => { fs.writeFileSync(path.join(dir, name), body); fs.utimesSync(path.join(dir, name), later, later); };
  edit('CHANGELOG.md', '# changes\n- a fix\n');
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'a CHANGELOG.md edit after the receipt');
  for (const name of ['spec.mdx', 'notes.rst', 'guide.adoc', 'todo.txt']) edit(name, 'x\n');
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'every extension of the prose list');
  edit('lib.js', 'const lib = 2;\n');
  const r = gateFull(dir, 'git commit -am x');
  assert.equal(r.status, 2, 'a .js file is code: the list of prose extensions is closed');
  assert.match(r.stderr, /lib\.js changed after this receipt was written/);
  assert.doesNotMatch(r.stderr, /CHANGELOG|spec\.mdx/, 'the prose files are not named');
});

// B20 (session audit 2026-11-27, S09): a publish verb in text the user pasted counts as the user's word, the same as typed
// text; a verb inside a hold does not. NOT REPRODUCED: the check reads the quote's words only, so the pasted row already passes.
test('B20: a pasted table row carrying a publish verb is the user\'s word for the push; a hold is not', () => {
  const p = pushRepo();
  fs.writeFileSync(path.join(p.dir, 'a.txt'), 'seed\nmore\n');
  p.git('commit', '-qam', 'ahead');
  const head = headOf(p.dir);
  const pasted = '| 4 | Publish ffc69a8 |';
  const tp = writeTranscript(p.dir, 'b20', [{ type: 'user', message: { role: 'user', content: `finish with this:\n| # | Step |\n${pasted}\n` } }]);
  const pushWith = (quote: string) => {
    writeReceipt(p.dir, 'PUSH-GATE', pushReceipt(head, { auth: `authorized: "${quote}"` }));
    return gateWith(p.dir, 'git push', { transcript_path: tp });
  };
  assert.equal(pushWith(pasted).status, 0, 'the pasted row');
  assert.equal(pushWith('Publish ffc69a8').status, 0, 'its step alone');
  for (const hold of ['| 4 | Publish ffc69a8 | waits for your word |', 'Push ffc69a8 waits for your go', 'the publish waits for your word', 'do not publish ffc69a8 yet']) {
    const r = pushWith(hold);
    assert.equal(r.status, 2, `a hold: ${hold}`);
    assert.match(r.stderr, /carries no publish verb left standing/, hold);
  }
});

// B15 round 2: the row's other names - a CHANGELOG file with no extension or a prose one, and a file under docs/ - are prose; a build or
// dependency list that only looks like text (requirements*.txt, constraints*.txt, CMakeLists.txt), a code file under docs/ (a page in
// html, css, vue or sql included) and a script that is named for a changelog (scripts/changelog.js) are not.
test('B15: CHANGELOG files and docs/ files keep the receipt, and code under docs/ or a dependency list voids it', () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const later = new Date(Date.now() + 60 * 1000);
  const names = ['CHANGELOG', 'CHANGELOG.md', 'CHANGELOG-2', 'CHANGELOG.rst', 'docs/guide/setup.png.md', 'docs/gen.js', 'docs/conf.yml',
    'scripts/changelog.js', 'docs/app.vue', 'docs/index.html', 'docs/site.css', 'docs/query.sql',
    'requirements.txt', 'requirements-dev.txt', 'constraints.txt', 'CMakeLists.txt', 'lib/CMakeLists.txt'];
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), 'seed\n');
  }
  git('add', '-A'); git('commit', '-qm', 'seed files');
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', spec: 'spec: 20 files' }));
  const edit = (name: string) => { fs.writeFileSync(path.join(dir, name), 'edited\n'); fs.utimesSync(path.join(dir, name), later, later); };
  const back = (name: string) => { fs.writeFileSync(path.join(dir, name), 'seed\n'); fs.utimesSync(path.join(dir, name), new Date(Date.now() - 60 * 1000), new Date(Date.now() - 60 * 1000)); };
  for (const name of ['CHANGELOG', 'CHANGELOG.md', 'CHANGELOG-2', 'CHANGELOG.rst', 'docs/guide/setup.png.md']) edit(name);
  assert.equal(gateIn(dir, 'git commit -am x'), 0, 'a CHANGELOG file with no extension or a prose one, and a docs/ page, are prose');
  for (const name of ['docs/gen.js', 'docs/conf.yml', 'scripts/changelog.js', 'docs/app.vue', 'docs/index.html', 'docs/site.css', 'docs/query.sql', 'requirements.txt', 'requirements-dev.txt', 'constraints.txt', 'CMakeLists.txt', 'lib/CMakeLists.txt']) {
    edit(name);
    const r = gateFull(dir, 'git commit -am x');
    assert.equal(r.status, 2, `${name} is code`);
    assert.match(r.stderr, new RegExp(`${name.replace(/[.\/]/g, '\\$&')} changed after this receipt was written`), name);
    back(name);
  }
});

test('B15: a code-shaped .txt file edited after the review voids it, and a docs/ page does not', () => {
  const { dir, write } = scanRepo({ 'requirements.txt': nLines(40, 'pkg'), 'x.js': nLines(40, 'const x =') });
  fs.mkdirSync(path.join(dir, 'docs'));
  write('docs/index.rst', nLines(40, 'text'));
  spawnSync('git', ['-C', dir, 'add', '-A'], { encoding: 'utf8' });
  spawnSync('git', ['-C', dir, 'commit', '-qm', 'docs'], { encoding: 'utf8' });
  const min = (n: number) => new Date(Date.now() - n * 60 * 1000);
  const touch = (rel: string, ago: number) => fs.utimesSync(path.join(dir, rel), min(ago), min(ago));
  const tp = writeTranscript(dir, 'b15r2', [{ type: 'assistant', timestamp: min(60).toISOString(), message: { content: [{ type: 'tool_use', id: 'b15r2review', name: 'Skill', input: { skill: 'review-code' } }] } }, resultRow(min(59))]);
  for (const rel of ['requirements.txt', 'x.js', 'docs/index.rst']) write(rel, `${fs.readFileSync(path.join(dir, rel), 'utf8')}edited\n`);
  touch('x.js', 120); touch('requirements.txt', 120);
  writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED review-code inline', spec: 'spec: 3 files' }));
  touch('docs/index.rst', 10);
  assert.equal(gateWith(dir, 'git commit -am x', { transcript_path: tp }).status, 0, 'a docs/ page edited after the review');
  touch('requirements.txt', 10);
  const stale = gateWith(dir, 'git commit -am x', { transcript_path: tp });
  assert.equal(stale.status, 2, 'requirements.txt is a dependency change');
  assert.match(stale.stderr, /requirements\.txt changed after the last review of the code covering it started/);
  assert.doesNotMatch(stale.stderr, /index\.rst/);
});

// B7 round 2: the backtick form and a git read naming another checkout, both ways.
test('B7: a backtick git read is no publish, and a push to another checkout inside a substitution still is', () => {
  const dir = scratchRepo();
  const read = gateFull(dir, 'P=(`git diff --name-only`); git add -- "${P[@]}" && git commit -m x');
  assert.match(read.stderr, /without the pre-commit gate receipt/, 'the commit half asks');
  assert.doesNotMatch(read.stderr, /publish gate/, 'a backtick read is no publish');
  const dashC = gateFull(dir, 'P=($(git -C ../acme-app push)); git commit -m x');
  assert.match(dashC.stderr, /publish gate receipt/, '$(git -C ../x push) still publishes');
  const tick = gateFull(dir, 'P=(`git push origin main`); git commit -m x');
  assert.match(tick.stderr, /publish gate receipt/, 'a backtick push still publishes');
  assert.doesNotMatch(dashC.stderr + tick.stderr, /acme-app|origin main/, 'the verb only');
});

// Hooks audit 2026-11-29 B10-RG1: a git server's commit tool commits the index of the repo it names, so it is judged as a
// plain `git commit` run there - it passed with nothing judged while the shell's commit asked.
test('B10-RG1: a git server\'s git_commit is judged as a git commit in the repo it names', () => {
  const dir = scratchRepo();
  const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('add', '-A');
  const mcp = (tool: string, input: Payload) => runIn('guard-ungated-commit.js', { tool_name: tool, tool_input: input, transcript_path: REVIEWED }, {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, cwd: dir,
  });
  const staged = mcp('mcp__git__git_commit', { repo_path: dir, message: 'x' });
  assert.equal(staged.status, 2, 'three 40-line files staged and no receipt');
  assert.match(staged.stderr, /without the pre-commit gate receipt/);
  assert.equal(mcp('mcp__git__git_commit', { repoPath: dir, message: 'x' }).status, 2, 'the camelCase key names the repo too');
  assert.equal(mcp('mcp__git__git_add', { repo_path: dir, files: ['a.txt'] }).status, 0, 'an add commits nothing');
  git('reset', '-q', '--hard');
  fs.writeFileSync(path.join(dir, 'a.txt'), '<<<<<<< HEAD\n');
  git('add', '-A');
  const marker = mcp('mcp__git__git_commit', { repo_path: dir, message: 'x' });
  assert.equal(marker.status, 2, 'a one-line commit the user asked for still gets the staged scan');
  assert.match(marker.stderr, /the commit adds what must never land/);
  git('reset', '-q', '--hard');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed two\n');
  git('add', '-A');
  assert.equal(mcp('mcp__git__git_commit', { repo_path: dir, message: 'x' }).status, 0, 'a one-line commit the user asked for passes');
});

// Review T7-T8 I5: a no the person picked after the words was read for an `answered:` pick alone, so older typed words still opened the commit.
test('a no the person picks after the quoted words holds against authorized:, until a newer yes', () => {
  const dir = scratchRepo();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.utimesSync(path.join(dir, f), new Date('2026-10-10T08:00:00Z'), new Date('2026-10-10T08:00:00Z'));
  const typed = (ts: string, text: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: text } });
  const review = { type: 'assistant', timestamp: '2026-10-10T09:10:00Z', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  const pick = (ts: string, question: string, label: string, source?: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] },
    ...userPick(source), toolUseResult: { answers: { [question]: label } } });
  // The receipt is written after its transcript: one older than the session is treated as absent.
  const run = (name: string, ...later: Row[]) => {
    const tp = writeTranscript(dir, name, [typed('2026-10-10T09:00:00Z', 'commit after each type'), review, resultRow('2026-10-10T09:12:00Z'), ...later]);
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', auth: 'authorized: "commit after each type"' }));
    return gateWith(dir, 'git commit -am x', { transcript_path: tp });
  };
  const asked = 'Commit each finished type locally?';
  const plain = run('none');
  assert.equal(plain.status, 0, `the typed words stand: ${plain.stderr}`);
  for (const [i, label] of ['Leave everything uncommitted', 'Hold', 'No', 'Do not commit', 'Not now'].entries()) {
    const r = run(`no-${i}`, pick('2026-10-10T09:20:00Z', asked, label));
    assert.equal(r.status, 2, label);
    assert.match(r.stderr, /was taken back by a newer answer of the user/, label);
  }
  const no = pick('2026-10-10T09:20:00Z', asked, 'Leave everything uncommitted');
  assert.equal(run('yes-picked', no, pick('2026-10-10T09:30:00Z', '1 file changed, uncommitted. Commit?', 'Commit now')).status, 0, 'a later picked yes opens it');
  assert.equal(run('yes-typed', no, typed('2026-10-10T09:30:00Z', 'commit it')).status, 0, 'a later typed yes opens it');
  assert.equal(run('words-again', no, typed('2026-10-10T09:30:00Z', 'commit after each type')).status, 0, 'the words typed again after the no');
  assert.equal(run('other-ask', pick('2026-10-10T09:20:00Z', 'Tear the containers down?', 'No')).status, 0, 'a no on a question that names no commit');
  assert.equal(run('by-hook', pick('2026-10-10T09:20:00Z', asked, 'Leave everything uncommitted', 'hook')).status, 0, 'a hook\'s answer is nobody\'s no');
});

// Round 2 of the review (R2, R3, R9, R10, R11): which picked no takes a typed commit back.
function noAfterWords() {
  const dir = scratchRepo();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.utimesSync(path.join(dir, f), new Date('2026-10-10T08:00:00Z'), new Date('2026-10-10T08:00:00Z'));
  const typed = (ts: string, text: string) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: text } });
  const review = { type: 'assistant', timestamp: '2026-10-10T09:10:00Z', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'task-verify-code' } }] } };
  const pick = (ts: string, question: string, label: string, source: string | null = 'user_temporary') => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Your questions have been answered' }] },
    ...userPick(source), toolUseResult: { answers: { [question]: label } } });
  const run = (name: string, later: Row[], quote = 'commit after each type', words = quote) => {
    const tp = writeTranscript(dir, name, [typed('2026-10-10T09:00:00Z', words), review, resultRow('2026-10-10T09:12:00Z'), ...later], { quotesTyped: false });
    writeReceipt(dir, 'COMMIT-GATE', commitReceipt(headOf(dir), { first: 'VERIFIED the checkpoint', auth: `authorized: "${quote}"` }));
    return gateWith(dir, 'git commit -am x', { transcript_path: tp });
  };
  return { typed, pick, run };
}
const askedIn = (skill: string, label: RegExp): string[] => askBlocks(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', skill, 'SKILL.md'), 'utf8'))
  .filter((b) => b.options.some((o) => label.test(o.label))).map((b) => b.question.replace(/<[^>]*>/g, '7'));

test('a no picked on the close ask of the loop holds against authorized:', () => {
  const { pick, run } = noAfterWords();
  const [close = ''] = askedIn('loop-quality', /^Hold - review the diff first$/);
  assert.match(close, /Commit\?$/);
  assert.equal(run('close-hold', [pick('2026-10-10T09:20:00Z', close, 'Hold - review the diff first')]).status, 2, close);
});
test('a no to a push, or to a question that only mentions a commit, takes no commit words back', () => {
  const { pick, run } = noAfterWords();
  const pushes = [...askedIn('habits-commit-checkpoint', /^Hold - push later/), ...askedIn('task-solve', /^Hold - push later/)];
  assert.equal(pushes.length, 4, pushes.join('\n'));
  const side = ['Put the ticket id in the commit message?', 'Run the full suite before I commit?', 'Stash the other files before the commit?', 'Install commitlint?', 'Rework the landing page too?'];
  for (const [i, question] of [...pushes, ...side].entries()) {
    const r = run(`side-${i}`, [pick('2026-10-10T09:20:00Z', question, i < pushes.length ? 'Hold - push later' : 'No')]);
    assert.equal(r.status, 0, `${question}\n${r.stderr}`);
  }
});
test('every picked no but a hook\'s counts, and only a message that asks renews the words', () => {
  const { typed, pick, run } = noAfterWords();
  const asked = 'Commit each finished type locally?';
  assert.equal(run('no-source', [pick('2026-10-10T09:20:00Z', asked, 'Leave everything uncommitted', null)]).status, 2, 'an older client names no source');
  const no = pick('2026-10-10T09:20:00Z', asked, 'Do not commit');
  assert.equal(run('show', [no, typed('2026-10-10T09:30:00Z', 'show me the last commit')], 'commit', 'code commit').status, 2);
  assert.equal(run('again', [no, typed('2026-10-10T09:30:00Z', 'commit it')], 'commit', 'code commit').status, 0);
});
// The check costs nothing where no picked no is in the transcript. Where one is, it reads turns newest first and no further than a
// fixed number of characters, so turns that name the act and ask for nothing cost a bounded amount.
test('300 long turns cost the gate little more for the check of a picked no', () => {
  const { typed, pick, run } = noAfterWords();
  const turns = Array.from({ length: 300 }, (_, i) => typed(`2026-10-10T10:${String(i % 60).padStart(2, '0')}:00Z`, 'why did the last commit round it wrong? '.repeat(600).slice(0, 20000)));
  const no = pick('2026-10-10T09:20:00Z', 'Commit each finished type locally?', 'No');
  const spent = (name: string, rows: Row[], status: number) => Math.min(...[0, 1, 2].map((k) => hookCpuMs(() => assert.equal(run(`${name}-${k}`, rows).status, status, name))));
  const without = spent('long-none', turns, 0);
  const held = spent('long-no', [no, ...turns], 2);
  assert.ok(held <= without * 1.3, `${held} ms against ${without} ms`);
  assert.equal(run('long-yes', [no, ...turns, typed('2026-10-10T11:30:00Z', 'commit it')]).status, 0, 'the newest turn is read first');
});
