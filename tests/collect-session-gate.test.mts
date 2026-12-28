// collect-session-gate.test.mts - the ignore gate, withhold mode, the sweep, re-collect and the project tree hash.
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeSession } from './collect-fixture.mts';
import { gate } from '../scripts/collect-session/git-gate.mts';
import { STORES } from '../scripts/collect-stores.mts';
import { relUnder } from '../scripts/collect-stores/paths.mts';
import { attempt, git, grepBundle, isEmptyOrGone, link, row, run } from './collect-session-fixture.mts';

// Task 7 - the gate, withhold, swept, re-run and the top-level copies.
// Every file under `dir` but the ones `skip` names, as 'path sha1' lines.
function treeHash(dir: string, skip: string[] = []): string[]
{
    const lines: string[] = [];
    const walk = (at: string): void =>
    {
        for (const e of fs.readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
        {
            const full = path.join(at, e.name);
            const rel = path.relative(dir, full).split(path.sep).join('/');
            if (skip.includes(rel)) continue;
            if (e.isDirectory()) { lines.push(`${rel}/`); walk(full); }
            else lines.push(`${rel} ${crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex')}`);
        }
    };
    walk(dir);
    return lines;
}
const TEXT_ROWS = () => STORES.filter((s) => s.cls === 'text').map((s) => s.id);

test('the gate: not ignored refuses, allow-tracked writes, ignored writes, outside a repo writes', (t) =>
{
    const fx = makeSession({ git: true }); t.after(fx.cleanup);
    const out = path.join(fx.project, 'bundles', 's1');
    const r = attempt(fx, ['--out', out]);
    assert.strictEqual(r.code, 2);
    assert.ok(isEmptyOrGone(out), 'nothing written');
    assert.match(r.message, new RegExp(`bundles/s1/${fx.sid}\\.jsonl`));
    assert.match(r.message, /--allow-tracked/);
    assert.match(r.message, /ignore/);
    assert.strictEqual(run(fx, ['--out', out, '--allow-tracked']).gate, 'allow-tracked');

    const fx2 = makeSession({ git: true, gitignore: 'bundles/\n' }); t.after(fx2.cleanup);
    assert.strictEqual(run(fx2, ['--out', path.join(fx2.project, 'bundles', 's1')]).gate, 'ignored');
    assert.strictEqual(run(fx2).gate, 'no work tree');
});

test('the gate: a failed check-ignore refuses, and --allow-tracked still writes', () =>
{
    const failing = (_cmd: string, args: string[]): Buffer =>
    {
        if (args.includes('rev-parse')) return Buffer.from(process.cwd() + '\n');
        throw Object.assign(new Error('fatal'), { status: 128, stderr: Buffer.from('fatal: broken index\n') });
    };
    const refused = gate(path.join(process.cwd(), 'b'), ['x.jsonl'], { execFileSync: failing });
    assert.strictEqual(refused.ok, false);
    assert.match(refused.why, /check-ignore failed \(fatal: broken index\)/);
    assert.deepStrictEqual(gate(path.join(process.cwd(), 'b'), ['x.jsonl'], { execFileSync: failing, allowTracked: true }), { ok: true, why: 'allow-tracked' });
    const missing = () => { throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }); };
    assert.deepStrictEqual(gate(process.cwd(), ['x'], { execFileSync: missing }), { ok: true, why: 'git not found' });
    // the real route: a git no PATH entry holds fails to start
    assert.deepStrictEqual(gate(process.cwd(), ['x'], { env: { PATH: path.join(process.cwd(), 'no-such-bin') } }), { ok: true, why: 'git not found' });
});

test('relUnder: a folder whose name starts with two dots lies under its root', () =>
{
    assert.strictEqual(relUnder('/p', '/p/..notes/a.md'), '..notes/a.md');
    assert.strictEqual(relUnder('/p', '/p'), null);
    assert.strictEqual(relUnder('/p/a', '/p/b'), null);
});

test('an ignore rule for *.jsonl alone refuses a bundle holding docs', (t) =>
{
    const fx = makeSession({ git: true, gitignore: '*.jsonl\n' }); t.after(fx.cleanup);
    fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), '# plan');
    const r = attempt(fx, ['--out', path.join(fx.project, 'bundles', 's1')]);
    assert.strictEqual(r.code, 2);
    assert.doesNotMatch(r.message, /\.jsonl - /);
});

test('the gate compares real paths through a symlinked temp root', (t) =>
{
    const fx = makeSession({ git: true, gitignore: 'bundles/\n' }); t.after(fx.cleanup);
    const via = path.join(fx.root, 'via');
    if (!link(t, fx.project, via, true)) return;
    const rc = run(fx, ['--out', path.join(via, 'bundles', 's1')]);
    assert.strictEqual(rc.gate, 'ignored');
});

test('the gate names a path with a space and an apostrophe', (t) =>
{
    const fx = makeSession({ git: true, gitignore: 'bundle dir/\n' }); t.after(fx.cleanup);
    assert.strictEqual(run(fx, ['--out', path.join(fx.project, 'bundle dir', 'it\'s')]).gate, 'ignored');
    const r = attempt(fx, ['--out', path.join(fx.project, 'other dir', 'it\'s')]);
    assert.strictEqual(r.code, 2);
    assert.ok(r.message.includes(`other dir/it's/${fx.sid}.jsonl`), r.message);
});

test('withhold writes no text path and passes the gate', (t) =>
{
    const fx = makeSession({ git: true, stores: true }); t.after(fx.cleanup);
    fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), '# plan');
    fx.write(path.join(fx.tmp, `alfred-bg-note-${fx.sid}-main`), 'note');
    const out = path.join(fx.project, 'bundles', 'w');
    const rc = run(fx, ['--out', out, '--text', 'withhold']);
    assert.strictEqual(rc.gate, 'withhold');
    for (const id of ['transcript', 'subagents', 'session-folder', 'history', 'scoring', 'docs', 'tmp'])
    {
        const r = row(rc, id);
        assert.strictEqual(r.status, 'withheld', id);
        assert.ok((r.files ?? 0) > 0 && (r.bytes ?? 0) > 0, id);
    }
    for (const id of TEXT_ROWS()) assert.notStrictEqual(row(rc, id).status, 'copied', id);
    for (const p of [`${fx.sid}.jsonl`, 'subagents', 'docs', 'tmp', 'tool-results', 'custom-title.json']) assert.ok(!fs.existsSync(path.join(out, p)), p);
    assert.ok(fs.existsSync(path.join(out, 'data', 'statistics', 'hook-blocks', `${fx.sid}.jsonl`)), 'meta is written');
    assert.ok(!grepBundle(out, 'draft'));
});

test('swept: a session store older than 7 days', (t) =>
{
    const DAY = 86400000;
    const at7 = makeSession({ lastRowAgeMs: 7 * DAY }); t.after(at7.cleanup);
    const past = makeSession({ lastRowAgeMs: 7 * DAY + 1000 }); t.after(past.cleanup);
    const rcAt = run(at7);
    const rcPast = run(past);
    for (const id of ['sessions:COMPACT-STATE-', 'scoring'])
    {
        assert.deepStrictEqual([row(rcAt, id).status, row(rcAt, id).why], ['absent', 'not written'], id);
        assert.deepStrictEqual([row(rcPast, id).status, row(rcPast, id).why], ['absent', 'swept'], id);
    }
    assert.strictEqual(row(rcPast, 'tmp').why, 'swept');
    assert.strictEqual(row(rcPast, 'history').why, 'not written', 'history is pruned, never swept');
});

test('a second run over unchanged inputs is byte-identical but collectedAt', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), '# plan');
    fx.write(path.join(fx.tmp, `alfred-bg-note-${fx.sid}-main`), 'note');
    const first = run(fx);
    const before = treeHash(fx.out, ['collected.json']);
    const second = run(fx, [], { now: fx.now + 5000 });
    assert.deepStrictEqual(treeHash(fx.out, ['collected.json']), before);
    assert.notStrictEqual(second.collectedAt, first.collectedAt);
    assert.deepStrictEqual({ ...second, collectedAt: 0 }, { ...first, collectedAt: 0 });
    // The second copies at the bundle's top are plain files holding the ledgers' bytes.
    const topCopies: [string, string][] = [[`hook-blocks-${fx.sid}.jsonl`, `data/statistics/hook-blocks/${fx.sid}.jsonl`], [`tool-usage-${fx.sid}.jsonl`, `data/statistics/tools-usage/${fx.sid}.jsonl`]];
    for (const [top, data] of topCopies)
    {
        assert.ok(!fs.lstatSync(path.join(fx.out, top)).isSymbolicLink(), top);
        assert.strictEqual(fs.readFileSync(path.join(fx.out, top), 'utf8'), fs.readFileSync(path.join(fx.out, data), 'utf8'), top);
    }
});

test('a store gone from the source but in the bundle is kept', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const points = path.join(fx.dataRoot, 'state', 'sessions', 'compact-points.json');
    const theirs = { at: new Date(fx.firstMs).toISOString(), session: fx.otherSid, model: 'm', tokens: 90000 };
    fx.write(points, JSON.stringify([{ ...theirs, session: fx.sid }, theirs]));
    run(fx);
    const keptFiles = [`data/state/sessions/COMPACT-STATE-${fx.sid}`, 'data/state/sessions/compact-points.json'];
    const before = keptFiles.map((f) => fs.readFileSync(path.join(fx.out, f), 'utf8'));
    fs.rmSync(path.join(fx.dataRoot, 'state', 'sessions', `COMPACT-STATE-${fx.sid}`));
    fs.writeFileSync(points, JSON.stringify([theirs]));
    const rc = run(fx);
    assert.deepStrictEqual([row(rc, 'sessions:COMPACT-STATE-').status, row(rc, 'sessions:COMPACT-STATE-').why], ['kept', 'from an earlier capture']);
    assert.deepStrictEqual([row(rc, 'compact-points').status, row(rc, 'compact-points').rows], ['kept', 1]);
    assert.deepStrictEqual(keptFiles.map((f) => fs.readFileSync(path.join(fx.out, f), 'utf8')), before);
    // A tools-usage ledger the source no longer holds reads moved.
    fs.rmSync(path.join(fx.dataRoot, 'statistics', 'tools-usage', `${fx.sid}.jsonl`));
    const rc2 = run(fx);
    assert.deepStrictEqual([row(rc2, 'tools-usage').status, row(rc2, 'tools-usage').why, row(rc2, 'tools-usage').rows], ['moved', 'in the bundle; the project\'s copy was moved', 2]);
});

test('the project tree hashes the same before and after a collect', (t) =>
{
    const fx = makeSession({ stores: true, git: true }); t.after(fx.cleanup);
    fx.write(path.join(fx.project, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_FOO: 'own' } }));
    fx.write(path.join(fx.project, '.claude', 'settings.json'), JSON.stringify({ hand: 'added', env: { ALFRED_CODE_DATA_PATH: '.alfred' } }));
    fx.write(path.join(fx.dataRoot, 'state', 'sessions', 'own-file'), 'mine');
    fx.write(path.join(fx.docsRoot, 'work', 'plans', 'p.md'), '# plan');
    git(fx.project, 'add', '-A');
    git(fx.project, 'commit', '-qm', 'base');
    const before = treeHash(fx.project);
    run(fx);
    assert.deepStrictEqual(treeHash(fx.project), before);
});
