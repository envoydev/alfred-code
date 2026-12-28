// The read half of guard-cross-project-write.js on the shell route, the one prompt it shares with the write half, and the
// fixes its reviews added. Split from guard-cross-read.test.mts, which was past the file size limit. Every case runs the
// guard as its own process under a fake HOME (cross-read-fixture.mts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf, askText, blockText } from '../scripts/hook-test-env.mts';
import {
  HIGH, git, keyOf, envOf, run, read, grep, blockRows, passes, asks, denies, withFixture, bash, reasonOf, contextOf, count,
} from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });
// The prelude applies the project's variables to the environment as it loads: it stays a load after isolateHookSuite().
const { SCAN_LIMITS } = await import('../stack/hooks/hook-prelude.mts');

test('a database opened by name asks', withFixture((fx) => {
  const db = fx.put('other-proj/mem.db');
  const r = asks(fx, bash(`sqlite3 ${db} "delete from t"`), {}, 'a database by its path');
  assert.match(askText(r), /^alfred-code guard-cross-project-write: Bash reads outside this workspace/);
  assert.strictEqual(blockRows(fx, 'xr')[0]?.detail.branch, 'read-outside');
  assert.deepStrictEqual(blockRows(fx, 'xr')[0]?.detail.names, ['mem.db'], 'basenames only');
  asks(fx, bash(`cat ${fx.other}`), {}, 'a plain cat');
  asks(fx, bash(`cat ${path.dirname(fx.other)}/*.md`), {}, 'a glob names the folder it starts in');
  asks(fx, bash('cat "$HOME/other-proj/notes.md"'), {}, 'a $HOME spelling');
  asks(fx, bash('cat ~/other-proj/notes.md'), {}, 'a ~ spelling');
  asks(fx, bash(`grep -c x < ${fx.other}`), {}, 'an input redirect');
  passes(fx, bash(`echo x > ${path.join(fx.proj, 'out.txt')}`), {}, 'an output redirect inside the project');
}));

test('a home search asks', withFixture((fx) => {
  const outer = path.dirname(fx.home);
  for (const command of ["find ~ -name '*.db'", `find ${outer} -name x`, 'find / -name x', `rg x ${outer}`, `grep -r x ${fx.home}`]) {
    asks(fx, bash(command), {}, command);
    const rows = blockRows(fx, 'xr');
    assert.strictEqual(rows[rows.length - 1]?.detail.branch, 'search-outside', command);
  }
  passes(fx, bash(`ls ${fx.home}`), {}, 'a listing of the home folder names no project');
  passes(fx, bash('find . -name x'), {}, 'a search in the project');
  passes(fx, bash('git status'), {}, 'a plain git call');
}));

test('a cd anchor is followed', withFixture((fx) => {
  asks(fx, bash(`cd ${path.dirname(fx.other)} && cat notes.md`), {}, 'a relative word after a cd out');
  asks(fx, bash('ls ..'), {}, '.. from the project is the folder above it');
  passes(fx, bash('cd src 2>/dev/null; cat x'), {}, 'a cd that stays in the project');
}));

test('a cd chain resolves each operand from the folder before its own cd', withFixture((fx) => {
  fs.mkdirSync(path.join(fx.proj, 'sub', 'a'), { recursive: true });
  passes(fx, bash('cd sub; cd ..; ls'), {}, 'a cd down and back up');
  passes(fx, bash('cd sub/a && cd ../.. && ls'), {}, 'two levels down and back up');
  const powershell = (command: string) => ({ tool_name: 'PowerShell', tool_input: { command } });
  passes(fx, powershell('Set-Location sub; Set-Location ..; Get-ChildItem'), {}, 'the PowerShell spelling');
  passes(fx, powershell('cd sub\\a; cd ..\\..; dir'), {}, 'the backslash spelling under PowerShell');
  passes(fx, bash('pushd sub && pushd .. && ls'), {}, 'pushd');
  fx.put('work/Other/x');
  asks(fx, bash('cd ../Other && ls'), {}, 'a cd to a folder outside still asks');
  asks(fx, bash(`cd ${path.dirname(fx.other)} && ls`), {}, 'a cd to an absolute outside folder still asks');
  asks(fx, bash('cd .. && cat Other/x'), {}, 'a cd up past the root, then a relative read, still asks');
  asks(fx, bash('cd sub; cd ../../../other-proj; ls'), {}, 'a chain that climbs past the root still asks');
}));

test('an inline script naming a path asks', withFixture((fx) => {
  asks(fx, bash(`node -e "require('fs').readFileSync('${fx.other}')"`), {}, 'node -e');
  asks(fx, bash(`python3 -c "open('${fx.other}').read()"`), {}, 'python3 -c');
  asks(fx, bash(`bash -c 'cat ${fx.other}'`), {}, 'bash -c');
  passes(fx, bash('node -e "console.log(1/2, \'a\')"'), {}, 'a script naming no path');
}));

test('a recursion cluster, a leading find option and a bare -m leave the path after them judged', withFixture((fx) => {
  const other = path.dirname(fx.other);
  for (const command of ['ls -lR ~', 'ls -laR ~', 'find -E ~ -name x', 'find -x ~ -name x', 'find -O3 ~ -name x',
    `du -m ${other}`, `wc -m ${fx.other}`, `sort -m ${fx.other}`, `ls -m ${other}`, 'ls ./..']) asks(fx, bash(command), {}, command);
  fx.put('work/proj/src/a.js');
  for (const command of ['ls -lr ~', 'ls -la ~', 'find . -E -name x', 'git commit -m ~/other-proj', 'ls src/..']) passes(fx, bash(command), {}, command);
  passes(fx, { tool_name: 'PowerShell', tool_input: { command: 'Get-ChildItem -ReadOnly ~' } }, {}, 'a PowerShell switch with an R in it');
}));

test('a quoted path with a blank in it is found inside a script', withFixture((fx) => {
  const spaced = fx.put('other-proj/My Notes/a.txt');
  asks(fx, bash(`node -e "require('fs').readFileSync('${spaced}')"`), {}, 'node -e');
  asks(fx, bash(`python3 -c "open('${spaced}').read()"`), {}, 'python3 -c');
  asks(fx, bash(`python3 - <<'EOF'\nprint(open("${spaced}").read())\nEOF\n`), {}, 'a body on stdin');
  passes(fx, bash(`node -e "console.log('/ or the word after it', '${path.join(fx.proj, 'My Notes')}')"`), {}, 'a text that opens on a slash');
}));

test('prose never asks', withFixture((fx) => {
  const other = path.dirname(fx.other);
  passes(fx, bash(`git commit -m "see ${other}"`), {}, 'a commit message');
  passes(fx, bash(`git commit -m ${other}`), {}, 'a commit message that is only a path');
  passes(fx, bash('gh pr create --body "see ~/other-proj"'), {}, 'a PR body');
  passes(fx, bash(`gh pr create --title x --body=${other}`), {}, 'a PR body with =');
  passes(fx, bash(`echo ${other}`), {}, 'echo');
  passes(fx, bash(`printf '%s' ${fx.other}`), {}, 'printf');
  passes(fx, bash(`git commit -m "$(cat <<'EOF'\nsee ${fx.other}\nEOF\n)"`), {}, 'a commit message heredoc');
  passes(fx, bash(`cat <<'EOF' > ${path.join(fx.proj, 'note.txt')}\nsee ${fx.other}\nEOF\n`), {}, 'a heredoc written to a project file');
}));

test('a search flag with its value attached takes no word after it', withFixture((fx) => {
  const other = path.dirname(fx.other);
  fx.put('work/proj/src/a.js');
  for (const command of [`rg -tmd TODO ${other}`, `rg -trust TODO ${other}`, `rg -tswift TODO ${other}`, `rg -lt md TODO ${other}`, `grep -rnefoo ${other}`,
    `grep -A3 foo ${fx.other}`, `rg -nf ${fx.other} src`, `rg --type=md TODO ${other}`]) asks(fx, bash(command), {}, command);
  for (const command of ['rg -tmd "/" src', 'rg -t md "/" src', 'grep -rne "/" src']) passes(fx, bash(command), {}, command);
}));

test('system paths and missing paths pass', withFixture((fx) => {
  if (process.platform !== 'win32') passes(fx, bash('cat /etc/hosts'), {}, 'a system file');
  passes(fx, bash(`cat ${path.join(path.dirname(fx.other), 'missing.txt')}`), {}, 'a path that does not exist');
  passes(fx, bash(`cat ${fx.at('.nvm', 'x')}`), {}, 'a dot-folder');
  passes(fx, bash(`cat ${path.join(fx.proj, 'x')}`), {}, 'the project');
}));

test('rg -rf replaces with the letter f and searches the word after the pattern', withFixture((fx) => {
  fx.put('work/proj/src/a.js');
  passes(fx, bash(`rg -rf ${fx.other} src`), {}, 'the other project is the pattern');
  asks(fx, bash(`rg -rf TODO ${path.dirname(fx.other)}`), {}, 'the other project is searched');
}));

test('an unread script beside a zone read names the read', withFixture((fx) => {
  const huge = fx.put('scratch/huge.sh', `${'#'.repeat(SCAN_LIMITS.bytes + 1024)}\necho done\n`);
  const command = bash(`sqlite3 ${fx.put('other-proj/mem.db')} 'select 1'; bash ${huge}`);
  assert.match(reasonOf(denies(fx, command, {}, 'an unreadable script and a zone read, default level')), /^Not asked - take this route instead: run a smaller piece of the command that the guard can read\n/);
  const r = asks(fx, command, HIGH, 'an unreadable script and a zone read');
  assert.match(reasonOf(r), /also reads outside this workspace/);
  assert.match(contextOf(r), /could not read/);
}));

test('a seat\'s write beside a zone read names the read', withFixture((fx) => {
  fx.put('other-proj/a');
  const seatWrite = bash(`cat ${fx.at('other-proj', 'a')} > ${fx.at('other-proj', 'b')}`, { agent_id: 'a1', agent_type: 'related-project-analyzer' });
  denies(fx, seatWrite, {}, 'a seat, default level: never asked');
  const r = asks(fx, seatWrite, HIGH, 'a seat');
  assert.match(reasonOf(r), /also reads outside this workspace/);
  assert.match(contextOf(r), /A subagent never writes outside/);
}));

test('a drive path is a candidate on win32', { skip: process.platform !== 'win32' && 'a Windows spelling' }, withFixture((fx) => {
  asks(fx, bash(`type ${fx.other.replace(/\//g, '\\')}`), {}, 'a drive path');
}));

test('the also-reads clause survives long write paths', withFixture((fx) => {
  const long = (name: string) => fx.put(`${name}${'d'.repeat(120 - name.length)}/f.txt`);
  const first = long('first-');
  const r = asks(fx, bash(`cat ${first} > ${path.join(path.dirname(first), 'out'.padEnd(120, 'o'))}`), {}, 'long paths');
  assert.match(reasonOf(r), /also reads outside this workspace/);
}));

test('a read-only call is not joined twice', withFixture((fx) => {
  const r = asks(fx, bash(`cat ${fx.other}`), {}, 'a read-only call');
  assert.strictEqual(count(reasonOf(r), 'outside this workspace'), 1);
  assert.doesNotMatch(reasonOf(r), /Also:/);
  assert.doesNotMatch(contextOf(r), /Also:/);
}));

test('one prompt names both halves', withFixture((fx) => {
  fx.put('other-proj/a');
  const a = fx.at('other-proj', 'a');
  const both = asks(fx, bash(`cat ${a} > ${fx.at('other-proj', 'b')}`), {}, 'a read and a write past the boundary');
  assert.match(reasonOf(both), /also reads outside this workspace/);
  assert.match(reasonOf(both), /other-proj/, 'names the write target');
  assert.match(contextOf(both), /Also: .*outside this workspace/);
  assert.ok(contextOf(both).includes(path.join('~', 'other-proj', 'a')), contextOf(both));
  const readOnly = asks(fx, bash(`cat ${a} > ${path.join(fx.proj, 'b')}`), {}, 'a read with a write inside');
  assert.match(reasonOf(readOnly), /Bash reads outside this workspace/);
  assert.doesNotMatch(reasonOf(readOnly), /also reads/);
}));

test('65 path words judge only 64', withFixture((fx) => {
  const files = Array.from({ length: 65 }, (_, i) => fx.put(`other-proj/f${i}.txt`));
  const r = asks(fx, bash(`cat ${files.join(' ')}`), {}, '65 existing zone paths');
  assert.match(blockText(r), /and 61 more/);
  assert.strictEqual(blockText(r).split(', ').length - 1 >= 2, true);
}));

test('long zone paths in one shell call keep both required phrases before the paths', withFixture((fx) => {
  const long = (name: string) => fx.put(`${name}${'d'.repeat(200 - name.length)}/f.txt`);
  const files = ['aa-', 'bb-', 'cc-', 'dd-'].map(long);
  const r = asks(fx, bash(`cat ${files.join(' ')}`), {}, 'four long zone paths');
  const shown = askText(r);
  assert.ok(shown.indexOf('outside this workspace') >= 0 && shown.indexOf('workspace only') >= 0, shown);
  assert.ok(shown.indexOf('workspace only') < shown.indexOf(path.join('~', 'aa-')), 'the phrases come before the first path');
  assert.match(blockText(r), /and 1 more\./);
  assert.match(blockText(r), /Approve only if you meant to look there/);
}));

test('the shell route honours the switches and the allowance', withFixture((fx) => {
  passes(fx, bash(`cat ${fx.other}`), { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write:read' }, 'the read part off');
  passes(fx, bash(`cat ${fx.other}`), { ALFRED_CODE_ALLOW_WRITE_OUTSIDE: path.dirname(fx.other) }, 'a tree the user named');
  passes(fx, bash(`cat ${fx.other}`), { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write' }, 'the hook off');
  const denied = run(fx, bash(`cat ${fx.other}`, { permission_mode: 'dontAsk' }));
  assert.strictEqual(verdictOf(denied), 'deny');
}));

// ---- fix round 1 of the review of task 2 ------------------------------------------------------------------------------
test('a search verb\'s pattern is no root, and a quoted ~ is no home', withFixture((fx) => {
  fx.put('work/proj/package.json', '{}\n');
  fx.put('work/proj/src/a.js');
  for (const command of ['grep -rn "~/.claude" src', 'rg -n "~/.claude/projects" src', 'grep -rn "$HOME" src', 'grep -n "/" package.json', "rg '/' src",
    "grep -c '~' package.json", "grep -rn '/Users/' .", 'grep -e "/" -r src', 'grep -F -n "/" package.json', 'cat "~/.claude/x"']) passes(fx, bash(command), {}, command);
  asks(fx, bash(`grep -r x ${path.dirname(fx.other)}`), {}, 'a real root still asks');
  asks(fx, bash(`grep -rn "/" ${fx.other}`), {}, 'the files after the pattern are roots');
  asks(fx, bash(`rg -f ${fx.other} src`), {}, '-f names a file that is read');
  asks(fx, bash(`grep -F x ${fx.other}`), {}, '-F is a grep flag, not a sentence flag');
  asks(fx, bash(`grep -m 1 -e foo ${fx.other}`), {}, 'a flag value is not the pattern');
  asks(fx, bash(`git commit -F ${fx.other}`), {}, '-F names a file git reads, so it asks like any read');
}));

test('find judges its own roots, also when it runs another command', withFixture((fx) => {
  const db = fx.put('other-proj/mem.db');
  for (const command of ["find ~ -name '*.db' -exec sqlite3 {} .tables \;", `find ${path.dirname(db)} -name '*.md' -exec cat {} \;`,
    `find ${path.dirname(db)} -name '*.md' -exec cat {} +`, 'find ~ -name x -exec echo {} \;', `sudo -u root find ${path.dirname(db)} -name x`, 'du -sh ~', 'ls -R ~',
    'Get-ChildItem -Recurse ~', 'gci -Recurse ~']) {
    asks(fx, bash(command), {}, command);
  }
  passes(fx, bash('ls ~'), {}, 'a plain listing of home');
  passes(fx, bash('find . -name x -exec cat {} \;'), {}, 'a search in the project');
  passes(fx, bash('locate notes'), {}, 'locate with a word that is no path');
}));

test('a $HOME spelling inside a script word is expanded', withFixture((fx) => {
  asks(fx, bash("bash -c 'cat $HOME/other-proj/notes.md'"), {}, '$HOME in bash -c');
  asks(fx, bash('python3 -c "open(\'$HOME/other-proj/notes.md\').read()"'), {}, '$HOME in python -c');
  asks(fx, bash("sh -c 'cat ${HOME}/other-proj/notes.md'"), {}, '${HOME} in sh -c');
  passes(fx, bash("bash -c 'cat $HOME/missing-proj/notes.md'"), {}, 'a path that does not exist');
}));

test('a script a shell or a runtime is handed is read for paths', withFixture((fx) => {
  const db = fx.put('other-proj/mem.db');
  asks(fx, bash(`bash <<'X'\ncat ${fx.other}\nX\n`), {}, 'a heredoc into a shell');
  asks(fx, bash(`python3 - <<'X'\nsqlite3.connect('${db}').execute('delete from t')\nX\n`), {}, 'a heredoc into a runtime');
  asks(fx, bash(`bash <<< "cat ${fx.other}"`), {}, 'a here-string into a shell');
  asks(fx, bash(`xargs cat <<< ${fx.other}`), {}, 'a here-string of a path');
  asks(fx, bash(`echo 'cat ${fx.other}' | bash`), {}, 'a script piped into a shell');
  asks(fx, bash(`cd ${path.dirname(db)} && bash <<'X'\ncat notes.md\nX\n`), {}, 'a heredoc after a cd out');
  fx.put('work/proj/run.sh', `cat ${fx.other}\n`);
  asks(fx, bash('bash run.sh'), {}, 'a script file the shell runs');
  fx.put('work/proj/ok.sh', 'cat x\n');
  passes(fx, bash('bash ok.sh'), {}, 'a script file naming only project files');
  passes(fx, bash("bash <<'X'\ncat x\nX\n"), {}, 'a heredoc naming only the project');
}));

test('the plugin\'s own root is open to read, a sibling folder is not', withFixture((fx) => {
  fx.put('work/proj/.claude/alfred-code.stamp', 'sha: x\n');
  const plugin = path.dirname(fx.put('plugin-dev/guard-secret-value.js', '// guard\n'));
  const env = { CLAUDE_PLUGIN_ROOT: plugin };
  passes(fx, bash(`node "${path.join(plugin, 'guard-secret-value.js')}" --with-sensitive -- "true"`), env, 'the runner call');
  passes(fx, read(path.join(plugin, 'guard-secret-value-command.mts')), env, 'a Read inside the plugin root');
  asks(fx, bash(`node "${fx.put('other-tool/run.js', '// x\n')}"`), env, 'a sibling folder');
  asks(fx, read(fx.other), env, 'another project');
  asks(fx, bash(`cat ${path.join(plugin, 'guard-secret-value.js')}`), { CLAUDE_PLUGIN_ROOT: fx.at('elsewhere') }, 'with the root elsewhere the folder asks');
  asks(fx, read(fx.other), { CLAUDE_PLUGIN_ROOT: fx.home }, 'a plugin root holding the home folder opens nothing');
}));

test('the dispatcher gives ONE ask for a write past the project and a read past the workspace', withFixture((fx) => {
  fx.put('other-proj/a');
  const dispatcher = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'shell-guards.js');
  const r = spawnSync(process.execPath, [dispatcher], {
    cwd: fx.proj, encoding: 'utf8', env: envOf(fx),
    input: JSON.stringify({ cwd: fx.proj, session_id: 'xr', hook_event_name: 'PreToolUse', ...bash(`cat ${fx.at('other-proj', 'a')} > ${fx.at('other-proj', 'b')}`) }),
  });
  assert.strictEqual(verdictOf(r), 'ask', `${r.stdout}${r.stderr}`);
  assert.strictEqual(r.stdout.trim().split('\n').length, 1, 'one JSON answer');
  const reason = reasonOf(r);
  assert.match(reason, /^alfred-code guard-cross-project-write: this call also reads outside this workspace/, 'the clause comes first');
  assert.strictEqual(count(reason, 'also reads outside this workspace'), 1);
  assert.match(contextOf(r), /Also: Bash reads outside this workspace/);
  assert.match(contextOf(r), /~[\\/]other-proj[\\/]a/);
}));

// ---- fix round 2 of the review of task 2 ------------------------------------------------------------------------------
test('-F is a file git reads for a commit or tag, so its value is a read; -m stays a sentence and -F - is no path', withFixture((fx) => {
  fx.put('work/proj/msg.txt');
  for (const command of [`tail -F ${fx.other}`, `ls -F ${fx.other}`, `less -F ${fx.other}`, `grep -F x ${fx.other}`,
    `git commit -F ${fx.other}`, `git commit -a -F ${fx.other}`, `git tag -a v1 -F ${fx.other}`, `git commit --amend -F "${fx.other}"`]) asks(fx, bash(command), {}, command);
  for (const command of ['git commit -F msg.txt', 'git commit -F ./msg.txt', 'git tag -a v1 -F msg.txt', 'git commit -F -', 'git commit -F - <<EOF\nsubject\nEOF',
    `git commit -m ${fx.other}`, `git commit --message "see ${fx.other}"`, `git tag -a v1 -m ${fx.other}`]) passes(fx, bash(command), {}, command);
}));

test('a pattern verb whose flag means no pattern keeps its first word as a root', withFixture((fx) => {
  for (const command of ['rg --files ~', `rg --files ${fx.other}`, `ag -g foo ${fx.other}`, `ack -g foo ${fx.other}`, `ack -f ${fx.other}`, `ack -f --type=js ${fx.other}`, `rg -e x ${fx.other}`, `grep -ne x ${fx.other}`]) {
    asks(fx, bash(command), {}, command);
  }
  passes(fx, bash(`rg --files-with-matches "~/.claude" src`), {}, 'a pattern that is a quoted tilde');
}));

test('each pattern verb has its own value flags, and a short cluster ends in the flag that takes a value', withFixture((fx) => {
  for (const command of [`grep -T x ${fx.other}`, `grep --color x ${fx.other}`, `grep -rf ${fx.other} src`, `rg -nf ${fx.other} src`, `grep -f ${fx.other} src`, `ag -f x ${fx.other}`]) {
    asks(fx, bash(command), {}, command);
  }
  for (const command of [`grep -A 3 "/" ${path.join(fx.proj, 'x')}`, `grep -nA 3 "/" x`, `rg -g '*.js' "/" src`, `rg -tjs "~/x" src`, `grep -m 1 "/" x`]) passes(fx, bash(command), {}, command);
}));

test('each carried script file is read once for the scan and the read half together', { skip: process.platform === 'win32' && 'a preload path' }, withFixture((fx) => {
  const log = fx.at('opens.log');
  const spy = fx.put('spy/spy.js', `const fs = require('fs');\nconst open = fs.openSync;\nfs.openSync = function (p, ...rest) { if (String(p).endsWith('counted.sh')) fs.appendFileSync(${JSON.stringify(log)}, 'open\\n'); return open.call(this, p, ...rest); };\n`);
  fx.put('work/proj/counted.sh', `echo hi\ncat ${fx.other}\n`);
  const opens = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  for (const command of ['bash counted.sh', 'bash counted.sh; bash counted.sh']) {
    fs.rmSync(log, { force: true });
    asks(fx, bash(command), { NODE_OPTIONS: `--require ${spy}` }, command);
    assert.strictEqual(opens(), 1, `${command}: one open of the script`);
  }
  fs.rmSync(log, { force: true });
  passes(fx, bash('bash counted.sh'), { NODE_OPTIONS: `--require ${spy}`, ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write:read' }, 'the read half off');
  assert.strictEqual(opens(), 1, 'the scan alone opens it once');
}));

// ---- final review fix wave ---------------------------------------------------------------------------------------------
test('a session launched in a linked worktree or a subfolder reads its own tool-results, another project\'s folder still asks', withFixture((fx) => {
  const launches = [fx.at('work', 'proj', '.claude', 'worktrees', 'feat-1'), fx.at('work', 'proj', 'sub')];
  for (const launch of launches) {
    const folder = `.claude/projects/${keyOf(fx.put(`${path.relative(fx.home, launch)}/x`) && launch)}`;
    const transcript = fx.put(`${folder}/sess-1.jsonl`, '{}\n');
    const result = fx.put(`${folder}/sess-1/tool-results/out.txt`);
    const withTranscript = { transcript_path: transcript };
    passes(fx, read(result, withTranscript), {}, `a Read of the session's own tool-results (${path.basename(launch)})`);
    passes(fx, grep(path.dirname(result), withTranscript), {}, `a Grep of the session's own tool-results (${path.basename(launch)})`);
    asks(fx, read(fx.foreign, withTranscript), {}, 'another project\'s folder asks beside the transcript');
    asks(fx, read(result), {}, 'the same file with no transcript_path asks');
  }
  const outside = fx.put('elsewhere/projects/-x/sess.jsonl', '{}\n');
  asks(fx, read(fx.foreign, { transcript_path: outside }), {}, 'a transcript outside every account projects/ folder adds no key');
}));

test('a directory the user granted Claude Code opens for reads, from the account settings file only', withFixture((fx) => {
  const granted = path.dirname(fx.other);
  const grant = (...dirs: string[]) => JSON.stringify({ permissions: { additionalDirectories: dirs } });
  const account = fx.at('.claude', 'settings.json');
  asks(fx, read(fx.other), {}, 'no grant');
  fx.put('.claude/settings.json', grant(granted));
  passes(fx, read(fx.other), {}, 'a directory in the account settings');
  fx.put('.claude/settings.json', grant('~/other-proj'));
  passes(fx, read(fx.other), {}, 'a ~/ entry');
  fx.put('.claude/settings.json', grant('../../other-proj'));
  passes(fx, read(fx.other), {}, 'a relative entry, from the project root');
  fx.put('.claude/settings.json', grant('../other-proj'));
  asks(fx, read(fx.other), {}, 'a relative entry that lands elsewhere opens nothing');
  fx.put('.claude/settings.json', grant('~'));
  asks(fx, read(fx.other), {}, 'an entry that holds the home folder opens nothing');
  fs.rmSync(account);
  const local = path.join(fx.proj, '.claude', 'settings.local.json');
  fx.put('work/proj/.claude/settings.local.json', grant(granted));
  asks(fx, read(fx.other), {}, 'a directory in an untracked settings.local.json: the model can write that file, so it opens nothing');
  assert.strictEqual(git(fx.proj, 'add', '-f', local).status, 0);
  asks(fx, read(fx.other), {}, 'the same file once git tracks it');
  git(fx.proj, 'rm', '-q', '--cached', local);
  fs.rmSync(local);
  fx.put('work/proj/.claude/settings.json', grant(granted));
  asks(fx, read(fx.other), {}, 'a project settings.json can arrive in a clone and opens nothing');
  git(fx.proj, 'add', '-f', path.join(fx.proj, '.claude', 'settings.json'));
  asks(fx, read(fx.other), {}, 'a tracked settings.json opens nothing');
}));

test('a malformed settings file opens nothing and throws nothing', withFixture((fx) => {
  for (const text of ['{ not json', '[]', '{"permissions":7}', '{"permissions":{"additionalDirectories":"x"}}', '{"permissions":{"additionalDirectories":[7,null,""]}}']) {
    fx.put('.claude/settings.json', text);
    fx.put('work/proj/.claude/settings.local.json', text);
    asks(fx, read(fx.other), {}, text);
  }
}));

test('ls -r is a reverse sort, not a recursive search, outside PowerShell', withFixture((fx) => {
  passes(fx, bash('ls -r ~'), {}, 'ls -r ~');
  passes(fx, bash('ls -r /'), {}, 'ls -r /');
  passes(fx, bash(`ls -lr ${fx.home}`), {}, 'ls -lr');
  asks(fx, bash(`ls -R ${path.dirname(fx.other)}`), {}, 'ls -R');
  asks(fx, bash('ls --recursive ~'), {}, 'ls --recursive');
  asks(fx, bash(`Get-ChildItem -recurse ${path.dirname(fx.other)}`), {}, 'Get-ChildItem -recurse');
  asks(fx, bash('gci -r ~'), {}, 'gci -r');
  const powershell = (command: string) => ({ tool_name: 'PowerShell', tool_input: { command } });
  asks(fx, powershell('ls -r ~'), {}, 'ls -r is Get-ChildItem -Recurse under PowerShell');
  asks(fx, powershell(`dir -Recurse ${path.dirname(fx.other)}`), {}, 'dir -Recurse under PowerShell');
  passes(fx, powershell('ls ~'), {}, 'a plain listing under PowerShell');
}));

test('a grant of the account folder, or of one holding it, opens no other project\'s folder under projects/', withFixture((fx) => {
  const grant = (...dirs: string[]) => JSON.stringify({ permissions: { additionalDirectories: dirs } });
  const lib = fx.put('lib/x');
  fx.put('.claude/settings.json', grant('~/lib'));
  passes(fx, read(lib), {}, 'a grant of a plain folder opens its files');
  for (const dir of ['~/.claude', fx.at('.claude'), '~/.claude/projects', '~/.claude/projects/-elsewhere-other-key/memory']) {
    fx.put('.claude/settings.json', grant(dir));
    asks(fx, read(fx.foreign), {}, `a grant of ${dir} and another project's memory`);
    asks(fx, read(fx.foreign, { transcript_path: fx.at('.claude', 'projects', 'x', 's.jsonl') }), {}, `a grant of ${dir} and a transcript`);
  }
  fx.put('.claude/settings.json', grant('~/.claude'));
  passes(fx, read(fx.own), {}, 'this project\'s own memory still opens');
  passes(fx, read(fx.at('.claude', 'plugins', 'cache', 'x')), {}, 'the rest of the account folder is open as before');
}));
