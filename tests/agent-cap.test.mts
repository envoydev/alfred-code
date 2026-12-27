// ALFRED_CODE_MAXIMUM_RUN_AGENTS (the user's task of 2026-10-27, the maximum-run-agents design):
// how many of a session's agents may run at once. The registry under <data root>/state/sessions/, the dispatch guard's
// deny, the start and stop events, the Stop reconcile and its one continuation, and the line the flows read.
import test from 'node:test';
import { contextOf, hooksWithout, isolateHookSuite, verdictOf, legacyBlock } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT;
// This suite pins the dispatch guard's ask mechanics (the asked pending file, the prompt's count). Since guard prompt classes (2026-12-03) the
// guard's blocks are route blocks and deny by default; guard level 'high' is today's behaviour, which these cases read. The default is pinned below.
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';

const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');

type Registry = NonNullable<ReturnType<typeof cap.openRegistry>>;
type Env = Record<string, string>;
type Payload = Record<string, unknown>;
type Verdict = ReturnType<typeof verdictOf>;
type HookResult = Omit<SpawnSyncReturns<string>, 'status' | 'stderr'> & { status: Verdict; stderr: string };
interface EntryBody { type?: string; parent?: string; transcript?: string; stop?: number }
interface HookMatcher { matcher: string; hooks: { command: string; args?: string[] }[] }
interface BlockRow { kind?: string; detail?: { branch?: string; byName?: boolean } }
// Loaded here, after the suite's environment is set above: a static import would load it first.
const cap = require('../stack/hooks/agent-cap.mts') as typeof import('../stack/hooks/agent-cap.mts');

test('capOf: the one parse rule (AC6)', () =>
{
    const v = (x: string | undefined) => cap.capOf(x === undefined ? {} : { ALFRED_CODE_MAXIMUM_RUN_AGENTS: x });
    for (const x of [undefined, '', 'abc', '7.5', '3abc', '-1', ' ']) assert.strictEqual(v(x), 5, String(x));
    assert.strictEqual(v(' 3 '), 3);
    assert.strictEqual(v('0'), 0);
    assert.strictEqual(v('50'), 50);
    assert.strictEqual(v('51'), 50);
});

// ---- the registry (Task 2): real files in a temp data root, `now` handed in ----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-cap-'));
const MIN = 60 * 1000;
const freshReg = (sid = 'sess-1'): { root: string; reg: Registry } =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const reg = cap.openRegistry(root, sid, {});
    if (!reg) throw new Error('openRegistry returned no registry');
    return { root, reg };
};
const isMissing = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';
const names = (reg: Registry) => { try { return fs.readdirSync(reg.dir).filter((f) => f.startsWith(`AGENT-CAP-${reg.sid}`)).sort(); } catch (e) { if (isMissing(e)) return []; throw e; } };
const entry = (reg: Registry, kind: string, id: string): EntryBody => JSON.parse(fs.readFileSync(path.join(reg.dir, `AGENT-CAP-${reg.sid}-${kind}-${id}`), 'utf8'));
const put = (reg: Registry, kind: string, id: string, body: unknown) =>
{
    fs.mkdirSync(reg.dir, { recursive: true });
    fs.writeFileSync(path.join(reg.dir, `AGENT-CAP-${reg.sid}-${kind}-${id}`), JSON.stringify(body));
};
const touched = (file: string, ms: number) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x'); fs.utimesSync(file, ms / 1000, ms / 1000); return file; };
const probes = () => { const rows: { kind: string; reason: string | undefined }[] = []; return { rows, probe: (kind: string, reason?: string) => rows.push({ kind, reason }) }; };

test('openRegistry and cleanId: no id climbs out of the sessions folder (AC13)', () =>
{
    assert.doesNotMatch(cap.cleanId('../../x/y'), /\/|\.\./);
    assert.strictEqual(cap.cleanId('agent-abc123', { agent: true }), 'abc123');
    assert.strictEqual(cap.cleanId('agent-abc123'), 'agent-abc123', 'only an agent id loses the prefix');
    assert.strictEqual(cap.cleanId('x'.repeat(100)).length, 64);
    assert.strictEqual(cap.cleanId(''), '');
    assert.strictEqual(cap.cleanId('../..'), '', 'nothing but separators is no id');
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    assert.strictEqual(cap.openRegistry(root, '', {}), null);
    assert.strictEqual(cap.openRegistry(root, undefined, {}), null);
    const reg = cap.openRegistry(root, '../../etc', {});
    assert.ok(reg);
    assert.ok(reg.dir.startsWith(path.join(root, '.alfred', 'state', 'sessions')));
    assert.doesNotMatch(reg.sid, /\/|\.\./);
});

test('the start and stop events (AC3)', () =>
{
    const { reg } = freshReg();
    const T = Date.now();
    cap.addPending(reg, 'toolu_1', { type: 'Explore', parent: '', now: T });
    cap.addPending(reg, 'toolu_2', { type: 'alfred-code:wpf-implementer', parent: 'seat9', now: T + 1000 });
    cap.startAgent(reg, { agentId: 'a1', type: 'alfred-code:wpf-implementer', transcript: '', now: T + 2000 });
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-sess-1-P-toolu_1', 'AGENT-CAP-sess-1-R-a1'], 'the pending file of its type went, not the oldest');
    assert.strictEqual(entry(reg, 'R', 'a1').parent, 'seat9', 'and its parent rode along');
    cap.startAgent(reg, { agentId: 'agent-a2', type: 'Plan', transcript: '', now: T + 3000 });
    assert.ok(!names(reg).includes('AGENT-CAP-sess-1-P-toolu_1'), 'no type match: the oldest pending file');
    assert.ok(names(reg).includes('AGENT-CAP-sess-1-R-a2'), 'the agent- prefix is stripped');
    cap.startAgent(reg, { agentId: 'a3', type: 'Explore', transcript: '', now: T + 4000 });
    assert.ok(names(reg).includes('AGENT-CAP-sess-1-R-a3'), 'a start with no pending file still writes its running file');
    const before = names(reg);
    cap.stopAgent(reg, { agentId: 'a3', now: T + 5000 });
    assert.deepStrictEqual(names(reg), before, 'a stop deletes nothing');
    assert.strictEqual(entry(reg, 'R', 'a3').stop, T + 5000);
    cap.stopAgent(reg, { agentId: 'a3', now: T + 6000 });
    assert.strictEqual(entry(reg, 'R', 'a3').stop, T + 6000, 'a second stop only moves stop');
    cap.startAgent(reg, { agentId: 'a3', type: 'Explore', transcript: '', now: T + 7000 });
    assert.strictEqual(entry(reg, 'R', 'a3').stop, undefined, 'a resume clears it');
});

// R085 (burn-down 2026-11-04): a start took the oldest pending file when no type matched, and its parent with it.
test('R085: two pendings of other types: no parent is taken over; the type compare is normalised', () =>
{
    const T = Date.now();
    const a = freshReg();
    cap.addPending(a.reg, 'toolu_a', { type: 'alfred-code:wpf-verifier', parent: 'seatA', now: T });
    cap.addPending(a.reg, 'toolu_b', { type: 'Explore', parent: 'seatB', now: T + 1000 });
    cap.startAgent(a.reg, { agentId: 'x1', type: 'Plan', now: T + 2000 });
    assert.strictEqual(entry(a.reg, 'R', 'x1').parent, '', 'no parent taken over');
    assert.strictEqual(names(a.reg).filter((n) => n.includes('-P-')).length, 1, 'one pending went, so the count stays right');
    const b = freshReg();
    cap.addPending(b.reg, 'toolu_c', { type: 'Explore', parent: 'seatC', now: T });
    cap.addPending(b.reg, 'toolu_d', { type: 'alfred-code:wpf-verifier', parent: 'seatD', now: T + 1000 });
    cap.startAgent(b.reg, { agentId: 'x2', type: 'WPF-Verifier', now: T + 2000 });
    assert.strictEqual(entry(b.reg, 'R', 'x2').parent, 'seatD', 'a bare, other-case type takes the prefixed pending of its type');
    assert.deepStrictEqual(names(b.reg), ['AGENT-CAP-sess-1-P-toolu_c', 'AGENT-CAP-sess-1-R-x2']);
});

test('a stop stores a reported transcript only inside the session\'s folder (AC13)', () =>
{
    const { reg } = freshReg();
    const sessionDir = path.join(TMP, 'proj-x');
    cap.startAgent(reg, { agentId: 'a1', type: 'Explore', transcript: path.join(sessionDir, 's', 'subagents', 'agent-a1.jsonl'), now: Date.now() });
    cap.stopAgent(reg, { agentId: 'a1', transcriptPath: '/etc/passwd', sessionDir, now: Date.now() });
    assert.strictEqual(entry(reg, 'R', 'a1').transcript, path.join(sessionDir, 's', 'subagents', 'agent-a1.jsonl'), 'outside: the derived path stays');
    const inside = path.join(sessionDir, 's', 'subagents', 'agent-a1-b.jsonl');
    cap.stopAgent(reg, { agentId: 'a1', transcriptPath: inside, sessionDir, now: Date.now() });
    assert.strictEqual(entry(reg, 'R', 'a1').transcript, inside);
});

test('the count: the liveness boundaries (AC4)', () =>
{
    const now = Date.now();
    const { reg } = freshReg();
    put(reg, 'P', 'p59', { type: 'Explore', at: now - 59 * 1000, parent: '' });
    put(reg, 'P', 'p61', { type: 'Explore', at: now - 61 * 1000, parent: '' });
    put(reg, 'R', 'r1159', { type: 'Plan', at: now - (12 * MIN - 1000), parent: '' });
    put(reg, 'R', 'r1201', { type: 'Plan', at: now - (12 * MIN + 1000), parent: '' });
    const quiet = touched(path.join(TMP, 'tq', 'quiet.jsonl'), now - 40 * 1000);
    put(reg, 'R', 'stopped', { type: 'Plan', at: now - MIN, parent: '', transcript: quiet, stop: now - 30 * 1000 });
    const sent = touched(path.join(TMP, 'ts', 'sent.jsonl'), now - 24 * 1000);
    put(reg, 'R', 'sentback', { type: 'Plan', at: now - MIN, parent: '', transcript: sent, stop: now - 30 * 1000 });
    put(reg, 'R', 'garbage', 'not json at all');
    fs.writeFileSync(path.join(reg.dir, `AGENT-CAP-${reg.sid}-R-torn`), '{"type":');
    const p = probes();
    const c = cap.count(reg, { now, probe: p.probe });
    assert.strictEqual(c.running, 3, JSON.stringify(c));
    assert.deepStrictEqual([...c.counted].sort(), ['P-p59', 'R-r1159', 'R-sentback']);
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-sess-1-P-p59', 'AGENT-CAP-sess-1-R-r1159', 'AGENT-CAP-sess-1-R-sentback', 'AGENT-CAP-sess-1-R-stopped']);
    assert.deepStrictEqual(p.rows.map((r) => r.kind), ['agent-cap-expired'], 'one row for the file that expired with no stop');
    cap.count(reg, { now: now + 2 * MIN + 1000, probe: () => {} });
    assert.ok(!names(reg).includes('AGENT-CAP-sess-1-R-stopped'), 'a stopped file is gone 2 minutes after its stop');
});

// Final review M1 (re-graded Important): a hand-back's PostToolUse rows land up to 3.65 s after the call (183 subagent
// transcripts, 40 past one second), so a transcript written a few seconds after the stop is the stop's own tail, not a
// hold that sent the seat back. Past 5 s it is a sent-back seat.
test('the count: a transcript written within 5 s of the stop is the stop\'s own tail (final review M1)', () =>
{
    const now = Date.now();
    const { reg } = freshReg();
    const tail = touched(path.join(TMP, 'tt', 'tail.jsonl'), now - 30 * 1000 + 3700);
    put(reg, 'R', 'tail', { type: 'Plan', at: now - MIN, parent: '', transcript: tail, stop: now - 30 * 1000 });
    const back = touched(path.join(TMP, 'tb', 'back.jsonl'), now - 30 * 1000 + 5200);
    put(reg, 'R', 'back', { type: 'Plan', at: now - MIN, parent: '', transcript: back, stop: now - 30 * 1000 });
    assert.deepStrictEqual([...cap.count(reg, { now, probe: () => {} }).counted], ['R-back']);
});

test('the count: a seat waiting on its own agent counts past 12 minutes (AC4)', () =>
{
    const now = Date.now();
    const { reg } = freshReg();
    put(reg, 'R', 'seat', { type: 'issue-diagnoser-ci', at: now - 20 * MIN, parent: '' });
    put(reg, 'R', 'child', { type: 'evidence-gatherer', at: now - MIN, parent: 'seat' });
    const c = cap.count(reg, { now, probe: () => {} });
    assert.strictEqual(c.running, 2);
    assert.ok(names(reg).includes('AGENT-CAP-sess-1-R-seat'));
    assert.deepStrictEqual(c.types.sort(), ['evidence-gatherer', 'issue-diagnoser-ci']);
});

// R084 (burn-down 2026-11-04): a counted child kept a parent counted after the parent's own SubagentStop.
test('R084: a stopped parent with a running child counts one', () =>
{
    const now = Date.now();
    const { reg } = freshReg();
    put(reg, 'R', 'seat', { type: 'Plan', at: now - 2 * MIN, parent: '', stop: now - MIN });
    put(reg, 'R', 'child', { type: 'Explore', at: now - 1000, parent: 'seat' });
    const c = cap.count(reg, { now, probe: () => {} });
    assert.strictEqual(c.running, 1);
    assert.deepStrictEqual([...c.counted], ['R-child']);
    const sent = touched(path.join(TMP, 'tr', 'r084-sent.jsonl'), now - 10 * 1000);
    put(reg, 'R', 'seat', { type: 'Plan', at: now - 2 * MIN, parent: '', stop: now - MIN, transcript: sent });
    assert.strictEqual(cap.count(reg, { now, probe: () => {} }).running, 2, 'a parent a hold sent back still counts');
});

test('the lock: held past 1.5 s fails, older than 5 s is broken (AC8)', () =>
{
    const { reg } = freshReg();
    const lock = path.join(reg.dir, `AGENT-CAP-${reg.sid}.lock`);
    fs.mkdirSync(reg.dir, { recursive: true });
    fs.writeFileSync(lock, '');
    const t0 = Date.now();
    const held = cap.withLock(reg, () => 1);
    const took = Date.now() - t0;
    assert.strictEqual(held.ok, false);
    assert.ok(took >= 1400 && took < 4000, `waited ${took} ms`);
    const old = (Date.now() - 6000) / 1000;
    fs.utimesSync(lock, old, old);
    assert.deepStrictEqual(cap.withLock(reg, () => 7), { ok: true, value: 7 });
    assert.ok(!fs.existsSync(lock), 'the lock is released after fn');
    assert.deepStrictEqual(cap.withLock(reg, () => { throw new Error('boom'); }), { ok: true, value: undefined }, 'a throw inside fails open');
    assert.ok(!fs.existsSync(lock));
});

test('the lock: a dead one that cannot be removed is given up on, never looped over', () =>
{
    const { reg } = freshReg();
    const lock = path.join(reg.dir, `AGENT-CAP-${reg.sid}.lock`);
    fs.mkdirSync(path.join(lock, 'held'), { recursive: true });
    const old = (Date.now() - 60 * 1000) / 1000;
    fs.utimesSync(lock, old, old);
    const script = `const cap = require(${JSON.stringify(path.join(HOOKS, 'agent-cap.mts'))}); console.log(JSON.stringify(cap.withLock(${JSON.stringify(reg)}, () => 1)));`;
    const ran = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20 * 1000 });
    assert.strictEqual(ran.signal, null, 'it answers inside its own wait');
    assert.strictEqual(ran.stdout.trim(), '{"ok":false}', ran.stderr);
});

// CI on windows-2025, 2026-10-27: 8 dispatches at cap 5 let 6 through. A lock another process is deleting while a third
// stats it sits 'delete pending' on Windows, and an exclusive create of it fails EPERM (EBUSY on a sharing violation),
// not EEXIST - read as 'no lock to take', the dispatch passed unjudged. Both wait like a held lock.
test('the lock: a create refused EPERM or EBUSY waits like a held lock (Windows delete-pending)', () =>
{
    const { reg } = freshReg();
    const lock = path.join(reg.dir, `AGENT-CAP-${reg.sid}.lock`);
    const open = fs.openSync;
    const refusals = ['EPERM', 'EBUSY'];
    fs.openSync = (file: Parameters<typeof open>[0], ...rest: Parameters<typeof open> extends [unknown, ...infer Rest] ? Rest : never) =>
    {
        if (file === lock && refusals.length) throw Object.assign(new Error('refused'), { code: refusals.shift() });
        return open(file, ...rest);
    };
    try { assert.deepStrictEqual(cap.withLock(reg, () => 3), { ok: true, value: 3 }); }
    finally { fs.openSync = open; }
    assert.deepStrictEqual(refusals, [], 'both refusals were retried');
    assert.ok(!fs.existsSync(lock));
});

// Final review I1: a lock whose stat fails - released between the failed create and the stat, or a dangling link - read as
// infinitely old, so a waiter deleted whatever lock a third process had just taken and both ran inside. A failed stat
// now waits like a held lock. A dangling symlink is the deterministic stand-in: the exclusive create sees it, the stat
// does not - and the old code spun on it forever (`rmSync` with `force` passes over a dangling link), so the call runs in
// a child process with a timeout.
test('the lock: one whose stat fails is waited on, never broken (final review I1)', { skip: process.platform === 'win32' }, () =>
{
    const { reg } = freshReg();
    const lock = path.join(reg.dir, `AGENT-CAP-${reg.sid}.lock`);
    fs.mkdirSync(reg.dir, { recursive: true });
    fs.symlinkSync(path.join(reg.dir, 'nowhere'), lock);
    const script = `const cap = require(${JSON.stringify(path.join(HOOKS, 'agent-cap.mts'))}); let ran = false; `
        + `const held = cap.withLock(${JSON.stringify(reg)}, () => { ran = true; }); process.stdout.write(JSON.stringify({ ok: held.ok, ran }));`;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 8000 });
    assert.strictEqual(r.signal, null, 'withLock returned instead of spinning');
    assert.deepStrictEqual(JSON.parse(r.stdout), { ok: false, ran: false }, 'never taken');
    assert.ok(fs.lstatSync(lock).isSymbolicLink(), 'and not deleted');
});

// The same race under load: eight processes each take the lock 200 times and claim a sentinel inside it with an exclusive
// create. Two holders at once is an overlap; the shipped code measured 27-134 per run (6 of 7 runs).
test('the lock: eight processes taking it 200 times each never overlap inside it (final review I1)', () =>
{
    const { reg } = freshReg();
    fs.mkdirSync(reg.dir, { recursive: true });
    const sentinel = path.join(reg.dir, 'inside');
    const script = [
        `const cap = require(${JSON.stringify(path.join(HOOKS, 'agent-cap.mts'))});`,
        `const fs = require('fs');`,
        `const reg = ${JSON.stringify(reg)};`,
        `let overlaps = 0;`,
        `for (let i = 0; i < 200; i++) cap.withLock(reg, () => {`,
        `  try { fs.closeSync(fs.openSync(${JSON.stringify(sentinel)}, 'wx')); } catch { overlaps++; return; }`,
        `  fs.rmSync(${JSON.stringify(sentinel)}, { force: true });`,
        `});`,
        `process.stdout.write(String(overlaps));`,
    ].join('\n');
    return Promise.all(Array.from({ length: 8 }, () => new Promise<number>((resolve) =>
    {
        const p = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.on('close', () => resolve(Number(out) || 0));
    }))).then((counts) => assert.strictEqual(counts.reduce((a, b) => a + b, 0), 0, `overlaps per process: ${counts.join(', ')}`));
});

test('the Stop reconcile (S4 event 4.1)', () =>
{
    const now = Date.now();
    // no id matches: the N most recently active are kept
    const a = freshReg();
    for (let i = 1; i <= 5; i++) put(a.reg, 'R', `x${i}`, { type: 'Explore', at: now - i * MIN, parent: '' });
    const pa = probes();
    const tasks = [{ type: 'subagent', id: 'nope1', status: 'running' }, { type: 'subagent', id: 'nope2', status: 'running' },
        { type: 'subagent', id: 'nope3', status: 'completed' }, { type: 'shell', id: 'b1', status: 'running' }];
    assert.strictEqual(cap.reconcile(a.reg, tasks, { now, probe: pa.probe }), 3);
    assert.deepStrictEqual(names(a.reg), ['AGENT-CAP-sess-1-R-x1', 'AGENT-CAP-sess-1-R-x2']);
    assert.deepStrictEqual(pa.rows.map((r) => r.kind), ['agent-cap-reconciled']);
    // ids match: exactly the files not in flight go, a counted stopped one included
    const b = freshReg();
    put(b.reg, 'R', 'k1', { type: 'Explore', at: now - MIN, parent: '' });
    put(b.reg, 'R', 'gone', { type: 'Explore', at: now - MIN, parent: '' });
    const sent = touched(path.join(TMP, 'tr', 'sent.jsonl'), now - 10 * 1000);
    put(b.reg, 'R', 'sentback', { type: 'Plan', at: now - MIN, parent: '', transcript: sent, stop: now - 20 * 1000 });
    put(b.reg, 'R', 'k2', { type: 'Plan', at: now - MIN, parent: '' });
    put(b.reg, 'P', 'main', { type: 'Explore', at: now - 1000, parent: '' });
    put(b.reg, 'P', 'seatown', { type: 'evidence-gatherer', at: now - 1000, parent: 'k1' });
    const inflight = [{ type: 'subagent', id: 'agent-k1', status: 'running' }, { type: 'subagent', id: 'k2', status: 'running' },
        { type: 'subagent', id: 'gone', status: 'completed' }];
    cap.reconcile(b.reg, inflight, { now, probe: () => {} });
    assert.deepStrictEqual(names(b.reg), ['AGENT-CAP-sess-1-P-seatown', 'AGENT-CAP-sess-1-R-k1', 'AGENT-CAP-sess-1-R-k2'],
        'the main session\'s pending file and the two not in flight went; the seat\'s pending file stayed');
    // no background_tasks: nothing is touched
    const c = freshReg();
    put(c.reg, 'R', 'y', { type: 'Explore', at: now - MIN, parent: '' });
    put(c.reg, 'P', 'main', { type: 'Explore', at: now - 1000, parent: '' });
    assert.strictEqual(cap.reconcile(c.reg, undefined, { now, probe: () => {} }), 0);
    assert.strictEqual(names(c.reg).length, 2);
});

// R086 (burn-down 2026-11-04): the task type was compared case-sensitively, unlike the stop contract's reader.
test('R086: a Subagent task in flight keeps its running file', () =>
{
    const now = Date.now();
    const { reg } = freshReg();
    put(reg, 'R', 'k1', { type: 'Explore', at: now - MIN, parent: '' });
    cap.reconcile(reg, [{ type: 'Subagent', id: 'k1', status: 'running' }], { now, probe: () => {} });
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-sess-1-R-k1']);
});

test('the copy route ships agent-cap.mts beside the copied hooks (AC16)', () =>
{
    assert.ok((require('../scripts/install/alfred-code-command.mts') as typeof import('../scripts/install/alfred-code-command.mts')).HOOK_MODULES.includes('agent-cap.mts'));
});

test('the count stays fast: 50 running files (S7)', () =>
{
    const now = Date.now();
    const { reg } = freshReg();
    for (let i = 0; i < 50; i++)
    {
        const t = touched(path.join(TMP, 'fast', `t${i}.jsonl`), now - 1000);
        put(reg, 'R', `f${i}`, { type: 'Explore', at: now - 2000, parent: '', transcript: t });
    }
    const runs = [];
    for (let i = 0; i < 20; i++)
    {
        const t0 = process.hrtime.bigint();
        const r = cap.withLock(reg, () => cap.count(reg, { now, probe: () => {} }));
        runs.push(Number(process.hrtime.bigint() - t0) / 1e6);
        assert.strictEqual(r.value?.running, 50);
    }
    runs.sort((x, y) => x - y);
    const median = runs[10] ?? Number.NaN;
    console.log(`# agent-cap: the median locked count over 50 running files took ${median.toFixed(2)} ms`);
    assert.ok(median < 50, `median ${median} ms`);
});

test('openRegistry sweeps AGENT-CAP- files untouched for 7 days, whatever their session (S4 The files)', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const dir = path.join(root, '.alfred', 'state', 'sessions');
    fs.mkdirSync(dir, { recursive: true });
    const old = path.join(dir, 'AGENT-CAP-other-R-x1');
    const fresh = path.join(dir, 'AGENT-CAP-other-R-x2');
    fs.writeFileSync(old, '{}');
    fs.writeFileSync(fresh, '{}');
    const eightDays = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
    fs.utimesSync(old, eightDays, eightDays);
    cap.openRegistry(root, 'sess-1', {});
    assert.ok(!fs.existsSync(old), 'the 8-day-old file is swept');
    assert.ok(fs.existsSync(fresh), 'a fresh one stays');
});

test('capGates: the one gate function both hooks call (S4 Gates)', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const live = { session_id: 's1', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Agent' };
    const env = (extra: Env = {}): Env => ({ CLAUDE_PROJECT_DIR: root, ...extra });
    const g = cap.capGates(live, env());
    assert.ok(g);
    assert.strictEqual(g.n, 5);
    assert.strictEqual(g.reg.sid, 's1');
    assert.strictEqual(g.root, root);
    assert.strictEqual(cap.capGates(live, env({ ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' }))?.n, 3);
    const standDowns: [string, Payload, Env][] = [
        ['no session id', { ...live, session_id: '' }, {}],
        ['the part off', live, { ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch:cap' }],
        ['the guard off', live, { ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch' }],
        ['the stop contract off', live, { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract' }],
        ['minimal', live, { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }],
        ['a repo never set up', live, { CLAUDE_PLUGIN_ROOT: path.join(TMP, 'plugin') }],
        ['a Cursor payload', { ...live, cursor_version: '1.7' }, {}],
        ['cap 0', live, { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '0' }],
    ];
    for (const [why, payload, extra] of standDowns) assert.strictEqual(cap.capGates(payload, env(extra)), null, why);
    assert.strictEqual(cap.capGates(live, env(), { stop: true })?.canContinue, true);
    assert.strictEqual(cap.capGates(live, env({ ALFRED_CODE_HOOKS_OFF: 'communication-reminder' }), { stop: true })?.canContinue, false,
        'communication-reminder scopes .denied to its prompt, so with it off the Stop never continues');
});

// ---- the deny (Task 3): the dispatch guard spawned on real payloads in a temp project ----
const GUARD = path.join(HOOKS, 'guard-unapproved-dispatch.js');
const project = () => fs.mkdtempSync(path.join(TMP, 'hook-'));
const hookEnv = (root: string, extra: Env = {}) => ({ ...process.env, CLAUDE_PROJECT_DIR: root, ...extra });
interface AgentPayloadOptions { sid?: string; id?: string; seat?: string; agent?: string; agentType?: string; extra?: Payload }
const agentPayload = (root: string, { sid = 's1', id = 'toolu_x', seat = 'aspnet-verifier', agent, agentType = 'Explore', extra = {} }: AgentPayloadOptions = {}): Payload => ({
    hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: id, session_id: sid, cwd: root,
    tool_input: { subagent_type: seat, prompt: 'review the change', description: 'review' },
    ...(agent ? { agent_id: agent, agent_type: agentType } : {}), ...extra,
});
// `status` is the hook's decision as one word (verdictOf): 0, 'ask' or 'deny'; an ask's or a deny's `stderr` is the guard's own reason.
const callHook = (hook: string, root: string, payload: Payload, env: Env = {}): HookResult =>
{
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify(payload), encoding: 'utf8', env: hookEnv(root, env) });
    const verdict = verdictOf(r);
    return { ...r, status: verdict, stderr: verdict ? String(legacyBlock(r).stderr) : r.stderr };
};
const regOf = (root: string, sid = 's1'): Registry =>
{
    const reg = cap.openRegistry(root, sid, {});
    if (!reg) throw new Error('openRegistry returned no registry');
    return reg;
};
const runningFiles = (reg: Registry, types: string[], extra: Payload = {}) => types.forEach((type, i) => put(reg, 'R', `run${i}`, { type, at: Date.now(), parent: '', ...extra }));
const pendings = (reg: Registry) => names(reg).filter((n) => n.includes('-P-'));
const anyCapFile = (root: string) => { try { return fs.readdirSync(path.join(root, '.alfred', 'state', 'sessions')).filter((n) => /^AGENT-CAP-.*(?:-P-|\.denied)/.test(n)); } catch (e) { if (isMissing(e)) return []; throw e; } };
const blockRows = (root: string, sid = 's1'): BlockRow[] =>
{
    try { return fs.readFileSync(path.join(root, '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as BlockRow); }
    catch (e) { if (isMissing(e)) return []; throw e; }
};
const stampRun = (root: string) =>
{
    const f = path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'APPROVED plan-1 - "go"\n');
};

test('the deny: a sixth agent while five run, the key unset (AC1)', () =>
{
    const root = project();
    const reg = regOf(root);
    runningFiles(reg, ['Explore', 'Plan', 'alfred-code:aspnet-verifier', 'general-purpose', 'Explore']);
    const r = callHook(GUARD, root, agentPayload(root));
    assert.strictEqual(r.status, 'ask', r.stderr);
    assert.match(r.stderr, /^5 of this session's agents are running and ALFRED_CODE_MAXIMUM_RUN_AGENTS is 5: /);
    for (const t of ['Explore', 'Plan', 'alfred-code:aspnet-verifier', 'general-purpose']) assert.ok(r.stderr.includes(t), t);
    assert.match(r.stderr, /\nDispatch this one when one hands back - its notice wakes you - and send the rest of a fan-out the same way\.\n/);
    assert.match(r.stderr, /\nThe setting is the user's - never change it yourself\./);
    assert.doesNotMatch(r.stderr, /lift|=0|\b0\b/, 'the denial never says how to lift the cap');
    assert.deepStrictEqual(blockRows(root).map((row) => row.detail && row.detail.branch), ['agent-cap']);
    assert.ok(!fs.existsSync(cap.deniedOf(reg)), 'an ask writes no .denied: the Stop would send the dispatch again over the user\'s answer');
    assert.deepStrictEqual(pendings(reg), []);
    const noOne = project();
    const noReg = regOf(noOne);
    runningFiles(noReg, ['Explore', 'Plan', 'alfred-code:aspnet-verifier', 'general-purpose', 'Explore']);
    const d = callHook(GUARD, noOne, agentPayload(noOne, { extra: { permission_mode: 'dontAsk' } }));
    assert.strictEqual(d.status, 'deny', d.stderr);
    assert.ok(fs.existsSync(cap.deniedOf(noReg)), 'a main-session deny writes .denied');
});

test('the deny at the default guard level is a route block: a deny with the route lead, never a prompt, and the Stop may send the dispatch again', () =>
{
    const root = project();
    const reg = regOf(root);
    runningFiles(reg, ['Explore', 'Plan', 'alfred-code:aspnet-verifier', 'general-purpose', 'Explore']);
    const r = callHook(GUARD, root, agentPayload(root), { ALFRED_CODE_GUARD_LEVEL: 'medium' });
    assert.strictEqual(r.status, 'deny', r.stderr);
    assert.match(r.stderr, /^Not asked - take this route instead: wait for a running agent to end, then dispatch this one again\n5 of this session's agents are running/);
    assert.ok(fs.existsSync(cap.deniedOf(reg)), 'a deny writes .denied');
});

test('the deny: the type list stops at eight names, then the count of the rest', () =>
{
    const root = project();
    const reg = regOf(root);
    runningFiles(reg, Array.from({ length: 10 }, (_, i) => `seat-${i}`));
    const r = callHook(GUARD, root, agentPayload(root), { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '10' });
    assert.strictEqual(r.status, 'ask');
    assert.match(r.stderr.split('\n')[0] ?? '', /: (?:seat-\d, ){7}seat-\d and 2 more$/);
});

test('8 dispatches at once at cap 5 on an empty registry: 5 pass, 3 are denied (AC2)', async () =>
{
    const root = project();
    const codes = await Promise.all(Array.from({ length: 8 }, (_, i) => new Promise((resolve) =>
    {
        const c = spawn(process.execPath, [GUARD], { env: hookEnv(root), stdio: ['pipe', 'pipe', 'ignore'] });
        let stdout = '';
        c.stdout.on('data', (chunk) => { stdout += chunk; });
        c.on('close', (status) => resolve(verdictOf({ status, stdout })));
        c.stdin.end(JSON.stringify(agentPayload(root, { id: `toolu_${i}` })));
    })));
    assert.deepStrictEqual(codes.sort(), [0, 0, 0, 0, 0, 'ask', 'ask', 'ask']);
    assert.strictEqual(pendings(regOf(root)).length, 5);
});

// An asked dispatch holds its slot while its prompt waits: its pending file is marked `asked` with the call's id, and the
// count reads the session transcript for that id's result (hook-prelude.mts toolResultOf) - a result of any kind releases it.
const DECLINE = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";
const transcriptFor = (root: string, results: [string, string, boolean?][] = []) =>
{
    const file = path.join(root, 'session.jsonl');
    fs.writeFileSync(file, results.map(([id, content, isError]) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } })}\n`).join(''));
    return file;
};
const askedOnto = (root: string, ids: string[]) => ids.forEach((id) => assert.strictEqual(callHook(GUARD, root, agentPayload(root, { id, seat: 'aspnet-implementer', extra: { transcript_path: path.join(root, 'session.jsonl') } })).status, 'ask'));

test('an ask keeps the cap\'s pending file, marked asked with the call id; a deny holds none (AC5, limit G)', () =>
{
    const asked = project();
    const r = callHook(GUARD, asked, agentPayload(asked, { seat: 'aspnet-implementer' }));
    assert.strictEqual(r.status, 'ask');
    assert.match(r.stderr, /without an approval gate/);
    const [name] = pendings(regOf(asked));
    assert.ok(name, 'an approved ask may start, so it holds its slot until its start or its result');
    const body = JSON.parse(fs.readFileSync(path.join(regOf(asked).dir, name), 'utf8'));
    assert.deepStrictEqual({ ...body, at: 0 }, { type: 'aspnet-implementer', at: 0, parent: '', asked: true, tool_use_id: 'toolu_x' });
    const denied = project();
    const d = callHook(GUARD, denied, agentPayload(denied, { seat: 'aspnet-implementer', extra: { permission_mode: 'dontAsk' } }));
    assert.strictEqual(d.status, 'deny');
    assert.match(d.stderr, /without an approval gate/);
    assert.deepStrictEqual(pendings(regOf(denied)), [], 'a dispatch another rule denies holds no slot');
});

test('asked dispatches count toward the cap: the sixth reads the cap prompt while five prompts wait (limit G)', () =>
{
    const root = project();
    transcriptFor(root);
    askedOnto(root, ['toolu_0', 'toolu_1', 'toolu_2', 'toolu_3', 'toolu_4']);
    assert.strictEqual(pendings(regOf(root)).length, 5);
    const sixth = callHook(GUARD, root, agentPayload(root, { id: 'toolu_5', seat: 'aspnet-implementer', extra: { transcript_path: path.join(root, 'session.jsonl') } }));
    assert.strictEqual(sixth.status, 'ask', sixth.stderr);
    assert.match(sixth.stderr, /^5 of this session's agents are running and ALFRED_CODE_MAXIMUM_RUN_AGENTS is 5: /, 'a fan-out wider than the cap is held at the cap');
});

test('a declined ask is released at the next count, and so is any error result; an approved one is kept until its start (limit G)', () =>
{
    const root = project();
    const transcript = transcriptFor(root, [['toolu_0', DECLINE, true], ['toolu_1', 'PreToolUse:Agent hook error: Blocked: x', true]]);
    // Written by hand: a dispatch through the guard counts with the transcript and would release the declined ones on its way in.
    const reg = regOf(root);
    for (const id of ['toolu_0', 'toolu_1', 'toolu_2']) put(reg, 'P', id, { type: 'aspnet-implementer', at: Date.now(), parent: '', asked: true, tool_use_id: id });
    assert.strictEqual(cap.count(reg).running, 3, 'a count with no transcript reads no result: every asked file counts, the declined ones too');
    assert.strictEqual(pendings(reg).length, 3, 'and releases none');
    reg.transcript = transcript;
    const c = cap.count(reg);
    assert.strictEqual(c.running, 1, 'the declined and the errored one are released; the one with no result yet counts');
    assert.deepStrictEqual(pendings(reg), ['AGENT-CAP-s1-P-toolu_2'], 'the released files are gone');
    const sixOnes = project();
    for (let i = 0; i < 6; i += 1)
    {
        const file = transcriptFor(sixOnes, Array.from({ length: i }, (_, k) => [`toolu_${k}`, DECLINE, true]));
        const r = callHook(GUARD, sixOnes, agentPayload(sixOnes, { id: `toolu_${i}`, seat: 'aspnet-implementer', extra: { transcript_path: file } }));
        assert.strictEqual(r.status, 'ask', r.stderr);
        assert.match(r.stderr, /without an approval gate/, `dispatch ${i} reads its own reason: the declined ones filled no slot`);
        assert.doesNotMatch(r.stderr, /agents are running/);
    }
});

test('a page fetch holds its slot until its result, since no start or stop of the built-in web-fetch agent reaches the hook', () =>
{
    const fetchCall = (root: string, id: string, file?: string) => callHook(GUARD, root, agentPayload(root, { id, seat: 'web-fetch', extra: file ? { transcript_path: file } : {} }));
    const read = project();
    for (let i = 0; i < 7; i += 1)
    {
        const file = transcriptFor(read, Array.from({ length: i }, (_, k) => [`toolu_${k}`, 'the page says yes']));
        const r = fetchCall(read, `toolu_${i}`, file);
        assert.strictEqual(r.status, 0, `fetch ${i}: the ones before it have their answers and hold no slot - ${r.stderr}`);
    }
    assert.deepStrictEqual(pendings(regOf(read)), ['AGENT-CAP-s1-P-toolu_5', 'AGENT-CAP-s1-P-toolu_6']);
    const atOnce = project();
    const open = transcriptFor(atOnce);
    for (let i = 0; i < 5; i += 1) assert.strictEqual(fetchCall(atOnce, `toolu_${i}`, open).status, 0);
    const sixth = fetchCall(atOnce, 'toolu_5', open);
    assert.strictEqual(sixth.status, 'ask', 'five fetches with no result are running');
    assert.match(sixth.stderr, /^5 of this session's agents are running/);
    const others = project();
    const told = transcriptFor(others, Array.from({ length: 5 }, (_, k) => [`toolu_${k}`, 'launched']));
    for (let i = 0; i < 5; i += 1) assert.strictEqual(callHook(GUARD, others, agentPayload(others, { id: `toolu_${i}`, extra: { transcript_path: told } })).status, 0);
    assert.strictEqual(callHook(GUARD, others, agentPayload(others, { id: 'toolu_5', extra: { transcript_path: told } })).status, 'ask', 'the result of another seat\'s call only says it was launched: it counts');
    const seat = project();
    const seatId = 'a0123456789abcdef';
    const seatFile = path.join(seat, 's1', 'subagents', `agent-${seatId}.jsonl`);
    fs.mkdirSync(path.dirname(seatFile), { recursive: true });
    for (let i = 0; i < 5; i += 1) put(regOf(seat), 'P', `toolu_${i}`, { type: 'web-fetch', at: Date.now(), parent: seatId });
    fs.copyFileSync(transcriptFor(seat, Array.from({ length: 5 }, (_, k) => [`toolu_${k}`, 'yes'])), seatFile);
    assert.strictEqual(fetchCall(seat, 'toolu_9', transcriptFor(seat)).status, 0, 'the answers of a seat\'s fetches are in the seat\'s transcript');
    for (const to of ['teammate', 'a00000000000000ff'])
    {
        const sent = project();
        const answers = transcriptFor(sent, Array.from({ length: 5 }, (_, k) => [`toolu_${k}`, 'yes']));
        for (let i = 0; i < 5; i += 1) put(regOf(sent), 'P', `toolu_${i}`, { type: 'web-fetch', at: Date.now(), parent: '' });
        const r = callHook(GUARD, sent, { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_use_id: 'toolu_m', session_id: 's1', cwd: sent, transcript_path: answers, tool_input: { to, message: 'go on' } });
        assert.strictEqual(r.status, 0, `a message to ${to} is not refused over answered fetches - ${r.stderr}`);
    }
});

test('an approved ask is taken over by its SubagentStart: one running file, no pending file (limit G)', () =>
{
    const root = project();
    transcriptFor(root);
    askedOnto(root, ['toolu_0']);
    const reg = regOf(root);
    reg.transcript = path.join(root, 'session.jsonl');
    assert.strictEqual(cap.count(reg).running, 1);
    const start = callHook(GUARD, root, { hook_event_name: 'SubagentStart', session_id: 's1', cwd: root, agent_id: 'a0123456789abcdef', agent_type: 'aspnet-implementer', transcript_path: reg.transcript });
    assert.strictEqual(start.status, 0);
    assert.deepStrictEqual(pendings(reg), [], 'the start took the asked file');
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-s1-R-a0123456789abcdef']);
    assert.strictEqual(cap.count(reg).running, 1, 'the started agent counts once');
});

test('a seat\'s asked dispatch is released by its result in the SEAT\'s transcript, not the session\'s (limit G)', () =>
{
    const root = project();
    const reg = regOf(root);
    reg.transcript = transcriptFor(root);
    const seatId = 'a0123456789abcdef';
    put(reg, 'P', 'toolu_seat', { type: 'Explore', at: Date.now(), parent: seatId, asked: true, tool_use_id: 'toolu_seat' });
    assert.strictEqual(cap.count(reg).running, 1, 'no result anywhere: it counts');
    const seatFile = path.join(root, 's1', 'subagents', `agent-${seatId}.jsonl`);
    fs.mkdirSync(path.dirname(seatFile), { recursive: true });
    fs.writeFileSync(seatFile, `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_seat', content: DECLINE, is_error: true }] } })}\n`);
    assert.strictEqual(cap.count(reg).running, 0, 'the seat\'s own transcript holds the decline');
    assert.deepStrictEqual(pendings(reg), []);
});

test('an asked file outlives the 60 s of a pending file and expires at its own bound of 10 minutes (limit G, the outer bound)', () =>
{
    const { reg } = freshReg();
    const base = 1_000_000_000_000;
    put(reg, 'P', 'toolu_slow', { type: 'Explore', at: base, parent: '', asked: true, tool_use_id: 'toolu_slow' });
    put(reg, 'P', 'toolu_plain', { type: 'Explore', at: base, parent: '' });
    assert.strictEqual(cap.count(reg, { now: base + 61 * 1000 }).running, 1, 'at 61 s the asked file still counts and the plain pending one is gone');
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-sess-1-P-toolu_slow']);
    assert.strictEqual(cap.count(reg, { now: base + cap.ASKED_MS - 1 }).running, 1, 'one under its bound it counts');
    assert.strictEqual(cap.count(reg, { now: base + cap.ASKED_MS }).running, 0, 'at its bound it is gone');
    assert.deepStrictEqual(names(reg), []);
    assert.strictEqual(cap.ASKED_MS, 10 * 60 * 1000);
});

test('the boundary: at exactly the cap denied, one under it passes (AC6)', () =>
{
    const at = project();
    runningFiles(regOf(at), ['Explore', 'Plan', 'Explore']);
    assert.strictEqual(callHook(GUARD, at, agentPayload(at), { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' }).status, 'ask');
    const under = project();
    runningFiles(regOf(under), ['Explore', 'Plan']);
    assert.strictEqual(callHook(GUARD, under, agentPayload(under), { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' }).status, 0);
    assert.strictEqual(pendings(regOf(under)).length, 1);
});

test('the stand-downs let the dispatch through and write nothing (AC7)', () =>
{
    const standDowns: [string, Env, Payload][] = [
        ['the part off', { ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch:cap' }, {}],
        ['the stop contract off', { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract' }, {}],
        ['minimal', { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }, {}],
        ['a repo never set up', { CLAUDE_PLUGIN_ROOT: path.join(TMP, 'plugin') }, {}],
        ['a Cursor payload', {}, { cursor_version: '1.7' }],
        ['no session id', {}, { session_id: '' }],
        ['cap 0', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '0' }, {}],
    ];
    for (const [why, env, extra] of standDowns)
    {
        const root = project();
        runningFiles(regOf(root), ['Explore', 'Plan', 'Explore', 'Plan', 'Explore']);
        const r = callHook(GUARD, root, agentPayload(root, { extra }), env);
        assert.strictEqual(r.status, 0, `${why}: ${r.stderr}`);
        assert.deepStrictEqual(anyCapFile(root), [], why);
    }
});

test('the event branches exit first, whatever the cap says, and never reach the dispatch rules (AC7, AC12)', () =>
{
    for (const env of [{}, { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '0' }, { ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch:cap' }])
    {
        const root = project();
        stampRun(root);
        const tp = path.join(root, 'session.jsonl');
        for (const payload of [
            { hook_event_name: 'SubagentStart', session_id: 's1', cwd: root, transcript_path: tp, agent_id: 'a1', agent_type: 'alfred-code:issue-diagnoser-ci' },
            { hook_event_name: 'SubagentStop', session_id: 's1', cwd: root, transcript_path: tp, agent_id: 'a1', agent_type: 'Explore', agent_transcript_path: path.join(root, 's1', 'subagents', 'agent-a1.jsonl') },
            { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_use_id: 'toolu_s', session_id: 's1', cwd: root, tool_input: { to: 'a1', message: 'go on' } },
        ])
        {
            const r = callHook(GUARD, root, payload, env);
            assert.strictEqual(r.status, 0, `${payload.hook_event_name} ${payload.tool_name || ''} ${JSON.stringify(env)}: ${r.stderr}`);
        }
        assert.deepStrictEqual(blockRows(root), [], `no block row: ${JSON.stringify(env)}`);
    }
});

test('SubagentStart and SubagentStop through the guard record the agent (AC3)', () =>
{
    const root = project();
    const reg = regOf(root);
    const tp = path.join(root, 'projects', 'session.jsonl');
    assert.strictEqual(callHook(GUARD, root, agentPayload(root, { id: 'toolu_1', seat: 'Plan' })).status, 0);
    assert.strictEqual(callHook(GUARD, root, { hook_event_name: 'SubagentStart', session_id: 's1', cwd: root, transcript_path: tp, agent_id: 'agent-a1', agent_type: 'Plan' }).status, 0);
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-s1-R-a1']);
    assert.strictEqual(entry(reg, 'R', 'a1').transcript, path.join(root, 'projects', 's1', 'subagents', 'agent-a1.jsonl'), 'the derived transcript path');
    const reported = path.join(root, 'projects', 's1', 'subagents', 'agent-a1.jsonl');
    assert.strictEqual(callHook(GUARD, root, { hook_event_name: 'SubagentStop', session_id: 's1', cwd: root, transcript_path: tp, agent_id: 'a1', agent_type: 'Plan', agent_transcript_path: reported }).status, 0);
    assert.ok((entry(reg, 'R', 'a1').stop ?? 0) > 0);
});

test('nested: a seat\'s own dispatch is capped like the main session\'s (AC14)', () =>
{
    const seatCall = (root: string) => agentPayload(root, { seat: 'evidence-gatherer', agent: 'seat1', agentType: 'issue-diagnoser-ci' });
    const two = project();
    runningFiles(regOf(two), ['alfred-code:issue-diagnoser-ci']);
    fs.renameSync(path.join(regOf(two).dir, 'AGENT-CAP-s1-R-run0'), path.join(regOf(two).dir, 'AGENT-CAP-s1-R-seat1'));
    assert.strictEqual(callHook(GUARD, two, seatCall(two), { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' }).status, 0);
    const [p] = pendings(regOf(two));
    assert.ok(p);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(regOf(two).dir, p), 'utf8')).parent, 'seat1');
    const one = project();
    runningFiles(regOf(one), ['alfred-code:issue-diagnoser-ci']);
    const r = callHook(GUARD, one, seatCall(one), { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '1' });
    assert.strictEqual(r.status, 'ask');
    assert.match(r.stderr, /\nDo this step yourself - the session is at its cap\./);
    assert.ok(!fs.existsSync(cap.deniedOf(regOf(one))), 'a seat\'s denial writes no .denied');
});

test('a resume through SendMessage is judged against the cap (AC17)', () =>
{
    const setup = () =>
    {
        const root = project();
        const reg = regOf(root);
        runningFiles(reg, ['Explore', 'Plan']);
        put(reg, 'R', 'old', { type: 'alfred-code:aspnet-verifier', at: Date.now() - MIN, parent: '', transcript: '', stop: Date.now() - 30 * 1000 });
        return { root, reg };
    };
    const send = (root: string, to: string, env: Env) => callHook(GUARD, root, { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_use_id: 'toolu_m', session_id: 's1', cwd: root, tool_input: { to, message: 'go on' } }, env);
    const full = setup();
    const r = send(full.root, 'old', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' });
    assert.strictEqual(r.status, 'ask');
    assert.match(r.stderr, /^2 of this session's agents are running and ALFRED_CODE_MAXIMUM_RUN_AGENTS is 2: /);
    const room = setup();
    assert.strictEqual(send(room.root, 'old', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' }).status, 0);
    const [p] = pendings(room.reg);
    assert.ok(p);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(room.reg.dir, p), 'utf8')).type, 'alfred-code:aspnet-verifier');
    const named = setup();
    const byName = send(named.root, 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' });
    assert.strictEqual(byName.status, 'ask', 'a name at the cap is refused (R087)');
    assert.match(byName.stderr, /the cap is full - wait for an agent to finish, then send it\./);
    assert.deepStrictEqual(pendings(named.reg), []);
    assert.deepStrictEqual(blockRows(named.root).map((r) => [r.detail?.branch, r.detail?.byName]), [['agent-cap', true]]);
    const running = setup();
    assert.strictEqual(send(running.root, 'run0', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' }).status, 0, 'a running agent passes untouched');
    assert.deepStrictEqual(pendings(running.reg), []);
});

test('a SendMessage by name one under, at and one over the cap, with no cap, or from a seat (R087)', () =>
{
    const send = (root: string, to: string, env: Env, extra: Payload = {}) => callHook(GUARD, root, { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_use_id: 'toolu_n', session_id: 's1', cwd: root, tool_input: { to, message: 'go on' }, ...extra }, env);
    const two = () => { const root = project(); runningFiles(regOf(root), ['Explore', 'Plan']); return root; };
    const under = two();
    assert.strictEqual(send(under, 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' }).status, 0, 'one under the cap passes');
    assert.deepStrictEqual(anyCapFile(under), [], 'no pending file, no .denied');
    assert.strictEqual(send(two(), 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' }).status, 'ask', 'at the cap is refused');
    const over = send(two(), 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '1' });
    assert.strictEqual(over.status, 'ask', 'one over the cap is refused');
    assert.match(over.stderr, /^2 of this session's agents are running and ALFRED_CODE_MAXIMUM_RUN_AGENTS is 1/);
    assert.strictEqual(send(two(), 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '0' }).status, 0, 'no cap passes');
    const seatRoot = two();
    const seat = send(seatRoot, 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' }, { agent_id: 'a0123456789abcdef' });
    assert.strictEqual(seat.status, 'ask', 'a seat at the cap is refused');
    assert.match(seat.stderr, /the cap is full - wait for an agent to finish, then send it\./);
    assert.deepStrictEqual(anyCapFile(seatRoot).filter((n) => n.endsWith('.denied')), [], 'a seat never writes .denied');
});

test('a held lock lets the dispatch through with one agent-cap-unjudged row (AC8)', () =>
{
    const root = project();
    const reg = regOf(root);
    fs.mkdirSync(reg.dir, { recursive: true });
    fs.writeFileSync(path.join(reg.dir, 'AGENT-CAP-s1.lock'), '');
    const r = callHook(GUARD, root, agentPayload(root));
    assert.strictEqual(r.status, 0);
    assert.deepStrictEqual(blockRows(root).map((row) => row.kind), ['agent-cap-unjudged']);
});

test('without agent-cap.mts beside them the hooks run unchanged (AC16)', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'bare-'));
    hooksWithout(HOOKS, ['agent-cap.mts'], dir);
    const CRASH = /Cannot find module|TypeError|ReferenceError|SyntaxError/;
    const root = project();
    const guard = path.join(dir, 'guard-unapproved-dispatch.js');
    const denied = callHook(guard, root, agentPayload(root, { seat: 'aspnet-implementer' }));
    assert.strictEqual(denied.status, 'ask');
    assert.match(denied.stderr, /without an approval gate/);
    const other = callHook(guard, root, agentPayload(root));
    assert.strictEqual(other.status, 0);
    assert.doesNotMatch(other.stderr, CRASH);
    const stop = callHook(path.join(dir, 'guard-stop-contract.js'), root, { hook_event_name: 'Stop', session_id: 's1', cwd: root, background_tasks: [], last_assistant_message: 'Done.' });
    assert.strictEqual(stop.status, 0, stop.stderr);
    assert.doesNotMatch(stop.stderr, CRASH);
    const answer = callHook(path.join(dir, 'communication-reminder.js'), root, { hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: root, prompt: 'hello' }, { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' });
    assert.strictEqual(answer.status, 0);
    assert.doesNotMatch(answer.stderr, CRASH);
});

// ---- the events, the Stop half and the start line (Task 4) ----
const STOP = path.join(HOOKS, 'guard-stop-contract.js');
const ANSWER = path.join(HOOKS, 'communication-reminder.js');
const stopEnv = (root: string, extra: Env = {}): Env => ({ ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...extra });
interface StopCallOptions { env?: Env; logEnv?: Env; [field: string]: unknown }
const stopCall = (root: string, { env = {}, logEnv, ...extra }: StopCallOptions = {}) => callHook(STOP, root,
    { hook_event_name: 'Stop', session_id: 's1', cwd: root, last_assistant_message: 'Done.', background_tasks: [], ...extra },
    { ...(logEnv || stopEnv(root)), ...env });
const inflight = (...ids: string[]) => ids.map((id) => ({ id, type: 'subagent', status: 'running', agent_type: 'Explore' }));
const deniedAt = (root: string, body = { at: Date.now(), running: 5, cap: 5 }) =>
{
    const reg = regOf(root);
    fs.mkdirSync(reg.dir, { recursive: true });
    fs.writeFileSync(cap.deniedOf(reg), JSON.stringify(body));
    return reg;
};
const kinds = (root: string, sid = 's1') => blockRows(root, sid).map((row) => row.kind || (row.detail && row.detail.branch));

test('the generated hooks block wires the guard on SubagentStart, SubagentStop and Task|Agent|SendMessage (AC12)', () =>
{
    const entries = (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'plugin-entries.json'), 'utf8')) as { entries: { hooks: Record<string, HookMatcher[]> }[] }).entries;
    const hooks = entries[0]?.hooks ?? {};
    const wired = (event: string) => (hooks[event] || []).filter((m) => m.hooks.some((h) => /guard-unapproved-dispatch\.js/.test([h.command, ...(h.args || [])].join(' '))));
    assert.deepStrictEqual(wired('PreToolUse').map((m) => m.matcher), ['Task|Agent|SendMessage']);
    assert.strictEqual(wired('SubagentStart').length, 1);
    assert.strictEqual(wired('SubagentStop').length, 1);
});

test('Stop reconciles by id: the agents not in flight and the main session\'s pendings go, one row (AC15)', () =>
{
    const root = project();
    const reg = regOf(root);
    put(reg, 'R', 'a1', { type: 'Explore', at: Date.now(), parent: '' });
    put(reg, 'R', 'a2', { type: 'Plan', at: Date.now(), parent: '' });
    put(reg, 'P', 'toolu_main', { type: 'Plan', at: Date.now(), parent: '' });
    put(reg, 'P', 'toolu_seat', { type: 'Plan', at: Date.now(), parent: 'a1' });
    assert.strictEqual(stopCall(root, { background_tasks: inflight('agent-a1') }).status, 0);
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-s1-P-toolu_seat', 'AGENT-CAP-s1-R-a1']);
    assert.deepStrictEqual(kinds(root), ['agent-cap-reconciled']);
});

test('Stop reconciles by recency when no id matches (AC15)', () =>
{
    const root = project();
    const reg = regOf(root);
    put(reg, 'R', 'old', { type: 'Explore', at: Date.now() - 3 * MIN, parent: '' });
    put(reg, 'R', 'new', { type: 'Plan', at: Date.now(), parent: '' });
    assert.strictEqual(stopCall(root, { background_tasks: inflight('zz') }).status, 0);
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-s1-R-new']);
    assert.deepStrictEqual(kinds(root), ['agent-cap-reconciled']);
});

test('Stop with no background_tasks deletes nothing and does not continue (AC15)', () =>
{
    const root = project();
    const reg = deniedAt(root);
    put(reg, 'R', 'a1', { type: 'Explore', at: Date.now(), parent: '' });
    assert.strictEqual(stopCall(root, { background_tasks: undefined }).status, 0);
    assert.ok(fs.existsSync(cap.deniedOf(reg)));
    assert.deepStrictEqual(names(reg), ['AGENT-CAP-s1-R-a1', 'AGENT-CAP-s1.denied']);
});

test('a denial with room again continues the turn once, and the next Stop passes (AC15)', () =>
{
    const root = project();
    const reg = deniedAt(root);
    put(reg, 'R', 'a1', { type: 'Explore', at: Date.now(), parent: '' });
    const logEnv = stopEnv(root);
    const first = stopCall(root, { background_tasks: inflight('a1'), logEnv });
    assert.strictEqual(first.status, 2, first.stderr);
    assert.match(first.stderr, /Since the user's last message the agent cap denied a dispatch, and 4 of the agents it counted have stopped - send that dispatch again now\./);
    assert.match(first.stderr, /If you answered a question of the user's since then: The last message of this turn holds that whole answer again/);
    assert.ok(!fs.existsSync(cap.deniedOf(reg)), '.denied goes before the exit');
    assert.deepStrictEqual(kinds(root), ['agent-cap-continue']);
    const second = stopCall(root, { background_tasks: inflight('a1'), stop_hook_active: true, logEnv });
    assert.strictEqual(second.status, 0, second.stderr);
});

// R088 (burn-down 2026-11-04): the denial may come from an earlier turn of the same prompt, so 'this turn' was wrong.
test('R088: the continuation says since the user\'s last message', () =>
{
    const root = project();
    const reg = deniedAt(root);
    put(reg, 'R', 'a1', { type: 'Explore', at: Date.now(), parent: '' });
    const r = stopCall(root, { background_tasks: inflight('a1'), logEnv: stopEnv(root) });
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, /since the user's last message/i);
    assert.doesNotMatch(r.stderr.split('\n')[0] ?? '', /this turn/); // the denial's scope; the next line is about the answer
});

test('still at the cap, a seat\'s Stop, the gates off: no continuation (AC15)', () =>
{
    const full = project();
    const reg = deniedAt(full);
    runningFiles(reg, ['Explore', 'Plan', 'Explore', 'Plan', 'Explore']);
    assert.strictEqual(stopCall(full, { background_tasks: inflight('run0', 'run1', 'run2', 'run3', 'run4') }).status, 0);
    assert.ok(fs.existsSync(cap.deniedOf(reg)));
    const seat = project();
    assert.strictEqual(stopCall(seat, { agent_id: 'seat1', background_tasks: [] }).status, 0);
    deniedAt(seat);
    assert.strictEqual(stopCall(seat, { agent_id: 'seat1', background_tasks: [] }).status, 0);
    assert.ok(fs.existsSync(cap.deniedOf(regOf(seat))));
    for (const env of [{ ALFRED_CODE_MAXIMUM_RUN_AGENTS: '0' }, { ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch:cap' }])
    {
        const root = project();
        const r = deniedAt(root);
        put(r, 'R', 'gone', { type: 'Explore', at: Date.now(), parent: '' });
        assert.strictEqual(stopCall(root, { background_tasks: [], env }).status, 0);
        assert.deepStrictEqual(names(r), ['AGENT-CAP-s1-R-gone', 'AGENT-CAP-s1.denied'], `${JSON.stringify(env)}: no reconcile, no continue`);
    }
    const answerOff = project();
    const r = deniedAt(answerOff);
    put(r, 'R', 'gone', { type: 'Explore', at: Date.now(), parent: '' });
    assert.strictEqual(stopCall(answerOff, { background_tasks: [], env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } }).status, 0);
    assert.deepStrictEqual(names(r), ['AGENT-CAP-s1.denied'], 'communication-reminder off: reconciled, not continued');
});

test('a Stop that owes the scoring its grade does not continue for the cap (AC15)', () =>
{
    const root = project();
    fs.mkdirSync(path.join(root, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\ndescription: x\n---\n');
    const tp = path.join(root, 'session.jsonl');
    const draft = path.join(root, '.alfred', 'state', 'sessions', 'scoring', 's1', 'x', 'ab12cd34.draft.md');
    fs.writeFileSync(tp, [
        { type: 'user', uuid: 'u1', message: { role: 'user', content: 'go' } },
        { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: draft, content: 'd' } }] } },
        { type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'Done.' }] } },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n');
    const reg = deniedAt(root);
    const logEnv = stopEnv(root, { ALFRED_CODE_SCORING: '1' });
    const held = stopCall(root, { transcript_path: tp, background_tasks: [], logEnv });
    assert.strictEqual(held.status, 2, held.stderr);
    assert.deepStrictEqual(kinds(root), ['scoring'], 'the scoring holds first');
    const again = stopCall(root, { transcript_path: tp, background_tasks: [], stop_hook_active: true, logEnv });
    assert.strictEqual(again.status, 0, again.stderr);
    assert.ok(fs.existsSync(cap.deniedOf(reg)), 'still owed: the cap does not continue');
});

test('a typed prompt clears .denied, a harness prompt keeps it, and that Stop does not continue (AC15)', () =>
{
    const root = project();
    const reg = deniedAt(root);
    const prompt = (text: string) => callHook(ANSWER, root, { hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: root, prompt: text });
    assert.strictEqual(prompt('<task-notification>\n<task-id>x</task-id>\n</task-notification>').status, 0);
    assert.ok(fs.existsSync(cap.deniedOf(reg)), 'a harness prompt is no user turn');
    assert.strictEqual(prompt('now do the docs').status, 0);
    assert.ok(!fs.existsSync(cap.deniedOf(reg)));
    assert.strictEqual(stopCall(root, { background_tasks: [] }).status, 0);
});

test('the start line: none at 5 or unset, the number at 3, no cap at 0 - both answer routes and a seat\'s start (AC18)', () =>
{
    const root = project();
    const routes = (env: Env) => [
        callHook(ANSWER, root, { hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: root, prompt: 'hello' }, env),
        callHook(ANSWER, root, { hook_event_name: 'SessionStart', source: 'compact', session_id: 's1', cwd: root }, env),
    ].map(contextOf);
    for (const env of [{}, { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '5' }]) for (const c of routes(env)) assert.doesNotMatch(c, /Agents at once/);
    for (const c of routes({ ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' })) assert.ok(c.includes('Agents at once: 3 (ALFRED_CODE_MAXIMUM_RUN_AGENTS)'), c);
    for (const c of routes({ ALFRED_CODE_MAXIMUM_RUN_AGENTS: '0' })) assert.ok(c.includes('Agents at once: no cap'), c);
    const start = (env: Env) => contextOf(callHook(GUARD, root, { hook_event_name: 'SubagentStart', session_id: 's1', cwd: root, transcript_path: path.join(root, 't.jsonl'), agent_id: 'a9', agent_type: 'Explore' }, env));
    assert.strictEqual(start({ ALFRED_CODE_MAXIMUM_RUN_AGENTS: '3' }), 'Agents at once: 3 (ALFRED_CODE_MAXIMUM_RUN_AGENTS)');
    assert.strictEqual(start({}), '');
});

// ---- the flows (Task 5): every fan-out site names the cap, none keeps the old 3 or says how to lift it (AC11) ----
test('the fan-out flows read ALFRED_CODE_MAXIMUM_RUN_AGENTS: no pinned 3, no lift wording (AC11)', () =>
{
    const STACK = path.join(import.meta.dirname, '..', 'stack');
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
    const texts = walk(STACK).filter((f) => /\.md$/.test(f)).map((f): [string, string] => [path.relative(STACK, f), fs.readFileSync(f, 'utf8')]);
    // case-blind since the 2026-10-30 audit: 'Up to 3 at once' (SKF-02 / SKC-01), '3-implementer' and SKC-07's dead six slipped past
    assert.deepStrictEqual(texts.filter(([, t]) => /up to 3 (?:implementers )?at once|capped at 3 implementers|3-implementer fan-out|at most six at a time/i.test(t)).map(([f]) => f), []);
    const rules = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'shared-rules.json'), 'utf8'));
    const reg = (rules.rules || rules)['fan-out-cap'];
    const sites = [reg.owner, ...reg.sites];
    assert.ok(sites.length >= 21, `every S5 site is pinned: ${sites.length}`);
    for (const site of sites)
    {
        const text = fs.readFileSync(path.join(import.meta.dirname, '..', site.file), 'utf8');
        assert.ok(text.includes(site.marker), `${site.file}: ${site.marker}`);
        assert.match(site.marker, /ALFRED_CODE_MAXIMUM_RUN_AGENTS|up to the cap|'Agents at once'/, site.file);
        assert.doesNotMatch(text, /\blifts?\b.{0,40}\bcap\b|\bcap\b.{0,40}\blift/i, `${site.file} says how to lift the cap`);
    }
});

test('a resume by agent id is judged after its stopped file is gone - past 2 minutes or a Stop reconcile (round 3 M1)', () =>
{
    const ID = 'a0123456789abcdef';
    const send = (root: string, to: string, env: Env) => callHook(GUARD, root, { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_use_id: 'toolu_r', session_id: 's1', cwd: root, tool_input: { to, message: 'go on' } }, env);
    const full = project();
    runningFiles(regOf(full), ['Explore', 'Plan']);
    const r = send(full, ID, { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' });
    assert.strictEqual(r.status, 'ask', 'an id-shaped `to` naming no counted agent is a resume');
    assert.match(r.stderr, /^2 of this session's agents are running and ALFRED_CODE_MAXIMUM_RUN_AGENTS is 2: /);
    const room = project();
    runningFiles(regOf(room), ['Explore']);
    assert.strictEqual(send(room, `agent-${ID}`, { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' }).status, 0);
    const [p] = pendings(regOf(room));
    assert.ok(p);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(regOf(room).dir, p), 'utf8')).type, 'agent');
    const named = project();
    runningFiles(regOf(named), ['Explore', 'Plan']);
    const late = send(named, 'researcher', { ALFRED_CODE_MAXIMUM_RUN_AGENTS: '2' });
    assert.strictEqual(late.status, 'ask', 'a name at the cap is refused (R087)');
    assert.match(late.stderr, /the cap is full - wait for an agent to finish, then send it\./);
});
