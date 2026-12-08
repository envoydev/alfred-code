// recs-conditions: meta/recommendations.json `unless_enabled` leaves claude-hud out of the always-recommended plugins
// where alfred-mods is enabled in the user, project, local or managed settings (H3, option b).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { POSIX_ONLY, seedRun, outAt } from './seed-sandbox.mts';
import { applyConditions, leftOutPlugins } from './recs-conditions/apply.mts';
import { enabledKeysFor } from './recs-conditions/effects.mts';
import * as layout from '../stack/hooks/layout.mts';

const CLI = path.join(import.meta.dirname, 'stack-select.js');
const RECS = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
const GRAPH = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
const LINE = 'claude-hud: not recommended - alfred-mods is enabled and its band shows the same (context, usage, tools, agents)';
const RECS_DATA = { always: { rules: ['a'], plugins: ['claude-hud'] }, unless_enabled: { 'claude-hud': ['alfred-mods'] } };

const folders: string[] = [];
test.after(() => { for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true }); });

type Scope = 'user' | 'project' | 'local';
function machine()
{
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'recs-cond-'));
    folders.push(home);
    const account = path.join(home, 'account');
    const project = path.join(home, 'project');
    const managed = path.join(home, 'managed', 'managed-settings.json');
    const files: Record<Scope, string> = { user: path.join(account, 'settings.json'), project: path.join(project, '.claude', 'settings.json'), local: path.join(project, '.claude', 'settings.local.json') };
    const put = (file: string, data: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };
    fs.mkdirSync(project, { recursive: true });
    return {
        project, account,
        enable: (scope: Scope, value: boolean | string = true, key = 'alfred-mods@some-market') => put(files[scope], { enabledPlugins: { [key]: value } }),
        raw: (scope: Scope, text: string) => put(files[scope], text),
        managed: (value: boolean) => put(managed, { enabledPlugins: { 'alfred-mods@m': value } }),
        keys: () => enabledKeysFor(project, { CLAUDE_CONFIG_DIR: account }, { layout: { ...layout, managedSettingsFile: () => managed } as never }),
        cli: (...args: string[]) =>
        {
            const env = { ...process.env, CLAUDE_CONFIG_DIR: account, CLAUDE_PROJECT_DIR: project };
            const r = spawnSync(process.execPath, [CLI, '--graph', GRAPH, '--recs', RECS, ...args], { encoding: 'utf8', env, cwd: project });
            return { out: r.stdout, err: r.stderr, code: r.status };
        },
    };
}

test('leftOutPlugins: an enabled alfred-mods under any marketplace leaves claude-hud out, with the printed line', () =>
{
    for (const key of ['alfred-mods@envoydev', 'alfred-mods@other', 'alfred-mods@'])
    {
        const rows = leftOutPlugins(RECS_DATA, [key]);
        assert.deepStrictEqual(rows.map((r) => [r.name, r.by, r.line]), [['claude-hud', 'alfred-mods', LINE]], key);
    }
});

test('leftOutPlugins: another plugin, a bare name or a longer name leaves nothing out', () =>
{
    for (const key of ['other@x', 'alfred-mods', 'my-alfred-mods@x', 'alfred-mods-extra@x', 'session-inspector@x'])
        assert.deepStrictEqual(leftOutPlugins(RECS_DATA, [key]), [], key);
    assert.deepStrictEqual(leftOutPlugins(RECS_DATA, []), []);
});

test('leftOutPlugins: a missing or malformed condition, or a plugin that is not recommended, leaves nothing out', () =>
{
    const enabled = ['alfred-mods@x'];
    assert.deepStrictEqual(leftOutPlugins({ always: { plugins: ['claude-hud'] } }, enabled), [], 'no condition');
    assert.deepStrictEqual(leftOutPlugins({ ...RECS_DATA, unless_enabled: ['claude-hud'] }, enabled), [], 'an array');
    assert.deepStrictEqual(leftOutPlugins({ ...RECS_DATA, unless_enabled: { 'claude-hud': 'alfred-mods' } }, enabled), [], 'a string value');
    assert.deepStrictEqual(leftOutPlugins({ ...RECS_DATA, unless_enabled: { 'claude-hud': [3, null] } }, enabled), [], 'no names');
    assert.deepStrictEqual(leftOutPlugins({ ...RECS_DATA, always: { plugins: [] } }, enabled), [], 'not recommended anyway');
    assert.deepStrictEqual(leftOutPlugins(null, enabled), []);
});

test('applyConditions: claude-hud leaves always.plugins only where alfred-mods is enabled, and the input is not changed', () =>
{
    const off = applyConditions(RECS_DATA, []);
    assert.strictEqual(off.recs, RECS_DATA);
    assert.deepStrictEqual(off.leftOut, []);
    const on = applyConditions(RECS_DATA, ['alfred-mods@m']);
    assert.deepStrictEqual(on.recs.always.plugins, []);
    assert.deepStrictEqual(on.recs.always.rules, ['a']);
    assert.deepStrictEqual(RECS_DATA.always.plugins, ['claude-hud'], 'the input stays');
});

test('the shipped recommendations name claude-hud and alfred-mods in the condition', () =>
{
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8'));
    assert.deepStrictEqual(recs.unless_enabled, { 'claude-hud': ['alfred-mods'] });
    assert.ok(recs.always.plugins.includes('claude-hud'));
});

test('enabledKeysFor: alfred-mods enabled at user, project, local and managed scope each reads as enabled', () =>
{
    for (const scope of ['user', 'project', 'local', 'managed'] as const)
    {
        const m = machine();
        assert.deepStrictEqual(m.keys(), [], `${scope}: nothing yet`);
        if (scope === 'managed') m.managed(true); else m.enable(scope);
        assert.strictEqual(m.keys().some((k) => k.startsWith('alfred-mods@')), true, scope);
    }
});

test('enabledKeysFor: a key set false or a non-boolean, or no key at all, is not enabled', () =>
{
    const m = machine();
    assert.deepStrictEqual(m.keys(), []);
    m.enable('user', false);
    assert.deepStrictEqual(m.keys(), [], 'false');
    m.enable('user', 'true');
    assert.deepStrictEqual(m.keys(), [], 'a string');
    m.enable('user', true);
    m.enable('local', false);
    assert.deepStrictEqual(m.keys(), [], 'local false over user true');
});

test('enabledKeysFor: garbage JSON in one scope reads as not enabled for that scope, without a crash', () =>
{
    const m = machine();
    m.raw('user', '{ not json');
    assert.deepStrictEqual(m.keys(), [], 'garbage alone');
    m.enable('project');
    assert.strictEqual(m.keys().length, 1, 'the project scope still counts beside a garbage user file');
    m.raw('project', '{ nope');
    m.raw('local', 'null');
    assert.deepStrictEqual(m.keys(), [], 'garbage in every scope');
    assert.deepStrictEqual(enabledKeysFor(null), [], 'no project');
});

test('--table plugins: claude-hud reads recommended with no alfred-mods, and not recommended with the line where one is enabled', () =>
{
    const base = ['--selection', 'sel.json', '--table', 'plugins'];
    const m = machine();
    fs.writeFileSync(path.join(m.project, 'sel.json'), '{}');
    const row = (out: string) => out.split('\n').find((l) => (l.split('|')[1] ?? '').trim() === 'claude-hud') ?? '';
    const plain = m.cli(...base.map((a) => (a === 'sel.json' ? path.join(m.project, a) : a)));
    assert.match(row(plain.out), /\|\s*recommended\s*\|/);
    assert.ok(!plain.out.includes('not recommended'), 'no line without alfred-mods');
    for (const scope of ['user', 'project', 'local'] as const)
    {
        const on = machine();
        fs.writeFileSync(path.join(on.project, 'sel.json'), '{}');
        on.enable(scope);
        const r = on.cli('--selection', path.join(on.project, 'sel.json'), '--table', 'plugins');
        assert.doesNotMatch(row(r.out), /recommended\s*\|/, scope);
        assert.strictEqual(r.out.split('\n').filter((l) => l === LINE).length, 1, `${scope}: the line, once`);
    }
    const off = machine();
    fs.writeFileSync(path.join(off.project, 'sel.json'), '{}');
    off.enable('user', false);
    assert.match(row(off.cli('--selection', path.join(off.project, 'sel.json'), '--table', 'plugins').out), /\|\s*recommended\s*\|/, 'alfred-mods set false');
    const garbage = machine();
    fs.writeFileSync(path.join(garbage.project, 'sel.json'), '{}');
    garbage.raw('user', '{ not json');
    const g = garbage.cli('--selection', path.join(garbage.project, 'sel.json'), '--table', 'plugins');
    assert.match(row(g.out), /\|\s*recommended\s*\|/, 'garbage settings');
    assert.strictEqual(g.code, 0);
});

test('--redundant: an installed claude-hud is a redundant row where alfred-mods is enabled, and kept otherwise', () =>
{
    const inventory = (m: ReturnType<typeof machine>) => { const file = path.join(m.project, 'installed.json'); fs.writeFileSync(file, JSON.stringify({ plugins: ['claude-hud'] })); return file; };
    const withMods = machine();
    withMods.enable('project');
    const r = withMods.cli('--redundant', '--installed', inventory(withMods), '--stacks', '');
    assert.strictEqual(r.out, 'redundant: plugin claude-hud - alfred-mods is enabled and its band shows the same (context, usage, tools, agents)\n');
    const only = path.join(withMods.project, 'added.txt');
    fs.writeFileSync(only, 'plugin claude-hud\n');
    assert.match(withMods.cli('--redundant', '--installed', inventory(withMods), '--stacks', '', '--only', only).out, /^redundant: plugin claude-hud/);
    const plain = machine();
    assert.strictEqual(plain.cli('--redundant', '--installed', inventory(plain), '--stacks', '').out, '', 'no alfred-mods: never redundant');
    const off = machine();
    off.enable('user', false);
    assert.strictEqual(off.cli('--redundant', '--installed', inventory(off), '--stacks', '').out, '', 'alfred-mods false');
    const notInstalled = machine();
    notInstalled.enable('user');
    const empty = path.join(notInstalled.project, 'installed.json');
    fs.writeFileSync(empty, JSON.stringify({ plugins: [] }));
    assert.strictEqual(notInstalled.cli('--redundant', '--installed', empty, '--stacks', '').out, '', 'claude-hud absent: nothing to remove');
});

test('--missing: a missing claude-hud is not offered where alfred-mods is enabled', () =>
{
    const inv = (m: ReturnType<typeof machine>) => { const file = path.join(m.project, 'installed.json'); fs.writeFileSync(file, JSON.stringify({ plugins: [] })); return file; };
    const plain = machine();
    assert.match(plain.cli('--missing', '--installed', inv(plain), '--stacks', '').out, /missing: plugin claude-hud/);
    const withMods = machine();
    withMods.enable('local');
    assert.doesNotMatch(withMods.cli('--missing', '--installed', inv(withMods), '--stacks', '').out, /claude-hud/);
});

// The update step is a reader (update-command rule): an install of the last release that holds claude-hud keeps it
// through `update`, and validate's reconcile then lists it as redundant where alfred-mods is enabled.
test('update over an install that has claude-hud and alfred-mods enabled: claude-hud stays, validate lists it as redundant', POSIX_ONLY, () =>
{
    const rows = JSON.stringify([
        { id: 'alfred-code@envoydev', version: '3.22.0', scope: 'user', enabled: true },
        { id: 'claude-hud@claude-hud', version: '0.15.1', scope: 'user', enabled: true },
    ]);
    const project = ['--scope', 'project', '--installed-only'];
    const { calls, outs, result } = seedRun<{ redundant: string }>(['install', 'update', 'update'], 'skill markdown-style\nrule markdown-docs\nplugin claude-hud\n', {
        plugins: rows,
        args: [['--scope', 'project'], project, [...project, '--print-plan', '--plan-out', 'plan.json']],
        prepare: (_repo, work) => { fs.mkdirSync(path.join(work, 'acct'), { recursive: true }); fs.writeFileSync(path.join(work, 'acct', 'settings.json'), JSON.stringify({ enabledPlugins: { 'alfred-mods@envoydev': true } })); },
        inspect: (repo) =>
        {
            const work = path.dirname(repo);
            const r = spawnSync(process.execPath, [CLI, '--graph', GRAPH, '--recs', RECS, '--redundant', '--installed', path.join(repo, 'plan.json'), '--stacks', ''],
                { encoding: 'utf8', cwd: repo, env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), CLAUDE_PROJECT_DIR: repo } });
            return { redundant: r.stdout };
        },
    });
    assert.ok(!calls.some((call) => /^plugin (uninstall|disable|remove) .*claude-hud/.test(call)), `the update removed claude-hud:\n${calls.join('\n')}`);
    assert.ok(calls.some((call) => /^plugin update claude-hud@claude-hud /.test(call)), `the update left claude-hud as it was:\n${calls.join('\n')}`);
    assert.match(outAt(outs, 2), /claude-hud/, 'the read-back lists claude-hud as installed');
    assert.strictEqual(result.redundant, 'redundant: plugin claude-hud - alfred-mods is enabled and its band shows the same (context, usage, tools, agents)\n');
});
