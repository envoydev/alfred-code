// A workspace's Cursor rules end to end, through the real installer: a root and two joined children, each its own git
// repository with a tracked team file. The root's team value reaches the children; a child's own value stays its own.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { POSIX_ONLY, layStubs, scrubStackEnv } from '../scripts/seed-sandbox.mts';
import { realLong } from '../scripts/test-paths.mts';

const REPO = path.resolve(import.meta.dirname, '..');
const PROJECTS = ['.', 'api', 'web'] as const;
type Project = typeof PROJECTS[number];

// The sandbox: HOME, the account folder, the stub `claude`, and the three projects installed, joined and settled.
function workspace(settling?: string)
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-cursor-')));
    process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));
    const bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    fs.mkdirSync(path.join(work, 'acct'));
    fs.writeFileSync(path.join(work, 'plugins.json'), JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]));
    layStubs(bin, false);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json') };
    for (const key of Object.keys(env)) if (/^(CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_ROOT|CLAUDE_CODE_)/.test(key)) delete env[key];
    scrubStackEnv(env);
    const at = (rel: Project): string => path.join(work, 'ws', rel);
    const run = (rel: Project, argv: string[]): string =>
    {
        const done = spawnSync(process.execPath, argv, { cwd: at(rel), env, encoding: 'utf8' });
        assert.strictEqual(done.status, 0, `${rel}: ${argv.join(' ')}\n${done.stdout}${done.stderr}`);
        return done.stdout;
    };
    const git = (rel: Project, ...argv: string[]): string =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', at(rel), ...argv], { env, encoding: 'utf8' });
    const installer = path.join(REPO, 'scripts', 'install', 'alfred-code.js');
    const selection = path.join(work, 'selection.txt');
    fs.writeFileSync(selection, 'rule markdown-docs\n');
    const flags = ['--source', REPO, '--scope', 'project'];
    for (const rel of PROJECTS)
    {
        fs.mkdirSync(at(rel), { recursive: true });
        git(rel, 'init', '-q');
        fs.writeFileSync(path.join(at(rel), '.gitignore'), rel === '.' ? '.claude/\napi/\nweb/\n' : '.claude/\n');
        run(rel, [installer, 'install', ...flags, '--selection', selection, '--agents', 'claude']);
    }
    const cli = path.join(REPO, 'scripts', 'workspace.js');
    run('.', [cli, 'role', '--root', '.', '--answer', 'root']);
    for (const rel of ['api', 'web'] as const) run(rel, [cli, 'role', '--root', '.', '--answer', 'child']);
    const update = (rel: Project, extra: string[] = []): string => run(rel, [installer, 'update', ...flags, '--installed-only', ...extra]);
    const plugins = path.join(work, 'plugins.json');
    const healthy = fs.readFileSync(plugins, 'utf8');
    // `settling`: the plugin listing each child's first run reads, in place of the healthy one.
    for (const rel of settling === undefined ? [] : ['api', 'web'] as const)
    {
        fs.writeFileSync(plugins, settling!);
        update(rel);
        fs.writeFileSync(plugins, healthy);
    }
    for (const rel of PROJECTS)
    {
        update(rel);
        git(rel, 'add', '-f', '.alfred/variables.json');
        git(rel, 'commit', '-qm', 'team files');
    }
    // The .mdc files by project, and what git says of the tracked files of each.
    const rules = (): Record<Project, number> => Object.fromEntries(PROJECTS.map((rel) =>
    {
        try { return [rel, fs.readdirSync(path.join(at(rel), '.cursor', 'rules')).filter((n) => n.endsWith('.mdc')).length]; }
        catch { return [rel, 0]; }
    })) as Record<Project, number>;
    const tracked = (): string[] => PROJECTS.map((rel) => git(rel, 'status', '--porcelain', '--untracked-files=no'));
    const teamValue = (agents: string[]): void =>
    {
        const file = path.join(at('.'), '.alfred', 'variables.json');
        const held = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
        fs.writeFileSync(file, `${JSON.stringify({ ...held, Agents: agents }, null, 2)}\n`);
        git('.', 'commit', '-qam', agents.join(','));
    };
    return { update, rules, tracked, teamValue, updateAll: (): void => { for (const rel of PROJECTS) update(rel); } };
}

test('the root\'s team value writes Cursor rules at the root and in each child, and claude alone removes them', POSIX_ONLY, () =>
{
    const ws = workspace();
    assert.deepStrictEqual(ws.rules(), { '.': 0, api: 0, web: 0 });
    for (const value of [['cursor'], ['claude', 'cursor']])
    {
        ws.teamValue(value);
        ws.updateAll();
        const held = ws.rules();
        for (const rel of PROJECTS) assert.ok(held[rel] > 0, `${value.join(',')}: ${rel} holds ${held[rel]}`);
        const before = ws.tracked();
        ws.updateAll();
        assert.deepStrictEqual([ws.rules(), ws.tracked()], [held, before], `${value.join(',')}: a second update changes nothing`);
        ws.teamValue(['claude']);
        ws.updateAll();
        assert.deepStrictEqual(ws.rules(), { '.': 0, api: 0, web: 0 }, `claude after ${value.join(',')}`);
    }
});

test('the root keeps its Cursor rules where each child\'s first run read an empty plugin listing', POSIX_ONLY, () =>
{
    const ws = workspace('[]');
    ws.teamValue(['cursor']);
    ws.updateAll();
    const held = ws.rules();
    for (const rel of PROJECTS) assert.ok(held[rel] > 0, `${rel} holds ${held[rel]}`);
    ws.updateAll();
    assert.deepStrictEqual(ws.rules(), held);
});

test('a child\'s own cursor over a claude team gets rules in its own folder, and nothing git tracks changes', POSIX_ONLY, () =>
{
    const ws = workspace();
    const before = ws.tracked();
    ws.update('api', ['--agents-mine', 'cursor']);
    const held = ws.rules();
    assert.deepStrictEqual([held['.'], held.web], [0, 0]);
    assert.ok(held.api > 0, `api holds ${held.api}`);
    assert.deepStrictEqual(ws.tracked(), before);
    ws.update('api');
    assert.deepStrictEqual([ws.rules(), ws.tracked()], [held, before]);
});
