// S85-4 (audit 2026-12-04): capture-awareness' plugin reader and capture-preferences' read one table of settings files -
// the account file, the project's two, the managed file and its managed-settings.d drop-ins - so a plugin turned off only by
// a drop-in reads off in both. A copied skill cannot import across skills, so each carries its own reader; this test holds
// them to the same verdicts. Every case passes a temp managed file: the default is the machine's real one (preflight G16).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { settingsPluginState, settingsPlugins } from '../stack/skills/capture-awareness/scripts/awareness-routing.mts';
import { crossCheckPlugins } from '../stack/skills/capture-awareness/scripts/awareness-listings.mts';
import { enabledPlugins } from '../stack/skills/capture-preferences/scripts/tools-registrations.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-readers-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const put = (file: string, enabledPluginsMap: Record<string, boolean>): void =>
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ enabledPlugins: enabledPluginsMap }));
};

// One synthetic table of settings files. Each plugin id is read as `<name>@<market>`, the key's `@` part dropped.
function table()
{
    const root = path.join(TMP, 'project');
    const account = path.join(TMP, 'account');
    const managedDir = path.join(TMP, 'managed');
    const managed = path.join(managedDir, 'managed-settings.json');
    put(path.join(account, 'settings.json'), { 'p-on@m': true });
    put(path.join(root, '.claude', 'settings.json'), { 'p-on@m': true, 'p-managed@m': true, 'p-both@m': true, 'p-dot@m': true });
    put(path.join(root, '.claude', 'settings.local.json'), { 'p-on@m': true, 'p-local@m': true });
    put(managed, { 'p-on@m': true, 'p-managed@m': false, 'p-both@m': true });
    put(path.join(managedDir, 'managed-settings.d', '10-a.json'), { 'p-drop@m': false });
    put(path.join(managedDir, 'managed-settings.d', '20-b.json'), { 'p-drop@m': true });
    put(path.join(managedDir, 'managed-settings.d', '.hidden.json'), { 'p-dot@m': false });
    return { root, managed, env: { CLAUDE_CONFIG_DIR: account } as NodeJS.ProcessEnv };
}

test('S85-4: the awareness and preferences plugin readers agree on one table of settings files', () =>
{
    const { root, managed, env } = table();
    const aware = [...settingsPluginState(root, env, managed)].map(([id, s]) => [id, s.on]).sort();
    const prefs = [...enabledPlugins(root, env, managed)].sort();
    assert.deepEqual(aware, prefs, 'the same verdict per plugin');
    const on = new Map(aware as [string, boolean][]);
    assert.equal(on.get('p-managed'), false, 'a plugin the managed file turns off reads off');
    assert.equal(on.get('p-drop'), true, 'the later drop-in wins');
    assert.equal(on.get('p-dot'), true, 'a dot-named drop-in is skipped');
    assert.equal(on.get('p-on'), true);
});

test('final fix wave M3: a settings file a PowerShell 5.1 wrote with a BOM reads the same in both readers', () =>
{
    const { root, managed, env } = table();
    fs.writeFileSync(managed, `\uFEFF${JSON.stringify({ enabledPlugins: { 'p-bom@m': true, 'p-managed@m': false } })}`);
    const aware = settingsPluginState(root, env, managed);
    assert.equal(aware.get('p-bom')?.on, true, 'a plugin only the BOM file names');
    assert.equal(aware.get('p-managed')?.on, false, 'and its off value wins');
    assert.deepEqual([...aware].map(([id, s]) => [id, s.on]).sort(), [...enabledPlugins(root, env, managed)].sort(), 'the preferences reader agrees');
});

test('S85-4: a managed row never drops a plugin the project names - own stays, the managed value and file win', () =>
{
    const { root, managed, env } = table();
    const state = settingsPluginState(root, env, managed);
    assert.deepEqual(state.get('p-both'), { on: true, file: 'managed-settings.json', own: true });
    assert.deepEqual(state.get('p-managed'), { on: false, file: 'managed-settings.json', own: true });
    assert.deepEqual(state.get('p-drop'), { on: true, file: 'managed-settings.d/20-b.json', own: false });
    const own = settingsPlugins(root, env, managed);
    assert.equal(own.get('p-both'), true);
    assert.equal(own.get('p-managed'), false);
    assert.equal(own.has('p-drop'), false, 'a plugin only the managed files name is not the project\'s own');
    const { flags } = crossCheckPlugins([], state);
    const both = flags.find((f) => f.startsWith('p-both:'));
    assert.ok(both && both.includes('managed-settings.json enables it') && !both.includes('.claude/managed-settings'), `p-both flag names the managed file bare: ${both}`);
    assert.ok(flags.every((f) => !f.includes('.claude/managed-settings')), 'no flag prints a managed label under .claude/');
    assert.ok(flags.some((f) => f.startsWith('p-local:') && f.includes('.claude/settings.local.json')), 'a project label keeps its .claude/ prefix');
});
