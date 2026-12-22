// guard-cross-home-repo.test.mts - the cross-project guard's 'same repository' test stops at the home folder. In a dotfiles home (HOME holds a .git) a project below it with no .git of
// its own is not the same repository as every other folder under HOME. The helpers are audit-2026-11-03-guard-asks-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { TMP, project, hookX } from './audit-2026-11-03-guard-asks-fixture.mts';

const git = (cwd: string, ...args: string[]) => spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
const put = (file: string, text: string): string => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const dotfilesHome = (name: string): string => { const home = realLong(fs.mkdtempSync(path.join(TMP, `${name}-home-`))); fs.mkdirSync(path.join(home, '.git')); return home; };
// The cross-project guard is not a protective guard, so a Cursor payload stands it down (GATE 6): the write passes there, before and after. Only a Claude payload asks.
const payloads = [['a Claude payload', {}, 2], ['a Cursor payload', { cursor_version: '1.7.0' }, 0]] as Array<[string, Record<string, unknown>, number]>;
const projectDirs = [['set', (dir: string) => ({ CLAUDE_PROJECT_DIR: dir })], ['unset', () => ({ CLAUDE_PROJECT_DIR: '' })]] as Array<[string, (dir: string) => Record<string, string>]>;

test('in a dotfiles home, a write to another folder under HOME asks from a project with no .git of its own', () =>
{
    const home = dotfilesHome('home-repo-dot');
    const proj = put(path.join(home, 'work', 'proj', 'README'), 'x') && path.join(home, 'work', 'proj');
    const other = path.join(home, 'work', 'other');
    fs.mkdirSync(other, { recursive: true });
    const p = project('home-repo-dot', { home });
    for (const [projectDir, env] of projectDirs)
        for (const [payloadName, extra, verdict] of payloads)
        {
            const write = (file: string) => hookX(p, 'guard-cross-project-write.js', { cwd: proj, tool_name: 'Write', tool_input: { file_path: file, content: 'x\n' }, ...extra }, { env: env(proj) });
            const why = `${payloadName}, CLAUDE_PROJECT_DIR ${projectDir}`;
            assert.equal(write(path.join(other, 'f.txt')).status, verdict, `a write to another folder under HOME: ${why}`);
            assert.equal(write(path.join(proj, 'f.txt')).status, 0, `a write inside the project passes: ${why}`);
        }
});

test('a repository below a dotfiles home still counts its linked worktree as the same repository', () =>
{
    const home = dotfilesHome('home-repo-wt');
    const repo = path.join(home, 'work', 'repo');
    put(path.join(repo, 'README'), 'x');
    assert.equal(git(repo, 'init', '-q').status, 0);
    git(repo, 'add', 'README');
    assert.equal(git(repo, 'commit', '-q', '-m', 'init').status, 0);
    const linked = path.join(home, 'work', 'repo-wt');
    assert.equal(git(repo, 'worktree', 'add', '-q', '-b', 'wt', linked).status, 0);
    const other = path.join(home, 'work', 'other');
    fs.mkdirSync(other, { recursive: true });
    const p = project('home-repo-wt', { home });
    for (const [payloadName, extra, verdict] of payloads)
    {
        const write = (file: string) => hookX(p, 'guard-cross-project-write.js', { cwd: repo, tool_name: 'Write', tool_input: { file_path: file, content: 'x\n' }, ...extra }, { env: { CLAUDE_PROJECT_DIR: repo } });
        assert.equal(write(path.join(linked, 'f.txt')).status, 0, `a write into a linked worktree of the project passes: ${payloadName}`);
        assert.equal(write(path.join(other, 'f.txt')).status, verdict, `a write to another folder under HOME: ${payloadName}`);
    }
});
