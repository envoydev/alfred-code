// compact-state suite, part 'settle' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { project, usageRow, boundary, MIN, stamped, idleNotice, boundaryRow, engine, thresholdOf, settle, pointsOf, point, type Row } from './compact-state-fixture.mts';

// ---- the settle pass: each pending point confirmed against its own transcript (2026-10-30) ----
// A project whose points belong to other sessions, their transcripts beside the payload's own.
function history(rowsBySession: Record<string, unknown[] | null>, { own = 'cur-0' }: { own?: string } = {})
{
    const p = project();
    const dir = path.join(p.root, 'transcripts');
    fs.mkdirSync(dir, { recursive: true });
    const tp = path.join(dir, `${own}.jsonl`);
    fs.writeFileSync(tp, JSON.stringify(stamped(usageRow('c', { cache_read_input_tokens: 1000 }), 1000)) + '\n');
    const write = (sid: string, rows: unknown[]) => fs.writeFileSync(path.join(dir, `${sid}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    for (const [sid, rows] of Object.entries(rowsBySession)) if (rows) write(sid, rows);
    const points = (rows: unknown[]) => { fs.mkdirSync(p.sessions, { recursive: true }); fs.writeFileSync(path.join(p.sessions, 'compact-points.json'), JSON.stringify(rows, null, 1) + '\n'); };
    return { p, dir, tp, write, points, file: path.join(p.sessions, 'compact-points.json') };
}
const DAY = 86400000;
// in a child, counting the bytes read from (and the opens of) files whose name holds `watch`
const counted = (watch: string, call: string) => `const fs = require('fs'); const fds = new Set(); let bytes = 0, opens = 0; const oo = fs.openSync, rs = fs.readSync;`
    + ` fs.openSync = function (f, ...a) { const fd = oo.call(fs, f, ...a); if (String(f).includes(${JSON.stringify(watch)})) { fds.add(fd); opens++; } return fd; };`
    + ` fs.readSync = function (fd, ...a) { const n = rs.call(fs, fd, ...a); if (fds.has(fd)) bytes += n; return n; };`
    + ` const r = (() => { ${call} })(); return { r, bytes, opens };`;
test('settle: the history cleanup drops a point followed by the notice and keeps one that isn\'t', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({
        'aaaa-1': [boundaryRow(230500, t0 + 49000), idleNotice(t0 + 49000)],
        'bbbb-2': [boundaryRow(368500, t0 + 49000)],
    });
    h.points([point('aaaa-1', 230000, t0), point('bbbb-2', 368000, t0), point('cccc-3', 300000, t0)]);   // written by 3.4.0: no held, no settled
    const p = Object.assign(h.p, { sid: 'cur-0' });
    assert.strictEqual(thresholdOf(p, h.tp), 331200, '90% of 368k: A dropped (idle), C dropped (untied), B settled');
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.session, r.tokens, r.settled]), [['bbbb-2', 368000, true]]);
    const bytes = fs.readFileSync(h.file);
    const mtime = fs.statSync(h.file).mtimeMs;
    assert.strictEqual(thresholdOf(p, h.tp), 331200);
    assert.ok(fs.readFileSync(h.file).equals(bytes) && fs.statSync(h.file).mtimeMs === mtime, 'a second read writes nothing');
});
test('settle: a point read while its compaction runs is kept', () =>
{
    const at = Date.now() - 60000;
    const h = history({ 'dddd-4': [stamped(usageRow('d', { cache_read_input_tokens: 250000 }), 61000)] });
    h.points([point('dddd-4', 250000, at)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    settle(p, h.tp, at + 31000);
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.settled]), [[250000, undefined]], 'no boundary yet: kept, pending');
    assert.strictEqual(thresholdOf(p, h.tp), 225000, 'counted while it waits');
    const later = new Date(at + 11 * MIN);
    fs.utimesSync(path.join(h.dir, 'dddd-4.jsonl'), later, later);
    settle(p, h.tp, at + 11 * MIN);
    assert.deepStrictEqual(pointsOf(p), [], 'the session went on with no boundary of it: untied, dropped');
});
test('settle: a held point never counts before the notice decides', () =>
{
    const bAt = Date.now() - 5000;
    const h = history({ 'eeee-5': [boundaryRow(240000, bAt)] });
    h.points([point('eeee-5', 240000, bAt + 600, { held: true })]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    settle(p, h.tp, bAt + 5000);
    assert.deepStrictEqual(pointsOf(p).map((r) => r.held), [true], 'pending');
    assert.strictEqual(thresholdOf(p, h.tp), 400000, 'a held point counts toward nothing');
    fs.appendFileSync(path.join(h.dir, 'eeee-5.jsonl'), JSON.stringify(idleNotice(bAt)) + '\n');
    settle(p, h.tp, bAt + 31000);
    assert.deepStrictEqual(pointsOf(p), [], 'the notice drops it');
});
test('settle: a large transcript is never read whole', () =>
{
    const h = history({});
    const big = path.join(h.dir, 'ffff-6.jsonl');
    const t0 = Date.now() - 20 * 3600000;
    const pad = 'x'.repeat(900);
    const fd = fs.openSync(big, 'w');
    let bAt = 0;
    for (let i = 0; i < 64000; i += 1000)
    {
        const chunk = [];
        for (let j = i; j < i + 1000; j++)
        {
            chunk.push(JSON.stringify({ type: 'user', message: { role: 'user', content: pad }, timestamp: new Date(t0 + j * 1000).toISOString() }));
            if (j === 32000) { bAt = t0 + j * 1000; chunk.push(JSON.stringify(boundaryRow(260000, bAt))); }
        }
        fs.writeSync(fd, chunk.join('\n') + '\n');
    }
    fs.closeSync(fd);
    assert.ok(fs.statSync(big).size >= 60 * 1024 * 1024);
    h.points([point('ffff-6', 259000, bAt - 49000), point('ffff-6', 260000, bAt + 600)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const first = engine(p, h.tp, counted('ffff-6', `return F.settleCompactPoints({ now: ${bAt + 31000} });`));
    assert.deepStrictEqual(first.r, { dropped: 0, settled: 2 });
    assert.ok(first.bytes <= 6 * 1024 * 1024, `read ${first.bytes} bytes of a 64 MB transcript`);
    const again = engine(p, h.tp, counted('ffff-6', 'let t; for (let i = 0; i < 5; i++) { F.use(payload); t = F.ctxThreshold(); } return t;'));
    assert.deepStrictEqual([again.r, again.bytes], [233100, 0], 'a settled row is never read again');
    for (let i = 0; i < 3; i++) assert.strictEqual(engine(p, h.tp, counted('ffff-6', 'return F.ctxThreshold();')).bytes, 0);
    // a session that ended 1 s after its boundary still settles, at the next pass of any session
    const e = history({ 'gggg-7': [boundaryRow(270000, Date.now() - 2 * MIN)] });
    const ended = Date.now() - 2 * MIN;
    e.points([point('gggg-7', 270000, ended + 600, { held: true })]);
    const q = Object.assign(e.p, { sid: 'cur-0' });
    const one = engine(q, e.tp, counted('gggg-7', `return F.settleCompactPoints({ now: ${ended + 31000} });`));
    assert.deepStrictEqual([one.r, one.opens], [{ dropped: 0, settled: 1 }, 1]);
});
test('settle: a pass stops at its budget', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({ 'hhhh-1': [boundaryRow(300000, t0 + 49000)], 'hhhh-2': [boundaryRow(310000, t0 + 49000)], 'hhhh-3': [boundaryRow(320000, t0 + 49000)] });
    h.points([point('hhhh-1', 300000, t0), point('hhhh-2', 310000, t0), point('hhhh-3', 320000, t0)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    assert.deepStrictEqual(engine(p, h.tp, `return F.settleCompactPoints({ now: ${Date.now()}, budgetBytes: 1 });`), { dropped: 0, settled: 1 });
    assert.deepStrictEqual(pointsOf(p).map((r) => r.settled), [true, undefined, undefined]);
    assert.deepStrictEqual(engine(p, h.tp, `return F.settleCompactPoints({ now: ${Date.now()}, budgetBytes: 1 });`), { dropped: 0, settled: 1 });
});
test('settle: a session id that is no id is never read', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({});
    fs.writeFileSync(path.join(h.p.root, 'x.jsonl'), JSON.stringify(boundaryRow(300000, t0 + 49000)) + '\n');
    h.points([point('../x', 300000, t0)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const before = fs.readFileSync(h.file);
    const r = engine(p, h.tp, counted('x.jsonl', 'return F.ctxThreshold();'));
    assert.deepStrictEqual([r.r, r.opens], [270000, 0], 'kept and counted, never read');
    assert.ok(fs.readFileSync(h.file).equals(before), 'never rewritten');
});
test('settle: the settle keeps a point recorded during it', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({ 'iiii-1': [boundaryRow(300000, t0 + 49000)] });
    h.points([point('iiii-1', 300000, t0)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    // another writer records a point while this pass reads the transcript
    engine(p, h.tp, `const fs = require('fs'); const oo = fs.openSync; let done = false;`
        + ` fs.openSync = function (f, ...a) { if (!done && String(f).endsWith('iiii-1.jsonl')) { done = true; const file = F.compactPointsFile(true);`
        + ` const rows = JSON.parse(fs.readFileSync(file, 'utf8')); rows.push({ at: new Date().toISOString(), session: 'new-9', model: 'claude-opus-5-5', tokens: 280000 });`
        + ` fs.writeFileSync(file, JSON.stringify(rows)); } return oo.call(fs, f, ...a); }; return F.settleCompactPoints({ now: ${Date.now()} });`);
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.session, r.settled]), [['iiii-1', true], ['new-9', undefined]]);
});
test('settle: the VS Code and desktop notice drops an idle point too', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const away = { type: 'system', subtype: 'informational', timestamp: new Date(t0 + 49600).toISOString(),
        content: 'Compacted using a summary written while you were away · turn off with "idleCompaction": false in settings.json' };
    const h = history({ 'kkkk-1': [boundaryRow(240000, t0 + 49000), away] });
    h.points([point('kkkk-1', 240000, t0, { held: true })]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    assert.strictEqual(thresholdOf(p, h.tp), 400000);
    assert.deepStrictEqual(pointsOf(p), [], 'dropped as idle, never settled');
});
// a transcript of 1 KB rows `stepMs` apart, with an auto boundary after each index in `at`; rows past `rows` none
function spaced(file: string, { t0, rows, stepMs, at = [], row = (_, ts) => ({ type: 'user', message: { role: 'user', content: 'x'.repeat(900) }, timestamp: ts }) }: { t0: number, rows: number, stepMs: number, at?: number[], row?: (index: number, timestamp: string) => Row }): number[]
{
    const out = [];
    const bAts = [];
    for (let i = 0; i < rows; i++)
    {
        out.push(JSON.stringify(row(i, new Date(t0 + i * stepMs).toISOString())));
        if (at.includes(i)) { const bAt = t0 + i * stepMs + 1000; bAts.push(bAt); out.push(JSON.stringify(boundaryRow(260000 + i, bAt))); }
    }
    fs.writeFileSync(file, out.join('\n') + '\n');
    return bAts;
}
test('settle: points hours apart in one transcript each get their own window', () =>
{
    const h = history({});
    const t0 = Date.now() - 2 * DAY;
    const [b1, b2] = spaced(path.join(h.dir, 'llll-1.jsonl'), { t0, rows: 8000, stepMs: 10000, at: [200, 7800] });
    assert.ok(b1 !== undefined && b2 !== undefined);
    assert.ok(b2 - b1 > 20 * 3600000 && fs.statSync(path.join(h.dir, 'llll-1.jsonl')).size > 7.5 * 1024 * 1024);
    h.points([point('llll-1', 260200, b1 - 49000), point('llll-1', 260200, b1 + 600), point('llll-1', 267800, b2 - 49000), point('llll-1', 267800, b2 + 600)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const r = engine(p, h.tp, counted('llll-1', `return F.settleCompactPoints({ now: ${Date.now()}, capBytes: 1024 * 1024 });`));
    assert.deepStrictEqual(r.r, { dropped: 0, settled: 4 }, 'a read capped short of the later boundary drops none of its points');
    assert.ok(r.bytes <= 3 * 1024 * 1024, `two windows, never the hours between: read ${r.bytes} of 8 MB`);
});
test('settle: a read cut short never settles a point whose notice it did not reach', () =>
{
    const h = history({});
    const file = path.join(h.dir, 'mmmm-1.jsonl');
    const bAt = Date.now() - 5 * MIN;
    const filler = Array.from({ length: 1600 }, () => JSON.stringify({ type: 'progress', data: 'y'.repeat(1000), timestamp: new Date(bAt + 300).toISOString() }));
    fs.writeFileSync(file, [JSON.stringify(boundaryRow(240000, bAt)), ...filler, JSON.stringify(idleNotice(bAt))].join('\n') + '\n');
    h.points([point('mmmm-1', 240000, bAt + 600, { held: true })]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const call = (now: number) => engine(p, h.tp, `return F.settleCompactPoints({ now: ${now}, capBytes: 1024 * 1024 });`);
    assert.deepStrictEqual(call(bAt + 31000), { dropped: 0, settled: 0 }, 'the notice lies past the cap: wait');
    assert.deepStrictEqual(pointsOf(p).map((r) => r.held), [true]);
    assert.deepStrictEqual(call(bAt + 61 * MIN), { dropped: 1, settled: 0 }, 'an hour on, still unread: dropped, never counted');
});
test('settle: a row longer than one probe still lands the search at its window', () =>
{
    const h = history({});
    const file = path.join(h.dir, 'nnnn-1.jsonl');
    const t0 = Date.now() - 2 * DAY;
    // rows of 1.2 MB, 30 min apart, the timestamp the last key - a probe inside one finds none ahead within 1 MB
    const huge = (_: number, ts: string) => ({ type: 'user', message: { role: 'user', content: 'z'.repeat(1200 * 1024) }, timestamp: ts });
    const [bAt] = spaced(file, { t0, rows: 12, stepMs: 30 * MIN, at: [8], row: huge });
    assert.ok(bAt !== undefined);
    h.points([point('nnnn-1', 260008, bAt + 600)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const r = engine(p, h.tp, counted('nnnn-1', `return F.settleCompactPoints({ now: ${Date.now()}, capBytes: 4 * 1024 * 1024 });`));
    assert.deepStrictEqual(r.r, { dropped: 0, settled: 1 }, 'the search landed by the boundary, not at the file start');
});
test('settle: garbage in, the threshold as with no points, no throw', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({ 'jjjj-1': null });
    fs.writeFileSync(path.join(h.dir, 'jjjj-1.jsonl'), '{not json\n\u0000\u0001garbage\n' + JSON.stringify(boundaryRow(300000, t0 + 49000)) + '\n{"type":"system","subtype":"compact_boundary","timestamp":"never"}\n');
    const p = Object.assign(h.p, { sid: 'cur-0' });
    fs.mkdirSync(p.sessions, { recursive: true });
    fs.writeFileSync(h.file, '{not json');
    assert.strictEqual(thresholdOf(p, h.tp), 400000);
    h.points([point('jjjj-1', 300000, t0), { at: 'yesterday', session: 'jjjj-1', model: 'claude-opus-5-5', tokens: 290000 }]);
    assert.strictEqual(thresholdOf(p, h.tp), 270000, 'the garbage lines skipped, the boundary found and the point settled');
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.at, r.settled]), [[new Date(t0).toISOString(), true], ['yesterday', undefined]]);
});
// R130-R132: a pass bounded by its budget past the first window, one unreadable transcript skipped alone, a device name
// never opened.
test('R130: past the first window a pass reads at most its budget plus the probe blocks, and a window the budget cut decides nothing', () =>
{
    const h = history({});
    const t0 = Date.now() - 2 * DAY;
    const bAt = t0 + 49000;
    fs.writeFileSync(path.join(h.dir, 'qqqq-1.jsonl'), JSON.stringify(boundaryRow(300000, bAt)) + '\n');
    const filler = Array.from({ length: 6000 }, () => JSON.stringify({ type: 'progress', data: 'y'.repeat(1000), timestamp: new Date(bAt + 300).toISOString() }));
    fs.writeFileSync(path.join(h.dir, 'qqqq-2.jsonl'), [JSON.stringify(boundaryRow(300000, bAt)), ...filler].join('\n') + '\n');
    h.points([point('qqqq-1', 300000, t0), point('qqqq-2', 300000, t0)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const MB = 1024 * 1024;
    const r = engine(p, h.tp, counted('qqqq-', `return F.settleCompactPoints({ now: ${Date.now()}, budgetBytes: ${MB}, capBytes: ${4 * MB} });`));
    assert.ok(r.bytes <= 2 * MB, `read ${r.bytes}: the 1 MB budget plus the probe blocks`);
    assert.deepStrictEqual(r.r, { dropped: 0, settled: 1 }, 'the first settles; the one the budget cut waits for the next pass');
    assert.deepStrictEqual(pointsOf(p).map((x) => [x.session, x.settled]), [['qqqq-1', true], ['qqqq-2', undefined]]);
});
test('R131: a point whose transcript cannot be read (a directory) does not stop the next one settling', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({ 'rrrr-2': [boundaryRow(300000, t0 + 49000)] });
    fs.mkdirSync(path.join(h.dir, 'rrrr-1.jsonl'));
    h.points([point('rrrr-1', 300000, t0), point('rrrr-2', 300000, t0)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    assert.deepStrictEqual(engine(p, h.tp, `return F.settleCompactPoints({ now: ${Date.now()} });`), { dropped: 0, settled: 1 });
    assert.deepStrictEqual(pointsOf(p).map((x) => [x.session, x.settled]), [['rrrr-1', undefined], ['rrrr-2', true]]);
});
test('R132: a row naming a Windows device (CON, nul) is kept and never read', () =>
{
    const t0 = Date.now() - 2 * DAY;
    const h = history({});
    h.points([point('CON', 300000, t0), point('nul', 300000, t0)]);
    const p = Object.assign(h.p, { sid: 'cur-0' });
    const r = engine(p, h.tp, counted('CON', `return F.settleCompactPoints({ now: ${Date.now()} });`));
    assert.deepStrictEqual([r.r, r.opens], [{ dropped: 0, settled: 0 }, 0]);
    assert.deepStrictEqual(pointsOf(p).map((x) => x.session), ['CON', 'nul']);
});
