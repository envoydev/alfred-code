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
import { hookCpuMs } from './cpu-fixture.mts';
import { scanShell } from '../stack/hooks/shell-writes.mts';
import { ownPath, underStarts } from '../stack/hooks/shell-writes-find.mts';
import { PROTECTED_DIRS, PROTECTED_FILES } from '../stack/hooks/permission-park-constants.mts';
import { ALWAYS_ASK_RE, TREE_ALWAYS_ASK_RE } from '../stack/hooks/run-made-constants.mts';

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

function run(command: string, session = 'xf', hook = GUARD, cwd = at('ws/api')): SpawnSyncReturns<string> {
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: at('home'), USERPROFILE: at('home'), CLAUDE_PROJECT_DIR: at('ws/api'), CLAUDE_CONFIG_DIR: acct,
    TMPDIR: at('tmp-area'), TEMP: at('tmp-area'), TMP: at('tmp-area'), ALFRED_CODE_ALLOW_WRITE_OUTSIDE: at('home/allowed-area'),
  };
  delete env.CLAUDE_CODE_PROJECT_DIR_NAME;
  delete env.ALFRED_CODE_WORKSPACE;
  delete env.UNSET;
  const input = JSON.stringify({ cwd, session_id: session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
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
  const once = hookCpuMs(() => passes(`find ${starts} -exec rm ${'{} '.repeat(1000)}+`));
  assert.ok(once < 2000, `${once} ms of CPU`);
  const each = hookCpuMs(() => passes(`find ${starts} ${'-exec rm {} + '.repeat(1000)}`));
  assert.ok(each < 2000, `${each} ms of CPU`);
});

test("a -delete that is a test's value deletes nothing", () => {
  for (const test_ of ['-name', '-iname', '-path', '-ipath', '-wholename', '-regex', '-iregex', '-newer']) passes(`find ${OUT} ${test_} -delete`);
  asked(`find ${OUT} -name x -delete`);
});

// What the guard cannot read is stopped, never passed: a deny that names another route, at the default guard level.
const stopped = (command: string): string => {
  const r = run(command);
  assert.ok(['ask', 'deny'].includes(String(verdictOf(r))), `${command.slice(0, 120)}: ${r.stdout}${r.stderr}`);
  return `${r.stdout}${r.stderr}`;
};

// The find of another tree, running `script` for each match as `$1`.
const eachOf = (from: string, script: string): string => `find ${from} -name '*.md' -exec sh -c '${script}' _ {} \\;`;

test("only a script's target that starts with what find hands over is judged under the start points", () => {
  for (const script of ['cp "$1" "build/$(basename "$1")"', 'cat "$1" > logs/$n', 't=$(mktemp); sort "$1" > "$t"', 'cat "$1" > "$LOG"', 'cp "$1" "$DEST/"']) passes(eachOf(OUT, script));
  for (const script of ['rm "$1"', 'f=$1; rm $f', 'mv "$1" "$1.bak"', 'echo x > "$1"', 'rm "${1%.md}.bak"', 'd=$(dirname "$1"); rm "$d/x"', 'for f; do rm "$f"; done',
    'for f in "$@"; do rm "$f"; done', 'rm "$(dirname "$1")/x"']) asked(eachOf(OUT, script));
});

test('a command of more targets than the cap is left unread, so it asks', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`).join(' ');
  passes(`rm ${names(5000)}`);
  assert.match(stopped(`rm ${names(5001)}`), /smaller piece/);
  const starts = Array.from({ length: 1500 }, (_, i) => `s${i}`).join(' ');
  const ends = Array.from({ length: 1500 }, (_, i) => `{}/t${i}`).join(' ');
  asked(`find ${starts} -exec rm ${ends} + ; rm ${OUT}/a.txt`);
  const big = `find ${starts} -exec rm ${ends} +`;
  stopped(`${big}; ${big}; ${big}`);
  // one path named past the cap is one judgement, and nothing after it in the same command is dropped
  const again = 'f '.repeat(5002);
  asked(`find build -exec rm ${again}\\; -exec rm ${OUT}/a.txt \\;`);
  asked(`find build -exec rm ${again}\\; -exec rm ${again}\\; -exec rm ${OUT}/a.txt \\;`);
});

test('an env -S string inside a find action is unread', () => {
  for (const command of [`find ${OUT} -exec env -S "rm {}" \\;`, `find build -exec env --split-string='rm {}' \\;`, `find build -exec sudo env -iS 'rm {}' \\;`]) stopped(command);
});

test('the wrappers, shells and nested scripts of an exec action are the scan\'s own', () => {
  for (const command of [
    `find ${OUT} -execdir rm a.txt \\;`,
    `find ${OUT} -okdir rm ./a.txt \\;`,
    `find ${OUT} -exec timeout 5 rm {} \\;`,
    `find ${OUT} -exec stdbuf -o0 rm {} \\;`,
    `find ${OUT} -exec busybox rm {} \\;`,
    `find ${OUT} -exec fish -c 'rm $argv' {} \\;`,
    `find ${OUT} -exec sh -c 'cd "$1" && rm -rf x' _ {} \\;`,
    `find ${OUT} -exec sh -c 'find "$1" -delete' _ {} \\;`,
    `find ${OUT} -exec sh -c 'find "$1" -name x -exec rm {} +' _ {} \\;`,
    `find ${OUT} -exec sh -c 'sh -c "rm \\"$1\\""' _ {} \\;`,
    `find ${OUT} -exec sudo find {} -delete \\;`,
  ]) asked(command);
  stopped(`find build -exec sh -c 'sh -c "sh -c ls"' _ {} \\;`);
  for (const command of [`find build -execdir rm a.txt \\;`, `find ${OUT} -exec rm build/a.txt \\;`, `find ${OUT} -exec sh -c 'sh -c "cat \\"$1\\""' _ {} \\;`]) passes(command);
});

test("a primary's value is no action and no test name", () => {
  asked(`find ${OUT} -printf -name -delete`);
  asked(`find ${OUT} -fprintf out.txt -name -delete`);
  for (const test_ of ['-user', '-perm', '-size', '-lname', '-printf', '-fstype']) passes(`find ${OUT} ${test_} -delete`);
});

test('a write through a link that is the last part of the path is judged where it lands', () => {
  fs.symlinkSync(at('home/.sample-tool/data/a.txt'), at('ws/api/flnk.txt'));
  fs.symlinkSync(at('home/.sample-tool/data/not-there.txt'), at('ws/api/dangling.txt'));
  for (const command of ['echo x > flnk.txt', 'echo x > ./flnk.txt', 'echo x > dangling.txt', 'cp build/a.txt lnk', 'mv build/a.txt lnk']) asked(command);
  for (const command of ['rm flnk.txt', 'rm dangling.txt', 'mv flnk.txt build/', 'ln -sfn build flnk.txt']) passes(command);
});

test('a find that follows links and deletes or edits asks, one that reads does not', () => {
  for (const command of ['find -L build -delete', 'find build -follow -delete', 'find -L build -exec rm {} +', `find -L . -name '*.txt' -exec sed -i s/a/b/ {} +`]) {
    assert.match(asked(command), /follows links/, command);
  }
  for (const command of ['find -L build -name a.txt', 'find -L . -type f -exec grep x {} +', 'find build -name -follow -delete']) passes(command);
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

test('a path with a drive or a share is no name in a folder, where the platform reads it so', () => {
  for (const raw of ['C:/x', 'c:/x', 'C:\\x', '\\\\server\\share\\x', '//server/share/x', '\\x', '/c/x']) {
    assert.deepStrictEqual(underStarts(raw, path.win32), [raw], raw);
    assert.ok(ownPath(raw, path.win32), raw);
  }
  // relative to drive C's own current folder, which the reader cannot know
  assert.deepStrictEqual(underStarts('C:x', path.win32), ['C:x', '{}/C:x']);
  assert.ok(!ownPath('C:x', path.win32));
  // on POSIX every one of these is a name in the folder
  for (const raw of ['C:/x', 'C:\\x', '\\\\server\\share\\x', 'C:x', 'x', './x', 'a/b']) {
    assert.deepStrictEqual(underStarts(raw, path.posix), [raw, `{}/${raw}`], raw);
    assert.ok(!ownPath(raw, path.posix), raw);
  }
  for (const flavour of [path.win32, path.posix]) {
    for (const raw of ['/x', '~/x', '$D/x', '`pwd`/x', '{}']) assert.deepStrictEqual(underStarts(raw, flavour), [raw], raw);
    assert.deepStrictEqual(underStarts('x', flavour), ['x', '{}/x']);
    // a name beside the match is beside a match under the start point, never beside the start point itself
    assert.deepStrictEqual(underStarts('{}.bak', flavour), ['{}/matched-name.bak']);
    assert.deepStrictEqual(underStarts('{}/x', flavour), ['{}/x']);
  }
});

// The same folder by every spelling Windows and its Git Bash take, bare and quoted.
test('on Windows an exec action in the match folder asks for a target with a drive or a share', { skip: process.platform !== 'win32' }, () => {
  const spellings = [OUT, OUT.replace(/\//g, '\\'), OUT.replace(/^[A-Z]:/, (d) => d.toLowerCase()), OUT.replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`), '\\\\server\\share\\x'];
  const forms = spellings.flatMap((to) => [to, `'${to}'`, `"${to}"`]);
  for (const action of ['-execdir', '-okdir']) {
    for (const to of forms) {
      for (const run_ of [`rm -rf ${to}`, `rm -f ${to}`, `mv ${to} moved`, `cp a.txt ${to}`, `find ${to} -delete`]) asked(`find build ${action} ${run_} \\;`);
    }
    for (const to of spellings.slice(0, 1)) {
      asked(`find build ${action} sh -c 'rm -rf ${to}' \\;`);
      asked(`find build ${action} sh -c 'cd "$1"; rm -rf ${to}' _ {} \\;`);
    }
    const inside = shellPath(at('ws/api/build/a.txt'));
    passes(`find build ${action} rm -f a.txt \\;`);
    passes(`find build ${action} rm -f ${inside} \\;`);
    passes(`find build ${action} rm -f '${inside.replace(/\//g, '\\')}' \\;`);
  }
});

// Y4: a `..` climbs out of the folder the match stands for, so the word is judged as written too.
test('a word built on {} that holds a .. is judged as written as well as beside its match', () => {
  for (const action of ['-execdir', '-okdir']) {
    asked(`find build ${action} mkdir -p {}.d/../../../victim/new \\;`);
    asked(`find build ${action} touch {}.d/../../../victim/new \\;`);
    passes(`find . ${action} mv {} {}.bak \\;`);
  }
  assert.deepStrictEqual(underStarts('{}.d/../x', path.posix), ['{}/matched-name.d/../x', '{}.d/../x']);
  assert.deepStrictEqual(underStarts('{}..bak', path.posix), ['{}/matched-name..bak']);
});

// A rename or a copy of a match to a backup name beside it stays in the project: from the project root written out, the
// root is the only match whose neighbour is outside, and the find's own tests can rule that match out.
put('solo/.claude/alfred-code.stamp', 'sha: x\n');
put('solo/sub/deep/a.JPG');
spawnSync('git', ['init', '-q'], { cwd: at('solo') });
const ROOT = shellPath(at('solo'));
const verdictIn = (command: string, hook: string) => verdictOf(spawnSync(process.execPath, [hook], {
  cwd: at('solo'), encoding: 'utf8', input: JSON.stringify({ cwd: at('solo'), session_id: 'solo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
  env: { ...process.env, HOME: at('home'), USERPROFILE: at('home'), CLAUDE_PROJECT_DIR: at('solo'), CLAUDE_CONFIG_DIR: acct, TMPDIR: at('tmp-area'), TEMP: at('tmp-area'), TMP: at('tmp-area') },
}));
const verdicts = (commands: string[]): string[] => commands.flatMap((command) => [GUARD, DISPATCHER].map((hook) => `${verdictIn(command, hook)} ${command}`));
const twice = (verdict: number, commands: string[]) => commands.flatMap((command) => [`${verdict} ${command}`, `${verdict} ${command}`]);

test('a backup rename or copy of each match, from the project root written out, passes', () => {
  const commands = [
    `find ${ROOT} -name '*.JPG' -exec mv {} {}.bak \\;`,
    `find ${ROOT} -name '*.x' -exec cp {} {}.orig \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv {} {}.bak +`,
    `find ${ROOT} -name '*.x' -exec cp -p {} {}.orig +`,
    `find ${ROOT} -iname '*.jpg' -exec cp {} {}~ \\;`,
    `find ${ROOT} -name '*.old' -type f -exec mv -n {} {}.old \\;`,
    `find ${ROOT} -maxdepth 3 -name '*.json' -exec cp {} {}.backup.1 \\;`,
    `find ${ROOT}/sub -name '*.JPG' -exec mv {} {}.bak \\;`,
    `find ${ROOT}/sub/deep -exec cp {} {}.orig \\;`,
    `find ${ROOT} -name '*.png' -exec mv {} {}.bak \\;`,
    `find ${ROOT} -name '*.txt' -exec mv {} {}.bak \\;`,
    `find ${ROOT} -name '*.lock' -exec mv {} {}.bak \\;`,
    // a copy leaves the match in place, so an everyday ending passes whatever it is
    ...['md', 'ts', 'json', 'txt'].map((end) => `find ${ROOT} -name '*.${end}' -exec cp {} {}.bak \\;`),
  ];
  assert.deepStrictEqual(verdicts(commands), twice(0, commands));
});

test('every other word beside a match, or a match that may be the root, still asks', () => {
  const commands = [
    `find ${OUT} -name '*.JPG' -exec mv {} {}.bak \\;`,
    `find ${ROOT} ${OUT} -name '*.JPG' -exec mv {} {}.bak \\;`,
    `find ${ROOT} -exec mv {} {}.bak \\;`,
    `find ${ROOT} -name '*' -exec mv {} {}.bak \\;`,
    `find ${ROOT} -name 'so??' -exec cp {} {}.bak \\;`,
    `find ${ROOT} -name '[s]olo' -exec cp {} {}.bak \\;`,
    `find ${ROOT} -name '*.JPG' -o -name solo -exec mv {} {}.bak \\;`,
    `find ${ROOT} ! -name '*.JPG' -exec mv {} {}.bak \\;`,
    `find ${ROOT} -exec mv {} {}.bak \\; -name '*.JPG'`,
    `find ${ROOT} -name '*.JPG' -exec mv {} ${OUT}/ \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv {} ../../x \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv {} {}.d/../../x \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv {} {}$(id) \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv {} {}.bak$(id) \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv {} {}.json \\;`,
    `find ${ROOT} -name '*.JPG' -exec cp ${ROOT}/sub/deep/a.JPG {}.bak \\;`,
    `find ${ROOT} -name '*.JPG' -exec mv -t {}.bak {} \\;`,
    `find ${ROOT} -name '*.JPG' -execdir mv {} ../../x \\;`,
    `find ${ROOT} -mindepth 1 -exec mv {} {}.bak \\;`,
    `find ${ROOT} -type d -exec cp -r {} {}.bak \\;`,
    `find ${ROOT} -type f -o -name a.JPG -exec mv {} {}.bak \\;`,
    `find ${ROOT} -type f -name "$N" -exec mv {} {}.bak \\;`,
    `find ${ROOT} -exec mv {} {}.bak \\; -type f`,
    `find ${ROOT} -name settings.json -exec mv {} {}.bak \\;`,
    `find ${ROOT} -name '*.JPG' -exec sudo mv {} {}.bak \\;`,
    // an ending that is a whole folder or file of its own (`*.git` matches `.git`) moves the repository or the settings away
    ...['git', 'claude', 'alfred', 'cursor', 'githooks', 'github', 'husky', 'stamp', 'GIT'].map((end) => `find ${ROOT} -name '*.${end}' -exec mv {} {}.bak \\;`),
  ];
  assert.deepStrictEqual(verdicts(commands).filter((line) => line.startsWith('0 ')), []);
});

// A move whose name test picks files by a plain extension, or `-type f`, can never take the root: it passes from every start.
test('a backup of everyday files passes from the root written out, from . and from a folder in it', () => {
  const tests = ["-name '*.md'", "-name '*.ts'", "-name '*.json'", "-name '*.js'", "-name '*.yml'", "-name '*.txt'", '-type f', '-name notes.md',
    "-name '*.yaml'", "-name '*.toml'", "-name '*.cjs'", "-name '*.properties'"];
  const commands = [ROOT, '.', `${ROOT}/docs`].flatMap((start) => ['mv', 'cp'].flatMap((verb) => tests.map((filter) => `find ${start} ${filter} -exec ${verb} {} {}.bak \\;`)));
  assert.deepStrictEqual(verdicts(commands).filter((line) => !line.startsWith('0 ')), []);
});

// What still asks: a name test that names a protected thing itself. `*.gitignore` matches `.gitignore`. The park hook's own
// lists are read by the find reading; the names below stand only inside the run-worktree hook's patterns, so this row
// compares the two.
test('a move that names a protected thing asks, and says so', () => {
  const dotted = [...PROTECTED_DIRS, ...PROTECTED_FILES].filter((name) => name.startsWith('.') && !name.includes('/'));
  const patternOnly = ['.cursorrules', '.windsurfrules', '.codex', '.gemini', '.circleci', '.githooks', '.cursor'];
  assert.deepStrictEqual(patternOnly.filter((name) => !TREE_ALWAYS_ASK_RE.test(name) && !ALWAYS_ASK_RE.test(name)), []);
  const names = ['.git', '.mcp.json', 'settings.json', 'settings.local.json', 'variables.json', '.gitignore', '.env', '.env.local', 'AGENTS.md', 'CLAUDE.md', 'alfred-code.stamp'];
  const ends = [...new Set([...dotted, ...patternOnly, '.alfred', '.github', '.env'])].map((name) => `*${name}`);
  assert.ok(['*.git', '*.gitignore', '*.vscode', '*.npmrc', '*.claude'].every((glob) => ends.includes(glob)), ends.join(' '));
  const commands = [...names, ...ends, '*.GIT', '*.stamp'].map((name) => `find ${ROOT} -name '${name}' -exec mv {} {}.bak \\;`);
  commands.push(`find ${ROOT} -type f -name .gitignore -exec mv {} {}.bak \\;`, `find ${ROOT} -iname SETTINGS.JSON -exec mv {} {}.bak \\;`);
  // an ask, as a move out of the project is: never the deny of a command the guard could not read
  const asked = verdictIn(`find ${OUT} -name '*.JPG' -exec mv {} {}.bak \\;`, DISPATCHER);
  assert.deepStrictEqual(verdicts(commands).filter((line) => !line.startsWith(`${asked} `)), []);
  const said = (command: string): string => spawnSync(process.execPath, [DISPATCHER], {
    cwd: at('solo'), encoding: 'utf8', input: JSON.stringify({ cwd: at('solo'), session_id: 'solo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
    env: { ...process.env, HOME: at('home'), USERPROFILE: at('home'), CLAUDE_PROJECT_DIR: at('solo'), CLAUDE_CONFIG_DIR: acct, TMPDIR: at('tmp-area'), TEMP: at('tmp-area'), TMP: at('tmp-area') },
  }).stdout;
  const protectedAsk = said(`find ${ROOT} -name .gitignore -exec mv {} {}.bak \\;`);
  assert.match(protectedAsk, /"permissionDecision":"ask"/);
  assert.match(protectedAsk, /a rename of the protected name '\.gitignore'/);
  assert.doesNotMatch(said(`find ${ROOT} -exec mv {} {}.bak \\;`), /protected name/);
});

// The root written as the folder the shell stands in is that folder, as `.` and the root written out are.
const HERE = ['"$PWD"', '$PWD', '"${PWD}"', '$(pwd)', '"$(pwd)"', '`pwd`', '"$(pwd -P)"'];

test('a backup of everyday files passes from the root written as $PWD or $(pwd)', () => {
  const commands = HERE.flatMap((start) => [`find ${start} -name '*.JPG' -exec mv {} {}.bak \\;`, `find ${start} -type f -exec cp -p {} {}.orig +`]);
  commands.push('cd docs && find "$PWD" -name \'*.JPG\' -exec mv {} {}.bak \\;', 'mkdir -p docs; cd docs; find $(pwd) -name \'*.JPG\' -exec mv {} {}.bak \\;');
  assert.deepStrictEqual(verdicts(commands), twice(0, commands));
});

test('the folder the shell stands in keeps its ask where it is not surely the root, or the move reaches past a backup', () => {
  const ask = verdictIn(`find ${OUT} -name '*.JPG' -exec mv {} {}.bak \\;`, DISPATCHER);
  const tail = "-name '*.JPG' -exec mv {} {}.bak \\;";
  const commands = [
    `PWD=${OUT}; find "$PWD" ${tail}`, `export PWD=${OUT} && find $PWD ${tail}`, `PWD=${OUT} find "$PWD" ${tail}`,
    `for PWD in ${OUT}; do find "$PWD" ${tail}; done`,
    `pwd() { echo ${OUT}; }; find "$(pwd)" ${tail}`, `function pwd { echo ${OUT}; }; find $(pwd) ${tail}`,
    `cd ${OUT} && find "$PWD" ${tail}`, `cd .. && find $(pwd) ${tail}`, `bash -c 'find "$PWD" -name "*.JPG" -exec mv {} {}.bak \\;'`,
    'find "$PWD" -exec mv {} {}.bak \\;', 'find "$PWD" -name \'*\' -exec mv {} {}.bak \\;', 'find "$PWD" -name solo -exec mv {} {}.bak \\;',
    `find "$PWD" ${OUT} ${tail}`, 'find "$PWD" -name \'*.JPG\' -exec sudo mv {} {}.bak \\;', 'find "$PWD" -name \'*.JPG\' -exec mv {} {}.json \\;',
    ...['.gitignore', 'settings.json', '.env', 'AGENTS.md'].map((name) => `find "$PWD" -name '${name}' -exec mv {} {}.bak \\;`),
    // the second action names the same word behind a wrapper, or moves what the first only copied
    'find "$PWD" -name \'*.JPG\' -exec mv {} {}.bak \\; -exec sudo mv {} {}.bak \\;',
    'find "$PWD" -name .gitignore -exec cp {} {}.bak \\; -exec mv {} {}.bak \\;',
  ];
  assert.deepStrictEqual(verdicts(commands).filter((line) => !line.startsWith(`${ask} `)), []);
});

test('the ask for a protected name says that the name is why, wherever the file is', () => {
  for (const start of [ROOT, '"$PWD"']) {
    const out = spawnSync(process.execPath, [DISPATCHER], {
      cwd: at('solo'), encoding: 'utf8', input: JSON.stringify({ cwd: at('solo'), session_id: 'solo', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `find ${start} -name .gitignore -exec mv {} {}.bak \\;` } }),
      env: { ...process.env, HOME: at('home'), USERPROFILE: at('home'), CLAUDE_PROJECT_DIR: at('solo'), CLAUDE_CONFIG_DIR: acct, TMPDIR: at('tmp-area'), TEMP: at('tmp-area'), TMP: at('tmp-area') },
    }).stdout;
    assert.match(out, /a rename of the protected name '\.gitignore' asks as a write beside the searched folder, which targets /);
  }
});

// `$PWD` is read as the project root only where nothing before the find can have moved the shell or given the name another
// meaning: a closed list of plain commands may stand there.
const BACKUP = "-name '*.JPG' -exec mv {} {}.bak \\;";

test('the folder the shell stands in is the root after the plain commands that leave it there', () => {
  const commands = [
    `cd ${ROOT} && find "$PWD" ${BACKUP}`, `cd "${ROOT}"; find $(pwd) ${BACKUP}`, `cd "$CLAUDE_PROJECT_DIR" && find "$PWD" ${BACKUP}`,
    `echo start && find "$PWD" ${BACKUP}`, `mkdir -p docs\nfind "$PWD" ${BACKUP}`, `set -euo pipefail; ls; pwd; find \`pwd\` ${BACKUP}`,
    `cd "\${CLAUDE_PROJECT_DIR}" && find "$PWD" ${BACKUP}`, `set -e; set -o pipefail; set +x; find "$PWD" ${BACKUP}`,
  ];
  assert.deepStrictEqual(verdicts(commands), twice(0, commands));
});

test('a command that may move the shell, or change what pwd says, keeps the ask', () => {
  const ask = verdictIn(`find ${OUT} -name '*.JPG' -exec mv {} {}.bak \\;`, DISPATCHER);
  const before = [
    'cd &&', 'cd;', 'cd -P &&', 'cd ~ &&', 'pushd;', 'popd;', 'cd "" &&', '. ./env.sh &&', 'source env.sh;', 'eval "$(cat x)";', `PATH=${OUT}:$PATH;`,
    'docs;', 'env -C /', 'hash -p /bin/echo pwd;', 'echo "$(cd)";', 'echo x | cd;', 'if true; then', 'go() {', 'alias g=ls;', 'ls "$HOME";',
    // with no quotes an unset name leaves a bare `cd`, which goes to the home folder; zsh's `set -A` sets a name
    'cd $CLAUDE_PROJECT_DIR;', 'cd ${CLAUDE_PROJECT_DIR} &&', "cd '$CLAUDE_PROJECT_DIR';", `set -A PWD ${OUT};`, `set +A PWD ${OUT};`,
  ];
  const commands = before.flatMap((words) => [`${words} find "$PWD" ${BACKUP}`, `${words} find $(pwd) ${BACKUP}`]);
  assert.deepStrictEqual(verdicts(commands).filter((line) => !line.startsWith(`${ask} `)), []);
});

test('in a folder of the allow list, or the temp folder, a backup that may rename that folder itself keeps the ask', () => {
  const allowed = shellPath(at('home/allowed-area'));
  for (const [command, cwd] of [
    [`cd ${allowed} && find "$PWD" -type d -name 'allowed-*' -exec mv {} {}.bak \\;`, at('ws/api')],
    [`find "$PWD" -type d -name 'allowed-*' -exec mv {} {}.bak \\;`, at('home/allowed-area')],
    [`cd ${shellPath(at('tmp-area'))} && find $(pwd) -type d -name 'tmp-*' -exec mv {} {}.bak \\;`, at('ws/api')],
  ] as const) assert.strictEqual(verdictOf(run(command, 'xf', GUARD, cwd)), 'ask', command);
});

