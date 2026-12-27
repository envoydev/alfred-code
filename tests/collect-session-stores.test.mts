// collect-session-stores.test.mts - the stores read at collect time: docs-log, compact-points, models, the workspace store
// and context.json.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeSession, line } from './collect-fixture.mts';
import type { Fixture } from './collect-fixture.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { requireQuiet } from '../scripts/collect-stores/io.mts';
import { attempt, grepBundle, row, run, type ContextJson } from './collect-session-fixture.mts';

test('requireQuiet puts back every env key a module sets or changes on load', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const probe = fx.write('probe/env-probe.js', "process.env.COLLECT_QUIET_ADDED = '1'; process.env.COLLECT_QUIET_CHANGED = 'after'; module.exports = 7;\n");
    process.env.COLLECT_QUIET_CHANGED = 'before';
    t.after(() => { delete process.env.COLLECT_QUIET_CHANGED; delete process.env.COLLECT_QUIET_ADDED; });
    assert.strictEqual(requireQuiet(probe), 7);
    assert.strictEqual(process.env.COLLECT_QUIET_ADDED, undefined);
    assert.strictEqual(process.env.COLLECT_QUIET_CHANGED, 'before');
});

// ---- Task 5: shared stores by row, the whole stores, context.json --------------------------------------------------

test('docs-log keeps the session\'s rows, streamed, a torn line counted', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const rows: string[] = [];
    let size = 0;
    let ours = 0;
    // fill to just under 1 MB, then one row straddling the 1 MB boundary, then fill past 2.5 MB
    const add = (o: object): void => { const l = line(o); rows.push(l); size += Buffer.byteLength(l); };
    for (let i = 0; size < 1048576 - 2000; i++)
    {
        const mine = i % 3 === 0;
        if (mine) ours += 1;
        add({ at: '2026-11-01T10:10:00.000Z', session: mine ? fx.sid : fx.otherSid, event: 'write', target: `docs/f${i}.md`, pad: 'p'.repeat(200) });
    }
    add({ at: '2026-11-01T10:20:00.000Z', session: fx.sid, event: 'straddle', target: 'docs/straddle.md', pad: 'q'.repeat(5000) });
    ours += 1;
    for (let i = 0; size < 2.5 * 1048576; i++)
    {
        const mine = i % 4 === 0;
        if (mine) ours += 1;
        add({ at: '2026-11-01T10:30:00.000Z', session: mine ? fx.sid : fx.otherSid, event: 'read', target: `docs/g${i}.md`, pad: 'r'.repeat(300) });
    }
    fx.write(path.join(fx.dataRoot, 'statistics', 'docs-log.jsonl'), rows.join('') + '{"at":"torn');
    const r = row(run(fx), 'docs-log');
    assert.strictEqual(r.status, 'filtered');
    assert.strictEqual(r.matched, 'row');
    assert.strictEqual(r.rows, ours);
    assert.strictEqual(r.torn, 1);
    const body = fs.readFileSync(path.join(fx.out, 'data', 'statistics', 'docs-log.jsonl'), 'utf8');
    assert.ok(body.includes('"event":"straddle"'));
    assert.ok(!body.includes(fx.otherSid));
});

test('compact-points and models keep the session\'s entries; garbage reads unreadable', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const sessions = path.join(fx.dataRoot, 'state', 'sessions');
    const point = (s: string, tokens: number) => ({ at: '2026-11-01T10:40:00.000Z', session: s, model: 'claude-opus-5-5', tokens });
    fx.write(path.join(sessions, 'compact-points.json'), JSON.stringify([point(fx.sid, 150000), point(fx.otherSid, 160000), point(fx.sid, 170000)], null, 1));
    fx.write(path.join(sessions, 'models.json'), JSON.stringify({ [fx.sid]: { model: 'claude-opus-5-5', at: '2026-11-01T10:00:00.000Z' }, [fx.otherSid]: { model: 'claude-sonnet-5-5', at: '2026-11-01T10:00:00.000Z' } }, null, 1));
    const rc = run(fx);
    const cp = row(rc, 'compact-points');
    assert.strictEqual(cp.status, 'filtered');
    assert.strictEqual(cp.rows, 2);
    const points = JSON.parse(fs.readFileSync(path.join(fx.out, 'data', 'state', 'sessions', 'compact-points.json'), 'utf8'));
    assert.deepStrictEqual(points.map((p: { session: string }) => p.session), [fx.sid, fx.sid]);
    const models = JSON.parse(fs.readFileSync(path.join(fx.out, 'data', 'state', 'sessions', 'models.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(models), [fx.sid]);
    assert.strictEqual(row(rc, 'models').status, 'filtered');
    fs.writeFileSync(path.join(sessions, 'models.json'), 'not json');
    const r = attempt(fx, ['--out', path.join(fx.root, 'out2')]);
    assert.strictEqual(r.code, 0);
    assert.ok(r.receipt !== undefined);
    const m = row(r.receipt, 'models');
    assert.strictEqual(m.status, 'unreadable');
    assert.match(String(m.why), /JSON/);
});

test('compact-points trimmed and aged out', (t) =>
{
    const DAY = 86400000;
    const point = (s: string, i: number) => ({ at: '2026-11-01T10:40:00.000Z', session: s, model: 'm', tokens: 100000 + i });
    const others = (n: number) => Array.from({ length: n }, (_, i) => point(`other-${i}`, i));
    const plant = (fx: Fixture, rows: unknown): string => fx.write(path.join(fx.dataRoot, 'state', 'sessions', 'compact-points.json'), JSON.stringify(rows, null, 1));
    const fx40 = makeSession({}); t.after(fx40.cleanup);
    plant(fx40, others(40));
    assert.strictEqual(row(run(fx40), 'compact-points').why, 'trimmed');
    const fx39 = makeSession({}); t.after(fx39.cleanup);
    plant(fx39, others(39));
    assert.strictEqual(row(run(fx39), 'compact-points').why, 'not written');
    const ages: [number, string][] = [[30 * DAY, 'not written'], [30 * DAY + 1000, 'aged out'], [30 * DAY - 1000, 'not written']];
    for (const [age, want] of ages)
    {
        const fx = makeSession({ lastRowAgeMs: age }); t.after(fx.cleanup);
        plant(fx, others(3));
        assert.strictEqual(row(run(fx), 'compact-points').why, want, `last row ${age} ms old`);
    }
});

test('a quality run leaves its counts, types, states and rounds, and nothing the person typed or named', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const dir = path.join(fx.dataRoot, 'state', 'quality-runs');
    const unit = (project: string, part: string, state: string, round: number) => ({ n: 1, project, root: `/typed/${project}`, part, id: `loop-quality-code-${project}`, state, note: 'typed note', baseline: 'abcdef1', round });
    const run1 = { id: '20261101-104000-ab12', at: '2026-11-01T10:40:00.000Z', skill: 'loop', root: '/typed', args: 'typed words', target: 'typed/target', typedCommit: 'typed commit', modeSaid: 'typed answer', session: fx.sid, transcript: '/typed/t.jsonl',
        units: [unit('typed-app', 'code-quality', 'done', 2), unit('typed-app', 'test-coverage-quality', 'open', 0), unit('typed-web', 'code-quality', 'blocked', 1)] };
    fx.write(path.join(dir, `${run1.id}.json`), JSON.stringify(run1));
    fx.write(path.join(dir, '20261101-105000-ab13.json'), JSON.stringify({ ...run1, session: fx.otherSid }));
    fx.write(path.join(dir, '20261101-105500-ab14.json'), '{"id":');
    const rc = run(fx);
    assert.deepStrictEqual([row(rc, 'quality-runs').status, row(rc, 'quality-runs').rows], ['filtered', 1]);
    const out = path.join(fx.out, 'data', 'state', 'quality-runs');
    assert.deepStrictEqual(fs.readdirSync(out), [`${run1.id}.json`]);
    const text = fs.readFileSync(path.join(out, `${run1.id}.json`), 'utf8');
    assert.deepStrictEqual(JSON.parse(text), { skill: 'loop', projects: 2, units: [{ type: 'code-quality', state: 'done', round: 2 }, { type: 'test-coverage-quality', state: 'open', round: 0 }, { type: 'code-quality', state: 'blocked', round: 1 }] });
    assert.doesNotMatch(text, /typed/);
});

test('the whole stores are read at collect time', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fx.write(path.join(fx.project, '.claude', 'alfred-code.stamp'), 'version: 3.8.0\n');
    const wsFile = putWorkspace(fx.project, { role: 'root' }, { dataRoot: path.relative(fx.project, fx.dataRoot).split(path.sep).join('/') });
    fx.write(path.join(fx.dataRoot, 'state', 'tools-inventory.json'), '{"tools":[]}');
    const rc = run(fx);
    const wholeStores: [string, string][] = [['stamp', 'context/alfred-code.stamp'], ['workspace', `context/${path.basename(wsFile)}`], ['tools-inventory', 'data/state/tools-inventory.json']];
    for (const [id, to] of wholeStores)
    {
        assert.strictEqual(row(rc, id).status, 'copied', id);
        assert.strictEqual(row(rc, id).why, 'read at collect time', id);
        assert.ok(fs.existsSync(path.join(fx.out, ...to.split('/'))), to);
    }
    assert.strictEqual(row(rc, 'lsp-coverage').status, 'absent');
});

test('the workspace store bundles workspace.json under its own name, else the old file', (t) =>
{
    for (const legacy of [false, true])
    {
        const fx = makeSession({}); t.after(fx.cleanup);
        putWorkspace(fx.project, { role: 'root' }, { dataRoot: path.relative(fx.project, fx.dataRoot).split(path.sep).join('/'), legacy });
        const rc = run(fx);
        const [to, not] = legacy ? ['context/workspace', 'context/workspace.json'] : ['context/workspace.json', 'context/workspace'];
        assert.strictEqual(row(rc, 'workspace').status, 'copied', to);
        assert.ok(fs.existsSync(path.join(fx.out, ...to.split('/'))), to);
        assert.ok(!fs.existsSync(path.join(fx.out, ...not.split('/'))), not);
    }
});

test('context.json carries the files\' catalog variables and the session\'s plugins, no other key', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fx.write(path.join(fx.project, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1', OTHER_TOKEN: 'marker-value' } }));
    fx.write(path.join(fx.config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
        'alfred-code@envoydev': [{ scope: 'user', version: '3.8.0', installPath: '/x' }],
        'lib@envoydev': [{ scope: 'project', projectPath: fx.project, version: '1.0.0' }, { scope: 'project', projectPath: path.join(fx.root, 'another'), version: '0.9.0' }],
    } }));
    run(fx);
    const c: ContextJson = JSON.parse(fs.readFileSync(path.join(fx.out, 'context.json'), 'utf8'));
    assert.strictEqual(c.variables.ALFRED_CODE_TURN_CHECK?.value, '1');
    assert.ok(c.variables.ALFRED_CODE_TURN_CHECK?.from);
    assert.ok(!('OTHER_TOKEN' in c.variables));
    assert.deepStrictEqual(c.plugins.map((p) => `${p.id} ${p.scope} ${p.version}`).sort(), ['alfred-code@envoydev user 3.8.0', 'lib@envoydev project 1.0.0']);
    assert.ok(!grepBundle(fx.out, 'marker-value'));
});

test('context.json is written with no data root', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fs.rmSync(fx.dataRoot, { recursive: true, force: true });
    const rc = run(fx);
    assert.ok(fs.existsSync(path.join(fx.out, 'context.json')));
    assert.strictEqual(row(rc, 'context').status, 'copied');
});

test('a history record leaves without what its chat said, or not at all', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const file = path.join(fx.dataRoot, 'state', 'history', `${fx.sid}.json`);
    const record = { session: fx.sid, commits: ['abc kept'], turns: [{ ts: '', asked: 'ZEBRA-ASKED', said: 'ZEBRA-SAID' }], transcript: '/zebra/path.jsonl' };
    const bundled = (): string => path.join(fx.out, 'data', 'state', 'history', `${fx.sid}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(record));
    run(fx);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(bundled(), 'utf8')), { session: fx.sid, commits: ['abc kept'] });
    fs.rmSync(fx.out, { recursive: true, force: true });
    fs.writeFileSync(file, '{"turns": [{"asked": "ZEBRA-TORN"');
    assert.strictEqual(row(run(fx), 'history').status, 'unreadable');
    assert.strictEqual(fs.existsSync(bundled()), false);
});
