// collect-session-ledgers.test.mts - the tool-usage ledger, the session-inspector status file, the untracked pointer and the
// handoff, preference and approval records.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeSession, line } from './collect-fixture.mts';
import type { Fixture } from './collect-fixture.mts';
import { git, grepBundle, row, run } from './collect-session-fixture.mts';

test('tools-usage: instrumentation off, a per-agent file, a redirected log', (t) =>
{
    const off = makeSession({ instrument: '0' }); t.after(off.cleanup);
    const r0 = row(run(off), 'tools-usage');
    assert.strictEqual(r0.status, 'absent');
    assert.strictEqual(r0.why, 'instrumentation off');

    const agent = makeSession({ stores: true }); t.after(agent.cleanup);
    agent.write(path.join(agent.dataRoot, 'statistics', 'tools-usage', 'a1.jsonl'), line({ session: agent.sid, agent_id: 'a1', tool: 'Grep' }));
    const r1 = row(run(agent), 'tools-usage');
    assert.strictEqual(r1.status, 'copied');
    assert.strictEqual(r1.files, 2);
    assert.ok(fs.existsSync(path.join(agent.out, 'data', 'statistics', 'tools-usage', 'a1.jsonl')));

    const red = makeSession({}); t.after(red.cleanup);
    const log = red.write('shared/usage.jsonl', [
        line({ session: red.sid, tool: 'Read' }), line({ session: red.otherSid, tool: 'Read', detail: 'OTHER' }),
        line({ session: red.sid, tool: 'Bash' }), 'torn{', ''].join(''));
    red.write(path.join(red.project, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_INSTRUMENT_LOG: log } }));
    const r2 = row(run(red), 'tools-usage');
    assert.strictEqual(r2.status, 'filtered');
    assert.strictEqual(r2.matched, 'redirect');
    assert.strictEqual(r2.rows, 2);
    assert.ok(!grepBundle(red.out, 'OTHER'));
    assert.strictEqual(fs.readFileSync(log, 'utf8').split('\n').length, 4, 'the redirected log is left as it was');
});

test('the session-inspector status file lands in context/', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    run(fx);
    const got = JSON.parse(fs.readFileSync(path.join(fx.out, 'context', 'session-inspector-status.json'), 'utf8'));
    assert.strictEqual(got.session, fx.sid);
});

test('the status file in the data root lands in context/, and wins over an older release\'s folder', (t) =>
{
    const newPath = (fx: Fixture): string => path.join(fx.dataRoot, 'state', 'sessions', 'status', `${fx.sid}.json`);
    const oldPath = (fx: Fixture): string => path.join(fx.project, '.claude', 'session-inspector', 'status', `${fx.sid}.json`);
    const copy = (fx: Fixture): { where: string } => JSON.parse(fs.readFileSync(path.join(fx.out, 'context', 'session-inspector-status.json'), 'utf8'));
    const alone = makeSession({}); t.after(alone.cleanup);
    alone.write(newPath(alone), JSON.stringify({ schema: 1, session: alone.sid, where: 'data root' }));
    run(alone);
    assert.strictEqual(copy(alone).where, 'data root');
    const both = makeSession({}); t.after(both.cleanup);
    both.write(newPath(both), JSON.stringify({ schema: 1, session: both.sid, where: 'data root' }));
    both.write(oldPath(both), JSON.stringify({ schema: 1, session: both.sid, where: 'old folder' }));
    run(both);
    assert.strictEqual(copy(both).where, 'data root', 'the new path is read first');
    const older = makeSession({}); t.after(older.cleanup);
    older.write(oldPath(older), JSON.stringify({ schema: 1, session: older.sid, where: 'old folder' }));
    run(older);
    assert.strictEqual(copy(older).where, 'old folder', 'the old path is the fallback');
});

test('no data root and an empty one', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fs.rmSync(fx.dataRoot, { recursive: true, force: true });
    const rc = run(fx);
    assert.ok(fs.existsSync(path.join(fx.out, `${fx.sid}.jsonl`)));
    const dataRows = rc.stores.filter((s) => /^(hook-blocks|tools-usage|history|scoring|sessions:)/.test(s.id));
    assert.ok(dataRows.length >= 15, `${dataRows.length} data-root rows`);
    for (const s of dataRows)
    {
        assert.strictEqual(s.status, 'absent', s.id);
        assert.strictEqual(s.why, `no data root: ${fx.dataRoot}`, s.id);
    }
    fs.mkdirSync(fx.dataRoot);
    const rc2 = run(fx, ['--out', path.join(fx.root, 'out2')]);
    for (const s of rc2.stores.filter((x) => /^(hook-blocks|history|scoring|sessions:)/.test(x.id)))
        assert.strictEqual(s.why, 'not written', s.id);
});

test('the untracked pointer brings the untracked-at-start record it names', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const sessions = path.join(fx.dataRoot, 'state', 'sessions');
    let r = row(run(fx), 'sessions:untracked-');
    assert.strictEqual(r.files, 2);
    assert.ok(fs.existsSync(path.join(fx.out, 'data', 'state', 'sessions', 'untracked-at-start-abc123')));
    assert.ok(!fs.existsSync(path.join(fx.out, 'data', 'state', 'sessions', 'untracked-at-start-def456')));
    fs.writeFileSync(path.join(sessions, `untracked-session-${fx.sid}`), '../x');
    fx.write(path.join(fx.dataRoot, 'state', 'x'), 'outside');
    r = row(run(fx, ['--out', path.join(fx.root, 'out2')]), 'sessions:untracked-');
    assert.strictEqual(r.files, 1, 'a pointer naming a path outside the folder brings the pointer alone');
    fs.writeFileSync(path.join(sessions, `untracked-session-${fx.sid}`), 'untracked-at-start-missing');
    r = row(run(fx, ['--out', path.join(fx.root, 'out3')]), 'sessions:untracked-');
    assert.strictEqual(r.files, 1, 'a pointer naming a missing record brings the pointer alone');
});

test('a pruned history reads pruned', (t) =>
{
    const history = (fx: Fixture, n: number): void =>
    {
        const dir = path.join(fx.dataRoot, 'state', 'history');
        fs.mkdirSync(dir, { recursive: true });
        const when = new Date(fx.lastMs + 1000);
        for (let i = 0; i < n; i++)
        {
            const f = path.join(dir, `other-${i}.json`);
            fs.writeFileSync(f, '{}');
            fs.utimesSync(f, when, when);
        }
    };
    const at199 = makeSession({}); t.after(at199.cleanup);
    history(at199, 199);
    assert.strictEqual(row(run(at199), 'history').why, 'not written');
    const at200 = makeSession({}); t.after(at200.cleanup);
    history(at200, 200);
    assert.strictEqual(row(run(at200), 'history').why, 'pruned');
    const DAYS_180 = 15552000000;
    const old = makeSession({ lastRowAgeMs: DAYS_180 }); t.after(old.cleanup);
    assert.strictEqual(row(run(old), 'history').why, 'not written');
    const older = makeSession({ lastRowAgeMs: DAYS_180 + 1000 }); t.after(older.cleanup);
    assert.strictEqual(row(run(older), 'history').why, 'pruned');
});

test('a linked-worktree session finds handoff under the main checkout', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    git(fx.project, 'init', '-q');
    git(fx.project, 'commit', '-q', '--allow-empty', '-m', 'init');
    const wt = path.join(fx.root, 'wt');
    git(fx.project, 'worktree', 'add', '-q', wt);
    // an installed main checkout: handoff.js puts the store under the main checkout only when it holds a record
    fx.write(path.join(fx.project, '.claude', 'alfred-code.stamp'), 'version: 3.8.0\n');
    fx.write(path.join(fx.dataRoot, 'state', 'handoff', 'feat.jsonl'), line({ name: 'feat/1/seat', text: 'note', at: '2026-11-01T10:30:00.000Z' }));
    const rc = run(fx, ['--project', wt]);
    const main = fs.realpathSync.native(fx.project);
    assert.ok(['copied', 'filtered'].includes(String(row(rc, 'handoff').status)), `handoff: ${row(rc, 'handoff').status}`);
    assert.strictEqual(row(rc, 'handoff').root, main);
});

test('preferences records are found under the first checkout holding the preferences folder', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    git(fx.project, 'init', '-q');
    const pkg = path.join(fx.project, 'pkg');
    fs.mkdirSync(pkg);
    fx.write(path.join(fx.docsRoot, 'preferences', 'tools.md'), '# tools');
    fx.write(path.join(fx.dataRoot, 'state', 'sessions', `preferences-${fx.sid}-main.json`), '{"marks":[]}');
    fx.write(path.join(fx.dataRoot, '.variables'), 'ALFRED_CODE_TURN_CHECK=1\n');
    const before = { ...process.env };
    const rc = run(fx, ['--project', pkg]);
    assert.deepStrictEqual({ ...process.env }, before, 'loading the prelude left the collector\'s env as it was');
    const r = row(rc, 'sessions:preferences-');
    assert.strictEqual(r.status, 'copied');
    assert.strictEqual(r.root, fs.realpathSync.native(fx.project));
});

test('approvals are taken by their session line', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const approvals = path.join(fx.dataRoot, 'state', 'approvals');
    fx.write(path.join(approvals, 'COMMIT-GATE'), `VERIFIED review-code\nsession: ${fx.sid}\n`);
    fx.write(path.join(approvals, 'plans', 'p1', 'APPROVAL'), `APPROVED\nsession: ${fx.otherSid}\n`);
    fx.write(path.join(approvals, 'NOTE'), `see session: ${fx.sid} above\n`);
    const rc = run(fx);
    const r = row(rc, 'approvals');
    assert.strictEqual(r.status, 'copied');
    assert.strictEqual(r.files, 1);
    assert.ok(fs.existsSync(path.join(fx.out, 'data', 'state', 'approvals', 'COMMIT-GATE')));
    assert.ok(!grepBundle(fx.out, fx.otherSid));
});

test('handoff rows are taken inside the window, with the overlap count', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    fs.rmSync(path.join(fx.folder, `${fx.otherSid}.jsonl`));
    const iso = (ms: number): string => new Date(ms).toISOString();
    const note = (ms: number, text: string): string => line({ name: 'feat/1/seat', text, at: iso(ms) });
    fx.write(path.join(fx.dataRoot, 'state', 'handoff', 'feat.jsonl'), [
        note(fx.firstMs, 'in-first'), note(fx.firstMs - 1000, 'out-before'), note(fx.lastMs + 120000, 'in-tail'),
        note(fx.lastMs + 119000, 'in-tail-under'), note(fx.lastMs + 121000, 'out-after')].join(''));
    // a transcript in another projects/* folder spanning the window, its head and tail lines carrying no timestamp
    fx.write(path.join(fx.config, 'projects', '-elsewhere', 'x.jsonl'), [
        line({ type: 'last-prompt', lastPrompt: 'x' }), line({ type: 'user', timestamp: iso(fx.firstMs - 3600000), message: { content: 'a' } }),
        line({ type: 'user', timestamp: iso(fx.lastMs + 3600000), message: { content: 'b' } }), line({ type: 'bridge-session' })].join(''));
    // and one wholly before the window
    fx.write(path.join(fx.config, 'projects', '-elsewhere', 'y.jsonl'),
        line({ type: 'user', timestamp: iso(fx.firstMs - 7200000), message: { content: 'a' } }));
    const r = row(run(fx), 'handoff');
    assert.strictEqual(r.status, 'filtered');
    assert.strictEqual(r.matched, 'window');
    assert.strictEqual(r.rows, 3);
    assert.strictEqual(r.overlap, 1);
    const body = fs.readFileSync(path.join(fx.out, 'data', 'state', 'handoff', 'feat.jsonl'), 'utf8');
    assert.deepStrictEqual(body.trim().split('\n').map((l) => JSON.parse(l).text), ['in-first', 'in-tail', 'in-tail-under']);
});
