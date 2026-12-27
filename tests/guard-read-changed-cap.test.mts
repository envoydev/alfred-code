#!/usr/bin/env node
// Behavior tests for the range cap of guard-read-whole-file.js on a file that changed since the actor last read it: the
// ranges of a file being worked on are not counted against the cap. A touch, another file, another actor and a file not
// read before keep it. A file that the card of a task in progress names is past it too (a port reads whole files).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { planFolder } from './plan-folder-fixture.mts';

isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-read-whole-file.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-changed-cap-')));
const ROOT = fs.mkdtempSync(path.join(TMP, 'root-'));
process.env.CLAUDE_PROJECT_DIR = ROOT;
process.env.ALFRED_CODE_DOCS_PATH = path.join(TMP, 'ledger');

const git = (...args: string[]) => assert.equal(spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: ROOT, encoding: 'utf8' }).status, 0, args.join(' '));
git('init', '-q');
const run = (payload: Record<string, unknown>) => legacyBlock(spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), encoding: 'utf8', cwd: ROOT, env: process.env }));
const sid = () => `cc-${Math.random().toString(36).slice(2)}`;
const read = (file: string, session_id: string, offset: number, end: number, extra: Record<string, string> = {}) =>
  run({ tool_name: 'Read', tool_input: { file_path: file, offset, limit: end - offset + 1 }, session_id, ...extra });

// A committed file of its own per case: the cap is kept per file and version, and a file git does not hold yet is never capped.
const committed = (rel: string) => {
  const file = path.join(ROOT, rel);
  fs.writeFileSync(file, Array.from({ length: 1000 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
  git('add', rel);
  git('commit', '-q', '-m', rel);
  return file;
};
let made = 0;
const readTwice = (session_id: string, extra: Record<string, string> = {}) => {
  const file = committed(`work${made++}.ts`);
  assert.equal(read(file, session_id, 1, 300, extra).status, 0);
  assert.equal(read(file, session_id, 301, 600, extra).status, 0, 'the second range fills the cap');
  return file;
};
const edit = (file: string) => fs.appendFileSync(file, 'const added = 1;\n');
const capped = (r: { status: number | null, stderr: string }, why: string) => { assert.equal(r.status, 2, why); assert.match(r.stderr, /ranged reads of/, why); };

test('a file changed since this actor read it is read past the range cap', () => {
  const s = sid();
  const file = readTwice(s);
  edit(file);
  assert.equal(read(file, s, 1, 600).status, 0);
  assert.equal(read(file, s, 601, 800).status, 0, 'past 60% of the changed file');
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: `sed -n 801,900p ${file}` }, session_id: s, cwd: ROOT }).status, 0, 'a shell span too');
});

test('a file only touched, never read before, or changed for another actor keeps the cap', () => {
  const s = sid();
  const touched = readTwice(s);
  fs.utimesSync(touched, new Date(), new Date(Date.now() + 60_000));
  assert.equal(read(touched, s, 1, 600).status, 0);
  capped(read(touched, s, 601, 800), 'a touch is no edit');

  const other = readTwice(s);
  edit(touched);
  capped(read(other, s, 601, 800), 'another file changed');

  const mine = readTwice(s);
  edit(mine);
  const seat = { agent_id: 'a1', agent_type: 'general-purpose' };
  assert.equal(read(mine, s, 1, 600, seat).status, 0);
  capped(read(mine, s, 601, 800, seat), 'a seat that did not read the old version');

  const fresh = committed('fresh.ts');
  edit(fresh);
  assert.equal(read(fresh, s, 1, 600).status, 0);
  capped(read(fresh, s, 601, 800), 'no read before the change');
});

test('a file the card of a task in progress names in full is read past the cap', () => {
  const [named, other, later] = ['port/named.ts', 'port/other.ts', 'port/later.ts'].map((rel) => { fs.mkdirSync(path.join(ROOT, 'port'), { recursive: true }); return committed(rel); }) as [string, string, string];
  const plan = planFolder(ROOT, 'port', { cards: 2, approve: true, start: ['1'] });
  const home = path.join(process.env.ALFRED_CODE_DOCS_PATH as string, 'work', 'plans', 'port');
  fs.cpSync(plan.dir, home, { recursive: true });
  const md = path.join(home, 'port.md');
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8')
    .replace('### Task 1 - slice 1\n', '### Task 1 - slice 1\n\n- files: `port/named.ts` (modify) - the port, port (read)\n')
    .replace('### Task 2 - slice 2\n', '### Task 2 - slice 2\n\n- files: `port/later.ts` (modify) - next\n'));
  const past = (file: string) => {
    const s = sid();
    assert.equal(read(file, s, 1, 300).status, 0);
    assert.equal(read(file, s, 301, 600).status, 0);
    return read(file, s, 601, 800);
  };
  assert.equal(past(named).status, 0, 'the card of the task in progress names it');
  capped(past(other), 'a file no card names');
  capped(past(later), 'the card of a task not begun');
  fs.rmSync(home, { recursive: true });
  capped(past(named), 'no plan');
});
