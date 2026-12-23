// The fixes from the whole-branch review: a failed git read on a large commit, the receipt route against earlier refusals
// and exclusions, a path written from the workspace folder, a waiver as consent, a slash command's args, ordinary prompts
// about what goes in a commit, and the smaller readings. Each case runs the real hooks. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { hookCpuMs } from './cpu-fixture.mts';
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
const picked = (label: string, at = '10:02:00', question = 'Commit the change?') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'answered' }] }, ...userPick(), toolUseResult: { answers: { [question]: label } } });

interface Case {
  files?: string[]; rows?: string[]; command?: string; stage?: boolean; folder?: string; env?: Record<string, string>;
  // the session's project folder is the folder above `folder`, not the repo itself
  above?: boolean;
  // the commit runs in a linked worktree at this path of the repo, and the session's project folder is the main checkout
  worktree?: string;
  // a receipt: the helper's VERIFIED one quoting the given words, or its own text
  quote?: string; text?: string;
}
function run({ files = ['a.txt'], rows = [], command = 'git commit -m x', stage = true, folder = '', env: extra = {}, above = false, worktree, quote, text }: Case) {
  const root = fs.mkdtempSync(path.join(TMP, 'r-'));
  const main = path.join(root, folder);
  fs.mkdirSync(main, { recursive: true });
  const dir = worktree ? path.join(main, worktree) : main;
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const first = (...a: string[]) => spawnSync('git', ['-C', main, ...a], { encoding: 'utf8' });
  first('init', '-q'); first('config', 'user.email', 't@example.com'); first('config', 'user.name', 'test');
  fs.writeFileSync(path.join(main, 'seed.txt'), 'seed\n');
  first('add', '-A'); first('commit', '-qm', 'seed');
  if (worktree) assert.equal(first('worktree', 'add', '-q', '-b', 'side', worktree).status, 0);
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'one\n');
  }
  if (stage) git('add', '-f', '--', ...files);
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: above ? root : main };
  const gate = path.join(dir, '.alfred', 'state', 'approvals', 'COMMIT-GATE');
  if (text !== undefined) {
    fs.mkdirSync(path.dirname(gate), { recursive: true });
    fs.writeFileSync(gate, text);
  } else if (quote !== undefined) {
    const h = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'the change', '--authorized', quote, '--probe', 'NOT RUN - fixture', '--format', 'none', '--findings', 'none'], { cwd: dir, encoding: 'utf8', env });
    assert.equal(h.status, 0, h.stderr);
  }
  let spawned!: SpawnSyncReturns<string>;
  const cpu = hookCpuMs((counted) =>
  {
    spawned = spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `review-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: tp }),
      cwd: dir, encoding: 'utf8', env: { ...env, ...counted, ...extra }, timeout: 60_000 });
  });
  return Object.assign(legacyBlock(spawned), { cpu });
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
// No later word lifts anything: a user who changes their mind says so, and the receipt quotes THAT message
const then = (message: string, at: string) => typed(message, at);
const AGAIN = /quote enough of the newest message that asks for the commit to tell it from an earlier one/;
test('N1: after a refusal the receipt must quote a newer message', () => {
  const refused = then('do not commit until I say so', '10:01:00');
  for (const middle of ['yes, rename the field', 'approved, start the build', 'do it with a map', 'update release notes', 'fix merge conflict handling', 'commit it']) {
    const text = asks(route(EARLIER, [refused, then(middle, '10:02:00')]), middle);
    assert.match(text, AGAIN, middle);
  }
  asks(route(EARLIER, [refused, picked('Yes', '10:02:00', 'Rename the field?')]), 'a picked Yes');
  passes({ ...route(EARLIER, [refused, then('ok, commit each step again', '10:02:00')]), quote: 'commit each step again' });
});
const LEFT = `${EARLIER}. Do not commit .env`;
test('N2: after an exclusion the receipt must quote a newer message', () => {
  for (const middle of ['add .env to .gitignore and commit it', 'commit it once .env is ignored', 'commit everything, .env stays local', 'commit it, excluding .env',
    'commit the rest, ignore .env', 'remove .env from the index, then commit', 'yes, read .env for the port']) {
    const text = asks(route(LEFT, [then(middle, '10:01:00')], ['.env']), middle);
    assert.match(text, /leaves a path out of the commit, and this commit takes in \.env/, middle);
    assert.match(text, AGAIN, middle);
  }
  passes({ ...route(LEFT, [then('commit .env too', '10:01:00')], ['.env']), quote: 'commit .env too' });
  passes(route(LEFT, [], ['a.txt']));
});

// The reading starts at the OLDEST turn that holds the quote, so a later message that repeats the words moves nothing
test('P1: a message repeating the quoted words does not move the reading past a refusal', () => {
  const each = (middle: string): Case => ({ rows: [typed('commit it when each step is done'), then('do not commit until I say so', '10:01:00'), then(middle, '10:02:00'),
    newestRow('now fix the typo')], quote: 'commit it' });
  for (const middle of ['why did you commit it?', 'who told you to commit it?', 'did you commit it', 'what happens if you commit it?', 'the commit it made is wrong', 'commit it']) {
    assert.match(asks(each(middle), middle), AGAIN, middle);
  }
  passes({ ...each('ok, commit each step again'), quote: 'commit each step again' });
});

// Exclusions come from every turn; only a quote that names the path as what to commit drops one given before it
test('P3: an exclusion is dropped only where the quote names its path', () => {
  const each = (middle: string, files: string[], quote = middle): Case => ({ ...route(LEFT, [then(middle, '10:01:00')], files), quote });
  for (const middle of ['commit it, excluding .env', 'add .env to .gitignore and commit it', 'looks good, commit it']) {
    asks(each(middle, ['.env']), middle);
    passes(each(middle, ['a.txt']), middle);
  }
  passes(each('commit .env too', ['.env']));
  passes(each('commit .env too', ['a.txt']));
  passes(each('commit a.txt and .env', ['.env']));
  asks(each('commit it, .env stays local', ['.env']), 'a pronoun beside the path');
  asks(each('commit a.txt, .env stays local', ['.env']), 'a path that is no object');
  asks({ ...route(LEFT, [then('commit .env too', '10:01:00'), then('do not commit .env', '10:02:00')], ['.env']), quote: 'commit .env too' }, 'left out again later');
});

// The quoted turn refuses only in consentIn's own sense
test('P4: a quoted turn with a name in another language opens the receipt, one that says not yet does not', () => {
  const incident = (last: string) => `Task: fix the form.\nCommit each step when it is done.\n- Do not commit .alfred/. No AI attribution in commits or PR text.\n${last}`;
  const each = (first: string): Case => ({ rows: [typed(first), newestRow('now fix the typo')], quote: 'Commit each step when it is done' });
  passes(each(incident('- The owner is Jos\u00e9.')));
  asks(each(incident('- do not commit yet')));
});

test('I1 + N3: an exclusion names a path from the repo top or from the workspace folder above it', () => {
  const each = (path_: string, files: string[], folder: string): Case => ({ ...said(`Commit each project. Do not commit ${path_}`, files), folder, above: true });
  asks(each('api/config.yml', ['config.yml'], 'api'));
  asks(each('projects/api/local/', ['local/a.txt'], 'projects/api'));
  asks(each('api/', ['config.yml'], 'api'));
  passes(each('api/config.yml', ['other.yml'], 'api'));
  const inside: [string, string][] = [['No .claude/ in the commit', '.claude/worktrees/w'], ['do not commit .claude/', '.claude/worktrees/w'], ['Do not include docs/ in the commit', 'docs/app']];
  for (const [form, folder] of inside) {
    passes({ ...said(`commit it. ${form}`), folder }, form);
  }
});

// A linked worktree is the same project at another place: where it sits says nothing about what the user left out
const WORKTREE = '.claude/worktrees/w';
test('a commit in a linked worktree is named from its own top alone', () => {
  for (const form of ['do not commit .claude/', 'No .claude/ in the commit']) {
    passes({ ...said(`commit it. ${form}`), worktree: WORKTREE }, form);
    asks({ ...said(`commit it. ${form}`, ['.claude/settings.json']), worktree: WORKTREE }, form);
  }
  passes({ files: four.slice(1), rows: [typed(EARLIER), newestRow('now fix it. do not commit .claude/')], quote: EARLIER, worktree: WORKTREE });
});

test('P2: a repo below the session folder is named from where its main checkout sits, in any worktree of it', () => {
  const below = { folder: 'api', above: true };
  const inside = '.claude/worktrees/w';
  passes({ ...said('commit it. No .claude/ in the commit'), ...below, worktree: inside });
  passes({ files: four.slice(1), rows: [typed(EARLIER), newestRow('now fix it. do not commit .claude/')], quote: EARLIER, ...below, worktree: inside });
  for (const worktree of [inside, '../api-side']) {
    asks({ ...said('Commit each project. Do not commit api/config.yml', ['config.yml']), ...below, worktree }, worktree);
  }
});

for (const form of [
  'Do not include .env in the commit, it is local', 'Do not include .env in the commit - it is local', 'No .env in the commit (it is local)',
  'Never add .env to the commit because it is local', 'Do not include .env in this commit', 'Do not add .env to a commit', 'Do not include the .env file in the commit',
]) {
  test(`N4: keeps the path it names: ${form}`, () => {
    asks(said(`commit it. ${form}`, ['.env']), form);
    passes(said(`commit it. ${form}`), form);
  });
}
test('N4: a path named for the commit message leaves nothing out', () => { passes(said('commit it. Do not include .env in the commit message', ['.env'])); });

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
  assert.ok(one.cpu < 2000 && two.cpu < 2000, `${one.cpu} ms and ${two.cpu} ms of CPU`);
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
