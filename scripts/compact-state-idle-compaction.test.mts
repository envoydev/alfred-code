// compact-state suite, part 'idle-compaction' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { project, userRow, usageRow, boundary, startText, MIN, stamped, idleNotice, boundaryRow, engine, thresholdOf, settle, pointsOf, holdOf, reply, point, type Env, type Project } from './compact-state-fixture.mts';

const summaryRow = (atMs: number) => ({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued ...' }, timestamp: new Date(atMs).toISOString() });
const resumeAtOf = (p: Project, tp: string, env?: Env) => engine(p, tp, 'return S.buildStatus(payload, { entry: null }).resumeAt;', env);
// one compaction through the real hooks: PreCompact, then the boundary and its summary, then the compact start
function compaction(p: Project, rows: unknown[], { preTokens, env = {} }: { preTokens?: number, env?: Env } = {})
{
    const tp = path.join(p.root, 'transcripts', `${p.sid}.jsonl`);
    fs.mkdirSync(path.dirname(tp), { recursive: true });
    fs.writeFileSync(tp, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const before = { threshold: thresholdOf(p, tp, env), resumeAt: resumeAtOf(p, tp, env) };
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp }, env);
    const bAt = Date.now();
    fs.appendFileSync(tp, [boundaryRow(preTokens, bAt), summaryRow(bAt)].map((r) => JSON.stringify(r)).join('\n') + '\n');
    const start = startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env));
    return { tp, bAt, before, start, state: fs.readFileSync(p.state, 'utf8'),
        after: { threshold: thresholdOf(p, tp, env), resumeAt: resumeAtOf(p, tp, env) } };
}
test('idle compaction: an idle compaction leaves the threshold and resumeAt unchanged', () =>
{
    const p = project();
    const c = compaction(p, [stamped(userRow('go on'), 60 * MIN), reply(230000, 55 * MIN)], { preTokens: 232000 });
    assert.strictEqual(c.before.threshold, 400000);
    assert.match(c.state, /^trigger: auto \(idle\)$/m);
    assert.match(c.start, /compacted while idle/);
    assert.doesNotMatch(c.start, /AUTO-COMPACTED/);
    assert.ok(!fs.existsSync(holdOf(p, c.tp)), 'no compact hold: no fresh session is offered');
    assert.deepStrictEqual(c.after, c.before, 'the threshold and resumeAt are unchanged');
    const rows = pointsOf(p);
    assert.deepStrictEqual(rows.map((r) => [r.tokens, r.held]), [[230000, true], [232000, true]]);
    fs.appendFileSync(c.tp, JSON.stringify(idleNotice(c.bAt)) + '\n');
    settle(p, c.tp, c.bAt + 31000);
    assert.deepStrictEqual(pointsOf(p).filter((r) => r.session === p.sid), [], 'the notice drops both');
    assert.strictEqual(thresholdOf(p, c.tp), 400000);
});
test('idle compaction: a compaction after a prompt that follows a long break is still recorded', () =>
{
    const toolUse60 = stamped({ type: 'assistant', message: { id: 't1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'sleep 3600' } }],
        usage: { cache_read_input_tokens: 230000 } } }, 60 * MIN);
    const cases = {
        prompt: [reply(230000, 55 * MIN), stamped(userRow('next step please'), 1 * MIN)],
        notification: [reply(230000, 55 * MIN), stamped(userRow('<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>'), 1 * MIN)],
        'tool result': [toolUse60, stamped({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'done' }] } }, 1000)],
    };
    for (const [name, rows] of Object.entries(cases))
    {
        const p = project();
        const c = compaction(p, rows, { preTokens: 232000 });
        assert.match(c.start, /AUTO-COMPACTED/, name);
        assert.match(c.state, /^trigger: auto$/m, name);
        assert.ok(fs.existsSync(holdOf(p, c.tp)), `${name}: the fresh-session hold is armed`);
        assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.held]), [[230000, true], [232000, true]], `${name}: held after a 50-min gap`);
        assert.deepStrictEqual(c.after, c.before, `${name}: nothing lowered before the transcript is read`);
        settle(p, c.tp, c.bAt + 31000);
        assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.held, r.settled]), [[230000, undefined, true], [232000, undefined, true]], name);
        assert.strictEqual(thresholdOf(p, c.tp), 207000, `${name}: 90% of the lower point`);
        assert.strictEqual(resumeAtOf(p, c.tp), 207000, name);
    }
});
test('idle compaction: a local command or a ! line since the reply is no prompt', () =>
{
    const caveat = { type: 'user', isMeta: true, message: { role: 'user', content: '<local-command-caveat>The command below was run directly in Claude Code, not sent to you.</local-command-caveat>' } };
    const cases = {
        'local command': [reply(230000, 55 * MIN), stamped(caveat, 54 * MIN), stamped(userRow('<command-name>/reload-plugins</command-name>\n<command-message>reload-plugins</command-message>\n<command-args></command-args>'), 54 * MIN),
            stamped(userRow('<local-command-stdout>Reloaded 4 plugins</local-command-stdout>'), 54 * MIN)],
        '! line': [reply(230000, 55 * MIN), stamped(userRow('<bash-input> git status</bash-input>'), 54 * MIN), stamped(userRow('<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>'), 54 * MIN)],
    };
    for (const [name, rows] of Object.entries(cases))
    {
        const p = project();
        const c = compaction(p, rows, { preTokens: 232000 });
        assert.match(c.start, /compacted while idle/, name);
        assert.match(c.state, /^trigger: auto \(idle\)$/m, name);
        assert.ok(!fs.existsSync(holdOf(p, c.tp)), name);
        assert.deepStrictEqual(c.after, c.before, name);
    }
});
test('idle compaction: a compaction under the floor is not called idle', () =>
{
    const p = project();
    const c = compaction(p, [reply(150000, 55 * MIN)], { preTokens: 151000 });
    assert.match(c.start, /AUTO-COMPACTED/);
    assert.match(c.state, /^trigger: auto$/m);
    assert.deepStrictEqual(pointsOf(p).map((r) => r.held), [true, true], 'held by the gap alone');
    assert.deepStrictEqual(c.after, c.before);
    settle(p, c.tp, c.bAt + 31000);
    assert.strictEqual(thresholdOf(p, c.tp), 135000, 'counted once no notice came');
    for (const floor of ['120000', '50000'])   // 50000 is raised to 100,000
    {
        const q = project();
        const d = compaction(q, [reply(150000, 55 * MIN)], { preTokens: 151000, env: { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: floor } });
        assert.match(d.start, /compacted while idle/, floor);
        assert.match(d.state, /^trigger: auto \(idle\)$/m, floor);
    }
});
test('idle compaction: an idle compaction at the floor is held at PreCompact too', () =>
{
    // PreCompact counts the last reply's input side, 1-5k under the boundary's preTokens in real sessions
    const p = project();
    const c = compaction(p, [reply(198000, 55 * MIN)], { preTokens: 200000 });
    assert.match(c.state, /^trigger: auto$/m, "PreCompact's count is under the floor");
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.held]), [[198000, true], [200000, true]]);
    assert.deepStrictEqual(c.after, c.before);
    assert.match(c.start, /compacted while idle/);
});
test('idle compaction: a reply with no timestamp is never called idle, and is held for the settle pass (R133)', () =>
{
    const p = project();
    const c = compaction(p, [usageRow('a', { cache_read_input_tokens: 316849 })], { preTokens: 317321 });
    assert.match(c.start, /AUTO-COMPACTED/);
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.held]), [[316849, true], [317321, true]]);
    assert.deepStrictEqual(c.after, c.before, 'a held point moves nothing until it settles');
    settle(p, c.tp, c.bAt + 31000);
    assert.strictEqual(thresholdOf(p, c.tp), 285164, 'a plain boundary settles it and it counts');
});
test('idle compaction: a last reply with no time is held, and the settle pass decides it (R133)', () =>
{
    const untimed = () => { const r = reply(230000, 5 * MIN); delete r.timestamp; return r; };
    const p = project();
    const c = compaction(p, [stamped(userRow('go on'), 10 * MIN), untimed()], { preTokens: 232000 });
    assert.match(c.state, /^trigger: auto$/m, 'never called idle');
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.held]), [[230000, true], [232000, true]]);
    settle(p, c.tp, c.bAt + 31000);
    assert.deepStrictEqual(pointsOf(p).map((r) => [r.tokens, r.held, r.settled]), [[230000, undefined, true], [232000, undefined, true]]);
    const q = project();
    const d = compaction(q, [stamped(userRow('go on'), 10 * MIN), untimed()], { preTokens: 232000 });
    fs.appendFileSync(d.tp, JSON.stringify(idleNotice(d.bAt)) + '\n');
    settle(q, d.tp, d.bAt + 31000);
    assert.deepStrictEqual(pointsOf(q).filter((r) => r.session === q.sid), [], 'the idle notice drops both');
});
test('idle compaction: a transcript with no reply, or none on disk (R133)', () =>
{
    const p = project();
    // no reply names the model, so the session's saved model does (the SessionStart record)
    fs.mkdirSync(p.sessions, { recursive: true });
    fs.writeFileSync(path.join(p.sessions, 'models.json'), JSON.stringify({ [p.sid]: { model: 'claude-opus-5-5', at: new Date(Date.now() - 20 * MIN).toISOString() } }));
    const c = compaction(p, [stamped(userRow('go on'), 10 * MIN)], { preTokens: 232000 });
    assert.ok(pointsOf(p).length > 0 && pointsOf(p).every((r) => r.held === true), JSON.stringify(pointsOf(p)));
    settle(p, c.tp, c.bAt + 31000);
    assert.ok(pointsOf(p).every((r) => r.held === undefined), JSON.stringify(pointsOf(p)));
    const q = project();
    const r = q.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: path.join(q.root, 'transcripts', 'gone.jsonl') });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(pointsOf(q).every((x) => x.held !== true), JSON.stringify(pointsOf(q)));
});
// The compact start describes THIS compaction: a boundary row older than the start's own freshness window belongs to an
// earlier compaction, and its idle shape is no fact about this one (a later start, with the old boundary still last in the
// transcript, gave the IDLE note over 20 more turns).
test('idle compaction: the compact start reads a boundary of this compaction only (12c)', () =>
{
    const turns = (count: number, firstMsAgo: number) => Array.from({ length: count }, (_, i) =>
        [stamped(userRow(`step ${i}`), firstMsAgo - i * 2000), stamped(usageRow(`t${i}`, { cache_read_input_tokens: 50000 }), firstMsAgo - i * 2000 - 1000)]).flat();
    const startOf = (rows: unknown[]) =>
    {
        const p = project();
        const tp = p.transcript(rows);
        return p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }).stdout;
    };
    const idleShaped = (boundaryMsAgo: number) => [stamped(userRow('go on'), 130 * MIN), reply(230000, 125 * MIN),
        { ...boundaryRow(232000, Date.now() - boundaryMsAgo) }, summaryRow(Date.now() - boundaryMsAgo)];
    const old = startOf([...idleShaped(60 * MIN), ...turns(20, 59 * MIN)]);
    assert.doesNotMatch(old, /compacted while idle/, 'a 60-minute-old boundary is an earlier compaction');
    assert.match(startOf(idleShaped(1 * MIN)), /compacted while idle/, 'a boundary 1 minute old still gives the idle note');
    assert.match(startOf(idleShaped(4 * MIN)), /compacted while idle/, 'inside the window');
    assert.doesNotMatch(startOf(idleShaped(6 * MIN)), /compacted while idle/, 'one step over the window');
});
// The compact start records the point of ITS compaction only: the last boundary of a later start belongs to an earlier
// compaction, which recorded its own point (12c). Read as fresh it would be recorded again as a true point.
test('idle compaction: the compact start records no point for an earlier compaction\'s boundary (12c)', () =>
{
    const startRows = (boundaryMsAgo: number | null, replyMsAgo: number, preTokens: number) =>
    {
        const p = project();
        const at = boundaryMsAgo === null ? null : Date.now() - boundaryMsAgo;
        const boundary = at === null ? (({ timestamp, ...rest }) => rest)(boundaryRow(preTokens, Date.now())) : boundaryRow(preTokens, at);
        const tp = p.transcript([stamped(userRow('go on'), replyMsAgo + MIN), reply(preTokens - 2000, replyMsAgo), boundary, summaryRow(at ?? Date.now())]);
        p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp });
        return pointsOf(p);
    };
    assert.deepStrictEqual(startRows(60 * MIN, 125 * MIN, 232000), [], 'a 60-minute-old boundary adds no row');
    assert.deepStrictEqual(startRows(null, 125 * MIN, 232000), [], 'a boundary with no time adds no row');
    assert.deepStrictEqual(startRows(6 * MIN, 125 * MIN, 232000), [], 'one step over the window adds no row');
    const idle = startRows(1 * MIN, 125 * MIN, 232000);
    assert.deepStrictEqual(idle.map((r) => [r.tokens, r.held]), [[232000, true]], 'a fresh idle-shaped boundary is recorded held');
    const full = startRows(1 * MIN, 5 * MIN, 150000);
    assert.deepStrictEqual(full.map((r) => [r.tokens, Boolean(r.held)]), [[150000, false]], 'a fresh boundary after a recent reply is recorded as a true point');
});
