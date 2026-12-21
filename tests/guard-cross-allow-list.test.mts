// guard-cross-allow-list.test.mts - the folders the user lists as open past the workspace (stack/hooks/guard-cross-project-write-allow.mts): the env
// list and the AllowWriteOutside key, merged. This is the unit section; the guard's own branches are tested beside it.
// HOME, USERPROFILE and CLAUDE_CONFIG_DIR point into the temp tree before the first dynamic import, since HOME is read at import.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { realLong } from '../scripts/test-paths.mts';

const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'allowlist-')));
const HOME = path.join(TMP, 'home');
const CONFIG = path.join(TMP, 'cfg');
const PLUGIN_ROOT = path.join(TMP, 'plug');
const PROJECT = path.join(HOME, 'work', 'proj');
const SAVED = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
for (const dir of [PROJECT, CONFIG, PLUGIN_ROOT]) fs.mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME, USERPROFILE: HOME, CLAUDE_CONFIG_DIR: CONFIG });
const { userAllowances } = await import('../stack/hooks/guard-cross-project-write-allow.mts');
const { realish, inside } = await import('../stack/hooks/guard-cross-project-write-roots.mts');
const { expandTilde } = await import('../stack/hooks/guard-cross-project-write-helpers.mts');
const { guardCrossProjectWriteState: state } = await import('../stack/hooks/guard-cross-project-write-state.mts');
const layout = await import('../stack/hooks/layout.mts');

const saved = { ...state };
test.before(() =>
{
    Object.assign(state, { ROOT: PROJECT, realishSeen: new Map(), realExisting: new Map(), linkHere: new Map(), resolveOn: null, nativePath: (p: unknown) => String(p),
        PLUGIN_TREES: [path.join(HOME, '.claude', 'plugins'), path.join(CONFIG, 'plugins')], PLUGIN_ROOT });
});
test.after(() =>
{
    Object.assign(state, saved);
    for (const [key, value] of Object.entries(SAVED)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    fs.rmSync(TMP, { recursive: true, force: true });
});

const ext = (name: string): string => path.join(TMP, 'ext', name);
const real = (name: string): string => realish(ext(name));
const file = (...entries: string[]) => ({ entries, file: path.join(TMP, 'variables.json') });
const untracked = (): 'untracked' => 'untracked';

test('env and key merge in order', () =>
{
    const got = userAllowances([ext('a'), ext('b')].join(path.delimiter), file(ext('c')), untracked);
    assert.deepStrictEqual(got.opened, [real('a'), real('b'), real('c')]);
    assert.strictEqual(got.ignored, null);
    assert.deepStrictEqual(got.refused, []);
});

test('a tracked, unknown or no-repository file opens only the env list', () =>
{
    for (const verdict of ['tracked', 'unknown', 'norepo'] as const)
    {
        const got = userAllowances([ext('a'), ext('b')].join(path.delimiter), file(ext('c')), () => verdict);
        assert.deepStrictEqual(got.opened, [real('a'), real('b')], verdict);
        assert.strictEqual(got.ignored, verdict);
    }
    let asked = 0;
    const none = userAllowances(ext('a'), { entries: [], file: path.join(TMP, 'variables.json') }, () => { asked++; return 'untracked'; });
    assert.strictEqual(asked, 0, 'no entry, no git question');
    assert.strictEqual(none.ignored, null);
    userAllowances(ext('a'), { entries: [ext('c')], file: null }, () => { asked++; return 'untracked'; });
    assert.strictEqual(asked, 0, 'no file, no git question');
});

test('duplicates and a trailing separator merge into one entry', () =>
{
    const got = userAllowances(ext('a'), file(ext('a') + path.sep, ext('a')), untracked);
    assert.deepStrictEqual(got.opened, [real('a')]);
});

test('each key refusal is named', () =>
{
    const cases: Array<[string, string]> = [
        [path.parse(TMP).root, layout.ALLOW_REFUSED_ROOT],
        [HOME, layout.ALLOW_REFUSED_HOME],
        ['~/.claude', layout.ALLOW_REFUSED_ACCOUNT],
        [CONFIG, layout.ALLOW_REFUSED_ACCOUNT],
        ['~/.claude-x', layout.ALLOW_REFUSED_ACCOUNT],
        ['~/.claude/plugins/cache', layout.ALLOW_REFUSED_PLUGINS],
        ['~/.claude-x/plugins', layout.ALLOW_REFUSED_PLUGINS],
        [path.join(PLUGIN_ROOT, 'stack', 'hooks'), layout.ALLOW_REFUSED_PLUGINS],
        [path.dirname(PROJECT), layout.ALLOW_REFUSED_PROJECT],
        [PROJECT, layout.ALLOW_REFUSED_PROJECT],
    ];
    const got = userAllowances(undefined, file(...cases.map(([entry]) => entry)), untracked);
    assert.deepStrictEqual(got.opened, []);
    assert.deepStrictEqual(got.refused, cases.map(([entry, why]) => ({ entry, why })));
});

test('an entry inside an account folder, outside plugins, stands', () =>
{
    const projects = path.join(HOME, '.claude', 'projects', 'p');
    assert.deepStrictEqual(userAllowances(undefined, file(projects), untracked).opened, [realish(projects)]);
});

test('the plugin tree opens only through the env list', () =>
{
    const cache = '~/.claude/plugins/cache';
    const viaEnv = userAllowances(cache, file(), untracked);
    assert.deepStrictEqual(viaEnv.opened, [realish(expandTilde(cache))], 'the env list, as today');
    const viaKey = userAllowances(undefined, file(cache), untracked);
    assert.deepStrictEqual(viaKey.opened, []);
    assert.deepStrictEqual(viaKey.refused, [{ entry: cache, why: layout.ALLOW_REFUSED_PLUGINS }]);
});

test('the env list keeps today\'s handling', () =>
{
    const value = [HOME, path.dirname(PROJECT), 'lib', ' ', ext('a')].join(path.delimiter);
    const today = value.split(path.delimiter).map((s) => s.trim()).filter(Boolean).map(expandTilde).map(realish).filter((d) => !inside(PROJECT, d));
    const got = userAllowances(value, file(), untracked);
    assert.deepStrictEqual(got.opened, today);
    assert.ok(got.opened.includes(realish('lib')) && got.opened.includes(real('a')), got.opened.join(' | '));
    assert.ok(!got.opened.includes(realish(HOME)), 'the home folder holds the project, so it is dropped');
    assert.deepStrictEqual(got.refused, []);
});

test('a relative entry and an entry in the other form are refused', { skip: process.platform === 'win32' && 'a drive letter is this host\'s own form' }, () =>
{
    const got = userAllowances(undefined, file('lib', 'C:\\data\\lib', ext('ok')), untracked);
    assert.deepStrictEqual(got.opened, [real('ok')]);
    assert.deepStrictEqual(got.refused, [{ entry: 'lib', why: 'a relative path' }, { entry: 'C:\\data\\lib', why: layout.ALLOW_REFUSED_FORM }]);
});

test('a throw in the git check opens nothing from the key and keeps the env list', () =>
{
    const got = userAllowances(ext('a'), file(ext('c')), () => { throw new Error('boom'); });
    assert.deepStrictEqual(got.opened, [real('a')]);
    assert.strictEqual(got.ignored, 'unknown');
});

test('an inactive account folder that is a link is refused by its real path, plugins included', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () =>
{
    const elsewhere = path.join(TMP, 'elsewhere', 'work');
    fs.mkdirSync(path.join(elsewhere, 'plugins', 'cache'), { recursive: true });
    fs.mkdirSync(path.join(elsewhere, 'projects', 'p'), { recursive: true });
    fs.symlinkSync(elsewhere, path.join(HOME, '.claude-linked'));
    const got = userAllowances(undefined, file(elsewhere, path.join(elsewhere, 'plugins', 'cache'), path.join(elsewhere, 'projects', 'p'), path.dirname(elsewhere)), untracked);
    assert.deepStrictEqual(got.refused, [
        { entry: elsewhere, why: layout.ALLOW_REFUSED_ACCOUNT },
        { entry: path.join(elsewhere, 'plugins', 'cache'), why: layout.ALLOW_REFUSED_PLUGINS },
        { entry: path.dirname(elsewhere), why: layout.ALLOW_REFUSED_ACCOUNT },
    ]);
    assert.deepStrictEqual(got.opened, [realish(path.join(elsewhere, 'projects', 'p'))], 'elsewhere inside the account folder stands, as for ~/.claude/projects');
});

test('a home folder that cannot be listed keeps the other refusals', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () =>
{
    const elsewhere = path.join(TMP, 'elsewhere', 'work');
    const readdir = fs.readdirSync;
    fs.readdirSync = ((...args: Parameters<typeof fs.readdirSync>) => { if (String(args[0]) === HOME) throw new Error('no listing'); return readdir(...args); }) as typeof fs.readdirSync;
    try
    {
        const got = userAllowances(undefined, file('~/.claude', path.join(elsewhere, 'plugins', 'cache'), ext('ok')), untracked);
        assert.deepStrictEqual(got.refused, [{ entry: '~/.claude', why: layout.ALLOW_REFUSED_ACCOUNT }], 'today\'s set: the literal spellings still refuse');
        assert.deepStrictEqual(got.opened, [realish(path.join(elsewhere, 'plugins', 'cache')), real('ok')], 'the linked folder is the only gap, as before');
        assert.strictEqual(got.ignored, null);
    }
    finally { fs.readdirSync = readdir; }
});
