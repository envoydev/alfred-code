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
  blocked(dir, 'git reset --soft HEAD && git commit --amend --no-edit', reviewed(WORD), /covers no amend of a pushed commit/);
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
