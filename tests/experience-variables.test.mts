// The two experience values (habits-dev-time): one bound, two ways in, and a report that never prints the text.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import environment from '../meta/environment.json' with { type: 'json' };
import * as layout from '../stack/hooks/layout.mts';
import * as variables from '../scripts/install/variables.mts';
import { realLong } from '../scripts/test-paths.mts';
import { envRows } from '../scripts/variables-env.mts';
import { configureView, validateView } from '../scripts/variables-env/view.mts';
import { heldValues } from './variables-fixture.mts';
import { putWorkspace } from './workspace-fixture.mts';

const DEV = 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE';
const PROJECT = 'ALFRED_CODE_PROJECT_EXPERIENCE';
const CLI = path.join(import.meta.dirname, '..', 'scripts', 'variables.js');
const TEXT = 'Back-end developer, 11 years';
const SHELL_TEXT = `\u0432\u043E\u0441\u0435\u043C\u044C \u0440\u043E\u043A\u0456\u0432, it's 8 years, $(id) \`id\` "quoted"`;

interface Box { root: string; env: NodeJS.ProcessEnv; file: string; run: (...args: string[]) => { status: number | null; out: string; err: string }; json: (data: unknown) => void }
function box(t: TestContext, { git = true, scope = 'project' }: { git?: boolean; scope?: string } = {}): Box
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ac-exp-')));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const root = path.join(dir, 'p');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'acct'));
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), `sha: x\nscope: ${scope}\n`);
    if (git) execFileSync('git', ['init', '-q'], { cwd: root });
    if (git) fs.writeFileSync(path.join(root, '.gitignore'), '.claude/settings.local.json\n');
    const env = { PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: path.join(dir, 'acct'), SYSTEMROOT: process.env.SYSTEMROOT };
    const file = path.join(dir, 'experience.json');
    return { root, env, file,
        run: (...args) => { const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env }); return { status: r.status, out: r.stdout, err: r.stderr }; },
        json: (data) => fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)) };
}
const held = (b: Box): Record<string, string> => heldValues(path.join(b.root, '.alfred'));
const meta = (name: string): string => path.join(import.meta.dirname, '..', 'meta', name);
const rowsOf = (b: Box) => envRows({ root: b.root, catalog: meta('environment.json'), migrations: meta('migrations.json'), env: b.env, run: () => ({ status: 1, stdout: '', stderr: '' }) });
const local = (b: Box, env: Record<string, string>): void => fs.writeFileSync(path.join(b.root, '.claude', 'settings.local.json'), `${JSON.stringify({ env }, null, 2)}\n`);

test('experience: the bound is one line of 1 to 200 characters, counted by character', () =>
{
    for (const ok of ['x', 'y'.repeat(200), '\u{1F600}'.repeat(200), 'unknown', SHELL_TEXT]) assert.strictEqual(layout.experienceProblem(ok), null, ok);
    assert.strictEqual(layout.experienceProblem('y'.repeat(201)), 'it has 201 characters, over 200');
    for (const empty of ['', '   ', 7, null]) assert.strictEqual(layout.experienceProblem(empty), 'it holds no text');
    for (const control of ['a\nb', 'a\tb', 'a\u0007b', 'a\x9bb', 'a\u202ab', 'a\u202eb', 'a\u2066b', 'a\u2069b']) assert.strictEqual(layout.experienceProblem(control), 'it holds a line break or a control character', JSON.stringify(control));
    assert.strictEqual(layout.experienceProblem('a\u200db \u202f c'), null, 'a joiner and a narrow space are text');
});

test('experience: a report shows a length, unknown or absent', () =>
{
    assert.deepStrictEqual(['', 'unknown', TEXT].map(layout.experienceShown), ['absent', 'unknown', 'set (28 chars)']);
});

test('experience: the catalog holds both keys, never seeded, never in the walk\'s own rows', () =>
{
    for (const key of layout.EXPERIENCE_KEYS)
    {
        const row = environment.env.find((r) => r.key === key);
        assert.deepStrictEqual([row?.default, row?.ask, row?.seed, row?.validate], ['', false, false, { type: 'text', max: 200 }], key);
        assert.ok(String(row?.what).length <= 600, `${key}: 'what' stays under 600 characters`);
    }
});

test('set --from: both values land in the variables file, the shell characters as typed', (t) =>
{
    const b = box(t);
    b.json({ [DEV]: SHELL_TEXT, [PROJECT]: '5 years' });
    const r = b.run('set', '--root', b.root, '--scope', 'project', '--from', b.file);
    assert.strictEqual(r.status, 0, r.err);
    assert.deepStrictEqual(held(b), { [DEV]: SHELL_TEXT, [PROJECT]: '5 years' });
    assert.ok(!(r.out + r.err).includes('8 years,'), r.out);
    const raw = JSON.parse(fs.readFileSync(path.join(b.root, '.alfred', 'variables.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(raw).sort(), ['DevelopmentExperience', 'ProjectExperience']);
});

for (const [name, data, why] of [
    ['a text that is no JSON', '{', 'experience.json is not valid JSON'],
    ['a list', [TEXT], 'experience.json is not a JSON object'],
    ['no key', {}, 'experience.json names no key'],
    ['another key', { [DEV]: TEXT, ALFRED_CODE_HISTORY: '3' }, 'names another key'],
    ['a value over the bound', { [DEV]: TEXT, [PROJECT]: 'y'.repeat(201) }, `${PROJECT}: it has 201 characters, over 200`],
    ['an empty value', { [DEV]: '' }, `${DEV}: it holds no text`],
    ['a line break', { [DEV]: 'a\nb' }, `${DEV}: it holds a line break or a control character`],
] as const)
{
    test(`set --from: ${name} writes nothing`, (t) =>
    {
        const b = box(t);
        b.json(data);
        const r = b.run('set', '--root', b.root, '--from', b.file);
        assert.strictEqual(r.status, 1, r.out);
        assert.ok(r.err.includes(why) && r.err.includes('nothing written'), r.err);
        assert.ok(!r.err.includes(TEXT), r.err);
        assert.ok(!fs.existsSync(path.join(b.root, '.alfred', 'variables.json')));
    });
}

test('set --from: a missing file, and a pair or --mine beside the flag', (t) =>
{
    const b = box(t);
    assert.strictEqual(b.run('set', '--root', b.root, '--from', path.join(b.root, 'none.json')).status, 1);
    b.json({ [DEV]: TEXT });
    for (const extra of [['ALFRED_CODE_HISTORY=3'], ['--mine']]) assert.strictEqual(b.run('set', '--root', b.root, '--from', b.file, ...extra).status, 2, extra.join());
});

test('set: a typed experience value is refused with the way in, and the empty word removes it', (t) =>
{
    const b = box(t);
    for (const key of layout.EXPERIENCE_KEYS)
    {
        const r = b.run('set', '--root', b.root, '--scope', 'project', `${key}=${TEXT}`);
        assert.strictEqual(r.status, 1);
        assert.ok(r.err.includes('--from <file>') && !r.err.includes(TEXT), r.err);
    }
    b.json({ [DEV]: TEXT });
    assert.strictEqual(b.run('set', '--root', b.root, '--scope', 'project', '--from', b.file).status, 0);
    assert.strictEqual(b.run('set', '--root', b.root, '--scope', 'project', `${DEV}=`).status, 0);
    assert.deepStrictEqual(held(b), {});
});

test('set: the empty word repairs a value over the bound and leaves the other pairs of the call written', (t) =>
{
    const b = box(t);
    fs.mkdirSync(path.join(b.root, '.alfred'));
    fs.writeFileSync(path.join(b.root, '.alfred', 'variables.json'), JSON.stringify({ DevelopmentExperience: 'z'.repeat(201) }));
    const r = b.run('set', '--root', b.root, '--scope', 'project', `${DEV}=`, 'ALFRED_CODE_HISTORY=5');
    assert.strictEqual(r.status, 0, r.err);
    assert.deepStrictEqual(held(b), { ALFRED_CODE_HISTORY: '5' });
});

for (const tracked of [false, true]) test(`set --from: a developer's own value never takes the team's write, and the line shows its length alone (variables file ${tracked ? 'tracked' : 'not yet there'})`, (t) =>
{
    const b = box(t);
    local(b, { [DEV]: 'my own secret years' });
    if (tracked)
    {
        fs.mkdirSync(path.join(b.root, '.alfred'));
        fs.writeFileSync(path.join(b.root, '.alfred', 'variables.json'), '{ "History": "3" }\n');
        execFileSync('git', ['add', '-f', '.alfred/variables.json'], { cwd: b.root });
    }
    b.json({ [DEV]: TEXT });
    const r = b.run('set', '--root', b.root, '--scope', 'project', '--from', b.file);
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(held(b)[DEV], TEXT);
    assert.ok(r.out.includes('still wins here - set (19 chars)'), r.out);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(b.root, '.claude', 'settings.local.json'), 'utf8')).env[DEV], 'my own secret years');
    assert.ok(!(r.out + r.err).includes('my own'), r.out);
});

test('recommend --experience agrees with what set does: yes, git ignores the file, local scope', (t) =>
{
    const yes = box(t);
    assert.strictEqual(yes.run('recommend', '--root', yes.root, '--scope', 'project', '--experience').out, 'experience: team yes\n');
    const no = box(t);
    fs.appendFileSync(path.join(no.root, '.gitignore'), '.alfred/\n');
    assert.match(no.run('recommend', '--root', no.root, '--scope', 'project', '--experience').out, /^experience: team no - git ignores \.alfred\/variables\.json here\n$/);
    no.json({ [DEV]: TEXT });
    const r = no.run('set', '--root', no.root, '--scope', 'project', '--from', no.file);
    assert.strictEqual(r.status, 1);
    assert.match(r.out, /git ignores .* here, so the team would never see the value - not written/);
    assert.ok(!fs.existsSync(path.join(no.root, '.claude', 'settings.local.json')), 'nothing falls back to the developer\'s file');
    const at = box(t, { scope: 'local' });
    assert.match(at.run('recommend', '--root', at.root, '--experience').out, /^experience: team no - a local install/);
    assert.strictEqual(at.run('recommend', '--root', at.root, '--child', '--experience').status, 2);
});

test('reports: show, env, and both views print a length, never the text', (t) =>
{
    const b = box(t);
    b.json({ [DEV]: TEXT, [PROJECT]: 'unknown' });
    b.run('set', '--root', b.root, '--scope', 'project', '--from', b.file);
    const show = b.run('show', '--root', b.root).out;
    assert.ok(show.includes(`${DEV}=set (28 chars) (`) && show.includes(`${PROJECT}=unknown (`), show);
    const read = rowsOf(b);
    const row = (key: string) => read.rows.find((r) => r.key === key);
    assert.deepStrictEqual([row(DEV)?.state, row(DEV)?.value, row(DEV)?.notServed], ['ok', 'set (28 chars)', 'asked by the experience ask']);
    for (const text of [show, validateView(read), configureView(read), JSON.stringify(read)]) assert.ok(!text.includes(TEXT), text);
});

test('reports: a hand-typed value over the bound is INVALID, by its length', (t) =>
{
    const b = box(t);
    local(b, { [DEV]: 'z'.repeat(201) });
    const read = rowsOf(b);
    const row = read.rows.find((r) => r.key === DEV);
    assert.deepStrictEqual([row?.state, row?.value], ['invalid', 'set (201 chars)']);
    assert.ok(!JSON.stringify(read).includes('zzz'));
    const line = validateView(read).split('\n').find((l) => l.includes(DEV)) ?? '';
    assert.ok(line.includes('INVALID') && line.includes(`${DEV}=`), line);
});

test('the loader: the time with one project is never taken from a workspace parent, the years of work are', (t) =>
{
    const b = box(t, { git: false });
    const child = path.join(b.root, 'api');
    fs.mkdirSync(path.join(child, '.alfred'), { recursive: true });
    fs.mkdirSync(path.join(child, '.claude'));
    fs.mkdirSync(path.join(b.root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(b.root, '.alfred', 'variables.json'), JSON.stringify({ DevelopmentExperience: TEXT, ProjectExperience: '5 years' }));
    putWorkspace(b.root, { children: ['api'] });
    putWorkspace(child, { parent: '..' });
    const got = layout.variablesOf(child, { env: b.env }).values;
    assert.deepStrictEqual([got[DEV], got[PROJECT]], [TEXT, undefined]);
    assert.ok(variables.show(child, { env: b.env }).some((r) => r.key === DEV));
});
