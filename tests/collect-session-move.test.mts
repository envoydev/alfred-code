// collect-session-move.test.mts - --move-tool-usage, an older bundle's ledger, the tail timestamp and a file gone mid-copy.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeSession, line } from './collect-fixture.mts';
import type { Fixture } from './collect-fixture.mts';
import { attempt, isEmptyOrGone, row, run, skipped } from './collect-session-fixture.mts';

// Task 8 - moving the tools-usage ledger.
const rowsIn = (file: string): number => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).length;
const bundleIn = (fx: Fixture): string => path.join(fx.dataRoot, 'statistics', 'usage-report', fx.sid);
const srcLedger = (fx: Fixture, dir = 'tools-usage'): string => path.join(fx.dataRoot, 'statistics', dir, `${fx.sid}.jsonl`);
const outLedger = (fx: Fixture, out: string, dir = 'tools-usage'): string => path.join(out, 'data', 'statistics', dir, `${fx.sid}.jsonl`);
const usageRow = (fx: Fixture, n: number): string => line({ ts: new Date(fx.firstMs + n * 1000).toISOString(), session: fx.sid, tool: 'Read', tool_use_id: `u${n}` });

test('--move-tool-usage is refused outside the project\'s data root', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const r = attempt(fx, ['--move-tool-usage']);
    assert.strictEqual(r.code, 2);
    assert.match(r.message, /--move-tool-usage/);
    assert.ok(isEmptyOrGone(fx.out));
    assert.ok(fs.existsSync(srcLedger(fx)), 'the ledger stays');
});

test('the move renames into an empty bundle; a later hook row opens a new source file', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const out = bundleIn(fx);
    const rc = run(fx, ['--out', out, '--move-tool-usage']);
    assert.deepStrictEqual([row(rc, 'tools-usage').status, row(rc, 'tools-usage').rows], ['moved', 2]);
    assert.ok(!fs.existsSync(srcLedger(fx)), 'moved, not copied');
    assert.strictEqual(rowsIn(outLedger(fx, out)), 2);
    assert.strictEqual(rowsIn(path.join(out, `tool-usage-${fx.sid}.jsonl`)), 2);
    fs.appendFileSync(srcLedger(fx), usageRow(fx, 9));
    assert.strictEqual(rowsIn(srcLedger(fx)), 1);
    assert.strictEqual(rowsIn(outLedger(fx, out)), 2, 'the bundle keeps its own file');
});

test('a move into a bundle holding the ledger keeps the earlier rows and adds the new', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const out = bundleIn(fx);
    fx.write(outLedger(fx, out), [1, 2, 3].map((n) => usageRow(fx, n)).join(''));
    const rc = run(fx, ['--out', out, '--move-tool-usage']);
    assert.deepStrictEqual([row(rc, 'tools-usage').status, row(rc, 'tools-usage').rows], ['moved', 5]);
    assert.strictEqual(rowsIn(outLedger(fx, out)), 5);
    assert.strictEqual(rowsIn(path.join(out, `tool-usage-${fx.sid}.jsonl`)), 5);
    assert.ok(!fs.existsSync(srcLedger(fx)));
    assert.ok(!fs.existsSync(`${outLedger(fx, out)}.incoming`));
});

test('a leftover .incoming and a merged ledger beside it lose and double no row', (t) =>
{
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const out = bundleIn(fx);
    fx.write(outLedger(fx, out), [1, 2, 3, 4, 5].map((n) => usageRow(fx, n)).join(''));
    fx.write(`${outLedger(fx, out)}.incoming`, [4, 5, 6].map((n) => usageRow(fx, n)).join(''));
    fs.rmSync(srcLedger(fx));
    const rc = run(fx, ['--out', out, '--move-tool-usage']);
    assert.strictEqual(rowsIn(outLedger(fx, out)), 6);
    assert.ok(!fs.existsSync(`${outLedger(fx, out)}.incoming`));
    assert.deepStrictEqual([row(rc, 'tools-usage').status, row(rc, 'tools-usage').rows], ['moved', 6]);
});

test('EXDEV falls back to copy, compare, unlink; a size change keeps the source', (t) =>
{
    const exdevFor = (src: string, extra: Partial<typeof fs> = {}): typeof fs => ({
        ...fs, ...extra,
        renameSync: (a: fs.PathLike, b: fs.PathLike) => { if (a === src) throw Object.assign(new Error('EXDEV: cross-device link'), { code: 'EXDEV' }); return fs.renameSync(a, b); },
    });
    const fx = makeSession({ stores: true }); t.after(fx.cleanup);
    const rc = run(fx, ['--out', bundleIn(fx), '--move-tool-usage'], { fs: exdevFor(srcLedger(fx)) });
    assert.strictEqual(row(rc, 'tools-usage').status, 'moved');
    assert.ok(!fs.existsSync(srcLedger(fx)));
    assert.strictEqual(rowsIn(outLedger(fx, bundleIn(fx))), 2);

    const fx2 = makeSession({ stores: true }); t.after(fx2.cleanup);
    const src = srcLedger(fx2);
    const grows = exdevFor(src, {
        copyFileSync: (a: fs.PathLike, b: fs.PathLike, mode?: number) => { fs.copyFileSync(a, b, mode); if (a === src) fs.appendFileSync(src, usageRow(fx2, 9)); },
    });
    const rc2 = run(fx2, ['--out', bundleIn(fx2), '--move-tool-usage'], { fs: grows });
    assert.deepStrictEqual([row(rc2, 'tools-usage').status, row(rc2, 'tools-usage').why],
        ['copied', 'copied - size changed during the move, the project keeps its ledger']);
    assert.strictEqual(rowsIn(src), 3, 'the source is kept');
    assert.strictEqual(rowsIn(outLedger(fx2, bundleIn(fx2))), 2);
});

test('a redirected log is filtered, never moved', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const log = fx.write('shared/usage.jsonl', [line({ session: fx.sid, tool: 'Read' }), line({ session: fx.otherSid, tool: 'Read' }), ''].join(''));
    fx.write(path.join(fx.project, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_INSTRUMENT_LOG: log } }));
    const before = fs.readFileSync(log, 'utf8');
    const rc = run(fx, ['--out', bundleIn(fx), '--move-tool-usage']);
    assert.strictEqual(row(rc, 'tools-usage').status, 'filtered');
    assert.strictEqual(fs.readFileSync(log, 'utf8'), before);
});

test('an older bundle whose top-level ledger is the only copy keeps its rows when re-collected', (t) =>
{
    for (const move of [false, true])
    {
        const fx = makeSession({ stores: true }); t.after(fx.cleanup);
        const out = bundleIn(fx);
        const hb = (n: number): string => line({ ts: new Date(fx.firstMs + n * 1000).toISOString(), session: fx.sid, hook: `h${n}` });
        fx.write(path.join(out, `tool-usage-${fx.sid}.jsonl`), [11, 12, 13].map((n) => usageRow(fx, n)).join(''));
        fx.write(path.join(out, `hook-blocks-${fx.sid}.jsonl`), [1, 2].map(hb).join(''));
        fs.writeFileSync(srcLedger(fx, 'hook-blocks'), [1, 2, 3].map(hb).join(''));
        run(fx, ['--out', out, ...(move ? ['--move-tool-usage'] : [])]);
        assert.strictEqual(rowsIn(outLedger(fx, out)), 5, `tools-usage, move ${move}`);
        assert.strictEqual(rowsIn(path.join(out, `tool-usage-${fx.sid}.jsonl`)), 5, `top tools-usage, move ${move}`);
        assert.strictEqual(rowsIn(outLedger(fx, out, 'hook-blocks')), 3, `hook-blocks, move ${move}`);
        assert.strictEqual(rowsIn(path.join(out, `hook-blocks-${fx.sid}.jsonl`)), 3, `top hook-blocks, move ${move}`);
    }
});

test('tailTs ends on a 64 KB tail of untimestamped lines that opens on a newline', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const file = path.join(fx.root, 'aligned.jsonl');
    const head = line({ timestamp: '2026-11-01T10:00:00.000Z', type: 'user' });
    const pad = (n: number): string => line({ pad: 'a'.repeat(n - line({ pad: '' }).length) });
    // the newline closing `head` sits exactly at size - 64 KB, and nothing after it carries a top-level timestamp
    fs.writeFileSync(file, head + pad(40000) + pad(65535 - 40000));
    assert.strictEqual(fs.statSync(file).size - head.length, 65535);
    const probe = `process.stdout.write(String(require(${JSON.stringify(path.join(import.meta.dirname, '..', 'scripts', 'collect-stores', 'edges.mts'))}).tailTs(require('node:fs'), ${JSON.stringify(file)})))`;
    const r = spawnSync(process.execPath, ['-e', probe], { encoding: 'utf8', timeout: 10000 });
    assert.strictEqual(r.signal, null, 'tailTs never returned');
    assert.strictEqual(r.stdout, String(Date.parse('2026-11-01T10:00:00.000Z')));
});

test('a file gone between the listing and the copy reads absent, the rest of its store collected', (t) =>
{
    const fx = makeSession({}); t.after(fx.cleanup);
    const gone = (op: string): Error => Object.assign(new Error(`ENOENT: no such file or directory, ${op}`), { code: 'ENOENT' });
    const sid = path.join(path.dirname(fx.transcript), fx.sid);
    const atItem = path.join(sid, 'custom-title.json');
    const atCopy = path.join(sid, 'tool-results', 'r1.txt');
    fs.writeFileSync(path.join(sid, 'tool-results', 'r2.txt'), 'kept');
    const churn = {
        ...fs,
        lstatSync: ((p: fs.PathLike, o?: fs.StatSyncOptions) => { if (p === atItem) throw gone('lstat'); return fs.lstatSync(p, o); }) as typeof fs.lstatSync,
        copyFileSync: (a: fs.PathLike, b: fs.PathLike, m?: number) => { if (a === atCopy) throw gone('copyfile'); return fs.copyFileSync(a, b, m); },
    };
    const rc = run(fx, [], { fs: churn });
    const folder = row(rc, 'session-folder');
    assert.strictEqual(folder.status, 'copied');
    assert.strictEqual(folder.files, 1);
    assert.deepStrictEqual(skipped(rc, 'session-folder').map((s) => [s.status, s.file, s.why]).sort(), [
        ['absent', 'custom-title.json', 'vanished during the collect'],
        ['absent', 'tool-results/r1.txt', 'vanished during the collect'],
    ]);
    assert.ok(fs.existsSync(path.join(fx.out, 'tool-results', 'r2.txt')));
    assert.ok(!fs.existsSync(path.join(fx.out, 'tool-results', 'r1.txt')));

    // every file of a store gone: the store reads absent, never copied with nothing in it
    const fx2 = makeSession({}); t.after(fx2.cleanup);
    const sid2 = path.join(path.dirname(fx2.transcript), fx2.sid);
    const all = { ...fs, lstatSync: ((p: fs.PathLike, o?: fs.StatSyncOptions) => { if (path.dirname(String(p)) === sid2 && path.basename(String(p)) !== 'subagents') throw gone('lstat'); return fs.lstatSync(p, o); }) as typeof fs.lstatSync };
    const rc2 = run(fx2, [], { fs: all });
    assert.deepStrictEqual([row(rc2, 'session-folder').status, row(rc2, 'session-folder').why], ['absent', 'vanished during the collect']);
});
