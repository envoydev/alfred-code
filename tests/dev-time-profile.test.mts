// habits-dev-time's profile.js: which files hold the two experience settings, what `show` finds, and what `save` and `remove` write.
// Each case lays its folders out here, runs the script and reads the files it left. Synthetic text only.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { formatOf, stringifyLike } from '../stack/hooks/json-file.mts';
import { renderLike } from '../stack/skills/habits-dev-time/scripts/profile-json.mts';
import { realLong } from '../scripts/test-paths.mts';
import { putWorkspace } from './workspace-fixture.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-dev-time', 'scripts', 'profile.js');
const DEV = 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE';
const PROJECT = 'ALFRED_CODE_PROJECT_EXPERIENCE';
const POSIX = process.platform === 'win32' ? { skip: 'a POSIX file mode or link' } : {};
const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function folder(): string
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-time-')));
    made.push(dir);
    return dir;
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
// A machine's own ignore file may name the local settings file, and the script reads it: the script runs under an empty home.
const HOME = folder();
const EMPTY_HOME = { HOME, USERPROFILE: HOME, XDG_CONFIG_HOME: HOME };
// The repository's own ignore line for the local settings file; an empty text takes it out.
const ignoreLocal = (dir: string, line = '.claude/settings.local.json\n'): void =>
{
    fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), line);
};
// A stamped install in a repository of its own.
function install(dir: string): string
{
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    git(dir, 'init', '-q', '.');
    ignoreLocal(dir);
    return dir;
}
const localOf = (dir: string): string => path.join(dir, '.claude', 'settings.local.json');
const writeLocal = (dir: string, env: Record<string, unknown>): void => fs.writeFileSync(localOf(dir), `${JSON.stringify({ env }, null, 2)}\n`);
const envOf = (dir: string): Record<string, unknown> => (fs.existsSync(localOf(dir)) ? JSON.parse(fs.readFileSync(localOf(dir), 'utf8')).env ?? {} : {});
const team = (dir: string, values: Record<string, unknown>): void =>
{
    fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.alfred', 'variables.json'), JSON.stringify(values));
};
// A root with two joined children, `api` and `web`.
function workspace(): { root: string; api: string; web: string }
{
    const root = install(folder());
    const [api, web] = [install(path.join(root, 'api')), install(path.join(root, 'web'))];
    putWorkspace(root, { children: ['api', 'web'] });
    for (const child of [api, web]) putWorkspace(child, { parent: '..' });
    return { root, api, web };
}

interface Run { status: number | null; text: string }
function run(cwd: string, args: string[], input = '', env: NodeJS.ProcessEnv = {}): Run
{
    const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ALFRED_CODE_|CLAUDE_)/.test(name)));
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, input, encoding: 'utf8', env: { ...base, ...EMPTY_HOME, CLAUDE_CONFIG_DIR: path.join(cwd, 'acct'), ...env } });
    return { status: r.status, text: `${r.stdout}${r.stderr}`.trim() };
}
const shownBy = (cwd: string, env: NodeJS.ProcessEnv = {}): string[] => run(cwd, ['show', '--root', '.'], '', env).text.split('\n');
// The two values and the notes; the files behind them are `held`'s.
const show = (cwd: string, env: NodeJS.ProcessEnv = {}): string[] => shownBy(cwd, env).filter((line) => !line.startsWith('held: '));
const held = (cwd: string, env: NodeJS.ProcessEnv = {}): string[] => shownBy(cwd, env).filter((line) => line.startsWith('held: ')).map((line) => line.slice('held: '.length));
const remove = (cwd: string): Run => run(cwd, ['remove', '--root', '.']);
// The team's removal, as the setup walk calls it.
const VARIABLES = path.join(import.meta.dirname, '..', 'scripts', 'variables.js');
const teamRemove = (cwd: string, scope: string, ...keys: string[]): Run =>
{
    const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(cwd, 'acct'), HOME: path.join(cwd, 'home'), USERPROFILE: path.join(cwd, 'home') };
    const r = spawnSync(process.execPath, [VARIABLES, 'set', '--root', '.', '--scope', scope, ...keys.map((key) => `${key}=`)], { cwd, encoding: 'utf8', env });
    return { status: r.status, text: `${r.stdout}${r.stderr}`.trim() };
};
const teamOf = (dir: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(dir, '.alfred', 'variables.json'), 'utf8'));
const save = (cwd: string, values: Record<string, unknown>, env: NodeJS.ProcessEnv = {}): Run => run(cwd, ['save', '--root', '.', '--from', '-'], JSON.stringify(values), env);

test('a project with neither value reads as missing twice, and a save is what show reads next', () =>
{
    const p = install(folder());
    assert.deepStrictEqual(show(p), ['development: missing', 'project: missing']);
    const saved = save(p, { [DEV]: 'full-stack developer, 8 years', [PROJECT]: '5 years' });
    assert.deepStrictEqual([saved.status, saved.text], [0, 'development: saved in .claude/settings.local.json\nproject: saved in .claude/settings.local.json']);
    assert.deepStrictEqual(show(p), ['development: set (yours, .claude/settings.local.json) "full-stack developer, 8 years"', 'project: set (yours, .claude/settings.local.json) "5 years"']);
    assert.deepStrictEqual(envOf(p), { [DEV]: 'full-stack developer, 8 years', [PROJECT]: '5 years' });
});

test('quotes, a command substitution and Cyrillic text come back unchanged, from stdin and from a file', () =>
{
    const p = install(folder());
    const text = 'he said "5 years", $(touch owned) `id` \\ - розробник';
    assert.strictEqual(save(p, { [DEV]: text }).status, 0);
    assert.strictEqual(envOf(p)[DEV], text);
    assert.ok(show(p)[0]?.endsWith(JSON.stringify(text)));
    const file = path.join(p, 'experience.json');
    fs.writeFileSync(file, `\uFEFF${JSON.stringify({ [PROJECT]: text })}`);
    assert.strictEqual(run(p, ['save', '--root', '.', '--from', file]).status, 0);
    assert.strictEqual(envOf(p)[PROJECT], text);
    assert.ok(!fs.existsSync(path.join(p, 'owned')));
    const lines = install(folder());
    assert.strictEqual(run(lines, ['save', '--root', '.', '--from', '-'], `${DEV}=${text}\r\n${PROJECT}=a=b, {"c"}\n\n`).status, 0);
    assert.deepStrictEqual(envOf(lines), { [DEV]: text, [PROJECT]: 'a=b, {"c"}' }, 'as lines too, up to the end of each');
});

test('a value out of bounds, another key, an empty object and broken JSON are refused with nothing written', () =>
{
    const p = install(folder());
    for (const [values, why] of [[{ [DEV]: 'x'.repeat(201) }, /201 characters, over 200/], [{ [DEV]: 'a\nb' }, /line break or a control character/], [{ [DEV]: 'a\u0007' }, /control character/],
        [{ [DEV]: '  ' }, /holds no text/], [{ [DEV]: 8 }, /holds no text/], [{ [DEV]: 'ok', ALFRED_CODE_MEMORY: 'custom' }, /names another key/], [{}, /names no key/]] as const)
    {
        const r = save(p, values);
        assert.deepStrictEqual([r.status, fs.existsSync(localOf(p))], [1, false], r.text);
        assert.match(r.text, why);
    }
    assert.match(run(p, ['save', '--root', '.', '--from', '-'], '{ "a": ').text, /not valid JSON/);
    for (const [input, why] of [[`${DEV}=a\nb`, /a text is one line/], [`${DEV}=a\n${DEV}=b`, /names ALFRED_CODE_DEVELOPMENT_EXPERIENCE twice/], ['ALFRED_CODE_MEMORY=custom', /names another key/], [`${DEV}=`, /holds no text/], ['', /names no key/]] as const)
    {
        const r = run(p, ['save', '--root', '.', '--from', '-'], input);
        assert.deepStrictEqual([r.status, fs.existsSync(localOf(p))], [1, false], r.text);
        assert.match(r.text, why);
    }
    assert.match(run(p, ['save', '--root', '.', '--from', 'absent.json']).text, /the input file cannot be read/);
    assert.strictEqual(save(p, { [DEV]: 'x'.repeat(200) }).status, 0, 'the bound itself is taken');
    assert.strictEqual(save(p, { [DEV]: '\u{1F600}'.repeat(200) }).status, 0, 'a character is a code point');
});

test('a malformed file and an env that is no object are left byte for byte, and read as missing', () =>
{
    for (const text of ['{ "env": {', '[]', '{ "env": 3 }'])
    {
        const p = install(folder());
        fs.writeFileSync(localOf(p), text);
        const r = save(p, { [DEV]: 'a developer' });
        assert.deepStrictEqual([r.status, fs.readFileSync(localOf(p), 'utf8')], [1, text], r.text);
        assert.match(r.text, /nothing was saved/);
        assert.match(show(p).join('\n'), /development: missing\nproject: missing\nnote: \.claude\/settings\.local\.json was not read/);
    }
    const empty = install(folder());
    fs.writeFileSync(localOf(empty), '');
    assert.strictEqual(save(empty, { [DEV]: 'a developer' }).status, 0, 'an empty file is no settings yet');
});

test('a tracked file and a link take no write', POSIX, () =>
{
    const tracked = install(folder());
    writeLocal(tracked, { KEEP: '1' });
    git(tracked, 'add', '-f', '.claude/settings.local.json');
    assert.match(save(tracked, { [DEV]: 'a developer' }).text, /git tracks the file/);
    assert.deepStrictEqual(envOf(tracked), { KEEP: '1' });
    const linked = install(folder());
    const real = path.join(linked, 'elsewhere.json');
    fs.writeFileSync(real, '{}');
    fs.symlinkSync(real, localOf(linked));
    assert.match(save(linked, { [DEV]: 'a developer' }).text, /the file is a link/);
    assert.strictEqual(fs.readFileSync(real, 'utf8'), '{}');
});

const UNIGNORED = 'note: git does not ignore this file here';

test('a save says so where git does not ignore the file it wrote, and says nothing where it does or git cannot say', () =>
{
    const open = install(folder());
    ignoreLocal(open, '');
    assert.ok(save(open, { [DEV]: 'a developer', [PROJECT]: '5 years' }).text.split('\n').filter((line) => line === UNIGNORED).length === 1, 'once for one file');
    const ignored = install(folder());
    ignoreLocal(ignored, '');
    fs.writeFileSync(path.join(ignored, '.gitignore'), '.claude/settings.local.json\n');
    assert.ok(!save(ignored, { [DEV]: 'a developer' }).text.includes('git does not ignore'));
    const bare = folder();
    fs.mkdirSync(path.join(bare, '.claude'));
    fs.writeFileSync(path.join(bare, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    assert.ok(!save(bare, { [DEV]: 'a developer' }).text.includes('git does not ignore'), 'no repository');
});

test('remove takes the values out of a file git tracks, and says the history keeps the old text', () =>
{
    const p = install(folder());
    writeLocal(p, { [DEV]: 'a developer', KEEP: '1' });
    git(p, 'add', '-f', '.claude/settings.local.json');
    git(p, 'commit', '-qm', 'c');
    const done = remove(p);
    assert.strictEqual(done.status, 0, done.text);
    assert.match(done.text, /development: removed from \.claude\/settings\.local\.json/);
    assert.match(done.text, /note: git tracks this file, so the old text can still be in its history, and the file was laid out again/);
    assert.deepStrictEqual(envOf(p), { KEEP: '1' });
});

test('a read-only settings file is left as it is', POSIX, () =>
{
    const p = install(folder());
    writeLocal(p, { KEEP: '1' });
    fs.chmodSync(localOf(p), 0o444);
    const done = save(p, { [DEV]: 'a developer' });
    assert.deepStrictEqual([done.status, envOf(p)], [1, { KEEP: '1' }]);
    assert.match(done.text, /the file is read-only/);
});

// Another writer, put between profile.js's read and its rename: it changes the settings file as the temporary file is written.
function writerBeside(times: number): NodeJS.ProcessEnv
{
    const preload = path.join(folder(), 'writer.mjs');
    fs.writeFileSync(preload, [
        "import fs from 'node:fs';",
        'const write = fs.writeFileSync;',
        `let left = ${times};`,
        'fs.writeFileSync = (file, ...rest) => {',
        "    const at = String(file).replace(/\\.\\d+\\.tmp$/, '');",
        "    if (at !== String(file) && left > 0) { left -= 1; const data = JSON.parse(fs.readFileSync(at, 'utf8')); data.env['OTHER' + left] = 'kept'; write(at, JSON.stringify(data)); }",
        '    return write(file, ...rest);',
        '};',
    ].join('\n'));
    return { NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` };
}

test('a file another writer changed under a save is read again once, then left alone', () =>
{
    const once = install(folder());
    writeLocal(once, { KEEP: '1' });
    assert.strictEqual(save(once, { [DEV]: 'a developer' }, writerBeside(1)).status, 0);
    assert.deepStrictEqual(envOf(once), { KEEP: '1', OTHER0: 'kept', [DEV]: 'a developer' });
    const twice = install(folder());
    writeLocal(twice, { KEEP: '1' });
    const done = save(twice, { [DEV]: 'a developer' }, writerBeside(9));
    assert.strictEqual(done.status, 1, done.text);
    assert.match(done.text, /the file changed while it was being written/);
    assert.deepStrictEqual(Object.keys(envOf(twice)).filter((key) => key === DEV), []);
    assert.deepStrictEqual(fs.readdirSync(path.join(twice, '.claude')).filter((name) => name.endsWith('.tmp')), []);
});

// A parent's file is the target; where it takes no write, the child's own file is judged like any target.
function turnedToTracked(): { root: string; api: string }
{
    const { root, api } = workspace();
    writeLocal(root, { [DEV]: 'old' });
    writeLocal(api, { KEEP: '1' });
    git(api, 'add', '-f', '.claude/settings.local.json');
    return { root, api };
}
const refusedByOwn = (api: string, done: Run): void =>
{
    assert.strictEqual(done.status, 1, done.text);
    assert.match(done.text, /development: refused - \.claude\/settings\.local\.json: git tracks the file/);
    assert.deepStrictEqual(envOf(api), { KEEP: '1' });
};

test('a parent file that changes twice under a save does not send the text into a tracked file', () =>
{
    const { api } = turnedToTracked();
    refusedByOwn(api, save(api, { [DEV]: 'a developer' }, writerBeside(2)));
});

test('a parent folder that takes no write does not send the text into a tracked file', POSIX, () =>
{
    const { root, api } = turnedToTracked();
    fs.chmodSync(path.join(root, '.claude'), 0o555);
    try { refusedByOwn(api, save(api, { [DEV]: 'a developer' })); }
    finally { fs.chmodSync(path.join(root, '.claude'), 0o755); }
});

test('a C1 control character and a bidirectional control are refused', () =>
{
    const p = install(folder());
    for (const mark of ['\x9b', '\x85', '\u202a', '\u202e', '\u2066', '\u2069'])
    {
        const done = save(p, { [DEV]: `a${mark}b` });
        assert.strictEqual(done.status, 1, `U+${mark.codePointAt(0)?.toString(16)}: ${done.text}`);
    }
    assert.strictEqual(save(p, { [DEV]: 'a\u200db \u202f c' }).status, 0, 'a joiner and a narrow space are text');
});

test('a save keeps every other key, the line ends, the BOM, the indent and the mode, and an equal save writes nothing', POSIX, () =>
{
    const p = install(folder());
    const before = '\uFEFF{\r\n    "permissions": {\r\n        "allow": [\r\n            "Bash(ls)"\r\n        ]\r\n    },\r\n    "env": {\r\n        "MINE": "x"\r\n    }\r\n}';
    fs.writeFileSync(localOf(p), before);
    fs.chmodSync(localOf(p), 0o600);
    assert.strictEqual(save(p, { [PROJECT]: '5 years' }).status, 0);
    assert.strictEqual(fs.readFileSync(localOf(p), 'utf8'), before.replace('"MINE": "x"', `"MINE": "x",\r\n        "${PROJECT}": "5 years"`));
    assert.strictEqual(fs.statSync(localOf(p)).mode & 0o777, 0o600);
    const at = fs.statSync(localOf(p)).mtimeMs;
    assert.match(save(p, { [PROJECT]: '5 years' }).text, /project: already so in/);
    assert.strictEqual(fs.statSync(localOf(p)).mtimeMs, at);
    assert.deepStrictEqual(fs.readdirSync(path.join(p, '.claude')).filter((name) => name.endsWith('.tmp')), []);
});

test('the order: an own value, a parent\'s own, the project\'s, a parent\'s shared one', () =>
{
    const { root, api } = workspace();
    team(root, { DevelopmentExperience: 'shared by the root' });
    assert.strictEqual(show(api)[0], 'development: set (shared, ../.alfred/variables.json) "shared by the root"');
    team(api, { DevelopmentExperience: 'shared by api' });
    assert.strictEqual(show(api)[0], 'development: set (shared, this project) "shared by api"');
    writeLocal(root, { [DEV]: 'own at the root' });
    assert.strictEqual(show(api)[0], 'development: set (yours, ../.claude/settings.local.json) "own at the root"');
    writeLocal(api, { [DEV]: 'own in api' });
    assert.strictEqual(show(api)[0], 'development: set (yours, .claude/settings.local.json) "own in api"');
});

test('two joined children share the development experience, and neither reads another\'s or a parent\'s project experience', () =>
{
    const { root, api, web } = workspace();
    team(root, { ProjectExperience: 'the root\'s' });
    writeLocal(root, { [PROJECT]: 'own at the root' });
    assert.match(save(api, { [DEV]: 'a developer', [PROJECT]: '2 years' }).text, /development: saved in \.\.\/\.claude\/settings\.local\.json\nproject: saved in \.claude\/settings\.local\.json/);
    assert.deepStrictEqual([envOf(root)[DEV], envOf(root)[PROJECT], envOf(api)], ['a developer', 'own at the root', { [PROJECT]: '2 years' }]);
    assert.deepStrictEqual(show(web), ['development: set (yours, ../.claude/settings.local.json) "a developer"', 'project: missing']);
    team(web, { ProjectExperience: 'the web team\'s' });
    assert.strictEqual(show(web)[1], 'project: set (shared, this project) "the web team\'s"');
});

test('a switched-off workspace and an ignore env line keep the save in the checkout, and show finds it there', () =>
{
    const off = workspace();
    writeLocal(off.root, { [DEV]: 'own at the root' });
    team(off.root, { DevelopmentExperience: 'shared by the root' });
    const OFF = { ALFRED_CODE_WORKSPACE: '0' };
    assert.strictEqual(show(off.api, OFF)[0], 'development: missing');
    assert.match(save(off.api, { [DEV]: 'a developer' }, OFF).text, /saved in \.claude\/settings\.local\.json/);
    assert.match(show(off.api, OFF)[0] ?? '', /yours, \.claude\/settings\.local\.json/);
    const cut = workspace();
    writeLocal(cut.root, { [DEV]: 'own at the root' });
    putWorkspace(cut.api, { parent: '..', ignore: { env: [DEV] } });
    assert.strictEqual(show(cut.api)[0], 'development: missing');
    assert.match(save(cut.api, { [DEV]: 'a developer' }).text, /saved in \.claude\/settings\.local\.json/);
    assert.strictEqual(envOf(cut.root)[DEV], 'own at the root');
});

test('a parent file that takes no write turns the save into the checkout, a later save changes that copy, and remove clears it', () =>
{
    const { root, api } = workspace();
    fs.writeFileSync(localOf(root), '{ broken');
    assert.match(save(api, { [DEV]: 'first' }).text, /development: saved in \.claude\/settings\.local\.json - \.\.\/\.claude\/settings\.local\.json was not written \(the file is not valid JSON\)/);
    fs.rmSync(localOf(root));
    assert.match(save(api, { [DEV]: 'second' }).text, /development: saved in \.claude\/settings\.local\.json$/);
    assert.deepStrictEqual([envOf(api)[DEV], envOf(root)], ['second', {}]);
    writeLocal(root, { [DEV]: 'older', KEEP: '1' });
    assert.deepStrictEqual(held(api), ['development in .claude/settings.local.json (yours)', 'development in ../.claude/settings.local.json (yours, in a parent folder - its other projects read it too)']);
    const gone = remove(api);
    assert.deepStrictEqual([gone.status, envOf(api), envOf(root)], [0, {}, { KEEP: '1' }], gone.text);
    assert.match(gone.text, /development: removed from \.claude\/settings\.local\.json\ndevelopment: removed from \.\.\/\.claude\/settings\.local\.json\nproject: no value of yours/);
});

test('remove never touches a parent\'s project experience, and names a file it could not change', () =>
{
    const { root, api } = workspace();
    writeLocal(root, { [PROJECT]: 'own at the root' });
    writeLocal(api, { [PROJECT]: '2 years' });
    assert.strictEqual(remove(api).status, 0);
    assert.deepStrictEqual([envOf(root)[PROJECT], envOf(api)], ['own at the root', {}]);
    fs.writeFileSync(localOf(root), '{ broken');
    const left = remove(api);
    assert.strictEqual(left.status, 1);
    assert.match(left.text, /development: left in \.\.\/\.claude\/settings\.local\.json - the file is not valid JSON/);
});

test('an own value and the team\'s both held: show lists both files, and the two removals leave neither', () =>
{
    const p = install(folder());
    writeLocal(p, { [DEV]: 'own text', [PROJECT]: '5 years', KEEP: '1' });
    team(p, { DevelopmentExperience: 'the team\'s text', ProjectExperience: '4 years', Memory: 'project' });
    assert.deepStrictEqual(show(p), ['development: set (yours, .claude/settings.local.json) "own text"', 'project: set (yours, .claude/settings.local.json) "5 years"']);
    const list = ['development', 'project'].flatMap((name) => [`${name} in .claude/settings.local.json (yours)`, `${name} in .alfred/variables.json (team, this project)`]);
    assert.deepStrictEqual(held(p), list);
    assert.ok(!held(p).join('\n').includes('text'), 'a held line names a file, never a value');
    assert.strictEqual(remove(p).status, 0);
    assert.deepStrictEqual([envOf(p), teamOf(p)], [{ KEEP: '1' }, { DevelopmentExperience: 'the team\'s text', ProjectExperience: '4 years', Memory: 'project' }], 'the first call takes the own values alone');
    assert.deepStrictEqual(held(p), list.filter((line) => line.includes('variables.json')));
    const gone = teamRemove(p, 'project', DEV, PROJECT);
    assert.strictEqual(gone.status, 0, gone.text);
    assert.deepStrictEqual([shownBy(p), envOf(p), teamOf(p)], [['development: missing', 'project: missing'], { KEEP: '1' }, { Memory: 'project' }]);
});

test('the team value alone is listed and left by remove; with none held nothing is listed or written', () =>
{
    const p = install(folder());
    assert.deepStrictEqual([shownBy(p), remove(p).text], [['development: missing', 'project: missing'], 'development: no value of yours\nproject: no value of yours']);
    assert.ok(!fs.existsSync(localOf(p)));
    team(p, { ProjectExperience: '4 years' });
    assert.deepStrictEqual(held(p), ['project in .alfred/variables.json (team, this project)']);
    assert.match(remove(p).text, /project: no value of yours/);
    assert.deepStrictEqual([teamOf(p), fs.existsSync(localOf(p))], [{ ProjectExperience: '4 years' }, false]);
});

test('every layer of a joined child is listed, a hidden one too, and what is not removed from here says so', () =>
{
    const { root, api } = workspace();
    writeLocal(api, { [DEV]: 'own in api' });
    writeLocal(root, { [DEV]: 'own at the root', [PROJECT]: 'the root\'s' });
    team(api, { DevelopmentExperience: 'shared by api' });
    team(root, { DevelopmentExperience: 'shared by the root', ProjectExperience: 'the root\'s' });
    fs.writeFileSync(path.join(api, '.claude', 'settings.json'), JSON.stringify({ env: { [DEV]: 'typed by hand' } }));
    assert.deepStrictEqual(held(api), [
        'development in .claude/settings.local.json (yours)',
        'development in ../.claude/settings.local.json (yours, in a parent folder - its other projects read it too)',
        'development in .alfred/variables.json (team, this project)',
        'development in .claude/settings.json (team, this project - removed by hand alone)',
        'development in ../.alfred/variables.json (team, in a parent folder - not removed from here)',
    ]);
});

test('a project\'s shared unknown, or one out of bounds, hides no parent\'s, and a file that does not read is named behind a value found', () =>
{
    const { root, api } = workspace();
    team(root, { DevelopmentExperience: 'shared by the root' });
    for (const [value, note] of [['unknown', false], ['x'.repeat(201), true], [{}, true]] as const)
    {
        team(api, { DevelopmentExperience: value });
        const lines = show(api);
        assert.deepStrictEqual([lines[0], /^note: the development value \(shared, this project\) is not used/m.test(lines.join('\n'))], ['development: set (shared, ../.alfred/variables.json) "shared by the root"', note]);
        assert.ok(held(api).includes('development in .alfred/variables.json (team, this project)'));
    }
    fs.writeFileSync(path.join(api, '.alfred', 'variables.json'), '{ broken');
    writeLocal(api, { [DEV]: 'own in api' });
    assert.deepStrictEqual(show(api), ['development: set (yours, .claude/settings.local.json) "own in api"', 'project: missing', 'note: .alfred/variables.json was not read - the file is not valid JSON']);
});

test('unknown is kept, yields to a team value added later, and is written over where it stands', () =>
{
    const { root, api, web } = workspace();
    save(api, { [DEV]: 'unknown', [PROJECT]: 'unknown' });
    assert.deepStrictEqual(show(api), ['development: unknown (yours, ../.claude/settings.local.json)', 'project: unknown (yours, .claude/settings.local.json)']);
    assert.strictEqual(show(web)[0], 'development: unknown (yours, ../.claude/settings.local.json)');
    team(api, { ProjectExperience: '4 years' });
    assert.strictEqual(show(api)[1], 'project: set (shared, this project) "4 years"');
    save(api, { [DEV]: 'a developer' });
    assert.strictEqual(envOf(root)[DEV], 'a developer');
});

test('a value saved in the main checkout is found from a linked worktree, over the team\'s, and a save there lands in the main checkout', () =>
{
    const main = install(folder());
    team(main, { ProjectExperience: 'the team\'s' });
    git(main, 'add', '-f', '.alfred/variables.json', '.claude/alfred-code.stamp');
    git(main, 'commit', '-q', '-m', 'x');
    const tree = path.join(folder(), 'tree');
    git(main, 'worktree', 'add', '-q', tree);
    save(main, { [PROJECT]: '5 years' });
    assert.match(show(tree)[1] ?? '', /^project: set \(yours, .*\) "5 years"$/);
    save(tree, { [DEV]: 'a developer' });
    assert.deepStrictEqual([envOf(main)[DEV], fs.existsSync(localOf(tree))], ['a developer', false]);
    writeLocal(tree, { [PROJECT]: 'a stray copy' });
    assert.match(show(tree)[1] ?? '', /"5 years"$/);
    assert.deepStrictEqual(held(tree).map((line) => line.replace(/ in \S+/, '')), ['development (yours, in the main checkout)', 'project (yours, in the main checkout)', 'project (yours, in this worktree - not read)', 'project (team, this project)']);
    assert.strictEqual(remove(tree).status, 0);
    assert.deepStrictEqual([envOf(main), envOf(tree), held(tree).length], [{}, {}, 1]);
});

test('a text out of bounds in a file is passed over with a note, and the next source answers', () =>
{
    const p = install(folder());
    writeLocal(p, { [PROJECT]: 'x'.repeat(201) });
    team(p, { ProjectExperience: '4 years' });
    const lines = show(p);
    assert.strictEqual(lines[1], 'project: set (shared, this project) "4 years"');
    assert.match(lines[2] ?? '', /^note: the project value \(yours, \.claude\/settings\.local\.json\) is not used - it has 201 characters, over 200$/);
});

test('with no hook engine the checkout\'s own file is used, and the output says that no parent was looked at', () =>
{
    const copy = path.join(folder(), 'skills', 'habits-dev-time', 'scripts');
    fs.mkdirSync(copy, { recursive: true });
    for (const name of fs.readdirSync(path.dirname(SCRIPT))) fs.copyFileSync(path.join(path.dirname(SCRIPT), name), path.join(copy, name));
    const { root, api } = workspace();
    writeLocal(root, { [DEV]: 'own at the root' });
    const env = { ...process.env, CLAUDE_PROJECT_DIR: '' };
    const at = (...args: string[]): string => { const r = spawnSync(process.execPath, [path.join(copy, 'profile.js'), ...args, '--root', '.'], { cwd: api, input: `${DEV}=a developer\n`, encoding: 'utf8', env }); return r.stdout; };
    assert.match(at('show'), /^development: missing\nproject: missing\nnote: the hook engine was not found - no parent folder was looked at/);
    team(api, { DevelopmentExperience: 'the team\'s', ProjectExperience: 'unknown' });
    assert.match(at('show'), /^development: set \(shared, this project\) "the team's"\nproject: unknown \(shared, this project\)\nheld: development in \.alfred\/variables\.json \(team, this project\)\nheld: project in .*\nnote: the hook engine/);
    assert.match(at('save', '--from', '-'), /development: saved in \.claude\/settings\.local\.json/);
});

test('a wrong call prints the usage and exits 2', () =>
{
    const p = install(folder());
    for (const args of [[], ['set'], ['show', '--from', 'x'], ['save', '--root', '.'], ['save', '--from'], ['remove', DEV]])
        assert.deepStrictEqual([run(p, args).status, /^usage: /.test(run(p, args).text)], [2, true], args.join(' '));
});

test('a settings file is written back as the hook engine writes one', () =>
{
    const data = { env: { A: '1' }, permissions: { deny: ['x'] } };
    const two = JSON.stringify(data, null, 2);
    for (const text of ['{}', '', '{"a":1}', `${two}\n`, two, `\uFEFF${two}\n`, two.replaceAll('\n', '\r\n'), JSON.stringify(data, null, '\t')])
        assert.strictEqual(renderLike(data, text), stringifyLike(data, formatOf(text)), JSON.stringify(text));
});
