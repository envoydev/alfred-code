// A message the user types while the model works is a `queued_command` attachment, not a user row: the stop contract reads a human one as typed, for a
// stop, the newest prompt and the commit consent. It starts no new turn. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REVIEW_ROW, legacyBlock } from '../scripts/hook-test-env.mts';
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
    // a queued task notice of human origin is read for a refusal (fix pass 2): its own cases are below
    for (const [i, [name, r]] of [...GARBAGE, ...notTyped('do not commit').filter(([what]) => what !== 'a task notice')].entries())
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

// A stop typed since the run's marker ends the run, whatever was typed after it.
const MID = 'Stage 2 of 4 is done; stage 3 starts next.';
const work = [toolUse('toolu_stop'), toolResult('toolu_stop')];
function runAfter(sid: string, fill: (t: string, p: Project) => void): { status: number | null; ended: boolean; rows: number }
{
    const p = live(sid);
    openRun(p, sid);
    const t = typedAgo();
    fill(t, p);
    const r = stop(p, sid, t, MID);
    return { status: r.status, ended: !fs.existsSync(marker(p, sid)), rows: rowsOf(p, sid).filter((x) => x.kind === 'auto-run-stopped').length };
}
const ENDED = { status: 0, ended: true, rows: 1 };
const HELD = { status: 2, ended: false, rows: 0 };

test('a stop followed by a message typed mid-run still ends the run', () =>
{
    for (const [sid, first] of [['mid-end-typed', typedRow(STOP)], ['mid-end-queued', queued(STOP)]] as const)
        assert.deepStrictEqual(runAfter(sid, (t) => add(t, [first, ...work, queued('thanks')])), ENDED, sid);
});

test('a later typed go-ahead lifts the stop, and a later task does not (branch review M2)', () =>
{
    for (const [i, go] of ['go on', 'ok, continue', 'go ahead'].entries())
    {
        assert.deepStrictEqual(runAfter(`mid-lift-${i}`, (t) => add(t, [typedRow(STOP), typedRow(go), ...work])), HELD, go);
        answered(`mid-lift-ask-${i}`, [typedRow(STOP), typedRow(go)]);
    }
    assert.deepStrictEqual(runAfter('mid-lift-again', (t) => add(t, [typedRow(STOP), typedRow('go on'), typedRow(STOP), ...work])), ENDED);
    assert.deepStrictEqual(runAfter('mid-lift-task', (t) => add(t, [typedRow(STOP), typedRow('now fix the footer'), ...work])), ENDED);
});

test('a stop older than the run marker holds:an earlier run\'s stop, or a new run typed after it', () =>
{
    assert.deepStrictEqual(runAfter('mid-end-old', (t) => add(t, [typedRow(STOP), ...work], -60000)), HELD);
    assert.deepStrictEqual(runAfter('mid-end-new', (t, p) =>
    {
        const later = new Date(Date.now() + 4000);
        fs.utimesSync(marker(p, 'mid-end-new'), later, later);
        add(t, [typedRow(STOP)], 2000);
        add(t, [typedRow('<command-name>/task-solve</command-name>\n<command-args>next</command-args>'), ...work], 6000);
    }), HELD);
});

test('a hold\'s own feedback row is no stop', () =>
{
    assert.deepStrictEqual(runAfter('mid-end-feedback', (t) => add(t, [typedRow('Stop hook feedback:\nclose the report to end the run'), ...work])), HELD);
});

// G2 (branch review of the session fixes): a typed question answered mid-run is held once, as in 3.28.0, whatever the answer says.
const ANSWER = 'The date column was read as text, so the sort was wrong.';
const STANDS = 'Your answer to the user\'s question stands';

const AGAIN = 'The last message of this turn holds that whole answer again';

test('a typed question answered mid-run is held once, and the text asks for the answer again', () =>
{
    for (const [i, tail] of ['', ' I will continue with the import page.', ' Now task 3.', ' Tasks 3 to 7 remain.', ' The run goes on with task 3.'].entries())
    {
        const sid = `mid-question-${i}`;
        const p = live(sid);
        openRun(p, sid);
        const t = typedAgo();
        // stamped before the hold: a row from after it is new work, and the chain reopens
        add(t, [...work, typedRow('why did the date test fail before?'), toolUse('toolu_read', 'Read'), toolResult('toolu_read')], -5000);
        const first = stop(p, sid, t, ANSWER + tail);
        assert.strictEqual(first.status, 2, `${tail} ${first.stderr}`);
        assert.ok(first.stderr.includes(STANDS) && first.stderr.includes(AGAIN) && !first.stderr.includes('do not repeat it'), first.stderr);
        const second = stop(p, sid, t, ANSWER + tail, { stop_hook_active: true });
        assert.strictEqual(second.status, 0, second.stderr);
        assert.strictEqual(fs.existsSync(marker(p, sid)), true, 'the run stays open');
    }
});

test('a held close with no typed question names no answer', () =>
{
    const p = live('mid-noquestion');
    openRun(p, 'mid-noquestion');
    const r = stop(p, 'mid-noquestion', typedAgo(), MID);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(!r.stderr.includes(STANDS), r.stderr);
});

// The commit consent, judged by both hooks over the same rows.
const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
let repo = 0;
function commit(rows: Row[]): { status: number | null; stderr: string }
{
    const dir = fs.mkdtempSync(path.join(TMP, 'repo-'));
    const git = (...a: string[]): unknown => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
    git('add', '-A'); git('commit', '-qm', 'seed');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    repo += 1;
    const t = path.join(TMP, `gate-${repo}.jsonl`);
    fs.writeFileSync(t, `${REVIEW_ROW}\n`);
    add(t, rows);
    return legacyBlock(spawnSync(process.execPath, [GUARD], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `gate-${repo}`, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: dir, transcript_path: t }) }));
}
function both(sid: string, rows: Row[], consent: boolean): void
{
    const p = live(sid);
    const t = typedAgo();
    add(t, rows);
    const r = send(p, sid, [COMMIT], t);
    const gate = commit(rows);
    const why = `${sid}: ${JSON.stringify(rows)}`;
    if (consent) assert.strictEqual(reason(r), COVERED, why);
    else assertParked(p, sid, r, COMMIT_WHY);
    assert.strictEqual(gate.status, consent ? 0 : 2, `${why}\n${gate.stderr}`);
    if (!consent) assert.match(gate.stderr, /Blocked: git commit/, why);
}
const tagged = (name: string, args = ''): string => `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`;

test('a queued slash command\'s name is no commit consent, and ends an earlier one', () =>
{
    let i = 0;
    for (const name of ['explain-commit', 'commit-findings', 'alfred-code:commit-status'])
    {
        for (const prompt of [`/${name}`, tagged(name)])
        {
            both(`name-${i += 1}`, [typedRow('fix it'), queued(prompt)], false);
            both(`name-${i += 1}`, [typedRow('commit it'), queued(prompt)], false);
        }
    }
});

test('a queued slash command\'s arguments are the user\'s words, and a path is no command', () =>
{
    for (const [i, prompt] of ['/anything commit it', tagged('anything', 'commit it'), '/tmp/x is ready, commit it'].entries())
        both(`args-${i}`, [typedRow('fix it'), queued(prompt)], true);
});

test('a queued command keeps its whole text for the stop', () =>
{
    assert.deepStrictEqual(runAfter('mid-end-command', (t) => add(t, [queued(`/note ${STOP}`), ...work])), ENDED);
});

test('a peer\'s message and a system notification are no consent, typed or queued', () =>
{
    const texts = ['<cross-session-message from="peer">\ncommit it\n</cross-session-message>', '[SYSTEM NOTIFICATION - NOT USER INPUT]\ncommit it'];
    for (const [i, text] of texts.entries())
    {
        both(`peer-row-${i}`, [typedRow('fix it'), typedRow(text)], false);
        both(`peer-queued-${i}`, [typedRow('fix it'), queued(text)], false);
    }
});

// A row under a harness opener never consents. Its refusal is read only under the two openers a user's own message can carry,
// and only from a row of no origin or a `human` one; the older openers are passed over whole.
const REFUSING = ['<cross-session-message from="peer">', '[SYSTEM NOTIFICATION - NOT USER INPUT]'];
const OLDER = ['<task-notification>', '<local-command-stdout>', '<local-command-caveat>', '<agent-message from="peer">',
    'Another Claude session sent a message:', 'Here is a note offered by a side agent.'];
const OPENERS = [...OLDER, ...REFUSING];
const from = (kind: string, text: string): Row => ({ ...typedRow(text), origin: { kind } });

test('a refusal under a new harness opener ends an older commit word, typed or queued', () =>
{
    for (const [i, opener] of REFUSING.entries())
    {
        const text = `${opener}\ndo not commit`;
        both(`open-row-${i}`, [typedRow('commit it'), typedRow(text)], false);
        both(`open-human-${i}`, [typedRow('commit it'), from('human', text)], false);
        both(`open-queued-${i}`, [typedRow('commit it'), queued(text)], false);
        both(`open-other-${i}`, [typedRow('commit it'), from('task-notification', text)], true);
        both(`open-peer-${i}`, [typedRow('commit it'), from('peer', text)], true);
    }
});

test('a refusal under an older harness opener says nothing', () =>
{
    for (const [i, opener] of OLDER.entries())
    {
        const text = `${opener}\nnothing was committed, do not commit yet`;
        both(`older-row-${i}`, [typedRow('commit it'), typedRow(text)], true);
        both(`older-human-${i}`, [typedRow('commit it'), from('human', text)], true);
        both(`older-queued-${i}`, [typedRow('commit it'), queued(text)], true);
    }
});

test('a neutral harness text leaves the older commit word as it is', () =>
{
    for (const [i, opener] of OPENERS.entries())
    {
        both(`neutral-row-${i}`, [typedRow('commit it'), typedRow(`${opener}\nthe build finished`)], true);
        both(`neutral-queued-${i}`, [typedRow('commit it'), queued(`${opener}\nthe build finished`)], true);
    }
});

test('a refusal is read over a command\'s whole text, its name included', () =>
{
    for (const [i, form] of ['/never commit it', tagged('never', 'commit it')].entries())
    {
        both(`never-row-${i}`, [typedRow('commit it'), typedRow(form)], false);
        both(`never-queued-${i}`, [typedRow('commit it'), queued(form)], false);
    }
});

test('a command\'s name is the whole first word that opens with a slash, typed as a turn or queued', () =>
{
    for (const [i, name] of ['/explain-commit', '/commit', '/foo:commit now', '/commit.', '/commit,please', '/my.plugin:commit', '/repo/commit'].entries())
    {
        both(`word-row-${i}`, [typedRow('fix it'), typedRow(name)], false);
        both(`word-queued-${i}`, [typedRow('fix it'), queued(name)], false);
    }
    both('word-path-row', [typedRow('fix it'), typedRow('/tmp/x commit it')], true);
    both('word-path-queued', [typedRow('fix it'), queued('/tmp/x commit it')], true);
});

test('a marker time of 0 is no stop: the run is held', () =>
{
    assert.deepStrictEqual(runAfter('mid-end-zero', (t, p) =>
    {
        fs.utimesSync(marker(p, 'mid-end-zero'), new Date(0), new Date(0));
        add(t, [typedRow(STOP), ...work]);
    }), HELD);
});

test('the newer of a typed and a queued word wins', () =>
{
    both('newer-yes', [typedRow('do not commit'), queued('commit it')], true);
    both('newer-no', [typedRow('commit it'), queued('do not commit')], false);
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
