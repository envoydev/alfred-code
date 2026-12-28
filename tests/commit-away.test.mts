// The typed `auto-run on away` as the user's word for local commits (guard-ungated-commit-judge-consent.mts): the receipt word
// `authorized: "auto-run on away"`, held to the mode file the user's own switch wrote, and everything it does not open.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, reviewedTranscript } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { forty, runIn } from './auto-run-fixture.mts';

isolateHookSuite({ ownTmp: true });
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'commit-away-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const GIT_OK = spawnSync('git', ['--version']).status === 0;

type Env = Record<string, string>;
const WORD = 'auto-run on away';
const RUN = 'ALFRED_CODE_AUTO_RUN';
const WHO = 'ALFRED_CODE_AUTO_RUN_PRESENCE';
const saved = (word: string, run: string = '1'): Env => ({ [RUN]: run, ...(word ? { [WHO]: word } : {}) });
const AWAY = saved('away');

let seq = 0;
const typed = (content: string, second: number): string =>
  JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.UTC(2000, 0, 1, 0, 0, second)).toISOString(), message: { role: 'user', content } });
const reviewed = (...messages: string[]): string => reviewedTranscript(fs.mkdtempSync(path.join(TMP, 'tr-')), messages.map(typed));
const unreviewed = (): string => {
  const file = path.join(TMP, `bare-${++seq}.jsonl`);
  fs.writeFileSync(file, `${typed(WORD, 1)}\n`);
  return file;
};

interface Repo { dir: string; git: (...words: string[]) => string }
// A repo with the mode file, a remote that holds no commit yet, and `lines` changed in three staged files.
function repo(mode: Env | null, body: string = forty()): Repo {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  const dir = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['init', '-q', '-b', 'main', dir]);
  const git = (...words: string[]): string => {
    const r = spawnSync('git', ['-C', dir, ...words], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `git ${words.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  git('remote', 'add', 'origin', path.join(base, 'remote.git'));
  fs.writeFileSync(path.join(dir, '.gitignore'), '.claude/\n.alfred/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  git('branch', 'side');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  if (mode) fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), JSON.stringify({ env: mode }));
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, `${f}.txt`), body);
  git('add', 'a.txt', 'b.txt', 'c.txt');
  return { dir, git };
}

const receiptBody = (word: string = WORD, findings: string = 'findings: none'): string =>
  `VERIFIED the change\nauthorized: "${word}"\nformat: npx prettier --check - clean over 3 staged files\n${findings}\n`;
function receipt(dir: string, body: string | null, name: string = 'COMMIT-GATE'): void {
  const file = path.join(dir, '.alfred', 'state', 'approvals', name);
  if (body === null) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // a commit receipt names the tree it covers
  const head = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(file, name === 'COMMIT-GATE' ? `${body}head: ${head}\nspec: 3 files\nlive-probe: ran the change\n` : body);
}

// The receipt is written ahead of the call it opens, so after the session began: the transcripts here are made later than it.
function fresh(dir: string): void {
  const now = new Date(Date.now() + 1000);
  for (const name of ['COMMIT-GATE', 'PUSH-GATE']) {
    const file = path.join(dir, '.alfred', 'state', 'approvals', name);
    if (fs.existsSync(file)) fs.utimesSync(file, now, now);
  }
}
const gate = (dir: string, command: string, transcript: string, env: Env = {}) =>
  (fresh(dir), runIn('guard-ungated-commit.js', { session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command }, transcript_path: transcript }, {
    cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env },
  }));
// A path as a person types it bare in a shell: Git Bash drops the backslashes of an unquoted Windows path.
const barePath = (file: string): string => file.replaceAll('\\', '/');
const passes = (dir: string, command: string, transcript: string, env: Env = {}): void => {
  const r = gate(dir, command, transcript, env);
  assert.strictEqual(r.status, 0, `${command}: ${r.stderr}`);
};
const blocked = (dir: string, command: string, transcript: string, why: RegExp | null = null, env: Env = {}): void => {
  const r = gate(dir, command, transcript, env);
  assert.strictEqual(r.status, 2, `${command} passed: ${r.stdout}`);
  if (why) assert.match(r.stderr, why, command);
};
const stands = (mode: Env | null = AWAY, body?: string): Repo => {
  const made = repo(mode, body);
  receipt(made.dir, receiptBody());
  return made;
};
const COMMIT = 'git commit -m x';
const NOT_AWAY = /counts only while auto-run on away stands as the user typed it/;

test('away: a reviewed commit with the whole receipt passes', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  passes(dir, COMMIT, reviewed(WORD));
});

test('away: it holds in a new session with no typed row, and every spelling of the switch', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  passes(dir, COMMIT, reviewed());
  for (const word of ['Auto run on away.', '/alfred-code:mode:auto-run on away']) {
    receipt(dir, receiptBody(word));
    passes(dir, COMMIT, reviewed());
  }
});

test('away: no receipt, no review and an open finding block as they do today', { skip: !GIT_OK }, () => {
  const { dir } = repo(AWAY);
  blocked(dir, COMMIT, reviewed(WORD));
  receipt(dir, receiptBody());
  blocked(dir, COMMIT, unreviewed());
  receipt(dir, receiptBody(WORD, 'findings: 1 open'));
  blocked(dir, COMMIT, reviewed(WORD));
});

test('away: an amend of a commit a remote holds is blocked, an unpushed one passes', { skip: !GIT_OK }, () => {
  const { dir, git } = stands();
  passes(dir, 'git commit --amend --no-edit', reviewed(WORD));
  git('push', '-q', 'origin', 'HEAD:main');
  blocked(dir, 'git commit --amend --no-edit', reviewed(WORD), /covers no amend of a pushed commit/);
  passes(dir, COMMIT, reviewed(WORD));
  // HEAD is read before the command runs, so a command that may move it first carries no amend
  blocked(dir, 'git reset --soft HEAD && git commit --amend --no-edit', reviewed(WORD), /covers git commit alone/);
});

test('away: an amend is blocked where git cannot say whether a remote holds HEAD', { skip: !GIT_OK || process.platform === 'win32' }, () => {
  const { dir } = stands();
  const bin = fs.mkdtempSync(path.join(TMP, 'bin-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"branch -r --contains"*) exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  blocked(dir, 'git commit --amend --no-edit', reviewed(WORD), /covers no amend of a pushed commit/, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
});

test('away: no push, and no commit chained with one', { skip: !GIT_OK }, () => {
  const { dir, git } = stands();
  git('push', '-q', '-u', 'origin', 'HEAD:main');
  git('commit', '-qm', 'ahead');
  const head = git('rev-parse', 'HEAD');
  const push = `VERIFIED the release\nauthorized: "${WORD}"\nhead: ${head}\nspec: 1 commit\nlive-probe: ran\nfindings: none\n`;
  receipt(dir, push, 'PUSH-GATE');
  blocked(dir, 'git push', reviewed(WORD));
  blocked(dir, `${COMMIT} && git push`, reviewed(WORD));
  // a push the user did ask for leaves the commit beside it to them as well
  receipt(dir, push.replace(WORD, 'push it'), 'PUSH-GATE');
  fs.writeFileSync(path.join(dir, 'a.txt'), `${forty()}\n${forty()}\n`);
  git('add', 'a.txt');
  receipt(dir, receiptBody().replace('over 3', 'over 1'));
  blocked(dir, `${COMMIT} && git push`, reviewed(WORD, 'push it'), /auto-run on away covers git commit alone/);
});

test('away: a git call the reader cannot read is no plain commit', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  blocked(dir, 'git $SUB -m x', reviewed(WORD));
  // with the publish half switched off, the commit half alone holds it
  blocked(dir, 'git $SUB -m x', reviewed(WORD), /auto-run on away covers git commit alone/, { ALFRED_CODE_HOOKS_OFF: 'guard-ungated-commit:push' });
  blocked(dir, `${COMMIT} && git push`, reviewed(WORD), /auto-run on away covers git commit alone/, { ALFRED_CODE_HOOKS_OFF: 'guard-ungated-commit:push' });
});

test('away: a merge and a tag are judged as with the mode off', { skip: !GIT_OK }, () => {
  const on = stands();
  const off = stands(null);
  for (const command of ['git merge side', 'git tag v1'])
    assert.strictEqual(gate(on.dir, command, reviewed(WORD)).status, gate(off.dir, command, reviewed(WORD)).status, command);
});

test('away: a newer do not commit of the user takes it back', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  blocked(dir, COMMIT, reviewed(WORD, 'do not commit'));
  blocked(dir, COMMIT, reviewed(WORD, 'do not commit', 'now fix the other test'), /taken back/);
  passes(dir, COMMIT, reviewed(WORD, 'do not commit', 'commit it'));
});

test('the word counts only from the mode file the typed switch wrote', { skip: !GIT_OK }, () => {
  for (const mode of [saved(''), saved('present'), saved('away', '0'), null])
    blocked(stands(mode).dir, COMMIT, reviewed(WORD), NOT_AWAY);
  const exported = stands(saved(''));
  blocked(exported.dir, COMMIT, reviewed(WORD), NOT_AWAY, { [WHO]: 'away', [RUN]: '1' });
  const tracked = stands();
  tracked.git('add', '-f', '.claude/settings.local.json');
  tracked.git('commit', '-qm', 'mode', '.claude/settings.local.json');
  blocked(tracked.dir, COMMIT, reviewed(WORD), NOT_AWAY);
});

test('unattended: a typed away stands, a typed present does not', { skip: !GIT_OK }, () => {
  const unattended = { ALFRED_CODE_UNATTENDED: '1' };
  passes(stands().dir, COMMIT, reviewed(WORD), unattended);
  blocked(stands(saved('present')).dir, COMMIT, reviewed(WORD), NOT_AWAY, unattended);
});

test('a trivial commit takes the same receipt, and a do not commit still holds it', { skip: !GIT_OK }, () => {
  const small = (mode: Env): Repo => stands(mode, 'seed\nx\n');
  const { dir } = small(AWAY);
  passes(dir, COMMIT, reviewed());
  passes(dir, COMMIT, reviewed(WORD));
  blocked(dir, COMMIT, reviewed(WORD, 'do not commit'));
  blocked(dir, `${COMMIT} && git push`, reviewed(WORD));
  blocked(small(saved('present')).dir, COMMIT, reviewed(WORD));
});

// The publish half off, so the commit half alone decides each call below.
const NO_PUSH_GATE = { ALFRED_CODE_HOOKS_OFF: 'guard-ungated-commit:push' };
const SHAPE = /covers git commit alone/;
const OUTSIDE_SHAPE = [
  'git commit -m x && git send-pack origin main', 'git commit -m x && git subtree push --prefix=a origin main', 'git commit -m x && git lfs push origin main',
  'git commit -m x && npm publish', 'git commit -m x && ./release.sh', 'git commit -m x && npm run lint', 'git commit -m x && git switch side',
  'git checkout side && git commit -m x', 'git commit -m x; git reset --soft HEAD~1', 'git rebase side && git commit -m x', 'git cherry-pick side && git commit -m x',
  'git merge side && git commit -m x', 'git commit -m x && git tag v1', 'git update-ref refs/heads/z HEAD && git commit -m x', 'git -c user.name=a commit -m x',
  'git -c alias.z=push commit -m x', 'GIT_DIR=.git git commit -m x', 'GIT_WORK_TREE=. git commit -m x', 'git --git-dir=.git commit -m x',
  'git --work-tree=. commit -m x', 'git commit -m "$MSG"', 'git commit -m "`date`"', 'git commit $A -m x', 'git commit ${A:---amend} -m x',
  'echo --amend | xargs git commit -m x', 'git commit -m x --no-verify', 'git commit -n -m x', 'git commit -nm x', 'git commit --no-veri -m x',
  'git commit -m x > out.txt', 'git add *.txt && git commit -m x', 'git commit -m x & git status', 'git commit -m x || git status',
  'git commit -F - <<E\nx\nE', "git commit -F - <<'E'\nx\nE\nnpm publish", 'git commit -m "$(cat <<\'E\'\nx\nE)\nnpm publish\nE\n)"',
  'git diff --output=x.patch && git commit -m x', 'git branch z && git commit -m x', 'bash -c "git commit -m x"',
];

test('away: a call outside the closed shape gets the answer it got before the word', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  const reads = reviewed(WORD);
  const let_through = OUTSIDE_SHAPE.filter((command) => !SHAPE.test(gate(dir, command, reads, NO_PUSH_GATE).stderr));
  assert.deepStrictEqual(let_through, []);
});

test('away: PowerShell reads its own words', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  const transcript = reviewed(WORD);
  const run = (command: string) => (fresh(dir), runIn('guard-ungated-commit.js', { session_id: 's', cwd: dir, tool_name: 'PowerShell', tool_input: { command }, transcript_path: transcript }, {
    cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...NO_PUSH_GATE },
  }));
  assert.strictEqual(run('git add a.txt b.txt; git commit -m "x"').status, 0);
  // a comma makes a list whose items reach git as words of their own, and a backslash is no escape inside quotes
  for (const command of ['git commit -m x,--no-verify', 'git commit -m "a\\"; npm publish; \\""', 'git commit -m ’a’']) assert.match(run(command).stderr, SHAPE, command);
});

// A call of the other shell tool, with the publish half off.
const otherShell = (dir: string, command: string, transcript: string) =>
  (fresh(dir), runIn('guard-ungated-commit.js', { session_id: 's', cwd: dir, tool_name: 'PowerShell', tool_input: { command }, transcript_path: transcript }, {
    cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...NO_PUSH_GATE },
  }));

test('away: bash 3.2 may end a message at a parenthesis, so the text behind one stays plain', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  const reads = reviewed(WORD);
  const message = (body: string): string => `git commit -m "$(cat <<'E'\n${body}\nE\n)"`;
  blocked(dir, message('x)"; npm publish; echo "('), reads, SHAPE, NO_PUSH_GATE);
  for (const body of ['a) $HOME', 'a) `id`', 'a)\nb "c"']) blocked(dir, message(body), reads, /git commit -m '<message>' \(or -F - <<'E'\)/, NO_PUSH_GATE);
  for (const body of ['a "b" $c `d` (e)', "a) it's done"]) passes(dir, message(body), reads, NO_PUSH_GATE);
});

test('away: the stop-parsing word stops a call of the other shell', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  const reads = reviewed(WORD);
  for (const command of ["git log --% ' | npm publish '\r\ngit commit -m x", 'echo a --% ; git commit -m x']) assert.match(otherShell(dir, command, reads).stderr, SHAPE, command);
  // the other shell has no heredoc to be offered
  assert.doesNotMatch(otherShell(dir, 'git commit -m x; npm publish', reads).stderr, /<<'E'/);
  assert.strictEqual(otherShell(dir, 'git add a.txt &&\r\ngit commit -m x', reads).status, 0);
});

test('away: a cd counts only where the whole call depends on it', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  fs.mkdirSync(path.join(dir, 'web'));
  const sibling = path.join(path.dirname(dir), 'sibling');
  inside(sibling);
  const reads = reviewed(WORD);
  fresh(sibling); fresh(dir);
  blocked(sibling, `grep zzz a.txt && cd ${dir}; git commit -m x`, reads, SHAPE, { CLAUDE_PROJECT_DIR: dir, ...NO_PUSH_GATE });
  for (const command of [
    'cd web; git commit -m x', 'cd web\ngit commit -m x', 'git status && cd web && git commit -m x', 'cd web && git add .; git commit -m x',
    'cd web && git commit -m x\r\n', 'git commit -m x\r\n', 'cd web | cat && git commit -m x',
  ]) blocked(dir, command, reads, SHAPE, NO_PUSH_GATE);
  passes(dir, "cd web &&\ngit add . && git commit -F - <<'E'\nx\nE", reads, NO_PUSH_GATE);
});

test('away: a cd a search path may send elsewhere stops the word', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  fs.mkdirSync(path.join(dir, 'web'));
  const reads = reviewed(WORD);
  const env = { CDPATH: path.dirname(dir), ...NO_PUSH_GATE };
  blocked(dir, 'cd web && git commit -m x', reads, SHAPE, env);
  const web = path.join(dir, 'web');
  for (const command of ['cd ./web && git commit -m x', `cd ${barePath(web)} && git commit -m x`, `cd '${web}' && git commit -m x`]) passes(dir, command, reads, env);
});

test('away: more words that take the commit back, and talk of commits that does not', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  for (const no of ['please avoid committing', 'skip the commits', 'commits can wait', 'leave the commits to me', 'no commits, please', 'stop committing for now'])
    blocked(dir, COMMIT, reviewed(WORD, no, 'now fix the other test'), /auto-run on away typed again gives the word back/);
  for (const talk of ['why are there no commits since noon?', 'no commit message needs a ticket'])
    passes(dir, COMMIT, reviewed(WORD, talk, 'now fix the other test'));
});

test('away: a configured alias stays stopped', { skip: !GIT_OK }, () => {
  const { dir, git } = stands();
  git('config', 'alias.fix', 'commit --amend --no-edit');
  blocked(dir, 'git fix', reviewed(WORD), SHAPE);
});

test('away: the everyday shapes pass', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  fs.writeFileSync(path.join(dir, 'msg.txt'), 'feat: x\n');
  fs.mkdirSync(path.join(dir, 'web'));
  for (const command of [
    'git add a.txt b.txt && git commit -m "x"',
    'git commit -m "$(cat <<\'EOF\'\nfeat: x\n\nit\'s $HOME and `tick`\nEOF\n)"',
    "git commit -F - <<'E'\nfeat: x\nE",
    'git commit -F msg.txt',
    'cd web && git add . && git commit -m x',
    'git status --short; git commit -m x; git log --oneline -1',
    'git diff --stat | head -5 &&\ngit commit -am x',
  ]) passes(dir, command, reviewed(WORD));
});

test('away: a commit in a linked worktree or in a repository inside the project passes', { skip: !GIT_OK }, () => {
  const { dir, git } = stands();
  const tree = path.join(path.dirname(dir), 'tree');
  git('worktree', 'add', '-q', '-b', 'other', tree);
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(tree, `${f}.txt`), forty());
  spawnSync('git', ['-C', tree, 'add', 'a.txt', 'b.txt', 'c.txt']);
  receipt(tree, receiptBody());
  const inner = path.join(dir, 'inner');
  inside(inner);
  const transcript = reviewed(WORD);
  fresh(tree); fresh(inner);
  passes(dir, `git -C ${barePath(tree)} commit -m x`, transcript);
  passes(dir, 'git -C inner commit -m x', transcript);
  passes(dir, 'cd inner && git commit -m x', transcript);
});

// A repository of its own with three staged files and a receipt for them.
function inside(at: string): void {
  spawnSync('git', ['init', '-q', '-b', 'main', at]);
  const git = (...words: string[]) => assert.strictEqual(spawnSync('git', ['-C', at, ...words]).status, 0, words.join(' '));
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(at, '.gitignore'), '.alfred/\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(at, `${f}.txt`), forty());
  git('add', 'a.txt', 'b.txt', 'c.txt');
  receipt(at, receiptBody());
}

test('away: a commit in another repository is not covered', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  const sibling = path.join(path.dirname(dir), 'sibling');
  inside(sibling);
  const other = /this project's own repository only/;
  const transcript = reviewed(WORD);
  fresh(sibling);
  blocked(dir, 'git -C ../sibling commit -m x', transcript, other);
  blocked(dir, 'cd ../sibling && git commit -m x', transcript, other);
  blocked(dir, `${COMMIT} && git -C ../sibling commit -m x`, transcript, other);
});

test('away: a typed row that cannot be read, or one too long, is a no', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  const cut = reviewed(WORD);
  fs.appendFileSync(cut, '{"type":"user","message":{"role":"user","content":"do not com\n');
  blocked(dir, COMMIT, cut, /taken back/);
  blocked(dir, COMMIT, reviewed(WORD, `fix the tests. ${'x '.repeat(600_000)}`), /taken back/);
});

test('away: a no to commits as a noun holds until a later consent', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  for (const no of ['no commits please', 'hold off on commits', 'commit nothing for now', 'no more commits']) {
    blocked(dir, COMMIT, reviewed(WORD, no, 'now fix the other test'), /taken back/);
    passes(dir, COMMIT, reviewed(WORD, no, 'commit it'));
  }
});

test('away: the switch typed after a no is the newest word, a bare on is not', { skip: !GIT_OK }, () => {
  const { dir } = stands();
  passes(dir, COMMIT, reviewed('do not commit', WORD));
  passes(dir, COMMIT, reviewed(WORD, 'do not commit', '/alfred-code:mode:auto-run on away'));
  blocked(dir, COMMIT, reviewed('do not commit', 'auto-run on'), /taken back/);
  const trivial = stands(AWAY, 'seed\nx\n');
  passes(trivial.dir, COMMIT, reviewed('do not commit', WORD));
});

test('the word is not read through a linked mode file or folder', { skip: !GIT_OK || process.platform === 'win32' }, () => {
  for (const name of ['settings.local.json', '']) {
    const { dir } = stands();
    const from = path.join(dir, '.claude', name);
    const to = path.join(path.dirname(dir), `moved${name}`);
    fs.renameSync(from, to);
    fs.symlinkSync(to, from);
    blocked(dir, COMMIT, reviewed(WORD), NOT_AWAY);
  }
});

test('a git call that untracks the mode file is a write of it', { skip: !GIT_OK }, () => {
  const { dir, git } = stands();
  const judge = (command: string) => runIn('guard-config-protection.js', { session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command } }, {
    cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  }).status;
  const commands = ['git rm --cached .claude/settings.local.json', 'git rm -r --cached .claude', 'git update-index --force-remove .claude/settings.local.json'];
  for (const command of commands) assert.strictEqual(judge(command), 0, `untracked, ${command} changes nothing`);
  git('add', '-f', '.claude/settings.local.json');
  git('commit', '-qm', 'mode', '.claude/settings.local.json');
  for (const command of commands) assert.strictEqual(judge(command), 2, command);
  for (const command of [
    "git rm --cached '*.json'", "git rm --cached ':/.claude/settings.local.json'", 'git update-index --force-remove --stdin', 'git read-tree HEAD', 'git read-tree --empty',
  ]) assert.strictEqual(judge(command), 2, command);
  assert.strictEqual(judge("git rm --cached '*.txt'"), 0);
});

test('a file the same call makes, laid onto the mode file, asks', { skip: !GIT_OK }, () => {
  const { dir } = stands({});
  const judge = (command: string) => runIn('guard-config-protection.js', { session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command } }, {
    cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
  }).status;
  for (const verb of ['mv', 'cp', 'ln -f'])
    assert.strictEqual(judge(`jq . x.json > n.json && ${verb} n.json .claude/settings.local.json`), 2, verb);
  assert.strictEqual(judge(`jq '.env.ALFRED_CODE_AUTO_RUN="1"' .claude/settings.local.json > n.json && mv n.json .claude/settings.local.json`), 2, 'the key named');
  assert.strictEqual(judge('jq . x.json > n.json && mv n.json other.json'), 0);
  const mode = '.claude/settings.local.json';
  assert.strictEqual(judge(`jq . ${mode} > n.json && mv n.json ${mode}`), 0, 'the file made from itself');
  // one shape alone is exempt: anything that may feed the new text from elsewhere asks
  for (const made of [
    `jq --slurpfile a n.json . ${mode}`, `sed -f s.sed ${mode}`, `jq --arg k "$K"_RUN '.env[$k]="1"' ${mode}`, `jq -s '.[0] * .[1]' ${mode} n.json`,
    `jq 'input' ${mode}`, `jq '.env + env' ${mode}`,
  ]) assert.strictEqual(judge(`${made} > n2.json && mv n2.json ${mode}`), 2, made);
});
