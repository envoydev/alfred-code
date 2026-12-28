// The read half of guard-cross-project-write.js on a link that leads out of the workspace: the place it leads to is judged
// as if it were typed. Every case runs the guard as its own process under a fake HOME (cross-read-fixture.mts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite, askText } from '../scripts/hook-test-env.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { git, read, grep, glob, bash, passes, asks, denies, reasonOf, withFixture, type Fixture } from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });

const NEEDS_FILE_LINKS = process.platform === 'win32' && 'a file link needs privileges on Windows';
const inProj = (fx: Fixture, ...parts: string[]) => path.join(fx.proj, ...parts);
// A folder link (a junction on Windows) or a file link at `rel` of the project.
const linkDir = (fx: Fixture, rel: string, target: string): string => {
  const at = inProj(fx, ...rel.split('/'));
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
  return at;
};
const linkFile = (fx: Fixture, rel: string, target: string): string => {
  const at = inProj(fx, ...rel.split('/'));
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'file');
  return at;
};
const outside = (fx: Fixture) => path.dirname(fx.other);

test('a file tool through a folder link that leads to another project asks', withFixture((fx) => {
  const lnk = linkDir(fx, 'lnk', outside(fx));
  asks(fx, read(path.join(lnk, 'notes.md')), {}, 'Read');
  asks(fx, grep(lnk), {}, 'Grep from the link');
  asks(fx, grep(path.join(lnk, 'notes.md')), {}, 'Grep of a file behind the link');
  asks(fx, glob('*.md', lnk), {}, 'Glob from the link');
  asks(fx, glob('lnk/**/*.md'), {}, 'Glob whose pattern starts at the link');
}));

test('a shell read through a folder link that leads to another project asks', withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  linkDir(fx, 'src/deep', outside(fx));
  for (const command of ['cat lnk/notes.md', 'cat ./lnk/notes.md', 'head -n 1 lnk/notes.md', 'grep x lnk/notes.md', 'rg x lnk', 'ls lnk', 'ls -R lnk', 'cat lnk/*.md',
    'cd lnk && cat notes.md', 'cd src && cat deep/notes.md', 'cat src/deep/notes.md', 'wc -l < lnk/notes.md', 'find lnk/ -name x', 'find -L lnk -name x',
    'ls -lL lnk', 'git -C lnk log', 'cp lnk/notes.md copy.md', 'ls -l lnk/notes.md', 'bash -c "cat lnk/notes.md"']) asks(fx, bash(command), {}, command);
}));

test('a file link that leads to another project asks', { skip: NEEDS_FILE_LINKS }, withFixture((fx) => {
  const lnk = linkFile(fx, 'lnkfile', fx.other);
  asks(fx, read(lnk), {}, 'Read');
  asks(fx, grep(lnk), {}, 'Grep');
  for (const command of ['cat lnkfile', 'cat ./lnkfile', 'tail lnkfile', 'sed -n 1p lnkfile', 'diff x lnkfile', `cat ${lnk}`]) asks(fx, bash(command), {}, command);
}));

test('the ask names the link and where it leads', withFixture((fx) => {
  const lnk = linkDir(fx, 'lnk', outside(fx));
  const shown = `${path.join('~', 'work', 'proj', 'lnk', 'notes.md')} (a link to ${path.join('~', 'other-proj', 'notes.md')})`;
  for (const [payload, why] of [[read(path.join(lnk, 'notes.md')), 'Read'], [bash('cat lnk/notes.md'), 'cat']] as const) {
    const text = askText(asks(fx, payload, {}, why));
    assert.ok(text.includes(shown), `${why}: ${text}`);
    assert.match(text, /reads outside this workspace/);
  }
  assert.ok(!askText(asks(fx, read(fx.other), {}, 'the typed path')).includes('a link to'));
}));

test('a folder link to the home folder is searched as the home folder is', withFixture((fx) => {
  const lnk = linkDir(fx, 'h', fx.home);
  asks(fx, grep(lnk), {}, 'Grep');
  asks(fx, bash('grep -r x h/'), {}, 'grep -r');
}));

test('a link gets the answer its target gets when typed', withFixture((fx) => {
  const tools = path.join(fx.outer, 'tools');
  fs.mkdirSync(tools, { recursive: true });
  fs.writeFileSync(path.join(tools, 'a.txt'), 'x\n');
  const rows: [string, string, string][] = [['dot', fx.at('.nvm'), 'x'], ['toolchain', fx.at('go', 'pkg', 'mod'), 'x'], ['beside-home', tools, 'a.txt'],
    ['own-memory', path.dirname(fx.own), 'MEMORY.md']];
  for (const [name, target, file] of rows) {
    linkDir(fx, name, target);
    passes(fx, read(path.join(target, file)), {}, `${name}: typed`);
    passes(fx, read(inProj(fx, name, file)), {}, `${name}: linked`);
    passes(fx, bash(`cat ${name}/${file}`), {}, `${name}: cat`);
  }
  linkDir(fx, 'stranger', path.dirname(fx.foreign));
  asks(fx, read(inProj(fx, 'stranger', 'MEMORY.md')), {}, 'another project\'s memory');
  linkDir(fx, 'named', outside(fx));
  const allowed = { ALFRED_CODE_ALLOW_WRITE_OUTSIDE: outside(fx) };
  passes(fx, read(inProj(fx, 'named', 'notes.md')), allowed, 'a tree the user named');
  passes(fx, bash('cat named/notes.md'), allowed, 'a tree the user named, cat');
  passes(fx, bash('cat named/notes.md'), { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write:read' }, 'the read half off');
}));

test('node_modules, a link that stays inside and a link to nothing stay quiet', withFixture((fx) => {
  linkDir(fx, 'node_modules/dep', outside(fx));
  linkDir(fx, 'packages/a/node_modules/dep', outside(fx));
  fx.put('other-proj/node_modules/pkg/index.js');
  linkDir(fx, 'vendored', fx.at('other-proj', 'node_modules', 'pkg'));
  fx.put('work/proj/src/a.js');
  linkDir(fx, 'alias', inProj(fx, 'src'));
  linkDir(fx, 'gone', fx.at('no-such-project'));
  for (const file of ['node_modules/dep/notes.md', 'packages/a/node_modules/dep/notes.md', 'vendored/index.js', 'alias/a.js', 'gone/a.js']) {
    passes(fx, read(inProj(fx, ...file.split('/'))), {}, `Read ${file}`);
    passes(fx, bash(`cat ${file}`), {}, `cat ${file}`);
  }
  for (const command of ['ls node_modules', 'ls node_modules/dep', 'grep -r x .', 'find . -name notes.md', 'ls -la']) passes(fx, bash(command), {}, command);
  passes(fx, grep(), {}, 'Grep of the project');
  passes(fx, glob('**/*.md'), {}, 'Glob of the project');
}));

test('a command that acts on the link itself stays quiet', withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  for (const command of ['rm lnk', 'rm -f ./lnk', 'unlink lnk', 'mv lnk lnk2', 'ln -sfn src lnk', 'readlink lnk', 'readlink -f lnk', 'realpath lnk', 'stat lnk', 'file lnk',
    'du -sh lnk', 'ls -l lnk', 'ls -ld lnk', 'ls -d lnk', 'find lnk -maxdepth 0', 'git add lnk', 'git status lnk', 'test -L lnk', '[ -h lnk ]',
    'echo lnk', 'git commit -m lnk', 'make lnk', 'npm run lnk']) passes(fx, bash(command), {}, command);
}));

test('a command that looked at the link first leaves a later read of it judged', withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  fx.put('work/proj/src/a.js');
  const full = inProj(fx, 'lnk');
  for (const command of [`ls -ld ${full}; ls ${full}`, `ls -ld ${full} && cat ${full}/notes.md`, 'cd src && ls -ld ../lnk && cat ../lnk/notes.md',
    `readlink ${full}; ls ${full}`, `stat ${full}; ls ${full}`, `file ${full}; ls ${full}`, `git status ${full}; ls ${full}`]) asks(fx, bash(command), {}, command);
}));

test('the stack\'s skill and agent links stay quiet with the workspace off, and no other link of that name does', withFixture((fx) => {
  for (const rel of ['work/.alfred/stack/skills/s/SKILL.md', 'work/.alfred/stack/agents/a/a.md', '.alfred-real/stack/skills/h/SKILL.md', 'work/.alfred/stack/skills/other/SKILL.md']) fx.put(rel);
  const off = { ALFRED_CODE_WORKSPACE: '0' };
  linkDir(fx, '.claude/skills/s', fx.at('work', '.alfred', 'stack', 'skills', 's'));
  linkDir(fx, '.claude/agents/a', fx.at('work', '.alfred', 'stack', 'agents', 'a'));
  // the home store folder is itself a link to a folder with no dot
  fs.symlinkSync(fx.at('.alfred-real'), fx.at('.alfred'), 'junction');
  linkDir(fx, '.claude/skills/h', fx.at('.alfred', 'stack', 'skills', 'h'));
  for (const file of ['.claude/skills/s/SKILL.md', '.claude/agents/a/a.md', '.claude/skills/h/SKILL.md']) {
    passes(fx, read(inProj(fx, ...file.split('/'))), off, `Read ${file}`);
    passes(fx, bash(`cat ${file}`), off, `cat ${file}`);
    passes(fx, grep(path.dirname(inProj(fx, ...file.split('/')))), off, `Grep ${file}`);
  }
  linkDir(fx, '.claude/skills/bad', outside(fx));
  linkDir(fx, '.claude/skills/renamed', fx.at('work', '.alfred', 'stack', 'skills', 'other'));
  linkDir(fx, '.claude/rules/s', fx.at('work', '.alfred', 'stack', 'skills', 's'));
  linkDir(fx, 'elsewhere/s', fx.at('work', '.alfred', 'stack', 'skills', 's'));
  for (const file of ['.claude/skills/bad/notes.md', '.claude/skills/renamed/SKILL.md', '.claude/rules/s/SKILL.md', 'elsewhere/s/SKILL.md']) asks(fx, bash(`cat ${file}`), off, file);
}));

test('a task runner or git reading through a link asks as the typed path does', withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  const makefile = fx.put('other-proj/Makefile');
  const files = ['lnk/Makefile'];
  if (!NEEDS_FILE_LINKS) { linkFile(fx, 'mk', makefile); files.push('mk'); }
  for (const command of ['make -C lnk', 'make --directory=lnk', 'npm --prefix lnk test', 'npm --prefix=lnk test', 'pnpm -C lnk i', 'yarn --cwd lnk test',
    ...files.flatMap((file) => [`make -f ${file}`, `just -f ${file}`, `git commit -F ${file}`, `git apply ${file}`, `git am ${file}`, `git config -f ${file} -l`, `git -c a=b apply ${file}`])]) asks(fx, bash(command), {}, command);
  for (const command of ['make lnk', 'npm run lnk', 'git add lnk', 'git checkout -f lnk', 'git log -- lnk']) passes(fx, bash(command), {}, command);
}));

test('a word that is no path for its program does not ask, and one that is does', withFixture((fx) => {
  linkDir(fx, 'docs', outside(fx));
  // a loop's words are the only place a path its variable stands for is seen
  for (const command of ['for f in docs; do cat "$f"; done', 'for d in docs src; do ls $d; done']) asks(fx, bash(command), {}, command);
  for (const command of ['docker compose up docs', 'docker compose build docs', 'gh pr edit 1 --add-label docs', 'cargo run docs', 'rake docs', 'gradle docs', 'tox -e docs',
    'nox -s docs', 'kubectl get docs', 'dotnet new docs', 'case docs in a) ;; esac', 'basename docs', 'dirname docs',
    'which docs', 'type docs', '[ "$x" = docs ]', 'test docs != "$x"']) passes(fx, bash(command), {}, command);
  for (const command of ['docker build docs', 'docker cp docs c:/x', 'docker compose -f docs up', 'kubectl apply -f docs', 'gh pr create -F docs', 'gh release create v1 docs',
    'dotnet build docs', 'cargo build --manifest-path docs', '[ -d docs ]', 'someprogram docs', 'sed s/x/y/ x docs']) asks(fx, bash(command), {}, command);
}));

test('a copy or an archive that keeps the link itself does not ask', withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  for (const command of ['cp -P lnk c', 'cp -a lnk c', 'cp -R lnk c', 'tar cf o.tar lnk', 'tar -czf o.tgz lnk', 'zip -ry o.zip lnk', 'rsync -a lnk c']) passes(fx, bash(command), {}, command);
  // `cp -r` follows a link on macOS
  for (const command of ['cp -r lnk c', 'cp lnk/notes.md c', 'cp -RL lnk c', 'cp -a lnk/ c', 'tar chf o.tar lnk', 'tar -cf o.tar -C lnk .', 'zip -r o.zip lnk', 'rsync -aL lnk c']) asks(fx, bash(command), {}, command);
}));

test('a `..` behind a link is read as the system reads it', { skip: process.platform === 'win32' && 'Windows folds `..` itself' }, withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  fx.put('beside.txt');
  fx.put('work/proj/beside.txt');
  fx.put('work/proj/src/a.js');
  fx.put('work/proj/node_modules/x');
  linkDir(fx, 'node_modules/dep', outside(fx));
  linkDir(fx, 'inner', inProj(fx, 'src'));
  linkDir(fx, 'deep', path.dirname(fx.put('other-proj/sub/a')));
  for (const command of ['cat lnk/../beside.txt', 'ls deep/..', 'cat lnk/../other-proj/notes.md', 'cd lnk && cat ../beside.txt',
    'echo x > lnk/../n.txt', 'cp x lnk/../n.txt', 'touch lnk/../n.txt', 'rm lnk/../beside.txt', `echo x > ${fx.proj}/lnk/../n.txt`]) asks(fx, bash(command), {}, command);
  for (const command of ['cat src/../beside.txt', 'cd lnk/.. && cat beside.txt', 'cat inner/../beside.txt', 'cat node_modules/dep/../x', 'echo x > src/../n.txt',
    'echo x > inner/../n.txt', 'echo x > node_modules/dep/../n.txt']) passes(fx, bash(command), {}, command);
}));

const POSIX_WALK = { skip: process.platform === 'win32' && 'Windows folds `..` itself' };

test('a word whose text is outside the project keeps the answer of its text', POSIX_WALK, withFixture((fx) => {
  fs.mkdirSync(path.join(fx.tmp, 'sub'), { recursive: true });
  fx.put('tmp-area/x.js');
  fx.put('work/other/x.js');
  fs.symlinkSync(path.join(fx.tmp, 'sub'), fx.at('work', 'other', 'tl'), 'junction');
  for (const command of ['node ../other/tl/../x.js', 'npm --prefix ../other/tl/.. test']) asks(fx, bash(command), {}, command);
  linkDir(fx, 'lnk', fx.at('work', 'other'));
  fs.symlinkSync(fx.proj, fx.at('work', 'alias'), 'junction');
  for (const command of ['node lnk/tl/../x.js', `echo x > ${fx.at('work', 'alias')}/lnk/../n.txt`]) asks(fx, bash(command), {}, command);
}));

test('a `..` in a path of a stack link stays quiet where both spellings are one place', POSIX_WALK, withFixture((fx) => {
  for (const rel of ['work/.alfred/stack/skills/s/SKILL.md', 'work/.alfred/stack/skills/s/scripts/a', 'work/.alfred/stack/skills/o/SKILL.md']) fx.put(rel);
  for (const name of ['s', 'o']) linkDir(fx, `.claude/skills/${name}`, fx.at('work', '.alfred', 'stack', 'skills', name));
  const off = { ALFRED_CODE_WORKSPACE: '0' };
  for (const command of ['cat .claude/skills/s/scripts/../SKILL.md', 'cat .claude/skills/s/../o/SKILL.md']) passes(fx, bash(command), off, command);
}));

test('a `cd` whose folded folder is not there is walked', POSIX_WALK, withFixture((fx) => {
  linkDir(fx, 'lnk', outside(fx));
  asks(fx, bash('cd lnk/../other-proj && echo x > n.txt'), {}, 'the shell walks it');
  fs.mkdirSync(inProj(fx, 'other-proj'));
  passes(fx, bash('cd lnk/../other-proj && echo x > n.txt'), {}, 'the folded folder is there, so the shell folds it');
}));

test('a workspace and a git worktree keep their own links', withFixture((fx) => {
  const work = fx.at('work');
  fx.put('work/.alfred/stack/skills/s/SKILL.md');
  fx.put('work/sib/x');
  fx.put('work/.claude/alfred-code.stamp', 'sha: x\n');
  fx.put('work/proj/.claude/alfred-code.stamp', 'sha: x\n');
  putWorkspace(work, { children: ['proj', 'sib'] });
  putWorkspace(fx.proj, { parent: '..' });
  linkDir(fx, '.claude/skills/s', path.join(work, '.alfred', 'stack', 'skills', 's'));
  linkDir(fx, 'sibling', path.join(work, 'sib'));
  passes(fx, read(inProj(fx, '.claude', 'skills', 's', 'SKILL.md')), {}, 'a skill linked from the workspace root');
  passes(fx, bash('cat .claude/skills/s/SKILL.md'), {}, 'cat of that skill');
  passes(fx, bash('cat sibling/x'), {}, 'a link to a sibling member');
  git(fx.proj, 'add', 'x');
  git(fx.proj, 'commit', '-qm', 'seed');
  const feature = fx.at('proj-feature');
  assert.strictEqual(git(fx.proj, 'worktree', 'add', '-q', '-b', 'feature', feature).status, 0);
  linkDir(fx, 'feature', feature);
  passes(fx, read(inProj(fx, 'feature', 'x')), {}, 'a worktree of this repository');
}));

test('the stack\'s own links in a project, to the store and to the account folder, stay quiet', withFixture((fx) => {
  fx.put('work/proj/.alfred/stack/skills/s/SKILL.md');
  fx.put('.claude/skills/u/SKILL.md');
  linkDir(fx, '.claude/skills/s', inProj(fx, '.alfred', 'stack', 'skills', 's'));
  linkDir(fx, '.claude/skills/u', fx.at('.claude', 'skills', 'u'));
  passes(fx, bash('cat .claude/skills/s/SKILL.md .claude/skills/u/SKILL.md'), {}, 'cat');
  passes(fx, grep(inProj(fx, '.claude', 'skills', 'u')), {}, 'Grep');
}));

test('a project opened through a link is still the project', withFixture((fx) => {
  const alias = fx.at('work', 'alias');
  fs.symlinkSync(fx.proj, alias, 'junction');
  const env = { CLAUDE_PROJECT_DIR: alias };
  passes(fx, read(path.join(alias, 'x')), env, 'Read');
  passes(fx, bash('cat x', { cwd: alias }), env, 'cat');
  passes(fx, grep(alias, { cwd: alias }), env, 'Grep');
  linkDir(fx, 'lnk', outside(fx));
  asks(fx, read(path.join(alias, 'lnk', 'notes.md')), env, 'a link out of it still asks');
}));

test('a program on a path behind a link keeps its own block beside the read', withFixture((fx) => {
  fx.put('other-proj/tool.js');
  linkDir(fx, 'lnk', outside(fx));
  const text = reasonOf(asks(fx, bash('node lnk/tool.js'), {}, 'node'));
  assert.match(text, /also reads outside this workspace/);
  assert.match(text, /a node call on a path/);
}));

test('while the user is away a read through a link gets the answer of the typed read', { skip: process.platform === 'win32' && 'POSIX paths' }, withFixture((fx) => {
  const away = { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away', CLAUDE_CONFIG_DIR: fx.at('.claude') };
  for (const name of ['a.txt', '.env']) fx.put(`work/other-app/${name}`);
  git(fx.at('work', 'other-app'), 'init', '-q');
  fx.put('work/proj/.claude/settings.local.json', JSON.stringify({ env: away }));
  const transcript = path.join(fx.outer, 't.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - 11 * 60_000).toISOString(), message: { role: 'user', content: 'carry on' } })}\n`);
  const more = { transcript_path: transcript, scratchpad_dir: path.join(fx.outer, 'scratch') };
  linkDir(fx, 'lnk', fx.at('work', 'other-app'));
  passes(fx, bash(`cat ${fx.at('work', 'other-app', 'a.txt')}`, more), away, 'typed, a plain read');
  passes(fx, bash('cat lnk/a.txt', more), away, 'linked, a plain read');
  passes(fx, read(inProj(fx, 'lnk', 'a.txt'), more), away, 'linked, a Read');
  // the ask is held for the user while they are away, so the call is refused for now
  denies(fx, bash(`cat ${fx.at('work', 'other-app', '.env')}`, more), away, 'typed, a credential file');
  denies(fx, bash('cat lnk/.env', more), away, 'linked, a credential file');
  denies(fx, read(inProj(fx, 'lnk', '.env'), more), away, 'linked, a Read of it');
  linkFile(fx, 'innocent', fx.at('work', 'other-app', '.env'));
  denies(fx, bash('cat innocent', more), away, 'a link named otherwise');
  denies(fx, read(inProj(fx, 'innocent'), more), away, 'a Read of it');
}));

test('a write through a link is judged where it lands, as before', withFixture((fx) => {
  const lnk = linkDir(fx, 'lnk', outside(fx));
  asks(fx, { tool_name: 'Write', tool_input: { file_path: path.join(lnk, 'new.md'), content: 'x' } }, {}, 'Write');
  asks(fx, bash('echo x > lnk/new.md'), {}, 'a redirect');
  asks(fx, bash('cp x lnk/new.md'), {}, 'a copy');
}));
