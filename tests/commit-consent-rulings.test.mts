// The first fix pass on the exclusion reading and the receipt route: the noun reading only in a sentence about the
// message's text, the small route on a proven word only, a large commit against the newest message, a commit of docs or
// state files alone, the common "don't commit <path>", and a typed row holding the words 'tool_result'. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW, foreignWords } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-rulings-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const EARLIER = 'commit each step when it is done';
let n = 0;
const typed = (text: unknown, at = '10:00:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: text } });
const newestRow = (text: unknown) => typed(text, '10:05:00');
const picked = (label: string, at = '10:06:00', source = 'user_temporary') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'answered' }] }, ...userPick(source), toolUseResult: { answers: { 'Commit the change?': label } } });

interface Case {
  files?: string[]; rows?: string[]; command?: string;
  // a receipt: `true` the helper's VERIFIED one quoting EARLIER, a string its own text, an edit of the helper's one
  receipt?: true | string | ((body: string) => string);
  env?: Record<string, string>; // the gate's own environment
}
function run({ files = ['a.txt'], rows = [], command = 'git commit -m x', receipt, env: extra = {} }: Case) {
  const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'one\n');
  }
  git('add', '-f', '--', ...files);
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const gate = path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE');
  if (typeof receipt === 'string') {
    fs.mkdirSync(path.dirname(gate), { recursive: true });
    fs.writeFileSync(gate, receipt);
  } else if (receipt) {
    const h = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'the change', '--authorized', EARLIER, '--probe', 'NOT RUN - fixture', '--format', 'none', '--findings', 'none'], { cwd: dir, encoding: 'utf8', env });
    assert.equal(h.status, 0, h.stderr);
    if (typeof receipt === 'function') fs.writeFileSync(gate, receipt(fs.readFileSync(gate, 'utf8')));
  }
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `rulings-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...env, ...extra } }));
}
const passes = (c: Case, why = '') => { const r = run(c); assert.equal(r.status, 0, `${why}\n${r.stderr}`); };
const asks = (c: Case, why = '') => {
  const r = run(c);
  assert.equal(r.status, 2, `the commit is held: ${why}`);
  assert.match(String(r.stderr), /Blocked: git commit/);
  return String(r.stderr);
};
const said = (text: unknown, files: string[] = ['a.txt']): Case => ({ files, rows: [typed(text)] });

// 1. the noun reading
for (const text of ['commit it. No AI attribution in commits or PR text', 'commit it. Never mention AI in commits']) {
  test(`a rule about the message's text passes: ${text}`, () => { passes(said(text), text); });
}

// 5. the common wording
for (const form of ["don't commit .env", 'dont commit .env', 'don\u2019t commit .env', "please don't commit .env", 'Please do not commit .env', 'please never commit secrets']) {
  test(`${JSON.stringify(form)} leaves only what it names out`, () => {
    passes(said(`commit it. ${form}`), form);
    if (!form.includes('secrets')) asks(said(`commit it. ${form}`, ['.env']), form);
  });
}
for (const form of ["don't commit", "don't commit it", "don't commit yet", "please don't commit", 'don\u2019t commit this']) {
  test(`${JSON.stringify(form)} keeps cancelling`, () => { asks(said(`commit it. ${form}`), form); });
}

// 2. the small route on a proven word
const later = [typed(EARLIER), newestRow('now fix the typo')];
const answered = (body: string) => body.replace(/^authorized:.*$/m, 'answered: Commit now');
test('a WAIVED quote the user never typed opens no small commit, and the refusal says so', () => {
  assert.match(asks({ rows: later, receipt: 'WAIVED - "just commit"\n' }), /quote was not found in the user's messages/);
});
test('a WAIVED quote the user typed opens a small commit', () => {
  passes({ rows: [typed('just commit the small fixes'), newestRow('now fix the typo')], receipt: 'WAIVED - "just commit"\n' });
});
test('a VERIFIED quote the user never typed is named as not found', () => {
  assert.match(asks({ rows: [typed('look at it'), newestRow('now fix the typo')], receipt: true }), /quote was not found in the user's messages/);
});
test("an answered: label no answer holds, or only a hook's, opens no small commit", () => {
  asks({ rows: later, receipt: answered });
  asks({ rows: [typed(EARLIER), picked('Commit now', '10:01:00', 'hook'), newestRow('now fix the typo')], receipt: answered });
});
test("an answered: label a person's earlier answer holds opens a small commit", () => {
  passes({ rows: [typed(EARLIER), picked('Commit now (Recommended)', '10:01:00'), newestRow('now fix the typo')], receipt: answered });
});
const JUST_COMMIT = typed('just commit the small fixes');
test('a WAIVED quote opens a large commit only where the user typed it', () => {
  const large = { files: ['a.txt', 'b.txt', 'c.txt'], receipt: 'WAIVED - "just commit"\n' };
  assert.match(asks({ ...large, rows: later }), /quote was not found in the user's messages/);
  passes({ ...large, rows: [JUST_COMMIT, newestRow('now fix the typo')] });
});

// 3. a large commit against the newest message
const big = ['a.txt', 'b.txt', 'c.txt'];
const large = (newest: string, more: string[] = [], files = big): Case => ({ files, rows: [typed(EARLIER), newestRow(newest), ...more], receipt: true });
test('a large commit passes on its receipt where the newest message says nothing about it', () => {
  for (const newest of ['now fix the typo', 'leave the lock file uncommitted', foreignWords(3)]) passes(large(newest), newest);
});
test('a newest message refusing the commit keeps a large commit shut', () => {
  for (const newest of ['do not commit yet', "don't commit it", 'wait, do not commit']) asks(large(newest), newest);
});
test('a newest message leaving a file of the large commit out keeps it shut', () => {
  assert.match(asks(large('do not commit .env', [], ['.env', 'a.txt', 'b.txt'])), /leaves a path out of the commit, and this commit takes in \.env/);
  passes(large('do not commit .env'));
});
test("a person's later consent opens the large commit again", () => {
  passes(large('do not commit yet', [picked('Commit now (Recommended)')]));
  asks(large('do not commit yet', [picked('Commit now (Recommended)', '10:06:00', 'hook')]));
});
test('a receipt written inside the command answers to the newest message too', () => {
  const command = 'printf \'WAIVED - "just commit"\' > .alfred/state/approvals/COMMIT-GATE && git commit -m x';
  asks({ files: big, rows: [JUST_COMMIT, newestRow('do not commit yet')], command });
  passes({ files: big, rows: [JUST_COMMIT, newestRow('now fix the typo')], command });
});

// 4. a commit of docs or state files alone
const own = ['.alfred/state/note.txt', '.alfred/docs/plan.md'];
test("'do not commit .alfred/' then a commit of only .alfred files asks", () => {
  assert.match(asks(said('do not commit .alfred/', own)), /leaves a path out/);
  asks(said('commit it. do not commit .alfred/', own));
});
test('a commit of docs and state files alone still needs no word', () => {
  passes(said('fix the typo', own));
  passes(said('do not commit yet', own));
  passes(said('do not commit .env', own));
});

// 6. a typed row holding the words 'tool_result'
test("a typed row whose text is 'tool_result' is the newest turn", () => {
  asks({ rows: [typed('commit it'), newestRow('tool_result')] });
  asks({ rows: [typed('commit it'), newestRow([{ type: 'text', text: 'tool_result' }])] });
  passes({ rows: [typed('fix it'), newestRow([{ type: 'text', text: 'tool_result' }, { type: 'text', text: 'commit it' }])] });
});

// Fix pass 2: 'X in the commit' with a listed item is an exclusion like 'do not commit X'
for (const form of [
  'No .env in commits', 'no .env in the commit', 'No .env in any commit.', 'Do not include .env in the commit', "don't add .env to commits",
  'never put .env in the commit', 'do not include .env, secrets or dist/ in any commit',
]) {
  test(`${JSON.stringify(form)} leaves out what it names and keeps the consent`, () => {
    passes(said(`commit it. ${form}`), form);
    asks(said(`commit it. ${form}`, ['.env']), form);
    asks(said(form), form);
  });
}
for (const form of ['No secrets in commits', 'never add build output to commits', 'No trailers in commits', 'No emojis, no footers in commits']) {
  test(`${JSON.stringify(form)} keeps the consent`, () => { passes(said(`commit it. ${form}`), form); });
}

// 3. a large commit reads 'commit' as a noun in every sentence
test('a large commit is held only by a refusal of the act or a path it takes in', () => {
  for (const newest of ['No secrets in commits', 'Do not include the migration in the commit', 'Not a word about the ticket in commits', 'No .env in commits']) passes(large(newest), newest);
  asks(large('do not commit yet'));
  asks(large('No .env in commits', [], ['.env', 'a.txt', 'b.txt']));
});

// 4. a receipt written inside the command, on a small change
const inCommand = 'printf \'WAIVED - "just commit"\' > .alfred/state/approvals/COMMIT-GATE && git commit -m x';
test('a receipt written inside the command needs a proven word on a small change', () => {
  asks({ rows: later, command: inCommand });
  passes({ rows: [typed('just commit the small fixes'), newestRow('now fix the typo')], command: inCommand });
  passes({ rows: [newestRow('commit it')], command: inCommand });
});

// Fix pass 3: a long row is read like any row, a user row and a message typed while the model works alike
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(300 * 1024) } };
const small = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
const long = (words: string) => [image, { type: 'text', text: words }];
const queued = (prompt: unknown) => JSON.stringify({ type: 'attachment', timestamp: '2026-11-27T10:05:00Z', attachment: { type: 'queued_command', prompt, origin: { kind: 'human' } } });
const broken = (type: string) => `{"type":"${type}","timestamp":"2026-11-27T10:05:00Z","message":{"role":"user","content":"do not com`;
// A refusal under a harness opener is no typed turn, yet the receipt route and the large commit still read it.
const NOTICE = '[SYSTEM NOTIFICATION - NOT USER INPUT]';
test('a refusal under a harness opener shuts the receipt route, typed or queued', () => {
  for (const opener of [NOTICE, '<cross-session-message from="peer">']) {
    asks({ rows: [typed(EARLIER), newestRow(`${opener}\ndo not commit`)], receipt: true }, opener);
    asks({ rows: [typed(EARLIER), queued(`${opener}\ndo not commit`)], receipt: true }, opener);
    passes({ rows: [typed(EARLIER), newestRow(`${opener}\nthe build finished`)], receipt: true }, opener);
  }
  for (const opener of ['<task-notification>', 'Here is a note offered by a side agent.']) {
    passes({ rows: [typed(EARLIER), newestRow(`${opener}\ndo not commit`)], receipt: true }, opener);
    passes({ rows: [typed(EARLIER), queued(`${opener}\ndo not commit`)], receipt: true }, opener);
  }
});
test('a refusal under a harness opener bars a large commit, and lifts no older bar', () => {
  asks(large(`${NOTICE}\ndo not commit`));
  asks({ files: big, rows: [typed(EARLIER), typed('do not commit yet', '10:01:00'), newestRow(`${NOTICE}\nleave the notes uncommitted`)], receipt: true });
  passes(large(`${NOTICE}\nthe build finished`));
});

test("'commit it' beside a long pasted picture is consent", () => {
  passes({ rows: [newestRow(long('commit it'))] });
  passes({ rows: [typed('fix it'), queued(long('commit it'))] });
});
test('a long row is read for what it says', () => {
  asks({ rows: [typed('commit it'), newestRow(long('do not commit yet'))] });
  asks({ rows: [typed('commit it'), queued(long('wait, do not commit'))] });
  asks({ rows: [typed(EARLIER), newestRow(long('do not commit yet'))], receipt: true });
  passes({ rows: [typed(EARLIER), newestRow(long('now fix the typo'))], receipt: true });
  asks({ files: big, rows: [typed(EARLIER), newestRow(long('do not commit yet'))], receipt: true });
});
test('a typed row that does not parse is the newest turn, unread', () => {
  asks({ rows: [typed('commit it'), broken('user')] });
  asks({ rows: [typed(EARLIER), broken('user')], receipt: true });
  // rule J1: one reader for the commit too, so a typed no holds until a yes, and the unread row is no yes
  asks({ files: big, rows: [typed(EARLIER), typed('do not commit yet', '10:01:00'), broken('user')], receipt: true });
});

// A turn with a picture and no text, read as at 5027e95b1: one picture is no typed turn, two are a turn with no words
for (const [name, picture] of [['short', small], ['long', image]] as const) {
  test(`one ${name} picture and no text leaves the older turn newest; two are a turn with no words`, () => {
    passes({ rows: [typed('commit it'), newestRow([picture])] });
    asks({ rows: [typed('commit it'), newestRow([picture, picture])] });
  });
}

test("a person's answer after a long typed row is still their word", () => { passes({ rows: [newestRow(long('now fix it')), picked('Commit now (Recommended)')] }); });
test('a tool result past the row limit is no typed turn', () => {
  const result = JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:05:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'x'.repeat(300 * 1024) }] } });
  passes({ rows: [typed('commit it'), result] });
});

// Fix pass 3: a commit that cannot be measured passes on the receipt the command writes, as a large one does
test('an in-command receipt on a commit that cannot be measured passes, unless the newest message refuses the commit', { skip: process.platform === 'win32' }, () => {
  const bin = fs.mkdtempSync(path.join(TMP, 'stub-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  // only the call `measure` makes spells `--numstat -z`; the staged scan puts `-z` first
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" --numstat -z "*) exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  passes({ rows: [JUST_COMMIT, newestRow('now fix the typo')], command: inCommand, env });
  asks({ rows: [JUST_COMMIT, newestRow('do not commit yet')], command: inCommand, env });
  assert.match(asks({ rows: later, env }), /could not be measured here/);
});
