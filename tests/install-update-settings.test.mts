// What `/alfred-code:update` (update --installed-only, NO --selection) does to a project's settings files, end to end:
// a hook the user switched off by hand while its copy stayed on disk (F1), and the `{}` an update from an older
// release left in .claude/settings.json (F2). Every case reads the files the run left.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as rt from '../scripts/install/runtime.mts';
import { seedRun, POSIX_ONLY, updateInstalled, plantSharedInstall } from '../scripts/seed-sandbox.mts';

const require = createRequire(import.meta.url);

// A settings file: the keys this file reads.
interface SettingsFile { env?: Record<string, string>; hooks?: unknown; permissions?: { allow?: string[] }; [key: string]: unknown }
interface HookState { off: string[]; local: string; hooks: string[] }
interface HookRun extends HookState { wholeCopy: boolean; partCopy: boolean; wholeWired: boolean; partWired: boolean }
// install/settings.mts has inferred types that do not hold here (a default of `[]` reads as `never[]`): the members this file uses.
interface SettingsApi
{
    dropEmptySharedSettings(input: { file: string; tracked: () => boolean; log?: () => void; note?: (message: string) => void }): boolean;
    applyMcpDeny(input: { file: string; lift: string[] }): void;
    beginRun(): void;
}
type EnvMap = Record<string, string>;
interface SharedRun { out: string; shared: SettingsFile | null; exists: boolean; local: SettingsFile | null }

const SELECTION = 'agent aspnet-implementer\nrule markdown-docs\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
const COPY_ROUTE = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' };
const OFF_KEY = 'ALFRED_CODE_HOOKS_OFF';
const WHOLE_HOOK = 'guard-read-whole-file';
const PART_ENTRY = 'guard-ungated-commit:push';

const readJson = (file: string): SettingsFile | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as SettingsFile; } catch { return null; } };
const localFile = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
const sharedFile = (repo: string): string => path.join(repo, '.claude', 'settings.json');
const hookFile = (repo: string, name: string): string => path.join(repo, '.claude', 'hooks', `${name}.js`);
const offList = (repo: string): string[] => String((((readJson(localFile(repo)) || {}).env) || {})[OFF_KEY] || '').split(',').filter(Boolean);

// What the user does by hand: names a hook in the off-list of settings.local.json.
function switchOff(repo: string, ...entries: string[]): void
{
    const data = readJson(localFile(repo)) || {};
    const held = String((data.env || {})[OFF_KEY] || '').split(',').filter(Boolean);
    data.env = { ...(data.env || {}), [OFF_KEY]: [...held, ...entries].join(',') };
    fs.writeFileSync(localFile(repo), `${JSON.stringify(data, null, 2)}\n`);
}

// A copied hook the off-list names whole is read as off, and on every copy route the update drops it as `--drop 'hook <name>'`
// does: its copy goes, its wiring goes, and the off-list keeps the name as the user typed it (W5: the full copy route used to
// write the key empty). A part entry leaves its hook picked. Leaving the copy route
// prunes every copy, so only the off-list is asserted there.
const FULL_COPY_ROUTE = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
const wiresHook = (repo: string, name: string): boolean => JSON.stringify((readJson(localFile(repo)) || {}).hooks || {}).includes(`/.claude/hooks/${name}.js`);
const hooksFolder = (repo: string): string[] => fs.readdirSync(path.join(repo, '.claude', 'hooks')).sort();
const stateOf = (repo: string): HookState => ({ off: offList(repo).sort(), local: fs.readFileSync(localFile(repo), 'utf8'), hooks: hooksFolder(repo) });

const ROUTE_CASES: [string, EnvMap, EnvMap, boolean, boolean][] = [
    ['hooks-only copy route (the core stays)', COPY_ROUTE, COPY_ROUTE, true, true],
    ['full copy route', FULL_COPY_ROUTE, FULL_COPY_ROUTE, true, true],
    ['leaving the copy route', COPY_ROUTE, {}, false, true],
];
for (const [label, installEnv, updateEnv, copyRoute, listsWhole] of ROUTE_CASES)
{
    test(`update with no selection, ${label}: a copied hook the off-list names whole is dropped (copy and wiring go), the off-list as the route writes it - a part entry kept`, POSIX_ONLY, () =>
    {
        const { result } = seedRun<{ first: HookRun; again: HookState }>(['install'], SELECTION, { plugins: PLUGINS, env: installEnv, inspect: (repo) =>
        {
            assert.ok(fs.existsSync(hookFile(repo, WHOLE_HOOK)) && fs.existsSync(hookFile(repo, 'guard-ungated-commit')), 'the copy route copies every hook');
            switchOff(repo, WHOLE_HOOK, PART_ENTRY);
            updateInstalled(repo, { env: updateEnv });
            const first = { ...stateOf(repo), wholeCopy: fs.existsSync(hookFile(repo, WHOLE_HOOK)), partCopy: fs.existsSync(hookFile(repo, 'guard-ungated-commit')),
                wholeWired: wiresHook(repo, WHOLE_HOOK), partWired: wiresHook(repo, 'guard-ungated-commit') };
            updateInstalled(repo, { env: updateEnv });
            return { first, again: stateOf(repo) };
        } });
        const { first, again } = result;
        assert.ok(first.off.includes(PART_ENTRY), `the part entry stays in the off-list: ${first.off}`);
        assert.strictEqual(first.off.includes(WHOLE_HOOK), listsWhole, `the off-list keeps the whole hook the user typed: ${first.off}`);
        assert.strictEqual(first.wholeCopy, false, 'the copy of the hook the list names is gone');
        assert.strictEqual(first.wholeWired, false, 'and so is its wiring');
        if (copyRoute)
        {
            assert.strictEqual(first.partCopy, true, 'a part entry leaves its hook picked: its copy stays');
            assert.strictEqual(first.partWired, true, 'and wired');
        }
        assert.deepStrictEqual(again, { off: first.off, local: first.local, hooks: first.hooks }, 'a second update changes nothing');
    });
}

// W5: the user's hand-typed `ALFRED_CODE_HOOKS_OFF=docs-session` on the full copy route. The update drops the copy and the wiring
// (the hook is off) and keeps the value as typed - it used to write the key empty.
test('update with no selection, full copy route: a hand-typed ALFRED_CODE_HOOKS_OFF=docs-session is kept as typed, the hook stays dropped, a second update changes nothing', POSIX_ONLY, () =>
{
    const { result } = seedRun<{ typed: string[]; wired: boolean; copy: boolean; again: string[] }>(['install'], SELECTION, { plugins: PLUGINS, env: FULL_COPY_ROUTE, inspect: (repo) =>
    {
        const data = readJson(localFile(repo)) || {};
        data.env = { ...(data.env || {}), [OFF_KEY]: 'docs-session' };
        fs.writeFileSync(localFile(repo), `${JSON.stringify(data, null, 2)}\n`);
        updateInstalled(repo, { env: FULL_COPY_ROUTE });
        const typed = offList(repo);
        const wired = wiresHook(repo, 'docs-session');
        const copy = fs.existsSync(hookFile(repo, 'docs-session'));
        updateInstalled(repo, { env: FULL_COPY_ROUTE });
        return { typed, wired, copy, again: offList(repo) };
    } });
    assert.deepStrictEqual(result.typed, ['docs-session'], 'the value is as typed');
    assert.strictEqual(result.wired, false, 'the hook has no wiring');
    assert.strictEqual(result.copy, false, 'and no copy');
    assert.deepStrictEqual(result.again, ['docs-session'], 'a second update keeps it');
});

// F2: an update from an older release moves the stack's rows out of settings.json and leaves it holding `{}`.
function updateOverSharedInstall({ prepareAfterInstall = () => {}, track = false }: { prepareAfterInstall?: (repo: string) => void; track?: boolean } = {}): SharedRun
{
    return seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        plantSharedInstall(repo);
        prepareAfterInstall(repo);
        if (track) { rt.execCommand('git', ['add', '-f', '.claude/settings.json'], { cwd: repo }); }
        const out = updateInstalled(repo);
        return { out, shared: readJson(sharedFile(repo)), exists: fs.existsSync(sharedFile(repo)), local: readJson(localFile(repo)) };
    } }).result;
}

test('update over a settings.json install: the emptied settings.json is removed and the log says so', POSIX_ONLY, () =>
{
    const r = updateOverSharedInstall();
    assert.strictEqual(r.exists, false, '.claude/settings.json held nothing and is gone');
    assert.ok(r.out.includes('settings.json removed - it held nothing'), r.out);
    assert.ok(r.local && r.local.env, 'the rows moved to settings.local.json');
});

test('update over a settings.json install: a key of the user\'s own keeps settings.json', POSIX_ONLY, () =>
{
    const r = updateOverSharedInstall({ prepareAfterInstall: (repo) =>
    {
        const data = readJson(sharedFile(repo));
        fs.writeFileSync(sharedFile(repo), JSON.stringify({ ...data, permissions: { allow: ['Bash(ls)'] } }, null, 2));
    } });
    assert.deepStrictEqual(r.shared, { permissions: { allow: ['Bash(ls)'] } });
    assert.ok(!r.out.includes('settings.json removed'), r.out);
});

test('update with a git-tracked settings.json of {} the run did not change: it stays, and one line names it', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        fs.writeFileSync(sharedFile(repo), '{}\n');
        rt.execCommand('git', ['add', '-f', '.claude/settings.json'], { cwd: repo });
        const out = updateInstalled(repo);
        return { out, exists: fs.existsSync(sharedFile(repo)), text: fs.readFileSync(sharedFile(repo), 'utf8') };
    } });
    assert.strictEqual(result.exists, true);
    assert.strictEqual(result.text, '{}\n', 'the file is as the user committed it');
    assert.ok(/settings\.json: kept - it holds nothing, but git tracks it/.test(result.out), result.out);
});

test('update with an untracked settings.json of {} the run did not change: it is removed', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        fs.writeFileSync(sharedFile(repo), '{}\n');
        const out = updateInstalled(repo);
        return { out, exists: fs.existsSync(sharedFile(repo)) };
    } });
    assert.strictEqual(result.exists, false);
    assert.ok(result.out.includes('settings.json removed - it held nothing'), result.out);
});

test('update over an unparseable settings.json: it stays untouched', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        fs.writeFileSync(sharedFile(repo), '{ not json');
        const out = updateInstalled(repo);
        return { out, text: fs.existsSync(sharedFile(repo)) ? fs.readFileSync(sharedFile(repo), 'utf8') : null };
    } });
    assert.strictEqual(result.text, '{ not json');
});

// A settings.json this run cannot remove (a read-only folder) is named, never fatal: the installer is fail-soft.
test('dropEmptySharedSettings: a file that cannot be removed is named in a note and the run goes on', POSIX_ONLY, (t) =>
{
    if (process.getuid && process.getuid() === 0) { t.skip('root removes a file from a read-only folder'); return; }
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-shared-'));
    const file = path.join(folder, 'settings.json');
    fs.writeFileSync(file, '{}\n');
    fs.chmodSync(folder, 0o555);
    try
    {
        const notes: string[] = [];
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => false, log: () => {}, note: (m: string) => { notes.push(m); } }), false);
        assert.ok(fs.existsSync(file), 'the file stays');
        assert.ok(notes.length === 1 && notes[0]?.includes('settings.json'), notes.join('\n'));
    }
    finally { fs.chmodSync(folder, 0o755); fs.rmSync(folder, { recursive: true, force: true }); }
});

// WRITTEN is the run's own record: a second run in the same process (a test calling main twice) starts with none.
test('dropEmptySharedSettings: a write of an earlier run in the same process is not this run\'s change', () =>
{
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-shared-'));
    const file = path.join(folder, 'settings.json');
    try
    {
        fs.writeFileSync(file, JSON.stringify({ deniedMcpServers: [{ serverName: 'x' }] }));
        settings.applyMcpDeny({ file, lift: ['x'] });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {}, 'the run itself left the {}');
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => true }), true, 'a tracked {} this run wrote goes');
        settings.beginRun();
        fs.writeFileSync(file, '{}\n');
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => true }), false, 'a tracked {} the next run did not write stays');
        assert.ok(fs.existsSync(file));
    }
    finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
