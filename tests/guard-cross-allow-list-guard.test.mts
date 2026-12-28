// guard-cross-allow-list-guard.test.mts - the AllowWriteOutside key through the cross-project guard, end to end: every branch of the guard (write, download,
// interpreter path, database, git, read) takes the merged list (stack/hooks/guard-cross-project-write-allow.mts), the key is read on each call, and the
// other guards still run on a listed folder. The merge's own unit cases are guard-cross-allow-list.test.mts; the fixture is cross-read-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { inProcess, runHook } from '../scripts/hook-inprocess.mts';
import { editDenyRule } from '../scripts/install/workspace-access.mts';
import { realLong, samePath } from '../scripts/test-paths.mts';
import { git, bash, envOf, blockRows, glob, grep, read, run, asks, passes, withFixture } from './cross-read-fixture.mts';
import type { Fixture } from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });
const { guardCrossProjectWriteState: state } = await import('../stack/hooks/guard-cross-project-write-state.mts');

const KEY = 'AllowWriteOutside';
const ENV_KEY = 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';
// withFixture for a body that awaits: withFixture removes the fixture when its body returns, so the removal is held back until the body settles.
const withFixtureAsync = (body: (fx: Fixture) => Promise<unknown>) => (): Promise<void> =>
{
    let settled: Promise<unknown> = Promise.resolve();
    let remove = (): void => undefined;
    withFixture((fx) => { remove = fx.rm; fx.rm = () => undefined; settled = body(fx); })();
    return settled.finally(remove).then(() => undefined);
};
const write = (file: string, more: Record<string, unknown> = {}) => ({ tool_name: 'Write', tool_input: { file_path: file, content: 'x\n' }, ...more });
const edit = (file: string) => ({ tool_name: 'Edit', tool_input: { file_path: file, old_string: 'x', new_string: 'y' } });
const mcpWrite = (file: string) => ({ tool_name: 'mcp__fs__write_file', tool_input: { path: file, content: 'x\n' } });
const variablesFile = (fx: Fixture): string => path.join(fx.proj, '.alfred', 'variables.json');
// The project's own variables.json, untracked. `entries` is written as it is, so a case can hand over a value that is no array.
function listIn(fx: Fixture, entries: unknown): void
{
    fs.mkdirSync(path.dirname(variablesFile(fx)), { recursive: true });
    fs.writeFileSync(variablesFile(fx), JSON.stringify({ [KEY]: entries }));
}
function putFolder(fx: Fixture, name: string): string
{
    for (const file of ['a.ts', 'tool.js', 'tool.py', 'f', 'db.sqlite']) fx.put(`libs/${name}/${file}`);
    return fx.at('libs', name);
}
// One call per guard branch against the folder `dir`; each is judged by where it lands.
function branchCalls(dir: string): Array<[string, Record<string, unknown>]>
{
    const at = (name: string): string => path.join(dir, name);
    return [
        ['Write', write(at('a.ts'))], ['Edit', edit(at('a.ts'))], ['mcp write_file', mcpWrite(at('a.ts'))],
        ['redirect', bash(`echo x > ${at('a.ts')}`)], ['cp', bash(`cp ${at('a.ts')} ${at('b.ts')}`)], ['mv', bash(`mv ${at('a.ts')} ${at('b.ts')}`)],
        ['curl -o', bash(`curl -o ${at('f')} https://example.com`)], ['wget -P', bash(`wget -P ${dir} https://example.com`)],
        ['node script', bash(`node ${at('tool.js')}`)], ['python script', bash(`python3 ${at('tool.py')}`)],
        ['sqlite3', bash(`sqlite3 ${at('db.sqlite')} 'insert into t values(1)'`)], ['git -C commit', bash(`git -C ${dir} commit -m x`)],
        ['Read', read(at('a.ts'))], ['Grep', grep(dir)], ['Glob', glob('**/*.ts', dir)], ['cat', bash(`cat ${at('a.ts')}`)],
    ];
}
const passesAll = (fx: Fixture, dir: string, env: Record<string, string>, why: string): void => { for (const [name, payload] of branchCalls(dir)) passes(fx, payload, env, `${why}: ${name}`); };
const asksAll = (fx: Fixture, dir: string, env: Record<string, string>, why: string): void => { for (const [name, payload] of branchCalls(dir)) asks(fx, payload, env, `${why}: ${name}`); };

test('every branch honours the key', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    const libx = putFolder(fx, 'sharedx');
    asksAll(fx, lib, {}, 'no key');
    listIn(fx, [lib]);
    passesAll(fx, lib, {}, 'listed');
    asksAll(fx, libx, {}, 'the folder boundary');
}));

test('the key is read on each call', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'no key yet');
    listIn(fx, [lib]);
    passes(fx, write(path.join(lib, 'a.ts')), {}, 'listed');
    listIn(fx, []);
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'the list emptied');
}));

test('a tracked variables.json opens nothing', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    git(fx.proj, 'add', '.alfred/variables.json');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'staged');
    asks(fx, read(path.join(lib, 'a.ts')), {}, 'staged read');
    git(fx.proj, 'commit', '-q', '-m', 'v');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'committed');
    passes(fx, write(path.join(lib, 'a.ts')), { [ENV_KEY]: lib }, 'the env list is the route there');
}));

test('a committed list stays closed after a git init in its data folder (whole-branch review C1)', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    git(fx.proj, 'add', '.alfred/variables.json');
    git(fx.proj, 'commit', '-q', '-m', 'v');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'committed');
    git(path.join(fx.proj, '.alfred'), 'init', '-q');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'a nested repository hides nothing from the outer index');
}));

test('a variables.json that is a link opens nothing: a committed one, and the four-call self-grant (whole-branch review C2)', { skip: process.platform === 'win32' && 'needs a symbolic link' }, withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    const data = path.join(fx.proj, '.alfred');
    fs.mkdirSync(data, { recursive: true });
    // the four calls: a link to a file that holds nothing, the file removed, the file written again with the key
    const target = fx.at('x', 'v.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{}');
    fs.symlinkSync(path.relative(data, target), variablesFile(fx));
    fs.rmSync(target);
    fs.writeFileSync(target, JSON.stringify({ [KEY]: [lib] }));
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'the link leads to a file that holds the key');
    // a link committed in the project, its target ignored
    fs.rmSync(variablesFile(fx));
    fs.writeFileSync(path.join(fx.proj, '.gitignore'), 'x/\n');
    fs.symlinkSync(path.relative(data, target), variablesFile(fx));
    git(fx.proj, 'add', '.gitignore', '.alfred/variables.json');
    git(fx.proj, 'commit', '-q', '-m', 'link');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'a committed link to an ignored file');
}));

test('a branch switch, a merge and a clone that bring the key in open nothing', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    git(fx.proj, 'add', 'x');
    git(fx.proj, 'commit', '-q', '-m', 'base');
    git(fx.proj, 'checkout', '-q', '-b', 'b');
    listIn(fx, [lib]);
    git(fx.proj, 'add', '.alfred/variables.json');
    git(fx.proj, 'commit', '-q', '-m', 'key');
    git(fx.proj, 'checkout', '-q', 'main');
    assert.ok(!fs.existsSync(variablesFile(fx)), 'the file is gone on main');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'main, no file');
    git(fx.proj, 'checkout', '-q', 'b');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'after the switch');
    git(fx.proj, 'checkout', '-q', 'main');
    git(fx.proj, 'merge', '-q', 'b');
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'after the merge');
    const clone = fx.at('work', 'clone');
    git(fx.proj, 'clone', '-q', fx.proj, clone);
    assert.ok(fs.existsSync(path.join(clone, '.alfred', 'variables.json')), 'the clone carries the file');
    asks({ ...fx, proj: clone }, write(path.join(lib, 'a.ts')), {}, 'a clone');
}));

test('git missing opens nothing', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    const empty = fx.at('empty-bin');
    fs.mkdirSync(empty, { recursive: true });
    asks(fx, write(path.join(lib, 'a.ts')), { PATH: empty }, 'no git on PATH');
}));

test('the env list still works, and merges with the key', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    const other = putFolder(fx, 'other');
    listIn(fx, [lib]);
    passes(fx, write(path.join(lib, 'a.ts')), { [ENV_KEY]: other }, 'the key, with an env list');
    passes(fx, write(path.join(other, 'a.ts')), { [ENV_KEY]: other }, 'the env folder, with a key');
    fs.rmSync(path.dirname(variablesFile(fx)), { recursive: true });
    passes(fx, write(path.join(other, 'a.ts')), { [ENV_KEY]: other }, 'the env folder alone');
    asks(fx, write(path.join(lib, 'a.ts')), { [ENV_KEY]: other }, 'the key folder, key gone');
}));

test('a garbage variables.json keeps the env list and opens nothing else', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    const other = putFolder(fx, 'other');
    const file = variablesFile(fx);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const texts = [`{"${KEY}": ["${lib}`, `{"${KEY}": [`, '[]', `{"${KEY}": "${lib}"}`, `{"${KEY.toLowerCase()}": ["${lib}"]}`];
    for (const text of texts)
    {
        fs.writeFileSync(file, text);
        asks(fx, write(path.join(lib, 'a.ts')), {}, `garbage ${text}`);
        passes(fx, write(path.join(other, 'a.ts')), { [ENV_KEY]: other }, `env list, garbage ${text}`);
    }
    fs.rmSync(file);
    fs.mkdirSync(file);
    asks(fx, write(path.join(lib, 'a.ts')), {}, 'a folder named variables.json');
    passes(fx, write(path.join(other, 'a.ts')), { [ENV_KEY]: other }, 'env list, a folder named variables.json');
    fs.rmdirSync(file);
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify({ [KEY]: [lib] }), 'utf16le')]));
    passes(fx, write(path.join(lib, 'a.ts')), {}, 'a UTF-16 file with a BOM is decoded');
}));

test('refused key entries open nothing', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    for (const entry of [fx.home, path.dirname(fx.proj), fx.at('.claude'), path.parse(fx.home).root])
    {
        listIn(fx, [entry]);
        asks(fx, write(path.join(lib, 'a.ts')), {}, `refused ${entry}`);
    }
}));

test('a key entry in the data volume spelling cannot open the guards\' own code (whole-branch review I2)', { skip: process.platform !== 'darwin' && 'the firmlink is macOS\'s' }, withFixture((fx) =>
{
    const alias = '/System/Volumes/Data';
    const guard = fx.put('.claude/plugins/cache/m/alfred-code/x/stack/hooks/guard-catastrophic-rm.js');
    for (const entry of [alias + fx.at('.claude', 'plugins'), alias])
    {
        listIn(fx, [entry]);
        asks(fx, edit(alias + guard), {}, `key ${entry}, the guard spelled by the alias`);
        asks(fx, edit(guard), {}, `key ${entry}, the guard`);
    }
}));

test('a key entry cannot open the guards\' own code', withFixture((fx) =>
{
    const cache = fx.at('.claude', 'plugins', 'cache');
    const guard = fx.put('.claude/plugins/cache/m/alfred-code/x/stack/hooks/guard-catastrophic-rm.js');
    const pluginRoot = path.join(fx.outer, 'plugin-root');
    const rootGuard = path.join(pluginRoot, 'stack', 'hooks', 'g.js');
    fs.mkdirSync(path.dirname(rootGuard), { recursive: true });
    fs.writeFileSync(rootGuard, 'x\n');
    const env = { CLAUDE_PLUGIN_ROOT: pluginRoot };
    for (const entry of [cache, pluginRoot])
    {
        listIn(fx, [entry]);
        asks(fx, edit(guard), env, `key ${entry}, cache guard`);
        asks(fx, edit(rootGuard), env, `key ${entry}, plugin root guard`);
    }
    fs.rmSync(path.dirname(variablesFile(fx)), { recursive: true });
    passes(fx, edit(guard), { ...env, [ENV_KEY]: cache }, 'the env list opens the tree, as today');
    passes(fx, edit(rootGuard), { ...env, [ENV_KEY]: pluginRoot }, 'the env list opens the plugin root, as today');
}));

// A junction on Windows (no rights needed); the type argument is ignored elsewhere.
const link = (target: string, at: string): void => fs.symlinkSync(target, at, 'junction');

test('a link inside a listed folder that points outside it does not inherit the listing', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    const libx = putFolder(fx, 'sharedx');
    link(libx, path.join(lib, 'out'));
    listIn(fx, [lib]);
    asks(fx, write(path.join(lib, 'out', 'a.ts')), {}, 'write through the link');
    asks(fx, read(path.join(lib, 'out', 'a.ts')), {}, 'read through the link');
    const viaKey = verdictOf(run(fx, bash(`rm ${path.join(lib, 'out')}`)));
    fs.rmSync(path.dirname(variablesFile(fx)), { recursive: true });
    const viaEnv = verdictOf(run(fx, bash(`rm ${path.join(lib, 'out')}`), { [ENV_KEY]: lib }));
    assert.strictEqual(viaKey, 'ask', 'removing the link asks, as the env list does');
    assert.strictEqual(viaEnv, 'ask');
}));

// The verdicts the env list gave before the key existed (measured on bbf50dd97, the list read eagerly): a LISTED link is judged by where it leads, and removing the
// link itself, which lives outside the listed folder, asks. The key reads its list lazily, while a link-only target's own place is held, and must give the same.
test('a listed link is judged as the env list judged it, in every order of the command', withFixture((fx) =>
{
    const real = path.join(fx.outer, 'ext', 'real');
    fs.mkdirSync(real, { recursive: true });
    fs.writeFileSync(path.join(real, 'a.ts'), 'x');
    const at = path.join(fx.outer, 'ext', 'link');
    link(real, at);
    const commands: Array<[string, string | 0]> = [
        [`rm ${at}`, 'ask'],
        [`echo x > ${path.join(real, 'b.ts')} && rm ${at}`, 'ask'],
        [`rm ${at} && echo x > ${path.join(real, 'b.ts')}`, 'ask'],
        [`echo x > ${path.join(real, 'a.ts')}`, 0],
    ];
    for (const [command, expected] of commands) assert.strictEqual(verdictOf(run(fx, bash(command), { [ENV_KEY]: at })), expected, `env: ${command}`);
    // The key's entry that is a link opens nothing (whole-branch review I3: a listed folder can be made a link to another folder, so the key lists real paths only);
    // the env list keeps its handling above.
    listIn(fx, [at]);
    for (const [command] of commands) assert.strictEqual(verdictOf(run(fx, bash(command))), 'ask', `key, a listed link: ${command}`);
    listIn(fx, [real]);
    for (const [command, expected] of commands) assert.strictEqual(verdictOf(run(fx, bash(command))), command.includes(`rm ${at}`) ? 'ask' : expected, `key, the real path: ${command}`);
}));

test('a listed folder that is not made yet, then made a link to another folder, opens nothing there (whole-branch review I3)', withFixture((fx) =>
{
    const other = putFolder(fx, 'other');
    const entry = fx.at('libs', 'out');
    listIn(fx, [entry]);
    passes(fx, write(path.join(entry, 'a.ts')), {}, 'the folder is not made yet: a write there stands');
    link(other, entry);
    asks(fx, write(path.join(other, 'a.ts')), {}, 'the entry now leads to another folder');
    asks(fx, write(path.join(entry, 'a.ts')), {}, 'and so does a write through the link');
}));

test('a checkout reached through a linked path still finds its own variables.json', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    const viaLink = fx.at('work', 'proj-link');
    link(fx.proj, viaLink);
    passes({ ...fx, proj: viaLink }, write(path.join(lib, 'a.ts')), {}, 'the key, through a linked project path');
    asks({ ...fx, proj: viaLink }, write(path.join(putFolder(fx, 'sharedx'), 'a.ts')), {}, 'a folder not listed, through a linked project path');
}));

// The two runs above pass whether the guard keys its root on the link or on the real path, since both spellings reach one file. The root the guard holds is
// the real path (guard-cross-project-write-command.mts: ROOT = real(root)): a link-spelled root would make every `inside` test and the key's refusal rule
// (a folder that holds the project) compare the wrong spelling, so the resolved root is pinned itself.
test('a project dir given as a link keys the guard on its real path', withFixtureAsync(async (fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    const viaLink = fx.at('work', 'proj-link');
    link(fx.proj, viaLink);
    const env = envOf({ ...fx, proj: viaLink }, {});
    const answer = await inProcess('guard-cross-project-write.js', { cwd: viaLink, session_id: 'rl', hook_event_name: 'PreToolUse', ...write(path.join(lib, 'a.ts')) }, { env, cwd: viaLink });
    assert.strictEqual(answer.stdout, '', 'the listed folder passes through the link');
    assert.notStrictEqual(realLong(viaLink), viaLink, 'the fixture really holds a link');
    assert.notStrictEqual(state.ROOT, viaLink, 'the guard never holds the link spelling');
    assert.ok(samePath(state.ROOT, fx.proj), 'it holds the project\'s real path');
    assert.strictEqual(state.keyResolved, true);
}));

test('a listed folder not made yet opens its own subtree only', withFixture((fx) =>
{
    listIn(fx, [fx.at('build', 'out')]);
    passes(fx, write(fx.at('build', 'out', 'x')), {}, 'inside the listed folder');
    asks(fx, write(fx.at('build', 'other', 'x')), {}, 'a sibling of the listed parent');
}));

test('a listed projects folder keeps its transcripts closed to writes', withFixture((fx) =>
{
    const projects = path.dirname(fx.foreign);
    listIn(fx, [path.dirname(projects)]);
    passes(fx, read(fx.foreign), {}, 'a read');
    asks(fx, write(path.join(path.dirname(fx.foreign), 's.jsonl')), {}, 'a transcript write');
}));

test('a listed memory folder under projects keeps its transcripts closed to writes', withFixture((fx) =>
{
    listIn(fx, [path.dirname(fx.foreign)]);
    passes(fx, read(fx.foreign), {}, 'a read');
    asks(fx, write(path.join(path.dirname(fx.foreign), 's.jsonl')), {}, 'a transcript write');
}));

test('a seat gets the listed write, as an env-listed one does today', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    passes(fx, write(path.join(lib, 'a.ts'), { agent_id: 'a1' }), {}, 'a seat');
}));

test('win32: case, separators and the mount form match one folder', { skip: process.platform !== 'win32' && 'win32 paths' }, withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    const libx = putFolder(fx, 'sharedx');
    const forms = [lib.replace(/\\/g, '/'), lib.toLowerCase(), `${lib}\\`, `/${lib[0]?.toLowerCase()}${lib.slice(2).replace(/\\/g, '/')}`];
    for (const form of forms)
    {
        listIn(fx, [form]);
        passes(fx, write(path.join(lib, 'a.ts')), {}, `form ${form}`);
        asks(fx, write(path.join(libx, 'a.ts')), {}, `form ${form}, the neighbour`);
    }
}));

test('ruling 3: the other guards still run on a listed folder', withFixture((fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    const env = envOf(fx, {});
    const ask = (hook: string, payload: unknown): string =>
    {
        const answer = runHook(hook, { cwd: fx.proj, session_id: 'rl', hook_event_name: 'PreToolUse', ...(payload as object) }, { env, cwd: fx.proj });
        return `${verdictOf(answer)} ${answer.stdout}`;
    };
    fs.writeFileSync(path.join(lib, '.env'), 'API_TOKEN=abcd1234efgh5678\n');
    git(lib, 'init', '-q');
    git(lib, 'add', 'a.ts');
    git(lib, 'commit', '-q', '-m', 'a');
    fs.writeFileSync(path.join(lib, 'a.ts'), 'dirty\n');
    fs.writeFileSync(path.join(lib, 'staged.ts'), '<<<<<<< HEAD\nx\n');
    git(lib, 'add', 'staged.ts');
    fs.mkdirSync(path.join(fx.proj, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(fx.proj, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: [editDenyRule(path.join(lib, 'sub'))] } }));
    const secret = ask('file-guards.js', read(path.join(lib, '.env')));
    assert.match(secret, /^(?:ask|deny) .*API_TOKEN/s, secret);
    const reset = ask('shell-guards.js', bash(`git -C ${lib} reset --hard`));
    assert.match(reset, /^ask .*(catastrophic|discard|uncommitted)/is, reset);
    const commit = ask('shell-guards.js', bash(`git -C ${lib} commit -m x`));
    assert.match(commit, /^(?:ask|deny) .*(conflict|marker|staged)/is, commit);
    asks(fx, bash(`cp x ${path.join(lib, 'sub')}/`), {}, 'a deny rule on a listed folder');
    assert.ok(blockRows(fx, 'xr').some((row) => row.detail.branch === 'deny-rule'), 'the ask is the deny rule\'s');
}));

test('an in-project call reads no variables.json and spawns no git', { skip: process.platform === 'win32' && 'a shell stub for git' }, withFixtureAsync(async (fx) =>
{
    const lib = putFolder(fx, 'shared');
    listIn(fx, [lib]);
    const bin = fx.at('fakebin');
    const marker = fx.at('git-calls.txt');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$@" >> ${marker}\nexit 1\n`, { mode: 0o755 });
    const env = envOf(fx, { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` });
    const call = (payload: unknown) => inProcess('guard-cross-project-write.js', { cwd: fx.proj, session_id: 'ip', hook_event_name: 'PreToolUse', ...(payload as object) }, { env, cwd: fx.proj });
    const keyQuestions = (): number => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').split('\n').filter((line) => line.includes('--error-unmatch')).length : 0);
    for (const payload of [write(path.join(fx.proj, 'src', 'a.ts')), read(path.join(fx.proj, 'x')), bash(`echo x > ${path.join(fx.proj, 'src', 'b.ts')}`)])
    {
        const answer = await call(payload);
        assert.strictEqual(answer.stdout, '', answer.stdout);
        assert.strictEqual(keyQuestions(), 0, 'no tracked-file question for an in-project call');
        assert.strictEqual(state.keyResolved, false, 'the key is not resolved for an in-project call');
    }
    const answer = await call(write(path.join(lib, 'a.ts')));
    assert.strictEqual(answer.stdout, '', answer.stdout);
    assert.strictEqual(keyQuestions(), 2, 'one check on the first target outside the project: the data folder, then the repository above it');
    assert.strictEqual(state.keyResolved, true);
}));
