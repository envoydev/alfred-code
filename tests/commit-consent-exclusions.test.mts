// A refusal that names WHAT to leave out ('do not commit .alfred/') keeps the consent the same turn gives elsewhere, and
// refuses a commit that takes the named path in. A real run stopped on a prompt of this shape. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-exclusions-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0;
// a repo with one commit; each of `files` then gets one new line, staged unless `stage` is false
function repo(files: string[] = ['a.txt'], stage = true): string {
  const dir = fs.mkdtempSync(path.join(TMP, 'r-'));
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed');
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'one\n');
  }
  if (stage) git('add', '-f', '--', ...files);
  return dir;
}
const typed = (text: string, at = '10:00:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: text } });
const picked = (label: string, at = '10:01:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'answered' }] }, ...userPick(), toolUseResult: { answers: { 'Commit the change?': label } } });
function run(dir: string, rows: string[], command = 'git commit -m x') {
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${rows.join('\n')}\n`);
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `excl-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
}
const passes = (text: string, dir = repo(), command?: string) => { const r = run(dir, [typed(text)], command); assert.equal(r.status, 0, `${text}\n${r.stderr}`); };
const asks = (text: string, dir = repo(), command?: string) => {
  const r = run(dir, [typed(text)], command);
  assert.equal(r.status, 2, `the commit is held: ${text}`);
  assert.match(String(r.stderr), /Blocked: git commit/);
  return String(r.stderr);
};

const CONSENT = '- Commit each project with the commit checkpoint.';
const prompt = (consent: string) => `Task: fix the form.\n${consent}\n- Do not commit .alfred/. No AI attribution in commits or PR text.\n- Report at the end.`;

test('the prompt shape: a consent bullet, an .alfred/ exclusion and a noun use of commits pass', () => { passes(prompt(CONSENT)); });
test('the same prompt with no consent bullet asks', () => { asks(prompt('- Keep the change small.')); });
test('the same prompt committing a file under .alfred/ asks and names the path', () => {
  assert.match(asks(prompt(CONSENT), repo(['.alfred/notes.txt'])), /\.alfred\/notes\.txt/);
});

for (const form of [
  'do not commit .env.', 'never commit config/local.yml', 'Do not commit notes.md!', 'do not commit `.alfred/`',
  'do not commit .env, config/local.yml and dist/', 'never commit .env or .npmrc', 'Please note; do not commit secrets',
  'never commit credentials', 'do not commit keys', 'do not commit tokens', 'do not commit passwords', 'do not commit generated files',
  'never commit build output', 'do not commit node_modules', 'do not commit secrets, tokens, and passwords.',
  'No trailers in commits.', 'Nothing about tools in the commit.', 'No attribution in any commit.', 'Do not add trailers to commits.',
  'No mention of commits.', "don't commit .env",
]) {
  test(`an exclusion or noun form beside 'commit it' passes: ${form}`, () => {
    passes(`commit it. ${form}`);
    passes(`- commit it\n- ${form}`);
  });
  test(`an exclusion or noun form alone gives no consent: ${form}`, () => { asks(form); });
}

for (const form of [
  'do not commit', 'do not commit yet', 'do not commit it', 'do not commit this', 'do not commit that', 'do not commit anything',
  'do not commit the change', 'do not commit until I review', 'never commit', 'do not commit .env yet', 'do not commit .env, or anything',
  'do not commit this/that', 'do not commit and/or push', 'do not commit ./', 'do not commit /', 'do not commit ~/notes.txt',
  'do not commit ../other/a.txt', 'do not commit *.env', 'do not commit ...', 'do not commit the .env file',
  'I told you not to commit', 'You are not allowed to commit', 'do not commit secrets file', 'commit it tomorrow', 'I will commit it myself',
  'do not commit .env\nor anything else',
]) {
  test(`a cancelling form beside 'commit it' asks: ${JSON.stringify(form)}`, () => { asks(`commit it. ${form}`); });
}

test('an excluded path covers the files under it, and no file beside it', () => {
  asks('commit it. do not commit src/gen', repo(['src/gen/a.txt']));
  passes('commit it. do not commit src/gen', repo(['src/general.txt']));
  asks('commit it. do not commit local.yml', repo(['config/local.yml']));
  asks('commit it. never commit Config/Local.yml', repo(['config/local.yml']));
  asks('commit it. do not commit node_modules', repo(['node_modules/x/index.js']));
});
test('an excluded file the command itself adds or names is found', () => {
  asks('commit it. do not commit .env', repo(['.env'], false), 'git add -A && git commit -m x');
  asks('commit it. do not commit .env', repo(['.env'], false), 'git add .env && git commit -m x');
  asks('commit it. do not commit .env', repo(['.env'], false), 'git add -f . && git commit -m x');
  asks('commit it. do not commit .env', repo(['a.txt']), 'git add "$F" && git commit -m x');
  passes('commit it. do not commit .env', repo(['a.txt'], false), 'git add a.txt && git commit -m x');
});
test('an excluded untracked file from before the change is still found when the command adds it', () => {
  const dir = repo(['a.txt']);
  fs.writeFileSync(path.join(dir, '.env'), 'one\n');
  const state = path.join(dir, '.alfred', 'state', 'sessions');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'untracked-at-start-unborn'), '.env\n');
  asks('commit it. do not commit .env', dir, 'git add .env && git commit -m x');
});
test('a second commit in the same command is not covered beside an exclusion', () => {
  asks('commit it. do not commit .env', repo(['a.txt']), 'git commit -m x && git add .env && git commit -m y');
});
test("a heredoc commit message does not cost the exclusion reading its file list", () => {
  passes('commit it. do not commit .env', repo(), 'git commit -m "$(cat <<\'EOF\'\nfix: the form\nEOF\n)"');
});
test("a person's answered 'Commit now' after the excluding turn is its own consent", () => {
  const r = run(repo(['.env']), [typed('fix it. do not commit .env'), picked('Commit now (Recommended)')]);
  assert.equal(r.status, 0, String(r.stderr));
});
