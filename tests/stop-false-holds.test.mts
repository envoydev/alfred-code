// Closes under auto-run that hand nothing to the run are not held, the ones that do stay held, and a held close is sent again whole. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOOK, TMP, live, project, q, reason, rowsOf, send, toolResult, toolUse, typedAgo, typedRow, type Project, type Row } from './auto-run-asks-fixture.mts';
import { autoStamp, marker, openRun, transcript as fixtureTranscript } from './auto-run-fixture.mts';

const WHOLE = 'Send your whole last answer again with this fixed: the user sees only the new message.';
const ADVICE = 'needs your OK: reply "<exact words>"';
const NOT_CLOSED = 'its run is not closed';
const WHY = 'So why does the export fail?';
const running = (command = 'npm test'): Row => ({ background_tasks: [{ id: 'b1', type: 'shell', status: 'running', command }] });
const IDLE: Row = { background_tasks: [] };

const EDIT: Row[] = [{ type: 'assistant', entrypoint: 'cli', message: { id: 'm-edit', role: 'assistant', content: [{ type: 'tool_use', id: 't-edit', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } }] } }, toolResult('t-edit')];
const READ: Row[] = [toolUse('t-read'), toolResult('t-read')];
const asked = (words: string, rows: Row[] = []): string => typedAgo([typedRow(words), ...rows]);

interface Stopped { status: number | null; stderr: string }
interface Run { p: Project; sid: string; r: Stopped }
let n = 0;
function stopIn(p: Project, sid: string, t: string, reply: string, extra: Row = {}, env: NodeJS.ProcessEnv = {}): Stopped
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply, ...extra }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root, ...env } });
}
// One Stop of a fresh project under a live auto-run stamp, the user present.
function stop(reply: string, o: { t?: string; open?: boolean; extra?: Row; env?: NodeJS.ProcessEnv } = {}): Run
{
    const sid = `sfh-${++n}`;
    const p = live(sid);
    if (o.open) openRun(p, sid);
    return { p, sid, r: stopIn(p, sid, o.t ?? asked('Run the import', READ), reply, o.extra, o.env) };
}
const passes = (x: Run): void => assert.strictEqual(x.r.status, 0, x.r.stderr);
function held(x: Run, has = ''): void
{
    assert.strictEqual(x.r.status, 2, x.r.stderr);
    assert.ok(x.r.stderr.includes(has), x.r.stderr);
}
const branches = (x: Run): unknown[] => rowsOf(x.p, x.sid).map((row) => (row as { detail?: { branch?: string } }).detail?.branch).filter(Boolean);
const kindsSeen = (x: Run): unknown[] => rowsOf(x.p, x.sid).map((row) => row.kind).filter(Boolean);
const stands = (x: Run): boolean => fs.existsSync(marker(x.p, x.sid));

const RATES = 'Done: the import is ready.\nLeft for you:\n- Rates: say \'load the new rates\' and I load them';

test('1 an act listed under Left for you is no question to the run', () => passes(stop(RATES)));
test('2 a parked act that needs the OK is no pending step of the run', () => passes(stop('Done: the import is ready.\nLeft for you:\n- Rates: needs your OK')));
test('3 a question above the list is still held', () => held(stop(`Shall I start the import?\n\n${RATES}`)));
test('3b a question below the list is still held', () => held(stop(`${RATES}\n\nShall I start the import?`)));
test('3c a question right under the list is still held', () => held(stop(`${RATES}\nShall I start the import?`)));

for (const [name, reply] of [['4', 'Sign in once in the browser, then tell me you are in.'], ['4b', 'Sign in once in the browser and let me know when you are in.']] as const)
{
    test(`${name} a wait on the user's own act, in a turn with no change, passes`, () => passes(stop(reply)));
}
test('4c a wait on the user\'s decision is still held', () => held(stop('The list is ready. Let me know when you want it loaded.')));
test('5 the same wait after an edit, in an open run, is held', () => held(stop('Sign in once in the browser, then tell me you are in.', { t: asked('Run the import', EDIT), open: true })));
test('5b the same wait after an edit is held', () => held(stop('Sign in once in the browser and let me know when you are in.', { t: asked('Run the import', EDIT) })));

test('6 a read-only answer to a typed question closes on an offer question with one probe row', () =>
{
    const x = stop('The path is wrong. Want the short fix?', { t: asked(WHY, READ) });
    passes(x);
    assert.deepStrictEqual(kindsSeen(x), ['discussion-close']);
});
test('6a an offer as the last line of that answer is held as an offer', () =>
{
    const x = stop('The date is read as text.\nShall I change the date format?', { t: asked(WHY, READ) });
    held(x);
    assert.ok(branches(x).includes('question-turn-offer'), JSON.stringify(branches(x)));
});
test('7 an offer after edits is held', () => held(stop('The export is fixed. Shall I start the import?', { t: asked('Fix the export', EDIT) })));

const RUNS = 'The import is done. The tests run; the push waits for your OK.';
test('8 a done close over live work of the run passes', () => passes(stop(RUNS, { extra: running() })));
test('9 the same close with nothing live is held', () =>
{
    const x = stop(RUNS, { extra: IDLE });
    held(x);
    assert.ok(branches(x).includes('done-close'), JSON.stringify(branches(x)));
});

const short = (left: string): string => `Progress: 3 of 5\nDone: the loader and the parser.\nLeft for you: ${left}`;
test('10 a close short of its steps that names what waits for the user ends the run', () =>
{
    const x = stop(short('steps 4 and 5 need the test account'), { open: true });
    passes(x);
    assert.strictEqual(stands(x), false, 'the marker is gone');
});
for (const [name, reply] of [['11', short('none')], ['12', 'Progress: 2 of 5\nResult: the loader.\nLeftovers: build, verify'],
    ['14', 'The close will read:\n```\nDone: the loader.\nLeft for you: none\n```'], ['14b', 'Here is the template.\n```\nDone: <what>\nLeft for you: <what>\n```']] as const)
{
    test(`${name} no close: the run stays open and the Stop is held`, () =>
    {
        const x = stop(reply, { open: true });
        held(x);
        assert.ok(stands(x), 'the marker stands');
    });
}
test('13 a close that is one fence is read', () =>
{
    const x = stop('The loader is in.\n```\nDone: the loader.\nLeft for you: none\n```', { open: true });
    passes(x);
    assert.strictEqual(stands(x), false, 'the marker is gone');
});
test('13b the three fields in the only fence of a solve-task close count', () =>
{
    const p = project();
    const sid = `sfh-${++n}`;
    autoStamp(p, sid);
    const t = fixtureTranscript(TMP, [{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }]);
    const r = stopIn(p, sid, t, 'The work is done and verified.\n```\nResult: the loader - src/a.ts\nProgress: 3 of 3 steps\nLeftovers: none\n```', IDLE);
    assert.strictEqual(r.status, 0, r.stderr);
});

test('15 an answer to a typed question leaves the open run unheld', () =>
{
    const x = stop('The date is read as text.', { t: asked(WHY, READ), open: true });
    passes(x);
    assert.ok(stands(x), 'the marker stands');
});
const WORK: Array<[string, string, boolean]> = [
    ['15b an answer alone', 'It fails because the date column is empty.', false],
    ['15c an answer with a next step', 'It fails because the date column is empty. Next step: fix the reader.', true],
    ['15d an answer with a stage that starts next', 'It fails because the date column is empty. Stage 3 starts next.', true],
    ['15e the words of the answer, no announcement', 'It fails because the next step reads an empty column.', false],
];
for (const [name, reply, owed] of WORK)
{
    test(`${name}: ${owed ? 'held' : 'not held'} under an open run`, () =>
    {
        const x = stop(reply, { t: asked(WHY, READ), open: true });
        if (owed) held(x);
        else passes(x);
        assert.ok(stands(x), 'the marker stands');
    });
}
test('15a the same answer ending on an offer is held as an offer', () =>
{
    const x = stop('The date is read as text. Shall I change the date format?', { t: asked(WHY, READ), open: true });
    held(x, 'you answered a question');
    assert.ok(stands(x), 'the marker stands');
});

const INTERRUPT: Row = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } };
const SKIPPED: Row = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't-read', is_error: true, content: '[Tool call skipped: your task was stopped before this call ran]' }] } };
for (const [name, row] of [['16', INTERRUPT], ['16a', SKIPPED]] as const)
{
    test(`${name} a stopped turn is not sent back to the run`, () =>
    {
        const x = stop('I stopped where I was.', { t: asked('Run the import', [toolUse('t-read'), row]), open: true });
        passes(x);
        assert.ok(kindsSeen(x).includes('auto-interrupted'), JSON.stringify(kindsSeen(x)));
        assert.ok(stands(x), 'the marker stands');
    });
}
test('16b a later typed message ends the stop', () => held(stop('I stopped where I was.', { t: asked('Run the import', [toolUse('t-read'), SKIPPED, typedRow('go on')]), open: true }), NOT_CLOSED));

// A cycle that released a draft the scoring owes a grade for, under an open run.
function owed(extra: Row): Run
{
    const sid = `sfh-${++n}`;
    const p = project();
    autoStamp(p, sid, `at: ${new Date().toISOString()}\n`);
    openRun(p, sid);
    fs.mkdirSync(path.join(p.root, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\ndescription: x\n---\n');
    const draft = path.join(p.root, '.alfred', 'state', 'sessions', 'scoring', sid, 'x', 'ab12cd34.draft.md');
    const t = fixtureTranscript(TMP, [{ type: 'assistant', message: { id: `w-${sid}`, content: [{ type: 'tool_use', id: `t-${sid}`, name: 'Write', input: { file_path: draft, content: 'd' } }] } }]);
    return { p, sid, r: stopIn(p, sid, t, 'Stage 2 of 4 is done; stage 3 starts next.', extra, { ALFRED_CODE_SCORING: '1' }) };
}
test('17 an owed grade waits while work of the run is live', () => passes(owed(running())));
test('18 an owed grade with nothing live is held', () => held(owed(IDLE), 'owes a grade'));

for (const command of ['npm --prefix packages/server run lint', 'cd packages/server && npm run lint', 'git -C packages/server log', 'node .claude/hooks/plan-status.js start --task 2'])
{
    test(`19 a background ${command} is work that ends`, () => passes(stop('Stage 2 of 4 is done; stage 3 starts next.', { open: true, extra: running(command) })));
}
for (const command of ['npm run serve', 'npm --prefix packages/server run dev'])
{
    test(`20 a background ${command} is a server`, () => held(stop('Stage 2 of 4 is done; stage 3 starts next.', { open: true, extra: running(command) }), NOT_CLOSED));
}

const MAY_I = 'The report folder sits outside the project. May I read it? If yes, type go.';
const okText = (text: string): void =>
{
    assert.ok(text.includes('OK'), text);
    assert.doesNotMatch(text, /your word|user's word/);
};
for (const [name, reply, o] of [['prose', MAY_I, {}], ['done', 'Step 3 is done. The next step is the docs pass.', {}], ['auto-continue', 'Stage 2 of 4 is done.', { open: true }]] as const)
{
    test(`21, 22 the ${name} hold asks for the whole answer again, in the words of an OK`, () =>
    {
        const x = stop(reply, o);
        held(x, WHOLE);
        assert.ok(x.r.stderr.includes(ADVICE), x.r.stderr);
        okText(x.r.stderr);
    });
}
test('21 the fields hold asks for the whole answer again', () =>
{
    const p = project();
    const sid = `sfh-${++n}`;
    autoStamp(p, sid);
    const t = fixtureTranscript(TMP, [{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }]);
    const r = stopIn(p, sid, t, 'The work is done and verified.', IDLE);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes(WHOLE), r.stderr);
});
test('22 the covered and the parked commit ask speak of the OK', () =>
{
    const ask = q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first']);
    for (const words of ['commit it', 'Run the import'])
    {
        const sid = `sfh-${++n}`;
        const r = send(live(sid), sid, [ask], asked(words));
        okText(reason(r));
    }
});
