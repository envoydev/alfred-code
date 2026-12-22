#!/usr/bin/env node
// Behavior tests for the read guard's range cap across a compaction, and for a listing substitution whose find names one
// file. The hooks run as their own processes, from the entry files a settings.json names.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-compact-find-')));
const ROOT = fs.mkdtempSync(path.join(TMP, 'root-'));
process.env.CLAUDE_PROJECT_DIR = ROOT;
process.env.ALFRED_CODE_DOCS_PATH = path.join(TMP, 'ledger');

const hook = (file: string, payload: unknown) => legacyBlock(spawnSync(process.execPath, [path.join(HOOKS, file)], { input: JSON.stringify(payload), encoding: 'utf8', cwd: ROOT, env: process.env }));
const put = (rel: string, lineCount: number): string => {
  const file = path.join(ROOT, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Array.from({ length: lineCount }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
  return file;
};
const big = put('src/big.ts', 1000);
put('src/Invoice.cs', 20);
put('src/Ledger.cs', 900);
put('src/NOTES.md', 20);

const sid = () => `cf-${Math.random().toString(36).slice(2)}`;
const read = (session_id: string, offset: number, end: number, extra: Record<string, string> = {}) =>
  hook('guard-read-whole-file.js', { tool_name: 'Read', tool_input: { file_path: big, offset, limit: end - offset + 1 }, session_id, ...extra });
const start = (session_id: string, source: string, extra: Record<string, string> = {}) =>
  hook('guard-fresh-session-start.js', { hook_event_name: 'SessionStart', source, session_id, cwd: ROOT, ...extra });
const twoHalves = (session_id: string, extra: Record<string, string> = {}) => {
  assert.equal(read(session_id, 1, 300, extra).status, 0, 'the first range');
  assert.equal(read(session_id, 301, 600, extra).status, 0, 'the second range fills the cap');
};
const capped = (run: { status: number | null, stderr: string }, why: string) => {
  assert.equal(run.status, 2, why);
  assert.match(run.stderr, /ranged reads of/, why);
};

test('pin: a third range past 60% of the file is capped', () => {
  const s = sid();
  twoHalves(s);
  capped(read(s, 601, 800), 'no compaction');
});

test('the cap restarts when the session is compacted', () => {
  const s = sid();
  twoHalves(s);
  assert.equal(start(s, 'compact').status, 0);
  assert.equal(read(s, 601, 800).status, 0);
});

test('pin: a resume does not restart the cap', () => {
  const s = sid();
  twoHalves(s);
  start(s, 'resume');
  capped(read(s, 601, 800), 'resume');
});

test("pin: a seat's own compaction leaves the main session's count", () => {
  const s = sid();
  twoHalves(s);
  start(s, 'compact', { agent_id: 'a1' });
  capped(read(s, 601, 800), "a seat's compaction");
});

test("pin: the main session's compaction leaves a seat's count", () => {
  const s = sid();
  const seat = { agent_id: 'a2', agent_type: 'general-purpose' };
  twoHalves(s, seat);
  start(s, 'compact');
  capped(read(s, 601, 800, seat), 'the seat');
});

test('ranges that pass 60% again after the compaction are capped', () => {
  const s = sid();
  twoHalves(s);
  start(s, 'compact');
  assert.equal(read(s, 601, 800).status, 0);
  assert.equal(read(s, 1, 300).status, 0);
  capped(read(s, 301, 600), 'past the cap again');
});

const shell = (command: string) => hook('guard-read-whole-file.js', { tool_name: 'Bash', tool_input: { command }, session_id: sid(), cwd: ROOT });

test('a substitution whose find names one small file passes', () => {
  for (const command of ["cat $(find . -name 'Invoice.cs')", 'cat `find src -type f -iname invoice.cs 2>/dev/null`']) {
    const run = shell(command);
    assert.equal(run.status, 0, `${command}\n${run.stderr}`);
  }
});

test('a substitution whose find names one large file is sized and blocked', () => {
  const run = shell("cat $(find . -name 'Ledger.cs')");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Ledger\.cs whole - 900 lines/);
});

test('pin: every other listing substitution stays a sweep', () => {
  for (const command of [
    "cat $(find . -name '*.cs')",
    "cat $(find . -name Invoice.cs -o -name '*.ts')",
    "cat $(find . -name 'NOTES.md')",
    'cat $(ls *.cs)',
    // a second substitution, a find that prints more than its one name, and a start point the guard cannot size
    "cat $(find . -name Invoice.cs) $(find . -name '*.ts')",
    'cat $(find . -print -name Invoice.cs)',
    'cat $(find . ! -name Invoice.cs)',
    'cat $(find . -not -name Invoice.cs)',
    'cat $(find . -name Invoice.cs -exec ls src {} +)',
    'cat $(find "$SRC" -name Invoice.cs)',
    'cat $(find ~/elsewhere -name Invoice.cs)',
    'cat $(find missing -name Invoice.cs)',
    'cat $(find -L . -name Invoice.cs)',
  ]) {
    const run = shell(command);
    assert.equal(run.status, 2, command);
    assert.match(run.stderr, /whole-file sweep/, command);
  }
});

const denied = (command: string) => assert.equal(shell(command).status, 2, command);

test("the find of a substitution is searched from where the shell stands at it, not where the line's cd leads", () => {
  fs.mkdirSync(path.join(ROOT, 'tests'), { recursive: true });
  put('src/small.ts', 20);
  for (const command of [
    'cat $(find . -name Ledger.cs); cd tests',
    'cat $(find . -name Ledger.cs) && cd tests',
    '(cd tests); cat $(find . -name Ledger.cs)',
    'echo "$(cd tests && pwd)"; cat $(find . -name Ledger.cs)',
    'grep "cd tests" src/NOTES.md; cat $(find . -name Ledger.cs)',
    // a cd that may not have run, one in a pipeline or in the background, and one the guard only reads as text
    'false && cd tests; cat $(find . -name Ledger.cs)',
    'cd tests | cat; cat $(find . -name Ledger.cs)',
    'cd tests & cat $(find . -name Ledger.cs)',
    "bash -c 'cd tests; cat $(find . -name Ledger.cs)'",
    'bash <<EOF\ncd tests\nEOF\ncat $(find . -name Ledger.cs)',
    'true || cd tests; cat $(find . -name Ledger.cs)',
    'if x; then cd tests; fi; cat $(find . -name Ledger.cs)',
    'cd && cat $(find . -name small.ts)',
    'eval \'cd ..\'; cat $(find . -name small.ts)',
    'cd "$X" && cat $(find . -name small.ts)',
    // a cd inside a block that is still open, or on the line after an operator
    'if false; then\ncd tests\nfi\ncat $(find . -name Ledger.cs)',
    'f() {\ncd tests\n}\ncat $(find . -name Ledger.cs)',
    'false &&\ncd tests\ncat $(find . -name Ledger.cs)',
    'while false; do\ncd tests\ndone\ncat $(find . -name Ledger.cs)',
    'false || {\ncd tests; }\ncat $(find . -name Ledger.cs)',
    'if false; then echo done; cd tests\nfi; cat $(find . -name Ledger.cs)',
    'case x in y)\ncd tests;; esac; cat $(find . -name Ledger.cs)',
  ]) denied(command);
  for (const command of ['cd src && cat $(find . -name small.ts)', 'cd src; cat $(find . -name small.ts)', 'cat $(find src -name small.ts); cd tests',
    'if true; then echo "a && b"; fi\ncd src\ncat $(find . -name small.ts)', 'for f in a; do echo {}; done; cd src && cat $(find . -name small.ts)']) {
    const run = shell(command);
    assert.equal(run.status, 0, `${command}\n${run.stderr}`);
  }
});

test('the substitution walks node_modules too, and is blocked where its matches together pass the cap', () => {
  put('node_modules/pkg/Huge.ts', 5000);
  for (let i = 0; i < 60; i++) put(`many/m${i}/Part.ts`, 300);
  denied('cat $(find . -name Huge.ts)');
  denied('cat $(find many -name Part.ts)');
  put('two/a/Pair.ts', 20);
  put('two/b/Pair.ts', 20);
  assert.equal(shell('cat $(find two -name Pair.ts)').status, 0, 'two small matches');
});

test('pin: a walk that cannot finish leaves the substitution a sweep', () => {
  const wide = path.join(ROOT, 'wide');
  fs.mkdirSync(wide);
  for (let i = 0; i <= 20000; i++) fs.writeFileSync(path.join(wide, `f${i}`), '');
  const run = shell('cat $(find wide -name Invoice.cs)');
  assert.equal(run.status, 2);
  assert.match(run.stderr, /whole-file sweep/);
});
