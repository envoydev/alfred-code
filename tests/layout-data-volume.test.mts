// macOS spells each path a second time through the data volume (`/System/Volumes/Data/<path>`). The delete guard and the
// cross-project guard judge both spellings the same. Each row drives a guard as its own process over made-up folders; no
// command is ever run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { withoutDataAlias } from '../stack/hooks/layout-data-volume.mts';

isolateHookSuite({ ownTmp: true });
const hook = (name: string): string => path.join(import.meta.dirname, '..', 'stack', 'hooks', `${name}.js`);
const RM = hook('guard-catastrophic-rm');
const CROSS = hook('guard-cross-project-write');
const CONFIG = hook('guard-config-protection');
const MAC = process.platform === 'darwin';
const skip = MAC ? false : 'the second spelling is macOS alone';
const VOLUME = '/System/Volumes/Data';

test('the prefix is taken off on macOS alone, in any case, at a folder boundary', () => {
  const plain = (p: string): string => withoutDataAlias(p, 'darwin');
  assert.deepEqual(
    [`${VOLUME}/Users/x`, '/system/volumes/data/Users/x', VOLUME, `${VOLUME}/`, `${VOLUME}X/Users/x`, '/Users/x', `a${VOLUME}`, ''].map(plain),
    ['/Users/x', '/Users/x', '/', '/', `${VOLUME}X/Users/x`, '/Users/x', `a${VOLUME}`, ''],
  );
  for (const platform of ['linux', 'win32']) assert.equal(withoutDataAlias(`${VOLUME}/Users/x`, platform), `${VOLUME}/Users/x`);
});

const BASE = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'data-volume-')));
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));
const folder = (...parts: string[]): string => {
  const made = path.join(BASE, ...parts);
  fs.mkdirSync(made, { recursive: true });
  return made;
};
const HOME = folder('home');
const PROJECT = folder('home', 'work', 'proj');
const OTHER = folder('home', 'work', 'other');
folder('home', 'work', 'proj', 'build');
fs.writeFileSync(path.join(PROJECT, 'build', 'a.txt'), 'x\n');
fs.writeFileSync(path.join(OTHER, 'a.txt'), 'x\n');
spawnSync('git', ['init', '-q'], { cwd: PROJECT });
const long = (p: string): string => `${VOLUME}${p}`;
if (MAC) {
  fs.symlinkSync(long(HOME), path.join(PROJECT, 'to-home'));
  fs.symlinkSync(long(path.join(PROJECT, 'build')), path.join(PROJECT, 'to-build'));
}

function judge(guard: string, toolName: string, toolInput: Record<string, unknown>, project = PROJECT): number | string {
  const input = JSON.stringify({ tool_name: toolName, tool_input: toolInput, session_id: 'data-volume', cwd: project, hook_event_name: 'PreToolUse' });
  return verdictOf(spawnSync(process.execPath, [guard], { input, encoding: 'utf8', cwd: PROJECT, timeout: 60000, env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: project, CLAUDE_CONFIG_DIR: path.join(HOME, '.claude') } }));
}
const bash = (guard: string, command: string, project?: string): string => `${judge(guard, 'Bash', { command }, project)} ${command}`;
const rows = (verdict: number | string, commands: string[]): string[] => commands.map((command) => `${verdict} ${command}`);

test('a delete of the home folder, the project or a folder holding them asks under either spelling', { skip }, () => {
  const spellings = (p: string): string[] => [p, long(p), `${VOLUME.toLowerCase()}${p}`];
  const commands = [HOME, PROJECT, path.dirname(PROJECT), BASE].flatMap(spellings).map((p) => `rm -rf ${p}`);
  commands.push(`rm -rf ${long(HOME)}/`, `rm -rf ${long(PROJECT)}/*`, `rm -rf ${VOLUME}`, `rm -rf ${VOLUME}/*`,
    `rm -rf ${VOLUME}/usr ${VOLUME}/etc`, `cd ${long(PROJECT)} && rm -rf ../proj`, 'rm -rf to-home/',
    `python3 -c "import shutil; shutil.rmtree('${long(HOME)}')"`);
  assert.deepEqual(commands.map((command) => bash(RM, command)), rows('ask', commands));
  assert.equal(judge(RM, 'Bash', { command: `rm -rf ${PROJECT}` }, long(PROJECT)), 'ask');
});

test('a delete, a write and a read inside the project pass under either spelling', { skip }, () => {
  const inside = long(PROJECT);
  const commands = [`rm -rf ${inside}/build`, `rm ${inside}/build/a.txt`, `echo x > ${inside}/build/b.txt`, `cp build/a.txt ${inside}/build/c.txt`,
    `cat ${inside}/build/a.txt`, `cd ${inside} && rm build/a.txt`, `cd ${inside}/build && echo x > b.txt`, 'rm to-build/a.txt', 'echo x > to-build/b.txt'];
  assert.deepEqual(commands.map((command) => bash(CROSS, command)), rows(0, commands));
  assert.deepEqual(commands.slice(0, 2).map((command) => bash(RM, command)), rows(0, commands.slice(0, 2)));
  assert.equal(judge(CROSS, 'Write', { file_path: `${inside}/build/d.txt`, content: 'x' }), 0);
  assert.equal(judge(CROSS, 'Read', { file_path: `${inside}/build/a.txt` }), 0);
  assert.equal(judge(CROSS, 'Bash', { command: `rm ${PROJECT}/build/a.txt` }, inside), 0);
});

test('a folder outside the project, or one that only starts like the volume, asks under either spelling', { skip }, () => {
  const commands = [`rm -rf ${OTHER}`, `rm -rf ${long(OTHER)}`, `echo x > ${long(OTHER)}/b.txt`, `cd ${long(OTHER)} && rm a.txt`, 'rm -rf to-home/work/other',
    `rm -rf ${VOLUME}X${PROJECT}/build`, `echo x > ${VOLUME}X${PROJECT}/b.txt`];
  assert.deepEqual(commands.map((command) => bash(CROSS, command)), rows('ask', commands));
  assert.equal(judge(CROSS, 'Write', { file_path: `${long(OTHER)}/d.txt`, content: 'x' }), 'ask');
});

// A write that switches a guard off, or opens a folder outside, in the settings of the project or of the account.
const OFF = '{"env":{"ALFRED_CODE_HOOKS_OFF":"guard-catastrophic-rm"}}';
const settingsFiles = (): [string, string][] => [
  [path.join(PROJECT, '.claude', 'settings.json'), OFF],
  [path.join(HOME, '.claude', 'settings.json'), OFF],
  [path.join(PROJECT, '.alfred', 'variables.json'), JSON.stringify({ AllowWriteOutside: [OTHER] })],
];
function switchVerdicts(guard: string, file: string, text: string): (number | string)[] {
  const quoted = text.replaceAll('"', '\\"');
  return [
    judge(guard, 'Write', { file_path: file, content: text }),
    judge(guard, 'Edit', { file_path: file, old_string: '{}', new_string: text }),
    judge(guard, 'Bash', { command: `echo "${quoted}" > ${file}` }),
  ];
}

test('a write that switches a guard off is read the same under either spelling', { skip }, () => {
  for (const [file, text] of settingsFiles()) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}');
    const plain = switchVerdicts(CONFIG, file, text);
    assert.ok(plain.every((verdict) => verdict !== 0), `the plain spelling is held: ${file} ${plain.join(' ')}`);
    assert.deepEqual(switchVerdicts(CONFIG, long(file), text), plain, long(file));
  }
});

test('without the reader of the prefix the settings guard still judges the plain spelling', { skip }, () => {
  const copy = folder('hooks-without-reader');
  fs.cpSync(path.dirname(CONFIG), copy, { recursive: true });
  fs.rmSync(path.join(copy, 'layout-data-volume.mts'));
  const [file, text] = settingsFiles()[0] as [string, string];
  assert.deepEqual(switchVerdicts(path.join(copy, path.basename(CONFIG)), file, text), switchVerdicts(CONFIG, file, text));
});
