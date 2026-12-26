// The conversion core (spec 2026-12-21-variables-json-design.md, 'The update step'): a 3.28.0 `.variables` (dotenv) becomes variables.json under
// both locks, is read back and compared, and only then moves to `.variables.bak`. Each case starts from a 3.28.0-shaped file written on disk.
// One temp dir per test, removed after. A child process (`variables.js set`, a direct `write`) is awaited and killed on a timeout.
import test, { mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readDotenv, readVariables, valueIn, variablesOf } from '../stack/hooks/layout.mts';
import { OLD_KEYS, jsonNameOf } from '../stack/hooks/layout-variables.mts';
import { buildJson, mergePlan, mismatch, commentCount, bakPath, collides, renamedRows, BACKUP_NAME } from '../scripts/install/variables-convert.mts';
import { valueHash } from '../scripts/install/stamp-ledger.mts';
import { convertVariables } from '../scripts/install/variables-convert-step.mts';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
import { heldFile, heldValues } from './variables-fixture.mts';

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
    const inD = (name: string): string => path.join('/d', name);
    const taken = new Set([inD('.variables.bak'), inD('.variables.bak.1')]);
    assert.strictEqual(bakPath('/d', (x) => taken.has(x)), inD('.variables.bak.2'));
    assert.strictEqual(bakPath('/d', () => false), inD('.variables.bak'));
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

test('local scope: a tracked .variables beside variables.json is left byte for byte', () =>
{
    const p = project('ALFRED_CODE_HISTORY=off\n');
    fs.writeFileSync(p.file('variables.json'), '{"ScoringRounds":"3"}');
    assert.strictEqual(git(p.root, 'init', '-q').status, 0);
    assert.strictEqual(git(p.root, 'add', '-f', '.alfred/.variables').status, 0);
    assert.strictEqual(git(p.root, 'commit', '-q', '-m', 'seed').status, 0);
    const past = new Date(Date.now() - 600000);
    for (const f of [OLD, 'variables.json']) fs.utimesSync(p.file(f), past, past);
    const stat = (f: string) => ({ bytes: fs.readFileSync(p.file(f), 'utf8'), mtime: fs.statSync(p.file(f)).mtimeMs });
    const before = { old: stat(OLD), json: stat('variables.json') };
    const r = run(p, { scope: 'local' });
    assert.strictEqual(r.state, 'left');
    assert.deepStrictEqual(r.lines, [`variables: ${OLD} is tracked by git here - left for a project-scope run`]);
    assert.deepStrictEqual({ old: stat(OLD), json: stat('variables.json') }, before, 'both files: same bytes, same mtimes');
    assert.deepStrictEqual(fs.readdirSync(p.dir).filter((n) => n.startsWith('.variables.bak')), [], 'no backup exists');
    assert.ok(!fs.existsSync(p.file(`${OLD}.lock`)) && !fs.existsSync(p.file('variables.json.lock')), 'no lock is left');
});

test('local scope: a variables.json that git tracks beside an untracked .variables is the team\'s and is not written', () =>
{
    const p = project('ALFRED_CODE_HISTORY=off\n');
    fs.writeFileSync(p.file('variables.json'), '{"ScoringRounds":"3"}');
    assert.strictEqual(git(p.root, 'init', '-q').status, 0);
    assert.strictEqual(git(p.root, 'add', '-f', '.alfred/variables.json').status, 0);
    assert.strictEqual(git(p.root, 'commit', '-q', '-m', 'seed').status, 0);
    const r = run(p, { scope: 'local' });
    assert.strictEqual(r.state, 'left');
    assert.deepStrictEqual(r.lines, ['variables: variables.json is tracked by git here - left for a project-scope run']);
    assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), '{"ScoringRounds":"3"}');
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), 'ALFRED_CODE_HISTORY=off\n');
    assert.strictEqual(run(p, { scope: 'project' }).state, 'merged', 'a project-scope run merges it');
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

// ---- Task 15: both files present. A .variables stands beside variables.json (a teammate on 3.28.0 re-created it, or a crash fell between the
// write and the rename): the next update merges it into variables.json under both locks and keeps it as .variables.bak.<n>. ----
// A project that was converted once: variables.json holds the fixture's values and .variables.bak the 3.28.0 file.
function convertedProject(): ReturnType<typeof project>
{
    const p = project();
    assert.strictEqual(run(p).state, 'converted');
    return p;
}
const RECREATED = ['ALFRED_CODE_HISTORY=off', 'ALFRED_CODE_SCORING_ROUNDS=5', 'ALFRED_CODE_DOCS_VERSIONING=git', ''].join('\n');

test('a .variables re-created after the move merges with each key named', () =>
{
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), RECREATED);
    const r = run(p);
    assert.strictEqual(r.state, 'merged');
    const data = jsonOf(p.file('variables.json'));
    assert.strictEqual(data.History, 'off', 'the new key moved in');
    assert.strictEqual(data.ScoringRounds, '3', 'the changed key keeps variables.json\'s value');
    assert.strictEqual(data.DocsVersioning, 'git');
    assert.deepStrictEqual(Object.keys(data), ['DocsVersioning', 'ScoringOutputs', 'ScoringRounds', 'History', 'Agents', 'MY_OWN_KEY'], 'catalog order, then the unknown key');
    assert.ok(r.lines.includes(`variables: ALFRED_CODE_HISTORY moved in from ${OLD} - variables.json did not hold it`), r.lines.join('\n'));
    assert.ok(r.lines.includes(`variables: ALFRED_CODE_SCORING_ROUNDS kept as variables.json has it - ${OLD} holds another value (see ${BAK}.1)`), r.lines.join('\n'));
    assert.ok(r.lines.some((l) => l.startsWith(`variables: ${OLD} merged into variables.json (1 key moved in, 1 kept, 1 equal) - ${OLD} kept as ${BAK}.1`)), r.lines.join('\n'));
    assert.ok(!fs.existsSync(p.file(OLD)), 'the old file is gone');
    assert.strictEqual(fs.readFileSync(p.file(`${BAK}.1`), 'utf8'), RECREATED, 'the leftover is .variables.bak.1, byte for byte');
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE, 'the first backup is untouched');
    assert.ok(!fs.existsSync(p.file(`${OLD}.lock`)) && !fs.existsSync(p.file('variables.json.lock')), 'both locks are released');
    assert.strictEqual(run(p).state, 'none', 'a second run changes nothing');
});

test('a changed key whose variables.json value is the stack\'s own seed (a ledger row matches) moves in', () =>
{
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), RECREATED);
    const r = run(p, { ledgerRows: { ALFRED_CODE_SCORING_ROUNDS: valueHash('3') } });
    assert.strictEqual(r.state, 'merged');
    assert.strictEqual(jsonOf(p.file('variables.json')).ScoringRounds, '5');
    assert.ok(r.lines.includes(`variables: ALFRED_CODE_SCORING_ROUNDS moved in from ${OLD} - variables.json held the stack's own seed`), r.lines.join('\n'));
    assert.ok(!r.lines.some((l) => l.includes('kept as variables.json has it')), r.lines.join('\n'));
    // A ledger row that does not match leaves the user's own value.
    const q = convertedProject();
    fs.writeFileSync(q.file(OLD), RECREATED);
    assert.strictEqual(run(q, { ledgerRows: { ALFRED_CODE_SCORING_ROUNDS: valueHash('4') } }).state, 'merged');
    assert.strictEqual(jsonOf(q.file('variables.json')).ScoringRounds, '3');
});

test('mergePlan: a missing key moves in, a changed key moves in only on a ledger match, an equal key is neither', () =>
{
    const plan = mergePlan({ A: '1', B: '2', C: '3', D: 'x,y' }, { B: '2', C: '9', D: 'x, y' }, {});
    assert.deepStrictEqual(plan, { moveIn: { A: '1' }, kept: ['C', 'D'], equal: ['B'] }, 'D is a plain key: its spacing differs');
    const seeded = mergePlan({ C: '3' }, { C: '9' }, { C: valueHash('9') });
    assert.deepStrictEqual(seeded, { moveIn: { C: '3' }, kept: [], equal: [] });
    const other = mergePlan({ C: '3' }, { C: '9' }, { C: valueHash('8') });
    assert.deepStrictEqual(other, { moveIn: {}, kept: ['C'], equal: [] });
    // A list key is equal by its items, never by its spacing.
    const list = mergePlan({ ALFRED_CODE_AGENTS: 'claude, cursor,' }, { ALFRED_CODE_AGENTS: 'claude,cursor' }, {});
    assert.deepStrictEqual(list, { moveIn: {}, kept: [], equal: ['ALFRED_CODE_AGENTS'] });
    assert.deepStrictEqual(mergePlan({}, { A: '1' }, {}), { moveIn: {}, kept: [], equal: [] });
});

test('mergePlan compares the old values after buildJson\'s rename logic, never the raw dotenv keys', () =>
{
    // The old file spells the key the 3.28.0 way: SCORER_ROUNDS=3 is ScoringRounds. Raw keys would call it a new key; the rename logic calls it equal.
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), 'ALFRED_CODE_SCORER_ROUNDS=3\n');
    const r = run(p);
    assert.strictEqual(r.state, 'merged');
    const data = jsonOf(p.file('variables.json'));
    assert.strictEqual(data.ScoringRounds, '3');
    assert.ok(!('ALFRED_CODE_SCORER_ROUNDS' in data), 'the old spelling is not written beside the new key');
    assert.ok(r.lines.some((l) => l.includes('(0 keys moved in, 0 kept, 1 equal)')), r.lines.join('\n'));
    // A changed value under the old spelling is the same key kept, named by its new env name.
    const q = convertedProject();
    fs.writeFileSync(q.file(OLD), 'ALFRED_CODE_SCORER_ROUNDS=7\n');
    const r2 = run(q);
    assert.strictEqual(jsonOf(q.file('variables.json')).ScoringRounds, '3');
    assert.ok(r2.lines.some((l) => l.startsWith('variables: ALFRED_CODE_SCORING_ROUNDS kept as variables.json has it')), r2.lines.join('\n'));
});

test('a merge writes only moveIn: no key of variables.json is removed, and the user\'s own format is kept', () =>
{
    const p = project('ALFRED_CODE_HISTORY=off\n');
    const own = '\uFEFF{\r\n    "ScoringRounds": "3",\r\n    "Mine": "kept",\r\n    "Agents": ["claude"]\r\n}\r\n';
    fs.writeFileSync(p.file('variables.json'), own);
    const r = run(p);
    assert.strictEqual(r.state, 'merged');
    const text = fs.readFileSync(p.file('variables.json'), 'utf8');
    assert.ok(text.startsWith('\uFEFF') && text.includes('\r\n    "Mine": "kept"'), 'BOM, CRLF and the 4-space indent stay');
    const data = JSON.parse(text.slice(1)) as Record<string, unknown>;
    assert.deepStrictEqual(data, { ScoringRounds: '3', Agents: ['claude'], History: 'off', Mine: 'kept' });
    assert.deepStrictEqual(Object.keys(data).sort(), ['Agents', 'History', 'Mine', 'ScoringRounds']);
});

test('a list key from the old file moves in as an array', () =>
{
    const p = project('ALFRED_CODE_SCORING_OUTPUTS=designer-plan, root-cause,\n');
    fs.writeFileSync(p.file('variables.json'), '{ "ScoringRounds": "3" }\n');
    assert.strictEqual(run(p).state, 'merged');
    assert.deepStrictEqual(jsonOf(p.file('variables.json')).ScoringOutputs, ['designer-plan', 'root-cause']);
});

test('a crash between the write and the rename: the next run finds every key equal, makes the backup and says so', () =>
{
    const p = project();
    // The state a crashed conversion leaves: variables.json written in full, .variables still standing.
    fs.writeFileSync(p.file('variables.json'), `${JSON.stringify(buildJsonFixture(), null, 2)}\n`);
    const r = run(p);
    assert.strictEqual(r.state, 'merged');
    assert.ok(r.lines.some((l) => l.includes('(0 keys moved in, 0 kept, 5 equal)')), r.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8'), FIXTURE);
    assert.ok(!fs.existsSync(p.file(OLD)));
});
const buildJsonFixture = (): Record<string, unknown> => ({ DocsVersioning: 'git', ScoringOutputs: ['designer-plan', 'root-cause'], ScoringRounds: '3', Agents: ['claude', 'cursor'], MY_OWN_KEY: 'kept as written' });

test('a malformed variables.json beside .variables is never written over: both files are left and the line is named', () =>
{
    const p = project();
    fs.writeFileSync(p.file('variables.json'), '{ "History": ');
    const r = run(p);
    assert.strictEqual(r.state, 'left');
    assert.ok(r.lines.length === 1 && /variables\.json is not valid JSON \(line \d+, column \d+\) - both files left as they are/.test(r.lines[0] as string), r.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), '{ "History": ');
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
    assert.ok(!fs.existsSync(p.file(BAK)));
});

test('a bad .variables line beside variables.json leaves both files, as a conversion does', () =>
{
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), 'ALFRED_CODE_HISTORY=off\nnot a line\n');
    const before = fs.readFileSync(p.file('variables.json'), 'utf8');
    const r = run(p);
    assert.strictEqual(r.state, 'left');
    assert.ok(/not KEY=value \(line 2\)/.test(r.lines[0] as string), r.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), before);
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), 'ALFRED_CODE_HISTORY=off\nnot a line\n');
});

test('a key of the old file that reads as a JSON name leaves both files and names the fix', () =>
{
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), 'History=off\n');
    const before = fs.readFileSync(p.file('variables.json'), 'utf8');
    const r = run(p);
    assert.strictEqual(r.state, 'left');
    assert.ok(r.lines[0]?.includes('History') && r.lines[0].includes(`rename or remove History in ${OLD}`), r.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), before);
    assert.ok(fs.existsSync(p.file(OLD)));
});

test('a variables.json value of a key that cannot stand as text (an object) is never written over', () =>
{
    const p = project('ALFRED_CODE_HISTORY=off\nALFRED_CODE_SCORING_ROUNDS=4\n');
    fs.writeFileSync(p.file('variables.json'), '{ "History": { "mine": 1 } }\n');
    const r = run(p);
    assert.strictEqual(r.state, 'merged');
    const data = jsonOf(p.file('variables.json'));
    assert.deepStrictEqual(data.History, { mine: 1 }, 'the user\'s own entry stays');
    assert.strictEqual(data.ScoringRounds, '4');
    assert.ok(r.lines.some((l) => l.startsWith('variables: ALFRED_CODE_HISTORY kept as variables.json has it')), r.lines.join('\n'));
});

// ---- Task 15 fix round 1 ----
// A spelling the user wrote in variables.json is never dropped: the writer replaces every other spelling of a key it updates, so a key held in an off-case,
// an env-named or a non-text entry is the user's own and is kept, named, with the file byte for byte.
// An off-case spelling is never read, so its line says so and names the rename; the others are read and kept as they stand.
const NOT_READ = 'variables: ALFRED_CODE_HISTORY kept - variables.json holds it as history, which is not read - rename it to History';
const AS_IS = 'variables: ALFRED_CODE_HISTORY kept as variables.json has it';
for (const [label, text, ledger, line] of [
    ['an off-case key', '{ "history": "5" }\n', {}, NOT_READ],
    ['an off-case key holding an object', '{ "history": { "mine": 1 } }\n', {}, NOT_READ],
    ['an off-case key, with the seed row matching', '{ "history": "5" }\n', { ALFRED_CODE_HISTORY: valueHash('5') }, NOT_READ],
    ['an env-spelled duplicate beside the PascalCase key, with the seed row matching', '{ "History": "3", "ALFRED_CODE_HISTORY": "9" }\n', { ALFRED_CODE_HISTORY: valueHash('3') }, AS_IS],
    ['an env-spelled key alone', '{ "ALFRED_CODE_HISTORY": "9" }\n', {}, AS_IS],
] as Array<[string, string, Record<string, string>, string]>)
{
    test(`a merge keeps ${label} as the user wrote it and names it`, () =>
    {
        const p = project('ALFRED_CODE_HISTORY=off\n');
        fs.writeFileSync(p.file('variables.json'), text);
        const r = run(p, { ledgerRows: ledger });
        assert.strictEqual(r.state, 'merged');
        assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), text, 'variables.json is byte for byte what the user wrote');
        assert.ok(r.lines.some((l) => l.startsWith(line)), r.lines.join('\n'));
        assert.ok(!r.lines.some((l) => l.includes('moved in from')), r.lines.join('\n'));
    });
}

// The off-case wording ('rename it to History') holds only where the PascalCase key is absent. Where it stands beside the off-case one, the file's value is read,
// so the line says it is kept as the file has it and that the other spelling is not read.
test('a kept key whose PascalCase twin stands beside the off-case spelling is kept as the file has it, not told to rename', () =>
{
    const p = project('ALFRED_CODE_HISTORY=off\n');
    const text = '{ "History": "3", "history": "5" }\n';
    fs.writeFileSync(p.file('variables.json'), text);
    const r = run(p);
    assert.strictEqual(r.state, 'merged');
    assert.strictEqual(fs.readFileSync(p.file('variables.json'), 'utf8'), text, 'variables.json is byte for byte what the user wrote');
    const line = r.lines.find((l) => l.startsWith(AS_IS)) as string;
    assert.ok(line, r.lines.join('\n'));
    assert.ok(line.includes('history') && line.includes('is not read'), line);
    assert.ok(!r.lines.some((l) => l.includes('rename it to History')), r.lines.join('\n'));
});

test('a merge that stops after its write names the keys it moved in', () =>
{
    for (const stopWith of ['mismatch', 'rename'])
    {
        const p = convertedProject();
        fs.writeFileSync(p.file(OLD), RECREATED);
        const real = fs.renameSync;
        if (stopWith === 'rename') mock.method(fs, 'renameSync', (from: string, to: string) =>
        {
            if (String(from).endsWith(OLD) && String(to).includes(BAK)) throw Object.assign(new Error('disk says no'), { code: 'EIO' });
            return real(from, to);
        });
        try
        {
            const r = run(p, stopWith === 'mismatch' ? { afterWrite: (json) => { fs.writeFileSync(json, '{ "ScoringRounds": "3" }\n'); } } : {});
            assert.strictEqual(r.state, 'left', stopWith);
            assert.ok(r.lines.some((l) => l.includes('moved in: ALFRED_CODE_HISTORY')), `${stopWith}: ${r.lines.join('\n')}`);
        }
        finally { mock.restoreAll(); }
    }
});

test('the merge summary ends with the restart clause, and the skew clause at project and user scope', () =>
{
    for (const scope of ['project', 'user', 'local'] as const)
    {
        const p = convertedProject();
        fs.writeFileSync(p.file(OLD), RECREATED);
        assert.strictEqual(git(p.root, 'init', '-q').status, 0);
        const r = run(p, { scope });
        assert.strictEqual(r.state, 'merged', scope);
        const line = r.lines.find((l) => l.includes('merged into variables.json')) as string;
        assert.ok(line.endsWith(`${BAK}.1; ${scope === 'local' ? '' : `${SKEW}; `}${RESTART}`), `${scope}: ${line}`);
    }
});

test('the merge\'s read-back: a mismatch leaves both files and names the key', () =>
{
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), RECREATED);
    const r = run(p, { afterWrite: (json) => { fs.writeFileSync(json, '{ "ScoringRounds": "3" }\n'); } });
    assert.strictEqual(r.state, 'left');
    assert.ok(r.lines.some((l) => l.includes('did not read back') && l.includes('ALFRED_CODE_HISTORY') && l.includes('both files left as they are')), r.lines.join('\n'));
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), RECREATED);
    assert.ok(fs.existsSync(p.file('variables.json')), 'variables.json is never removed by a merge');
    assert.ok(!fs.existsSync(p.file(`${BAK}.1`)));
});

test('the merge\'s rename fails: variables.json stays merged, .variables stays, and the next run finishes', () =>
{
    const p = convertedProject();
    fs.writeFileSync(p.file(OLD), RECREATED);
    const real = fs.renameSync;
    mock.method(fs, 'renameSync', (from: string, to: string) =>
    {
        if (String(from).endsWith(OLD) && String(to).includes(BAK)) throw Object.assign(new Error('disk says no'), { code: 'EIO' });
        return real(from, to);
    });
    try
    {
        const r = run(p);
        assert.strictEqual(r.state, 'left');
        assert.ok(r.lines.some((l) => l.includes(`${OLD} could not be moved to ${BAK}`) && l.includes('disk says no') && l.includes('next update')), r.lines.join('\n'));
        assert.ok(fs.existsSync(p.file('variables.json')) && fs.existsSync(p.file(OLD)), 'both stand');
        assert.strictEqual(jsonOf(p.file('variables.json')).History, 'off', 'the moved key is in');
    }
    finally { mock.restoreAll(); }
    assert.strictEqual(run(p).state, 'merged', 'the next run finishes');
    assert.ok(fs.existsSync(p.file(`${BAK}.1`)) && !fs.existsSync(p.file(OLD)));
});

test('a held lock stops the merge for this run', () =>
{
    for (const lock of [`${OLD}.lock`, 'variables.json.lock'])
    {
        const p = convertedProject();
        fs.writeFileSync(p.file(OLD), RECREATED);
        fs.writeFileSync(p.file(lock), 'x');
        let t = 0;
        const r = run(p, { timing: { now: () => (t += 10000), sleep: () => undefined, retryMs: 1 } });
        assert.strictEqual(r.state, 'left', lock);
        assert.ok(r.lines[0]?.includes(`${lock} is held by another run`), r.lines.join('\n'));
        assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), RECREATED);
        assert.ok(!('History' in jsonOf(p.file('variables.json'))));
    }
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
    const script = `import { write } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/install/variables.mts')).href)};`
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

// A write the conversion asks for that is refused says so in one wording: 'cannot be read' for an unreadable file, 'could not be written (<why>)' for the rest.
// An ES module's exports cannot be replaced from outside: a load hook appends a stand-in `write` to variables.mts in a child that runs the step.
const refusedWrite = (p: { root: string, dir: string }, why: string): string[] =>
{
    const appended = `\n;write = () => ({ changed: false, why: ${JSON.stringify(why)} });\n`;
    const script = path.join(TMP, `refused-${n++}.mjs`);
    fs.writeFileSync(script, `import { registerHooks } from 'node:module';\nregisterHooks({ load(url, context, nextLoad) { const r = nextLoad(url, context); return url.endsWith('/scripts/install/variables.mts') ? { ...r, source: String(r.source) + ${JSON.stringify(appended)} } : r; } });\nconst { convertVariables } = await import(process.argv[2]);\nconst lines = [];\nconvertVariables({ dataDir: process.argv[3], scope: 'project', projectRoot: process.argv[4], log: (l) => lines.push(l), ledgerRows: {} });\nconsole.log(JSON.stringify(lines));\n`);
    return JSON.parse(spawnSync(process.execPath, [script, pathToFileURL(path.join(ROOT, 'scripts', 'install', 'variables-convert-step.mts')).href, p.dir, p.root], { encoding: 'utf8' }).stdout) as string[];
};
test('a conversion write that is refused says "cannot be read" for an unreadable file and "could not be written (why)" for the rest, in the fresh and the merge path', () =>
{
    const fresh = project();
    assert.deepStrictEqual(refusedWrite(fresh, 'unreadable'), [`variables: variables.json cannot be read - ${OLD} left as it is`]);
    assert.deepStrictEqual(refusedWrite(fresh, 'locked'), [`variables: variables.json could not be written (locked) - ${OLD} left as it is`]);
    const beside = project();
    fs.writeFileSync(beside.file('variables.json'), '{}\n');
    assert.deepStrictEqual(refusedWrite(beside, 'unreadable'), ['variables: variables.json cannot be read - both files left as they are; the next update tries again']);
    assert.deepStrictEqual(refusedWrite(beside, 'locked'), ['variables: variables.json could not be written (locked) - both files left as they are; the next update tries again']);
});

// The documented rollback, taken from the 3.29.0 entry of the update history: the `mv` line, then the removal of variables.json.
const documentedRollback = (): { mv: string, removal: string } =>
{
    const history = fs.readFileSync(path.join(ROOT, 'setup-plugin', 'references', 'update-history.md'), 'utf8');
    const from = history.indexOf("## after 3.28.0 - the stack's variables move to variables.json");
    assert.ok(from >= 0, 'the 3.29.0 entry is in the update history');
    const rest = history.slice(from + 3);
    const entry = rest.slice(0, rest.search(/^## /m) < 0 ? undefined : rest.search(/^## /m));
    const mv = entry.split('\n').find((l) => l.includes('To go back to 3.28.0'));
    const removal = entry.split('\n').find((l) => /delete `<data root>\/variables\.json`/.test(l));
    assert.ok(mv, 'the entry gives the go-back line');
    assert.ok(removal, 'the entry tells the user to delete <data root>/variables.json when going back');
    return { mv, removal };
};

test('the documented rollback restores 3.28.0\'s read, and a re-upgrade after 3.28.0 changed a value keeps that value', () =>
{
    const { mv, removal } = documentedRollback();
    assert.strictEqual(mv, `- To go back to 3.28.0: \`mv <data root>/${BAK} <data root>/${OLD}\`, then install 3.28.0.`);
    assert.match(removal, /a later upgrade/);
    // Each documented step, in order, as the user runs it.
    const steps = (p: { file: (name: string) => string }, withRemoval: boolean): void =>
    {
        fs.renameSync(p.file(BAK), p.file(OLD));
        if (withRemoval) fs.rmSync(p.file('variables.json'));
    };
    const p = project();
    const wanted = readDotenv(p.file(OLD))?.values;
    assert.strictEqual(run(p).state, 'converted');
    steps(p, true);
    assert.deepStrictEqual(readDotenv(p.file(OLD))?.values, wanted);
    assert.deepStrictEqual(readVariables(p.file(OLD))?.values, wanted);
    assert.strictEqual(fs.readFileSync(p.file(OLD), 'utf8'), FIXTURE);
    // 3.28.0 runs and the user changes a value in its file; the re-upgrade carries that value over.
    fs.appendFileSync(p.file(OLD), 'ALFRED_CODE_SCORER_ROUNDS=7\n');
    assert.strictEqual(run(p).state, 'converted');
    assert.strictEqual(jsonOf(p.file('variables.json')).ScoringRounds, '7', 'the value 3.28.0 held is the one the re-upgrade writes');
    assert.strictEqual(fs.readFileSync(p.file(BAK), 'utf8').includes('ALFRED_CODE_SCORER_ROUNDS=7'), true, 'and the backup holds the file as 3.28.0 left it');
    // Control: the same rollback without the removal keeps the older value in variables.json, which is why the entry says to delete it.
    const stale = project();
    assert.strictEqual(run(stale).state, 'converted');
    steps(stale, false);
    fs.appendFileSync(stale.file(OLD), 'ALFRED_CODE_SCORER_ROUNDS=7\n');
    run(stale);
    assert.strictEqual(jsonOf(stale.file('variables.json')).ScoringRounds, '3', 'left in place, variables.json keeps its older value');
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

// ---- Installer level (Task 14): /alfred-code:update over a 3.28.0 install converts the project's .variables before the variables step. ----
// The 3.28.0 install runs from its own release export and its own installer, then this tree's `update --installed-only`, as /alfred-code:update does.
const SEL = 'skill markdown-style\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
const over = (scope: string, updates = 1, more: string[][] = [], tag = 'v3.28.0') =>
{
    const old = releaseExport(tag) ?? ROOT;
    return {
        plugins: PLUGINS, seed: [installerOf(old), ...Array<string>(updates).fill(installerOf(ROOT))], source: [old, ...Array<string>(updates).fill(ROOT)],
        args: [['--scope', scope], ...Array.from({ length: updates }, (_, i) => ['--scope', scope, '--installed-only', ...(more[i] ?? [])])],
    };
};
const readOr = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const ignoredExit = (repo: string, rel: string): number | null => spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: repo, stdio: 'ignore' }).status;
// What a run left in the data folder.
const stateOf = (repo: string) =>
{
    const dir = path.join(repo, '.alfred');
    const held = heldFile(dir);
    return { old: readOr(path.join(dir, OLD)), bak: readOr(path.join(dir, BAK)), json: readOr(path.join(dir, 'variables.json')), heldName: path.basename(held),
        values: heldValues(dir), ignore: readOr(path.join(dir, '.gitignore')), ignored: ignoredExit(repo, '.alfred/variables.json') };
};
const SKEW_LINE = /a teammate on 3\.28\.0 or older reads none of them/;

for (const scope of ['project', 'user', 'local'])
{
    test(`update over 3.28.0 converts at ${scope} scope`, skipWithout('v3.28.0'), () =>
    {
        const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over(scope), each: (repo) => stateOf(repo) });
        const before = steps[0]!;
        const after = steps[1]!;
        assert.strictEqual(before.heldName, OLD, 'the 3.28.0 install holds a .variables');
        assert.strictEqual(after.heldName, 'variables.json', outs[1]);
        assert.deepStrictEqual(after.values, before.values, 'no value is lost');
        assert.strictEqual(after.old, null, '.variables is gone');
        assert.strictEqual(after.bak, before.old, '.variables.bak is the 3.28.0 file byte for byte');
        assert.ok(after.json !== null && after.json.endsWith('\n'));
        assert.ok(/variables: \.variables moved to variables\.json \(\d+ keys?, \d+ comment lines? kept in \.variables\.bak\)/.test(String(outs[1])), String(outs[1]));
        if (scope === 'local')
        {
            assert.ok(!SKEW_LINE.test(String(outs[1])), 'a local-scope line has no skew clause');
            return;
        }
        assert.ok(SKEW_LINE.test(String(outs[1])), String(outs[1]));
        assert.strictEqual(String(outs[1]).split('data root: .alfred/.gitignore rewritten').length - 1, 1, 'the data root .gitignore is rewritten once in the run');
        assert.ok(/^!\/variables\.json$/m.test(String(after.ignore)), String(after.ignore));
        assert.ok(!/^!\/\.variables$/m.test(String(after.ignore)), 'the old re-include is gone once no .variables stands');
        assert.strictEqual(after.ignored, 1, 'git does not ignore variables.json');
    });
}

test('local scope, tracked .variables: left as it is, named, and still read', skipWithout('v3.28.0'), () =>
{
    const run = seedRun(['install', 'update'], SEL, { ...over('local'),
        each: (repo, i) =>
        {
            if (i === 0)
            {
                git(repo, 'add', '-f', '.alfred/.variables');
                assert.strictEqual(git(repo, 'commit', '-q', '-m', 'team variables').status, 0);
            }
            const state = stateOf(repo);
            return { ...state, read: layoutRead(repo, Object.keys(heldValues(path.join(repo, '.alfred')))) };
        } });
    const before = run.steps[0]!;
    const after = run.steps[1]!;
    assert.strictEqual(after.old, before.old, '.variables is unchanged');
    assert.strictEqual(after.json, null, 'no variables.json is made');
    assert.strictEqual(after.bak, null);
    assert.ok(/variables: \.variables is tracked by git here - left for a project-scope run/.test(String(run.outs[1])), String(run.outs[1]));
    assert.deepStrictEqual(after.read, before.values, 'layout.variablesOf still reads the values');
});
// The values the hooks' own reader answers for the project (settings files included), for the keys the old file holds.
const layoutRead = (repo: string, keys: string[]): Record<string, string> =>
{
    const read = variablesOf(repo, { env: { CLAUDE_CONFIG_DIR: path.join(path.dirname(repo), 'acct') }, dataRoot: '.alfred' }).values;
    return Object.fromEntries(keys.map((k) => [k, read[k] as string]));
};

// Task 19 matrix M13b: a 3.28.0 install whose user wrote ALFRED_CODE_AGENTS=claude,cursor at the end of .variables (3.28.0 has no such row). The update converts it
// to the file a fresh install writes: Agents an array of both values, every key in the catalog's order - a key written last in the old file is no reason to read last.
test('update over a 3.28.0 .variables holding ALFRED_CODE_AGENTS writes Agents as an array, with the keys in the catalog order', skipWithout('v3.28.0'), () =>
{
    const catalog = (JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'environment.json'), 'utf8')) as { env: { key: string }[] }).env.map((r) => r.key);
    const { steps } = seedRun(['install', 'update'], SEL, { ...over('project'),
        each: (repo, i) =>
        {
            if (i === 0) fs.appendFileSync(path.join(repo, '.alfred', OLD), 'ALFRED_CODE_AGENTS=claude,cursor\n');
            return readOr(path.join(repo, '.alfred', 'variables.json'));
        } });
    const data = JSON.parse(String(steps[1])) as Record<string, unknown>;
    assert.deepStrictEqual(data.Agents, ['claude', 'cursor']);
    const wanted = catalog.map((k) => jsonNameOf(k)).filter((k) => k in data);
    assert.deepStrictEqual(Object.keys(data), wanted, 'the catalog keys stand in the catalog order');
});

test('a 3.28.0 project .gitignore holding git-hygiene\'s own pair gains !/<root>/variables.json, and the converted file is trackable', skipWithout('v3.28.0'), () =>
{
    const own = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n';
    const { steps } = seedRun(['install', 'update'], SEL, { ...over('project'),
        prepare: (repo) => fs.writeFileSync(path.join(repo, '.gitignore'), `node_modules/\n${own}`),
        each: (repo) => ({ ...stateOf(repo), project: readOr(path.join(repo, '.gitignore')), tracked: git(repo, 'add', '-n', '.alfred/variables.json').status }) });
    assert.match(String(steps[0]!.project), /^!\/\.alfred\/\.variables$/m, 'the 3.28.0 pair re-includes .variables');
    assert.doesNotMatch(String(steps[0]!.project), /variables\.json/);
    const after = steps[1]!;
    assert.match(String(after.project), /^\/\.alfred\/\*$/m);
    assert.match(String(after.project), /^!\/\.alfred\/variables\.json$/m, String(after.project));
    assert.doesNotMatch(String(after.project), /^!\/\.alfred\/\.variables$/m, 'the old re-include goes with the old file');
    assert.match(String(after.project), /node_modules\//, 'the user\'s own line stays');
    assert.strictEqual(after.heldName, 'variables.json');
    assert.strictEqual(after.ignored, 1);
    assert.strictEqual(after.tracked, 0, 'git add accepts the converted file');
});

test('a user\'s own data-root ignore that hides variables.json leaves .variables and names the line to add', skipWithout('v3.28.0'), () =>
{
    const mine = '/*\n!/.gitignore\n!/.variables\n';
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2),
        each: (repo, i) =>
        {
            const state = stateOf(repo);
            if (i === 0) fs.writeFileSync(path.join(repo, '.alfred', '.gitignore'), mine);
            if (i === 1) fs.appendFileSync(path.join(repo, '.alfred', '.gitignore'), '!/variables.json\n');
            return state;
        } });
    assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
    assert.strictEqual(steps[1]!.json, null);
    assert.strictEqual(steps[1]!.old, steps[0]!.old, '.variables is unchanged');
    assert.match(String(outs[1]), /!! variables: \.alfred\/variables\.json is ignored by \.alfred\/\.gitignore:1 - add !\/variables\.json to \.alfred\/\.gitignore, then update/);
    assert.strictEqual(steps[1]!.ignore, mine, 'the user\'s file is not edited');
    assert.strictEqual(steps[2]!.heldName, 'variables.json', 'the next run converts once the line is there');
    assert.deepStrictEqual(steps[2]!.values, steps[0]!.values);
});

test('a git that times out leaves .variables, and the next run converts', { ...skipWithout('v3.28.0'), timeout: 240000 }, () =>
{
    const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    // `exec sleep` makes the 5 s timeout kill the sleeper itself, so nothing is left behind. The flag file lives in the sandbox's HOME.
    const body = `case "$*" in *check-ignore*) if [ -f "$HOME/slow-git" ]; then exec sleep 7; fi;; esac\nexec "${real}" "$@"`;
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2), tools: { git: body },
        each: (repo, i) =>
        {
            const flag = path.join(path.dirname(repo), 'slow-git');
            if (i === 0) fs.writeFileSync(flag, '');
            if (i === 1) fs.rmSync(flag, { force: true });
            return stateOf(repo);
        } });
    assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
    assert.strictEqual(steps[1]!.json, null, 'no variables.json this run');
    assert.strictEqual(steps[1]!.old, steps[0]!.old, '.variables is unchanged');
    assert.match(String(outs[1]), /!! variables: git could not say whether \.alfred\/variables\.json would be ignored \(.+\) - \.variables left; the next update tries again/);
    assert.strictEqual(steps[2]!.heldName, 'variables.json', 'the next run converts');
    assert.deepStrictEqual(steps[2]!.values, steps[0]!.values);
});

test('--print-plan converts nothing', skipWithout('v3.28.0'), () =>
{
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project', 1, [['--print-plan']]), each: (repo) => stateOf(repo) });
    assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
    assert.strictEqual(steps[1]!.json, null);
    assert.strictEqual(steps[1]!.bak, null);
    assert.strictEqual(steps[1]!.old, steps[0]!.old);
});

test('the override line names variables.json after the update converted the file', skipWithout('v3.28.0'), () =>
{
    const { outs } = seedRun(['install', 'update'], SEL, { ...over('project', 1, [['--memory', 'custom']]),
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const file = path.join(repo, '.claude', 'settings.local.json');
                const data = JSON.parse(readOr(file) ?? '{}') as { env?: Record<string, string> };
                data.env = { ...(data.env ?? {}), ALFRED_CODE_MEMORY: 'default' };
                fs.writeFileSync(file, JSON.stringify(data, null, 2));
            }
            return null;
        } });
    assert.match(String(outs[1]), /variables: ALFRED_CODE_MEMORY set in \.claude\/settings\.local\.json \(it overrides variables\.json here\)/, String(outs[1]));
});

test('a rename that fails when the new file cannot be removed says to move the old file to its backup by hand', () =>
{
    const p = project();
    const json = p.file('variables.json');
    try
    {
        blockBackup('EACCES', Infinity);
        const realRm = fs.rmSync;
        mock.method(fs, 'rmSync', (target: fs.PathLike, options?: fs.RmOptions) => { if (String(target) === json) throw busy('EACCES'); return realRm(target, options); });
        const r = run(p, { timing: fast });
        const line = r.lines[0] as string;
        assert.ok(line.includes(`move ${OLD} to ${BAK} by hand, or run: rm "${json}"`), line);
        assert.ok(!line.includes(`remove ${OLD} by hand`), line);
    }
    finally { mock.restoreAll(); }
});

test('a logger that throws while a lock is released never leaves the second lock held', () =>
{
    const p = project();
    const oldLock = p.file(`${OLD}.lock`);
    const jsonLock = p.file('variables.json.lock');
    try
    {
        // The unlink of the second lock fails, then the logger throws on the line that names it: the first lock must still go.
        const realUnlink = fs.unlinkSync;
        mock.method(fs, 'unlinkSync', (target: fs.PathLike) => { if (String(target) === jsonLock) throw busy('EACCES'); return realUnlink(target); });
        const lines: string[] = [];
        assert.throws(() => convertVariables({ dataDir: p.dir, scope: 'project', projectRoot: p.root, ledgerRows: {},
            log: (l) => { lines.push(l); if (/could not be removed/.test(l)) throw new Error('the logger failed'); } }), /the logger failed/);
        assert.ok(!fs.existsSync(oldLock), 'the first lock is released although the logger threw');
        assert.ok(lines.some((l) => l.includes(`rm "${jsonLock}"`)), lines.join('\n'));
    }
    finally { mock.restoreAll(); fs.rmSync(jsonLock, { force: true }); }
});

// ---- Fix round 1 ----
test('a data-root .gitignore that cannot be written leaves .variables, says so, and the next run converts', skipWithout('v3.28.0'), () =>
{
    let ignoreFile = '';
    try
    {
        const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2),
            each: (repo, i) =>
            {
                ignoreFile = path.join(repo, '.alfred', '.gitignore');
                const state = stateOf(repo);
                if (i === 0) fs.chmodSync(ignoreFile, 0o444);
                if (i === 1) fs.chmodSync(ignoreFile, 0o644);
                return state;
            } });
        assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
        assert.strictEqual(steps[1]!.json, null, 'no variables.json');
        assert.strictEqual(steps[1]!.bak, null, 'no backup');
        assert.strictEqual(steps[1]!.old, steps[0]!.old, '.variables is unchanged');
        assert.match(String(outs[1]), /!! variables: \.alfred\/\.gitignore could not be written \(.+\) - \.variables left; the next update tries again/);
        assert.strictEqual(steps[2]!.heldName, 'variables.json', 'the next run converts');
        assert.deepStrictEqual(steps[2]!.values, steps[0]!.values);
        assert.strictEqual(steps[2]!.ignored, 1);
    }
    finally { try { fs.chmodSync(ignoreFile, 0o644); } catch { /* the sandbox is gone */ } }
});

// The user's rule (2026-12-21): /alfred-code:update takes a project installed by 3.28.0 to the full 3.29.0 state. A teammate still on 3.28.0 re-creates
// .variables after the first update; the next update merges it into variables.json. The update step is the conversion step's merge branch.
for (const scope of ['project', 'local'])
{
    test(`update over 3.28.0, then a re-created .variables, then an update merges it at ${scope} scope`, skipWithout('v3.28.0'), () =>
    {
        let recreated = '';
        const { steps, outs } = seedRun(['install', 'update', 'update', 'update'], SEL, { ...over(scope, 3),
            each: (repo, i) =>
            {
                const dir = path.join(repo, '.alfred');
                const state = { ...stateOf(repo), bak1: readOr(path.join(dir, `${BAK}.1`)) };
                if (i === 1)
                {
                    // The install seeds every key, so a changed one moves in (variables.json holds the stack's own seed) - except one the user edited in variables.json since.
                    const file = path.join(dir, 'variables.json');
                    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"History": "3"', '"History": "5"'));
                    recreated = `${state.bak ?? ''}ALFRED_CODE_HISTORY=7\nALFRED_CODE_SCORING_ROUNDS=9\nMY_OWN_KEY=1\n`;
                    fs.writeFileSync(path.join(dir, OLD), recreated);
                }
                return state;
            } });
        assert.strictEqual(steps[1]!.heldName, 'variables.json', outs[1]);
        const after = steps[2]!;
        assert.strictEqual(after.old, null, `.variables is gone: ${outs[2]}`);
        assert.strictEqual(after.bak1, recreated, 'the leftover is .variables.bak.1, byte for byte');
        assert.strictEqual(after.bak, steps[1]!.bak, 'the first backup is untouched');
        assert.strictEqual(after.values.ALFRED_CODE_HISTORY, '5', 'the key the user edited in variables.json keeps its value');
        assert.strictEqual(after.values.ALFRED_CODE_SCORING_ROUNDS, '9', 'a key variables.json holds as the stack\'s own seed takes the old file\'s value');
        assert.strictEqual(after.values.MY_OWN_KEY, '1', 'a new key moves in');
        for (const [key, value] of Object.entries(steps[1]!.values)) if (!['ALFRED_CODE_HISTORY', 'ALFRED_CODE_SCORING_ROUNDS'].includes(key)) assert.strictEqual(after.values[key], value, key);
        assert.match(String(outs[2]), /variables: \.variables merged into variables\.json \(\d+ keys? moved in, \d+ kept, \d+ equal\) - \.variables kept as \.variables\.bak\.1/);
        assert.match(String(outs[2]), /variables: MY_OWN_KEY moved in from \.variables - variables\.json did not hold it/);
        assert.match(String(outs[2]), /variables: ALFRED_CODE_SCORING_ROUNDS moved in from \.variables - variables\.json held the stack's own seed/);
        assert.match(String(outs[2]), /variables: ALFRED_CODE_HISTORY kept as variables\.json has it/);
        assert.match(String(outs[3]), /^(?![\s\S]*variables: \.variables merged)/, 'the next run merges nothing');
        assert.deepStrictEqual(steps[3]!.values, after.values, 'a further run changes nothing');
        assert.strictEqual(steps[3]!.json, after.json);
        if (scope !== 'local') assert.strictEqual(after.ignored, 1, 'git still does not ignore variables.json');
    });
}

test('a project .gitignore that cannot be written is named in the stop line, not the data root\'s', skipWithout('v3.28.0'), () =>
{
    const own = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n';
    let projectIgnore = '';
    try
    {
        const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2),
            prepare: (repo) => fs.writeFileSync(path.join(repo, '.gitignore'), `node_modules/\n${own}`),
            each: (repo, i) =>
            {
                projectIgnore = path.join(repo, '.gitignore');
                const state = stateOf(repo);
                if (i === 0) fs.chmodSync(projectIgnore, 0o444);
                if (i === 1) fs.chmodSync(projectIgnore, 0o644);
                return state;
            } });
        assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
        assert.match(String(outs[1]), /!! variables: \.gitignore could not be written \(.+\) - \.variables left; the next update tries again/, String(outs[1]));
        assert.doesNotMatch(String(outs[1]), /!! variables: \.alfred\/\.gitignore could not be written/);
        // The refused file is named once in the run, though two steps ask for the rewrite.
        assert.strictEqual(String(outs[1]).split('ignore line was not rewritten').length - 1, 1, String(outs[1]));
        assert.strictEqual(steps[2]!.heldName, 'variables.json', 'the next run converts');
    }
    finally { try { fs.chmodSync(projectIgnore, 0o644); } catch { /* the sandbox is gone */ } }
});

// Git does not read a linked project .gitignore, so the old line in it hides nothing and the missing re-include has no effect: the update says so once and converts.
test('a linked project .gitignore is noted once and the conversion goes on', { ...skipWithout('v3.28.0'), skip: process.platform === 'win32' ? 'links need a POSIX user' : skipWithout('v3.28.0').skip }, () =>
{
    const own = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n';
    const target = path.join(TMP, `linked-gitignore-${n++}`);
    fs.writeFileSync(target, `node_modules/\n${own}`);
    let afterInstall = '';
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2),
        prepare: (repo) => fs.symlinkSync(target, path.join(repo, '.gitignore')),
        each: (repo, i) => { if (i === 0) afterInstall = fs.readFileSync(target, 'utf8'); return stateOf(repo); } });
    assert.strictEqual(steps[1]!.heldName, 'variables.json', String(outs[1]));
    assert.strictEqual(String(outs[1]).split('ignore line was not rewritten').length - 1, 1, String(outs[1]));
    assert.match(String(outs[1]), /\.gitignore: the earlier \.alfred\/ ignore line was not rewritten \(the \.gitignore is a link/);
    assert.doesNotMatch(String(outs[1]), /!! variables: \.gitignore could not be written/);
    // The 3.28.0 install wrote through the link itself; the update leaves what it wrote as it is.
    assert.strictEqual(fs.readFileSync(target, 'utf8'), afterInstall, 'the update does not write the link\'s target');
});

// Git does read a linked info/exclude, so a refusal there keeps the stop: the re-include line is missing and git would hide variables.json.
test('a linked .git/info/exclude holding the old line stops the conversion and names the file', { ...skipWithout('v3.28.0'), skip: process.platform === 'win32' ? 'links need a POSIX user' : skipWithout('v3.28.0').skip }, () =>
{
    const own = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n';
    const target = path.join(TMP, `linked-exclude-${n++}`);
    fs.writeFileSync(target, own);
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project', 2),
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const exclude = path.join(repo, '.git', 'info', 'exclude');
                fs.rmSync(exclude, { force: true });
                fs.symlinkSync(target, exclude);
            }
            return stateOf(repo);
        } });
    assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
    assert.match(String(outs[1]), /!! variables: \.git\/info\/exclude could not be written \(the exclude file is a link.+\) - \.variables left; the next update tries again/, String(outs[1]));
    assert.strictEqual(fs.readFileSync(target, 'utf8'), own, 'the link\'s target is never written');
});

const asRoot = process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0);
test('a project .gitignore that cannot be read stops the update, names the file, and the next run converts', { ...skipWithout('v3.28.0'), skip: asRoot ? 'chmod 000 does not hold as root or on Windows' : skipWithout('v3.28.0').skip }, () =>
{
    const own = '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n';
    let projectIgnore = '';
    try
    {
        const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2),
            prepare: (repo) => fs.writeFileSync(path.join(repo, '.gitignore'), `node_modules/\n${own}`),
            each: (repo, i) =>
            {
                projectIgnore = path.join(repo, '.gitignore');
                const state = stateOf(repo);
                if (i === 0) fs.chmodSync(projectIgnore, 0o000);
                if (i === 1) fs.chmodSync(projectIgnore, 0o644);
                return state;
            } });
        assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
        assert.match(String(outs[1]), /!! variables: \.gitignore could not be read \(.+\) - \.variables left; the next update tries again/, String(outs[1]));
        assert.strictEqual(steps[2]!.heldName, 'variables.json', 'the next run converts');
    }
    finally { try { fs.chmodSync(projectIgnore, 0o644); } catch { /* the sandbox is gone */ } }
});

test('a git that times out while the own lines are rewritten stops the update and the next run converts', { ...skipWithout('v3.28.0'), timeout: 240000 }, () =>
{
    const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const body = `case "$*" in *--git-path*) if [ -f "$HOME/slow-git" ]; then exec sleep 7; fi;; esac\nexec "${real}" "$@"`;
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { ...over('project', 2), tools: { git: body },
        each: (repo, i) =>
        {
            const flag = path.join(path.dirname(repo), 'slow-git');
            if (i === 0) fs.writeFileSync(flag, '');
            if (i === 1) fs.rmSync(flag, { force: true });
            return stateOf(repo);
        } });
    assert.strictEqual(steps[1]!.heldName, OLD, String(outs[1]));
    assert.strictEqual(steps[1]!.json, null, 'no variables.json this run');
    assert.match(String(outs[1]), /!! variables: .+ could not be written \(.+\) - \.variables left; the next update tries again/, String(outs[1]));
    assert.strictEqual(steps[2]!.heldName, 'variables.json', 'the next run converts');
});

test('a local install whose .git/info/exclude cannot be read completes, and the note names the file', { ...skipWithout('v3.28.0'), skip: asRoot ? 'chmod 000 does not hold as root or on Windows' : skipWithout('v3.28.0').skip }, () =>
{
    let exclude = '';
    try
    {
        const { outs } = seedRun(['install', 'update'], SEL, { ...over('local'),
            each: (repo, i) => { exclude = path.join(repo, '.git', 'info', 'exclude'); if (i === 0) fs.chmodSync(exclude, 0o000); return null; } });
        assert.match(String(outs[1]), /\.git\/info\/exclude.*could not be (read|removed).*\(.+\)/, String(outs[1]));
    }
    finally { try { fs.chmodSync(exclude, 0o644); } catch { /* the sandbox is gone */ } }
});

test('reincludeAdvice asks git for the prefix with a 5 s timeout, and a failure gives no advice', async () =>
{
    const { reincludeAdvice } = await import('../scripts/install/alfred-code-variables.mts');
    const seen: Array<Record<string, unknown>> = [];
    const ctx = (answer: () => string) => ({ projectRoot: '/x', rt: { execCommand: (_bin: string, _argv: string[], opts: Record<string, unknown>) => { seen.push(opts); return answer(); } } }) as never;
    assert.deepStrictEqual(reincludeAdvice(ctx(() => 'sub/\n'), '.alfred', '.gitignore'), { line: '!/sub/.alfred/variables.json', file: '.gitignore' });
    assert.strictEqual(seen[0]?.timeout, 5000, 'the call carries the timeout');
    assert.strictEqual(reincludeAdvice(ctx(() => { throw Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }); }), '.alfred', '.gitignore'), null, 'a timed-out git gives no advice');
    assert.strictEqual(seen[1]?.timeout, 5000);
});

test('renamedRows moves only a pair the file really renamed: it holds the new key and not the old one', () =>
{
    const renames = { ALFRED_CODE_SCORING_LEVEL: 'ALFRED_CODE_SCORER_LEVEL', ALFRED_CODE_SCORING_ROUNDS: 'ALFRED_CODE_SCORER_ROUNDS' };
    const rows = { ALFRED_CODE_SCORER_LEVEL: 'h1', ALFRED_CODE_SCORER_ROUNDS: 'h2', ALFRED_CODE_HISTORY: 'h3' };
    assert.deepStrictEqual(renamedRows(rows, { ALFRED_CODE_SCORING_LEVEL: '80', ALFRED_CODE_SCORING_ROUNDS: '3' }, renames), [['ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORER_LEVEL'], ['ALFRED_CODE_SCORING_ROUNDS', 'ALFRED_CODE_SCORER_ROUNDS']]);
    assert.deepStrictEqual(renamedRows(rows, { ALFRED_CODE_SCORING_LEVEL: '70', ALFRED_CODE_SCORER_LEVEL: '80' }, renames), [], 'both keys kept: the stack\'s row stays with the old key');
    assert.deepStrictEqual(renamedRows(rows, { ALFRED_CODE_SCORER_LEVEL: '80' }, renames), [], 'the file still holds the old key only');
    assert.deepStrictEqual(renamedRows({ ALFRED_CODE_SCORER_LEVEL: 'h1', ALFRED_CODE_SCORING_LEVEL: 'h9' }, { ALFRED_CODE_SCORING_LEVEL: '80' }, renames), [], 'a row already under the new key is never replaced');
    assert.deepStrictEqual(renamedRows({}, { ALFRED_CODE_SCORING_LEVEL: '80' }, renames), [], 'a second run finds nothing to move');
});

test('ledger rows under the old spelling move by the state on disk, on any later run, and a further run changes nothing', { ...skipWithout('v3.0.0'), timeout: 240000 }, () =>
{
    const stampLine = (repo: string): string => /^managed-env: ?(.*)$/m.exec(readOr(path.join(repo, '.claude', 'alfred-code.stamp')) ?? '')?.[1] ?? '';
    const { steps } = seedRun(['install', 'update', 'update', 'update'], 'agent aspnet-implementer\nrule markdown-docs\n', { ...over('project', 3, [], 'v3.0.0'),
        each: (repo, i) =>
        {
            const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
            const line = stampLine(repo);
            if (i === 1)
            {
                // A run that converted, then a stamp that still holds the rows under the old spelling (a crash before the stamp was written).
                const back = (text: string): string => text.replace('ALFRED_CODE_SCORING_LEVEL=', 'ALFRED_CODE_SCORER_LEVEL=').replace('ALFRED_CODE_SCORING_ROUNDS=', 'ALFRED_CODE_SCORER_ROUNDS=');
                fs.writeFileSync(stamp, (readOr(stamp) ?? '').replace(/^managed-env: ?(.*)$/m, (_m, rest: string) => `managed-env: ${back(rest)}`));
            }
            return { line, held: path.basename(heldFile(path.join(repo, '.alfred'))) };
        } });
    assert.ok(steps[0]!.line.includes('ALFRED_CODE_SCORER_LEVEL='), '3.0.0 ledgered the old spelling');
    assert.strictEqual(steps[1]!.held, 'variables.json');
    assert.ok(steps[1]!.line.includes('ALFRED_CODE_SCORING_LEVEL=') && steps[1]!.line.includes('ALFRED_CODE_SCORING_ROUNDS='), 'the converting run moved the rows');
    assert.ok(steps[2]!.line.includes('ALFRED_CODE_SCORING_LEVEL=') && steps[2]!.line.includes('ALFRED_CODE_SCORING_ROUNDS='), `a later run moves rows left under the old spelling: ${steps[2]!.line}`);
    assert.ok(!steps[2]!.line.includes('ALFRED_CODE_SCORER_'));
    assert.strictEqual(steps[3]!.line, steps[2]!.line, 'a further run changes nothing');
});

test('a project in a subfolder of its repo: the advice names the line relative to the rule\'s own folder', skipWithout('v3.28.0'), () =>
{
    // A repo at the home directory is no project's top (the installer's gitRoot seam): the project is the subfolder, the repo top is its parent.
    const mine = '/*\n!/.gitignore\n!/.variables\n';
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project', 1), cwds: ['proj', 'proj'],
        prepare: (_repo, work) => { fs.mkdirSync(path.join(work, 'proj')); assert.strictEqual(git(work, 'init', '-q').status, 0); },
        each: (repo, i) =>
        {
            const dir = path.join(path.dirname(repo), 'proj', '.alfred');
            const state = { old: readOr(path.join(dir, OLD)), json: readOr(path.join(dir, 'variables.json')) };
            if (i === 0) fs.writeFileSync(path.join(dir, '.gitignore'), mine);
            return state;
        } });
    assert.strictEqual(steps[1]!.json, null, String(outs[1]));
    assert.strictEqual(steps[1]!.old, steps[0]!.old);
    assert.match(String(outs[1]), /!! variables: \.alfred\/variables\.json is ignored by proj\/\.alfred\/\.gitignore:1 - add !\/variables\.json to proj\/\.alfred\/\.gitignore, then update/);
});

test('uninstall converts nothing', skipWithout('v3.28.0'), () =>
{
    const old = releaseExport('v3.28.0') ?? ROOT;
    const { steps, outs } = seedRun(['install', 'uninstall'], SEL, { plugins: PLUGINS, seed: [installerOf(old), installerOf(ROOT)], source: [old, ROOT], args: [['--scope', 'project'], ['--scope', 'project']],
        each: (repo) => ({ json: readOr(path.join(repo, '.alfred', 'variables.json')), bak: readOr(path.join(repo, '.alfred', BAK)) }) });
    assert.strictEqual(steps[1]!.json, null, String(outs[1]));
    assert.strictEqual(steps[1]!.bak, null);
    assert.ok(!/moved to variables\.json/.test(String(outs[1])), String(outs[1]));
});
