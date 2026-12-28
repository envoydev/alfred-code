// Plain words of consent the gate refused, and calls it read as a publish though they publish nothing. Each shape that
// passes stands beside neighbours that must still stop: a question, a quoted or pasted line, a negation, another act and
// words that are not the user's. Through the hook's real entry. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { commitConsentPick } from '../stack/hooks/guard-stop-contract-steps-4.mts';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-gate-words-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0;
const lines = (count: number, word = 'line') => `${Array.from({ length: count }, (_, i) => `${word} ${i}`).join('\n')}\n`;
const gitIn = (dir: string) => (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });

// a clone on 'develop', level with its remote, with 'feature/old' and 'main' on the remote and no local copy of either
function repo() {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  const dir = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  const git = gitIn(dir);
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'develop'); git('push', '-q', '-u', 'origin', 'develop');
  git('push', '-q', 'origin', 'develop:feature/old', 'develop:main');
  git('fetch', '-q');
  return { dir, git, head: () => git('rev-parse', 'HEAD').stdout.trim() };
}
type Repo = ReturnType<typeof repo>;

const typed = (content: string, at = '10:02:00', extra: object = {}) => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content }, ...extra });

function run(r: Repo, command: string, rows: string[], receipt?: { gate: 'COMMIT' | 'PUSH'; word: string; review?: string }) {
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${rows.join('\n')}\n`);
  const approvals = path.join(r.dir, '.alfred', 'state', 'approvals');
  fs.rmSync(approvals, { recursive: true, force: true });
  if (receipt) {
    fs.mkdirSync(approvals, { recursive: true });
    fs.writeFileSync(path.join(approvals, `${receipt.gate}-GATE`), [`VERIFIED ${receipt.review ?? 'review-code'}`, `authorized: "${receipt.word}"`, `head: ${r.head()}`,
      'spec: 9 files', 'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  }
  const out = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `words-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: r.dir, transcript_path: tp }),
    cwd: r.dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: r.dir } }));
  assert.ok(out.status === 0 || out.status === 2, String(out.stderr));
  return { passed: out.status === 0, said: String(out.stderr), out: String(out.stdout) };
}

// ---- 'I allow this push.' and 'my approval for ...', as the message's first sentence ----
const ahead = repo();
fs.writeFileSync(path.join(ahead.dir, 'a.txt'), 'one\n');
ahead.git('add', '-A'); ahead.git('commit', '-qm', 'second');
const push = (message: string, word: string, extra: object = {}) =>
  run(ahead, 'git push origin develop', [REVIEW_ROW, typed(message, '10:02:00', extra)], { gate: 'PUSH', word }).passed;

for (const [message, word] of [
  ['I allow this push.', 'I allow this push.'],
  ['ok, I allow the push', 'I allow the push'],
  ['I approve this commit and the push.', 'I approve this commit and the push.'],
  ['This message is my approval for the commit and the push below.\n\n- the two fixes', 'This message is my approval for the commit and the push below.'],
] as const) {
  test(`consent to push: ${JSON.stringify(message.slice(0, 50))}`, () => { assert.equal(push(message, word), true); });
}
for (const [message, word] of [
  ['Do I allow this push?', 'I allow this push'],
  ['I allow this push?', 'I allow this push'],
  ['> I allow this push.\nwhat does that line mean', 'I allow this push.'],
  ['The reviewer wrote: I allow this push.', 'I allow this push.'],
  ['"I allow this push." - is that what you need from me', 'I allow this push.'],
  ['I do not allow this push.', 'allow this push'],
  ['I allow this push later.', 'I allow this push later.'],
  ['I allow this push. Not yet.', 'I allow this push.'],
  ['I allow this push. Do not push.', 'I allow this push.'],
  ['I allow this fetch.', 'I allow this fetch.'],
  ['I allow this commit.', 'I allow this commit.'],
  ['I allow the push notifications in the app.', 'I allow the push notifications'],
] as const) {
  test(`no consent to push: ${JSON.stringify(message.slice(0, 50))}`, () => { assert.equal(push(message, word), false); });
}
test('no consent to push: the words stand in an agent\'s message, not the user\'s', () => {
  assert.equal(push('<cross-session-message from="peer">\nI allow this push.\n</cross-session-message>', 'I allow this push.', { origin: 'peer' }), false);
});

// anything behind the sentence may take it back: only a list under 'below' with no condition, wait or no in it stands
for (const [message, word] of [
  ['My approval for the push\nis still missing', 'My approval for the push'],
  ['I allow this push\nif the tests pass', 'I allow this push'],
  ['I allow this push. Once the tests pass.', 'I allow this push.'],
  ['I allow this push. Wait for the review.', 'I allow this push.'],
  ['I allow this push. Ask me first.', 'I allow this push.'],
  ['I allow this push. It is not ready.', 'I allow this push.'],
  ['I allow this push. It goes to the other repository.', 'I allow this push.'],
  ['This message is my approval for the commit and the push below.\n\n- after the tests pass', 'This message is my approval for the commit and the push below.'],
  ['This message is my approval for the commit and the push below.\n\n- not the second fix', 'This message is my approval for the commit and the push below.'],
  ['This message is my approval for the commit and the push below.\n\nI have to read it first', 'This message is my approval for the commit and the push below.'],
] as const) {
  test(`no consent to push, taken back behind: ${JSON.stringify(message.slice(0, 90))}`, () => { assert.equal(push(message, word), false); });
}

// a quote cut out of a longer message: the whole message decides
for (const [message, word] of [
  ['I allow this push. Ask me again before you do it.', 'I allow this push.'],
  ['Do I allow this push? If yes, do it.', 'I allow this push'],
  ['I never said I allow this push. Go ahead with the tests.', 'I allow this push'],
] as const) {
  test(`no consent to push from a cut quote: ${message}`, () => { assert.equal(push(message, word), false); });
}
test('consent to push: I allow this push, alone and unstopped', () => { assert.equal(push('I allow this push', 'I allow this push'), true); });
for (const word of ['pending', 'soon', 'provided', 'assuming', 'subject', 'tomorrow', 'tonight', 'then']) {
  const message = `This message is my approval for the commit and the push below.\n\n- ${word} the second fix`;
  test(`no consent to push, a list with '${word}'`, () => { assert.equal(push(message, 'This message is my approval for the commit and the push below.'), false); });
}

// a quote that holds a real act word is read as any other quote, wherever it is cut from
// past the small bar, so the commit receipt's quote is what is read
const big = repo();
fs.writeFileSync(path.join(big.dir, 'code.ts'), lines(60));
big.git('add', '-A');
for (const [message, word] of [
  ['Looks good. I approve the commit and push.', 'I approve the commit and push'],
  ['I approve this commit and push. Then start the next task.', 'I approve this commit and push.'],
  ['Yes, I allow this commit and push. Thanks!', 'Yes, I allow this commit and push.'],
] as const) {
  test(`consent by a real act word, to push: ${message}`, () => { assert.equal(push(message, word), true); });
  test(`consent by a real act word, to commit: ${message}`, () => {
    const got = run(big, 'git commit -m x', [REVIEW_ROW, typed(message)], { gate: 'COMMIT', word });
    assert.equal(got.passed, true, got.said);
  });
}
test('a cut approval is told it counts only as the whole message', () => {
  const got = run(ahead, 'git push origin develop', [REVIEW_ROW, typed('Looks good. I allow this push.')], { gate: 'PUSH', word: 'I allow this push.' });
  assert.equal(got.passed, false, got.said);
  assert.match(got.said, /only as the whole message/);
  assert.doesNotMatch(got.said, /not in any message/);
});
test('a quote the user never typed is still told so', () => {
  const got = run(ahead, 'git push origin develop', [REVIEW_ROW, typed('look')], { gate: 'PUSH', word: 'I allow this push.' });
  assert.match(got.said, /not in any message/);
});

// ---- the small commit route reads the same words ----
const staged = repo();
fs.writeFileSync(path.join(staged.dir, 'a.txt'), 'one\n');
staged.git('add', '-A');
const commit = (message: string) => run(staged, 'git commit -m x', [REVIEW_ROW, typed(message)]).passed;
test('consent to a small commit: I allow this commit.', () => { assert.equal(commit('I allow this commit.'), true); });
for (const message of ['Do I allow this commit?', 'I do not allow this commit.', '> I allow this commit.', 'I allow this comment.', 'I allow this commit message.']) {
  test(`no consent to a small commit: ${message}`, () => { assert.equal(commit(message), false); });
}

const quoted = (message: string) => run(staged, 'git commit -m x', [REVIEW_ROW, typed(message)], { gate: 'COMMIT', word: 'I allow this commit' }).passed;
test('consent to a small commit by quote: I allow this commit', () => { assert.equal(quoted('I allow this commit'), true); });
for (const message of ['Do I allow this commit?', 'I never said I allow this commit', 'The reviewer wrote: I allow this commit.',
  'I allow this commit once the tests pass', 'I allow this commit later']) {
  test(`no consent to a small commit from a cut quote: ${message}`, () => { assert.equal(quoted(message), false); });
}

// ---- 'delete the remote branch', 'delete the <name> branch', for a push that only deletes ----
// 'feature/old' is the one branch on origin that is no main line, and an unpushed commit stands, so a push beside the
// deletion is a real publish
function deletable(extraBranches: string[] = []) {
  const r = repo();
  for (const name of extraBranches) { r.git('branch', name); r.git('push', '-q', 'origin', `${name}:${name}`); }
  r.git('fetch', '-q');
  // a second remote that holds the branch too
  r.git('update-ref', 'refs/remotes/upstream/feature/old', 'HEAD');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), 'one\n');
  r.git('add', '-A'); r.git('commit', '-qm', 'second');
  return r;
}
const gone = deletable();
const two = deletable(['local-only']);
const DELETE = 'git push origin --delete feature/old';
const delIn = (r: Repo, message: string, command: string, rows: string[] = [], extra: object = {}, word = message) =>
  run(r, command, [REVIEW_ROW, typed(message, '10:02:00', extra), ...rows], { gate: 'PUSH', word });
const del = (message: string, command = DELETE, rows: string[] = [], extra: object = {}, word = message) =>
  delIn(gone, message, command, rows, extra, word).passed;

test('a deletion with no name asks for it where origin holds two branches', () => {
  const got = delIn(two, 'delete the remote branch', DELETE);
  assert.equal(got.passed, false, got.said);
  assert.match(got.said, /name the branch/);
});
test('a deletion by name stands where origin holds two branches', () => { assert.equal(delIn(two, 'delete the feature/old branch', DELETE).passed, true); });
for (const [message, command] of [
  ['delete the local-only branch', 'git push origin --delete local-only'],
  ['delete the remote branch', 'git push origin --delete feature/old local-only'],
] as const) {
  test(`no consent to a deletion: ${message} -> ${command}`, () => { assert.equal(delIn(two, message, command).passed, false); });
}
// the main lines are never opened by the words, named or not
for (const name of ['main', 'develop', 'release/1.2']) {
  const r = deletable(name === 'release/1.2' ? [name] : []);
  test(`no consent to delete ${name}`, () => {
    for (const message of [`delete the ${name} branch on origin`, `delete the remote branch ${name}`]) {
      assert.equal(delIn(r, message, `git push origin --delete ${name}`).passed, false, message);
    }
  });
}
// the command must be the deletion alone
for (const command of [
  `${DELETE}; F=($(git push origin develop))`,
  `${DELETE}; git $X origin develop`,
  `${DELETE}; echo push origin develop | xargs git`,
  `${DELETE}; ./release.sh`,
  `git remote set-url origin ../elsewhere.git; ${DELETE}`,
  'git --git-dir=.git push origin --delete feature/old',
  'GIT_DIR=.git git push origin --delete feature/old',
]) {
  test(`no consent to a deletion that is not alone: ${command}`, () => { assert.equal(del('delete the feature/old branch', command), false); });
}
test('the refusal of a deletion beside another command says it must stand alone', () => {
  assert.match(delIn(gone, 'delete the feature/old branch', `${DELETE}; ./release.sh`).said, /must stand alone/);
});

// a git read that fails is no 'absent': only git's exit 1 says a ref is not there
const shimDir = fs.mkdtempSync(path.join(TMP, 'shim-'));
const REAL_GIT = process.platform === 'win32' ? '' : spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
fs.writeFileSync(path.join(shimDir, 'git'), `#!/bin/sh\ncase "$*" in *"$FAIL_GIT"*) exit "\${FAIL_CODE:-128}";; esac\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
function failing<T>(words: string, act: () => T, code = '128'): T {
  const before = process.env.PATH;
  process.env.PATH = `${shimDir}${path.delimiter}${before}`;
  process.env.FAIL_GIT = words;
  process.env.FAIL_CODE = code;
  try { return act(); } finally { process.env.PATH = before; delete process.env.FAIL_GIT; delete process.env.FAIL_CODE; }
}
const noShim = { skip: process.platform === 'win32' && 'the git shim is a shell script' };
// a local branch with an upstream, so a deletion by a bare name reads all three refs
const tracked = deletable();
tracked.git('branch', '-q', '--track', 'feature/old', 'origin/feature/old');
for (const [name, words, message] of [
  ['the remote-tracking look', 'refs/remotes/origin/feature/old', 'delete the feature/old branch'],
  ['the local look', 'refs/heads/feature/old', 'delete the feature/old branch'],
  ['the upstream look', 'feature/old@{upstream}', 'delete the feature/old branch'],
  ['the branch list', 'for-each-ref', 'delete the remote branch'],
] as const) {
  test(`no consent to a deletion where git exits 128: ${name}`, noShim, () => {
    assert.equal(failing('no-such-words', () => delIn(tracked, message, DELETE).passed), true, 'control');
    assert.equal(failing(words, () => delIn(tracked, message, DELETE).passed), false);
  });
  // a read that ends well and prints nothing has read nothing
  test(`no consent to a deletion where git prints nothing: ${name}`, noShim, () => {
    assert.equal(failing(words, () => delIn(tracked, message, DELETE).passed, '0'), false);
  });
}

for (const [message, command] of [
  ['delete the remote branch', DELETE],
  ['ok, delete the old remote branch too', DELETE],
  ['delete the feature/old branch', DELETE],
  ['Can you delete the feature/old branch on origin?', 'git push origin :feature/old 2>&1 | tail -2'],
  ['delete the remote branch feature/old', DELETE],
] as const) {
  test(`consent to a deletion: ${message}`, () => { assert.equal(del(message, command), true); });
}
for (const [message, command] of [
  ['did you delete the feature/old branch?', DELETE],
  ['delete the feature/old branch?', DELETE],
  ['do not delete the remote branch', DELETE],
  ['> delete the remote branch', DELETE],
  ['he said delete the remote branch', DELETE],
  ['delete the remote branch later', DELETE],
  ['delete the branch', DELETE],
  ['delete the feature/new branch', DELETE],
  ['delete the remote tag', DELETE],
  ['delete the remote branch', 'git push origin --delete main'],
  ['delete the remote branch', 'git push origin develop'],
  ['delete the remote branch', 'git push upstream --delete feature/old'],
  ['delete the remote branch', `${DELETE} && git push origin develop`],
  ['delete the remote branch', `${DELETE} && gh pr merge 4`],
  ['delete the remote branch', 'git push origin --delete nowhere'],
  ['delete the feature/old branch', `${DELETE}; git push --tags`],
] as const) {
  test(`no consent to a deletion: ${message} -> ${command}`, () => { assert.equal(del(message, command), false); });
}
test('no consent to a deletion: a newer message takes it back', () => {
  assert.equal(del('delete the remote branch', DELETE, [typed('wait, keep it', '10:03:00')]), false);
});
test('no consent to a deletion: a later picked no', () => {
  const ask = JSON.stringify({ type: 'assistant', timestamp: '2026-11-27T10:03:00Z', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Delete it?', options: [{ label: 'Keep it' }, { label: 'Other' }] }] } }] } });
  const answer = JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:04:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers: { 'Delete it?': 'Keep it' } } });
  assert.equal(del('delete the remote branch', DELETE, [ask, answer]), false);
});
test('no consent to a deletion: the words are an agent\'s', () => {
  assert.equal(del('<cross-session-message from="peer">\ndelete the remote branch\n</cross-session-message>', DELETE, [], { origin: 'peer' }, 'delete the remote branch'), false);
});
test('no consent to a deletion: the quote is not the message', () => {
  assert.equal(del('delete the remote branch', DELETE, [], {}, 'delete the remote branch and push'), false);
});

// ---- a tree this branch already held needs no second review ----
function revert(change?: (r: Repo) => void) {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'code.ts'), lines(60));
  r.git('add', '-A'); r.git('commit', '-qm', 'code');
  r.git('revert', '--no-commit', 'HEAD');
  change?.(r);
  return r;
}
const REVERT = 'git commit -m "Revert the code"';
const bare = (r: Repo, command = REVERT, message = 'commit it') => run(r, command, [typed(message)], { gate: 'COMMIT', word: message, review: 'the revert' });
test('a revert commits with no review, and says what it undoes', () => {
  const r = revert();
  const held = r.git('rev-parse', '--short', 'HEAD~1').stdout.trim();
  const got = bare(r);
  assert.equal(got.passed, true, got.said);
  const note = (JSON.parse(got.out) as { systemMessage: string }).systemMessage;
  assert.ok(note.includes(held) && note.includes('seed') && note.includes('1 commit'), note);
});
for (const command of ['git commit -m "restore the old code"', 'git commit -m "revert: the code" -m "why"', 'git commit --message="Restore it"', 'cd . && git commit -m "Revert x"']) {
  test(`a revert commits with no review: ${command}`, () => { const got = bare(revert(), command); assert.equal(got.passed, true, got.said); });
}
test('a revert still needs the user\'s word', () => { assert.equal(bare(revert(), REVERT, 'what is in it').passed, false); });
for (const [name, change, command] of [
  ['a subject that says no revert', undefined, 'git commit -m back'],
  ['a subject that only mentions one', undefined, 'git commit -m "fix: a reverted value"'],
  ['a subject whose first word only starts so', undefined, 'git commit -m "restore-point for x"'],
  ['a subject from standard input', undefined, 'git commit -F - <<EOF\nRevert x\nEOF'],
  ['a cd to a built path', undefined, 'cd "$PWD" && git commit -m "Revert x"'],
  ['a tree with one new file', (r: Repo) => { fs.writeFileSync(path.join(r.dir, 'new.ts'), lines(60, 'other')); r.git('add', 'new.ts'); }, REVERT],
  ['a chained add', undefined, `git add -A && ${REVERT}`],
  ['a command before the commit', undefined, `./prepare.sh && ${REVERT}`],
  ['-a', undefined, 'git commit -am "Revert x"'],
  ['another index', undefined, `GIT_INDEX_FILE=.git/other ${REVERT}`],
  ['an amend', undefined, 'git commit --amend -m "Revert x"'],
] as const) {
  test(`still reviewed: ${name}`, () => {
    const got = bare(revert(change as ((r: Repo) => void) | undefined), command);
    assert.equal(got.passed, false, got.said);
    assert.match(got.said, /no review/);
  });
}

for (const words of ['write-tree', 'log --format=', 'rev-list --count']) {
  test(`still reviewed where git exits 128: ${words}`, noShim, () => {
    assert.equal(failing('no-such-words', () => bare(revert()).passed), true, 'control');
    assert.equal(failing(words, () => bare(revert()).passed), false);
  });
}

// ---- an amend with other work staged is told the way to change the message alone ----
for (const [name, size] of [['a large change', 60], ['a small change', 3]] as const) {
  test(`an amend with ${name} staged names --amend --only`, () => {
    const r = repo();
    fs.writeFileSync(path.join(r.dir, 'code.ts'), lines(size));
    r.git('add', '-A');
    const got = run(r, 'git commit --amend -m "a better message"', [typed('look')]);
    assert.equal(got.passed, false, got.said);
    assert.match(got.said, /git commit --amend --only -F -/);
  });
}

// ---- a dry run piped to a reader, and git reads inside an array ----
const level = repo();
const reads = (command: string) => run(level, command, [typed('look at it')]).passed;
for (const command of [
  'git push --dry-run origin develop 2>&1 | tail -n 3',
  'git push -n origin develop | head -5',
  'P=("${(@f)$(git diff HEAD --name-only; git ls-files -o)}")',
  'F=($(git ls-files | head -3))',
  'F=($(git diff HEAD --name-only -- \'*.spec.ts\' tools) $(git ls-files -o --exclude-standard | grep -E \'\\.spec\\.ts$|/tests/\'))',
  'P=(${(f)"$(git diff HEAD --name-only; git ls-files -o --exclude-standard | /usr/bin/grep -vE \'^(\\.alfred/|\\.claude/)\')"})',
  'F=($(git ls-files \\*.ts))',
  'F=($(git log --grep=foo\\.bar))',
  'F=($(git log --format="%h \\"x\\"" -3))',
  'F=($(git ls-files a\\ b \\*.ts | head -3))',
  'F=($(git log ${BASE}..HEAD --oneline))',
  'F=($(git log "${BASE}..HEAD" --oneline))',
  'F=($(git log "${REF#refs/heads/}" -1))',
  'F=($(git diff "$BASE" --name-only))',
]) {
  test(`publishes nothing: ${command}`,() => { assert.equal(reads(command), true); });
}
for (const command of [
  'git push origin feature/old 2>&1 | tail -n 3',
  'git push --dry-run origin develop | sh',
  'git push --dry-run origin develop | cat',
  'git push --dry-run origin develop | tail -n 3 > .git/config',
  'git push --dry-run origin develop | tail -n 3; git push origin develop:main',
  'git push --dry-run origin develop | tee log.txt',
  'F=($(git ls-files; git push origin develop))',
  'F=($(git ls-files | sh))',
  'F=($(git ls-files; ./release.sh))',
  'F=($(git ls-files | ./git-push))',
  'F=($(git log ";" ; git push origin develop))',
  'F=($(git ls-files > .git/config))',
  'F=($(git diff --output=.git/config | head -1))',
  'F=($(git ls-files | grep "$(git push)"))',
  'F=($(git -c core.pager=sh ls-files | head -1))',
  'F=($(git ls-files\ngit push origin develop))',
  // a quoted or escaped `)` ends the body early: what is left is no whole read
  "F=($(git log ')' ; git push origin develop))",
  'F=($(git log ")" ; git push origin develop))',
  'F=($(git log \\) ; git push origin develop))',
  'F=($(git log # )\ngit push origin develop))',
  "F=($(git log $'a\\')' ; git push origin develop))",
  'F=($(git log ${X:-)} ; git push origin develop))',
  'F=($(git log "${X:-)}" ; git push origin develop))',
  'F=($(git log "\\")" ; git push origin develop))',
  'F=($(git log \\\\)\ngit push origin develop))',
  'F=($(git log "${X:-")"}" ; git push origin develop))',
]) {
  test(`still a publish: ${JSON.stringify(command)}`, () => { assert.equal(reads(command), false); });
}

// ---- 'N commits' that only describes is no consent pick ----
for (const [question, label] of [
  ['The page is stale: its findings predate 57 commits of code changes. Refresh it?', 'Refresh it (Recommended)'],
  ['Build it in this session? The build starts after the two billing commits.', 'Do it (Recommended)'],
] as const) {
  test(`no commit consent: ${question}`, () => { assert.equal(commitConsentPick(question, label), false); });
}
test('commit consent stays: Make the last 2 commits?', () => { assert.equal(commitConsentPick('Make the last 2 commits?', 'Do it'), true); });
for (const question of ['It is 57 commits behind. Refresh it?', 'The page predates the last 57 commits. Refresh it?', 'It changed since the last 3 commits. Refresh it?','Its findings predate 1,200 commits. Refresh it?']) {
  test(`no commit consent: ${question}`, () => { assert.equal(commitConsentPick(question, 'Refresh it (Recommended)'), false); });
}
for (const question of ['Shall I make it after 3 commits?', 'After the 2 commits I stop. Go?', 'Squash the last 3 commits?', 'Make two commits?','Split the work into 2 commits?', 'Commit after the two billing commits land?', 'Add the two commits?', 'Push the 3 commits?']) {
  test(`commit consent stays: ${question}`, () => { assert.equal(commitConsentPick(question, 'Do it'), true); });
}
