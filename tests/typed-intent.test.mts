// What the user typed is read as they wrote it: a stop, a question, and a wish to be asked. Under that wish an auto-run answers no ask and holds no
// question back. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { HOOK, TMP, answers, decision, live, q, rowsOf, send, typedRow, type Project, type Question, type Row } from './auto-run-asks-fixture.mts';
import { marker, openRun, runIn, scratchRepo, transcript as fixtureTranscript } from './auto-run-fixture.mts';
import { asksForQuestions, stopsRun } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { typedQuestion } from '../stack/hooks/guard-stop-contract-typed.mts';

const MINUTE = 60 * 1000;
const WISH = 'Plan the export and ask me questions';
const PLAIN = 'Plan the export';
const REPLY = 'Which format do you want, CSV or JSON?';
const ATTENDED = 'Re-emit the pending decision as ONE AskUserQuestion call';
const AUTO = 'Auto-run is on';
const NOT_CLOSED = 'its run is not closed';
const FORMAT = q('Which format?', ['CSV (Recommended)', 'JSON']);

test('stopsRun reads a polite stop and a stop of all the work', () =>
{
    for (const t of ['would you stop now, please?', 'could you pause for a minute', 'can you pause now', 'would you halt?', 'stop all agents', 'stop all the work', 'pause'])
        assert.strictEqual(stopsRun(t), true, t);
    for (const t of ['could you stop the watcher?', 'can you stop the export from failing?', 'do not stop', 'add a pause button'])
        assert.strictEqual(stopsRun(t), false, t);
});

test('typedQuestion reads a question behind a lead word, and nothing but questions', () =>
{
    for (const t of ['So why does the export fail?', 'But is the cache cleared?', 'Can we move the report to a folder?', 'Is that expected? Why did it change?'])
        assert.strictEqual(typedQuestion(t), true, t);
    for (const t of ['Well, can you fix the export?', 'ok could you add a test?', 'I read it. can you change it?', 'Fix the export. Does it need a flag? Add one.',
        'The report looks odd. Is that expected?', 'you said it runs, does it?', 'Fix the export, ok?'])
        assert.strictEqual(typedQuestion(t), false, t);
});

test('asksForQuestions reads the user\'s own wish to be asked', () =>
{
    for (const t of ['Rename the report, but ask me questions first', 'Plan the export and ask questions first', 'For the layout I want questions, not guesses', 'List the options and let me answer',
        '<command-message>task-solve</command-message>\n<command-name>/task-solve</command-name>\n<command-args>Plan the export, ask me questions first</command-args>'])
        assert.strictEqual(asksForQuestions(t), true, t);
    for (const t of ['never ask me questions', "don't ask questions", 'no need to ask me questions', 'without questions', 'build the ask-questions page', 'fix the "ask me questions" button',
        'the user can ask questions in the form', 'Run it.\n```\nask me questions\n```', '<command-message>task-solve ask me questions</command-message>\n<command-name>/task-solve</command-name>', '', undefined])
        assert.strictEqual(asksForQuestions(t), false, String(t));
});

// A transcript whose rows are `ago` old, `rows` appended after the fixture's own typed turns.
function typedAt(rows: Row[], ago = MINUTE): string
{
    const t = fixtureTranscript(TMP, rows);
    const at = new Date(Date.now() - ago).toISOString();
    fs.writeFileSync(t, fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => JSON.stringify({ ...(JSON.parse(l) as Row), timestamp: at })).join('\n') + '\n');
    return t;
}

const COMMAND: Row = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-message>task-solve</command-message>\n<command-name>/task-solve</command-name>\n<command-args>Plan the export, ask me questions first</command-args>' } };
const QUEUED: Row = { type: 'attachment', uuid: 'queued-wish', attachment: { type: 'queued_command', prompt: WISH, origin: { kind: 'human' } } };

function shown(sid: string, t: string): void
{
    const p = live(sid);
    const r = send(p, sid, [FORMAT], t);
    assert.strictEqual(r.stdout, '', r.stdout);
    assert.deepStrictEqual(rowsOf(p, sid).map((x) => x.kind), ['auto-ask-asked-for']);
}
function answered(sid: string, t: string): void
{
    const p = live(sid);
    assert.deepStrictEqual(answers(send(p, sid, [FORMAT], t)), { 'Which format?': 'CSV (Recommended)' });
}

test('an ask under the wish goes to the user', () => shown('wish-ask', typedAt([typedRow(WISH)])));
test('a later message without the wish ends it', () => answered('wish-go-on', typedAt([typedRow(WISH), typedRow('go on')])));
test('a request without the wish is answered', () => answered('plain-ask', typedAt([typedRow(PLAIN)])));
test('a negated wish is answered', () => answered('no-wish', typedAt([typedRow('Plan the export, no need to ask me questions')])));
test('with no transcript the ask is answered', () => answered('no-transcript', ''));

interface Stopped { status: number | null; stderr: string }
function stop(p: Project, sid: string, t: string, reply: string): Stopped
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
}
function run(sid: string, t: string, open: boolean, reply = REPLY): { p: Project; r: Stopped }
{
    const p = live(sid);
    if (open) openRun(p, sid);
    return { p, r: stop(p, sid, t, reply) };
}
function held(r: Stopped, has: string, not: string): void
{
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes(has), r.stderr);
    assert.ok(!r.stderr.includes(not), r.stderr);
}

test('a question under the wish is held with the attended text', () => held(run('s-wish', typedAt([typedRow(WISH)]), false).r, ATTENDED, AUTO));

for (const [name, sid, rows] of [['typed', 's-open', [typedRow(WISH)]], ['a typed command', 's-cmd', [COMMAND]]] as const)
{
    test(`under an open run, a question under the wish (${name}) is put to the user and the marker stands`, () =>
    {
        const { p, r } = run(sid, typedAt([...rows]), true);
        held(r, ATTENDED, NOT_CLOSED);
        assert.ok(fs.existsSync(marker(p, sid)), 'the marker stands');
    });
}

test('a wish queued while the model worked counts', () => held(run('s-queued', typedAt([typedRow(PLAIN), QUEUED]), false).r, ATTENDED, AUTO));
test('an older wish holds nothing back', () => held(run('s-older', typedAt([typedRow(WISH), typedRow('go on')]), false).r, AUTO, ATTENDED));
test('an older wish leaves the open run held', () => held(run('s-older-open', typedAt([typedRow(WISH), typedRow('go on')]), true).r, NOT_CLOSED, ATTENDED));
test('under the wish, a reply that asks nothing leaves the open run held', () => held(run('s-statement', typedAt([typedRow(WISH)]), true, 'The first step is done.').r, NOT_CLOSED, ATTENDED));
test('with no transcript a question is held with the auto text', () => held(run('s-none', '', false).r, AUTO, ATTENDED));

for (const open of [false, true])
{
    test(`under the wish, an away user's question waits for them (run ${open ? 'open' : 'closed'})`, () =>
    {
        const sid = `s-away-${open ? 'open' : 'closed'}`;
        const { p, r } = run(sid, typedAt([typedRow(WISH)], 40 * MINUTE), open);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.strictEqual(rowsOf(p, sid).filter((x) => (x as { mode?: string }).mode === 'unattended').length, 1, JSON.stringify(rowsOf(p, sid)));
    });
}

const KINDS: [string, Question][] = [
    ['commit', q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])],
    ['push', q('Done. Next?', ['Push to origin (Recommended)', 'Hold'])],
    ['spend', q('How do we compare the two?', ['Spend $5 on a second run (Recommended)', 'Read the first one'])],
    ['credential', q('The test key is old. Next?', ['Rotate the API key (Recommended)', 'Keep it'])],
];
for (const [kind, ask] of KINDS)
{
    test(`a ${kind} ask is the user's under the wish, and parked without it`, () =>
    {
        for (const [sid, words] of [[`k-${kind}-wish`, WISH], [`k-${kind}-plain`, PLAIN]] as const)
        {
            const p = live(sid);
            const r = send(p, sid, [ask], typedAt([typedRow(words)]));
            const seen = rowsOf(p, sid).map((x) => x.kind);
            assert.strictEqual(answers(r), null, r.stdout);
            assert.ok(!seen.includes('auto-answer'), JSON.stringify(seen));
            // shown: no verdict. The attended notes of an ask may still ride along.
            if (words === WISH) assert.strictEqual(decision(r), undefined, r.stdout);
            else assert.ok(seen.includes('auto-ask-parked'), JSON.stringify(seen));
        }
    });
}

test('the wish changes no commit or push verdict', () =>
{
    for (const command of ['git commit -am "change"', 'git push origin main'])
    {
        const got = [WISH, PLAIN].map((words, i) =>
        {
            const sid = `g-${i}-${command.split(' ')[1]}`;
            const p = live(sid);
            const cwd = scratchRepo();
            const r = runIn('guard-ungated-commit.js', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, session_id: sid, cwd, transcript_path: typedAt([typedRow(words)]) },
                { cwd, env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: cwd } });
            fs.rmSync(cwd, { recursive: true, force: true });
            return r.status;
        });
        assert.strictEqual(got[0], got[1], command);
    }
});

test('a question typed with a lead word is read with auto-run off too', () =>
{
    const p = live('s-off');
    fs.rmSync(p.gate);
    const r = stop(p, 's-off', typedAt([typedRow('So why does the export fail?')]), 'The path is wrong. Want the short fix?');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(rowsOf(p, 's-off').map((x) => x.kind), ['discussion-close']);
});
