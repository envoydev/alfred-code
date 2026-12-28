// What two guards pay per word of a long command. Each asked the disk about the same path once per word, so 60,000
// characters of `mkdir a a a` took one of them 20 seconds. The count of those calls does not depend on the machine's load.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { pathToFileURL } from 'node:url';

const DISPATCHER = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'shell-guards.js');
const GUARDS = ['preferences-session', 'guard-config-protection'];
const SHAPES: [string, (length: number) => string][] = [
  ['mkdir', (length) => `mkdir${' a'.repeat((length - 5) / 2)}`],
  ['redirects', (length) => `ls${' >f'.repeat((length - 2) / 3)}`],
];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'paths-time-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const home = path.join(root, 'home');
const project = path.join(root, 'project');
for (const folder of [home, path.join(project, '.claude')]) fs.mkdirSync(folder, { recursive: true });
spawnSync('git', ['init', '-q'], { cwd: project });
fs.writeFileSync(path.join(project, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
const counter = path.join(root, 'count.mjs');
fs.writeFileSync(counter, `import fs from 'node:fs';
const native = fs.realpathSync.native;
let calls = 0;
fs.realpathSync.native = (...args) => { calls++; return native(...args); };
process.on('exit', () => process.stderr.write('\\nrealpaths ' + calls + '\\n'));
`);
const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, 'acct'), CLAUDE_PROJECT_DIR: project };

function judge(guard: string, command: string): { ms: number; realpaths: number } {
  const input = JSON.stringify({ session_id: 't', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: project });
  const from = Date.now();
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(counter).href, DISPATCHER, guard], { input, env, cwd: project, encoding: 'utf8', timeout: 180_000 });
  assert.equal(run.signal, null, `${guard}: no answer`);
  return { ms: Date.now() - from, realpaths: Number(/realpaths (\d+)/.exec(run.stderr)?.[1]) };
}

test('a path is resolved on disk once, however many words name it', () => {
  for (const guard of GUARDS) for (const [name, build] of SHAPES) {
    const { realpaths } = judge(guard, build(30_000));
    assert.ok(realpaths < 200, `${guard} ${name}: ${realpaths} realpath calls`);
  }
});

test('three times the text takes under four times as long', () => {
  for (const guard of GUARDS) for (const [name, build] of SHAPES) {
    const [small, large] = [judge(guard, build(100_000)).ms, judge(guard, build(300_000)).ms];
    assert.ok(large < 4 * small + 2000, `${guard} ${name}: ${small} ms for 100,000 characters, ${large} ms for 300,000`);
  }
});
