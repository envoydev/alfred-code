// Chat words stay out of git: a record holds its turns only where git ignores it, or no repository could commit it.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as H from '../stack/hooks/history-command.mts';
import { project, entryFile } from './history-session-fixture.mts';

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
