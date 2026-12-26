// `variables.js env`: one test per state of the spec's states table, on project folders laid out here, with the child
// processes (the docs probe, the presence read) stubbed through the Runner. No real `claude` or hook runs.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { allowProblemDetail, envRows, formatEnv, invalidReason, spawnRunner, withGuardFacts, type EnvRow, type Runner } from '../scripts/variables-env.mts';
import { configureView, validateView } from '../scripts/variables-env/view.mts';
import { realLong, samePath } from '../scripts/test-paths.mts';
import { putWorkspace } from './workspace-fixture.mts';
import * as layout from '../stack/hooks/layout.mts';
import { BROKEN_LOCAL, UNREAD_TEAM, YOURS_UNKNOWN, layTeam, localText, teamText } from './agents-mine-fixture.mts';

const CATALOG = {
    secret_key_pattern: '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$',
    env: [
        { key: 'ALFRED_CODE_DOCS_VERSIONING', default: 'git', what: 'how the docs are versioned. More text.', validate: { type: 'enum', values: ['git', 'local'] } },
        { key: 'ALFRED_CODE_INSTRUMENT', default: '0', what: 'the instrumentation switch', validate: { type: 'enum', values: ['0', '1'] } },
        { key: 'ALFRED_CODE_SCORING', default: '1', renamed_from: 'ALFRED_CODE_SCORER', what: 'grades outputs', validate: { type: 'enum', values: ['0', '1'] } },
        { key: 'ALFRED_CODE_SCORING_LEVEL', default: '80', renamed_from: 'ALFRED_CODE_SCORER_LEVEL', what: 'the pass score', validate: { type: 'percent', min: 60, max: 100 } },
        { key: 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', default: '400000', group_off: '0', what: 'the 1M trigger', validate: { type: 'tokens', min: 0, off: '0' } },
        { key: 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K', default: '280000', asked_with: 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', what: 'the 300K trigger', validate: { type: 'tokens', min: 0, off: '0' } },
        { key: 'ALFRED_CODE_HISTORY', default: '3', what: 'earlier sessions shown', validate: { type: 'int', min: 0, max: 10, off: '0' } },
        { key: 'ALFRED_CODE_HOOKS_OFF', default: '', what: 'hooks switched off', validate: { type: 'csv' } },
        { key: 'ALFRED_CODE_WORKSPACE', default: '1', seed: false, what: 'workspace layering', validate: { type: 'enum', values: ['0', '1'] } },
        { key: 'ALFRED_CODE_AUTO_RUN', default: '', seed: false, what: 'the auto-run mode', validate: { type: 'enum', values: ['0', '1'] } },
        { key: 'ALFRED_CODE_FETCH_TOKEN', default: '', what: 'a credential', validate: { type: 'csv' } },
    ],
};
const MIGRATIONS = {
    migrations: [
        { id: 'sentry', why: 'the sentry server is gone', remove_settings_env: { key: 'ALFRED_CODE_SENTRY_AUTH' } },
        { id: 'monitor', why: 'the monitor hook is gone', remove_settings_env: { key: 'ALFRED_CODE_MONITOR' } },
        { id: 'push-gate', why: 'folded into the off-list', fold_settings_env: { key: 'ALFRED_CODE_PUSH_GATE', when_value: '0', into: 'ALFRED_CODE_HOOKS_OFF', entry: 'guard-ungated-commit:push' } },
    ],
};

interface Project { root: string; dir: string; env: NodeJS.ProcessEnv; catalog: string; migrations: string }
const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

// A project folder with the given `.variables` lines and settings.local.json env; HOME-free, the account folder empty.
function project(variables: string[] | null, local: Record<string, unknown> | string | null = null, shared: Record<string, unknown> | null = null): Project
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'variables-env-')));
    made.push(dir);
    const root = path.join(dir, 'repo');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    if (variables) { fs.mkdirSync(path.join(root, '.alfred')); fs.writeFileSync(path.join(root, '.alfred', '.variables'), `${variables.join('\n')}\n`); }
    if (typeof local === 'string') fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), local);
    else if (local) fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ env: local }));
    if (shared) fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ env: shared }));
    const catalog = path.join(dir, 'environment.json');
    const migrations = path.join(dir, 'migrations.json');
    fs.writeFileSync(catalog, JSON.stringify(CATALOG));
    fs.writeFileSync(migrations, JSON.stringify(MIGRATIONS));
    return { root, dir, env: { CLAUDE_CONFIG_DIR: path.join(dir, 'acct') }, catalog, migrations };
}

const noRun: Runner = () => ({ status: 1, stdout: '', stderr: 'no child expected' });
// The CLI children read the account's settings.json by CLAUDE_CONFIG_DIR: point it into the project's own folder for the spawn,
// so the developer's real ~/.claude/settings.json (an ALFRED_CODE_AGENTS or a switch in it) never decides a result.
function spawnVariables(p: Project, argv: string[], opts: { timeoutMs: number }): ReturnType<typeof spawnRunner>
{
    const before = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = p.env.CLAUDE_CONFIG_DIR as string;
    try { return spawnRunner([path.join(import.meta.dirname, '..', 'scripts', 'variables.js'), ...argv], opts); }
    finally { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; }
}
const read = (p: Project, run: Runner = noRun): { rows: EnvRow[]; notes: string[] } => envRows({ root: p.root, catalog: p.catalog, migrations: p.migrations, env: p.env, run });
const rowOf = (got: { rows: EnvRow[] }, key: string): EnvRow => got.rows.find((r) => r.key === key) as EnvRow;
const FULL = ['ALFRED_CODE_DOCS_VERSIONING=git', 'ALFRED_CODE_INSTRUMENT=0', 'ALFRED_CODE_SCORING=1', 'ALFRED_CODE_SCORING_LEVEL=80', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=400000',
    'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=280000', 'ALFRED_CODE_HISTORY=3'];

test('env: rows follow the catalog order, one per row, then the keys it does not list', () =>
{
    const p = project(FULL, { ALFRED_CODE_HOOKS_OFF: 'a', ALFRED_CODE_ZED: '1', ALFRED_CODE_ALPHA: '2' });
    assert.deepStrictEqual(read(p).rows.map((r) => r.key), [...CATALOG.env.map((r) => r.key), 'ALFRED_CODE_ALPHA', 'ALFRED_CODE_ZED']);
});

test('env: a catalog and a migrations file saved with a byte order mark read as without it', () =>
{
    const p = project(FULL);
    const plain = read(p);
    for (const file of [p.catalog, p.migrations]) fs.writeFileSync(file, `\u{FEFF}${fs.readFileSync(file, 'utf8')}`);
    assert.deepStrictEqual(read(p), plain);
});

test('env: a value that passes the catalog check is ok, with its source and the first clause of what', () =>
{
    const row = rowOf(read(project(FULL)), 'ALFRED_CODE_INSTRUMENT');
    assert.deepStrictEqual([row.state, row.detail, row.value, row.source, row.ridesWith, row.what], ['ok', '', '0', 'own', '-', 'the instrumentation switch']);
    assert.strictEqual(rowOf(read(project(FULL)), 'ALFRED_CODE_DOCS_VERSIONING').what, 'how the docs are versioned');
});

test('the env view reads the own variables.json', () =>
{
    const p = project(null);
    fs.mkdirSync(path.join(p.root, '.alfred'));
    fs.writeFileSync(path.join(p.root, '.alfred', layout.VARIABLES_FILE), `${JSON.stringify({ [layout.jsonNameOf('ALFRED_CODE_HISTORY')]: '7', ALFRED_CODE_ZED: '1' })}\n`);
    const got = read(p);
    const row = rowOf(got, 'ALFRED_CODE_HISTORY');
    assert.deepStrictEqual([row.state, row.value, row.source], ['ok', '7', 'own']);
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_ZED')?.source], ['own'], 'a key the catalog does not list is read from the same file');
});

test('env: a row no file holds is introduced, and its value is the catalog default', () =>
{
    const row = rowOf(read(project(FULL.filter((l) => !l.includes('HISTORY')))), 'ALFRED_CODE_HISTORY');
    assert.deepStrictEqual([row.state, row.value, row.source], ['introduced', '3', 'default']);
});

test('env: a missing docs versioning reads probed <value> with the mode line\'s reason', () =>
{
    const calls: string[][] = [];
    const run: Runner = (argv) => { calls.push(argv); return { status: 0, stdout: 'mode: overlay (docs are kept out of git - branch versions live in .branches/)\nbranch: main\n', stderr: '' }; };
    const p = project(FULL.filter((l) => !l.includes('DOCS_VERSIONING')));
    const row = rowOf(read(p, run), 'ALFRED_CODE_DOCS_VERSIONING');
    assert.deepStrictEqual([row.state, row.detail, row.value], ['probed', 'local - docs are kept out of git - branch versions live in .branches/', 'git']);
    assert.strictEqual(calls.length, 1, 'one probe');
    assert.ok(samePath(calls[0]?.[0] as string, path.join(p.root, '.claude', 'hooks', 'docs.js')) && calls[0]?.[1] === 'status');
    const git = rowOf(read(p, () => ({ status: 0, stdout: 'mode: git (docs are not kept out of git - x)\n', stderr: '' })), 'ALFRED_CODE_DOCS_VERSIONING');
    assert.strictEqual(git.detail, 'git - docs are not kept out of git - x');
});

test('env: a probe that fails or says nothing readable is invalid probe failed, never introduced', () =>
{
    const p = project(FULL.filter((l) => !l.includes('DOCS_VERSIONING')));
    const exit = rowOf(read(p, noRun), 'ALFRED_CODE_DOCS_VERSIONING');
    assert.deepStrictEqual([exit.state, exit.detail], ['invalid', 'probe failed - no child expected']);
    const silent = rowOf(read(p, () => ({ status: 3, stdout: '', stderr: '' })), 'ALFRED_CODE_DOCS_VERSIONING');
    assert.deepStrictEqual([silent.state, silent.detail], ['invalid', 'probe failed - exit 3']);
    const unreadable = rowOf(read(p, () => ({ status: 0, stdout: 'orientation: none\n', stderr: '' })), 'ALFRED_CODE_DOCS_VERSIONING');
    assert.deepStrictEqual([unreadable.state, unreadable.detail], ['invalid', 'probe failed - no readable mode line']);
});

test('env: a probe past its bound reads invalid probe timed out', () =>
{
    const bounds: number[] = [];
    const run: Runner = (_argv, opts) => { bounds.push(opts.timeoutMs); return { status: null, stdout: '', stderr: '' }; };
    const row = rowOf(read(project(FULL.filter((l) => !l.includes('DOCS_VERSIONING')), null), run), 'ALFRED_CODE_DOCS_VERSIONING');
    assert.deepStrictEqual([row.state, row.detail], ['invalid', 'probe timed out']);
    assert.deepStrictEqual(bounds, [20000], 'the 20 s bound');
});

test('env: a value a workspace member answers reads workspace <rel>', () =>
{
    const p = project(FULL.filter((l) => !l.includes('HISTORY')));
    const child = path.join(p.dir, 'repo', 'child');
    fs.mkdirSync(path.join(child, '.claude'), { recursive: true });
    // A member is a project that holds an install record and its own git folder.
    for (const repo of [path.join(p.dir, 'repo'), child])
    {
        execFileSync('git', ['init', '-q', repo]);
        fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'version: 1\n');
    }
    putWorkspace(path.join(p.dir, 'repo'), { role: 'root', children: ['child'] });
    putWorkspace(child, { parent: '..', role: null });
    fs.writeFileSync(path.join(p.dir, 'repo', '.alfred', '.variables'), `${FULL.join('\n')}\n`);
    const got = read({ ...p, root: child });
    const row = rowOf(got, 'ALFRED_CODE_HISTORY');
    assert.ok(row.source.startsWith('from '), `source ${row.source}`);
    assert.deepStrictEqual([row.state, row.detail], ['workspace', row.source.slice('from '.length)]);
});

test('env: a seed:false row nothing holds is no-seed', () =>
{
    const row = rowOf(read(project(FULL)), 'ALFRED_CODE_WORKSPACE');
    assert.deepStrictEqual([row.state, row.value, row.source], ['no-seed', '1', 'default']);
});

test('env: a value outside the row\'s shape is invalid with the expected shape', () =>
{
    const row = rowOf(read(project(FULL.map((l) => l.replace('INSTRUMENT=0', 'INSTRUMENT=2')))), 'ALFRED_CODE_INSTRUMENT');
    assert.deepStrictEqual([row.state, row.detail, row.value], ['invalid', 'expected 0 or 1', '2']);
    const history = rowOf(read(project(FULL.map((l) => l.replace('HISTORY=3', 'HISTORY=11')))), 'ALFRED_CODE_HISTORY');
    assert.strictEqual(history.detail, 'expected a whole number from 0 to 10');
});

test('env: a renamed_from spelling on disk is renamed-from <old>', () =>
{
    const level = rowOf(read(project(FULL.filter((l) => !l.includes('SCORING_LEVEL=')), { ALFRED_CODE_SCORER_LEVEL: '70' })), 'ALFRED_CODE_SCORING_LEVEL');
    assert.deepStrictEqual([level.state, level.detail, level.value], ['renamed-from', 'ALFRED_CODE_SCORER_LEVEL; mode /alfred-code:mode:scoring', '70']);
    const old = rowOf(read(project(FULL, { ALFRED_CODE_SCORER: '1' })), 'ALFRED_CODE_SCORING');
    assert.deepStrictEqual([old.state, old.detail], ['renamed-from', 'ALFRED_CODE_SCORER; mode /alfred-code:mode:scoring']);
});

test('env: a renamed_from spelling of a row that is no mode key reads renamed-from <old> alone', () =>
{
    const catalog = { ...CATALOG, env: [{ key: 'ALFRED_CODE_FRESH_1M', default: '5', renamed_from: 'ALFRED_CODE_FRESH_OLD', what: 'x', validate: { type: 'tokens', min: 0 } }] };
    const p = project(null, { ALFRED_CODE_FRESH_OLD: '9' });
    fs.writeFileSync(p.catalog, JSON.stringify(catalog));
    const row = rowOf(read(p), 'ALFRED_CODE_FRESH_1M');
    assert.deepStrictEqual([row.state, row.detail], ['renamed-from', 'ALFRED_CODE_FRESH_OLD']);
    assert.strictEqual(read(p).rows.length, 1, 'the old name is no row of its own');
});

test('env: a key a migration removes reads retired with its why', () =>
{
    const row = rowOf(read(project(FULL, { ALFRED_CODE_MONITOR: 'log' })), 'ALFRED_CODE_MONITOR');
    assert.deepStrictEqual([row.state, row.detail, row.value, row.source, row.what], ['retired', 'the monitor hook is gone', 'log', 'settings.local.json', '-']);
});

test('env: a folded key at its when_value carries fold <into>=<entry>, at another value not', () =>
{
    const at = rowOf(read(project(FULL, { ALFRED_CODE_PUSH_GATE: '0' })), 'ALFRED_CODE_PUSH_GATE');
    assert.strictEqual(at.detail, 'folded into the off-list; fold ALFRED_CODE_HOOKS_OFF=guard-ungated-commit:push');
    const other = rowOf(read(project(FULL, { ALFRED_CODE_PUSH_GATE: '1' })), 'ALFRED_CODE_PUSH_GATE');
    assert.strictEqual(other.detail, 'folded into the off-list');
});

test('env: a docs or data path key still set is leftover /alfred-code:update', () =>
{
    for (const key of ['ALFRED_CODE_DOCS_PATH', 'ALFRED_CODE_DATA_PATH'])
    {
        const row = rowOf(read(project(FULL, { [key]: '.alfred/docs' })), key);
        assert.deepStrictEqual([row.state, row.detail, row.value], ['leftover', '/alfred-code:update', '.alfred/docs']);
    }
});

test('env: the mode keys read mode <command>, never invalid, never introduced', () =>
{
    const got = read(project(FULL.map((l) => l.replace('SCORING_LEVEL=80', 'SCORING_LEVEL=150')), { ALFRED_CODE_AUTO_RUN: '1' }));
    const level = rowOf(got, 'ALFRED_CODE_SCORING_LEVEL');
    assert.deepStrictEqual([level.state, level.detail, level.value], ['mode', '/alfred-code:mode:scoring', '150']);
    const auto = rowOf(got, 'ALFRED_CODE_AUTO_RUN');
    assert.deepStrictEqual([auto.state, auto.detail, auto.value, auto.source], ['mode', '/alfred-code:mode:auto-run', '1', 'settings.local.json']);
    const off = rowOf(read(project(FULL)), 'ALFRED_CODE_AUTO_RUN');
    assert.deepStrictEqual([off.state, off.value, off.source], ['mode', '', 'default']);
});

test('env: a group at its off value is group-off on the row and on its rider, the rider naming the row', () =>
{
    const got = read(project(FULL.map((l) => l.replace(/WINDOW_FOR_(1M|300K)=\d+/, 'WINDOW_FOR_$1=0'))));
    const first = rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M');
    const rider = rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K');
    assert.deepStrictEqual([first.state, first.ridesWith], ['group-off', '-']);
    assert.deepStrictEqual([rider.state, rider.ridesWith], ['group-off', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M']);
    assert.strictEqual(rowOf(read(project(FULL)), 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K').state, 'ok');
});

test('env: a rider at its off value with the owner on is ok, not group-off', () =>
{
    const got = read(project(FULL.map((l) => l.replace('WINDOW_FOR_300K=280000', 'WINDOW_FOR_300K=0'))));
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M').state, rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K').state], ['ok', 'ok']);
});

test('env: an owner at its off value with a rider still on is ok, not group-off', () =>
{
    const got = read(project(FULL.map((l) => l.replace('WINDOW_FOR_1M=400000', 'WINDOW_FOR_1M=0'))));
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M').state, rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K').state], ['ok', 'ok']);
});

test('env: the what column is the first sentence whole, past 140 characters and past an e.g.', () =>
{
    const long = `the per-message context at which a session is offered a fresh one, for example ${'x'.repeat(150)}, e.g. a number`;
    const p = project(FULL);
    fs.writeFileSync(p.catalog, JSON.stringify({ ...CATALOG, env: [{ key: 'ALFRED_CODE_HISTORY', default: '3', what: `${long}. A second sentence.`, validate: { type: 'int', min: 0 } }] }));
    assert.strictEqual(rowOf(read(p), 'ALFRED_CODE_HISTORY').what, long);
});

test('env: a key the catalog does not list and no migration names reads other, value as written', () =>
{
    const row = rowOf(read(project(FULL, { ALFRED_CODE_SOMETHING_ELSE: 'x y' })), 'ALFRED_CODE_SOMETHING_ELSE');
    assert.deepStrictEqual([row.state, row.value, row.source], ['other', 'x y', 'settings.local.json']);
});

test('env: ALFRED_CODE_HOOKS_OFF_BY_STACK is the installer\'s own record, not an other row', () =>
{
    const keys = read(project(FULL, { ALFRED_CODE_HOOKS_OFF_BY_STACK: 'hook-a' })).rows.map((row) => row.key);
    assert.ok(!keys.includes('ALFRED_CODE_HOOKS_OFF_BY_STACK'), keys.join(','));
});

test('env: a secret row prints presence, never the value', () =>
{
    const SECRET = 'sk-live-do-not-print-0123456789';
    const calls: string[][] = [];
    const run: Runner = (argv) => { calls.push(argv); return { status: 0, stdout: `${argv[3]}=set (${SECRET.length} chars)\n`, stderr: '' }; };
    const p = project(FULL, { ALFRED_CODE_FETCH_TOKEN: SECRET, ALFRED_CODE_OTHER_SECRET: SECRET });
    const got = read(p, run);
    const out = formatEnv(got);
    assert.ok(!out.includes(SECRET), 'the value is nowhere in the output');
    const row = rowOf(got, 'ALFRED_CODE_FETCH_TOKEN');
    assert.deepStrictEqual([row.state, row.value, row.source], ['secret', `set (${SECRET.length} chars)`, 'settings.local.json']);
    assert.strictEqual(rowOf(got, 'ALFRED_CODE_OTHER_SECRET').state, 'secret', 'a credential-shaped key outside the catalog too');
    assert.ok(calls.every((argv) => argv[1] === '--presence'), 'each read goes through --presence');
    const absent = rowOf(read(project(FULL), noRun), 'ALFRED_CODE_FETCH_TOKEN');
    assert.deepStrictEqual([absent.state, absent.value], ['secret', 'absent']);
});

test('env: a credential-shaped key in variables.json shows its presence, read in this process, and the guard is not asked', () =>
{
    const SECRET = 'sk-live-do-not-print-0123456789';
    const p = project(null);
    fs.mkdirSync(path.join(p.root, '.alfred'));
    const file = path.join(p.root, '.alfred', layout.VARIABLES_FILE);
    const calls: string[][] = [];
    const run: Runner = (argv) => { calls.push(argv); return { status: 1, stdout: '', stderr: 'no guard expected' }; };
    fs.writeFileSync(file, `${JSON.stringify({ ALFRED_CODE_FETCH_TOKEN: SECRET, ALFRED_CODE_OTHER_SECRET: '' })}\n`);
    const got = read(p, run);
    const row = rowOf(got, 'ALFRED_CODE_FETCH_TOKEN');
    assert.deepStrictEqual([row.state, row.value, row.source], ['secret', `set (${SECRET.length} chars)`, 'own']);
    assert.strictEqual(rowOf(got, 'ALFRED_CODE_OTHER_SECRET').value, 'empty');
    assert.ok(!formatEnv(got).includes(SECRET) && !JSON.stringify(got).includes(SECRET), 'the value is nowhere in the output');
    assert.deepStrictEqual(calls.filter((argv) => argv[1] === '--presence'), [], 'a variables.json is read here, never handed to the dotenv guard');
    fs.writeFileSync(file, '{ "ALFRED_CODE_FETCH_TOKEN": ');
    const malformed = read(p, run);
    const bad = rowOf(malformed, 'ALFRED_CODE_FETCH_TOKEN');
    assert.strictEqual(bad.value, 'absent', 'a malformed file holds no key to name');
    assert.ok(formatEnv(malformed).includes('is not valid JSON'), 'the absent row stands with the loader\'s note');
});

// A value must never reach the output, in any state a credential-shaped key can hold.
const LEAK = 'sntrys_TOPSECRETvalue1234567890';
const presenceStub: Runner = (argv) => ({ status: 0, stdout: `${argv[3]}=set (${LEAK.length} chars)\n`, stderr: '' });

test('env: a retired key that is credential-shaped prints presence, never the value', () =>
{
    const got = read(project(FULL, { ALFRED_CODE_SENTRY_AUTH: LEAK }), presenceStub);
    assert.ok(!formatEnv(got).includes(LEAK), 'the value is nowhere in the output');
    const row = rowOf(got, 'ALFRED_CODE_SENTRY_AUTH');
    assert.deepStrictEqual([row.state, row.detail, row.value], ['retired', 'the sentry server is gone', `set (${LEAK.length} chars)`]);
    assert.ok(!formatEnv(read(project(FULL, { ALFRED_CODE_SENTRY_AUTH: LEAK }))).includes(LEAK), 'nor when the presence read fails');
});

test('env: a folded credential-shaped key keeps its fold line and prints presence', () =>
{
    const p = project(FULL, { ALFRED_CODE_PUSH_TOKEN: '0' });
    fs.writeFileSync(p.migrations, JSON.stringify({ migrations: [{ why: 'folded', fold_settings_env: { key: 'ALFRED_CODE_PUSH_TOKEN', when_value: '0', into: 'ALFRED_CODE_HOOKS_OFF', entry: 'x' } }] }));
    const got = read(p, (argv) => ({ status: 0, stdout: `${argv[3]}=set (1 chars)\n`, stderr: '' }));
    const row = rowOf(got, 'ALFRED_CODE_PUSH_TOKEN');
    assert.deepStrictEqual([row.state, row.detail, row.value], ['retired', 'folded; fold ALFRED_CODE_HOOKS_OFF=x', 'set (1 chars)']);
});

test('env: a renamed-from row whose old spelling is credential-shaped prints presence, never the value', () =>
{
    const p = project(null, { ALFRED_CODE_OLD_PASSWORD: LEAK });
    fs.writeFileSync(p.catalog, JSON.stringify({ ...CATALOG, env: [{ key: 'ALFRED_CODE_NEW_SWITCH', default: '1', renamed_from: 'ALFRED_CODE_OLD_PASSWORD', what: 'x', validate: { type: 'csv' } }] }));
    const got = read(p, presenceStub);
    assert.ok(!formatEnv(got).includes(LEAK));
    const row = rowOf(got, 'ALFRED_CODE_NEW_SWITCH');
    assert.deepStrictEqual([row.state, row.detail, row.value], ['renamed-from', 'ALFRED_CODE_OLD_PASSWORD', `set (${LEAK.length} chars)`]);
    assert.strictEqual(read(p).rows.length, 1, 'the old name is no row of its own');
});

test('env: an other key that is credential-shaped prints presence, never the value', () =>
{
    const got = read(project(FULL, { ALFRED_CODE_VENDOR_SECRET: LEAK }), presenceStub);
    assert.ok(!formatEnv(got).includes(LEAK));
    assert.strictEqual(rowOf(got, 'ALFRED_CODE_VENDOR_SECRET').state, 'secret');
});

test('env: a secret presence read that fails or times out names no value', () =>
{
    const p = project(FULL, { ALFRED_CODE_FETCH_TOKEN: 'abcdef123456' });
    assert.match(rowOf(read(p, noRun), 'ALFRED_CODE_FETCH_TOKEN').value, /^unknown/);
    assert.match(rowOf(read(p, () => ({ status: null, stdout: '', stderr: '' })), 'ALFRED_CODE_FETCH_TOKEN').value, /timed out/);
});

test('env: a garbage settings file crashes nothing and reads as show reads it', () =>
{
    const p = project(FULL, '{ not json');
    const got = read(p);
    assert.strictEqual(got.rows.length, CATALOG.env.length, 'every row prints');
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_INSTRUMENT').state, rowOf(got, 'ALFRED_CODE_INSTRUMENT').source], ['ok', 'own']);
    assert.deepStrictEqual(got.notes, [], 'no note is added for the bad file');
    assert.strictEqual(rowOf(got, 'ALFRED_CODE_HOOKS_OFF').source, 'default', 'a key only the bad file could hold reads as default');
});

test('env: the notes show prints follow the rows', () =>
{
    const p = project(FULL, { ALFRED_CODE_SCORING: '0' });
    const out = formatEnv(read(p));
    assert.ok(out.endsWith('variables: ALFRED_CODE_SCORING set in .claude/settings.local.json (it overrides .variables here)'), out);
});

test('env: formatEnv writes one tab-separated line per row, `-` for an empty ride-with and what', () =>
{
    const line = formatEnv({ rows: [{ key: 'K', state: 'invalid', detail: 'expected 0 or 1', value: '2', source: 'own', ridesWith: '', what: '' }], notes: ['n'] });
    assert.strictEqual(line, 'K\tinvalid expected 0 or 1\t2\town\t-\t-\nn');
});

test('env: invalidReason knows each shape and the off value', () =>
{
    assert.strictEqual(invalidReason({ type: 'percent', min: 60, max: 100 }, '59'), 'expected a percent from 60 to 100');
    assert.strictEqual(invalidReason({ type: 'percent', min: 60, max: 100 }, '100'), null);
    assert.strictEqual(invalidReason({ type: 'tokens', min: 10, off: '0' }, '0'), null);
    assert.strictEqual(invalidReason({ type: 'tokens', min: 10, off: '0' }, '5'), 'expected a whole number of tokens, 10 or more');
    assert.strictEqual(invalidReason({ type: 'hours', off: '0', follow: 'cache' }, 'cache'), null);
    assert.strictEqual(invalidReason({ type: 'hours', off: '0', follow: 'cache' }, 'soon'), "expected a number of hours, 0 or more, or 'cache'");
    assert.strictEqual(invalidReason({ type: 'csv', values: ['a', 'b', 'c'] }, 'a, b'), null);
    assert.strictEqual(invalidReason({ type: 'csv', values: ['a', 'b', 'c'] }, 'a,z'), 'expected a csv of a, b or c');
    assert.strictEqual(invalidReason({ type: 'csv' }, 'anything'), null);
    assert.strictEqual(invalidReason(undefined, 'x'), null);
});

test('env: spawnRunner returns the child\'s output, and a child past its bound returns status null', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-probe-'));
    made.push(dir);
    const script = path.join(dir, 'runner-probe.js');
    fs.writeFileSync(script, "if (process.argv[2] === 'sleep') setTimeout(() => {}, 30000); else { console.log('out'); console.error('err'); process.exit(3); }\n");
    assert.deepStrictEqual(spawnRunner([script, 'now'], { timeoutMs: 5000 }), { status: 3, stdout: 'out\n', stderr: 'err\n' });
    assert.strictEqual(spawnRunner([script, 'sleep'], { timeoutMs: 300 }).status, null);
});

test('env: the CLI prints the rows for a project and exits 0', () =>
{
    const p = project(FULL);
    const out = path.join(p.dir, 'out.txt');
    const got = spawnVariables(p, ['env', '--root', p.root, '--catalog', p.catalog, '--migrations', p.migrations], { timeoutMs: 30000 });
    assert.strictEqual(got.status, 0, got.stderr);
    fs.writeFileSync(out, got.stdout);
    assert.match(got.stdout, /^ALFRED_CODE_DOCS_VERSIONING\tok\tgit\town\t-\thow the docs are versioned$/m);
    const bad = spawnVariables(p, ['env', '--root', p.root], { timeoutMs: 30000 });
    assert.strictEqual(bad.status, 2, 'a call without --catalog is a usage error');
    assert.match(bad.stderr, /variables.js env --root/);
});

test('env: a row carries the catalog default as fix and its off value as groupOff, for the walk views', () =>
{
    const got = read(project(FULL));
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_HISTORY').fix, rowOf(got, 'ALFRED_CODE_HISTORY').groupOff], ['3', undefined]);
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M').fix, rowOf(got, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M').groupOff], ['400000', '0']);
});

// The catalog above has no auto-compact row; the next tests add the real one's shape (a mode key riding with the 1M row).
const COMPACT_ROW = { key: 'ALFRED_CODE_AUTO_COMPACT', default: '', seed: false, asked_with: 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', what: 'what a long session does at the trigger', validate: { type: 'enum', values: ['0', '1'] } };
function withCompact(variables: string[]): Project
{
    const p = project(variables);
    fs.writeFileSync(p.catalog, JSON.stringify({ ...CATALOG, env: [...CATALOG.env, COMPACT_ROW] }));
    return p;
}
const NOT_SERVED = 'Claude Code is not served here (ALFRED_CODE_AGENTS)';

test('env --for configure: no auto-compact ask where Claude Code is not served', () =>
{   // .variables ALFRED_CODE_AGENTS=cursor -> no ask row names ALFRED_CODE_AUTO_COMPACT; the no-question block
    // has a row for it naming 'Claude Code is not served here (ALFRED_CODE_AGENTS)'
    const p = withCompact([...FULL, 'ALFRED_CODE_AGENTS=cursor']);
    const out = configureView(read(p));
    const [asks, quiet] = out.split('no question:');
    assert.ok(quiet, 'the no-question block is printed');
    assert.doesNotMatch(asks as string, /ALFRED_CODE_AUTO_COMPACT/, 'no ask row names the key');
    assert.match(quiet, new RegExp(`ALFRED_CODE_AUTO_COMPACT\\s+\\| ${NOT_SERVED.replace(/[()]/g, '\\$&')}`));
    // the same view through the CLI, which the walk runs
    const got = spawnVariables(p, ['env', '--root', p.root, '--catalog', p.catalog, '--migrations', p.migrations, '--for', 'configure'],
        { timeoutMs: 30000 });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.match(got.stdout.split('no question:')[1] ?? '', /ALFRED_CODE_AUTO_COMPACT.*Claude Code is not served here/);
});

test('env --for configure: with Claude Code served the auto-compact row reads as before, for claude and for both', () =>
{
    for (const agents of [[], ['ALFRED_CODE_AGENTS=claude'], ['ALFRED_CODE_AGENTS=claude,cursor']])
    {
        const out = configureView(read(withCompact([...FULL, ...agents])));
        assert.doesNotMatch(out, /not served/, agents.join());
        assert.match(out, /ALFRED_CODE_AUTO_COMPACT\s+\| mode unset - type \/alfred-code:mode:auto-compact on\|off, alone on its line; nothing is written/, agents.join());
    }
});

test('env --for validate: the auto-compact row is unchanged where Claude Code is not served', () =>
{
    const cursor = validateView(read(withCompact([...FULL, 'ALFRED_CODE_AGENTS=cursor'])));
    const both = validateView(read(withCompact([...FULL])));
    assert.strictEqual(cursor, both);
    assert.doesNotMatch(cursor, /not served/);
});

// The agents rows: the catalog's own row, its enum check, and the stale `.cursor/.gitignore` note of validate.
// Read from the catalog at load, so a change to the shipped row (its enum, its flags) reaches these cases.
const AGENTS_ROW = ((JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'environment.json'), 'utf8')) as { env: { key: string }[] }).env.find((r) => r.key === 'ALFRED_CODE_AGENTS')) as { key: string };
const STACK_CURSOR_IGNORE = '# alfred-code: versioning local - nothing under .cursor is committed from this project\n*\n';
const STALE_NOTE = "!! agents: .cursor/.gitignore is the stack's and Cursor is not served here (ALFRED_CODE_AGENTS) - /alfred-code:update removes it";
function withAgents(variables: string[], cursorIgnore: string | null): Project
{
    const p = project(variables);
    fs.writeFileSync(p.catalog, JSON.stringify({ ...CATALOG, env: [...CATALOG.env, AGENTS_ROW] }));
    if (cursorIgnore !== null)
    {
        fs.mkdirSync(path.join(p.root, '.cursor'), { recursive: true });
        fs.writeFileSync(path.join(p.root, '.cursor', '.gitignore'), cursorIgnore);
    }
    return p;
}

test('env --for validate: a stack .cursor/.gitignore with Cursor left out is one finding', () =>
{
    const out = validateView(read(withAgents([...FULL, 'ALFRED_CODE_AGENTS=claude'], STACK_CURSOR_IGNORE)));
    assert.strictEqual(out.split('\n').filter((l) => l === STALE_NOTE).length, 1, out);
    // the same through the CLI, which the walk runs
    const p = withAgents([...FULL, 'ALFRED_CODE_AGENTS=claude'], STACK_CURSOR_IGNORE);
    const got = spawnVariables(p, ['env', '--root', p.root, '--catalog', p.catalog, '--migrations', p.migrations, '--for', 'validate'], { timeoutMs: 30000 });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.ok(got.stdout.split('\n').includes(STALE_NOTE), got.stdout);
});

test('env --for validate: no stale-cursor finding where Cursor is served, the file is the user\'s, or the value is malformed', () =>
{
    for (const agents of [[], ['ALFRED_CODE_AGENTS=cursor'], ['ALFRED_CODE_AGENTS=claude,cursor'], ['ALFRED_CODE_AGENTS=Claude']])
        assert.doesNotMatch(validateView(read(withAgents([...FULL, ...agents], STACK_CURSOR_IGNORE))), /!! agents:/, agents.join());
    assert.doesNotMatch(validateView(read(withAgents([...FULL, 'ALFRED_CODE_AGENTS=claude'], '# mine\n'))), /!! agents:/, 'the user\'s own file is no finding');
    assert.doesNotMatch(validateView(read(withAgents([...FULL, 'ALFRED_CODE_AGENTS=claude'], null))), /!! agents:/, 'no file, no finding');
    assert.doesNotMatch(validateView(read(withAgents([...FULL], STACK_CURSOR_IGNORE))), /!! agents:/, 'no value reads both');
});

test('env --for validate: a garbage ALFRED_CODE_AGENTS is an INVALID row', () =>
{
    const got = read(withAgents([...FULL, 'ALFRED_CODE_AGENTS=Cursor'], null));
    assert.deepStrictEqual([rowOf(got, 'ALFRED_CODE_AGENTS').state, rowOf(got, 'ALFRED_CODE_AGENTS').detail], ['invalid', 'expected claude, cursor or claude,cursor']);
    assert.match(validateView(got), /ALFRED_CODE_AGENTS\s+\| INVALID\s+\| Cursor/);
    const ok = read(withAgents([...FULL, 'ALFRED_CODE_AGENTS=claude,cursor'], null));
    assert.strictEqual(rowOf(ok, 'ALFRED_CODE_AGENTS').state, 'ok');
});

test('env --for configure: ALFRED_CODE_AGENTS is no ask row - the agents row owns it - and shows with no question', () =>
{
    for (const value of ['cursor', 'claude,cursor'])
    {
        const p = withAgents([...FULL, `ALFRED_CODE_AGENTS=${value}`], null);
        const [asks, quiet] = configureView(read(p)).split('no question:');
        assert.doesNotMatch(asks as string, /ALFRED_CODE_AGENTS/, `${value}: no ask row names the key`);
        assert.match(quiet ?? '', /ALFRED_CODE_AGENTS\s+\| asked by the agents row/, value);
    }
    // the same through the CLI, which the walk runs
    const p = withAgents([...FULL, 'ALFRED_CODE_AGENTS=cursor'], null);
    const got = spawnVariables(p, ['env', '--root', p.root, '--catalog', p.catalog, '--migrations', p.migrations, '--for', 'configure'], { timeoutMs: 30000 });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.doesNotMatch(got.stdout.split('no question:')[0] ?? '', /ALFRED_CODE_AGENTS/);
    // validate still shows the row as the catalog's own
    assert.strictEqual(rowOf(read(p), 'ALFRED_CODE_AGENTS').state, 'ok');
});

// ---- AllowWriteOutside: status and validate show the key, why it is ignored, and what it merges with ----
const ALLOW_CLAUSE = 'folders outside the workspace opened without an ask - merged with AllowWriteOutside in variables.json';
type Held = 'untracked' | 'tracked' | 'norepo';
// A project whose own variables.json holds `data`; `held` says whether git tracks it, leaves it untracked, or finds no repository at all.
function allowProject(data: unknown, held: Held = 'untracked'): Project
{
    const p = project(null);
    fs.mkdirSync(path.join(p.root, '.alfred'));
    const file = path.join(p.root, '.alfred', layout.VARIABLES_FILE);
    fs.writeFileSync(file, typeof data === 'string' ? data : `${JSON.stringify(data)}\n`);
    if (held !== 'norepo') execFileSync('git', ['init', '-q', p.root]);
    if (held === 'tracked') execFileSync('git', ['add', '--', file], { cwd: p.root });
    return p;
}
// `git` missing from the PATH of the call: a repository whose `.git` stands, with a git that cannot answer.
function withoutGit<T>(body: () => T): T
{
    const before = process.env.PATH;
    process.env.PATH = path.join(os.tmpdir(), 'no-git-here');
    try { return body(); }
    finally { if (before === undefined) delete process.env.PATH; else process.env.PATH = before; }
}
const KEY = layout.ALLOW_OUTSIDE_KEY;
const GIT_UNKNOWN_NOTE = layout.ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE;

test('env: the three ignored notes live together, and the git one says what git cannot say', () =>
{
    assert.strictEqual(GIT_UNKNOWN_NOTE, 'AllowWriteOutside is ignored: git cannot say variables.json is untracked');
});

test('env: the detail of an invalid key names its reason once', () =>
{
    assert.strictEqual(allowProblemDetail(null), 'variables.json could not be read');
    assert.strictEqual(allowProblemDetail('variables.json could not be read'), 'variables.json could not be read');
    assert.strictEqual(allowProblemDetail('allowwriteoutside is not read - the key is AllowWriteOutside'), 'allowwriteoutside is not read - the key is AllowWriteOutside');
    assert.strictEqual(allowProblemDetail('AllowWriteOutside must be a list of folders'), 'AllowWriteOutside must be a list of folders - not read');
});

test('env: a folder name that holds the words does not stand in for the reader\'s own', () =>
{
    // The reader quotes a relative item as written, so an item can hold any text; the detail still ends ' - not read'.
    for (const item of ['is not read', 'x is not read - the key is AllowWriteOutside', 'variables.json could not be read'])
    {
        const read = layout.allowOutsideOfParsed({ [KEY]: [item] });
        assert.ok(read.problem?.includes(item), `the problem quotes the item: ${read.problem}`);
        assert.strictEqual(allowProblemDetail(read.problem), `${read.problem} - not read`, item);
    }
    const off = layout.allowOutsideOfParsed({ allowwriteoutside: ['/a'] });
    assert.strictEqual(allowProblemDetail(off.problem), off.problem, 'the reader\'s own wrong-case sentence is kept as it is');
});

test('env: AllowWriteOutside shows as its own row, after the extra keys', () =>
{
    const p = allowProject({ [KEY]: ['/a', '~/b'] });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_ZED: '1' } }));
    const got = read(p);
    assert.deepStrictEqual(got.rows.slice(-2).map((r) => r.key), ['ALFRED_CODE_ZED', KEY]);
    const row = rowOf(got, KEY);
    assert.deepStrictEqual([row.state, row.detail, row.value, row.source, row.ridesWith, row.what, row.extra], ['other', '', '/a, ~/b', 'own', '-', ALLOW_CLAUSE, true]);
    assert.ok(formatEnv(got).split('\n').includes(`${KEY}\tother\t/a, ~/b\town\t-\t${ALLOW_CLAUSE}`));
});

test('env: a tracked file is ignored, with the route', () =>
{
    const tracked = rowOf(read(allowProject({ [KEY]: ['/a'] }, 'tracked')), KEY);
    assert.deepStrictEqual([tracked.state, tracked.detail, tracked.value], ['invalid', layout.ALLOW_OUTSIDE_TRACKED_NOTE, '/a']);
    const p = allowProject({ [KEY]: ['/a'] });
    const unknown = withoutGit(() => rowOf(read(p), KEY));
    assert.deepStrictEqual([unknown.state, unknown.detail], ['invalid', GIT_UNKNOWN_NOTE]);
});

test('env: no repository is ignored, with the route', () =>
{
    const row = rowOf(read(allowProject({ [KEY]: ['/a'] }, 'norepo')), KEY);
    assert.deepStrictEqual([row.state, row.detail], ['invalid', layout.ALLOW_OUTSIDE_NOREPO_NOTE]);
});

test('env: status and the guard agree on whether the key is honoured, and on each entry it refuses', async () =>
{
    const { userAllowances } = await import('../stack/hooks/guard-cross-project-write-allow.mts');
    // `~\foo` is a relative path off win32 (the guard expands `~\` there only); `/` is a root; `/aa` stands. Not a one-letter
    // folder: on win32 `/a` is Git Bash's spelling of drive A, a filesystem root.
    const entries = ['/aa', '~\\foo', '/'];
    const noted = (notes: string[]): string[] => notes.filter((n) => n.startsWith(`!! variables: ${KEY} entry `));
    for (const held of ['untracked', 'tracked', 'norepo', 'git-missing'] as const)
    {
        const p = allowProject({ [KEY]: entries }, held === 'git-missing' ? 'untracked' : held);
        const check = (): void =>
        {
            const key = layout.allowOutsideOf(p.root, { env: p.env });
            const guard = withGuardFacts(p.root, () => userAllowances(undefined, { entries: key.entries, file: key.file }));
            const got = read(p);
            assert.strictEqual(rowOf(got, KEY).state, guard.ignored === null ? 'other' : 'invalid', held);
            if (held !== 'untracked') { assert.notStrictEqual(guard.ignored, null, held); return; }
            assert.strictEqual(guard.ignored, null);
            // win32 expands `~\foo` to a home path the guard allows, so only the root is refused there
            assert.strictEqual(guard.refused.length, process.platform === 'win32' ? 1 : 2, 'the guard refuses the root, and the relative form off win32');
            assert.deepStrictEqual(noted(got.notes), guard.refused.map((r) => `!! variables: ${KEY} entry ${r.entry} is not used - ${r.why}`), 'the same entries, the same reasons');
        };
        if (held === 'git-missing') withoutGit(check); else check();
    }
});

test('configure asks nothing about AllowWriteOutside, in any state', () =>
{
    for (const held of ['untracked', 'tracked', 'norepo'] as const)
    {
        const got = read(allowProject({ [KEY]: ['/a'] }, held));
        const view = configureView(got);
        assert.doesNotMatch(view.split('no question:')[0] ?? '', new RegExp(KEY), `${held}: no ask row names the key`);
        assert.doesNotMatch(view, /\bchange - the new value\b.*\/a/, held);
    }
    const bad = configureView(read(allowProject({ [KEY]: 'x' })));
    assert.doesNotMatch(bad.split('no question:')[0] ?? '', new RegExp(KEY), 'a malformed key asks nothing either');
    // validate still shows it, with the reason
    const tracked = allowProject({ [KEY]: ['/a'] }, 'tracked');
    assert.match(validateView(read(tracked)), new RegExp(`${KEY}\\s+\\| INVALID`));
    // the CLI the walk runs
    const got = spawnVariables(tracked, ['env', '--root', tracked.root, '--catalog', tracked.catalog, '--migrations', tracked.migrations, '--for', 'configure'], { timeoutMs: 30000 });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.doesNotMatch(got.stdout.split('no question:')[0] ?? '', new RegExp(KEY));
});

test('env: a malformed AllowWriteOutside is invalid with the reason', () =>
{
    const row = rowOf(read(allowProject({ [KEY]: 'x' })), KEY);
    assert.deepStrictEqual([row.state, row.detail], ['invalid', 'AllowWriteOutside must be a list of folders - not read']);
});

test('env: a refused entry is a note', () =>
{
    const got = read(allowProject({ [KEY]: ['/'] }));
    assert.ok(rowOf(got, KEY), 'the key still has its row');
    assert.ok(got.notes.includes('!! variables: AllowWriteOutside entry / is not used - a filesystem root'), got.notes.join('\n'));
});

test('env: an entry Claude Code may still ask about', () =>
{
    const p = allowProject({ [KEY]: ['/aa'] });
    const NOTE = '-- variables: AllowWriteOutside entry /aa is not in permissions.additionalDirectories - Claude Code may still ask; add it in .claude/settings.local.json';
    assert.ok(read(p).notes.includes(NOTE));
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['/aa'] } }));
    assert.ok(!read(p).notes.some((n) => n.includes('additionalDirectories')), 'listed there, no note');
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['/elsewhere'] } }));
    assert.ok(read(p).notes.includes(NOTE), 'another folder there, the note stays');
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), '{}');
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: ['/'] } }));
    assert.ok(!read(p).notes.some((n) => n.includes('additionalDirectories')), 'a folder above it in the shared file covers it');
    // both sides resolve through one root: a `~` form covers a folder below it
    const home = allowProject({ [KEY]: ['~/zz-allow-probe/y'] });
    fs.writeFileSync(path.join(home.root, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['~/zz-allow-probe'] } }));
    assert.ok(!read(home).notes.some((n) => n.includes('additionalDirectories')), 'a ~ folder covers the entry below it');
    // an ignored key opens nothing, so it has no hint to give
    assert.ok(!read(allowProject({ [KEY]: ['/aa'] }, 'tracked')).notes.some((n) => n.includes('additionalDirectories')));
});

test('env: the env key names the key it merges with', () =>
{
    const p = project(null, { ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '/x' });
    assert.strictEqual(rowOf(read(p), 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE').what, ALLOW_CLAUSE);
});

test('env: no key, no row', () =>
{
    for (const data of [{ ALFRED_CODE_HISTORY: '3' }, { [KEY]: [] }])
    {
        const got = read(allowProject(data));
        assert.ok(!got.rows.some((r) => r.key === KEY), JSON.stringify(data));
    }
    assert.ok(!read(project(FULL)).rows.some((r) => r.key === KEY), 'a project with no variables.json');
});

// The agents lines among the notes of the validate view of a team project.
function teamNotes(o: Parameters<typeof layTeam>[1]): string[]
{
    const p = project(null);
    layTeam(p.root, o);
    return validateView(read(p)).split('\n').filter((l) => l.startsWith('agents:') || l.startsWith('team:'));
}

test('env view: the validate view carries the two agents lines as notes (D15)', () =>
{
    assert.deepStrictEqual(teamNotes({ team: teamText('claude'), local: localText('cursor') }),
        ['agents: cursor (yours, .claude/settings.local.json)', 'team: claude (.alfred/variables.json)']);
    assert.deepStrictEqual(teamNotes({ team: teamText('claude') }), []);
    assert.deepStrictEqual(teamNotes({ team: teamText('claude'), local: localText('cursor'), tracked: false }), []);
});

test('env view: a file that gives no value is unknown in the validate notes', () =>
{
    for (const [text, why] of UNREAD_TEAM)
    {
        const notes = teamNotes({ team: text });
        assert.strictEqual(notes.length, 1, text);
        assert.match(notes[0] as string, new RegExp(`^agents: unknown - variables\\.json cannot be read \\(${why}\\)$`), text);
    }
    assert.deepStrictEqual(teamNotes({ team: teamText('claude'), local: BROKEN_LOCAL }), [`agents: ${YOURS_UNKNOWN}`, 'team: claude (.alfred/variables.json)']);
});
