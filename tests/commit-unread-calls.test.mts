// Three calls the commit gate let through unjudged: an alias made on the command line, a folder that is not where the text
// puts it, and a repository git cannot read.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { forty, runIn } from './auto-run-fixture.mts';

isolateHookSuite({ ownTmp: true });
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'commit-unread-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const GIT_OK = spawnSync('git', ['--version']).status === 0;

const transcript = path.join(TMP, 'transcript.jsonl');
fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'fix the test' } })}\n`);

// A repository with a large change staged and no receipt, so a commit the gate judges is blocked.
function staged(at: string): string {
  fs.mkdirSync(at, { recursive: true });
  const git = (...words: string[]) => assert.strictEqual(spawnSync('git', ['-C', at, ...words]).status, 0, words.join(' '));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(at, '.gitignore'), '.alfred/\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(at, `${f}.txt`), forty());
  git('add', 'a.txt', 'b.txt', 'c.txt');
  return at;
}
const base = (): string => fs.mkdtempSync(path.join(TMP, 'b-'));
const gate = (cwd: string, command: string) =>
  runIn('guard-ungated-commit.js', { session_id: 's', cwd, tool_name: 'Bash', tool_input: { command }, transcript_path: transcript }, {
    cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd },
  });
const status = (cwd: string, command: string): number | null => gate(cwd, command).status;

test('an alias made on the command line is a call nobody can read', { skip: !GIT_OK }, () => {
  const dir = staged(path.join(base(), 'repo'));
  for (const command of ["git -c alias.am='commit --amend' am", 'git -c Alias.AM=status am', 'git -c alias.ci=commit ci -m x'])
    assert.strictEqual(status(dir, command), 2, command);
  for (const command of ['git -c user.name=a status', 'git -c alias.zz=status zz']) assert.strictEqual(status(dir, command), 0, command);
});

test('a git option whose value is the next word does not hide the act', { skip: !GIT_OK }, () => {
  const dir = staged(path.join(base(), 'repo'));
  for (const act of ['commit -m x', 'push origin main'])
    for (const git of ['git --attr-source HEAD', 'A=q git --config-env user.name=A', 'git --shallow-file x'])
      assert.strictEqual(status(dir, `${git} ${act}`), 2, `${git} ${act}`);
  assert.strictEqual(status(dir, 'git --attr-source HEAD status'), 0);
});

test('an alias made by its command key is a call nobody can read', { skip: !GIT_OK }, () => {
  const dir = staged(path.join(base(), 'repo'));
  assert.strictEqual(status(dir, "git -c alias.zq.command='commit -m x' zq"), 2);
});

test('a call folder that is not on disk is read as the folder the shell stands in', { skip: !GIT_OK }, () => {
  const dir = staged(path.join(base(), 'repo'));
  for (const command of ['cd nodir; git commit -m x', 'git -C nodir status; git -C nodir commit -m x']) assert.strictEqual(status(dir, command), 2, command);
});

test('a -C path through a link is resolved on disk', { skip: !GIT_OK || process.platform === 'win32' }, () => {
  const top = base();
  staged(path.join(top, 'far', 'repo'));
  const here = path.join(top, 'here');
  fs.mkdirSync(path.join(here, 'repo'), { recursive: true });
  fs.mkdirSync(path.join(top, 'far', 'deep'));
  fs.symlinkSync(path.join(top, 'far', 'deep'), path.join(here, 'lnk'));
  assert.strictEqual(status(here, 'git -C lnk/../repo commit -m x'), 2);
});

test('a repository git cannot read refuses the commit and says which read failed', { skip: !GIT_OK }, () => {
  const dir = staged(path.join(base(), 'repo'));
  fs.appendFileSync(path.join(dir, '.git', 'config'), '[broken\n');
  const r = gate(dir, 'git commit -m x');
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /git rev-parse --show-toplevel/);
  assert.strictEqual(status(base(), 'git commit -m x'), 0, 'no repository: the commit fails there as well');
});
