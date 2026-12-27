// scripts/typed-selection.js as the walks call it: what it prints, what it writes beside --out, and when it writes nothing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import graphFile from '../meta/stack-graph.json' with { type: 'json' };
import recs from '../meta/recommendations.json' with { type: 'json' };
import { LOCKED_HOOKS } from '../scripts/install/selection-constants.mts';
import { computeClosure, withAlways } from '../scripts/stack-select/closure.mts';
import type { Graph, Selection } from '../scripts/stack-select/types.mts';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'scripts', 'typed-selection.js');
const RECS = path.join(ROOT, 'meta', 'recommendations.json');
const graph = graphFile as unknown as Graph;
const always = recs.always as Record<string, string[] | undefined>;
const stacks = recs.stacks as Record<string, Selection>;
const HOOKS = graph.catalog.hooks ?? [];

const made: string[] = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function folder(files: Record<string, unknown> = {}): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-selection-'));
    made.push(dir);
    for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
    return dir;
}
// A read-back of the set one stack installs, less the names left out, with a scoped plugin and a key of its own.
function readBack(stack: string | null, less: string[] = []): Record<string, unknown>
{
    const raw: Selection = { ...(stack ? stacks[stack] : {}), hooks: HOOKS };
    const closed = computeClosure(graph, withAlways(raw, always)) as unknown as Record<string, string[]>;
    const keep = (layer: string): string[] => (closed[layer] ?? []).filter((n) => !less.includes(n));
    return { skills: keep('skills'), agents: keep('agents'), rules: keep('rules'), hooks: HOOKS, mcps: [], plugins: [...new Set(['claude-hud', ...keep('plugins')])].map((name) => ({ name, scope: 'local' })), left_out: ['x'] };
}
interface Ran { code: number | null; lines: string[]; err: string; read: (name: string) => string | null; sel: (name: string) => Record<string, string[]>; files: string[] }
function run(dir: string, command: string, words: string, extra: string[] = []): Ran
{
    const own = command === 'init' ? ['--recs', RECS, '--stacks', 'aspnet'] : command === 'status' ? [] : ['--installed', path.join(dir, 'installed.json')];
    const out = command === 'status' ? [] : ['--out', path.join(dir, 'typed.json')];
    const r = spawnSync(process.execPath, [CLI, '--for', command, '--words', words, ...own, ...extra.map((a) => a.replace('$D', dir)), ...out], { encoding: 'utf8' });
    const read = (name: string): string | null => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : null);
    return { code: r.status, lines: r.stdout.trimEnd().split('\n'), err: r.stderr.trim(), read, sel: (name) => JSON.parse(read(name) ?? '{}'), files: fs.readdirSync(dir).filter((f) => f !== 'installed.json' && f !== 'parent.json').sort() };
}
const starts = (r: Ran, word: string): string[] => r.lines.filter((l) => l.startsWith(word));

const LINE = 'add csharp dotnet dotnet-project-setup dotnet-web-backend dotnet-minimal-api dotnet-web-error-handling dotnet-data-access dotnet-authentication dotnet-security dotnet-console-apps '
    + 'dotnet-testing skills and add aspnet-solution-designer aspnet-implementer aspnet-verifier dotnet-build-error-resolver dotnet-test-failure-resolver agents';

test('configure on a bare project: one ask for the two needs, then the files', () =>
{
    const dir = folder({ 'installed.json': readBack(null), 'raw.json': '{}', 'dropped.json': '{}' });
    const first = run(dir, 'configure', LINE);
    assert.strictEqual(first.code, 0, first.err);
    assert.strictEqual(first.lines[0], 'settled: agents, skills');
    assert.strictEqual(starts(first, 'add: ').length, 16);
    assert.deepStrictEqual(first.lines.slice(-3), ['ask needs: skill csharp-design-patterns - agent aspnet-solution-designer', 'ask needs: skill dotnet-code-quality - agent aspnet-verifier', 'asks: 2']);
    assert.deepStrictEqual(first.files, ['typed.json'], 'an older set goes while an ask is open');

    const second = run(dir, 'configure', LINE, ['--agreed', 'needs']);
    assert.strictEqual(second.lines.at(-1), 'asks: 0');
    assert.deepStrictEqual(second.files, ['dropped.json', 'raw.json', 'typed.json']);
    const raw = second.sel('raw.json');
    for (const name of ['csharp', 'dotnet-minimal-api', 'csharp-design-patterns', 'dotnet-code-quality']) assert.ok(raw.skills?.includes(name), name);
    assert.ok(raw.agents?.includes('aspnet-verifier'));
    assert.deepStrictEqual([raw.plugins?.[0], raw.left_out], [{ name: 'claude-hud', scope: 'local' }, ['x']], 'what the read-back holds beside the names stays');
    assert.deepStrictEqual(second.sel('dropped.json'), { rules: [], agents: [], skills: [], hooks: [], plugins: [] });

    const third = run(dir, 'configure', LINE, ['--agreed', 'needs']);
    assert.deepStrictEqual([third.lines, third.read('raw.json')], [second.lines, second.read('raw.json')], 'a flag sent twice changes nothing');
});

test('configure on an ASP.NET project: what is there is told, and three skills join', () =>
{
    const r = run(folder({ 'installed.json': readBack('aspnet') }), 'configure', LINE);
    assert.deepStrictEqual(starts(r, 'add: '), ['add: skill dotnet-minimal-api', 'add: skill dotnet-authentication', 'add: skill dotnet-console-apps']);
    assert.deepStrictEqual([starts(r, 'already: ').length, r.lines.at(-1)], [13, 'asks: 0']);
});

test('configure drop: the read-back less the row, and dropped.json holds it', () =>
{
    const r = run(folder({ 'installed.json': readBack('aspnet') }), 'configure', 'drop dotnet-diagnostics skill claude-hud plugin');
    assert.strictEqual(r.lines.at(-1), 'asks: 0', r.lines.join('\n'));
    assert.ok(!r.sel('raw.json').skills?.includes('dotnet-diagnostics'));
    assert.ok(!JSON.stringify(r.sel('raw.json').plugins).includes('claude-hud'), 'a {name, scope} entry goes too');
    assert.deepStrictEqual([r.sel('dropped.json').skills, r.sel('dropped.json').plugins], [['dotnet-diagnostics'], ['claude-hud']]);
});

test('init: the marked rows of a settled layer less the drops, an untouched second call, and a pick that clashes', () =>
{
    const dir = folder();
    const first = run(dir, 'init', 'drop csharp skill');
    assert.deepStrictEqual(first.lines, ['settled: skills', 'drop: skill csharp', 'ask takes: rule csharp-conventions - requires skill csharp',
        'ask takes: agent aspnet-implementer - requires skill csharp', 'ask takes: agent aspnet-verifier - requires skill csharp', 'asks: 3']);
    const agreed = run(dir, 'init', 'drop csharp skill', ['--agreed', 'takes']);
    assert.strictEqual(agreed.lines.at(-1), 'asks: 0');
    const raw = agreed.sel('raw.json');
    assert.deepStrictEqual([raw.rules, raw.agents, raw.hooks, raw.plugins], [[], [], [], []], 'a layer still to be walked is empty');
    assert.ok(raw.skills?.includes('dotnet') && !raw.skills.includes('csharp'));
    assert.deepStrictEqual(agreed.sel('dropped.json').rules, ['csharp-conventions']);

    const quiet = run(dir, 'init', 'drop csharp skill', ['--selection', '$D/raw.json']);
    assert.strictEqual(quiet.lines.at(-1), 'asks: 0', 'an untouched second call');
    fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify({ ...raw, rules: ['csharp-conventions'] }));
    const clash = run(dir, 'init', 'drop csharp skill', ['--selection', '$D/raw.json']);
    assert.deepStrictEqual(clash.lines.slice(-2), ['ask clash: rule csharp-conventions - needs skill csharp, which your line drops', 'asks: 1']);
    assert.ok(clash.files.includes('raw.json'), 'the walk\'s picks stay while its ask is open');
    assert.deepStrictEqual(run(dir, 'init', 'drop csharp skill', ['--selection', '$D/raw.json', '--refused', 'clash']).sel('raw.json').rules, []);
});

test('init: \'The later answer\' keeps the pick and drops the typed row out of the line', () =>
{
    const dir = folder();
    run(dir, 'init', 'drop csharp skill');
    const raw = run(dir, 'init', 'drop csharp skill', ['--agreed', 'takes']).sel('raw.json');
    fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify({ ...raw, rules: ['csharp-conventions'] }));
    run(dir, 'init', 'drop csharp skill', ['--selection', '$D/raw.json']);
    const later = run(dir, 'init', 'drop csharp skill', ['--selection', '$D/raw.json', '--agreed', 'clash']);
    assert.strictEqual(later.lines.at(-1), 'asks: 0', later.lines.join('\n'));
    assert.deepStrictEqual([later.sel('raw.json').rules, later.sel('dropped.json').skills], [['csharp-conventions'], []]);
    // The two agents agreed for that drop alone are still unpicked, and the result says so.
    assert.deepStrictEqual(starts(later, 'still '), ['still out: agent aspnet-implementer, agent aspnet-verifier - agreed for a drop your answer took out']);
    assert.deepStrictEqual(starts(run(dir, 'init', 'drop csharp skill', ['--selection', '$D/raw.json']), 'still '), starts(later, 'still '), 'and each later call');
});

test('init: a needed row added for an item the later answer takes out stays picked, and the result says so', () =>
{
    const dir = folder();
    // The sqlite skill settles the skills layer, so the need of the typed agent is asked there.
    const words = 'add sqlite skill wpf-verifier agent';
    const first = run(dir, 'init', words);
    assert.ok(first.lines.includes('ask needs: skill dotnet-wpf - agent wpf-verifier'), first.lines.join('|'));
    const raw = run(dir, 'init', words, ['--agreed', 'needs']).sel('raw.json');
    fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify({ ...raw, agents: (raw.agents ?? []).filter((a) => a !== 'wpf-verifier') }));
    const clash = run(dir, 'init', words, ['--selection', '$D/raw.json']);
    assert.ok(starts(clash, 'ask clash: ').length === 1 && starts(clash, 'still ').length === 0, clash.lines.join('|'));
    const later = run(dir, 'init', words, ['--selection', '$D/raw.json', '--agreed', 'clash']);
    assert.ok(later.sel('raw.json').skills?.includes('dotnet-wpf'));
    assert.deepStrictEqual(starts(later, 'still '), ['still in: skill dotnet-wpf - added for an item your answer took out']);
});

test('init in a child: a parent row the line drops goes to ignores.txt and to no selection', () =>
{
    const dir = folder({ 'parent.json': readBack('aspnet') });
    const inherited = ['--inherited', '$D/parent.json'];
    assert.strictEqual(run(dir, 'init', 'drop csharp skill', inherited).lines[1], 'drop: skill csharp - from root');
    const r = run(dir, 'init', 'drop csharp skill', [...inherited, '--agreed', 'takes']);
    assert.deepStrictEqual(r.read('ignores.txt')?.trimEnd().split('\n').sort(), ['agent aspnet-implementer', 'agent aspnet-verifier', 'rule csharp-conventions', 'skill csharp']);
    assert.deepStrictEqual(r.sel('raw.json').skills, [], 'what the parent holds is no pick of the child');
});

test('validate: the accepted file, a second call over the later answers, and both answers of a clash', () =>
{
    const base = readBack('aspnet', ['csharp-conventions', 'aspnet-solution-designer', 'aspnet-implementer', 'aspnet-verifier']);
    const go = (answer: string): Ran =>
    {
        const dir = folder({ 'installed.json': base });
        const first = run(dir, 'validate', 'drop dotnet-testing skill');
        assert.deepStrictEqual([first.read('accepted.txt'), first.files], ['- skill dotnet-testing\n', ['accepted.txt', 'typed.json']], first.lines.join('\n'));
        fs.appendFileSync(path.join(dir, 'accepted.txt'), '+ rule csharp-conventions\n+ plugin typescript-lsp global\n');
        const second = run(dir, 'validate', 'drop dotnet-testing skill', ['--accepted', '$D/accepted.txt']);
        assert.ok(second.lines.includes('ask clash: rule csharp-conventions - needs skill dotnet-testing, which your line drops'), second.lines.join('\n'));
        return run(dir, 'validate', 'drop dotnet-testing skill', ['--accepted', '$D/accepted.txt', answer, 'clash']);
    };
    assert.strictEqual(go('--refused').read('accepted.txt'), '- skill dotnet-testing\n+ plugin typescript-lsp global\n');
    assert.strictEqual(go('--agreed').read('accepted.txt'), '+ rule csharp-conventions\n+ plugin typescript-lsp global\n');
});

test('update: the flags, with an offer taken beside the line', () =>
{
    const dir = folder({ 'installed.json': readBack('aspnet'), 'accepted.txt': '' });
    assert.deepStrictEqual(run(dir, 'update', 'add sqlite skill').lines, ['settled: skills', 'add: skill sqlite', 'flags: --add "skill sqlite"', 'asks: 0']);
    assert.strictEqual(run(dir, 'update', 'add sqlite skill', ['--accepted', '$D/accepted.txt']).lines.at(-1), 'asks: 0');
    fs.writeFileSync(path.join(dir, 'accepted.txt'), '+ skill npm\n');
    assert.strictEqual(run(dir, 'update', 'add sqlite skill', ['--accepted', '$D/accepted.txt']).lines.at(-2), 'flags: --add "skill sqlite" --add "skill npm"');
    assert.deepStrictEqual(run(folder({ 'installed.json': readBack('aspnet') }), 'update', 'drop rule markdown-docs').lines, ['settled: rules', 'locked: rule markdown-docs - every install carries it', 'flags: none', 'asks: 0']);
});

test('uninstall: what goes with a drop is told, and a line with nothing to remove writes no set', () =>
{
    const r = run(folder({ 'installed.json': readBack('wpf') }), 'uninstall', 'dotnet-wpf skill');
    assert.deepStrictEqual(starts(r, 'takes: '), ['wpf-conventions', 'wpf-implementer', 'wpf-solution-designer', 'wpf-verifier']
        .map((n) => `takes: ${n === 'wpf-conventions' ? 'rule' : 'agent'} ${n} - requires skill dotnet-wpf`), r.lines.join('\n'));
    assert.strictEqual(r.lines.at(-1), 'asks: 0');
    assert.deepStrictEqual(r.sel('dropped.json').skills, ['dotnet-wpf']);
    assert.strictEqual(r.sel('dropped.json').agents?.length, 3);
    const none = run(folder({ 'installed.json': readBack('wpf') }), 'uninstall', 'sqlite');
    assert.deepStrictEqual([none.lines, none.files], [['settled: skills', 'already: skill sqlite', 'asks: 0'], ['typed.json']]);
});

const AREAS: [string, string][] = [['skills agents', '1,2'], ['1,2', '1,2'], ['all', '1,2,3,4,5,6,7,8'], ['environment', '6'], ['sqlite', '1'], ['sqlite skill docs', '1,8'], ['angular-conventions', '1,3']];
test('status: the areas its words name', () =>
{
    const dir = folder();
    for (const [words, areas] of AREAS) assert.deepStrictEqual(run(dir, 'status', words).lines, [`areas: ${areas}`], words);
    assert.deepStrictEqual([run(dir, 'status', 'zzz').code, run(dir, 'status', 'zzz').err.split('\n')[1]], [2, '\'zzz\' is no area and no item']);
});

test('answer: a text typed beside the options, as the words it puts in the line or as no answer', () =>
{
    const answer = (...args: string[]) => spawnSync(process.execPath, [CLI, 'answer', ...args], { encoding: 'utf8' });
    for (const [text, out] of [['csharp', 'pick: csharp skill'], ['CSharp', 'pick: csharp skill'], ['angular-conventions', 'pick: angular-conventions'], ['not sure', 'no answer'], ['csharp skill', 'no answer'], ['csharpp', 'no answer']] as const)
        assert.deepStrictEqual([answer('--asked', 'csharpp', '--typed', text).stdout, text], [`${out}\n`, text]);
    const r = answer('--asked', 'csharpp');
    assert.deepStrictEqual([r.status, r.stderr], [2, 'typed-selection: answer needs --asked <name> --typed "<text>"\n']);
});

const STOPS: [string, string, string[], number, RegExp][] = [
    ['configure', 'add', [], 2, /^usage: \/alfred-code:configure \[--docs-versioning git\|local\] \[add\|drop <names> \[<layer>\] \.\.\.\]\n'add' names no item$/],
    ['configure', '', [], 2, /\nno item is named$/],
    ['uninstall', 'add sqlite', [], 2, /^usage: \/alfred-code:uninstall .*\nuninstall adds nothing - \/alfred-code:configure adds an item$/],
    ['configure', 'add sqlite', ['--agreed', 'all'], 2, /^typed-selection: --agreed wants needs\|takes\|clash, got 'all'$/],
    ['remove', 'add sqlite', [], 2, /^typed-selection: --for wants /],
];
for (const [command, words, extra, code, err] of STOPS)
    test(`exit ${code}: ${command} '${words}' ${extra.join(' ')}`, () =>
    {
        const r = run(folder({ 'installed.json': readBack(null) }), command, words, extra);
        assert.deepStrictEqual([r.code, r.files], [code, []]);
        assert.match(r.err, err);
    });
test('a typed.json of another shape is one plain line, and every read that fails names this script', () =>
{
    const memory = { version: 1, for: 'configure', open: { needs: [], takes: [], clash: [] }, agreed: [], out: [], left: [], settled: null };
    for (const wrong of [{ open: undefined }, { open: { needs: [], takes: {}, clash: [] } }, { open: { needs: [], takes: [{}], clash: [] } }, { agreed: 'x' }, { out: [null] }, { left: {} }])
    {
        const r = run(folder({ 'installed.json': readBack(null), 'typed.json': { ...memory, ...wrong } }), 'configure', 'add sqlite skill');
        assert.strictEqual(r.code, 1, JSON.stringify(wrong));
        assert.match(r.err, /^typed-selection: .*typed\.json is no memory of this command[^\n]*$/, JSON.stringify(wrong));
    }
    const bad = run(folder({ 'installed.json': '{' }), 'configure', 'add sqlite skill');
    assert.match(bad.err, /^typed-selection: cannot read --installed /);
});
test('a hook drop where the read-back found no hooks layer', () =>
{
    const dir = folder({ 'installed.json': { ...readBack(null), answered: { hooks: false, agents: true } } });
    const hook = HOOKS.find((h) => !LOCKED_HOOKS.includes(h)) as string;
    const r = run(dir, 'configure', `drop ${hook} hook`);
    assert.strictEqual(r.code, 0, r.err);
    assert.deepStrictEqual(starts(r, 'drop: '), []);
    assert.ok(r.lines.some((l) => l.startsWith('plan answered: hooks=no')), r.lines.join('|'));
    assert.deepStrictEqual(r.sel('dropped.json').hooks, []);
    assert.ok(r.sel('raw.json').hooks?.includes(hook));
});

test('a read-back that cannot be read: exit 1 with its reason, and no file is written', () =>
{
    for (const files of [{}, { 'installed.json': '{' }, { 'installed.json': '[]' }] as Record<string, unknown>[])
    {
        const r = run(folder(files), 'configure', 'add sqlite');
        assert.deepStrictEqual([r.code, r.files], [1, []]);
        assert.match(r.err, /cannot read --installed /);
    }
});

// A joined child, by the records the installer reads: the child names the folder above, and that folder, which holds an install, lists it.
function child(listed = true, installed = true): string
{
    const top = folder();
    const dir = path.join(top, 'api');
    fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.alfred', 'workspace.json'), JSON.stringify({ parent: '..' }));
    fs.mkdirSync(path.join(top, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(top, '.alfred', 'workspace.json'), JSON.stringify({ children: listed ? ['api'] : [] }));
    if (installed) { fs.mkdirSync(path.join(top, '.claude'), { recursive: true }); fs.writeFileSync(path.join(top, '.claude', 'alfred-code.stamp'), ''); }
    return dir;
}
const inChild = (dir: string, command: string, words: string, env: Record<string, string> = {}, more: string[] = []): { code: number | null; out: string; err: string; files: string[] } =>
{
    fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ ...readBack(null), root: dir }));
    fs.rmSync(path.join(dir, 'typed.json'), { force: true });
    const r = spawnSync(process.execPath, [CLI, '--for', command, '--words', words, '--installed', path.join(dir, 'installed.json'), ...more, '--out', path.join(dir, 'typed.json')], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_WORKSPACE: '1', ...env } });
    return { code: r.status, out: r.stdout.trimEnd(), err: r.stderr.trim(), files: fs.readdirSync(dir).filter((f) => !['.alfred', 'installed.json'].includes(f)) };
};

test('a joined child: a drop with no --inherited stops with nothing written, an add goes on and says the parent was not read', () =>
{
    const dir = child();
    for (const command of ['configure', 'update', 'validate', 'uninstall'])
    {
        const words = command === 'uninstall' ? 'csharp-conventions rule' : 'drop csharp-conventions rule';
        const r = inChild(dir, command, words);
        assert.deepStrictEqual([r.code, r.out, r.files], [1, '', []], command);
        assert.strictEqual(r.err, 'typed-selection: the parent at .. was not read, so the drop in your line is not settled - nothing was changed. Read the parent\'s set as typed-change.md says and pass --inherited; if that read fails, run the command with no drop.', command);
    }
    const added = inChild(dir, 'configure', 'add sqlite skill');
    assert.strictEqual(added.code, 0, added.err);
    assert.strictEqual(added.out.split('\n').at(-1), 'asks: 0');
    assert.strictEqual(added.err, '!! inherited: the parent at .. was not read - its rows are not marked from root');
});

test('a joined child whose parent record cannot be parsed: a drop stops, an add says so', () =>
{
    const dir = child();
    fs.writeFileSync(path.join(dir, '..', '.alfred', 'workspace.json'), '{ "children": [');
    const r = inChild(dir, 'configure', 'drop sqlite skill');
    assert.deepStrictEqual([r.code, r.out, r.files], [1, '', []], r.err);
    assert.strictEqual(r.err, 'typed-selection: the parent\'s record ../.alfred/workspace.json is not valid JSON, so the drop in your line is not settled - nothing was changed. Fix that file by hand and type the command again, or run it with no drop.');
    const added = inChild(dir, 'configure', 'add sqlite skill');
    assert.deepStrictEqual([added.code, added.err], [0, '!! inherited: the parent at .. was not read - its rows are not marked from root']);
});

test('a child whose own record cannot be parsed: a drop stops and names that file, with --inherited too, and an add says so', () =>
{
    const dir = child();
    fs.writeFileSync(path.join(dir, '.alfred', 'workspace.json'), '{ "parent": ');
    fs.writeFileSync(path.join(dir, 'parent.json'), JSON.stringify(readBack('aspnet')));
    const said = 'typed-selection: this project\'s record .alfred/workspace.json is not valid JSON, so the drop in your line is not settled - nothing was changed. Fix that file by hand and type the command again, or run it with no drop.';
    for (const more of [[], ['--inherited', path.join(dir, 'parent.json')]])
    {
        const r = inChild(dir, 'configure', 'drop sqlite skill drop csharp-conventions rule', {}, more);
        assert.deepStrictEqual([r.code, r.out, r.files.filter((f) => f !== 'parent.json')], [1, '', []], r.err);
        assert.strictEqual(r.err, said);
    }
    const added = inChild(dir, 'configure', 'add sqlite skill');
    assert.deepStrictEqual([added.code, added.err], [0, '!! inherited: .alfred/workspace.json is not valid JSON - no row is marked from root']);
});

// A record that reads as nothing is broken too: the child cannot be told from a project with no parent.
test('a child whose own record is empty or names a parent that is no text: a drop stops and names that file', () =>
{
    const said = 'typed-selection: this project\'s record .alfred/workspace.json names no parent it can be read for (WHY), so the drop in your line is not settled - nothing was changed. Fix that file by hand and type the command again, or run it with no drop.';
    for (const [body, why] of [['', 'it is empty'], [' \n', 'it is empty'], ['\uFEFF', 'it is empty'], ['{"parent":5}', 'its parent is no path'], ['{"parent":null}', 'its parent is no path'], ['{"parent":["..",".."]}', 'its parent is no path'], ['{"role":"standalone","parent":5}', 'its parent is no path']] as const)
    {
        const dir = child();
        fs.writeFileSync(path.join(dir, '.alfred', 'workspace.json'), body);
        const r = inChild(dir, 'configure', 'drop csharp-conventions rule');
        assert.deepStrictEqual([r.code, r.out, r.files], [1, '', []], `${body}: ${r.err}`);
        assert.strictEqual(r.err, said.replace('WHY', why), body);
        assert.strictEqual(inChild(dir, 'configure', 'add sqlite skill').code, 0, body);
    }
    // A record with no parent key at all is a project with no parent.
    const dir = child();
    fs.writeFileSync(path.join(dir, '.alfred', 'workspace.json'), '{}');
    assert.deepStrictEqual([inChild(dir, 'configure', 'drop sqlite skill').code], [0]);
});

test('a record that cannot be read is told by its read error, the child\'s own and the parent\'s', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    for (const [whose, rel] of [['this project\'s record', '.alfred/workspace.json'], ['the parent\'s record', '../.alfred/workspace.json']] as const)
    {
        const dir = child();
        const file = path.join(dir, ...rel.split('/'));
        fs.chmodSync(file, 0o000);
        const r = inChild(dir, 'configure', 'drop sqlite skill');
        fs.chmodSync(file, 0o600);
        assert.deepStrictEqual([r.code, r.out, r.files], [1, '', []], r.err);
        assert.strictEqual(r.err, `typed-selection: ${whose} ${rel} could not be read (EACCES), so the drop in your line is not settled - nothing was changed. Fix that file by hand and type the command again, or run it with no drop.`);
    }
});

// Only 'not found' is no install: a stamp that cannot be looked at may be there.
test('a parent whose stamp cannot be looked at: a drop stops', { skip: process.platform === 'win32' }, () =>
{
    const dir = child(true, false);
    fs.mkdirSync(path.join(dir, '..', '.claude'), { recursive: true });
    const stamp = path.join(dir, '..', '.claude', 'alfred-code.stamp');
    fs.symlinkSync(stamp, stamp);
    const r = inChild(dir, 'configure', 'drop sqlite skill');
    assert.deepStrictEqual([r.code, r.out, r.files], [1, '', []], r.err);
    assert.strictEqual(r.err, 'typed-selection: the parent at .. could not be checked (ELOOP), so the drop in your line is not settled - nothing was changed. Fix what refuses the read of that folder and type the command again, or run it with no drop.');
});

test('no parent, a parent with no install,one that does not list the folder, and the switch off: a drop runs as before', () =>
{
    const alone = folder();
    for (const [name, dir, env] of [['no record', alone, {}], ['no install above', child(true, false), {}], ['not listed', child(false), {}], ['switch off', child(), { ALFRED_CODE_WORKSPACE: '0' }]] as const)
    {
        const r = inChild(dir, 'configure', 'drop sqlite skill', env);
        assert.deepStrictEqual([r.code, r.err], [0, ''], name);
    }
});
