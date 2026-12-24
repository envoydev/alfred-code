// quality-run.js and the real paths: a target and a hold are what the file system opens, a run belongs to the root it was
// planned under, and a run with no session id says so.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { realLong } from '../scripts/test-paths.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'quality-run.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'quality-real-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ALFRED_CODE_|^CLAUDE_|^GIT_/.test(k)));
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const install = (dir: string, record: object | null = null): string =>
{
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    put(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 3.29.0\n');
    if (record) put(path.join(dir, '.alfred', 'workspace.json'), JSON.stringify(record));
    return dir;
};
const link = (to: string, at: string): void => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(to, at, 'junction'); };
let seq = 0;
const box = (): string => path.join(TMP, `b-${seq++}`);
const acct = path.join(TMP, 'acct');
for (const sid of ['s1', 's2']) put(path.join(acct, 'projects', 'p', `${sid}.jsonl`), '{}\n');
const run = (cwd: string, sid: string, args: string[], env: Record<string, string> = {}) =>
{
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...BASE_ENV, CLAUDE_CONFIG_DIR: acct, CLAUDE_CODE_SESSION_ID: sid, ...env } });
    return { code: r.status, out: r.stdout.trim().split('\n'), err: r.stderr.trim() };
};
const loop = (raw: string): string[] => ['plan', '--skill', 'loop', '--', raw];
const idOf = (out: string[]): string => String(out.find((l) => l.startsWith('run: '))).slice(5);
// Windows folds `..` as text before it reads a link, so the file it opens is the folded one.
const POSIX = { skip: process.platform === 'win32' };

test('a target is judged and printed as the file the file system opens', POSIX, () =>
{
    const dir = box();
    const root = install(path.join(dir, 'ws'), { children: ['app'], includedChildren: ['app'] });
    const app = install(path.join(root, 'app'), { parent: '..' });
    put(path.join(dir, 'outside', 'a.js'), '');
    fs.mkdirSync(path.join(dir, 'outside', 'sub'), { recursive: true });
    put(path.join(app, 'a.js'), '');
    link(path.join(dir, 'outside', 'sub'), path.join(app, 'link'));
    const out = run(root, 's1', loop('code app link/../a.js'));
    assert.deepStrictEqual([out.code, /is outside the project/.test(out.err)], [2, true], out.out.join('\n'));
    assert.match(run(root, 's1', loop('code app link/../*.js')).err, /is outside the project/, 'a glob behind a link too');
    put(path.join(app, 'lib', 'b.js'), '');
    fs.mkdirSync(path.join(app, 'lib', 'deep'));
    link(path.join(app, 'lib', 'deep'), path.join(app, 'in'));
    assert.match(run(root, 's1', loop('code app in/../b.js')).out.join('\n'), /\| target lib\/b\.js(?: \||$)/m);
});

test('a joined project that is a link is held from its real folder, and the other way round', () =>
{
    for (const first of ['root', 'real'])
    {
        const dir = box();
        const real = install(path.join(dir, 'elsewhere'), { parent: '..' });
        const root = install(path.join(dir, 'ws'), { children: ['linked'], includedChildren: ['linked'] });
        link(real, path.join(root, 'linked'));
        const [one, two] = first === 'root' ? [[root, loop('code linked')], [real, loop('code .')]] as const : [[real, loop('code .')], [root, loop('code linked')]] as const;
        const taken = run(one[0], 's1', [...one[1]]);
        assert.strictEqual(taken.code, 0, taken.err);
        const held = run(two[0], 's2', [...two[1]]);
        assert.match(held.err, /is held by another session \(s1\)/, `${first} first: ${held.out.join('\n')}`);
        // Ended, it holds nothing.
        const id = idOf(taken.out);
        assert.strictEqual(run(one[0], 's1', ['set', id, '1', 'skipped']).code, 0);
        assert.strictEqual(run(two[0], 's2', [...two[1]]).code, 0, `${first} first, ended`);
    }
});

test('a run is refused under another root that shares its data folder, and an older run file is read as this root\'s', () =>
{
    const dir = box();
    const [one, two] = [install(path.join(dir, 'one')), install(path.join(dir, 'two'))];
    const env = { ALFRED_CODE_DATA_PATH: path.join(dir, 'data') };
    const id = idOf(run(one, 's1', loop('code'), env).out);
    assert.strictEqual(run(one, 's1', ['release', id], env).code, 0);
    for (const args of [['resume', '--skill', 'loop', '--', 'resume'], ['resume', '--skill', 'loop', '--', 'resume anyway'], ['next', id], ['set', id, '1', '--baseline', 'abcdef1']])
    {
        const got = run(two, 's2', args, env);
        assert.strictEqual(got.code, 2, `${args.join(' ')}: ${got.out.join('\n')}`);
        assert.ok(got.err.includes(id) && got.err.includes(one), `${args.join(' ')}: ${got.err}`);
    }
    // Its own root goes on, and a run of the second one is its own.
    assert.strictEqual(run(one, 's1', ['resume', '--skill', 'loop', '--', 'resume'], env).code, 0);
    assert.strictEqual(run(two, 's2', loop('code'), env).code, 0, 'another root\'s run holds nothing here');
    const file = path.join(env.ALFRED_CODE_DATA_PATH, 'state', 'quality-runs', `${id}.json`);
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete old.home;
    old.root = path.join(dir, 'gone');
    fs.writeFileSync(file, JSON.stringify(old));
    assert.strictEqual(run(one, 's1', ['next', id], env).code, 0);
});

test('a plan with no session id says that nothing tells two sessions apart', () =>
{
    const root = install(box());
    const note = /^note: no session id/m;
    assert.match(run(root, '', loop('code')).out.join('\n'), note);
    assert.doesNotMatch(run(install(box()), 's1', loop('code')).out.join('\n'), note);
});

test('a linked project whose real folder cannot be written is planned, and the call says who cannot see it', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) =>
{
    const dir = box();
    const real = install(path.join(dir, 'elsewhere'), { parent: '..' });
    const root = install(path.join(dir, 'ws'), { children: ['app', 'linked'], includedChildren: ['app', 'linked'] });
    install(path.join(root, 'app'), { parent: '..' });
    link(real, path.join(root, 'linked'));
    fs.mkdirSync(path.join(real, '.alfred', 'state'), { recursive: true });
    fs.chmodSync(path.join(real, '.alfred', 'state'), 0o555);
    t.after(() => fs.chmodSync(path.join(real, '.alfred', 'state'), 0o755));
    const got = run(root, 's1', loop('code app, linked'));
    const said = got.out.join('\n');
    assert.strictEqual(got.code, 0, got.err);
    assert.doesNotMatch(said, /was not written/);
    assert.strictEqual(said.split(`a session in ${real} cannot see this run`).length, 2, said);
    assert.strictEqual(run(root, 's1', ['next', idOf(got.out)]).code, 0);
});

test('a moved project whose old path stands again keeps its open run', () =>
{
    const dir = box();
    const old = install(path.join(dir, 'two'));
    const id = idOf(run(old, 's1', loop('code')).out);
    const moved = path.join(dir, 'two-old');
    fs.renameSync(old, moved);
    install(old);
    const got = run(moved, 's1', ['next', id]);
    assert.strictEqual(got.code, 0, got.err);
});
