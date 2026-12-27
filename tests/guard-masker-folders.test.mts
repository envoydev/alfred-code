// What the output masker reads for a command: every word it is given, and the folders its `cd` steps lead to.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-secret-value.js');
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'masker-folders-')));
test.after(() => fs.rmSync(top, { recursive: true, force: true }));
// made up at run time, with no credential name and no credential shape: only the named file says what it is
const value = (n: number | string) => ['quiet', 'value', n].join('-');
const SET = (v: string) => `<set (${v.length} chars)>`;
let seq = 0;
// a project and a home side by side, the files given relative to each
function fixture(project: Record<string, string>, home: Record<string, string> = {}) {
  const root = path.join(top, `f${++seq}`);
  const [dir, house] = [path.join(root, 'proj'), path.join(root, 'home')];
  for (const [base, files] of [[dir, { '.alfred/install.json': '{}', ...project }], [house, { '.keep': '', ...home }]] as const) {
    for (const [rel, text] of Object.entries(files)) { const p = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  }
  return { dir, house };
}
function run(at: { dir: string, house: string }, payload: object, nodeArgs: string[] = []) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: at.dir, HOME: at.house, USERPROFILE: at.house, CLAUDE_CONFIG_DIR: path.join(at.house, '.claude') };
  return spawnSync(process.execPath, [...nodeArgs, HOOK], { input: JSON.stringify({ session_id: 'mf', cwd: at.dir, ...payload }), encoding: 'utf8', cwd: at.dir, env });
}
// what the model gets of a command's printed output: the masker's replacement, or the output as printed
function shown(at: { dir: string, house: string }, command: string, stdout: string, nodeArgs: string[] = []): string {
  const r = run(at, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false } }, nodeArgs);
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300));
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput.stdout : stdout;
}
const env = (n: number | string) => `PLAIN_NAME=${value(n)}\n`;
const masked = (n: number | string) => `PLAIN_NAME=${SET(value(n))}\n`;

test('a shell reader that cannot load withholds the output of a command that moves the shell', () => {
  const at = fixture({ '.env': env(1), 'deep/.env': env(2) });
  const preload = path.join(top, 'no-reader.cjs');
  fs.writeFileSync(preload, "const M = require('node:module'); const load = M._load;\nM._load = function (id, ...rest) { if (/shell-writes\\.mts$/.test(String(id))) throw new Error('not installed'); return load.call(this, id, ...rest); };\n");
  for (const command of ['cd deep && cat .env', 'pushd deep; cat .env', 'Set-Location deep; Get-Content .env']) {
    assert.match(shown(at, command, env(2), ['--require', preload]), /output withheld: the masker failed/, command);
  }
  assert.strictEqual(shown(at, 'cat .env', env(1), ['--require', preload]), masked(1), 'a command that stays put is masked as before');
});

test('a file named after very many other words is still masked', () => {
  const at = fixture({ 'deep/.env': env(3) });
  const words = Array.from({ length: 400 }, (_, i) => `n${i}.txt`).join(' ');
  assert.strictEqual(shown(at, `cat ${words} deep/.env`, env(3)), masked(3));
});

test('a background call that names a credential file after very many words is refused', () => {
  const at = fixture({ 'deep/.env': `API_KEY=${value(4)}\n` });
  const words = Array.from({ length: 100 }, (_, i) => `n${i}.txt`).join(' ');
  const r = legacyBlock(run(at, { hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: `cat ${words} deep/.env`, run_in_background: true } }));
  assert.strictEqual(r.status, 2, 'the call is refused');
  assert.match(r.stderr, /names a credential file \(\.env\)/);
});

test('a folder reached through steps the text spells out is followed', () => {
  const at = fixture({ 'deep/.env': env(5), '.git/HEAD': 'ref: refs/heads/main\n' }, { 'deep/.env': env(6), 'other/.env': env(7) });
  for (const [command, n] of [
    ['cd ~ && cd deep && cat .env', 6],
    ['cd && cd deep && cat .env', 6],
    ['D=deep; cd "$D" && cat .env', 5],
    ["bash -c 'cd deep && cat .env'", 5],
    ["cd ~ && bash -c 'cd other && cat .env'", 7],
    ['cd -- ~/other && cat .env', 7],
    ['cd "$(git rev-parse --show-toplevel)/deep" && cat .env', 5],
  ] as const) assert.strictEqual(shown(at, command, env(n)), masked(n), command);
});

test('a folder that cannot be told from the text is looked for in the project', () => {
  const at = fixture({ 'a/b/.env': env(8), 'c/keys/id_rsa': '-', 'c/config/.env.local': env(9), 'node_modules/x/.keep': '' });
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat .env', env(8)), masked(8));
  assert.strictEqual(shown(at, 'cd "$(cat where.txt)" && cat config/.env.local', env(9)), masked(9));
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && cat .env*', env(9)), masked(9));
});

test('more files of one name than the masker reads withholds the output, with the reason', () => {
  const at = fixture(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`p${i}/.env`, env(100 + i)])));
  assert.match(shown(at, 'cd "$ELSEWHERE" && cat .env', env(100)), /output withheld: .*cd .*folder/);
  assert.strictEqual(shown(at, 'cd "$ELSEWHERE" && npm test', 'all good\n'), 'all good\n', 'no credential file is named');
  assert.strictEqual(shown(at, 'cd p1 && cat .env', env(101)), masked(101), 'a folder the text names is read alone');
});
