#!/usr/bin/env node
// Suite for scripts/guard-data-class-replay.mts: a synthetic transcript with a known answer, so it needs no session data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { realLong } from '../scripts/test-paths.mts';
import * as judges from '../stack/hooks/guard-data-class-command.mts';
import { readHead as replayReadHead } from '../scripts/guard-data-class-replay/effects.mts';

interface ToolRow { type: string; cwd: string; message: { content: { type: string; id: string; name: string; input: Record<string, unknown> }[] } }
interface Report { transcripts: number; reads: number; asks: Record<string, number>; queries: Record<string, number>; denies: number; judgedWithRepo: number; judgedShapeOnly: number; unjudged: number; noText: number; unreadable: number }

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'guard-data-class-replay.mts');
const PRIVATE_NAME = 'applyDiscount';
const CSV_BYTES = 200 * 1024;

const made: string[] = [];
function tempDir(prefix: string): string {
  const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function gitIn(dir: string, ...argv: string[]): void {
  const r = spawnSync('git', argv, { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

function repoWith(file: string, text: string): string {
  const dir = tempDir('replay-repo-');
  gitIn(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, file), text);
  gitIn(dir, 'add', file);
  return dir;
}

const toolRow = (id: string, name: string, input: Record<string, unknown>, cwd: string): ToolRow => ({ type: 'assistant', cwd, message: { content: [{ type: 'tool_use', id, name, input }] } });

function replay(rows: ToolRow[], ...extra: string[]) {
  return replayWith({}, rows, ...extra);
}

function replayWith(env: Record<string, string>, rows: ToolRow[], ...extra: string[]) {
  const root = tempDir('replay-root-');
  fs.mkdirSync(path.join(root, 'project'));
  fs.writeFileSync(path.join(root, 'project', 'session.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root, ...extra], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: r.stdout, report: (r.status === 0 ? JSON.parse(r.stdout) : null) as Report, err: r.stderr };
}

function fixtureRows() {
  const data = tempDir('replay-data-');
  const csv = path.join(data, 'sales.csv');
  fs.writeFileSync(csv, 'a,b\n'.repeat(CSV_BYTES / 4));
  const appRepo = repoWith('cart.js', `function ${PRIVATE_NAME}(total) {\n  return total;\n}\n`);
  const nextRepo = repoWith('page.js', 'export async function getServerSideProps() {}\n');
  return [
    toolRow('t1', 'Read', { file_path: csv }, data),
    toolRow('t2', 'WebSearch', { query: `${PRIVATE_NAME} rounding` }, appRepo),
    toolRow('t3', 'WebSearch', { query: 'node fs.rmSync maxRetries' }, appRepo),
    toolRow('t4', 'WebSearch', { query: 'getServerSideProps redirect' }, nextRepo),
  ];
}

test('replay counts a data dump read as an ask and a project name in a query as a deny', () => {
  const samples = path.join(tempDir('replay-out-'), 'samples.txt');
  const { status, report, out } = replay(fixtureRows(), '--samples', samples);
  assert.equal(status, 0);
  assert.equal(report.transcripts, 1);
  assert.equal(report.reads, 1);
  assert.equal(report.asks['dump-size'], 1);
  assert.equal(report.queries.WebSearch, 3);
  assert.equal(report.denies, 1);
  assert.equal(report.judgedWithRepo, 3);
  assert.equal(report.judgedShapeOnly, 0);
  assert.equal(report.unjudged, 0);
  assert.ok(!out.includes(PRIVATE_NAME), 'stdout carries no query text');
  assert.match(fs.readFileSync(samples, 'utf8'), new RegExp(PRIVATE_NAME));
});

test('replay judges a query by shape alone when the recorded folder is gone', () => {
  const gone = path.join(os.tmpdir(), 'replay-gone-' + process.pid);
  const { report } = replay([toolRow('g1', 'WebSearch', { query: `${PRIVATE_NAME} rounding` }, gone)]);
  assert.equal(report.judgedShapeOnly, 1);
  assert.equal(report.judgedWithRepo, 0);
  assert.equal(report.denies, 0);
});

test('replay counts a repeated tool call once and skips a line that does not parse', () => {
  const rows = fixtureRows().slice(0, 1);
  const root = tempDir('replay-root-');
  const file = path.join(root, 'session.jsonl');
  fs.writeFileSync(file, [JSON.stringify(rows[0]), '{"tool_use": broken', JSON.stringify(rows[0])].join('\n') + '\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const report: Report = JSON.parse(r.stdout);
  assert.equal(report.reads, 1);
  assert.equal(report.unreadable, 0, 'the line that does not parse is skipped, not the transcript');
});

test('replay counts a Read of a missing file and gives it no verdict', () => {
  const { report } = replay([toolRow('m1', 'Read', { file_path: path.join(os.tmpdir(), 'replay-missing.csv') }, os.tmpdir())]);
  assert.equal(report.reads, 1);
  assert.equal(Object.values(report.asks).reduce((a, b) => a + b, 0), 0);
});

const queryTotal = (report: Report) => Object.values(report.queries).reduce((a, b) => a + b, 0);
const coverageTotal = (report: Report) => report.judgedWithRepo + report.judgedShapeOnly + report.unjudged + report.noText;
const posixOnly = process.platform === 'win32' ? { skip: 'needs a POSIX shell script as git' } : {};

test('replay skips an unreadable transcript, counts it and prints no path', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () => {
  const root = tempDir('replay-root-');
  const lockedFile = path.join(root, 'locked.jsonl');
  fs.writeFileSync(path.join(root, 'open.jsonl'), JSON.stringify(toolRow('u1', 'Read', { file_path: path.join(root, 'none.csv') }, root)) + '\n');
  fs.writeFileSync(lockedFile, '{}\n');
  fs.chmodSync(lockedFile, 0o000);
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  fs.chmodSync(lockedFile, 0o600);
  assert.equal(r.status, 0);
  const report: Report = JSON.parse(r.stdout);
  assert.equal(report.unreadable, 1);
  assert.equal(report.reads, 1);
  assert.equal(report.transcripts, 2);
  assert.ok(!r.stderr.includes(root) && !r.stdout.includes(root), 'no path is printed');
});

test('replay partitions the coverage counts over every query', () => {
  const gone = path.join(os.tmpdir(), 'replay-gone-' + process.pid);
  const rows = fixtureRows().concat([
    toolRow('p1', 'WebFetch', { url: 'https://docs.example.com/page' }, gone),
    toolRow('p2', 'WebSearch', { query: 'plain question' }, gone),
    toolRow('p3', 'WebFetch', { url: 'https://docs.example.com/search?q=rounding' }, gone),
  ]);
  const { report } = replay(rows);
  assert.equal(report.noText, 1);
  assert.equal(report.judgedShapeOnly, 2);
  assert.equal(coverageTotal(report), queryTotal(report));
});

test('replay counts a missing git as shape-only, in no other bucket', () => {
  const appRepo = repoWith('cart.js', `function ${PRIVATE_NAME}(total) {}\n`);
  const noGit = tempDir('replay-nogit-');
  const { report } = replayWith({ PATH: noGit }, [toolRow('n1', 'WebSearch', { query: `${PRIVATE_NAME} rounding` }, appRepo)]);
  assert.equal(report.judgedShapeOnly, 1);
  assert.equal(report.judgedWithRepo, 0);
  assert.equal(report.unjudged, 0);
  assert.equal(coverageTotal(report), queryTotal(report));
});

test('replay counts a git call that fails as unjudged only', posixOnly, () => {
  const appRepo = repoWith('cart.js', `function ${PRIVATE_NAME}(total) {}\n`);
  const fakeGit = tempDir('replay-fakegit-');
  fs.writeFileSync(path.join(fakeGit, 'git'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
  const { report } = replayWith({ PATH: fakeGit }, [toolRow('f1', 'WebSearch', { query: `${PRIVATE_NAME} rounding` }, appRepo)]);
  assert.equal(report.unjudged, 1);
  assert.equal(report.judgedWithRepo, 0);
  assert.equal(report.judgedShapeOnly, 0);
  assert.equal(coverageTotal(report), queryTotal(report));
});

test('replay fails with exit 1 and names no path when the root cannot be read', () => {
  const gone = path.join(os.tmpdir(), 'replay-no-root-' + process.pid);
  const result = spawnSync(process.execPath, [SCRIPT, '--root', gone], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /replay failed: the transcripts root cannot be read/);
  assert.ok(!result.stderr.includes(gone), 'no path is printed');
});

test('replay fails with exit 1 on a command line it cannot read, and writes no samples file', () => {
  const samples = path.join(tempDir('replay-out-'), 'samples.txt');
  for (const [extra, said] of [
    [['--samples'], '--samples needs a value'],
    [['--samples', '--sample-limit', '2'], '--samples needs a value'],
    [['--samples', samples, '--sample-limit', 'many'], '--sample-limit needs a whole number'],
    [['--samples', samples, '--limit', '2'], 'unknown argument'],
    [['--root', samples], '--root is given twice'],
  ] satisfies [string[], string][]) {
    const { status, out, err } = replay(fixtureRows(), ...extra);
    assert.equal(status, 1, extra[0]);
    assert.equal(out, '');
    assert.ok(err.includes(`replay failed: ${said}`), err);
    assert.ok(!err.includes(samples), 'no path is printed');
  }
  assert.equal(fs.existsSync(samples), false);
});

test('replay keeps --sample-limit evenly spaced samples of each kind, each line naming its kind, tool and finding', () => {
  const data = tempDir('replay-data-');
  const csv = path.join(data, 'sales.csv');
  fs.writeFileSync(csv, 'a,b\n'.repeat(CSV_BYTES / 4));
  const appRepo = repoWith('cart.js', `function ${PRIVATE_NAME}(total) {\n  return total;\n}\n`);
  const queries = ['first', 'second', 'third'].map((word, at) => toolRow(`s${at}`, 'WebSearch', { query: `${PRIVATE_NAME} ${word}` }, appRepo));
  const samples = path.join(tempDir('replay-out-'), 'samples.txt');
  const { status, report } = replay([toolRow('s-read', 'Read', { file_path: csv }, data), ...queries], '--samples', samples, '--sample-limit', '2');
  assert.equal(status, 0);
  assert.equal(report.denies, 3);
  assert.deepEqual(fs.readFileSync(samples, 'utf8').split('\n'), [
    `deny\tWebSearch\tnames=1\t${PRIVATE_NAME} first`,
    `deny\tWebSearch\tnames=1\t${PRIVATE_NAME} second`,
    `ask\tRead\tdump-size\t.csv ${CSV_BYTES} bytes`,
    '',
  ]);
});

test('S21-3: the replay reads a file head as the guard does', () => {
  const dir = tempDir('replay-head-');
  const file = path.join(dir, 'big.csv');
  fs.writeFileSync(file, 'a,b\n'.repeat(Math.ceil((judges.HEAD_BYTES * 2) / 4)));
  assert.ok(fs.statSync(file).size > judges.HEAD_BYTES, 'the file is larger than one head');
  const head = judges.readHead(file, judges.HEAD_BYTES);
  assert.equal(typeof head, 'string');
  assert.equal(replayReadHead(file), head);
  assert.equal(replayReadHead(path.join(dir, 'missing.csv')), judges.readHead(path.join(dir, 'missing.csv'), judges.HEAD_BYTES), 'an unreadable file reads as undefined on both');
});
