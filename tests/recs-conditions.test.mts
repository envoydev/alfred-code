// recs-conditions: meta/recommendations.json `unless_enabled` leaves claude-hud out of the always-recommended plugins
// where alfred-mods is enabled in the user, project, local or managed settings (H3, option b).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { POSIX_ONLY, seedRun, outAt } from '../scripts/seed-sandbox.mts';
import { applyConditions, leftOutPlugins } from '../scripts/recs-conditions/apply.mts';
import { enabledKeysFor } from '../scripts/recs-conditions/effects.mts';
import * as layout from '../stack/hooks/layout.mts';
import { enabledPluginKeys, managedPlugins, registrySettings } from '../stack/hooks/session-status.mts';

const CLI = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
const RECS = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
const GRAPH = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
const CELL = 'not recommended - alfred-mods is enabled and its band shows the same (context, usage, tools, agents)';
const LINE = `claude-hud: ${CELL}`;
const REASON = 'its band shows the same (context, usage, tools, agents)';
const RECS_DATA = { always: { rules: ['a'], plugins: ['claude-hud'] }, unless_enabled: { 'claude-hud': ['alfred-mods'] }, unless_enabled_why: { 'claude-hud': REASON } };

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
    const call = (args: string[]) =>
    {
        const env = { ...process.env, CLAUDE_CONFIG_DIR: account, CLAUDE_PROJECT_DIR: project };
        // --managed-file: the managed tier is the fixture's file alone, whatever this machine's own managed settings hold.
        const r = spawnSync(process.execPath, [CLI, '--graph', GRAPH, '--managed-file', managed, ...args], { encoding: 'utf8', env, cwd: project });
        return { out: r.stdout, err: r.stderr, code: r.status };
    };
    return {
        project, account,
        enable: (scope: Scope, value: boolean | string = true, key = 'alfred-mods@some-market') => put(files[scope], { enabledPlugins: { [key]: value } }),
        raw: (scope: Scope, text: string) => put(files[scope], text),
        managed: (value: boolean) => put(managed, { enabledPlugins: { 'alfred-mods@m': value } }),
        keys: () => enabledKeysFor(project, { CLAUDE_CONFIG_DIR: account }, undefined, managed),
        cli: (...args: string[]) => call(['--recs', RECS, ...args]),
        cliWithoutRecs: (...args: string[]) => call(args),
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

test('leftOutPlugins: the why is the data\'s own reason, and a condition with none says only which plugin is enabled', () =>
{
    const bare = { always: { plugins: ['claude-hud', 'x'] }, unless_enabled: { 'claude-hud': ['alfred-mods'], x: ['y'] }, unless_enabled_why: { x: 'y does it', 'claude-hud': 7 } };
    const rows = leftOutPlugins(bare, ['alfred-mods@m', 'y@m']);
    assert.deepStrictEqual(rows.map((r) => [r.name, r.why, r.cell, r.line]), [
        ['claude-hud', 'alfred-mods is enabled', 'not recommended - alfred-mods is enabled', 'claude-hud: not recommended - alfred-mods is enabled'],
        ['x', 'y is enabled and y does it', 'not recommended - y is enabled and y does it', 'x: not recommended - y is enabled and y does it'],
    ]);
});

test('the shipped recommendations carry the claude-hud reason as data', () =>
{
    const recs = JSON.parse(fs.readFileSync(RECS, 'utf8')) as { unless_enabled_why?: Record<string, string> };
    assert.strictEqual(recs.unless_enabled_why?.['claude-hud'], REASON);
});

test('--managed-file: the managed tier is that file alone - it enables alfred-mods there, and a missing one enables nothing', () =>
{
    const on = machine();
    on.managed(true);
    assert.ok(on.keys().includes('alfred-mods@m'), 'the fixture file counts');
    const sel = path.join(on.project, 'sel.json');
    fs.writeFileSync(sel, '{}');
    assert.ok(on.cli('--table', 'plugins', '--selection', sel).out.includes(LINE), 'and the table leaves claude-hud out');
    const off = machine();
    assert.deepStrictEqual(off.keys(), [], 'no file, no key - this machine\'s own managed settings are not read');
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
        assert.match(row(r.out), /^\s*\d+ \| claude-hud\s+\| -\s+\|/, `${scope}: the row is there and unmarked`);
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

// Finding 1 of round 1: the workspace fit checks run from the root and name the child with --ignored-in. The child's own
// settings decide, never the root's.
test('--redundant --ignored-in: alfred-mods on in the root alone gives the child no row, and on in the child alone gives it one', () =>
{
    const m = machine();
    const child = path.join(m.project, 'child');
    fs.mkdirSync(path.join(child, '.claude'), { recursive: true });
    const inventory = path.join(m.project, 'installed.json');
    fs.writeFileSync(inventory, JSON.stringify({ plugins: ['claude-hud'] }));
    const check = () => m.cli('--redundant', '--ignored-in', child, '--installed', inventory, '--stacks', '').out;
    m.enable('local');
    assert.strictEqual(check(), '', 'alfred-mods only in the root settings.local.json: the child keeps claude-hud');
    assert.match(m.cli('--redundant', '--installed', inventory, '--stacks', '').out, /^redundant: plugin claude-hud/, 'the root itself still gets the row');
    fs.rmSync(path.join(m.project, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(child, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'alfred-mods@envoydev': true } }));
    assert.match(check(), /^redundant: plugin claude-hud - alfred-mods is enabled/, 'alfred-mods in the child alone: the row');
});

test('--project names the project whose settings decide, over the environment and the cwd', () =>
{
    const m = machine();
    const other = path.join(m.project, 'other');
    fs.mkdirSync(path.join(other, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(other, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'alfred-mods@x': true } }));
    const inventory = path.join(m.project, 'installed.json');
    fs.writeFileSync(inventory, JSON.stringify({ plugins: ['claude-hud'] }));
    assert.strictEqual(m.cli('--redundant', '--installed', inventory, '--stacks', '').out, '');
    assert.match(m.cli('--redundant', '--project', other, '--installed', inventory, '--stacks', '').out, /^redundant: plugin claude-hud/);
});

// Finding 2 of round 1: configure's DELTA table passes no --recs. The line still comes, from the snapshot's own data, and
// nothing else of the table changes.
test('--table plugins --installed with no --recs: the line and the row why where alfred-mods is enabled, the table otherwise as before', () =>
{
    const sel = (m: ReturnType<typeof machine>) => { const file = path.join(m.project, 'sel.json'); fs.writeFileSync(file, '{}'); return file; };
    const inv = (m: ReturnType<typeof machine>, plugins: string[]) => { const file = path.join(m.project, 'installed.json'); fs.writeFileSync(file, JSON.stringify({ plugins })); return file; };
    const delta = (m: ReturnType<typeof machine>, plugins: string[]) => m.cliWithoutRecs('--selection', sel(m), '--table', 'plugins', '--installed', inv(m, plugins)).out;
    const plain = machine();
    const before = delta(plain, ['claude-hud']);
    assert.ok(!before.includes('not recommended'), 'no alfred-mods, no line');
    const on = machine();
    on.enable('user');
    for (const plugins of [['claude-hud'], []])
    {
        const out = delta(on, plugins);
        assert.strictEqual(out.split('\n').filter((l) => l === LINE).length, 1, `the line, once (${plugins.length ? 'installed' : 'absent'})`);
        const row = out.split('\n').find((l) => (l.split('|')[1] ?? '').trim() === 'claude-hud') ?? '';
        assert.ok(row.includes(CELL), 'the row why column carries it');
        assert.ok(!row.includes(LINE), 'and does not name the plugin again');
    }
    const counts = (out: string) => out.split('\n').find((l) => l.startsWith('counts:'));
    const statusOf = (out: string) => (out.split('\n').find((l) => (l.split('|')[1] ?? '').trim() === 'claude-hud') ?? '').split('|')[2]?.trim();
    assert.strictEqual(counts(delta(on, ['claude-hud'])), counts(before), 'the counts line is as before');
    assert.strictEqual(statusOf(delta(on, ['claude-hud'])), statusOf(before), 'an installed row keeps its state');
});

// The managed sources (code.claude.com/docs/en/managed-settings, 'How Claude Code combines managed sources'): highest
// first, the first that holds any key wins alone, unless one sets managedSourcesBehavior 'merge'.
test('managedPlugins: the highest source with any key wins alone, and merge applies every source, the higher per key', () =>
{
    const remote = { enabledPlugins: { 'a@m': true } };
    const mdm = { enabledPlugins: { 'a@m': false, 'b@m': true } };
    const keyOnly = { permissions: { deny: [] } };
    assert.deepStrictEqual(managedPlugins([null, remote, mdm]), { 'a@m': true }, 'remote wins, mdm ignored');
    assert.deepStrictEqual(managedPlugins([keyOnly, mdm]), {}, 'a source with no enabledPlugins still wins');
    assert.deepStrictEqual(managedPlugins([{}, null, mdm]), { 'a@m': false, 'b@m': true }, 'an empty source delivers nothing');
    assert.deepStrictEqual(managedPlugins([{ ...remote, managedSourcesBehavior: 'merge' }, mdm]), { 'a@m': true, 'b@m': true }, 'merge');
    assert.deepStrictEqual(managedPlugins([null, null]), {});
});

test('registrySettings: the Settings value of a reg query listing, REG_SZ or REG_EXPAND_SZ; anything else is none', () =>
{
    const json = '{"enabledPlugins":{"alfred-mods@m":true}}';
    const listing = (type: string) => `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\ClaudeCode\r\n    Settings    ${type}    ${json}\r\n\r\n`;
    assert.deepStrictEqual(registrySettings(listing('REG_SZ')), { enabledPlugins: { 'alfred-mods@m': true } });
    assert.deepStrictEqual(registrySettings(listing('REG_EXPAND_SZ')), { enabledPlugins: { 'alfred-mods@m': true } });
    assert.strictEqual(registrySettings(listing('REG_DWORD')), null);
    assert.strictEqual(registrySettings('    Settings    REG_SZ    { not json'), null);
    assert.strictEqual(registrySettings(''), null);
});

test('enabledPluginKeys: the server-managed cache counts while under 24 hours old, and wins over the managed file', () =>
{
    const m = machine();
    const managed = path.join(m.account, '..', 'managed', 'managed-settings.json');
    fs.mkdirSync(path.dirname(managed), { recursive: true });
    fs.writeFileSync(managed, JSON.stringify({ enabledPlugins: { 'x@m': true } }));
    const cache = path.join(m.account, 'remote-settings.json');
    fs.mkdirSync(m.account, { recursive: true });
    fs.writeFileSync(cache, JSON.stringify({ enabledPlugins: { 'alfred-mods@m': true } }));
    const now = fs.statSync(cache).mtimeMs;
    const keysAt = (ms: number) => enabledPluginKeys(m.project, { CLAUDE_CONFIG_DIR: m.account }, { layout: { ...layout, managedSettingsFile: () => managed } as never, clock: () => ms });
    assert.deepStrictEqual(keysAt(now + 3600 * 1000), ['alfred-mods@m'], 'a fresh cache wins alone');
    assert.deepStrictEqual(keysAt(now + 25 * 3600 * 1000), ['x@m'], 'past 24 hours the file tier decides');
});

// review-h3 Minor 8: the left-out rows that are installed are redundant - a pure decision of recs-conditions.
test('redundantLeftOut names each left-out plugin that is installed, with its reason', async () =>
{
    const { redundantLeftOut } = await import('../scripts/recs-conditions/apply.mts');
    const rows = [{ name: 'claude-hud', by: 'alfred-mods', why: 'alfred-mods is enabled', cell: 'x', line: 'y' }];
    assert.deepEqual(redundantLeftOut(rows, ['claude-hud', 'other']), [{ category: 'plugin', name: 'claude-hud', ownedBy: 'alfred-mods', why: 'alfred-mods is enabled' }]);
    assert.deepEqual(redundantLeftOut(rows, ['other']), []);
    assert.deepEqual(redundantLeftOut(rows, undefined), []);
});

// Review of 3.23.1 (fix-loop round 1): the docs read the merge key only from the highest source that carries it or a
// policy key, a source of control keys alone is no policy source, the user-writable HKCU source never merges, and a
// registry value name matches in any case.
test('managedPlugins: merge comes from the highest deciding source, control keys alone decide no policy, HKCU never merges', () =>
{
    const a = { enabledPlugins: { 'a@m': true } };
    const b = { enabledPlugins: { 'b@m': true } };
    assert.deepStrictEqual(managedPlugins([a, { ...b, managedSourcesBehavior: 'merge' }]), { 'a@m': true }, 'a lower merge key decides nothing');
    assert.deepStrictEqual(managedPlugins([{ managedSourcesBehavior: 'first-wins' }, a]), { 'a@m': true }, 'a control-only source is skipped for policy');
    assert.deepStrictEqual(managedPlugins([{ managedSourcesBehavior: 'merge' }, a, b]), { 'a@m': true, 'b@m': true }, 'a control-only source still sets merge');
    assert.deepStrictEqual(managedPlugins([a], { ...b, managedSourcesBehavior: 'merge' }), { 'a@m': true }, 'HKCU neither merges nor decides beside a policy source');
    assert.deepStrictEqual(managedPlugins([{ ...a, managedSourcesBehavior: 'merge' }], b), { 'a@m': true }, 'a merge leaves HKCU out');
    assert.deepStrictEqual(managedPlugins([null, null], b), { 'b@m': true }, 'HKCU applies when it is the only source');
});

test('registrySettings: the value name matches in any case', () =>
{
    assert.deepStrictEqual(registrySettings('    settings    REG_SZ    {"enabledPlugins":{"x@m":true}}'), { enabledPlugins: { 'x@m': true } });
});
