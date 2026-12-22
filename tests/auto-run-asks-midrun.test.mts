// A message the user types while the model works is a `queued_command` attachment, not a user row: the stop contract reads a human one as typed, for a
// stop, the newest prompt and the commit consent. It starts no new turn. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COMMIT_WHY, COVERED, HOOK, TMP, answers, assertParked, decision, kinds, live, project, q, reason, rowsOf, send, toolResult, toolUse, typedAgo, typedRow, type Project, type Row } from './auto-run-asks-fixture.mts';
import { marker, openRun, transcript as fixtureTranscript } from './auto-run-fixture.mts';

const HUMAN = { origin: { kind: 'human' } };
let row = 0;
const queued = (prompt: unknown, rest: Row = HUMAN): Row => ({ type: 'attachment', uuid: `queued-${++row}`, attachment: { type: 'queued_command', prompt, ...rest } });
const at = (ms: number): string => new Date(Date.now() + ms).toISOString();
const add = (t: string, rows: Row[], ms = 2000): void => fs.appendFileSync(t, rows.map((r) => JSON.stringify({ timestamp: at(ms), ...r }) + '\n').join(''));

const DESIGN = q('Which layout?', ['Flat (Recommended)', 'Nested']);
const COMMIT = q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first']);
const STOP = 'stop auto run';
// Attachments that carry no words of the user: another origin, none, a task notice, a harness text, a sidechain, a prompt of a wrong shape.
const notTyped = (words: string): [string, Row][] => [
    ['another origin', queued(words, { origin: { kind: 'task-notification' } })],
    ['no origin', queued(words, {})],
    ['a task notice', queued(`<task-notification>\n${words}\n</task-notification>`)],
    ['a sidechain row', { ...queued(words), isSidechain: true }],
];
const GARBAGE: [string, Row][] = [
    ['no prompt', queued(undefined)],
    ['a number for a prompt', queued(42)],
    ['blocks with no text', queued([{ type: 'image' }, null])],
    ['no attachment', { type: 'attachment', attachment: null }],
];

function answered(sid: string, rows: Row[]): void
{
    const p = live(sid);
    const t = typedAgo();
    add(t, rows);
    const r = send(p, sid, [DESIGN], t);
    assert.deepStrictEqual(answers(r), { 'Which layout?': 'Flat (Recommended)' }, `${sid}: ${r.stdout}`);
}

test('a stop typed mid-run after the stamp ends the answers', () =>
{
    for (const [i, prompt] of [STOP, [{ type: 'text', text: STOP }]].entries())
    {
        const sid = `mid-stop-${i}`;
        const p = live(sid);
        const t = typedAgo();
        add(t, [queued(prompt)]);
        const r = send(p, sid, [DESIGN], t);
        assert.strictEqual(answers(r), null, r.stdout);
        assert.strictEqual(kinds(p, sid, 'auto-ask-stopped').length, 1, r.stdout);
    }
});

test('the same words with no human origin, or as a task notice, are answered as before', () =>
{
    for (const [i, [name, r]] of notTyped(STOP).entries())
    {
        assert.ok(name);
        answered(`mid-not-${i}`, [r]);
    }
});

test('a stop typed mid-run before the stamp belongs to the earlier run', () =>
{
    const p = live('mid-old');
    const r = send(p, 'mid-old', [DESIGN], typedAgo([queued(STOP)]));
    assert.deepStrictEqual(answers(r), { 'Which layout?': 'Flat (Recommended)' }, r.stdout);
});

test('a commit word typed mid-run is the newest word', () =>
{
    const p = live('mid-commit');
    const t = typedAgo();
    add(t, [queued('commit it when you are done')]);
    const r = send(p, 'mid-commit', [COMMIT], t);
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.strictEqual(reason(r), COVERED);
});

test('a refusal typed mid-run takes back an earlier commit word', () =>
{
    const p = live('mid-refuse');
    const t = typedAgo([typedRow('commit it')]);
    add(t, [queued('do not commit')]);
    assertParked(p, 'mid-refuse', send(p, 'mid-refuse', [COMMIT], t), COMMIT_WHY);
});

test('an attachment that carries no words of the user leaves both verdicts as they are', () =>
{
    for (const [i, [name, r]] of [...GARBAGE, ...notTyped('do not commit')].entries())
    {
        answered(`mid-junk-${i}`, [r]);
        const sid = `mid-junk-c${i}`;
        const p = live(sid);
        const t = typedAgo([typedRow('commit it')]);
        add(t, [r]);
        assert.strictEqual(reason(send(p, sid, [COMMIT], t)), COVERED, name);
    }
});

test('a queued line that does not parse keeps the answer of before: no stop, and no consent', () =>
{
    const torn = '{"type":"attachment","attachment":{"type":"queued_command","prompt":"stop auto run\n';
    const p = live('mid-torn');
    const t = typedAgo();
    fs.appendFileSync(t, torn);
    assert.deepStrictEqual(answers(send(p, 'mid-torn', [DESIGN], t)), { 'Which layout?': 'Flat (Recommended)' });
    const c = live('mid-torn-c');
    const u = typedAgo([typedRow('commit it')]);
    fs.appendFileSync(u, torn);
    assertParked(c, 'mid-torn-c', send(c, 'mid-torn-c', [COMMIT], u), COMMIT_WHY);
});

const DONE_REPLY = 'Step 3 is done. The next step is the docs pass.';
function stop(p: Project, sid: string, t: string, reply: string, extra: Row = {}): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply, ...extra }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
}

test('a stop typed mid-run removes the run marker', () =>
{
    const p = live('mid-marker');
    openRun(p, 'mid-marker');
    const t = typedAgo();
    add(t, [queued(STOP)]);
    stop(p, 'mid-marker', t, DONE_REPLY);
    assert.strictEqual(fs.existsSync(marker(p, 'mid-marker')), false);
    assert.strictEqual(rowsOf(p, 'mid-marker').filter((x) => x.kind === 'auto-run-stopped').length, 1);
});

test('a message typed mid-run starts no new turn', () =>
{
    for (const make of [live, (): Project => project()])
    {
        const verdicts = [[], [queued('also update the docs')]].map((extra, i) =>
        {
            const sid = `mid-turn-${make === live ? 'auto' : 'plain'}-${i}`;
            const p = make(sid);
            const t = typedAgo([typedRow('run the tests'), toolUse('toolu_turn'), toolResult('toolu_turn'), ...extra]);
            const r = stop(p, sid, t, DONE_REPLY);
            return { status: r.status, stderr: r.stderr };
        });
        assert.strictEqual(verdicts[0]!.status, 2, verdicts[0]!.stderr);
        assert.deepStrictEqual(verdicts[1], verdicts[0]);
    }
});

test('a human message typed mid-run starts the away hold count again, a task notice does not', () =>
{
    const MAY_I = 'The report folder sits outside the project. May I read it? If yes, type go.';
    const p = live('mid-cap');
    const t = fixtureTranscript(TMP);
    const old = -15 * 60 * 1000;
    const statuses: (number | null)[] = [];
    const hold = (i: number): void =>
    {
        statuses.push(stop(p, 'mid-cap', t, MAY_I, i ? { stop_hook_active: true } : {}).status);
        add(t, [toolUse(`toolu_mid${i}`), toolResult(`toolu_mid${i}`)]);
    };
    for (let i = 0; i < 4; i += 1) hold(i);
    add(t, [queued('<task-notification>\ndone\n</task-notification>')], old);
    hold(4);
    add(t, [queued('now the tests')], old);
    hold(5);
    assert.deepStrictEqual(statuses, [2, 2, 2, 0, 0, 2]);
});
