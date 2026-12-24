// guard-config-allow-list-routes.test.mts - the files the config guard watches for the allow list are the files the reader reads (a sub-folder session, a linked worktree),
// and the routes the real judges read keep their verdicts. The core cases are guard-config-allow-list.test.mts; the helpers are audit-2026-11-03-guard-asks-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { TMP, project, hookX, settings, configWrite, configEdit, configShell } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Project } from './audit-2026-11-03-guard-asks-fixture.mts';
const layout = await import('../stack/hooks/layout.mts');

const KEY = 'AllowWriteOutside';
const list = (...entries: string[]): string => `{ "${KEY}": ${JSON.stringify(entries)} }\n`;
const git = (cwd: string, ...args: string[]) => spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
const configGuard = (p: Project, payload: Record<string, unknown>, env: Record<string, string> = {}) => hookX(p, 'guard-config-protection.js', payload, { env });

test('a sub-folder session watches the variables.json its reader reads', () =>
{
    const p = project('routes-sub');
    p.file('pkg/app/README', 'x');
    const sub = path.join(p.root, 'pkg', 'app');
    const top = path.join(p.root, '.alfred', 'variables.json');
    const r = configGuard(p, { cwd: sub, tool_name: 'Write', tool_input: { file_path: top, content: list('/y') } }, { CLAUDE_PROJECT_DIR: sub });
    assert.equal(r.status, 2, `the owning project's file, written from a session in a sub-folder\n${r.stderr}`);
    assert.match(r.stderr, /adds \/y to AllowWriteOutside in .*\.alfred[\\/]variables\.json/);
    const own = configGuard(p, { cwd: sub, tool_name: 'Write', tool_input: { file_path: path.join(sub, '.alfred', 'variables.json'), content: list('/y') } }, { CLAUDE_PROJECT_DIR: sub });
    assert.equal(own.status, 0, 'a variables.json under the sub-folder is no file the reader reads');
});

test('with CLAUDE_PROJECT_DIR unset, a sub-folder session asks on the file the cross guard would honour', () =>
{
    // No install record at the top, so the config guard's old root (the session folder) watched a file the cross guard's root (the repository top) never read.
    const p = project('routes-unset');
    fs.rmSync(path.join(p.root, '.claude', 'alfred-code.stamp'));
    p.file('pkg/app/README', 'x');
    const sub = path.join(p.root, 'pkg', 'app');
    const top = p.file('.alfred/variables.json', list('/x'));
    const unset = { CLAUDE_PROJECT_DIR: '' };
    const r = configGuard(p, { cwd: sub, tool_name: 'Write', tool_input: { file_path: top, content: list('/x', '/y') } }, unset);
    assert.equal(r.status, 2, `the repository top's file, written from a sub-folder with no project dir\n${r.stderr}`);
    assert.match(r.stderr, /adds \/y to AllowWriteOutside in .*\.alfred[\\/]variables\.json/);
    const root = layout.sessionRoot(sub, { CLAUDE_PROJECT_DIR: '' });
    assert.strictEqual(realLong(root), realLong(p.root), 'both guards take the same root from one function');
    assert.strictEqual(layout.sessionRoot(sub, { CLAUDE_PROJECT_DIR: '/set/by/harness' }), '/set/by/harness', 'the harness variable wins');
    assert.equal(configGuard(p, { cwd: sub, tool_name: 'Write', tool_input: { file_path: top, content: list('/x') } }, unset).status, 0, 'a write that adds nothing passes');
});

test('the files the guard watches are the files the reader reads', () =>
{
    const p = project('routes-same');
    p.file('pkg/app/README', 'x');
    git(p.root, 'add', 'pkg');
    git(p.root, 'commit', '-q', '-m', 'init');
    const linked = path.join(TMP, `routes-same-wt-${path.basename(p.root)}`);
    assert.equal(git(p.root, 'worktree', 'add', '-q', '-b', 'wt', linked).status, 0);
    const top = realLong(path.join(p.root, '.alfred', 'variables.json'));
    const there = realLong(path.join(linked, '.alfred', 'variables.json'));
    for (const [from, expected] of [[p.root, [top]], [path.join(p.root, 'pkg', 'app'), [top]], [linked, [there, top]]] as Array<[string, string[]]>)
        assert.deepStrictEqual(layout.ownVariablesFiles(from).map(realLong), expected, `the files for a session in ${from}`);
    p.file('.alfred/variables.json', list('/y'));
    for (const from of [p.root, path.join(p.root, 'pkg', 'app'), linked])
        assert.ok(layout.ownVariablesFiles(from).map(realLong).includes(realLong(layout.allowOutsideOf(from).file as string)), `the file the reader reads is watched for ${from}`);
});

test('routes the real judges read keep their verdicts', () =>
{
    const p = project('routes-verdicts');
    const vars = p.file('.alfred/variables.json', list('/x'));
    p.file('other.json', list('/x', '/y'));
    p.file('same.json', list('/x'));
    p.file('src2/variables.json', list('/z'));
    const multi = (after: string) => configGuard(p, { tool_name: 'MultiEdit', tool_input: { file_path: vars, edits: [{ old_string: '["/x"]', new_string: after }] } });
    assert.equal(multi('["/x", "/y"]').status, 2, 'a MultiEdit that grows');
    assert.equal(multi('[]').status, 0, 'a MultiEdit that shrinks');
    assert.equal(configEdit(p, vars, '["/x"]', '[]').status, 0, 'an Edit that shrinks');
    assert.equal(configShell(p, 'mv other.json .alfred/variables.json').status, 2, 'mv that grows');
    p.file('.alfred/variables.json', list('/x'));
    assert.equal(configShell(p, 'mv same.json .alfred/variables.json').status, 0, 'mv of the same list');
    p.file('same.json', list('/x'));
    assert.equal(configShell(p, `echo '${list('/x', '/y').trim()}' | tee .alfred/variables.json`).status, 2, 'tee that grows');
    assert.equal(configShell(p, `echo '${list('/x').trim()}' | tee .alfred/variables.json`).status, 0, 'tee of the same list');
    assert.equal(configShell(p, `echo '${list('/y').trim()}' > .alfred/variables.json`).status, 2, 'a redirect that grows');
    assert.equal(configShell(p, `echo '${list('/x').trim()}' > .alfred/variables.json`).status, 0, 'a redirect of the same list');
    assert.equal(configShell(p, 'cp same.json .alfred/variables.json').status, 0, 'cp of the same list');
    assert.equal(configShell(p, `sed -i 's#"/x"##' .alfred/variables.json`).status, 0, 'sed that removes');
    assert.equal(configShell(p, 'cp src2/variables.json .alfred/').status, 2, 'cp of a variables.json into the data root');
    assert.equal(configShell(p, 'cp -r src2/. .alfred/').status, 2, 'cp -r of a folder into the data root');
    assert.equal(configWrite(p, path.join(p.root, '.claude', 'worktrees', 'w1', '.alfred', 'variables.json'), list('/y')).status, 0,
        'a nested worktree\'s own file is watched by a session keyed on that worktree, never by the main one');
});

test('a main checkout\'s file is judged on every shell route from a linked worktree', () =>
{
    const p = project('routes-main');
    p.file('README', 'x');
    git(p.root, 'add', 'README');
    git(p.root, 'commit', '-q', '-m', 'init');
    p.file('other.json', list('/y'));
    const linked = path.join(TMP, `routes-main-wt-${path.basename(p.root)}`);
    assert.equal(git(p.root, 'worktree', 'add', '-q', '-b', 'wt', linked).status, 0);
    const sh = (command: string) => configGuard(p, { cwd: linked, tool_name: 'Bash', tool_input: { command } }, { CLAUDE_PROJECT_DIR: linked });
    assert.equal(sh(`cp ${p.root}/other.json ${p.root}/.alfred/variables.json`).status, 2, 'cp');
    assert.equal(sh(`cat ${p.root}/other.json | tee ${p.root}/.alfred/variables.json`).status, 2, 'tee');
});

test('the list is read from the key in variables.json and from the env in settings, each in its own file', () =>
{
    const p = project('routes-kinds');
    const local = path.join(p.root, '.claude', 'settings.local.json');
    assert.equal(configWrite(p, local, JSON.stringify({ [KEY]: ['/y'] })).status, 0, 'the key at the top of a settings file is read by nothing');
    const vars = path.join(p.root, '.alfred', 'variables.json');
    assert.equal(configWrite(p, vars, JSON.stringify({ env: { ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '/y' } })).status, 0, 'the env block of variables.json is read by nothing');
    assert.equal(configWrite(p, vars, list('/y')).status, 2, 'the key in variables.json');
    assert.equal(configWrite(p, local, settings({ env: { ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '/y' } })).status, 2, 'the env in settings');
});

test('the command\'s judge block is one judgeSwitch call, with no catch around the judges', () =>
{
    const source = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-config-protection-command.mts'), 'utf8');
    assert.strictEqual(source.split('judgeSwitch(').length - 1, 1, 'one call');
    const start = source.indexOf('const switched = judgeSwitch(');
    const end = source.indexOf('if (switched', start);
    assert.ok(start > 0 && end > start, 'the call stands before the verdict is read');
    assert.doesNotMatch(source.slice(start, end), /catch/, 'a catch around the judges would let a throw pass');
});

// C3 of the whole-branch review: on macOS the default file system folds case, so `VARIABLES.JSON` is the file the reader opens as `variables.json`.
test('a case-variant name of variables.json is the watched file on macOS (whole-branch review C3)', { skip: process.platform !== 'darwin' && 'case folds on darwin and win32 only' }, () =>
{
    const p = project('routes-case');
    const vars = p.file('.alfred/variables.json', list('/x'));
    fs.rmSync(vars);
    const variant = path.join(p.root, '.alfred', 'VARIABLES.JSON');
    const r = configWrite(p, variant, list('/y'));
    assert.equal(r.status, 2, `a write of a case variant of the watched file adds /y\n${r.stderr}`);
    assert.match(r.stderr, /adds \/y to AllowWriteOutside/);
});

// N3 of the re-review: the folded path is a key to compare with, never a path to read. On a case-sensitive volume a folded path names no file, so the preload below makes
// this disk one: a read of a path spelled in another case fails with ENOENT. It forces darwin, so the fold is on where the disk is case-sensitive already.
const CASE_SENSITIVE = `import fs from 'node:fs';
import path from 'node:path';
Object.defineProperty(process, 'platform', { value: 'darwin' });
const top = ${JSON.stringify(TMP.toLowerCase())};
const list = fs.readdirSync.bind(fs);
const wrongCase = (target) =>
{
    if (typeof target !== 'string') return false;
    const abs = path.resolve(target);
    if (!abs.toLowerCase().startsWith(top)) return false;
    let dir = path.parse(abs).root;
    for (const part of abs.slice(dir.length).split(path.sep).filter(Boolean))
    {
        let names;
        try { names = list(dir); } catch { return false; }
        if (!names.includes(part)) return names.some((name) => name.toLowerCase() === part.toLowerCase());
        dir = path.join(dir, part);
    }
    return false;
};
const strict = (holder, name) =>
{
    const real = holder[name];
    const wrapped = (target, ...rest) =>
    {
        if (wrongCase(target)) throw Object.assign(new Error('ENOENT: ' + target), { code: 'ENOENT' });
        return real.call(holder, target, ...rest);
    };
    holder[name] = Object.assign(wrapped, real);
};
for (const name of ['readFileSync', 'statSync', 'lstatSync', 'readdirSync']) strict(fs, name);
strict(fs.realpathSync, 'native');
`;
test('the config guard reads every watched file at its real path where the names fold (re-review N3)', { skip: process.platform === 'win32' && 'the preload forces the darwin fold' }, () =>
{
    const preload = path.join(TMP, 'case-sensitive.mjs');
    fs.writeFileSync(preload, CASE_SENSITIVE);
    const env = { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
    const p = project('Routes-Cased');
    const sh = (command: string) => configGuard(p, { tool_name: 'Bash', tool_input: { command } }, env);
    p.file('.claude/settings.json', settings({ enabledPlugins: { 'alfred-code@envoydev': true } }));
    p.file('e.json', '{}\n');
    assert.equal(sh('cp e.json .claude/settings.json').status, 2, 'a copy that drops the core');
    p.file('Backup/.claude/settings.json', '{}\n');
    assert.equal(sh(`cp -r Backup/.claude/. .claude/`).status, 2, 'a folder copy that drops the core');
    p.file('.alfred/variables.json', list('/y'));
    p.file('same.json', list('/y'));
    assert.equal(sh('cp same.json .alfred/variables.json').status, 0, 'a copy of the same list adds nothing');
    git(p.root, 'add', '-f', '.alfred/variables.json');
    assert.equal(sh('git rm --cached .alfred/variables.json').status, 2, 'a tracked list taken out of the index');
});

// I1 of the whole-branch review: a list laid down through the index (`git mv`), or a tracked one taken out of it (`git rm --cached`), turns the verdict to 'untracked'.
test('git mv onto variables.json and git rm --cached of it ask when the list holds entries (whole-branch review I1)', () =>
{
    const p = project('routes-gitindex');
    git(p.root, 'init', '-q');
    p.file('o.json', list('/y'));
    git(p.root, 'add', 'o.json');
    assert.equal(configShell(p, 'git mv o.json .alfred/variables.json').status, 2, 'a git mv that lays the list down');
    assert.equal(configShell(p, 'git -C . mv o.json .alfred/variables.json').status, 2, 'with -C');
    assert.equal(configShell(p, 'git mv -n o.json .alfred/variables.json').status, 0, 'a dry run moves nothing');
    p.file('empty.json', '{}\n');
    assert.equal(configShell(p, 'git mv empty.json .alfred/variables.json').status, 0, 'a file that holds no key');
    const vars = p.file('.alfred/variables.json', list('/y'));
    git(p.root, 'add', '-f', '.alfred/variables.json');
    assert.equal(configShell(p, 'git rm --cached -q .alfred/variables.json').status, 2, 'a list taken out of the index');
    assert.equal(configShell(p, 'git rm --cached -r -q -- .alfred').status, 2, 'the data folder holds the file');
    fs.writeFileSync(vars, '{}\n');
    assert.equal(configShell(p, 'git rm --cached -q .alfred/variables.json').status, 0, 'a file that holds no key');
    assert.equal(configShell(p, 'git rm --cached -q other.json').status, 0, 'another file');
});

// I1, the other verbs (fix round 2): `git restore --staged` and `git reset` of the file, or of a folder that holds it, take it out of the index the same way.
test('git restore --staged and git reset of variables.json ask when the list holds entries (whole-branch review I1, round 2)', () =>
{
    const p = project('routes-gitindex2');
    git(p.root, 'init', '-q');
    const vars = p.file('.alfred/variables.json', list('/y'));
    git(p.root, 'add', '-f', '.alfred/variables.json');
    const asks = [
        'git restore --staged .alfred/variables.json', 'git restore -S -- .alfred/variables.json', 'git restore --staged --worktree .alfred/variables.json',
        'git restore -s HEAD --staged .alfred',
        'git reset .alfred/variables.json', 'git reset -- .alfred/variables.json', 'git reset HEAD -- .alfred/variables.json', 'git reset -q HEAD .alfred', 'git -C . reset -- .alfred/variables.json',
    ];
    for (const command of asks) assert.equal(configShell(p, command).status, 2, command);
    const passes = ['git restore .alfred/variables.json', 'git restore --staged other.json', 'git reset other.json', 'git reset --hard', 'git status'];
    for (const command of passes) assert.equal(configShell(p, command).status, 0, command);
    fs.writeFileSync(vars, '{}\n');
    for (const command of asks) assert.equal(configShell(p, command).status, 0, `a file that holds no key: ${command}`);
});

// The verdict is read before the command runs: a command that can lay another list down and then untrack it is not judged on the list on disk now.
test('an untracked list is exempt only where no git call of the command can lay other content at it', () =>
{
    const p = project('routes-compound');
    p.file('.gitignore', '.alfred/\n');
    p.file('.alfred/variables.json', list('/y'));
    const rm = 'git rm --cached .alfred/variables.json';
    const asks = [
        `git checkout other -- .alfred/variables.json && ${rm}`,
        `git switch other && ${rm}`,
        `git reset --hard other && ${rm}`,
        `git reset --har other && ${rm}`,
        `git restore --source=other .alfred/variables.json && ${rm}`,
        `git restore --staged --worktree .alfred/variables.json && ${rm}`,
        `git stash pop && ${rm}`,
        `git co other && ${rm}`,
        `git update-index --add --cacheinfo 100644,0123,x && ${rm}`,
        `bash -c "git checkout other -- .alfred/variables.json" && ${rm}`,
        `git checkout other -- .alfred/variables.json && bash -c "${rm}"`,
    ];
    for (const command of asks) assert.equal(configShell(p, command).status, 2, command);
    const passes = ['git reset .', 'git restore --staged .', 'git rm -r --cached .', 'git add -A && git reset . && git status',
        `git fetch && git log -1 && git update-index --force-remove .alfred/variables.json`, `bash -c "git status" && ${rm}`];
    for (const command of passes) assert.equal(configShell(p, command).status, 0, command);
});

// N4 of the re-review: the forms of the index routes the guard misread. Each one takes a tracked list out of the index.
test('git rm --cached of variables.json asks in every form the guard reads (re-review N4)', () =>
{
    const p = project('routes-n4');
    const vars = p.file('.alfred/variables.json', list('/y'));
    p.file('o.json', list('/z'));
    git(p.root, 'add', '-f', '.alfred/variables.json', 'o.json');
    const at = vars.replace(/\\/g, '/');
    const asks = [
        'git -C .alfred -C .. rm --cached .alfred/variables.json',
        'git -C .claude -C ../.alfred rm --cached variables.json',
        'F=.alfred/variables.json; git -C . rm --cached $F',
        `git -C .claude rm --cached "${at}"`,
        'git rm --cached --ignore-unmatch -q -- .alfred/variables.json -n',
        'git rm --cached -n --no-dry-run .alfred/variables.json',
        'git update-index --force-remove .alfred/variables.json',
        'git update-index --remove -- .alfred/variables.json',
        "git rm --cached '.alfred/*.json'",
        'bash -c "git rm --cached .alfred/variables.json"',
        'cd .alfred && sh -c "git rm --cached variables.json"',
        'bash -c "git mv o.json .alfred/variables.json"',
    ];
    for (const command of asks) assert.equal(configShell(p, command).status, 2, command);
    const passes = ['git rm --cached -n .alfred/variables.json', 'git rm --cached --no-dry-run --dry-run .alfred/variables.json',
        'git update-index --add .alfred/variables.json', 'git update-index --force-remove o.json', 'bash -c "git status"', "git rm --cached '*.md'"];
    for (const command of passes) assert.equal(configShell(p, command).status, 0, command);
});

// N2 of the re-review: an untracked file has no index entry to lose, so these commands change nothing for it. Tracked, or a verdict git cannot give, asks.
test('an index-only verb asks only where the list is tracked or unknown (re-review N2)', () =>
{
    const commands = ['git restore --staged .', 'git reset .', 'git reset HEAD -- .', 'git rm -r --cached .'];
    const p = project('routes-n2');
    p.file('.gitignore', '.alfred/\n');
    p.file('.alfred/variables.json', list('/y'));
    for (const command of commands) assert.equal(configShell(p, command).status, 0, `ignored and untracked: ${command}`);
    // a `.git` file that points nowhere: git gives no answer from the data folder, so the verdict is unknown
    const broken = p.file('.alfred/.git', `gitdir: ${path.join(p.root, 'nowhere')}\n`);
    for (const command of commands) assert.equal(configShell(p, command).status, 2, `unknown: ${command}`);
    fs.rmSync(broken);
    git(p.root, 'add', '-f', '.alfred/variables.json');
    for (const command of commands)
    {
        const r = configShell(p, command);
        assert.equal(r.status, 2, `tracked: ${command}`);
        assert.match(r.stderr, /this command stops git tracking \.alfred[\\/]variables\.json, which would let the folders it lists in AllowWriteOutside open: \/y/, command);
    }
});
