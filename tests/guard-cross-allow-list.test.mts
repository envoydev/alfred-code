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
const { envAllow, ownAllowOf, refusalContext, trustOf, userAllowances } = await import('../stack/hooks/guard-cross-project-write-allow.mts');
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

test('a variables-trust.mts that fails to load, or to answer, is trust unknown', () =>
{
    const broken = (): never => { throw new Error('the module did not load'); };
    assert.strictEqual(trustOf(path.join(TMP, 'variables.json'), broken), 'unknown', 'a load that throws');
    assert.strictEqual(trustOf(path.join(TMP, 'variables.json'), () => ({ variablesTrust: broken })), 'unknown', 'an answer that throws');
    assert.strictEqual(trustOf(path.join(TMP, 'variables.json'), () => ({ variablesTrust: () => 'untracked' as const })), 'untracked', 'a verdict the module gives passes through');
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

test('a home folder that cannot be listed opens nothing from the key (whole-branch review M1: the linked-account refusals cannot be judged)', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () =>
{
    const elsewhere = path.join(TMP, 'elsewhere', 'work');
    const readdir = fs.readdirSync;
    fs.readdirSync = ((...args: Parameters<typeof fs.readdirSync>) => { if (String(args[0]) === HOME) throw new Error('no listing'); return readdir(...args); }) as typeof fs.readdirSync;
    try
    {
        const got = userAllowances(ext('env'), file('~/.claude', path.join(elsewhere, 'plugins', 'cache'), ext('ok')), untracked);
        assert.deepStrictEqual(got.opened, [real('env')], 'the env list stands, the key opens nothing');
        assert.strictEqual(got.ignored, 'unknown');
    }
    finally { fs.readdirSync = readdir; }
});

test('a link to a file in the home folder named like an account folder is no account folder', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () =>
{
    const holder = path.join(TMP, 'filelink');
    fs.mkdirSync(holder, { recursive: true });
    const target = path.join(holder, 'notes.txt');
    fs.writeFileSync(target, 'x\n');
    fs.symlinkSync(target, path.join(HOME, '.claude-filelink'));
    try
    {
        const got = userAllowances(undefined, file(holder), untracked);
        assert.deepStrictEqual(got.refused, [], 'the folder that holds the linked file is not a folder that holds an account folder');
        assert.deepStrictEqual(got.opened, [realish(holder)]);
    }
    finally { fs.rmSync(path.join(HOME, '.claude-filelink'), { force: true }); }
});

test('a linked account folder\'s plugins path is judged by its real path', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () =>
{
    const store = path.join(TMP, 'pluginstore');
    fs.mkdirSync(path.join(store, 'cache'), { recursive: true });
    fs.mkdirSync(path.join(HOME, '.claude-pl'), { recursive: true });
    fs.symlinkSync(store, path.join(HOME, '.claude-pl', 'plugins'));
    const cache = path.join(store, 'cache');
    try
    {
        const got = userAllowances(undefined, file(cache), untracked);
        assert.deepStrictEqual(got.refused, [{ entry: cache, why: layout.ALLOW_REFUSED_PLUGINS }]);
        assert.deepStrictEqual(got.opened, []);
    }
    finally { fs.rmSync(path.join(HOME, '.claude-pl'), { recursive: true, force: true }); }
});

// A Map whose first read of one key throws, to make one realish call fail and no other.
class ThrowOnce extends Map<string, string>
{
    #armed = true;
    readonly #key: string;
    constructor(key: string) { super(); this.#key = key; }
    override get(key: string): string | undefined
    {
        if (this.#armed && key === this.#key) { this.#armed = false; throw new Error('one failed read'); }
        return super.get(key);
    }
}
const readsNothing = () => ({ entries: [] as string[], file: null });

test('envAllow is today\'s env steps alone', () =>
{
    assert.deepStrictEqual(envAllow(undefined), []);
    assert.deepStrictEqual(envAllow(` ${ext('a')}${path.delimiter}${path.delimiter}~/x `), [real('a'), realish(expandTilde('~/x'))]);
});

test('the key opens nothing when the merge throws', () =>
{
    const boom = () => { throw new Error('x'); };
    assert.deepStrictEqual(ownAllowOf(ext('a'), () => ({ entries: [ext('c')], file: 'f' }), boom), [real('a')]);
    assert.deepStrictEqual(ownAllowOf(ext('a'), boom), [real('a')], 'the file read throws');
    const trees = state.PLUGIN_TREES;
    Object.assign(state, { PLUGIN_TREES: undefined });
    try { assert.deepStrictEqual(ownAllowOf(ext('a'), () => ({ entries: [ext('c')], file: 'f' }), (e, f) => userAllowances(e, f, untracked)), [real('a')], 'the old order\'s state, on the path that builds the refusal context'); }
    finally { Object.assign(state, { PLUGIN_TREES: trees }); }
});

test('a throw in the env steps or in the containment filter opens nothing from the key and keeps the env list', () =>
{
    const links = state.linkHere;
    try
    {
        state.linkHere = new ThrowOnce(ext('a')) as typeof state.linkHere;
        assert.deepStrictEqual(ownAllowOf(ext('a'), () => ({ entries: [ext('c')], file: 'f' }), (e, f) => userAllowances(e, f, untracked)), [real('a')], 'the env steps throw once');
        state.linkHere = new ThrowOnce(PROJECT) as typeof state.linkHere;
        const got = ownAllowOf(ext('a'), () => ({ entries: [ext('c')], file: 'f' }), (e, f) => userAllowances(e, f, untracked));
        assert.deepStrictEqual(got, [real('a')], 'the containment filter throws once');
    }
    finally { state.linkHere = links; }
    assert.deepStrictEqual(ownAllowOf(undefined, readsNothing, (e, f) => userAllowances(e, f, untracked)), []);
});

// I2 of the whole-branch review: the data volume's firmlink gives every path a second spelling on macOS, and realpath keeps the one it is given.
const DATA_ALIAS = '/System/Volumes/Data';
test('on macOS the data-volume spelling of a refused folder is refused, and the folder stands by one spelling (whole-branch review I2)', { skip: process.platform !== 'darwin' && 'the firmlink is macOS\'s' }, () =>
{
    const cache = DATA_ALIAS + path.join(HOME, '.claude', 'plugins', 'cache');
    const viaKey = userAllowances(undefined, file(cache), untracked);
    assert.deepStrictEqual(viaKey.opened, []);
    assert.deepStrictEqual(viaKey.refused, [{ entry: cache, why: layout.ALLOW_REFUSED_PLUGINS }]);
    assert.deepStrictEqual(userAllowances(undefined, file(DATA_ALIAS), untracked).refused, [{ entry: DATA_ALIAS, why: layout.ALLOW_REFUSED_ROOT }], 'the alias itself is the root');
    assert.deepStrictEqual(userAllowances(undefined, file(DATA_ALIAS + HOME), untracked).refused, [{ entry: DATA_ALIAS + HOME, why: layout.ALLOW_REFUSED_HOME }], 'the home folder');
    fs.mkdirSync(ext('alias'), { recursive: true });
    assert.deepStrictEqual(userAllowances(undefined, file(DATA_ALIAS + ext('alias')), untracked).opened, [real('alias')], 'an aliased folder stands as the plain one');
    assert.ok(inside(DATA_ALIAS + path.join(ext('alias'), 'a.txt'), real('alias')), 'a target spelled by the alias is inside the plain folder');
});

// I3 of the whole-branch review: a listed folder that did not exist can be made a link to another folder, and the entry then resolves there.
test('a listed folder that becomes a link opens nothing (whole-branch review I3)', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () =>
{
    const entry = ext('later');
    const other = ext('other-folder');
    fs.mkdirSync(other, { recursive: true });
    const fresh = (): void => { state.realishSeen = new Map(); state.realExisting = new Map(); };
    fresh();
    assert.deepStrictEqual(userAllowances(undefined, file(entry), untracked).opened, [realish(entry)], 'the folder is not made yet: the entry stands');
    fs.symlinkSync(other, entry);
    fresh();
    const got = userAllowances(undefined, file(entry), untracked);
    assert.deepStrictEqual(got.opened, [], 'the entry now leads to another folder');
    assert.strictEqual(got.refused.length, 1);
    assert.match(got.refused[0]!.why, /link/);
    fs.rmSync(entry);
    fs.mkdirSync(entry);
    fresh();
    assert.deepStrictEqual(userAllowances(undefined, file(entry), untracked).opened, [realish(entry)], 'a real folder there stands again');
});

// I3 variant of the re-review: a link to a path that does not exist yet has no real path, and `echo x > <entry>` creates its target.
const LINKS_NEED_RIGHTS = process.platform === 'win32' && 'links need rights on Windows';
const fresh = (): void => { state.realishSeen = new Map(); state.realExisting = new Map(); };
const viaKey = (entry: string) => { fresh(); return userAllowances(undefined, file(entry), untracked); };
test('a dangling link at the entry, or above it, opens nothing (re-review I3 variant)', { skip: LINKS_NEED_RIGHTS }, () =>
{
    const out = ext('out');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const profile = path.join(HOME, '.zshenv');
    assert.ok(!fs.existsSync(profile), 'the target is not made yet');
    fs.symlinkSync(profile, out);
    const got = viaKey(out);
    assert.deepStrictEqual(got.opened, []);
    assert.match(got.refused[0]!.why, /link/);
    const behind = ext('dangling-dir');
    fs.symlinkSync(path.join(TMP, 'nowhere'), behind);
    assert.deepStrictEqual(viaKey(path.join(behind, 'sub')).opened, [], 'a link above the entry');
    const absent = ext(path.join('not-made', 'sub'));
    assert.deepStrictEqual(viaKey(absent).opened, [realish(absent)], 'an entry that is not there, with no link above it, stands');
});
test('an entry lstat cannot read opens nothing (re-review I3 variant)', { skip: process.platform === 'win32' && 'Windows reports a name that long as not there' }, () =>
{
    const got = viaKey(ext(path.join('x'.repeat(300), 'sub')));
    assert.deepStrictEqual(got.opened, []);
    assert.strictEqual(got.refused.length, 1);
});

// N5 of the re-review: another case or Unicode form is the same folder on macOS and Windows, not a link.
const FOLDS = (process.platform !== 'darwin' && process.platform !== 'win32') && 'names are compared byte for byte here';
test('an entry in another case opens the folder on disk (re-review N5)', { skip: FOLDS }, () =>
{
    fs.mkdirSync(ext('cased'), { recursive: true });
    const got = viaKey(ext('CASED'));
    assert.deepStrictEqual(got.refused, []);
    assert.deepStrictEqual(got.opened, [real('cased')], 'the real spelling is what opens');
});
test('a composed accent opens the decomposed folder (re-review N5)', { skip: process.platform !== 'darwin' && 'only APFS takes both forms' }, () =>
{
    fs.mkdirSync(ext('cafe\u0301'), { recursive: true });
    const got = viaKey(ext('caf\u00e9'));
    assert.deepStrictEqual(got.refused, []);
    assert.strictEqual(got.opened.length, 1);
    assert.strictEqual(got.opened[0]!.normalize('NFC'), real('cafe\u0301').normalize('NFC'));
});
test('a link in another case still opens nothing (re-review N5)', { skip: LINKS_NEED_RIGHTS }, () =>
{
    fs.mkdirSync(ext('n5-target'), { recursive: true });
    fs.symlinkSync(ext('n5-target'), ext('n5-link'));
    assert.deepStrictEqual(viaKey(ext(process.platform === 'linux' ? 'n5-link' : 'N5-LINK')).opened, []);
});
test('another case does not weaken the refusal list (re-review N5)', { skip: FOLDS }, () =>
{
    fs.mkdirSync(path.join(HOME, '.claude', 'plugins'), { recursive: true });
    const upper = (p: string): string => path.join(TMP, path.relative(TMP, p).toUpperCase());
    for (const [entry, why] of [[HOME, layout.ALLOW_REFUSED_HOME], [path.join(HOME, 'work'), layout.ALLOW_REFUSED_PROJECT],
        [path.join(HOME, '.claude'), layout.ALLOW_REFUSED_ACCOUNT], [path.join(HOME, '.claude', 'plugins'), layout.ALLOW_REFUSED_PLUGINS]] as const)
    {
        assert.deepStrictEqual(viaKey(upper(entry)).refused.map((r) => r.why), [why], entry);
    }
});

// M1 of the whole-branch review: a home folder that cannot be listed gave no linked-account refusals, and the key's entries were then judged without them.
test('a home folder that cannot be listed opens nothing from the key, and the env list stands (whole-branch review M1)', () =>
{
    assert.throws(() => refusalContext(() => { throw new Error('EACCES'); }), /EACCES/, 'the listing seam');
    assert.doesNotThrow(() => refusalContext(), 'a listing that works');
});
test('a home folder that is unreadable ignores the key through userAllowances', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'chmod does not stop this user' }, () =>
{
    fs.mkdirSync(HOME, { recursive: true });
    fs.chmodSync(HOME, 0o000);
    try
    {
        const got = userAllowances(ext('a'), file(ext('c')), untracked);
        assert.deepStrictEqual(got.opened, [real('a')], 'the env list stands');
        assert.strictEqual(got.ignored, 'unknown', 'the key opens nothing');
    }
    finally { fs.chmodSync(HOME, 0o755); }
});
