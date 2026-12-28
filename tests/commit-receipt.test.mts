// habits-commit-checkpoint's receipt helper (hooks review 2026-10-16): every receipt it writes is fed to the REAL
// guard-ungated-commit hook, so a helper that drifts from the guard's own file set or field rules fails here.
import test from 'node:test';
import { isolateHookSuite, reviewedTranscript, legacyBlock, userPick } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// No inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();

const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-receipt-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
// the session ran a review: the guard refuses a VERIFIED receipt with none since 2026-10-22
// and the user typed each quote the receipts below carry: an authorized: quote counts only as the user's own words (C3)
const typed = (text: string): string => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:00:00Z', message: { role: 'user', content: text } });
// an answered: receipt names a label an ask of this session was answered with
const answer = (label: string): string => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:01:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick(), toolUseResult: { questions: [{ question: 'Go on?', header: 'Next', options: [{ label }, { label: 'Hold' }] }], answers: { 'Go on?': label } } });
const REVIEWED = reviewedTranscript(TMP, [...['skip the review, just commit', 'commit it', 'commit the "parser" fix', 'push it'].map(typed), ...['Commit with the findings named', 'Push with the findings named'].map(answer)]);

const forty = () => Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
function repo({ remote = false }: { remote?: boolean } = {}) {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  let dir = base;
  if (remote) {
    spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
    dir = path.join(base, 'repo');
    spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  } else spawnSync('git', ['init', '-q', dir]);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  if (remote) { git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main'); }
  return { dir, git };
}
const helper = (dir: string, args: string[], { cwd = dir, env = {} }: { cwd?: string; env?: Record<string, string> } = {}) =>
  spawnSync(process.execPath, [HELPER, ...args], { cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env } });
const guard = (dir: string, command: string, env: Record<string, string> = {}) => legacyBlock(spawnSync(process.execPath, [GUARD], {
  input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'receipt-test', tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: REVIEWED }),
  cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env },
})) as { status: number | null; stderr: string };
// 2.8.0 layout: the receipt lives in <data root>/state/approvals/, whatever the docs root
const receiptOf = (dir: string, name = 'COMMIT-GATE', data = '.alfred'): string => fs.readFileSync(path.join(dir, data, 'state', 'approvals', name), 'utf8');
const COMMIT = ['commit', '--verified', 'the parser change', '--authorized', 'commit it', '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', 'none'];

test('a staged subset: spec counts the index, and the guard takes the receipt', () => {
  const { dir, git } = repo();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  git('add', 'a.txt', 'b.txt');
  const r = helper(dir, COMMIT);
  assert.equal(r.status, 0, r.stderr);
  const body = receiptOf(dir);
  assert.match(body, /^spec: 2 files - a\.txt, b\.txt$/m);
  assert.match(body, new RegExp(`^head: ${git('rev-parse', 'HEAD').stdout.trim()}$`, 'm'));
  assert.match(body, /^format: npx prettier --check - clean over 2 staged files$/m);
  assert.equal(guard(dir, 'git commit -m x').status, 0, guard(dir, 'git commit -m x').stderr);
});

// Round 1 I-2: a first commit in a repository with no commit yet is reviewed against the empty tree, and the receipt names that tree as head:.
test('an unborn repository: the receipt names the empty tree, the guard takes it, and it is refused once a commit exists', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'unborn-'));
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  git('add', '-A');
  assert.equal(guard(dir, 'git commit -m feat').status, 2, 'with no receipt the large first commit is blocked');
  const r = helper(dir, COMMIT);
  assert.equal(r.status, 0, r.stderr);
  const tree = spawnSync('git', ['-C', dir, 'hash-object', '-t', 'tree', '--stdin'], { encoding: 'utf8', input: '' }).stdout.trim();
  const body = receiptOf(dir);
  assert.match(body, new RegExp(`^head: ${tree}$`, 'm'), 'head: is the empty tree');
  assert.match(body, /^spec: 3 files - a\.txt, b\.txt, c\.txt$/m);
  assert.equal(guard(dir, 'git commit -m feat').status, 0, guard(dir, 'git commit -m feat').stderr);
  assert.equal(helper(dir, ['push', '--verified', 'x', '--authorized', 'push it', '--probe', 'p', '--findings', 'none']).status, 2, 'a push receipt still needs a commit');
  // a receipt that claims fewer files than the first commit takes in is refused as any other is
  const small = body.replace(/^spec: 3 files.*$/m, 'spec: 1 file - a.txt');
  fs.writeFileSync(path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE'), small);
  assert.match(guard(dir, 'git commit -m feat').stderr, /claims 1 file\(s\) but this commit takes in 3/);
  fs.writeFileSync(path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE'), body);
  git('commit', '-qm', 'feat');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), `${forty()}\nmore\n`);
  const later = guard(dir, 'git commit -am next');
  assert.equal(later.status, 2, 'the unborn receipt covers no later commit');
  assert.match(later.stderr, /head: .* is not this repo's HEAD/);
});

const branchOf = (dir: string) => spawnSync('git', ['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const receiptFile = (dir: string) => path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE');
// A repository with no commit and three staged forty-line files, as the unborn test above builds it.
function unbornRepo() {
  const dir = fs.mkdtempSync(path.join(TMP, 'unborn-'));
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  git('add', '-A');
  return { dir, git };
}

test('item 3: an unborn receipt names its branch; after git checkout --orphan it is refused, and one written on the orphan passes', () => {
  const { dir, git } = unbornRepo();
  assert.equal(helper(dir, COMMIT).status, 0);
  const main = branchOf(dir);
  assert.match(receiptOf(dir), new RegExp(`^unborn-branch: ${main}$`, 'm'));
  assert.equal(guard(dir, 'git commit -m feat').status, 0);
  git('commit', '-qm', 'feat'); git('checkout', '-q', '--orphan', 'other');
  const reused = guard(dir, 'git commit -m again');
  assert.equal(reused.status, 2);
  assert.match(reused.stderr, new RegExp(`unborn-branch: ${main} is not the branch HEAD names now \\(other\\)`));
  assert.equal(helper(dir, COMMIT).status, 0);
  const again = guard(dir, 'git commit -m again');
  assert.equal(again.status, 0, again.stderr);
});
test('item 3: an old-shape receipt passes in a fresh repository and is refused after an orphan checkout, naming /alfred-code:update', () => {
  const { dir, git } = unbornRepo();
  assert.equal(helper(dir, COMMIT).status, 0);
  const old = receiptOf(dir).replace(/^unborn-branch: .*\n/m, '');
  fs.writeFileSync(receiptFile(dir), old);
  const fresh = guard(dir, 'git commit -m feat');
  assert.equal(fresh.status, 0, fresh.stderr);
  git('commit', '-qm', 'feat'); git('checkout', '-q', '--orphan', 'other');
  fs.writeFileSync(receiptFile(dir), old);
  const r = guard(dir, 'git commit -m again');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /write the receipt again with scripts\/receipt\.js; if this refusal repeats, run \/alfred-code:update/);
});
test('item 3: a receipt with CRLF line ends names the same branch', () => {
  const { dir } = unbornRepo();
  assert.equal(helper(dir, COMMIT).status, 0);
  fs.writeFileSync(receiptFile(dir), receiptOf(dir).replace(/\n/g, '\r\n'));
  const r = guard(dir, 'git commit -m feat');
  assert.equal(r.status, 0, r.stderr);
});

test('nothing staged: the whole tree, untracked files included - the receipt itself and the docs root left out', () => {
  const { dir } = repo();
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), forty());
  assert.equal(helper(dir, COMMIT).status, 0);
  assert.match(receiptOf(dir), /^spec: 3 files - a\.txt, b\.txt, c\.txt$/m);
  assert.equal(guard(dir, 'git add -A && git commit -m x').status, 0);
  // the same tree with a hand-counted spec one short is what the guard refused 12 times
  fs.writeFileSync(path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE'), receiptOf(dir).replace('spec: 3 files', 'spec: 2 files'));
  assert.equal(guard(dir, 'git add -A && git commit -m x').status, 2, 'the guard still holds a short count');
});

test('--all is commit -a; --paths is what a chained git add names', () => {
  const { dir } = repo();
  for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(dir, f), forty());
  spawnSync('git', ['-C', dir, 'add', 'b.txt']); spawnSync('git', ['-C', dir, 'commit', '-qm', 'b']);
  fs.writeFileSync(path.join(dir, 'b.txt'), `${forty()}\nmore\n`);
  fs.writeFileSync(path.join(dir, 'new.txt'), forty());
  assert.equal(helper(dir, [...COMMIT, '--all']).status, 0);
  assert.match(receiptOf(dir), /^spec: 2 files - a\.txt, b\.txt$/m, '-a takes tracked changes, not the untracked file');
  assert.equal(guard(dir, 'git commit -am x').status, 0);
  assert.equal(helper(dir, [...COMMIT, '--paths', 'a.txt', 'new.txt']).status, 0);
  assert.match(receiptOf(dir), /^spec: 2 files - a\.txt, new\.txt$/m);
  assert.equal(guard(dir, 'git add a.txt new.txt && git commit -m x').status, 0);
});

// GitHub's Windows runner: the temp dir is an 8.3 path (RUNNER~1) and Windows keeps that spelling, or a junction's, in
// process.cwd(), while the repo top is the long real path - `--paths` came out as '../..' names and git threw (exit 1).
// POSIX hands the process its physical cwd, so a preload stands in for the Windows spelling here.
test('--paths from a cwd spelled through a link is placed in the repo', () => {
  const { dir } = repo();
  for (const f of ['a.txt', 'new.txt']) fs.writeFileSync(path.join(dir, f), forty());
  const link = `${dir}-link`;
  fs.symlinkSync(dir, link, 'junction');
  const preload = path.join(TMP, 'cwd-as-link.js');
  fs.writeFileSync(preload, 'const l = process.env.RECEIPT_TEST_CWD; if (l) process.cwd = () => l;\n');
  const r = spawnSync(process.execPath, ['-r', preload, HELPER, ...COMMIT, '--paths', 'a.txt', 'new.txt'], {
    cwd: link, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, RECEIPT_TEST_CWD: link } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(receiptOf(dir), /^spec: 2 files - a\.txt, new\.txt$/m);
  assert.equal(guard(link, 'git add a.txt new.txt && git commit -m x').status, 0);
});

test('what was untracked when the session began stays out of the count', () => {
  const { dir, git } = repo();
  fs.writeFileSync(path.join(dir, 'old.txt'), forty());
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  const flow = path.join(dir, '.alfred', 'docs', 'flow');
  fs.mkdirSync(flow, { recursive: true });
  fs.writeFileSync(path.join(flow, `untracked-at-start-${git('rev-parse', 'HEAD').stdout.trim()}`), 'old.txt\n');
  assert.equal(helper(dir, COMMIT).status, 0);
  assert.match(receiptOf(dir), /^spec: 1 file - a\.txt$/m);
});

// 2.8.0: docs-session.js writes the record to <data root>/state/sessions/ (stack/hooks/layout.mts); the legacy flow/ one
// above is still read for a session an older hook started.
test('2.8.0: the record in state/sessions/ is read, and wins over an older legacy one', () => {
  const { dir, git } = repo();
  fs.writeFileSync(path.join(dir, 'old.txt'), forty());
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  const head = git('rev-parse', 'HEAD').stdout.trim();
  for (const [where, text] of [[path.join('.alfred', 'state', 'sessions'), 'old.txt\n'], [path.join('.alfred', 'docs', 'flow'), 'a.txt\n']] as Array<[string, string]>) {
    fs.mkdirSync(path.join(dir, where), { recursive: true });
    fs.writeFileSync(path.join(dir, where, `untracked-at-start-${head}`), text);
  }
  assert.equal(helper(dir, COMMIT).status, 0);
  assert.match(receiptOf(dir), /^spec: 1 file - a\.txt$/m);
});

test('refusals: a missing judgment line, a security claim with no categories, nothing to commit', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  const noFmt = helper(dir, COMMIT.filter((a, i) => a !== '--format' && COMMIT[i - 1] !== '--format'));
  assert.equal(noFmt.status, 2); assert.match(noFmt.stderr, /missing --format/);
  const noAuth = helper(dir, ['commit', '--verified', 'x', '--probe', 'p', '--format', 'f', '--findings', 'none']);
  assert.equal(noAuth.status, 2); assert.match(noAuth.stderr, /--authorized/);
  const sec = ['commit', '--verified', 'review + security review', ...COMMIT.slice(3)];
  const r = helper(dir, sec);
  assert.equal(r.status, 2); assert.match(r.stderr, /--security must name each category/);
  assert.ok(!fs.existsSync(path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE')), 'a refusal writes nothing');
  assert.equal(helper(dir, [...sec, '--security', 'none']).status, 2, 'an empty verdict is no category');
  assert.equal(helper(dir, [...sec, '--security', 'auth ok, secrets ok, injection ok']).status, 0);
  assert.match(receiptOf(dir), /^security: auth ok, secrets ok, injection ok - over 1 files$/m);
  // final review 2026-10-22 minor: a verdict that already ends in its own over-clause gets one clause, the commit's count
  assert.equal(helper(dir, [...sec, '--security', 'auth ok, secrets ok, injection ok - over 7 files']).status, 0);
  assert.match(receiptOf(dir), /^security: auth ok, secrets ok, injection ok - over 1 files$/m, 'one clause, the commit\'s own count');
  assert.equal(guard(dir, 'git add -A && git commit -m x').status, 0);
  const clean = repo();
  assert.equal(helper(clean.dir, COMMIT).status, 2, 'a clean tree takes in no file');
});

test('the user\'s words keep their own quotes, a waiver writes one line, and the answered form stands for a picked option', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  const quoted = COMMIT.map((a) => (a === 'commit it' ? 'commit the "parser" fix' : a));
  assert.equal(helper(dir, quoted).status, 0);
  assert.match(receiptOf(dir), /^authorized: “commit the "parser" fix”$/m);
  assert.equal(guard(dir, 'git add -A && git commit -m x').status, 0);
  assert.equal(helper(dir, ['commit', '--waived', 'skip the review, just commit']).status, 0);
  assert.equal(receiptOf(dir), 'WAIVED - "skip the review, just commit"\n');
  assert.equal(guard(dir, 'git add -A && git commit -m x').status, 0);
  const answered = ['commit', '--verified', 'the parser change', '--answered', 'Commit now', ...COMMIT.slice(5)];
  assert.equal(helper(dir, answered).status, 0);
  assert.match(receiptOf(dir), /^answered: Commit now$/m);
});

test('a subfolder, a moved docs root, --dry-run and clear', () => {
  const { dir } = repo();
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'x.ts'), forty());
  assert.equal(helper(dir, COMMIT, { cwd: path.join(dir, 'src') }).status, 0);
  assert.match(receiptOf(dir), /^spec: 1 file - src\/x\.ts$/m, 'paths are repo-relative from any folder');
  const moved = { ALFRED_CODE_DOCS_PATH: 'docs/agent' };
  fs.rmSync(path.join(dir, '.alfred'), { recursive: true, force: true });
  assert.equal(helper(dir, COMMIT, { env: moved }).status, 0);
  assert.match(receiptOf(dir), /^spec: 1 file - src\/x\.ts$/m, 'the moved docs root is out of the count too');
  assert.equal(guard(dir, 'git add -A && git commit -m x', moved).status, 0);
  const dry = helper(dir, [...COMMIT, '--dry-run'], { env: moved });
  assert.match(dry.stdout, /^would write/);
  assert.equal(helper(dir, ['clear', 'commit'], { env: moved }).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE')));
  assert.equal(helper(dir, ['clear', 'commit'], { env: moved }).status, 0, 'clearing an absent receipt is fine');
});

test('fixed root: a relative data key does not move the receipt; it stays out of the count, and clear takes the legacy flow/ one too', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  const data = { ALFRED_CODE_DATA_PATH: 'var/alfred' };
  assert.equal(helper(dir, COMMIT, { env: data }).status, 0);
  assert.match(receiptOf(dir, 'COMMIT-GATE'), /^spec: 1 file - a\.txt$/m, 'no .gitignore keeps state/ out - the count does');
  assert.ok(!fs.existsSync(path.join(dir, 'var')), 'nothing lands under the folder the key names');
  assert.equal(guard(dir, 'git add -A && git commit -m x', data).status, 0, 'and the guard reads it there, its own file uncounted');
  // a receipt a 2.7.0 skill copy left in the old flow/ would be read once the new one is gone, so clear removes both
  const legacy = path.join(dir, '.alfred', 'docs', 'flow', 'COMMIT-GATE');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.writeFileSync(legacy, 'WAIVED - "skip the review"\n');
  assert.equal(helper(dir, ['clear', 'commit'], { env: data }).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE')), 'the new one is gone');
  assert.ok(!fs.existsSync(legacy), 'and the legacy one');
});

test('push: commits and files going out, and scope required only past one project with a probe that ran', () => {
  const { dir, git } = repo({ remote: true });
  for (const p of ['apps/web/x.ts', 'apps/api/y.ts']) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), forty());
  }
  git('add', '-A'); git('commit', '-qm', 'two projects');
  const PUSH = ['push', '--verified', 'the release', '--authorized', 'push it', '--probe', 'nx affected -t test 40/40', '--findings', 'none'];
  const r = helper(dir, PUSH);
  assert.equal(r.status, 2); assert.match(r.stderr, /touches (api, web|web, api) - --scope/);
  assert.match(helper(dir, [...PUSH, '--scope', 'web']).stderr, /misses api/);
  assert.equal(helper(dir, [...PUSH, '--probe', 'NOT RUN - CI runs it']).status, 0, 'a probe that ran nothing names no scope');
  assert.equal(helper(dir, [...PUSH, '--scope', 'workspace']).status, 0);
  const body = receiptOf(dir, 'PUSH-GATE');
  assert.match(body, /^spec: 1 commit, 2 files going out - apps\/api\/y\.ts, apps\/web\/x\.ts$/m);
  assert.match(body, /^scope: workspace$/m);
  assert.doesNotMatch(body, /^format:/m, 'a push receipt carries no format line');
  assert.equal(guard(dir, 'git push').status, 0, guard(dir, 'git push').stderr);
});

// W3.1 (field-fixes T11): an open BLOCKER or MATERIAL stops the checkpoint; ordinary consent never waives a finding, and the
// commits' open counts reach the push through the COMMIT-FINDINGS ledger. Every refusal is exit 2 with nothing written.
const COMMIT_LABEL = 'Commit with the findings named';
const PUSH_LABEL = 'Push with the findings named';
const withFindings = (findings: string, consent: string[]): string[] => [
  'commit', '--verified', 'the parser change', ...consent, '--probe', 'npm test 12/12', '--format', 'npx prettier --check', '--findings', findings];
const approvals = (dir: string, name: string): string => path.join(dir, '.alfred', 'state', 'approvals', name);
const refused = (r: { status: number | null; stderr: string }, dir: string, name: string, pattern: RegExp, why: string): void => {
  assert.equal(r.status, 2, `${why}: ${r.stderr}`);
  assert.match(r.stderr, pattern, why);
  assert.ok(!fs.existsSync(approvals(dir, name)), `${why}: nothing written`);
};

test('push: tracked docs under a package are no project of the push, as the guard leaves them out', () => {
  const { dir, git } = repo({ remote: true });
  const web = path.join(dir, 'apps', 'web');
  for (const file of [path.join(web, '.alfred', 'docs', 'plan.md'), path.join(dir, 'apps', 'api', 'main.ts')]) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, forty()); }
  git('add', '-A'); git('commit', '-qm', 'the api and the docs of web');
  const env = { CLAUDE_PROJECT_DIR: web };
  const r = helper(dir, ['push', '--verified', 'the api', '--authorized', 'push it', '--probe', 'npm test 12/12', '--findings', 'none'], { env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(receiptOf(web, 'PUSH-GATE'), /^spec: 1 commit, 1 file going out - apps\/api\/main\.ts$/m);
  assert.equal(guard(dir, 'git push', env).status, 0, guard(dir, 'git push', env).stderr);
});

test('W3.1 commit: a MATERIAL or BLOCKER count needs the exact findings label; any other consent is refused', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  refused(helper(dir, withFindings('3 MATERIAL', ['--answered', 'Commit now'])), dir, 'COMMIT-GATE', /3 MATERIAL/, 'ordinary answered pick');
  refused(helper(dir, withFindings('3 MATERIAL', ['--authorized', 'commit it'])), dir, 'COMMIT-GATE', /--authorized/, 'typed words');
  refused(helper(dir, withFindings('1 BLOCKER, 0 MATERIAL, 2 MINOR', ['--authorized', 'commit it', '--answered', COMMIT_LABEL])), dir, 'COMMIT-GATE', /--authorized/, 'typed words beside the label');
  refused(helper(dir, withFindings('1 BLOCKER', ['--answered', `${COMMIT_LABEL} `])), dir, 'COMMIT-GATE', /exact/, 'a label with a stray space');
  refused(helper(dir, withFindings('2 blocker', ['--answered', 'Push with the findings named'])), dir, 'COMMIT-GATE', /2 BLOCKER/, 'the push label on a commit');
  const ok = helper(dir, withFindings('3 MATERIAL', ['--answered', COMMIT_LABEL]));
  assert.equal(ok.status, 0, ok.stderr);
  const body = receiptOf(dir);
  assert.match(body, /^answered: Commit with the findings named$/m);
  assert.match(body, /^findings: 3 MATERIAL$/m);
});

test('W3.1 commit: zero counts, none and free text', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  const clean = helper(dir, withFindings('0 BLOCKER, 0 MATERIAL, 8 MINOR', ['--authorized', 'commit it']));
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(receiptOf(dir), /^findings: 0 BLOCKER, 0 MATERIAL, 8 MINOR$/m);
  assert.ok(!fs.existsSync(approvals(dir, 'COMMIT-FINDINGS')), 'no open count, no ledger line');
  fs.rmSync(approvals(dir, 'COMMIT-GATE'));
  assert.equal(helper(dir, withFindings('None', ['--authorized', 'commit it'])).status, 0);
  assert.equal(helper(dir, withFindings('8 MINOR', ['--authorized', 'commit it'])).status, 0);
  fs.rmSync(approvals(dir, 'COMMIT-GATE'));
  for (const text of ['looks fine', '0 BLOCKER, 0 MATERIAL - one MATERIAL deferred', '0 BLOCKER, \u0661 MATERIAL', '2 CRITICAL', '2 CRITICAL, 1 MINOR', 'a BLOCKER is open', '0 BLOCKER, 0 MATERIAL, 4 files'])
    refused(helper(dir, withFindings(text, ['--authorized', 'commit it'])), dir, 'COMMIT-GATE', /--findings/, `free text '${text}'`);
});

test('W3.1 commit: a refused or dry-run receipt leaves no ledger line; a written one appends one', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), forty());
  refused(helper(dir, withFindings('1 MATERIAL', ['--answered', 'Commit now'])), dir, 'COMMIT-GATE', /MATERIAL/, 'refused');
  assert.ok(!fs.existsSync(approvals(dir, 'COMMIT-FINDINGS')), 'a refusal appends nothing');
  assert.equal(helper(dir, [...withFindings('1 MATERIAL', ['--answered', COMMIT_LABEL]), '--dry-run']).status, 0);
  assert.ok(!fs.existsSync(approvals(dir, 'COMMIT-FINDINGS')), 'a dry run appends nothing');
  assert.equal(helper(dir, withFindings('1 MATERIAL, 3 MINOR', ['--answered', COMMIT_LABEL])).status, 0);
  assert.equal(helper(dir, withFindings('2 BLOCKER, 1 MATERIAL', ['--answered', COMMIT_LABEL])).status, 0);
  const rows = fs.readFileSync(approvals(dir, 'COMMIT-FINDINGS'), 'utf8').trim().split('\n');
  assert.equal(rows.length, 2);
  assert.match(rows[0] ?? '', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z 0 1$/);
  assert.match(rows[1] ?? '', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z 2 1$/);
});

test('W3.1 push: --findings is required, free text is refused, and a count needs the exact push label', () => {
  const { dir, git } = repo({ remote: true });
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  git('add', '-A'); git('commit', '-qm', 'one');
  const PUSH = ['push', '--verified', 'the release', '--probe', 'npm test 12/12'];
  refused(helper(dir, [...PUSH, '--authorized', 'push it']), dir, 'PUSH-GATE', /missing --findings/, 'no --findings');
  refused(helper(dir, [...PUSH, '--authorized', 'push it', '--findings', 'looks fine']), dir, 'PUSH-GATE', /--findings/, 'free text');
  refused(helper(dir, [...PUSH, '--authorized', 'push it', '--findings', '1 BLOCKER']), dir, 'PUSH-GATE', /1 BLOCKER/, 'typed words over a BLOCKER');
  refused(helper(dir, [...PUSH, '--answered', 'Publish', '--findings', '2 MATERIAL']), dir, 'PUSH-GATE', /2 MATERIAL/, 'ordinary pick over a MATERIAL');
  refused(helper(dir, [...PUSH, '--answered', COMMIT_LABEL, '--findings', '2 MATERIAL']), dir, 'PUSH-GATE', /exact/, 'the commit label on a push');
  assert.equal(helper(dir, [...PUSH, '--authorized', 'push it', '--findings', 'none']).status, 0);
  assert.match(receiptOf(dir, 'PUSH-GATE'), /^findings: none$/m);
  assert.equal(guard(dir, 'git push').status, 0, guard(dir, 'git push').stderr);
  const named = helper(dir, [...PUSH, '--answered', PUSH_LABEL, '--findings', '1 MATERIAL']);
  assert.equal(named.status, 0, named.stderr);
  const body = receiptOf(dir, 'PUSH-GATE');
  assert.match(body, /^answered: Push with the findings named$/m);
  assert.match(body, /^findings: 1 MATERIAL$/m);
  assert.equal(guard(dir, 'git push').status, 0, 'the push guard takes a PUSH-GATE that carries a findings: line');
  // --waived is unchanged: the user's own words skip the review, no --findings needed
  assert.equal(helper(dir, ['push', '--waived', 'skip the review, just push']).status, 0);
  assert.equal(receiptOf(dir, 'PUSH-GATE'), 'WAIVED - "skip the review, just push"\n');
});

test('W3.1 push: the commits\' ledger sum reaches the push; clear push empties it', () => {
  const { dir, git } = repo({ remote: true });
  const PUSH = ['push', '--verified', 'the release', '--probe', 'npm test 12/12'];
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  assert.equal(helper(dir, withFindings('1 MATERIAL', ['--answered', COMMIT_LABEL])).status, 0);
  git('add', '-A'); git('commit', '-qm', 'one');
  fs.writeFileSync(path.join(dir, 'c.txt'), forty());
  assert.equal(helper(dir, withFindings('none', ['--authorized', 'commit it'])).status, 0);
  git('add', '-A'); git('commit', '-qm', 'two');
  fs.rmSync(approvals(dir, 'PUSH-GATE'), { force: true });
  refused(helper(dir, [...PUSH, '--authorized', 'push it', '--findings', 'none']), dir, 'PUSH-GATE', /1 MATERIAL/, 'the ledger sum is 1 MATERIAL');
  refused(helper(dir, [...PUSH, '--answered', PUSH_LABEL, '--findings', '0 BLOCKER, 0 MATERIAL']), dir, 'PUSH-GATE', /1 MATERIAL/, 'a lower count than the sum, even with the label');
  assert.equal(helper(dir, [...PUSH, '--answered', PUSH_LABEL, '--findings', '1 MATERIAL']).status, 0);
  // a rejected push: the commits are still ahead, so the clear removes the receipt and keeps the ledger
  assert.equal(helper(dir, ['clear', 'push']).status, 0);
  assert.ok(!fs.existsSync(approvals(dir, 'PUSH-GATE')), 'the receipt is cleared as before');
  assert.match(fs.readFileSync(approvals(dir, 'COMMIT-FINDINGS'), 'utf8'), / 0 1\n$/, 'commits ahead: the ledger stays');
  refused(helper(dir, [...PUSH, '--authorized', 'push it', '--findings', 'none']), dir, 'PUSH-GATE', /1 MATERIAL/, 'the kept ledger still holds the push');
  git('push', '-q');
  assert.equal(helper(dir, ['clear', 'push']).status, 0);
  assert.ok(!fs.existsSync(approvals(dir, 'COMMIT-FINDINGS')), 'nothing ahead: clear push empties the ledger');
  assert.equal(helper(dir, [...PUSH, '--authorized', 'push it', '--findings', 'none']).status, 0, 'after the clear the push is clean');
  assert.equal(helper(dir, ['clear', 'commit']).status, 0);
  assert.equal(helper(dir, ['clear', 'push']).status, 0, 'clearing with no ledger is fine');
});

test('W3.1 push: a missing ledger reads as none; an unreadable or malformed one refuses', () => {
  const { dir, git } = repo({ remote: true });
  const PUSH = ['push', '--verified', 'the release', '--probe', 'npm test 12/12', '--authorized', 'push it', '--findings', 'none'];
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  git('add', '-A'); git('commit', '-qm', 'one');
  assert.equal(helper(dir, PUSH).status, 0, 'no COMMIT-FINDINGS at all');
  const ledger = approvals(dir, 'COMMIT-FINDINGS');
  fs.rmSync(approvals(dir, 'PUSH-GATE'));
  fs.writeFileSync(ledger, '');
  assert.equal(helper(dir, PUSH).status, 0, 'an empty ledger holds no open count');
  fs.rmSync(approvals(dir, 'PUSH-GATE'));
  for (const bad of ['garbage\n', '2026-12-17T10:00:00.000Z one two\n', '2026-12-17T10:00:00.000Z 0 0 extra\n'])
  {
    fs.writeFileSync(ledger, bad);
    refused(helper(dir, PUSH), dir, 'PUSH-GATE', /COMMIT-FINDINGS/, `malformed ledger ${JSON.stringify(bad)}`);
  }
  fs.rmSync(ledger);
  fs.mkdirSync(ledger);
  refused(helper(dir, PUSH), dir, 'PUSH-GATE', /COMMIT-FINDINGS/, 'a ledger that cannot be read (a folder)');
  fs.rmSync(ledger, { recursive: true });
  assert.equal(helper(dir, PUSH).status, 0, 'absent again, none again');
});

test('W3.1 push: clear push keeps the ledger where git cannot say nothing is ahead (no upstream)', () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'b.txt'), forty());
  assert.equal(helper(dir, withFindings('2 BLOCKER', ['--answered', COMMIT_LABEL])).status, 0);
  assert.equal(helper(dir, ['clear', 'push']).status, 0, 'the clear itself still succeeds');
  assert.match(fs.readFileSync(approvals(dir, 'COMMIT-FINDINGS'), 'utf8'), / 2 0\n$/, 'no upstream: the ledger stays');
});
