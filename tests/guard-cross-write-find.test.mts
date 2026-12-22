// A find that deletes or edits past the workspace is judged as the write it is: `-delete` and the `{}` of an exec
// action stand for the find's start points. The guard runs as its own process under a fake HOME.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite, verdictOf, askText } from '../scripts/hook-test-env.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { scanShell } from '../stack/hooks/shell-writes.mts';

isolateHookSuite({ ownTmp: true });

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-cross-project-write.js');
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'xw-find-')));
const at = (rel: string) => path.join(top, ...rel.split('/'));
const put = (rel: string, text = 'x\n') => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
const shellPath = (p: string) => p.replace(/\\/g, '/');

put('ws/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(at('ws'), { children: ['api'] });
put('ws/api/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(at('ws/api'), { parent: '..' });
for (const d of ['ws', 'ws/api']) spawnSync('git', ['init', '-q'], { cwd: at(d) });
put('ws/api/build/a.txt');
put('home/.sample-tool/data/a.txt');
put('home/allowed-area/a.txt');
put('home/other-app/notes.md');
fs.mkdirSync(at('tmp-area'));
fs.symlinkSync(at('home/.sample-tool/data'), at('ws/api/lnk'), process.platform === 'win32' ? 'junction' : 'dir');
const acct = at('home/.claude');
const mem = path.join(acct, 'projects', at('ws').normalize('NFC').replace(/[^A-Za-z0-9]/g, '-'), 'memory');
fs.mkdirSync(mem, { recursive: true });
fs.writeFileSync(path.join(mem, 'MEMORY.md'), 'x\n');

const OUT = shellPath(at('home/.sample-tool/data'));
const MEM = shellPath(mem);
const SIBLING = shellPath(at('home/other-app'));

function run(command: string, session = 'xf', hook = GUARD): SpawnSyncReturns<string> {
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: at('home'), USERPROFILE: at('home'), CLAUDE_PROJECT_DIR: at('ws/api'), CLAUDE_CONFIG_DIR: acct,
    TMPDIR: at('tmp-area'), TEMP: at('tmp-area'), TMP: at('tmp-area'), ALFRED_CODE_ALLOW_WRITE_OUTSIDE: at('home/allowed-area'),
  };
  delete env.CLAUDE_CODE_PROJECT_DIR_NAME;
  delete env.ALFRED_CODE_WORKSPACE;
  delete env.UNSET;
  const input = JSON.stringify({ cwd: at('ws/api'), session_id: session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  return spawnSync(process.execPath, [hook], { cwd: at('ws/api'), input, encoding: 'utf8', env });
}
const asked = (command: string, session?: string): string => {
  const r = run(command, session);
  assert.strictEqual(verdictOf(r), 'ask', `${command}: ${r.stdout}${r.stderr}`);
  return askText(r);
};
const passes = (command: string): void => {
  const r = run(command);
  assert.strictEqual(r.status, 0, `${command}: ${r.stderr}`);
  assert.strictEqual(r.stdout, '', `${command}: ${r.stdout}`);
};
const classOf = (session: string): unknown => (JSON.parse(fs.readFileSync(at(`ws/api/.alfred/statistics/hook-blocks/${session}.jsonl`), 'utf8').trim().split('\n')[0] ?? '{}') as { cls?: unknown }).cls;

test("a find that deletes in a member's memory asks as the rm does", () => {
  const rm = asked(`rm ${MEM}`, 'rm-mem');
  for (const [session, command] of [['delete-mem', `find ${MEM} -delete`], ['exec-mem', `find ${MEM} -name '*.md' -exec rm {} +`]] as const) {
    assert.strictEqual(asked(command, session), rm, command);
    assert.strictEqual(classOf(session), 'critical', command);
  }
});

test('a find that deletes or edits past the workspace asks as a write', () => {
  const rm = asked(`rm -r ${OUT}`);
  for (const command of [
    `find ${OUT} -delete`,
    `find ${OUT} -type f -exec rm {} +`,
    `find ${OUT} -execdir unlink {} \\;`,
    `find build ${OUT} -delete`,
    `cd ${OUT} && find . -delete`,
    `cd ${OUT} && find -delete`,
    `bash -c 'find ${OUT} -delete'`,
    `find -E ${OUT} -delete`,
    `find lnk/ -delete`,
    `find -L lnk -delete`,
    `sudo find ${OUT} -delete`,
  ]) assert.match(asked(command), /outside|past|another/i, command);
  assert.strictEqual(asked(`find ${OUT} -delete`), rm, 'the text of the rm');
  asked(`find ${OUT} -name a.txt -exec sed -i s/a/b/ {} +`);
  asked(`find ${OUT} -exec mv {} build \\;`);
});

test('a find that deletes in a sibling project is named a write', () => {
  assert.strictEqual(asked(`find ${SIBLING} -delete`), asked(`rm -r ${SIBLING}`));
});

test('pin: a find in the project, one that only reads, and what rm leaves unjudged', () => {
  for (const command of [
    'find build -delete',
    "find . -name '*.tmp' -delete",
    'find build -exec rm {} +',
    `find ${OUT} -name a.txt`,
    `find ${OUT} -exec grep -l x {} +`,
    `find ${shellPath(at('home/allowed-area'))} -delete`,
    'find "$UNSET" -delete',
    'find lnk -delete',
  ]) passes(command);
});

// The same question through the dispatcher a plugin install runs.
const DISPATCHER = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'shell-guards.js');
const askedBoth = (command: string): void => {
  asked(command);
  const r = run(command, 'xf-dispatch', DISPATCHER);
  assert.strictEqual(verdictOf(r), 'ask', `dispatcher: ${command}: ${r.stdout}${r.stderr}`);
};

test("a find from '.' in a folder reached through a project link is the folder, not the link", () => {
  for (const command of [
    'cd lnk && find . -name a.txt -exec rm {} +',
    'cd lnk && find . -name a.txt -execdir unlink {} \\;',
    'cd lnk && find -name a.txt -exec rm {} \\;',
    'cd lnk && find . -delete',
  ]) askedBoth(command);
});

test('a start point the scan cannot read keeps the {} where the shell stands', () => {
  for (const command of [
    `cd ${OUT} && find "$D" -exec rm {} +`,
    `cd ${OUT} && for d in a b; do find "$d" -exec rm -f {} \\; ; done`,
    `cd ${OUT} && find $1 -exec rm {} +`,
  ]) askedBoth(command);
});

test('a wrapped command of an exec action is judged as the command', () => {
  for (const command of [
    `find ${OUT} -exec sudo rm {} +`,
    `find ${OUT} -exec env A=1 rm {} \\;`,
    `find ${OUT} -execdir nice -n 5 unlink {} \\;`,
    `find ${OUT} -ok command rm {} \\;`,
    `find ${OUT} -exec nohup rm -f {} +`,
    `find ${OUT} -exec time -p rm {} \\;`,
    `find ${OUT} -exec sh -c 'rm {}' \\;`,
    `find ${OUT} -exec sh -c 'rm "$1"' _ {} \\;`,
    `find ${OUT} -exec sudo bash -c 'rm -f "$@"' _ {} +`,
    `find ${OUT} -exec sh -c 'echo x > "$0"' {} \\;`,
  ]) asked(command);
  for (const command of ['find build -exec sudo rm {} +', "find build -exec sh -c 'rm \"$1\"' _ {} \\;", `find ${OUT} -exec sh -c 'grep x "$1"' _ {} \\;`]) passes(command);
});

test('grouped BSD options are options, and a group with L or H follows links', () => {
  for (const command of [`find -EX ${OUT} -delete`, 'find -sL lnk -delete', 'find -Hx lnk -delete']) asked(command);
  passes('find -EX lnk -delete');
});

test('a target under a project link that leads outside is judged where it lands', () => {
  fs.mkdirSync(at('home/.sample-tool/data/sub'), { recursive: true });
  put('ws/api/shared/a.txt');
  fs.symlinkSync(at('ws/api/shared'), at('ws/api/inner'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const command of ['find lnk/sub -delete', 'find lnk/* -delete', 'rm -r lnk/sub', 'rm lnk/a.txt', 'rm -r lnk/', 'rm -r ./lnk/']) asked(command);
  for (const command of ['rm lnk', 'rm inner/a.txt', 'rm -r inner/', 'find inner/ -delete']) passes(command);
});

test('1,000 start points with 1,000 {} are judged once each, fast', () => {
  const starts = Array.from({ length: 1000 }, (_, i) => `d${i}`).join(' ');
  const began = Date.now();
  passes(`find ${starts} -exec rm ${'{} '.repeat(1000)}+`);
  assert.ok(Date.now() - began < 2000, `${Date.now() - began} ms`);
  const each = Date.now();
  passes(`find ${starts} ${'-exec rm {} + '.repeat(1000)}`);
  assert.ok(Date.now() - each < 2000, `${Date.now() - each} ms`);
});

test("a -delete that is a test's value deletes nothing", () => {
  for (const test_ of ['-name', '-iname', '-path', '-ipath', '-wholename', '-regex', '-iregex', '-newer']) passes(`find ${OUT} ${test_} -delete`);
  asked(`find ${OUT} -name x -delete`);
});

test('pin: a scan that does not ask for finds reads what it read before', () => {
  const read = (command: string) => scanShell(command, {}).targets.map((t) => `${t.verb} ${t.raw}`);
  assert.deepStrictEqual(read(`find ${OUT} -delete`), []);
  assert.deepStrictEqual(read(`find -L lnk -delete`), []);
  assert.deepStrictEqual(read(`find ${OUT} -type f -exec rm {} +`), ['rm {}']);
  assert.deepStrictEqual(read(`find ${OUT} -execdir unlink {} \\;`), ['unlink {}']);
  assert.deepStrictEqual(read(`find ${OUT} -exec mv {} build \\;`), ['mv build', 'mv {}']);
  assert.deepStrictEqual(read(`find ${OUT} -name a.txt -exec sed -i s/a/b/ {} +`), ['sed {}']);
  assert.deepStrictEqual(read(`bash -c 'find ${OUT} -delete'`), []);
});
