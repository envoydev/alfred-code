// collect-session-basics.test.mts - the bundle copy, the usage errors, the --out refusals, the data root and the store matching.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeSession, line } from './collect-fixture.mts';
import { parseArgs, collect, scanTranscript, UsageError } from '../scripts/collect-session-command.mts';
import { STORES } from '../scripts/collect-stores.mts';
import { samePath } from '../scripts/test-paths.mts';
import { attempt, grepBundle, row, run, type Outcome } from './collect-session-fixture.mts';

test('copies the transcript, subagents and the sibling folder entry for entry', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const rc = run(fx);
    for (const f of [`${fx.sid}.jsonl`, 'subagents/agent-a1.jsonl', 'subagents/agent-a1.meta.json', 'tool-results/r1.txt', 'custom-title.json'])
        assert.ok(fs.existsSync(path.join(fx.out, f)), f);
    assert.strictEqual(fs.readFileSync(path.join(fx.out, `${fx.sid}.jsonl`), 'utf8'), fs.readFileSync(fx.transcript, 'utf8'));
    assert.strictEqual(rc.collector, 1);
    assert.strictEqual(rc.session, fx.sid);
    assert.deepStrictEqual(rc.window, { from: '2026-11-01T10:00:00.000Z', to: '2026-11-01T11:02:00.000Z' });
    assert.deepStrictEqual(rc.stores.map((s) => s.id).filter((id, i, a) => a.indexOf(id) === i), STORES.map((s) => s.id));
    assert.strictEqual(row(rc, 'transcript').status, 'copied');
    assert.strictEqual(row(rc, 'session-folder').status, 'copied');
    assert.ok(!grepBundle(fx.out, fx.otherSid), 'no file of the other session');
});

test('usage errors exit 2 and write nothing', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const o = fx.out;
    const tryArgv = (argv: string[]): Outcome =>
    {
        try { return collect(parseArgs(argv), { env: fx.env, now: fx.now }); }
        catch (e) { if (e instanceof UsageError) return { code: 2, message: e.message }; throw e; }
    };
    const garbage = fx.write('garbage/g.jsonl', 'not json\n{"type":"mode"}\n');
    const noCwd = fx.write('nocwd/n.jsonl', line({ type: 'user', timestamp: '2026-11-01T10:00:00.000Z', message: { content: 'x' } }));
    for (const argv of [[], [fx.transcript], [fx.transcript, '--out'], [fx.transcript, '--out', o, '--bogus'],
        [fx.transcript, '--out', o, '--text', 'all'], [path.join(fx.root, 'missing.jsonl'), '--out', o],
        [garbage, '--out', o], [noCwd, '--out', o]])
    {
        const r = tryArgv(argv);
        assert.strictEqual(r.code, 2, `${JSON.stringify(argv.map((a) => path.basename(String(a))))}: ${r.message}`);
        assert.ok(r.message, 'a message names the error');
        assert.ok(!fs.existsSync(o), `${argv.length} args: out not created`);
    }
    assert.match(tryArgv([garbage, '--out', o]).message, /no session rows/);
});

// The entry a user's Node starts by path (capture-usage-report's run-mechanics.md): the floor check, the load of its
// command module and main() run only there, and no other test reaches them.
test('collect-session.js run by path exits 2 with the usage on a usage error, and collects a session end to end', (t) =>
{
    const entry = path.join(import.meta.dirname, '..', 'scripts', 'collect-session.js');
    const bare = spawnSync(process.execPath, [entry], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(bare.status, 2, bare.stderr);
    assert.match(bare.stderr, /^collect-session: no transcript given\nusage: node scripts\/collect-session\.js </);
    const fx = makeSession({}); t.after(fx.cleanup);
    const r = spawnSync(process.execPath, [entry, fx.transcript, '--out', fx.out, '--tmp', fx.tmp],
        { encoding: 'utf8', env: { ...process.env, ...fx.env }, timeout: 30000 });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^collected ${fx.sid}: `));
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fx.out, 'collected.json'), 'utf8')).session, fx.sid);
});

test('an --out inside the transcript\'s own <sid>/ folder is refused', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const inside = path.join(fx.folder, fx.sid, 'audit');
    const r = attempt(fx, ['--out', inside]);
    assert.strictEqual(r.code, 2);
    assert.ok(!fs.existsSync(inside));
    const beside = attempt(fx, ['--out', fx.folder]);
    assert.strictEqual(beside.code, 2, 'the transcript\'s own folder is refused too');
});

test('an --out holding another session\'s collected.json is refused', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fx.write(path.join(fx.out, 'collected.json'), JSON.stringify({ collector: 1, session: fx.otherSid }));
    const r = attempt(fx);
    assert.strictEqual(r.code, 2);
    assert.deepStrictEqual(fs.readdirSync(fx.out), ['collected.json']);
});

test('the config dir comes from the transcript path', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const rc = run(fx, [], { env: { ...fx.env, CLAUDE_CONFIG_DIR: path.join(fx.root, 'elsewhere') } });
    assert.strictEqual(rc.configDir, fx.config);
});

test('the auditing env\'s ALFRED_CODE_DATA_PATH is ignored', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const rc = run(fx, [], { env: { ...fx.env, ALFRED_CODE_DATA_PATH: 'elsewhere' } });
    assert.strictEqual(rc.dataRoot, '.alfred');
    assert.strictEqual(rc.docsRoot, '.alfred/docs');
});

// The fixed root (3.11.0): no settings key names the data root - it is .alfred unless --data-root names another folder.
test('fixed root: a settings key names no data root; --data-root is taken, relative or absolute', (t) =>
{
    const fx = makeSession({ dataPath: '.data' }); t.after(fx.cleanup);
    fs.mkdirSync(path.join(fx.project, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(fx.project, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DATA_PATH: '.data' } }));
    assert.strictEqual(run(fx).dataRoot, '.alfred');
    assert.strictEqual(run(fx, ['--out', path.join(fx.root, 'out1'), '--data-root', '.data']).dataRoot, '.data');
    const abs = path.join(fx.root, 'scratch-data');
    fs.mkdirSync(abs);
    const rc = run(fx, ['--out', path.join(fx.root, 'out2'), '--data-root', abs]);
    // layout.mts spells the setting with '/' on every OS, so the receipt's dataRoot is compared as one place
    assert.ok(samePath(rc.dataRoot, abs), `${rc.dataRoot} is ${abs}`);
    assert.strictEqual(rc.docsRoot, path.join(abs, 'docs'));
});

test('a transcript line longer than the 1 MB chunk is read whole', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const plan = path.join(fx.docsRoot, 'work', 'plans', 'big.md');
    const file = fx.write('big/b.jsonl', [
        line({ type: 'user', timestamp: '2026-11-01T10:00:00.000Z', cwd: fx.project, message: { content: 'go' } }),
        line({ type: 'assistant', timestamp: '2026-11-01T10:01:00.000Z', message: { content: [
            { type: 'text', text: 'x'.repeat(3 * 1048576) },
            { type: 'tool_use', id: 't9', name: 'Write', input: { file_path: plan, content: '#' } }] } }),
        line({ type: 'user', timestamp: '2026-11-01T10:02:00.000Z', message: { content: 'ok' } }),
    ].join(''));
    const s = scanTranscript(file, { fs });
    assert.strictEqual(s.rows, 3);
    assert.ok(s.written.has(plan));
    assert.strictEqual(s.cwd, fx.project);
    assert.strictEqual(s.lastTs, '2026-11-01T10:02:00.000Z');
});

test('a run killed before the receipt leaves the earlier collected.json intact', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    run(fx);
    const before = fs.readFileSync(path.join(fx.out, 'collected.json'));
    const dying = { ...fs, renameSync: (a: fs.PathLike, b: fs.PathLike) => { if (String(b).endsWith('collected.json')) throw new Error('killed'); return fs.renameSync(a, b); } };
    const r = attempt(fx, [], { fs: dying, now: fx.now + 1000 });
    assert.strictEqual(r.code, 2);
    assert.ok(before.equals(fs.readFileSync(path.join(fx.out, 'collected.json'))));
});

// ---- Task 3: stores in the data root found by name ----------------------------------------------------------------

test('name-matched stores take this session\'s files and no other session\'s', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const rc = run(fx);
    for (const id of ['hook-blocks', 'tools-usage', 'history', 'scoring', 'sessions:COMPACT-STATE-', 'sessions:AGENT-CAP-',
        'sessions:SCORING-', 'sessions:preferences-', 'session-inspector'])
        assert.strictEqual(row(rc, id).status, 'copied', id);
    assert.strictEqual(row(rc, 'sessions:SCORING-').files, 2, 'SCORING- takes SCORING-HELD-');
    assert.ok(fs.existsSync(path.join(fx.out, 'data', 'state', 'sessions', 'scoring', fx.sid, 'draft.md')));
    assert.ok(fs.existsSync(path.join(fx.out, 'data', 'statistics', 'hook-blocks', `${fx.sid}.jsonl`)));
    assert.strictEqual(row(rc, 'hook-blocks').to, `data/statistics/hook-blocks/${fx.sid}.jsonl`);
    assert.strictEqual(row(rc, 'sessions:unlisted').status, 'absent');
    assert.ok(!grepBundle(fx.out, fx.otherSid), 'no file names the other session');
    assert.ok(!grepBundle(fx.out, 'OTHER'), 'no file holds the other session\'s content');
});

test('an entry naming the session under no listed prefix is taken as unlisted prefix', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    fx.write(path.join(fx.dataRoot, 'state', 'sessions', `NEWTHING-${fx.sid}`), 'new');
    const rc = run(fx);
    const r = row(rc, 'sessions:unlisted');
    assert.strictEqual(r.status, 'copied');
    assert.strictEqual(r.why, 'unlisted prefix');
    assert.strictEqual(r.files, 1);
    assert.ok(fs.existsSync(path.join(fx.out, 'data', 'state', 'sessions', `NEWTHING-${fx.sid}`)));
});

test('a ledger in its pre-2.8.0 docs-root home is taken and marked legacy home', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fx.write(path.join(fx.docsRoot, 'hook-blocks', `${fx.sid}.jsonl`), line({ session: fx.sid, hook: 'x' }));
    const rc = run(fx);
    const r = row(rc, 'hook-blocks');
    assert.strictEqual(r.status, 'copied');
    assert.strictEqual(r.why, 'legacy home');
    assert.ok(fs.existsSync(path.join(fx.out, 'data', 'statistics', 'hook-blocks', `${fx.sid}.jsonl`)));
});
