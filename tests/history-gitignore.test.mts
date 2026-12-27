// Chat words stay out of git: a record holds its turns only where git ignores it, or no repository could commit it.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as H from '../stack/hooks/history-command.mts';
import { project, entryFile, env } from './history-session-fixture.mts';

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
const scratch = (): string => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turns-git-')); made.push(dir); return dir; };
// A git project; `ignored` gives it the data root's .gitignore, as an install does.
function repo(ignored = true): string {
  const root = project();
  made.push(root);
  if (ignored) {
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', '.gitignore'), '/*\n');
  }
  return root;
}
function transcriptOf(word: string): string {
  const file = path.join(scratch(), 't.jsonl');
  const rows = [{ type: 'user', origin: { kind: 'human' }, message: { content: `${word} question` } }, { type: 'assistant', message: { content: [{ type: 'text', text: `${word} answer` }] } }];
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row) + '\n').join(''));
  return file;
}
const askedIn = (root: string, session: string, word: string): string[] => (H.upsert(root, { session_id: session, transcript_path: transcriptOf(word), cwd: root })?.turns || []).map((turn) => turn.asked);
const onDisk = (root: string, session: string): string => fs.readFileSync(entryFile(root, session), 'utf8');

test('the turns are saved where git ignores the record, and not where it does not', () => {
  assert.deepStrictEqual(askedIn(repo(), 'g1', 'ignored'), ['ignored question']);
  const open = repo(false);
  assert.deepStrictEqual(askedIn(open, 'g2', 'zebra'), []);
  assert.doesNotMatch(onDisk(open, 'g2'), /zebra|"turns"|"transcript"/);
});

test('turns already saved leave the record when git stops ignoring it', () => {
  const root = repo();
  assert.deepStrictEqual(askedIn(root, 'g3', 'zebra'), ['zebra question']);
  fs.rmSync(path.join(root, '.alfred', '.gitignore'));
  assert.deepStrictEqual(askedIn(root, 'g3', 'later'), []);
  assert.doesNotMatch(onDisk(root, 'g3'), /zebra|later|"turns"|"transcript"/);
});

test('with no repository the turns are saved: nothing can commit them', () => {
  assert.deepStrictEqual(askedIn(scratch(), 'g4', 'zebra'), ['zebra question']);
});

test('where git cannot say, the record is written without turns', () => {
  const root = repo();
  fs.appendFileSync(path.join(root, '.git', 'config'), '\n[broken\n');
  assert.deepStrictEqual(askedIn(root, 'g5', 'zebra'), []);
  assert.doesNotMatch(onDisk(root, 'g5'), /zebra/);
});

// ---- fix round 1: older records, a slow git, an inherited GIT_DIR
const cli = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'history-session.js');
const start = (root: string): void => {
  const got = spawnSync(process.execPath, [cli], { cwd: root, env: env(root), input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'now', cwd: root }), encoding: 'utf8' });
  assert.strictEqual(got.status, 0, got.stderr);
};

test('a session start takes the turns out of every record where git stops ignoring the folder', () => {
  const root = repo();
  askedIn(root, 'o1', 'zebra');
  askedIn(root, 'o2', 'yak');
  start(root);
  assert.match(onDisk(root, 'o1'), /zebra/, 'an ignored folder keeps them');
  fs.rmSync(path.join(root, '.alfred', '.gitignore'));
  fs.writeFileSync(path.join(path.dirname(entryFile(root, 'o1')), 'broken.json'), '{');
  start(root);
  for (const session of ['o1', 'o2']) assert.doesNotMatch(onDisk(root, session), /zebra|yak|"turns"|"transcript"/, session);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(entryFile(root, 'o1'))).filter((name) => name.endsWith('.tmp')), []);
});

test('a record is the owner\'s alone to read', { skip: process.platform === 'win32' }, () => {
  const root = repo();
  askedIn(root, 'm1', 'zebra');
  assert.strictEqual(fs.statSync(entryFile(root, 'm1')).mode & 0o777, 0o600);
});

test('a git that answers too late leaves the saved record as it is', { skip: process.platform === 'win32' }, () => {
  const root = repo();
  askedIn(root, 't1', 'zebra');
  const before = onDisk(root, 't1');
  const bin = scratch();
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *check-ignore*) exec sleep 3;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
  const was = process.env['PATH'];
  process.env['PATH'] = `${bin}${path.delimiter}${was}`;
  try { assert.deepStrictEqual(askedIn(root, 't1', 'later'), ['zebra question']); }
  finally { process.env['PATH'] = was; }
  assert.strictEqual(onDisk(root, 't1'), before);
});

test('an inherited GIT_DIR does not answer for the record\'s own repository', () => {
  const other = repo(false);
  const root = repo();
  process.env['GIT_DIR'] = path.join(other, '.git');
  process.env['GIT_WORK_TREE'] = other;
  try { assert.deepStrictEqual(askedIn(root, 'e1', 'zebra'), ['zebra question']); }
  finally { delete process.env['GIT_DIR']; delete process.env['GIT_WORK_TREE']; }
});
