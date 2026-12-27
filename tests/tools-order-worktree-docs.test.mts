// tools-order suite, part 'worktree-docs' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { TOOLS, NO_PLUGINS, OLD, shownAt, docsSandbox, CAN_GIT, type DocsSandbox } from './tools-order-fixture.mts';

const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');

interface DocsWorktree extends DocsSandbox
{
    wt: string;
}
// R6: a linked worktree reads the main checkout's settings.local.json on darwin and linux, and its own on win32.
function docsWorktree(): DocsWorktree
{
    const s = docsSandbox();
    const git = (...args: string[]) => spawnSync('git', args, { cwd: s.root, encoding: 'utf8' });
    s.write(path.join(s.root, 'README.md'), 'x\n');
    git('add', 'README.md');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
    const wt = path.join(s.work, 'wt');
    git('worktree', 'add', '-q', wt);
    return Object.assign(s, { wt });
}
test('start: a linked worktree reading the main checkout\'s row (darwin/linux) - no line', () =>
{
    const s = docsWorktree();
    try
    {
        assert.ok(fs.statSync(path.join(s.wt, '.git')).isFile(), 'a linked worktree');
        for (const platform of ['darwin', 'linux']) assert.strictEqual(tools.memoryStartLine({ projectRoot: s.wt, env: s.env, platform }), '', platform);
        assert.strictEqual(tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux' }), '', 'the main checkout itself');
    }
    finally { s.done(); }
});
test('start: a linked worktree with no row on win32 gets the R6 line', (t) =>
{
    const s = docsWorktree();
    try
    {
        const line = tools.memoryStartLine({ projectRoot: s.wt, env: s.env, platform: 'win32' });
        assert.strictEqual(line, "Memory: this worktree has no autoMemoryDirectory, so Claude's own memory reads and saves at its default place this session, not .alfred/docs/memory/.");
        t.diagnostic(`R6 line: ${line.length} chars`);
        // The worktree's own row in place: nothing to say.
        s.write(path.join(s.wt, '.claude', 'settings.local.json'), { autoMemoryDirectory: s.want });
        assert.strictEqual(tools.memoryStartLine({ projectRoot: s.wt, env: s.env, platform: 'win32' }), '');
    }
    finally { s.done(); }
});
test('start: a same-repo child sharing its member\'s docs memory - no line', { skip: process.platform === 'win32' && 'win32 reads the start folder\'s file - no sharing' }, () =>
{
    const s = docsSandbox();
    try
    {
        const child = path.join(s.root, 'api');
        s.write(path.join(child, '.claude', 'alfred-code.stamp'), 'sha: x\n');
        putWorkspace(child, { parent: '..' });
        putWorkspace(s.root, { children: ['api'] });
        assert.strictEqual(tools.memoryStartLine({ projectRoot: child, env: s.env, platform: 'linux' }), '');
        // The member's row gone: the child shares nothing, and is told its memory is not in place - by the cause an update in
        // the child would print (docs mode is written at the repository root), never a promise that it re-points it.
        s.local({});
        const line = tools.memoryStartLine({ projectRoot: child, env: s.env, platform: 'linux' });
        assert.match(line, /^Memory: docs mode, but Claude's own memory is not in .*this session: this project is below its repository root/);
        assert.doesNotMatch(line, /alfred-code:update re-points/);
    }
    finally { s.done(); }
});
test('validate R7: a home path and a secret value are named by file:line and key, the value never printed', () =>
{
    const s = docsSandbox();
    try
    {
        s.write(path.join(s.root, '.alfred', '.secrets'), 'API_TOKEN=abcdefghijkl\n');
        s.memory(s.want, { 'MEMORY.md': `# Memory\n- notes kept in ${path.join(os.homedir(), 'x')}\n- the token abcdefghijkl worked\n` });
        const rows = s.rows();
        assert.deepStrictEqual(rows, [
            '!! memory: .alfred/docs/memory/MEMORY.md:2 holds an absolute local path - it is committed with the docs; make it project-relative',
            '!! memory: .alfred/docs/memory/MEMORY.md:3 holds the value of API_TOKEN from the secrets store - it is committed with the docs; remove it',
        ]);
        assert.ok(!tools.validateRows(s.root, s.env).some((r: string) => r.includes('abcdefghijkl')), 'the value is never printed');
        s.memory(s.want, { 'MEMORY.md': `# Memory\n- the project at ${s.root}/src\n` });
        assert.deepStrictEqual(s.rows(), ['!! memory: .alfred/docs/memory/MEMORY.md:2 holds an absolute local path - it is committed with the docs; make it project-relative'], 'the project root too');
    }
    finally { s.done(); }
});
test('validate R7: the 8-character floor - 7 not matched, 8 and 9 matched', () =>
{
    const s = docsSandbox();
    try
    {
        s.write(path.join(s.root, '.alfred', '.secrets'), 'KEY_SEVEN=sevench\nKEY_EIGHT=eightchr\nKEY_NINE=ninechars\n');
        s.memory(s.want, { 'MEMORY.md': '# Memory\n- a sevench\n- a eightchr\n- a ninechars\n' });
        assert.deepStrictEqual(s.rows(), [
            '!! memory: .alfred/docs/memory/MEMORY.md:3 holds the value of KEY_EIGHT from the secrets store - it is committed with the docs; remove it',
            '!! memory: .alfred/docs/memory/MEMORY.md:4 holds the value of KEY_NINE from the secrets store - it is committed with the docs; remove it',
        ]);
    }
    finally { s.done(); }
});
test('validate R7: the 10-row cap - 9 and 10 findings print every row, 11 prints 10 plus a count', () =>
{
    const s = docsSandbox();
    try
    {
        const COUNT = '!! memory: 1 more in .alfred/docs/memory/ - fix the ten above, then run /alfred-code:validate again';
        const countCases: [number, number, boolean][] = [[9, 9, false], [10, 10, false], [11, 10, true]];
        for (const [n, rows, count] of countCases)
        {
            s.memory(s.want, { 'MEMORY.md': Array.from({ length: n }, (_, i) => `- /Users/someone/note${i}`).join('\n') + '\n' });
            const got = s.rows();
            assert.strictEqual(got.filter((r) => r.includes('holds an absolute local path')).length, rows, `${n}: ${got.join('\n')}`);
            assert.strictEqual(got.includes(COUNT), count, `${n}: ${got.join('\n')}`);
            assert.strictEqual(got.length, rows + (count ? 1 : 0));
        }
    }
    finally { s.done(); }
});
test('validate R7: off under local versioning', () =>
{
    const s = docsSandbox({ versioning: 'local' });
    try
    {
        s.memory(s.want, { 'MEMORY.md': '- /Users/someone/x\n' });
        assert.deepStrictEqual(s.rows(), []);
    }
    finally { s.done(); }
});
test('modes CLI: --memory docs prints the preview and the plan lines', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        NO_PLUGINS(s);
        s.memory(s.defaultPlace, { 'MEMORY.md': '# m\n' });
        const r = spawnSync(process.execPath, [TOOLS, 'modes', '--memory', 'docs', '--project', s.root], { cwd: s.root, encoding: 'utf8', env: { ...s.env, CLAUDE_PROJECT_DIR: s.root } });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.deepStrictEqual(r.stdout.trim().split('\n').slice(0, 3), [
            "memory: docs (preview) - Claude Code's own memory, in .alfred/docs/memory/ (committed with the docs)",
            CAN_GIT,
            `memory-copy: 1 memory files at ${shownAt(s.defaultPlace)}/, none at .alfred/docs/memory/`,
        ], r.stdout);
        assert.strictEqual(r.stderr, '');
    }
    finally { s.done(); }
});
// ---- P3 review fix pass -------------------------------------------------------------------------------------------
// Finding 1: a teammate's stamp records the row by its place under the project, and validate still finds the stack's
// leftover row after a switch away from docs.
test('validate: a teammate\'s stamp row names the stack\'s leftover docs row after a switch to default', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        s.local({ autoMemoryDirectory: s.want });
        const rel = path.relative(fs.realpathSync.native(s.root), s.want).split(path.sep).join('/');
        const other = path.join('/elsewhere', 'teammate', 'shop');
        s.write(path.join(s.root, '.claude', 'alfred-code.stamp'), `managed-settings: settings.local.json:autoMemoryDirectory=${layoutLib.memoryRowHash(path.join(other, rel), other)}\n`);
        assert.deepStrictEqual(s.rows(), ["!! memory: ALFRED_CODE_MEMORY is default, but the stack's autoMemoryDirectory is still in .claude/settings.local.json - run /alfred-code:update to remove it"]);
    }
    finally { s.done(); }
});
// Finding 4: the start line promises '/alfred-code:update re-points it' only where the update can - never for a value
// that is the user's own, nor for one a higher setting (managed) puts over the stack's row.
test('start: the user\'s own value, or a managed one over the stack\'s row, names the cause and promises no update', () =>
{
    const s = docsSandbox({ row: false });
    try
    {
        s.local({ autoMemoryDirectory: '/mine/notes/memory' });
        const own = tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux' });
        assert.match(own, /^Memory: docs mode, but Claude's own memory is not in \.alfred\/docs\/memory\/ this session: .*yours, so it stays\.$/, own);
        assert.doesNotMatch(own, /alfred-code:update/);
        // The stack's row in place, a managed value over it.
        s.local({ autoMemoryDirectory: s.want });
        s.stampRow(s.want);
        const managed = path.join(s.root, '..', 'managed-' + path.basename(s.root), 'managed-settings.json');
        const policy = path.resolve('/srv/policy/memory');
        s.write(managed, { autoMemoryDirectory: policy });
        const over = tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux', managed });
        assert.ok(over.startsWith(`Memory: docs mode, but autoMemoryDirectory points at ${policy.split(path.sep).join('/')} from`), over);
        assert.match(over, /from a setting that outranks \.claude\/settings\.local\.json, so Claude's own memory is not in \.alfred\/docs\/memory\/ this session\.$/, over);
        // A stale row of the stack's own still names the update.
        s.local({ autoMemoryDirectory: OLD });
        s.stampRow(OLD);
        assert.match(tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux' }), /\/alfred-code:update re-points it\.$/);
    }
    finally { s.done(); }
});
// R160 (burn-down 2026-11-04): the leak scan ran only while the mode was docs; a docs memory still committed after a
// switch away went unread.
test('validate R7: a leaked path in a docs memory left after a switch to default is still named', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        assert.deepStrictEqual(s.rows(), [], 'no memory files: nothing');
        s.memory(s.want, { 'MEMORY.md': `# Memory\n- notes kept in ${path.join(os.homedir(), 'x')}\n` });
        assert.deepStrictEqual(s.rows(), ['!! memory: .alfred/docs/memory/MEMORY.md:2 holds an absolute local path - it is committed with the docs; make it project-relative']);
        s.vars('ALFRED_CODE_MEMORY=default\nALFRED_CODE_DOCS_VERSIONING=local\n');
        assert.deepStrictEqual(s.rows(), [], 'kept out of git: nothing to name');
    }
    finally { s.done(); }
});

// A project's hook files can be older than the skill beside them: a member their layout.mts lacks takes no line away.
test('the start line stands with an older layout.mts that lacks memoryDirNamed', () =>
{
    const s = docsSandbox({ row: false });
    const old = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-old-layout-')));
    try
    {
        const hooks = path.join(old, 'hooks');
        const scripts = path.join(old, 'skills', 'capture-preferences', 'scripts');
        fs.mkdirSync(hooks);
        for (const name of fs.readdirSync(HOOKS_DIR).filter((f) => /^(?:layout|workspace-file)[\w-]*\.mts$/.test(f))) fs.copyFileSync(path.join(HOOKS_DIR, name), path.join(hooks, name));
        fs.cpSync(path.dirname(TOOLS), scripts, { recursive: true });
        const layoutFile = path.join(hooks, 'layout.mts');
        const text = fs.readFileSync(layoutFile, 'utf8');
        const older = text.replace(' memoryDirNamed,', '');
        assert.notStrictEqual(older, text, 'the re-export is there to take out');
        fs.writeFileSync(layoutFile, older);
        const read = spawnSync(process.execPath, ['--input-type=module', '-e',
            `const t = await import(${JSON.stringify(pathToFileURL(path.join(scripts, 'tools-command.mts')).href)}); console.log(t.memoryStartLine({ projectRoot: ${JSON.stringify(s.root)} }));`],
        { cwd: s.root, env: s.env, encoding: 'utf8' });
        assert.match(read.stdout, /^Memory: docs mode, but autoMemoryDirectory is not set here, .* - \/alfred-code:update re-points it\.$/m, read.stdout + read.stderr);
    }
    finally { fs.rmSync(old, { recursive: true, force: true }); s.done(); }
});
