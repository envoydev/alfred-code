// Very long lists and very deep documents: the value masker and the write reader must answer, never die on the call stack.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const VALUE = 'quiet' + 'value77';
const LONG = 130000; // a very long list
const DEEP = 20000; // a very deep document
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'long-lists-')));
const [dir, home] = [path.join(top, 'proj'), path.join(top, 'home')]; // the home beside the project, never in it
test.after(() => fs.rmSync(top, { recursive: true, force: true }));
const put = (rel: string, text: string) => { const p = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p.replace(/\\/g, '/'); };
const nested = (head: string) => `{${head},"a":${'['.repeat(DEEP)}${']'.repeat(DEEP)}}`;
const run = (hook: string, payload: object | null, args: string[] = [], env: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [path.join(HOOKS, hook), ...args], {
  input: payload ? JSON.stringify({ session_id: 'll', cwd: dir, ...payload }) : '', encoding: 'utf8', cwd: dir,
  env: { ...process.env, CLAUDE_PROJECT_DIR: dir, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ...env },
});
put('.alfred/install.json', '{}');
put('deep/.env', `PLAIN_NAME=${VALUE}\n`);

test('a value of a file behind a very long chain of folder steps is still masked', () => {
  const r = run('guard-secret-value.js', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: `cd deep; ${'popd;'.repeat(LONG)}cat .env` }, tool_response: { stdout: `${VALUE}\n`, stderr: '', interrupted: false, isImage: false } });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 200));
  assert.ok(r.stdout.includes('<set (12 chars)>'), 'the printed value is masked');
});

test('a delete of plugin code in a nested find script of very many words asks', () => {
  const target = put('../home/.claude/plugins/cache/x/a.js', 'x\n');
  for (const words of [2, LONG]) {
    const command = `find . -exec bash -c 'bash -c "rm ${target} ${'a '.repeat(words)}" _ "$1"' _ {} \\;`;
    const r = run('guard-cross-project-write.js', { hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command } }, [], { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write' });
    assert.match(r.stdout, /"permissionDecision":"ask"/, `the write is asked about at ${words} words`);
  }
});

test('the redacted view of a JSON nested past the stack shows no value', () => {
  for (const [name, head] of [['deepdoc', `"password":"${VALUE}"`], ['auth.json', `"github-oauth":{"github.com":"${VALUE}"}`]] as const) {
    const r = run('guard-secret-value.js', null, ['--redacted', put(name, nested(head))]);
    assert.strictEqual(r.status, 0, r.stderr.slice(0, 200));
    assert.ok(!r.stdout.includes(VALUE), `${name}: no value in the view`);
    assert.match(r.stdout, /nested too deep - no redacted view is built/, `${name}: the view says why`);
  }
});

test('a filtered view that cannot be built says so on stderr, where the filter cannot drop it', () => {
  const r = run('guard-secret-value.js', null, ['--redacted', put('filtered.json', nested(`"password":"${VALUE}"`)), '--note-to-stderr']);
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 200));
  assert.match(r.stderr, /nested too deep - no redacted view is built/, 'the reason is on stderr');
  assert.strictEqual(r.stdout, '', 'nothing for the filter to read');
});

test('the masker reads a JSON nested past the stack, after a call and after a failed one', () => {
  put('deep.json', nested(`"password":"${VALUE}"`));
  const r = run('guard-secret-value.js', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'cat deep.json' }, tool_response: { stdout: `${VALUE}\n`, stderr: '', interrupted: false, isImage: false } });
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput.stdout, '<set (12 chars)>\n');
  const failed = run('guard-secret-value.js', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'cat deep.json' }, error: `x ${VALUE}` });
  assert.strictEqual(failed.status, 0, failed.stderr.slice(0, 200));
});

test('a presence listing of a JSON nested past the stack names its keys', () => {
  const r = run('guard-secret-value.js', null, ['--presence', put('leaf.json', `{"password":"${VALUE}","a":${'{"b":'.repeat(DEEP)}"x"${'}'.repeat(DEEP)}}`)]);
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 200));
  assert.match(r.stdout, /^password=set \(12 chars\)$/m);
  assert.ok(!r.stdout.includes(VALUE), 'a presence listing names no value');
});
