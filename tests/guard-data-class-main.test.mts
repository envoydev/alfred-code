#!/usr/bin/env node
// Payload suite for stack/hooks/guard-data-class.js: a JSON payload on stdin through the real file. Runs with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf, blockText } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
isolateHookSuite();

type Run = ReturnType<typeof run>;
interface Decision { hookEventName: string; permissionDecision: string; permissionDecisionReason: string; additionalContext: string }
interface LedgerRow { reason: string; detail: { mode: string; base: string; branch: string; counts: { elapsedMs: number } } }

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-data-class.js');
const BIG = 200 * 1024;
const SESSION = 'suite';
const made: string[] = [];
test.after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const git = (dir: string, ...argv: string[]) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...argv], { cwd: dir, encoding: 'utf8' }).status, 0);
function project(files: Record<string, string | Buffer> = {}): string {
  const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'data-class-')));
  made.push(dir);
  git(dir, 'init', '-q');
  put(dir, '.claude/alfred-code.stamp', 'installed');
  for (const [name, content] of Object.entries(files)) put(dir, name, content);
  return dir;
}
function put(dir: string, name: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
}
function run(dir: string, payload: Record<string, unknown>, env: Record<string, string> = {}) {
  const full = { tool_input: {}, session_id: SESSION, cwd: dir, ...payload };
  const base: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env };
  delete base.CLAUDE_CODE_ENTRYPOINT;
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(full), encoding: 'utf8', cwd: dir, env: base });
}
const read = (dir: string, file: string, extra: Record<string, unknown> = {}) => run(dir, { tool_name: 'Read', tool_input: { file_path: path.join(dir, file) }, ...extra });
const search = (dir: string, query: string, env?: Record<string, string>) => run(dir, { tool_name: 'WebSearch', tool_input: { query } }, env);
const decision = (r: Run): Decision => JSON.parse(r.stdout).hookSpecificOutput;
const silent = (r: Run) => assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
const ledger = (dir: string): LedgerRow[] => {
  const file = path.join(dir, '.alfred', 'statistics', 'hook-blocks', `${SESSION}.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};
const csvProject = () => project({ 'data/orders.csv': Buffer.alloc(BIG, 'a'), 'data/prices.xlsx': Buffer.alloc(BIG, 'a'), 'docs/contract.pdf': 'pdf' });
const codeProject = () => {
  const dir = project({
    'src/pricing.js': 'export function applyDiscount(price) { return price; }\nconst clampPercent = (p) => p;\n',
    'src/pages.js': 'export async function getServerSideProps() { return {}; }\n',
    'src/config.js': 'const maxRetries = 3;\n',
  });
  git(dir, 'add', '.');
  return dir;
};

test('an untracked 200 KB csv asks, and the reason names the size and the clear list', () => {
  const r = read(csvProject(), 'data/orders.csv');
  assert.equal(r.status, 0);
  const out = decision(r);
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, 'ask');
  assert.ok(out.permissionDecisionReason.includes('200 KB .csv'));
  assert.ok(out.permissionDecisionReason.includes('.alfred/.sensitive-paths'));
  // the helper's prompt around the guard's sentence, and the remedy for the model on a decline (final review, Minor 2)
  assert.match(out.permissionDecisionReason, /^alfred-code guard-data-class: Read of data\/orders\.csv: it looks like a data dump .*\.alfred\/\.sensitive-paths clears it for good\.\nRecommended: No, unless you meant this call/s);
  assert.match(out.additionalContext, /^A guard asked the user about this call: Read of .*If the user declined: Read of .*use a synthetic or anonymized sample/s);
});

test('dontAsk, bypassPermissions and an unattended run deny without naming the list; the modes that can answer ask', () => {
  const dir = csvProject();
  for (const r of [read(dir, 'data/orders.csv', { permission_mode: 'dontAsk' }), run(dir, { tool_name: 'Read', tool_input: { file_path: path.join(dir, 'data/orders.csv') } }, { ALFRED_CODE_UNATTENDED: '1' })]) {
    assert.deepEqual([r.status, verdictOf(r), r.stderr], [0, 'deny', ''], 'a deny is one JSON object, exit 0');
    assert.ok(blockText(r).includes('Blocked: Read of'));
    assert.ok(!blockText(r).includes('.sensitive-paths'));
  }
  for (const mode of ['default', 'auto', 'plan', 'acceptEdits']) assert.equal(decision(read(dir, 'data/orders.csv', { permission_mode: mode })).permissionDecision, 'ask', mode);
  const bypass = read(dir, 'data/orders.csv', { permission_mode: 'bypassPermissions' });
  assert.deepEqual([bypass.status, verdictOf(bypass)], [0, 'deny'], 'bypassPermissions answers no ask (canAsk replaces nobodyAnswers)');
  assert.equal(ledger(dir).at(-1)?.detail.mode, 'deny', 'the ledger row names the deny');
});

test('a cleared line, a part off and the whole hook off keep a read silent', () => {
  const dir = csvProject();
  put(dir, '.alfred/.sensitive-paths', '!data/**\n');
  silent(read(dir, 'data/orders.csv'));
  const other = csvProject();
  const payload = { tool_name: 'Read', tool_input: { file_path: path.join(other, 'data/orders.csv') } };
  for (const off of ['guard-data-class:dumps', 'guard-data-class']) silent(run(other, payload, { ALFRED_CODE_HOOKS_OFF: off }));
});

// git cannot take a file back out of a folder the list excludes, and neither does this list: a `!` folder line clears the
// listed line that names the same folder, never a part of a wider one.
test('a ! folder line undoes its own listed line alone', () => {
  const dir = project({ 'hr/docs/x.txt': 'x\n' });
  const verdict = (list: string) => { put(dir, '.alfred/.sensitive-paths', list); return verdictOf(read(dir, 'hr/docs/x.txt')); };
  const listed = verdict('hr/**\n');
  assert.notEqual(listed, 0, 'the list stops the read');
  for (const list of ['hr/**\n!docs\n', 'hr/**\n!hr/\n', 'hr/\n!hr/docs/\n']) assert.equal(verdict(list), listed, list);
  for (const list of ['hr/\n!hr/\n', 'hr/**\n!hr/**\n']) assert.equal(verdict(list), 0, list);
});

test('an untracked xlsx gets one ask from route 2, the documents part off leaves the dump ask', () => {
  const dir = csvProject();
  const both = decision(read(dir, 'data/prices.xlsx')).permissionDecisionReason;
  assert.ok(both.includes('business document') && both.includes('200 KB .xlsx'));
  const file = path.join(dir, 'data/prices.xlsx');
  const dumpOnly = run(dir, { tool_name: 'Read', tool_input: { file_path: file } }, { ALFRED_CODE_HOOKS_OFF: 'guard-data-class:documents' });
  const reason = decision(dumpOnly).permissionDecisionReason;
  assert.ok(reason.includes('data dump') && reason.includes('200 KB .xlsx') && !reason.includes('business document'));
});

test('an untracked pdf asks and a tracked one passes', () => {
  const dir = csvProject();
  assert.ok(decision(read(dir, 'docs/contract.pdf')).permissionDecisionReason.includes('an untracked .pdf'));
  git(dir, 'add', 'docs/contract.pdf');
  git(dir, 'commit', '-qm', 'add');
  silent(read(dir, 'docs/contract.pdf'));
});

test('a listed document asks with the list in its reason and denies without it', () => {
  const dir = project({ 'clients/a.txt': 'plain' });
  put(dir, '.alfred/.sensitive-paths', 'clients/**\n');
  assert.ok(decision(read(dir, 'clients/a.txt')).permissionDecisionReason.includes('listed in .alfred/.sensitive-paths'));
  const denied = read(dir, 'clients/a.txt', { permission_mode: 'dontAsk' });
  assert.ok(blockText(denied).includes('listed as sensitive') && !blockText(denied).includes('.sensitive-paths'));
});

test('a tracked large csv passes, a tracked prod csv still asks, 20 emails ask with counts only', () => {
  const emails = Array.from({ length: 25 }, (_, i) => 'person' + i + '@acme-mail.io').join('\n');
  const dir = project({ 'big.csv': Buffer.alloc(BIG, 'a'), 'prod-users.csv': 'a', 'people.csv': emails });
  git(dir, 'add', 'big.csv', 'prod-users.csv');
  silent(read(dir, 'big.csv'));
  assert.ok(decision(read(dir, 'prod-users.csv')).permissionDecisionReason.includes("name says 'prod'"));
  const reason = decision(read(dir, 'people.csv')).permissionDecisionReason;
  assert.ok(reason.includes('25 personal-data values: 25 emails'));
  assert.ok(!reason.includes('acme-mail.io') && !fs.readFileSync(path.join(dir, '.alfred/statistics/hook-blocks', SESSION + '.jsonl'), 'utf8').includes('acme-mail.io'));
});

test('a folder, a missing file, a Cursor payload and garbage input stay silent', () => {
  const dir = csvProject();
  fs.mkdirSync(path.join(dir, 'x.csv'));
  silent(read(dir, 'x.csv'));
  silent(read(dir, 'data/none.csv'));
  silent(read(dir, 'data/orders.csv', { cursor_version: '1.0.0' }));
  const bad = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  silent(bad);
});

test('a query naming project code is denied with the tokens to remove, a public one passes', () => {
  const dir = codeProject();
  const path1 = search(dir, 'why does applyDiscount in src/pricing.js round wrong');
  assert.equal(verdictOf(path1), 'ask');
  assert.ok(blockText(path1).includes('Remove: src/pricing.js, applyDiscount.'));
  const arrow = search(dir, 'clampPercent returns NaN');
  assert.equal(verdictOf(arrow), 'ask');
  assert.ok(blockText(arrow).includes('clampPercent'));
  silent(search(dir, 'getServerSideProps redirect not working'));
  silent(search(dir, 'node 22 fs.rmSync maxRetries'));
  silent(run(dir, { tool_name: 'WebSearch', tool_input: { query: 'why does applyDiscount round wrong' } }, { ALFRED_CODE_HOOKS_OFF: 'guard-data-class:egress' }));
});

test('a WebFetch path is never judged, its query string is', () => {
  const dir = codeProject();
  silent(run(dir, { tool_name: 'WebFetch', tool_input: { url: 'https://github.com/o/r/blob/main/src/pricing.js', prompt: 'src/pricing.js' } }));
  const r = run(dir, { tool_name: 'WebFetch', tool_input: { url: 'https://www.google.com/search?q=src/pricing.js+bug' } });
  assert.equal(verdictOf(r), 'ask');
  assert.ok(blockText(r).includes('Remove: src/pricing.js.'));
});

test('a documentation server query with code is denied and another server is not judged', () => {
  const dir = project();
  const input = { query: 'const a = () => { return 1; };\nconst b = () => { return 2; };' };
  const r = run(dir, { tool_name: 'mcp__context7__query-docs', tool_input: input }); // mcp-fixture
  assert.equal(verdictOf(r), 'ask');
  assert.ok(blockText(r).includes('2 code lines'));
  silent(run(dir, { tool_name: 'mcp__serena__search_for_pattern', tool_input: input })); // mcp-fixture
  assert.equal(verdictOf(run(dir, { tool_name: 'mcp__docs__query-docs', tool_input: input }, { ALFRED_CODE_EGRESS_SERVERS: 'docs' })), 'ask'); // mcp-fixture
});

test('a git that outlasts the deadline passes the query and writes one egress-unjudged row', { skip: process.platform === 'win32' }, () => {
  const dir = codeProject();
  const fake = path.join(dir, '..', 'fake-git-' + path.basename(dir));
  made.push(fake);
  put(fake, 'git', '#!/bin/sh\nexec sleep 2\n');
  fs.chmodSync(path.join(fake, 'git'), 0o755);
  const env = { PATH: fake + path.delimiter + process.env.PATH, ALFRED_CODE_EGRESS_DEADLINE_MS: '500' };
  silent(search(dir, 'why does applyDiscount round wrong', env));
  const rows = ledger(dir);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.ok(row);
  assert.equal(row.detail.branch, 'egress-unjudged');
  assert.equal(row.detail.base, 'WebSearch');
  assert.ok(row.detail.counts.elapsedMs >= 400);
});

test('each verdict writes one ledger row with branch, mode, a basename and counts, never a value or a query', () => {
  const dir = project({ 'data/orders.csv': Buffer.alloc(BIG, 'a'), 'src/pricing.js': 'export function applyDiscount(price) {}\n' });
  git(dir, 'add', 'src/pricing.js');
  read(dir, 'data/orders.csv');
  read(dir, 'data/orders.csv', { permission_mode: 'dontAsk' });
  search(dir, 'why does applyDiscount in src/pricing.js round wrong');
  const rows = ledger(dir);
  assert.deepEqual(rows.map((r) => [r.reason, r.detail.mode, r.detail.base]), [['data-class dump-size', 'ask', 'orders.csv'], ['data-class dump-size', 'deny', 'orders.csv'], ['data-class egress', 'deny', 'WebSearch']]);
  const [first, , third] = rows;
  assert.ok(first && third);
  assert.deepEqual(first.detail.counts, { bytes: BIG });
  assert.deepEqual(third.detail.counts, { paths: 1, names: 1, codeLines: 0 });
  for (const key of ['ts', 'hook', 'event', 'tool', 'agent', 'tool_use_id']) assert.ok(key in first, key);
  const text = JSON.stringify(rows);
  for (const leak of ['applyDiscount', 'pricing.js', 'round wrong', dir]) assert.ok(!text.includes(leak), leak);
});

test('a repo never set up stands the hook down, a set-up one does not', () => {
  const dir = csvProject();
  const env = { CLAUDE_PLUGIN_ROOT: path.join(dir, 'plugin-root') };
  assert.equal(decision(run(dir, { tool_name: 'Read', tool_input: { file_path: path.join(dir, 'data/orders.csv') } }, env)).permissionDecision, 'ask');
  fs.rmSync(path.join(dir, '.claude'), { recursive: true });
  silent(run(dir, { tool_name: 'Read', tool_input: { file_path: path.join(dir, 'data/orders.csv') } }, env));
});

function outside(files: Record<string, string | Buffer> = {}): string {
  const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'data-class-out-')));
  made.push(dir);
  for (const [name, content] of Object.entries(files)) put(dir, name, content);
  return dir;
}

test('a listed folder that is a symlink out of the project still asks (B2 reads the lexical path)', { skip: process.platform === 'win32' }, () => {
  const dir = project();
  const target = outside({ 'prices.txt': 'plain' });
  fs.symlinkSync(target, path.join(dir, 'clients'), 'dir');
  put(dir, '.alfred/.sensitive-paths', 'clients/**\n');
  assert.ok(decision(read(dir, 'clients/prices.txt')).permissionDecisionReason.includes('listed in .alfred/.sensitive-paths'));
  put(dir, '.alfred/.sensitive-paths', 'clients/**\n!clients/**\n');
  silent(read(dir, 'clients/prices.txt'));
});

test('an absolute data root holds the list that is read, and the ask names that file', () => {
  const dir = csvProject();
  const data = outside({ '.sensitive-paths': '!data/**\n' });
  const env = { ALFRED_CODE_DATA_PATH: data };
  const payload = { tool_name: 'Read', tool_input: { file_path: path.join(dir, 'data/orders.csv') } };
  silent(run(dir, payload, env));
  put(data, '.sensitive-paths', 'docs/**\n');
  const reason = decision(run(dir, { tool_name: 'Read', tool_input: { file_path: path.join(dir, 'docs/contract.pdf') } }, env)).permissionDecisionReason;
  assert.ok(reason.includes(path.join(data, '.sensitive-paths')), reason);
  assert.ok(!reason.includes(' .alfred/.sensitive-paths'));
  const denied = run(dir, { ...payload, permission_mode: 'dontAsk', tool_input: { file_path: path.join(dir, 'docs/contract.pdf') } }, env);
  assert.ok(!blockText(denied).includes('.sensitive-paths'));
});

test('a file outside the project asks without the clear-line sentence', () => {
  const dir = project();
  const away = outside({ 'orders.csv': Buffer.alloc(BIG, 'a') });
  const reason = decision(run(dir, { tool_name: 'Read', tool_input: { file_path: path.join(away, 'orders.csv') } })).permissionDecisionReason;
  assert.ok(reason.includes('200 KB .csv'));
  assert.ok(!reason.includes('clears it') && !reason.includes('.sensitive-paths'));
});

const readAt = (dir: string, file: string) => run(dir, { tool_name: 'Read', tool_input: { file_path: file } });
const asked = (dir: string, file: string, why: string) => assert.equal(verdictOf(readAt(dir, file)), 'ask', why);
const dumpIn = (folder: string) => path.join(folder, 'orders.csv');

test('an absolute folder line of the clear list clears the outside files that really lie in that folder', () => {
  const dir = project();
  const base = outside({ 'lab/orders.csv': Buffer.alloc(BIG, 'a'), 'lab/deep/orders.csv': Buffer.alloc(BIG, 'a') });
  asked(dir, dumpIn(path.join(base, 'lab')), 'no line yet');
  put(dir, '.alfred/.sensitive-paths', `!${path.join(base, 'lab')}${path.sep}\n`);
  silent(readAt(dir, dumpIn(path.join(base, 'lab'))));
  silent(readAt(dir, dumpIn(path.join(base, 'lab', 'deep'))));
});

test('the folder line counts on the real path, through a link to the folder', { skip: process.platform === 'win32' }, () => {
  const dir = project();
  const base = outside({ 'lab/orders.csv': Buffer.alloc(BIG, 'a') });
  fs.symlinkSync(path.join(base, 'lab'), path.join(base, 'short'), 'dir');
  put(dir, '.alfred/.sensitive-paths', `!${base}/short/\n`);
  silent(readAt(dir, dumpIn(path.join(base, 'lab'))));
  silent(readAt(dir, dumpIn(path.join(base, 'short'))));
});

test('a folder line clears nothing beside, above or linked out of its folder', () => {
  const dir = project();
  const base = outside({ 'lab/x.txt': 'x', 'lab-old/orders.csv': Buffer.alloc(BIG, 'a'), 'orders.csv': Buffer.alloc(BIG, 'a'), 'real/orders.csv': Buffer.alloc(BIG, 'a') });
  put(dir, '.alfred/.sensitive-paths', `!${path.join(base, 'lab')}${path.sep}\n`);
  asked(dir, dumpIn(path.join(base, 'lab-old')), 'a folder that only starts with the name');
  asked(dir, dumpIn(base), 'the folder above');
  asked(dir, dumpIn(path.join(base, 'real')), 'a folder beside');
  if (process.platform !== 'win32') {
    fs.symlinkSync(dumpIn(path.join(base, 'real')), path.join(base, 'lab', 'linked.csv'));
    asked(dir, path.join(base, 'lab', 'linked.csv'), 'a link in the folder that leads out of it');
  }
});

test('only an absolute folder line clears an outside file', () => {
  const dir = project();
  const base = outside({ 'lab/orders.csv': Buffer.alloc(BIG, 'a') });
  const lab = path.join(base, 'lab');
  const root = path.parse(base).root;
  for (const line of [`!${lab}`, `!${dumpIn(lab)}`, `!${lab}${path.sep}**`, `!${base}${path.sep}*${path.sep}`, '!lab/', '!**', `!${root}`, `${lab}${path.sep}`]) {
    put(dir, '.alfred/.sensitive-paths', `${line}\n`);
    asked(dir, dumpIn(lab), line);
  }
});

test('a session started in a subfolder judges the whole repo for names and paths', () => {
  const dir = codeProject();
  put(dir, 'docs/readme.md', 'notes');
  const cwd = path.join(dir, 'docs');
  const named = run(dir, { tool_name: 'WebSearch', cwd, tool_input: { query: 'why does applyDiscount round wrong' } });
  assert.equal(verdictOf(named), 'ask');
  assert.ok(blockText(named).includes('Remove: applyDiscount.'));
  const pathed = run(dir, { tool_name: 'WebSearch', cwd, tool_input: { query: 'bug in src/pricing.js today' } });
  assert.equal(verdictOf(pathed), 'ask');
  assert.ok(blockText(pathed).includes('Remove: src/pricing.js.'));
});

test('timing: p50 and max of 20 WebSearch runs, each of which judges the query as naming project code', () => {
  const dir = codeProject();
  const times = [];
  for (let i = 0; i < 20; i++) {
    const start = process.hrtime.bigint();
    const timed = search(dir, 'why does applyDiscount in src/pricing.js round wrong');
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
    assert.equal(verdictOf(timed), 'ask', 'the timed run judged the query and stopped it');
  }
  times.sort((a, b) => a - b);
  console.log(`# WebSearch runs: p50 ${Math.round(times[10] ?? NaN)} ms, max ${Math.round(times[19] ?? NaN)} ms`);
});

test('E2: a public question passes beside a type annotation, a vendored library and docs prose', () => {
  const dir = project({
    'src/p.ts': 'interface P { onChange: (e: Event) => void }\n',
    'public/vendor/react.development.js': 'function useEffect(create, deps) {}\n',
    'docs/notes.md': 'The function forEach walks an array.\n',
  });
  git(dir, 'add', '.');
  silent(search(dir, 'react onChange event typescript type'));
  silent(search(dir, 'react useEffect cleanup function'));
  silent(search(dir, 'javascript forEach with async await'));
});

test('E1: an absolute path inside the repo is refused as its repo-relative name, one outside passes', () => {
  const dir = codeProject();
  const r = search(dir, 'bug in ' + path.join(dir, 'src', 'pricing.js') + ':3:7 today');
  assert.equal(verdictOf(r), 'ask');
  assert.ok(blockText(r).includes('Remove: src/pricing.js.'), blockText(r));
  assert.ok(!r.stdout.includes(dir), 'the absolute spelling is not repeated');
  silent(search(dir, 'bug in ' + path.join(outside(), 'src', 'pricing.js') + ' today'));
});

test('E2: an async arrow held in an object key is a project name, a type annotation is not', () => {
  const dir = project({ 'src/x.js': 'const handlers = { otherThing: async (y) => y };\n', 'src/p.ts': 'interface P { onChange: (e: Event) => void }\n' });
  git(dir, 'add', '.');
  const r = search(dir, 'why does otherThing return a promise');
  assert.equal(verdictOf(r), 'ask');
  assert.ok(blockText(r).includes('Remove: otherThing.'), r.stderr);
  silent(search(dir, 'react onChange event typescript type'));
});

test('B10-2: a path or a name is refused through the punctuation around it, a public question still passes', () => {
  const dir = codeProject();
  for (const query of ['why does it throw in src/pricing.js?', `${'.'.repeat(120000)}x applyDiscount`, 'src/pricing.js:42: boom', 'src\\pricing.js throws', 'why applyDiscount?', 'Book::applyDiscount rounds wrong'])
    assert.equal(verdictOf(search(dir, query)), 'ask', query);
  for (const query of ['why does fs.rmSync throw EBUSY?', 'next.js getServerSideProps: when?', 'List<OrderLine> in C#?']) silent(search(dir, query));
});

test('B10-1: a name the repository holds and never declares passes, one beside it that it declares is named alone', () => {
  const dir = codeProject();
  silent(search(dir, 'node maxRetries option'));
  const reason = decision(search(dir, 'maxRetries applyDiscount clampPercent')).additionalContext;
  assert.ok(reason.includes('Remove: applyDiscount, clampPercent.'), reason);
});

test('B10-6: a cwd in no repository, or one that is gone, is judged from the project root', () => {
  const dir = codeProject();
  const outside = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'data-class-out-')));
  made.push(outside);
  for (const cwd of [outside, path.join(outside, 'gone')])
    assert.equal(verdictOf(run(dir, { cwd, tool_name: 'WebSearch', tool_input: { query: 'why does applyDiscount round' } })), 'ask', cwd);
});

test('B10-3: a UTF-16 export with 25 emails asks as its UTF-8 copy does', () => {
  const text = Array.from({ length: 25 }, (_, i) => `Person ${i}\tperson${i}@acme-corp.io`).join('\r\n');
  const dir = project({ 'people.txt': text, 'people16.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) });
  for (const file of ['people.txt', 'people16.txt']) assert.ok(decision(read(dir, file)).permissionDecisionReason.includes('25 emails'), file);
});

test('B10-4: a seat is denied with no word of the line that clears a file', () => {
  const dir = csvProject();
  const r = read(dir, 'docs/contract.pdf', { agent_id: 'seat-1' });
  assert.equal(verdictOf(r), 'deny');
  assert.ok(!blockText(r).includes('.sensitive-paths') && !blockText(r).includes("'!"), blockText(r));
});

test('B10-13: the prompt names the whole file, a full stop in its name included', () => {
  const dir = project({ 'docs/Contract No. 12.pdf': 'pdf' });
  const said = decision(read(dir, 'docs/Contract No. 12.pdf')).permissionDecisionReason;
  assert.ok(said.includes('Read of docs/Contract No. 12.pdf: it is a business document'), said);
});

test('E2: the project\'s own code under public/ is searched, its vendored copies are not', () => {
  const dir = project({
    'public/app.js': 'function applyCoupon(code) { return code; }\n',
    'public/vendor/react.development.js': 'function useEffect(create, deps) {}\n',
    'public/js/app.js': 'function useMemo(factory, deps) {}\n',
  });
  git(dir, 'add', '.');
  silent(search(dir, 'react useMemo with a dependency array'));
  const r = search(dir, 'why does applyCoupon return undefined');
  assert.equal(verdictOf(r), 'ask', r.stdout);
  assert.ok(blockText(r).includes('Remove: applyCoupon.'), blockText(r));
  silent(search(dir, 'react useEffect cleanup function'));
});
