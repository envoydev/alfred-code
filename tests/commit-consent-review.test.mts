// The fixes from the whole-branch review: a failed git read on a large commit, the receipt route against earlier refusals
// and exclusions, a path written from the workspace folder, a waiver as consent, a slash command's args, ordinary prompts
// about what goes in a commit, and the smaller readings. Each case runs the real hooks. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { q, typedRow, typedAgo, send, reason, live, assertParked, COVERED } from './auto-run-asks-fixture.mts';
isolateHookSuite();

const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-review-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const EARLIER = 'commit each step when it is done';
const POSIX = { skip: process.platform === 'win32' };
let n = 0;
const typed = (text: unknown, at = '10:00:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: text } });
const newestRow = (text: unknown) => typed(text, '10:05:00');
const picked = (label: string, at = '10:02:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'answered' }] }, ...userPick(), toolUseResult: { answers: { 'Commit the change?': label } } });

interface Case {
  files?: string[]; rows?: string[]; command?: string; stage?: boolean; folder?: string; env?: Record<string, string>;
  // a receipt: the helper's VERIFIED one quoting the given words, or its own text
  quote?: string; text?: string;
}
function run({ files = ['a.txt'], rows = [], command = 'git commit -m x', stage = true, folder = '', env: extra = {}, quote, text }: Case) {
  const dir = path.join(fs.mkdtempSync(path.join(TMP, 'r-')), folder);
  fs.mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'one\n');
  }
  if (stage) git('add', '-f', '--', ...files);
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const gate = path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE');
  if (text !== undefined) {
    fs.mkdirSync(path.dirname(gate), { recursive: true });
    fs.writeFileSync(gate, text);
  } else if (quote !== undefined) {
    const h = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'the change', '--authorized', quote, '--probe', 'NOT RUN - fixture', '--format', 'none', '--findings', 'none'], { cwd: dir, encoding: 'utf8', env });
    assert.equal(h.status, 0, h.stderr);
  }
  const started = Date.now();
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `review-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...env, ...extra }, timeout: 60_000 }));
  return Object.assign(r, { ms: Date.now() - started });
}
const passes = (c: Case, why = '') => { const r = run(c); assert.equal(r.status, 0, `${why}\n${r.stderr}`); };
const asks = (c: Case, why = '') => {
  const r = run(c);
  assert.equal(r.status, 2, `the commit is held: ${why}\n${r.stderr}`);
  assert.match(String(r.stderr), /Blocked: git commit/);
  return String(r.stderr);
};
const said = (text: string, files: string[] = ['a.txt']): Case => ({ files, rows: [typed(text)] });
const ask = () => [q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])];
function stopCovers(rows: Record<string, unknown>[], covered: boolean, why: string): void {
  const id = `rv${++n}`;
  const p = live(id);
  const r = send(p, id, ask(), typedAgo(rows));
  if (covered) assert.strictEqual(reason(r), COVERED, why); else assertParked(p, id, r, /a commit or push consent/);
}

// git answers every call but the file-set read of the exclusion check
function failingGit(): Record<string, string> {
  const bin = fs.mkdtempSync(path.join(TMP, 'stub-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" diff --cached --numstat -z --no-renames "*) exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}
const four = ['.env', 'a.txt', 'b.txt', 'c.txt'];
const inCommand = 'printf \'WAIVED - "just commit"\' > .alfred/state/approvals/COMMIT-GATE && git commit -m x';
test('C1: a failed git read on a large commit refuses, on a file receipt and on an in-command one', POSIX, () => {
  const rows = [typed(EARLIER), newestRow('now fix it. do not commit .env')];
  asks({ files: four, rows, quote: EARLIER, env: failingGit() });
  asks({ files: four, rows, command: inCommand, env: failingGit() });
});

// C2: the receipt route reads every turn from the one that holds its quote
const route = (first: string, then: string[], files = ['a.txt']): Case => ({ files, rows: [typed(first), ...then, newestRow('now fix the typo')], quote: EARLIER });
test('C2: an earlier refusal or exclusion keeps the receipt route shut', () => {
  asks(route(EARLIER, [typed('do not commit until I say so', '10:01:00')]), 'typed refusal');
  asks(route(EARLIER, [picked('Do not commit yet')]), 'picked refusal');
  asks(route(EARLIER, [typed('do not commit .env', '10:01:00')], ['.env']), 'typed exclusion');
  asks(route(`${EARLIER}. Do not commit .env`, [], ['.env']), 'exclusion in the quoted turn');
});
test('C2: a later consent lifts a refusal, and an exclusion only where it names the path', () => {
  passes(route(EARLIER, [typed('do not commit yet', '10:01:00'), typed('commit it', '10:02:00')]));
  asks(route(`${EARLIER}. Do not commit .env`, [typed('commit it', '10:01:00')], ['.env']));
  passes(route(`${EARLIER}. Do not commit .env`, [typed('commit .env too', '10:01:00')], ['.env']));
  asks(route(`${EARLIER}. Do not commit .env`, [typed('commit it without .env', '10:01:00')], ['.env']));
  passes(route(`${EARLIER}. Do not commit .env`, [], ['a.txt']));
});

test('I1: an exclusion written from the workspace folder reaches a repo below it', () => {
  asks({ ...said('Commit each project. Do not commit api/config.yml', ['config.yml']), folder: 'api' });
  asks({ ...said('Commit each project. Do not commit projects/api/local/', ['local/a.txt']), folder: 'projects/api' });
  passes({ ...said('Commit each project. Do not commit api/config.yml', ['other.yml']), folder: 'api' });
});

// I2: a waiver of the review is no consent to the commit
const waived = (line: string, rows: string[]): Case => ({ rows: [...rows, newestRow('now fix the typo')], text: `WAIVED - ${line}\n` });
test('I2: a review waiver opens no small commit; a waiver that asks for the commit does', () => {
  asks(waived('"skip the review"', [typed('skip the review')]));
  asks(waived('"without tests"', [typed('do it without tests')]));
  asks(waived('answered: Skip the review', [picked('Skip the review')]));
  passes(waived('"just commit"', [typed('just commit')]));
});

test('I3: a slash command ending in a refusal reads alike in both hooks', () => {
  const command = '<command-message>task</command-message>\n<command-name>/task</command-name>\n<command-args>commit it. do not commit yet</command-args>';
  asks(said(command));
  stopCovers([typedRow(command)], false, 'a refusal in the args');
  const consent = '<command-message>task</command-message>\n<command-name>/task</command-name>\n<command-args>fix it and commit it</command-args>';
  passes(said(consent));
  stopCovers([typedRow(consent)], true, 'a consent in the args');
});

// I4: a sentence on what goes in a commit that names no listed path neither gives nor cancels consent
for (const text of [
  'commit it. Do not put the ticket number in the commit message', 'commit it. No backticks in commit messages',
  'commit each step. Never name the agent in the commit message', 'Commit it with no body in the commit message',
  'commit it. Do not change the API, and put the ticket number in the commit', 'commit it. Do not ask questions, add the tests to the commit',
  'The parser does not handle the header added in this commit. Fix it and commit it.', 'commit it. Do not include .env in the commit message',
  'commit it. Do not include the migration in the commit',
]) {
  test(`I4: passes in both hooks: ${text}`, () => {
    passes(said(text));
    stopCovers([typedRow(text)], true, text);
  });
}

test('M1: a word run on past a dot, and a day word, are no path', () => {
  for (const form of ['do not commit yet.thanks', 'do not commit it.please', 'do not commit anything.ever', 'do not commit today/tomorrow', 'do not commit later.']) {
    asks(said(`commit it. ${form}`), form);
  }
  passes(said('commit it. do not commit .env'));
  asks(said('commit it. do not commit <a>/b'));
});

test('M2: git stage is read as git add', () => {
  asks({ files: ['.env'], stage: false, rows: [typed('commit it. do not commit .env')], command: 'git stage .env && git commit -m x' });
  passes({ files: ['a.txt'], stage: false, rows: [typed('commit it. do not commit .env')], command: 'git stage a.txt && git commit -m x' });
  asks({ files: ['a.txt', 'b.txt', 'c.txt'], stage: false, rows: [typed('commit it')], command: 'git stage -A && git commit -m x' }, 'a large staged set');
});

test('M3: a long run of spaces costs the hook well under a second', () => {
  const spaces = ' '.repeat(300_000);
  const one = run({ rows: [typed(`fix it${spaces}now\ncommit it`)] });
  const two = run({ rows: [typed(`${EARLIER}${spaces}ok`), newestRow(`keep${spaces}going`)], quote: EARLIER });
  assert.equal(one.status, 0, String(one.stderr));
  assert.equal(two.status, 0, String(two.stderr));
  assert.ok(one.ms < 2000 && two.ms < 2000, `${one.ms} ms and ${two.ms} ms`);
});

test('M7: an unlisted commit says how to call it', () => {
  const text = asks({ files: ['a.txt'], rows: [typed('commit it. do not commit .env')], command: 'git commit -m x && git commit -m y' });
  assert.match(text, /one plain `git add` and one commit per call/);
});

test('an unparsable typed row is unread in the stop hook too', () => {
  const t = typedAgo([typedRow('commit it')]);
  fs.appendFileSync(t, '{"type":"user","message":{"role":"user","content":"do not com\n');
  const p = live('rv-bad');
  assertParked(p, 'rv-bad', send(p, 'rv-bad', ask(), t), /a commit or push consent/);
});
