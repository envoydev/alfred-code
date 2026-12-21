// The conversion core (spec 2026-12-21-variables-json-design.md, 'The update step'): a 3.28.0 `.variables` (dotenv) becomes variables.json under
// both locks, is read back and compared, and only then moves to `.variables.bak`. Each case starts from a 3.28.0-shaped file written on disk.
// One temp dir per test, removed after. A child process (`variables.js set`, a direct `write`) is awaited and killed on a timeout.
import test, { mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readDotenv, readVariables, valueIn } from '../stack/hooks/layout.mts';
import { OLD_KEYS } from '../stack/hooks/layout-variables.mts';
import { buildJson, mismatch, commentCount, bakPath, collides, BACKUP_NAME } from '../scripts/install/variables-convert.mts';
import { convertVariables } from '../scripts/install/variables-convert-step.mts';

const ROOT = path.join(import.meta.dirname, '..');
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'variables-convert-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const FIXTURE = [
    '# alfred-code variables',
    'ALFRED_CODE_DOCS_VERSIONING=git',
    'ALFRED_CODE_SCORING_OUTPUTS=designer-plan, root-cause,',
    'export ALFRED_CODE_AGENTS=claude,cursor',
    'ALFRED_CODE_SCORER_ROUNDS=3',
    'MY_OWN_KEY="kept as written"',
    '; another comment',
    '',
].join('\n');
const OLD = '.variables';
const BAK = '.variables.bak';
const SKEW = 'commit both; a teammate on 3.28.0 or older reads none of them until they update';
const RESTART = 'restart open sessions: they read the old file until then';

let n = 0;
// A project with its data root holding the old file. `repo` makes it a git repository.
function project(text: string | null = FIXTURE): { root: string, dir: string } & { file: (name: string) => string }
{
    const root = path.join(TMP, `p${n++}`);
    const dir = path.join(root, '.alfred');
    fs.mkdirSync(dir, { recursive: true });
    if (text !== null) fs.writeFileSync(path.join(dir, OLD), text);
    return { root, dir, file: (name: string) => path.join(dir, name) };
}
const run = (p: { root: string, dir: string }, extra: Partial<Parameters<typeof convertVariables>[0]> = {}) =>
{
    const lines: string[] = [];
    const result = convertVariables({ dataDir: p.dir, scope: 'project', projectRoot: p.root, log: (l) => lines.push(l), ledgerRows: {}, ...extra });
    return { ...result, lines };
};
const jsonOf = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
const git = (cwd: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });

// A child, awaited and killed on a timeout, so no process outlives the test. Every live child is killed in test.after, and every promise
// carries a handler, so a rejection nobody awaited (a test that failed before its await) is never unhandled.
const live = new Set<ChildProcess>();
test.after(() => { for (const proc of live) proc.kill('SIGKILL'); });
function child(args: string[], cwd: string, ms = 30000): Promise<{ code: number | null, out: string }>
{
    const promise = new Promise<{ code: number | null, out: string }>((resolve, reject) =>
    {
        const proc = spawn(process.execPath, args, { cwd, env: { ...process.env, HOME: TMP, CLAUDE_CONFIG_DIR: path.join(TMP, 'cc') }, stdio: ['ignore', 'pipe', 'pipe'] });
        live.add(proc);
        let out = '';
        proc.stdout.on('data', (d: Buffer) => { out += d.toString(); });
        proc.stderr.on('data', (d: Buffer) => { out += d.toString(); });
        const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error(`child timed out: ${args.join(' ')}\n${out}`)); }, ms);
        proc.on('error', (e) => { clearTimeout(timer); live.delete(proc); reject(e); });
        proc.on('close', (code) => { clearTimeout(timer); live.delete(proc); resolve({ code, out }); });
    });
    promise.catch(() => undefined);
    return promise;
}
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

test('a 3.28.0 .variables converts and round-trips', () =>
{
    const p = project();
    const r = run(p);
    assert.strictEqual(r.state, 'converted');
    assert.strictEqual(r.keys, 5);
    assert.strictEqual(r.comments, 2);
    const data = jsonOf(p.file('variables.json'));
    assert.deepStrictEqual(data, { DocsVersioning: 'git', ScoringOutputs: ['designer-plan', 'root-cause'], ScoringRounds: '3', Agents: ['claude', 'cursor'], MY_OWN_KEY: 'kept as written' });
    assert.deepStrictEqual(Object.keys(data), ['DocsVersioning', 'ScoringOutputs', 'ScoringRounds', 'Agents', 'MY_OWN_KEY'], 'catalog order, then the unknown key');
    assert.ok(!('ALFRED_CODE_SCORER_ROUNDS' in data), 'the old spelling moved under ScoringRounds and was dropped');
    assert.ok(!fs.existsSync(p.file(OLD)), 'the old file is gone');
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE, 'the backup is the fixture byte for byte');
    assert.ok(fs.readFileSync(p.file('variables.json'), 'utf8').endsWith('\n'));
    assert.deepStrictEqual(r.lines, [`variables: ${OLD} moved to variables.json (5 keys, 2 comment lines kept in ${BAK}) - ${SKEW}; ${RESTART}`]);
    assert.ok(!fs.existsSync(p.file(`${OLD}.lock`)) && !fs.existsSync(p.file('variables.json.lock')), 'both locks are released');
});

test('both spellings of a renamed key: the new one wins, the old one is kept as written', () =>
{
    const p = project(`${FIXTURE}ALFRED_CODE_SCORING_LEVEL=high\nALFRED_CODE_SCORER_LEVEL=low\n`);
    const r = run(p);
    assert.strictEqual(r.state, 'converted');
    const data = jsonOf(p.file('variables.json'));
    assert.deepStrictEqual(data, {
        DocsVersioning: 'git', ScoringLevel: 'high', ScoringOutputs: ['designer-plan', 'root-cause'], ScoringRounds: '3', Agents: ['claude', 'cursor'],
        MY_OWN_KEY: 'kept as written', ALFRED_CODE_SCORER_LEVEL: 'low',
    });
    assert.deepStrictEqual(Object.keys(data), ['DocsVersioning', 'ScoringLevel', 'ScoringOutputs', 'ScoringRounds', 'Agents', 'MY_OWN_KEY', 'ALFRED_CODE_SCORER_LEVEL']);
    assert.match(r.lines[0] as string, /\(7 keys, /);
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), `${FIXTURE}ALFRED_CODE_SCORING_LEVEL=high\nALFRED_CODE_SCORER_LEVEL=low\n`);
});

test('buildJson and mismatch, the pure pair', () =>
{
    assert.deepStrictEqual(buildJson({ ALFRED_CODE_SCORER_ROUNDS: '3' }, OLD_KEYS), { ALFRED_CODE_SCORING_ROUNDS: '3' });
    assert.deepStrictEqual(buildJson({ ALFRED_CODE_SCORING_LEVEL: 'high', ALFRED_CODE_SCORER_LEVEL: 'low' }, OLD_KEYS), { ALFRED_CODE_SCORING_LEVEL: 'high', ALFRED_CODE_SCORER_LEVEL: 'low' });
    assert.deepStrictEqual(buildJson({ ALFRED_CODE_SCORING_LEVEL: '', ALFRED_CODE_SCORER_LEVEL: 'low' }, OLD_KEYS), { ALFRED_CODE_SCORING_LEVEL: 'low' }, 'an empty new key reads as no value, as the loader reads it');
    assert.deepStrictEqual(buildJson({ MY_OWN_KEY: 'x', ALFRED_CODE_HISTORY: 'off' }, OLD_KEYS), { MY_OWN_KEY: 'x', ALFRED_CODE_HISTORY: 'off' });
    assert.strictEqual(mismatch({ ALFRED_CODE_AGENTS: 'claude,cursor' }, { ALFRED_CODE_AGENTS: 'claude, cursor' }), null);
    assert.strictEqual(mismatch({ ALFRED_CODE_SCORING_OUTPUTS: 'a, b,' }, { ALFRED_CODE_SCORING_OUTPUTS: 'a,b' }), null);
    assert.strictEqual(mismatch({ ALFRED_CODE_AGENTS: 'claude' }, { ALFRED_CODE_AGENTS: 'cursor' }), 'ALFRED_CODE_AGENTS');
    assert.strictEqual(mismatch({ ALFRED_CODE_SCORING_ROUNDS: '3' }, { ALFRED_CODE_SCORING_ROUNDS: '4' }), 'ALFRED_CODE_SCORING_ROUNDS');
    assert.strictEqual(mismatch({ ALFRED_CODE_SCORING_ROUNDS: '3' }, {}), 'ALFRED_CODE_SCORING_ROUNDS', 'a key missing from the read-back');
    assert.strictEqual(mismatch({ A: '1', B: '2' }, { A: '1', B: '3', C: '9' }), 'B');
    assert.strictEqual(commentCount('# a\n\n; b\n  \nK=v\r\n#c\r\n'), 3);
    assert.strictEqual(commentCount(''), 0);
    const taken = new Set(['/d/.variables.bak', '/d/.variables.bak.1']);
    assert.strictEqual(bakPath('/d', (x) => taken.has(x)), '/d/.variables.bak.2');
    assert.strictEqual(bakPath('/d', () => false), '/d/.variables.bak');
});

test('a bad line leaves the file', () =>
{
    const p = project(`${FIXTURE}not a pair\n`);
    const before = fs.readFileSync(p.file(OLD), 'utf8');
    const r = run(p);
    assert.strictEqual(r.state, 'left');
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), before);
    assert.ok(!fs.existsSync(p.file('variables.json')));
    assert.ok(!fs.existsSync(p.file(BAK)));
    assert.ok(r.lines.some((l) => /line 8\b/.test(l)), r.lines.join('\n'));
    assert.ok(!fs.existsSync(p.file(`${OLD}.lock`)) && !fs.existsSync(p.file('variables.json.lock')), 'a stop releases its locks');
});

test('a mismatch removes the new file and names the key', () =>
{
    const p = project();
    const r = run(p, { afterWrite: (json) => { const d = JSON.parse(fs.readFileSync(json, 'utf8')) as Record<string, unknown>; d.ScoringRounds = '4'; fs.writeFileSync(json, JSON.stringify(d)); } });
    assert.strictEqual(r.state, 'left');
    assert.ok(!fs.existsSync(p.file('variables.json')));
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
    assert.ok(!fs.existsSync(p.file(BAK)));
    assert.ok(r.lines.some((l) => l.includes('ALFRED_CODE_SCORING_ROUNDS')), r.lines.join('\n'));
    assert.ok(!fs.existsSync(p.file(`${OLD}.lock`)) && !fs.existsSync(p.file('variables.json.lock')));
});

test('a second run changes nothing', () =>
{
    const p = project();
    assert.strictEqual(run(p).state, 'converted');
    const names = fs.readdirSync(p.dir).sort();
    const stat = (f: string) => { const s = fs.statSync(p.file(f)); return `${s.mtimeMs}:${s.size}`; };
    const before = names.map((f) => [f, fs.readFileSync(p.file(f), 'utf8'), stat(f)]);
    pause(30);
    const again = run(p);
    assert.strictEqual(again.state, 'none');
    assert.deepStrictEqual(again.lines, []);
    assert.deepStrictEqual(fs.readdirSync(p.dir).sort(), names);
    assert.deepStrictEqual(names.map((f) => [f, fs.readFileSync(p.file(f), 'utf8'), stat(f)]), before);
});

test('no .variables at all is none and writes nothing', () =>
{
    const p = project(null);
    assert.strictEqual(run(p).state, 'none');
    assert.deepStrictEqual(fs.readdirSync(p.dir), []);
});

test('a held lock stops the step for this run', () =>
{
    for (const lock of [`${OLD}.lock`, 'variables.json.lock'])
    {
        const p = project();
        fs.writeFileSync(p.file(lock), '');
        const r = run(p, { timing: { retryMs: 20 } });
        assert.strictEqual(r.state, 'left', lock);
        assert.ok(r.reason?.includes(lock), `${lock}: ${r.reason}`);
        assert.ok(r.lines.some((l) => l.includes(lock)), r.lines.join('\n'));
        assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
        assert.ok(!fs.existsSync(p.file('variables.json')));
        assert.ok(fs.existsSync(p.file(lock)), 'the other run\'s lock is never removed');
        assert.ok(lock === 'variables.json.lock' ? !fs.existsSync(p.file(`${OLD}.lock`)) : true, 'the first lock is released when the second is refused');
    }
});

test('local scope leaves a tracked .variables', () =>
{
    const p = project();
    assert.strictEqual(git(p.root, 'init', '-q').status, 0);
    assert.strictEqual(git(p.root, 'add', '-f', '.alfred/.variables').status, 0);
    assert.strictEqual(git(p.root, 'commit', '-q', '-m', 'seed').status, 0);
    const r = run(p, { scope: 'local' });
    assert.strictEqual(r.state, 'left');
    assert.deepStrictEqual(r.lines, [`variables: ${OLD} is tracked by git here - left for a project-scope run`]);
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
    assert.ok(!fs.existsSync(p.file('variables.json')));
    // The same guard holds whether or not a variables.json stands beside it.
    fs.writeFileSync(p.file('variables.json'), '{}\n');
    assert.deepStrictEqual(run(p, { scope: 'local' }).lines, [`variables: ${OLD} is tracked by git here - left for a project-scope run`]);
});

test('local scope never creates a variables.json that git tracks and the tree lost', () =>
{
    const p = project();
    fs.writeFileSync(p.file('variables.json'), '{}\n');
    assert.strictEqual(git(p.root, 'init', '-q').status, 0);
    assert.strictEqual(git(p.root, 'add', '-f', '.alfred/variables.json').status, 0);
    assert.strictEqual(git(p.root, 'commit', '-q', '-m', 'seed').status, 0);
    fs.rmSync(p.file('variables.json'));
    const r = run(p, { scope: 'local' });
    assert.strictEqual(r.state, 'left');
    assert.deepStrictEqual(r.lines, ['variables: variables.json is tracked by git here - left for a project-scope run']);
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
    assert.ok(!fs.existsSync(p.file('variables.json')));
    assert.strictEqual(run(p, { scope: 'project' }).state, 'converted', 'a project-scope run converts it');
});

test('local scope converts an untracked .variables', () =>
{
    const p = project();
    assert.strictEqual(git(p.root, 'init', '-q').status, 0);
    const r = run(p, { scope: 'local' });
    assert.strictEqual(r.state, 'converted');
    assert.ok(fs.existsSync(p.file(BAK)));
});

test('only comment lines convert to {}', () =>
{
    const p = project('# one\n; two\n');
    const r = run(p);
    assert.strictEqual(r.state, 'converted');
    assert.strictEqual(r.keys, 0);
    assert.strictEqual(r.comments, 2);
    assert.deepStrictEqual(jsonOf(p.file('variables.json')), {});
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), '# one\n; two\n');
    assert.match(r.lines[0] as string, /^variables: .+ moved to variables\.json \(0 keys, 2 comment lines kept in \.variables\.bak\)/);
    assert.ok(!fs.existsSync(p.file(OLD)));
});

test('a .variables with no line at all converts to {}', () =>
{
    const p = project('');
    assert.strictEqual(run(p).state, 'converted');
    assert.deepStrictEqual(jsonOf(p.file('variables.json')), {});
});

test('the skew clause shows at project and user scope, not at local', () =>
{
    for (const scope of ['project', 'user'] as const)
    {
        const r = run(project(), { scope });
        assert.ok((r.lines[0] as string).endsWith(`kept in ${BAK}) - ${SKEW}; ${RESTART}`), `${scope}: ${r.lines[0]}`);
    }
    const local = run(project(), { scope: 'local' });
    assert.ok((local.lines[0] as string).endsWith(`kept in ${BAK}) - ${RESTART}`), local.lines[0]);
    assert.ok(!(local.lines[0] as string).includes('commit both'));
});

test('a backup already there gets a numbered suffix and is never overwritten', () =>
{
    const p = project();
    fs.writeFileSync(p.file(BAK), 'older backup\n');
    assert.strictEqual(run(p).state, 'converted');
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), 'older backup\n');
    assert.strictEqual(fs.readFileSync(p.file(`${BAK}.1`), 'utf8'), FIXTURE);
});

test('a variables.json beside .variables is left, named (the merge is a later step)', () =>
{
    const p = project();
    fs.writeFileSync(p.file('variables.json'), '{ "History": "off" }\n');
    const r = run(p);
    assert.strictEqual(r.state, 'left');
    assert.ok(r.lines.length === 1 && r.lines[0]?.includes('variables.json'), r.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
    assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), '{ "History": "off" }\n');
});

test('a set held between the write and the rename waits and lands in variables.json', async () =>
{
    const p = project();
    let setRun: Promise<{ code: number | null, out: string }> | undefined;
    let seen: Record<string, unknown> | undefined;
    try
    {
        const r = run(p, {
            afterWrite: (json) =>
            {
                setRun = child([path.join(ROOT, 'scripts/variables.js'), 'set', '--root', p.root, '--scope', 'local', 'ALFRED_CODE_HISTORY=off'], p.root);
                pause(1500); // the child starts and waits on variables.json.lock, which this step holds
                seen = jsonOf(json); // the file the read-back reads next
            },
        });
        assert.strictEqual(r.state, 'converted');
        assert.ok(seen && !('History' in seen), 'the read-back never saw the set: its value is not in the file when the step reads it back');
        const done = await (setRun as Promise<{ code: number | null, out: string }>);
        assert.strictEqual(done.code, 0, done.out);
        const data = jsonOf(p.file('variables.json'));
        assert.strictEqual(data.History, 'off', done.out);
        assert.strictEqual(data.DocsVersioning, 'git', 'the converted values stand');
        assert.ok(!fs.existsSync(p.file(OLD)), 'the old file does not come back');
        assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE, 'the backup holds the old state, without the set');
    }
    finally { await Promise.allSettled(setRun ? [setRun] : []); }
});

test('the verify window: a write that targets the old file waits, then lands in variables.json after the rename', async () =>
{
    const p = project();
    const script = `import { write } from ${JSON.stringify(path.join(ROOT, 'scripts/install/variables.mts'))};`
        + ` const r = write(${JSON.stringify(p.file(OLD))}, { ALFRED_CODE_HISTORY: 'off' }); console.log(JSON.stringify(r));`;
    let writer: Promise<{ code: number | null, out: string }> | undefined;
    let seen: Record<string, unknown> | undefined;
    let oldText: string | undefined;
    try
    {
        const r = run(p, {
            afterWrite: (json) =>
            {
                writer = child(['--input-type=module', '-e', script], p.root);
                pause(1500); // it waits on the old file's lock, which this step holds
                seen = jsonOf(json);
                oldText = fs.readFileSync(p.file(OLD), 'utf8');
            },
        });
        assert.strictEqual(r.state, 'converted');
        assert.ok(seen && !('History' in seen), 'the read-back never saw the write');
        assert.strictEqual(oldText, FIXTURE, 'the old file was not written while the step held its lock');
        const done = await (writer as Promise<{ code: number | null, out: string }>);
        assert.strictEqual(done.code, 0, done.out);
        assert.strictEqual(jsonOf(p.file('variables.json')).History, 'off', done.out);
        assert.ok(!fs.existsSync(p.file(OLD)), 'no old file comes back');
        assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE);
    }
    finally { await Promise.allSettled(writer ? [writer] : []); }
});

test('the rollback line restores 3.28.0\'s read', () =>
{
    const p = project();
    const wanted = readDotenv(p.file(OLD))?.values;
    assert.strictEqual(run(p).state, 'converted');
    fs.renameSync(p.file(BAK), p.file(OLD));
    fs.rmSync(p.file('variables.json'));
    assert.deepStrictEqual(readDotenv(p.file(OLD))?.values, wanted);
    assert.deepStrictEqual(readVariables(p.file(OLD))?.values, wanted);
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
});

test('the converted file reads as the 3.28.0 file did, for every key the loader reads', () =>
{
    const p = project();
    const old = readDotenv(p.file(OLD))?.values as Record<string, string>;
    run(p);
    const now = readVariables(p.file('variables.json'))?.values as Record<string, string>;
    assert.strictEqual(now.ALFRED_CODE_DOCS_VERSIONING, old.ALFRED_CODE_DOCS_VERSIONING);
    assert.strictEqual(now.ALFRED_CODE_SCORING_ROUNDS, old.ALFRED_CODE_SCORER_ROUNDS, 'the old spelling reads under its new key');
    assert.strictEqual(now.ALFRED_CODE_AGENTS, 'claude,cursor');
    assert.strictEqual(now.ALFRED_CODE_SCORING_OUTPUTS, 'designer-plan,root-cause');
    assert.strictEqual(now.MY_OWN_KEY, old.MY_OWN_KEY);
});

// What 3.28.0 read for a key: its own valueIn (v3.28.0 layout-variables.mts), kept here as the yardstick. The new key's text when it is not
// empty, else the old spelling's text when that is not empty, else nothing.
const OLD_SPELLING: Readonly<Record<string, string>> = OLD_KEYS;
function valueIn328(from: Record<string, string>, key: string): string | undefined
{
    const value = Object.hasOwn(from, key) ? from[key] : undefined;
    if ((value === '' || value === undefined) && OLD_SPELLING[key]) return valueIn328(from, OLD_SPELLING[key] as string);
    return value === '' || value === undefined ? undefined : String(value);
}

test('a renamed key reads the same value after the conversion as 3.28.0 read, whatever the line order', () =>
{
    const cases: Array<[string, string]> = [
        ['old then an empty new key', 'ALFRED_CODE_SCORER_LEVEL=low\nALFRED_CODE_SCORING_LEVEL=\n'],
        ['an empty new key then old', 'ALFRED_CODE_SCORING_LEVEL=\nALFRED_CODE_SCORER_LEVEL=low\n'],
        ['old then new', 'ALFRED_CODE_SCORER_LEVEL=low\nALFRED_CODE_SCORING_LEVEL=high\n'],
        ['new then old', 'ALFRED_CODE_SCORING_LEVEL=high\nALFRED_CODE_SCORER_LEVEL=low\n'],
        ['old only', 'ALFRED_CODE_SCORER_LEVEL=low\n'],
        ['new only', 'ALFRED_CODE_SCORING_LEVEL=high\n'],
        ['an empty new key only', 'ALFRED_CODE_SCORING_LEVEL=\n'],
        ['an empty old key only', 'ALFRED_CODE_SCORER_LEVEL=\n'],
        ['both empty', 'ALFRED_CODE_SCORING_LEVEL=\nALFRED_CODE_SCORER_LEVEL=\n'],
        ['an empty old key and a new one', 'ALFRED_CODE_SCORER_LEVEL=\nALFRED_CODE_SCORING_LEVEL=high\n'],
        ['all four renames, old spellings after empty new keys',
            'ALFRED_CODE_SCORING=\nALFRED_CODE_SCORING_OUTPUTS=\nALFRED_CODE_SCORING_ROUNDS=\nALFRED_CODE_SCORER=1\nALFRED_CODE_SCORER_OUTPUTS=a, b\nALFRED_CODE_SCORER_ROUNDS=2\n'],
    ];
    for (const [name, text] of cases)
    {
        const p = project(text);
        const old = readDotenv(p.file(OLD))?.values as Record<string, string>;
        const r = run(p);
        assert.strictEqual(r.state, 'converted', name);
        const now = readVariables(p.file('variables.json'))?.values as Record<string, string>;
        // 3.28.0 read an old spelling only through its new key, so the keys asked are every key but the old spellings, and each new key.
        for (const key of new Set([...Object.keys(old).filter((k) => !Object.values(OLD_SPELLING).includes(k)), ...Object.keys(OLD_SPELLING)]))
        {
            const was = valueIn328(old, key);
            const reads = valueIn(now, key);
            if (was === undefined || reads === undefined) { assert.strictEqual(reads, was, `${name}: ${key}`); continue; }
            // A list key is the same items; any other value is the same text.
            assert.strictEqual(buildKey(key, reads), buildKey(key, was), `${name}: ${key}`);
        }
    }
});
const buildKey = (key: string, text: string): string => (['ALFRED_CODE_SCORING_OUTPUTS', 'ALFRED_CODE_AGENTS'].includes(key) ? JSON.stringify(text.split(',').map((x) => x.trim()).filter(Boolean)) : text);

test('buildJson decides each rename from the whole file, not the line order', () =>
{
    const first = buildJson({ ALFRED_CODE_SCORER_LEVEL: 'low', ALFRED_CODE_SCORING_LEVEL: '' }, OLD_KEYS);
    const second = buildJson({ ALFRED_CODE_SCORING_LEVEL: '', ALFRED_CODE_SCORER_LEVEL: 'low' }, OLD_KEYS);
    assert.deepStrictEqual(first, { ALFRED_CODE_SCORING_LEVEL: 'low' });
    assert.deepStrictEqual(second, { ALFRED_CODE_SCORING_LEVEL: 'low' });
    assert.deepStrictEqual(buildJson({ ALFRED_CODE_SCORING_LEVEL: '' }, OLD_KEYS), { ALFRED_CODE_SCORING_LEVEL: '' });
    assert.deepStrictEqual(buildJson({ ALFRED_CODE_SCORER_LEVEL: '' }, OLD_KEYS), { ALFRED_CODE_SCORER_LEVEL: '' }, 'an empty old key alone is kept as written');
    assert.deepStrictEqual(buildJson({ ALFRED_CODE_SCORER_LEVEL: '', ALFRED_CODE_SCORING_LEVEL: 'high' }, OLD_KEYS), { ALFRED_CODE_SCORER_LEVEL: '', ALFRED_CODE_SCORING_LEVEL: 'high' });
});

test('the backup name has one home', () =>
{
    assert.strictEqual(BACKUP_NAME, BAK);
    assert.strictEqual(bakPath('/d', () => false), path.join('/d', BACKUP_NAME));
});

test('a key that collides with a JSON name leaves the file and names the key and the fix', () =>
{
    assert.ok(collides('History') && collides('alfred_code_agents') && collides('agents') && collides('ScoringRounds'));
    assert.ok(!collides('ALFRED_CODE_HISTORY') && !collides('MY_OWN_KEY') && !collides('ALFRED_CODE_SCORER_LEVEL'));
    for (const line of ['History=on', 'alfred_code_agents=cursor'])
    {
        const p = project(`${FIXTURE}${line}\n`);
        const key = line.split('=')[0] as string;
        const r = run(p);
        assert.strictEqual(r.state, 'left', line);
        assert.ok(r.lines[0]?.includes(`rename or remove ${key} in ${OLD}`), r.lines.join('\n'));
        assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), `${FIXTURE}${line}\n`);
        assert.ok(!fs.existsSync(p.file('variables.json')) && !fs.existsSync(p.file(BAK)));
    }
});

test('several bad lines are named as lines, one as a line', () =>
{
    const many = run(project(`${FIXTURE}not a pair\nnor this\n`));
    assert.ok(many.lines[0]?.includes('(lines 8, 9)'), many.lines.join('\n'));
    const one = run(project(`${FIXTURE}not a pair\n`));
    assert.ok(one.lines[0]?.includes('(line 8)'), one.lines.join('\n'));
});

const busy = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: blocked`), { code });
// fs.renameSync that fails for the move of the old file to its backup `times` times (or always), then lets everything through.
function blockBackup(code: string, times: number): { calls: () => number }
{
    const real = fs.renameSync;
    let calls = 0;
    mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) =>
    {
        if (path.basename(String(from)) === OLD && String(to).includes(BAK) && calls++ < times) throw busy(code);
        return real(from, to);
    });
    return { calls: () => calls };
}
const fast = { retryMs: 30, sleep: () => undefined };

test('a rename a reader blocks for a moment is retried', () =>
{
    for (const code of ['EPERM', 'EACCES', 'EBUSY'])
    {
        const p = project();
        try
        {
            const seam = blockBackup(code, 2);
            const r = run(p, { timing: fast });
            assert.strictEqual(r.state, 'converted', code);
            assert.strictEqual(seam.calls(), 3, `${code}: two refusals, then the move`);
            assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE);
        }
        finally { mock.restoreAll(); }
    }
});

test('a rename blocked past the budget removes the new file and leaves the old one', () =>
{
    const p = project();
    try
    {
        blockBackup('EBUSY', Infinity);
        const r = run(p, { timing: fast });
        assert.strictEqual(r.state, 'left');
        assert.ok(!fs.existsSync(p.file('variables.json')));
        assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
        assert.ok(r.lines[0]?.includes('left as it is'), r.lines.join('\n'));
    }
    finally { mock.restoreAll(); }
});

test('a rename that fails when the new file cannot be removed either names the real state and the file to remove', () =>
{
    const p = project();
    const json = p.file('variables.json');
    try
    {
        blockBackup('EACCES', Infinity);
        const realRm = fs.rmSync;
        mock.method(fs, 'rmSync', (target: fs.PathLike, options?: fs.RmOptions) =>
        {
            if (String(target) === json) throw busy('EACCES');
            return realRm(target, options);
        });
        const r = run(p, { timing: fast });
        assert.strictEqual(r.state, 'left');
        const line = r.lines[0] as string;
        assert.ok(!line.includes('left as it is'), `the old file is not alone: ${line}`);
        assert.ok(line.includes(`rm "${json}"`) && line.includes('variables.json') && line.includes('stand'), line);
        assert.ok(fs.existsSync(json) && fs.existsSync(p.file(OLD)), 'both files stand, as the line says');
    }
    finally { mock.restoreAll(); }
});

test('a mismatch whose new file cannot be removed names it and the command to remove it', () =>
{
    const p = project();
    const json = p.file('variables.json');
    try
    {
        const realRm = fs.rmSync;
        mock.method(fs, 'rmSync', (target: fs.PathLike, options?: fs.RmOptions) =>
        {
            if (String(target) === json) throw busy('EACCES');
            return realRm(target, options);
        });
        const r = run(p, { afterWrite: (file) => { const d = jsonOf(file); d.ScoringRounds = '4'; fs.writeFileSync(file, JSON.stringify(d)); } });
        assert.strictEqual(r.state, 'left');
        const line = r.lines[0] as string;
        assert.ok(line.includes('ALFRED_CODE_SCORING_ROUNDS') && line.includes(`rm "${json}"`), line);
        assert.ok(!line.includes('is removed'), line);
        assert.ok(fs.existsSync(json), 'the unverified file stays, as the line says');
    }
    finally { mock.restoreAll(); }
});
