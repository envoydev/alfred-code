// The read half of guard-cross-project-write.js: a Read, Grep or Glob past the workspace, inside the project zone under
// HOME, asks the user first (plan outside-workspace-reads, task 1). Every case runs the guard as its own process under a
// fake HOME, so what is pinned is the verdict a session would see.
// The shell route is guard-cross-read-shell.test.mts and the sqlite3 and interpreter calls guard-cross-read-interpreter.test.mts;
// the fixture they share is cross-read-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf, askText, blockText } from '../scripts/hook-test-env.mts';
import { putWorkspace } from './workspace-fixture.mts';
import * as cross from '../stack/hooks/cross-read.mts';
import {
  GUARD, PLUGIN_ROOT, HIGH, git, keyOf, envOf, run, read, grep, glob, bash, blockRows, passes, asks, denies, withFixture,
} from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });
// The installer's module graph loads the hook prelude, which applies the project's variables to the environment as it
// loads: it stays a load after isolateHookSuite().
const { HOOK_MODULES } = await import('../scripts/install/alfred-code-command.mts');

test('read of another project asks, naming the workspace end', withFixture((fx) => {
  const r = asks(fx, read(fx.other), {}, 'a Read of a sibling project');
  const shown = askText(r);
  assert.match(shown, /outside this workspace/);
  assert.match(shown, /workspace only/);
  assert.ok(shown.includes(fx.proj.replace(fx.home, '~')) || shown.includes(fx.proj), `names where the workspace ends: ${shown}`);
  assert.ok(shown.includes('~'), 'the home folder is shown as ~');
  assert.match(blockText(r), /Stay inside the workspace, or ask the user in chat/, 'the model is told what to do after a No');
  assert.match(blockText(r), /join that project to the workspace, or list the folder in AllowWriteOutside in an untracked variables\.json, or ALFRED_CODE_ALLOW_WRITE_OUTSIDE in settings\.local\.json/, 'the model is told the levers');
  assert.match(blockText(r), /permissions\.additionalDirectories/, 'and the lever for Claude Code\'s own prompt');
  assert.strictEqual(blockRows(fx, 'xr')[0]?.detail.branch, 'read-outside');
}));

test('the same read is denied where nobody can answer', withFixture((fx) => {
  const r = run(fx, read(fx.other, { permission_mode: 'dontAsk' }));
  assert.strictEqual(verdictOf(r), 'deny', r.stdout);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /outside this workspace/);
}));

test('reads inside the project, a dot-folder, a toolchain folder, a system file and the temp dir pass', withFixture((fx) => {
  const system = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'win.ini') : '/usr/include/stdio.h';
  const files = [path.join(fx.proj, 'x'), fx.at('.nvm', 'x'), fx.at('go', 'pkg', 'mod', 'x'), fx.at('miniconda3', 'lib', 'x'), fx.at('Android', 'Sdk', 'x'), path.join(fx.tmp, 't.txt')];
  if (fs.existsSync(system)) files.push(system);
  for (const file of files) passes(fx, read(file), {}, file);
}));

test('go/src holds projects', withFixture((fx) => {
  asks(fx, read(fx.at('go', 'src', 'other', 'x')), {}, '~/go/src is not a module cache');
}));

test('a seat\'s read asks and tells the seat to stop', withFixture((fx) => {
  const seatRead = read(fx.other, { agent_id: 'a1', agent_type: 'related-project-analyzer' });
  assert.match(blockText(denies(fx, seatRead, {}, 'a seat past the workspace, default level: never asked')), /A subagent does not read outside/);
  const r = asks(fx, seatRead, HIGH, 'a seat past the workspace');
  assert.match(blockText(r), /A subagent does not read outside/);
  assert.match(askText(r), /outside this workspace/, 'the user sees the same verdict');
}));

test('a trusted memory folder under home passes', withFixture((fx) => {
  const memory = fx.put('notes/proj-memory/MEMORY.md');
  const setting = JSON.stringify({ autoMemoryDirectory: path.dirname(memory) });
  fx.put('work/proj/.claude/settings.local.json', setting);
  passes(fx, read(memory), {}, 'the memory folder an untracked settings.local.json names');
  fs.rmSync(path.join(fx.proj, '.claude', 'settings.local.json'));
  fx.put('work/proj/.claude/settings.json', setting);
  asks(fx, read(memory), {}, 'a project settings.json can arrive in a clone and opens nothing');
}));

test('a related-projects entry opens nothing', withFixture((fx) => {
  fx.put('work/proj/RELATED-PROJECTS-AWARENESS.md', '- name: other-proj\n  location: ~/other-proj\n');
  asks(fx, read(fx.other), {}, 'a file the model can write unlocks no read');
}));

test('own memory passes with no workspace', withFixture((fx) => {
  passes(fx, read(fx.own), { ALFRED_CODE_WORKSPACE: '0' }, 'the switch off');
  passes(fx, read(fx.own), {}, 'a project in no workspace');
  asks(fx, read(fx.foreign), { ALFRED_CODE_WORKSPACE: '0' }, 'another project\'s memory, switch off');
  asks(fx, read(fx.foreign), {}, 'another project\'s memory');
}));

test('a workspace member\'s memory and files pass', withFixture((fx) => {
  const work = fx.at('work');
  const sib = fx.at('work', 'sib');
  fx.put('work/sib/x');
  git(sib, 'init', '-q');
  const memory = fx.put(`.claude/projects/${keyOf(sib)}/memory/MEMORY.md`);
  const top = fx.put(`.claude/projects/${keyOf(work)}/memory/MEMORY.md`);
  fx.put('work/.claude/alfred-code.stamp', 'sha: x\n');
  fx.put('work/proj/.claude/alfred-code.stamp', 'sha: x\n');
  putWorkspace(work, { children: ['proj', 'sib'] });
  putWorkspace(fx.proj, { parent: '..' });
  passes(fx, read(path.join(sib, 'x')), {}, 'a sibling inside the workspace');
  passes(fx, read(memory), {}, 'a member\'s memory');
  passes(fx, read(top), {}, 'the root\'s memory');
  asks(fx, read(fx.foreign), {}, 'a stranger\'s memory');
  asks(fx, read(fx.other), {}, 'a folder beside the workspace');
}));

test('a link inside the project is the project\'s', { skip: process.platform === 'win32' && 'symlinks need privileges' }, withFixture((fx) => {
  fs.mkdirSync(path.join(fx.proj, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.dirname(fx.other), path.join(fx.proj, 'node_modules', 'dep'), 'dir');
  passes(fx, read(path.join(fx.proj, 'node_modules', 'dep', 'notes.md')), {}, 'a linked dependency, judged as written');
  asks(fx, read(fx.other), {}, 'the same file by its own path');
}));

test('a program of an app in the user\'s own Applications folder is read as a program, not as a project', { skip: process.platform !== 'darwin' && 'the macOS folder' }, withFixture((fx) => {
  const program = fx.put('Applications/Docker.app/Contents/Resources/bin/docker');
  const bin = path.join(fx.outer, 'bin');
  fs.mkdirSync(bin);
  const link = (name: string, target: string) => { fs.symlinkSync(target, path.join(bin, name)); return path.join(bin, name); };
  const docker = link('docker', program);
  for (const command of [`ls -l ${docker}`, `[ -x ${docker} ]`, `cat ${docker}`]) passes(fx, bash(command), {}, command);
  passes(fx, read(program), {}, 'a Read of the program');
  asks(fx, read(link('notes', fx.other)), {}, 'a link into another project');
  asks(fx, bash(`cat ${link('tool', fx.put('work/other-app/Tool.app/Contents/bin/tool'))}`), {}, 'an app built inside a project');
  asks(fx, read(fx.put('Applications/notes.md')), {}, 'a file beside the apps');
  asks(fx, read(fx.put('Applications/Docker.app-src/main.ts')), {}, 'a folder that only starts like an app');
  asks(fx, bash(`echo x > ${docker}`), {}, 'a write to the program');
  asks(fx, bash(`rm ${program}`), {}, 'a removal of the program');
}));

test('a linked worktree of this repository passes', withFixture((fx) => {
  git(fx.proj, 'add', '-A');
  git(fx.proj, 'commit', '-qm', 'seed');
  const feature = fx.at('work', 'proj-feature');
  assert.strictEqual(git(fx.proj, 'worktree', 'add', '-q', '-b', 'feature', feature).status, 0);
  passes(fx, read(path.join(feature, 'x')), {}, 'a worktree of the same repository');
}));

test('Grep at home searches outside', withFixture((fx) => {
  asks(fx, grep(fx.home), {}, 'the home folder');
  assert.strictEqual(blockRows(fx, 'xr')[0]?.detail.branch, 'search-outside');
  asks(fx, grep(path.parse(fx.home).root), {}, 'the filesystem root');
  asks(fx, grep(path.dirname(fx.home)), {}, 'the folder holding the home folder');
  asks(fx, grep(path.dirname(fx.other)), {}, 'a project folder');
  passes(fx, grep(), {}, 'no path searches the working directory');
  passes(fx, grep(fx.proj), {}, 'the project');
}));

test('Glob patterns are judged by their fixed prefix', withFixture((fx) => {
  asks(fx, glob(`${fx.home}/**/*.db`), {}, 'an absolute pattern at home');
  asks(fx, glob('~/**/*.db'), {}, 'a pattern starting with ~');
  asks(fx, glob(`${fx.home}/other-pro*/x`), {}, 'a glob cutting a folder name judges the folder above');
  asks(fx, glob('*.md', fx.home), {}, 'a path at home');
  passes(fx, glob('**/*.js'), {}, 'a relative pattern, no path');
  passes(fx, glob(`${fx.proj}/**/*.js`), {}, 'an absolute pattern in the project');
}));

test('ALLOW_WRITE_OUTSIDE opens reads', withFixture((fx) => {
  passes(fx, read(fx.other), { ALFRED_CODE_ALLOW_WRITE_OUTSIDE: path.dirname(fx.other) }, 'a tree the user named');
}));

test('the read part switch turns reads off alone', withFixture((fx) => {
  passes(fx, read(fx.other), { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write:read' }, 'the read part off');
  const write = run(fx, { tool_name: 'Write', tool_input: { file_path: path.join(fx.other, '..', 'new.txt'), content: 'x' } }, { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write:read' });
  assert.strictEqual(verdictOf(write), 'ask', 'the write half still asks');
}));

test('stand-downs never ask about a read', withFixture((fx) => {
  passes(fx, read(fx.other), { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write' }, 'the hook off');
  passes(fx, read(fx.other), { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }, 'the minimal profile');
  passes(fx, read(fx.other, { cursor_version: '1.7.0' }), {}, 'a Cursor payload');
  passes(fx, read(fx.other), { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT }, 'a repo never set up');
  fx.put('work/proj/.claude/alfred-code.stamp', 'sha: x\n');
  asks(fx, read(fx.other), { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT }, 'the same repo once set up');
  fx.put('work/proj/.claude/hooks/guard-cross-project-write.js', '// copied\n');
  fx.put('work/proj/.claude/settings.json', JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-cross-project-write.js"', timeout: 10 }] }] } }));
  passes(fx, read(fx.other), { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT }, 'a wired copied twin judges it, not the plugin');
}));

test('long paths keep the required words on the prompt', withFixture((fx) => {
  const long = (name: string) => fx.put(`${name}${'d'.repeat(120 - name.length)}/f.txt`);
  const first = long('first-');
  const second = long('second-');
  const r = asks(fx, glob(`${path.dirname(second)}/*.txt`, path.dirname(first)), {}, 'two long zone paths in one Glob');
  assert.match(askText(r), /outside this workspace/);
  assert.match(askText(r), /workspace only/);
  assert.match(blockText(r), /Approve only if you meant to look there/);
}));

test('malformed input never throws, and a HOME unset falls back to the account home (the empty-home path is the HOME=/ case below)', withFixture((fx) => {
  for (const payload of [{ tool_name: 'Read', tool_input: {} }, { tool_name: 'Grep', tool_input: {} }, { tool_name: 'Glob', tool_input: {} },
    { tool_name: 'Read' }, { tool_name: 'Read', tool_input: { file_path: 7 } }, { tool_name: 'Glob', tool_input: { pattern: null } }]) passes(fx, payload, {}, JSON.stringify(payload));
  const env = envOf(fx);
  delete env.HOME; delete env.USERPROFILE;
  const r = spawnSync(process.execPath, [GUARD], { cwd: fx.proj, encoding: 'utf8', env, input: JSON.stringify({ cwd: fx.proj, session_id: 'xr', hook_event_name: 'PreToolUse', ...read(fx.other) }) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '', 'a home that is the account\'s own: a path outside it is nobody\'s zone');
}));

test('Grep at ~/.claude searches every other project\'s memory', withFixture((fx) => {
  asks(fx, grep(fx.at('.claude')), {}, 'the account dir holds projects/');
  assert.strictEqual(blockRows(fx, 'xr')[0]?.detail.branch, 'search-outside');
  asks(fx, glob('*.md', fx.at('.claude')), {}, 'a Glob at the account dir');
  asks(fx, glob(`${fx.at('.claude')}/**/MEMORY.md`), {}, 'a pattern prefix at the account dir');
  asks(fx, grep(fx.at('.claude', 'projects')), {}, 'projects/ itself');
  passes(fx, grep(path.dirname(fx.own)), {}, 'this project\'s own memory folder');
  passes(fx, grep(fx.put('.claude/plugins/p/x') && fx.at('.claude', 'plugins')), {}, 'the account dir\'s plugins/ holds no projects/');
}));

test('a relocated CLAUDE_CONFIG_DIR under home is searched like ~/.claude', withFixture((fx) => {
  fx.put('cfg/projects/-elsewhere/x');
  asks(fx, grep(fx.at('cfg')), { CLAUDE_CONFIG_DIR: fx.at('cfg') }, 'a search over the relocated account dir');
}));

test('a dot-folder, toolchain or account-dir Read starts no git in a project with a trusted memory folder', { skip: process.platform === 'win32' && 'a shell stub' }, withFixture((fx) => {
  const memory = fx.put('notes/proj-memory/MEMORY.md');
  fx.put('work/proj/.claude/settings.local.json', JSON.stringify({ autoMemoryDirectory: path.dirname(memory) }));
  const bin = fx.put('bin/git', `#!/bin/sh\necho "$@" >> '${fx.at('git-calls.log')}'\nexec '${spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim()}' "$@"\n`);
  fs.chmodSync(bin, 0o755);
  const env = { PATH: `${path.dirname(bin)}${path.delimiter}${process.env.PATH}` };
  const calls = () => (fs.existsSync(fx.at('git-calls.log')) ? fs.readFileSync(fx.at('git-calls.log'), 'utf8').trim().split('\n').filter(Boolean).length : 0);
  for (const file of [fx.at('.nvm', 'x'), fx.at('go', 'pkg', 'mod', 'x'), fx.at('.claude', 'plugins', 'cache', 'x'), path.join(fx.proj, 'x')]) passes(fx, read(file), env, file);
  assert.strictEqual(calls(), 0, 'no git for a path the cheap tests already settle');
  asks(fx, read(fx.other), env, 'a zone path still checks the memory folder');
  assert.strictEqual(calls(), 1, 'one git call for the memory folder, shared by the write-half and read-half readers');
}));

test('HOME set to a filesystem root is no home: nothing is in the zone', { skip: process.platform === 'win32' && 'POSIX root' }, withFixture((fx) => {
  const root = path.parse(fx.home).root;
  passes(fx, read(fx.other), { HOME: root, USERPROFILE: root }, 'a file under a home of /');
  passes(fx, grep(fx.home), { HOME: root, USERPROFILE: root }, 'a search under a home of /');
  passes(fx, read(process.execPath), { HOME: root, USERPROFILE: root }, 'a system file: the node binary');
}));

test('cross-read.mts: the pure parts of the read half', () => {
  assert.strictEqual(cross.globPrefix('C:/**/*.db'), 'C:\\', 'a bare drive is the drive root, not the drive\'s cwd');
  assert.strictEqual(cross.globPrefix('c:\\**\\x'), 'c:\\');
  assert.strictEqual(cross.globPrefix('C:/Users/**/x'), 'C:/Users');
  assert.strictEqual(cross.globPrefix('/Users/me/pro*/x'), '/Users/me');
  assert.strictEqual(cross.globPrefix('/**/x'), '/');
  assert.strictEqual(cross.globPrefix('~/**/*.db'), '~');
  assert.strictEqual(cross.globPrefix('**/*.js'), '');
  assert.strictEqual(cross.globPrefix('src/{a,b}/x'), 'src');
  const apart = (rel: string, platform: string) => cross.firstSegmentApart(rel.split('/'), platform);
  assert.ok(apart('.nvm/x', 'linux') && apart('go/pkg/mod', 'linux') && apart('Android/Sdk', 'linux') && apart('development/flutter/bin', 'linux'));
  assert.ok(!apart('go/src/x', 'linux') && !apart('other-proj/x', 'linux') && !apart('go', 'linux'));
  assert.ok(apart('Library/x', 'darwin') && !apart('Library/x', 'linux') && apart('AppData/x', 'win32') && !apart('AppData/x', 'darwin'));
  assert.ok(apart('ANDROID/x', 'darwin') && !apart('ANDROID/x', 'linux'), 'case folds where the disk folds');
  const hitAt = (name: string) => ({ tool: 'Grep', path: `/home/me/${name}`, search: true });
  const hits: Parameters<typeof cross.readText>[0] = [hitAt('a'), ...['b', 'c', 'd', 'e'].map(hitAt)];
  const text = cross.readText(hits, { boundary: '/home/me/work/proj', homes: ['/home/me'], seat: false, platform: 'linux' });
  assert.ok(text.startsWith('Grep reads outside this workspace (it ends at ~/work/proj) - No keeps the work workspace only: ~/a, ~/b, ~/c and 2 more. Approve only if you meant to look there.\n'), text);
  assert.match(text, /Stay inside the workspace, or ask the user in chat/);
  assert.match(text, /join that project to the workspace, or list the folder in AllowWriteOutside in an untracked variables\.json, or ALFRED_CODE_ALLOW_WRITE_OUTSIDE in settings\.local\.json/);
  assert.match(text, /permissions\.additionalDirectories/);
  assert.match(cross.readText([hitAt('a')], { boundary: '/b', homes: [], seat: true, platform: 'linux' }), /A subagent does not read outside/);
});

test('cross-read.mts ships with the copied hooks, and a guard beside no copy of it reads nothing', withFixture((fx) => {
  assert.ok(HOOK_MODULES.includes('cross-read.mts'), 'the copy route carries it');
  const hooks = path.join(import.meta.dirname, '..', 'stack', 'hooks');
  const copy = path.join(fx.outer, 'hooks-copy');
  fs.mkdirSync(copy);
  for (const f of fs.readdirSync(hooks)) if (fs.statSync(path.join(hooks, f)).isFile() && f !== 'cross-read.mts') fs.copyFileSync(path.join(hooks, f), path.join(copy, f));
  const runCopy = () => spawnSync(process.execPath, [path.join(copy, 'guard-cross-project-write.js')], {
    cwd: fx.proj, encoding: 'utf8', env: envOf(fx), input: JSON.stringify({ cwd: fx.proj, session_id: 'xr', hook_event_name: 'PreToolUse', ...read(fx.other) }),
  });
  const without = runCopy();
  assert.strictEqual(without.status, 0, without.stderr);
  assert.strictEqual(without.stdout, '', 'the read half fails open with the module missing');
  fs.copyFileSync(path.join(hooks, 'cross-read.mts'), path.join(copy, 'cross-read.mts'));
  assert.strictEqual(verdictOf(runCopy()), 'ask', 'the same copy asks once the module is beside it');
}));

// cross-read-constants.mts keeps its own copy of the shell reader's cd verbs (it loads beside the reader, never from it): the two
// lists are read from the source and held equal, so a verb added to one is added to the other.
test('cross-read-constants.mts CD_VERBS holds the same verbs as shell-writes-words-constants.mts CD_VERB', () => {
  const hooks = path.join(import.meta.dirname, '..', 'stack', 'hooks');
  const crossSrc = fs.readFileSync(path.join(hooks, 'cross-read-constants.mts'), 'utf8');
  // the module and every part of it: CD_VERB sits in shell-writes-words-constants.mts
  const writesSrc = [...fs.readdirSync(hooks).filter((f) => f === 'shell-writes.mts' || /^shell-writes-.+\.mts$/.test(f))].sort().map((f) => fs.readFileSync(path.join(hooks, f), 'utf8')).join('\n');
  const copy = /const CD_VERBS = new Set\(\[([^\]]+)\]\)/.exec(crossSrc)?.[1];
  const home = /const CD_VERB = '([^']+)'/.exec(writesSrc)?.[1];
  assert.ok(copy && home, 'both lists are found in the source');
  const verbs = (copy as string).split(',').map((w) => w.trim().replace(/^'|'$/g, '')).sort();
  assert.deepStrictEqual(verbs, (home as string).split('|').sort());
});
