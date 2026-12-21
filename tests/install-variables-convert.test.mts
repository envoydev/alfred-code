// The conversion core (spec 2026-12-21-variables-json-design.md, 'The update step'): a 3.28.0 `.variables` (dotenv) becomes variables.json under
// both locks, is read back and compared, and only then moves to `.variables.bak`. Each case starts from a 3.28.0-shaped file written on disk.
// One temp dir per test, removed after. A child process (`variables.js set`, a direct `write`) is awaited and killed on a timeout.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { readDotenv, readVariables } from '../stack/hooks/layout.mts';
import { OLD_KEYS } from '../stack/hooks/layout-variables.mts';
import { buildJson, mismatch, commentCount, bakPath } from '../scripts/install/variables-convert.mts';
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

// A child, awaited and killed on a timeout, so no process outlives the test.
function child(args: string[], cwd: string, ms = 30000): Promise<{ code: number | null, out: string }>
{
    return new Promise((resolve, reject) =>
    {
        const proc = spawn(process.execPath, args, { cwd, env: { ...process.env, HOME: TMP, CLAUDE_CONFIG_DIR: path.join(TMP, 'cc') }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        proc.stdout.on('data', (d: Buffer) => { out += d.toString(); });
        proc.stderr.on('data', (d: Buffer) => { out += d.toString(); });
        const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error(`child timed out: ${args.join(' ')}\n${out}`)); }, ms);
        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
        proc.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
    });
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
    const r = run(p, {
        afterWrite: () =>
        {
            setRun = child([path.join(ROOT, 'scripts/variables.js'), 'set', '--root', p.root, '--scope', 'local', 'ALFRED_CODE_HISTORY=off'], p.root);
            pause(1500); // the child starts and waits on variables.json.lock, which this step holds
        },
    });
    assert.strictEqual(r.state, 'converted');
    const done = await (setRun as Promise<{ code: number | null, out: string }>);
    assert.strictEqual(done.code, 0, done.out);
    const data = jsonOf(p.file('variables.json'));
    assert.strictEqual(data.History, 'off', done.out);
    assert.strictEqual(data.DocsVersioning, 'git', 'the converted values stand');
    assert.ok(!fs.existsSync(p.file(OLD)), 'the old file does not come back');
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE, 'the backup holds the old state, without the set');
});

test('the verify window: a write that targets the old file waits, then lands in variables.json after the rename', async () =>
{
    const p = project();
    const script = `import { write } from ${JSON.stringify(path.join(ROOT, 'scripts/install/variables.mts'))};`
        + ` const r = write(${JSON.stringify(p.file(OLD))}, { ALFRED_CODE_HISTORY: 'off' }); console.log(JSON.stringify(r));`;
    let writer: Promise<{ code: number | null, out: string }> | undefined;
    const r = run(p, {
        afterWrite: () =>
        {
            writer = child(['--input-type=module', '-e', script], p.root);
            pause(1500); // it waits on .variables.lock, which this step holds; the read-back never sees its write
        },
    });
    assert.strictEqual(r.state, 'converted');
    const done = await (writer as Promise<{ code: number | null, out: string }>);
    assert.strictEqual(done.code, 0, done.out);
    assert.strictEqual(jsonOf(p.file('variables.json')).History, 'off', done.out);
    assert.ok(!fs.existsSync(p.file(OLD)), 'no .variables comes back');
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE);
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
