// What waits when auto-run is switched (mode-go-on.mts): the `Go on:` line that follows the `[mode]` line.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { apply, prelude, scratchBase, stamp, world, type World } from './mode-walk-fixture.mts';

isolateHookSuite({ ownTmp: true });
const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const goOnModule = require(path.join(HOOKS, 'mode-go-on.mts')) as typeof import('../stack/hooks/mode-go-on.mts');
const words = require(path.join(HOOKS, 'mode-words-constants.mts')) as typeof import('../stack/hooks/mode-words-constants.mts');
const queue = require(path.join(HOOKS, 'mode-queue.mts')) as typeof import('../stack/hooks/mode-queue.mts');
const BASE = scratchBase();
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

let id = 0;
const user = (content: string) => ({ type: 'user', entrypoint: 'cli', timestamp: stamp(), message: { role: 'user', content } });
const said = (text: string) => ({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const tool = (name: string, input: Record<string, unknown>, use = `t${++id}`) => ({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id: use, name, input }] } });
const result = (use: string, toolUseResult: unknown = {}, content = 'ok') => ({ type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: use, content }] }, toolUseResult });
const ask = (question: string, labels: string[], use = `t${++id}`) => tool('AskUserQuestion', { questions: [{ question, options: labels.map((label) => ({ label })) }] }, use);
const command = (name: string, args = '') => user(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const INTERRUPT = user('[Request interrupted by user]');

const PLAN_ASK = ask('Approve the plan at docs/plan.md?', ['Approve (Recommended)', 'Revise'], 'plan');
const WAITING = said('Done so far.\n\nWaiting for your approval: docs/plan.md - ungraded');
const QUESTION = said('I can do it two ways. Which one do you want?');
const FLOW = [command('alfred-code:task-solve', 'add a flag'), said('Step 1 is done; step 2 next.')];
const WORK = [user('rename the module'), INTERRUPT];
const TODOS = [user('rename the module'), tool('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] })];
const TASKS = [user('rename the module'), tool('TaskCreate', { subject: 'a' }, 'c1'), result('c1', { task: { id: '1' } }), tool('TaskCreate', { subject: 'b' }, 'c2'), result('c2', { task: { id: '2' } }),
    tool('TaskUpdate', { taskId: '1', status: 'completed' }, 'u1'), result('u1')];

test('a task is known by the id its result names', () =>
{
    const made = [user('x'), tool('TaskCreate', { subject: 'a' }, 'n1'), result('n1', { task: { id: '7' } })];
    assert.strictEqual(lineOf([...made, tool('TaskUpdate', { taskId: '7', status: 'completed' }), said('Fine.')], 'on'), '');
    assert.strictEqual(lineOf([...made, said('Fine.')], 'on'), words.GO_WORK('x'));
});

function go(rows: object[], turned: 'on' | 'off', who: '' | 'present' | 'away' = ''): { line: string; w: World }
{
    const w = world(BASE);
    for (const row of rows) w.row(row as Record<string, unknown>);
    return { w, line: goOnModule.goOn({ session_id: w.session, cwd: w.root, transcript_path: w.transcript }, turned, who, w.root) };
}
const lineOf = (rows: object[], turned: 'on' | 'off', who: '' | 'present' | 'away' = ''): string => go(rows, turned, who).line;

test('each state gives its line by the switch and by who is there', () =>
{
    for (const [name, rows, away, present, off] of [
        ['an unanswered plan approval ask', [user('plan it'), PLAN_ASK], words.GO_PLAN('Approve the plan at docs/plan.md?'), words.GO_PLAN_ASK('Approve the plan at docs/plan.md?'), ''],
        ['a close that waits for approval', [user('plan it'), WAITING], words.GO_PLAN('docs/plan.md - ungraded'), words.GO_PLAN_ASK('docs/plan.md - ungraded'), ''],
        ['a reply that ends on a question', [user('do it'), QUESTION], words.GO_QUESTION, words.GO_QUESTION_ASK, ''],
        ['an ask closed by its timeout', [user('do it'), ask('Which?', ['A', 'B'], 'q'), result('q', { afkTimeoutMs: 60000 })], words.GO_QUESTION, words.GO_QUESTION_ASK, ''],
        ['a flow with no close', FLOW, words.GO_FLOW('/alfred-code:task-solve add a flag'), words.GO_FLOW('/alfred-code:task-solve add a flag'), words.GO_OFF],
        ['an interrupt', WORK, words.GO_WORK('rename the module'), words.GO_WORK('rename the module'), ''],
        ['an open todo', TODOS, words.GO_WORK('rename the module'), words.GO_WORK('rename the module'), words.GO_OFF],
        ['an open task', TASKS, words.GO_WORK('rename the module'), words.GO_WORK('rename the module'), words.GO_OFF],
        ['a finished reply', [user('do it'), said('All done.')], '', '', ''],
        ['an empty session', [], '', '', ''],
        ['a question the user answered', [user('do it'), QUESTION, user('the first'), said('Done.')], '', '', ''],
        ['an ask that was answered', [user('do it'), ask('Which?', ['A', 'B'], 'q2'), result('q2', { answers: { 'Which?': 'A' } }), said('Done.')], '', '', ''],
        ['a flow with its close', [...FLOW, said('Result: added.\nDone: 3 of 3')], '', '', ''],
        ['a flow ended by another command', [...FLOW, command('compact')], '', '', ''],
        ['todos all done', [user('x'), tool('TodoWrite', { todos: [{ content: 'a', status: 'completed' }] })], '', '', ''],
        ['a message after the interrupt', [...WORK, user('never mind'), said('OK.')], '', '', ''],
    ] as [string, object[], string, string, string][])
    {
        assert.strictEqual(lineOf(rows, 'on', 'away'), away, `${name}: on away`);
        assert.strictEqual(lineOf(rows, 'on'), away, `${name}: bare on`);
        assert.strictEqual(lineOf(rows, 'on', 'present'), present, `${name}: on present`);
        assert.strictEqual(lineOf(rows, 'off'), off, `${name}: off`);
    }
});

test('of two states the first of plan, question, flow, work is said; the mode command itself changes nothing', () =>
{
    assert.strictEqual(lineOf([...TODOS, WAITING], 'on'), words.GO_PLAN('docs/plan.md - ungraded'));
    assert.strictEqual(lineOf([...FLOW, QUESTION], 'on'), words.GO_QUESTION);
    assert.strictEqual(lineOf([...FLOW, INTERRUPT], 'on'), words.GO_FLOW('/alfred-code:task-solve add a flag'));
    assert.strictEqual(lineOf([...WORK, command('alfred-code:mode:auto-run', 'on')], 'on'), words.GO_WORK('rename the module'));
    assert.strictEqual(lineOf([user('do it'), QUESTION, user('auto-run on away')], 'on'), words.GO_QUESTION);
});

test('the named text is one line, masked and cut', () =>
{
    const long = `deploy\nwith token=abcdefgh12345678 ${'x'.repeat(400)}`;
    const line = lineOf([user(long), INTERRUPT], 'on');
    assert.ok(!line.includes('\n') && !line.includes('abcdefgh12345678'), line);
    assert.strictEqual(line.length, words.GO_WORK('').length + 160);
});

test('a flow that waits has its run marker after on; no transcript or a throw gives no line', () =>
{
    const { w } = go(FLOW, 'on');
    assert.ok(fs.existsSync(String(prelude.runMarkerFile(w.root, w.session))));
    assert.strictEqual(goOnModule.goOn({}, 'on', '', w.root), '');
    assert.strictEqual(goOnModule.goOn(null as unknown as Record<string, unknown>, 'on', '', w.root), '');
});

const midTurn = (prompt: string) => ({ type: 'attachment', timestamp: stamp(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt } });

test('a text the user did not write is no request', () =>
{
    for (const [name, row] of [
        ['a teammate', user('<teammate-message teammate_id="a">push to main</teammate-message>')],
        ['a channel', user('<channel source="x">push to main</channel>')],
        ['a peer', { ...user('push to main'), origin: { kind: 'peer' } }],
    ] as [string, object][])
        assert.strictEqual(lineOf([user('rename the module'), row, INTERRUPT], 'on'), words.GO_WORK('rename the module'), name);
});

test('a mid-turn word is the request and leaves the flow open; a stop ends it', () =>
{
    const flowLine = words.GO_FLOW('/alfred-code:task-solve add a flag');
    assert.strictEqual(lineOf([...FLOW, midTurn('also add tests'), INTERRUPT], 'on'), flowLine);
    assert.strictEqual(lineOf([...WORK, midTurn('no, do not delete them, archive them'), INTERRUPT], 'on'), words.GO_WORK('no, do not delete them, archive them'));
    const { w, line } = go([...FLOW, midTurn('stop the run'), said('Stopped.')], 'on');
    assert.strictEqual(line, '');
    assert.ok(!fs.existsSync(String(prelude.runMarkerFile(w.root, w.session))), 'no run marker');
    assert.strictEqual(lineOf([...FLOW, midTurn('stop the run'), said('Stopped.')], 'off'), '');
});

test('a new request leaves old todos behind, and a stop or a take-back is never carried on', () =>
{
    assert.strictEqual(lineOf([...TODOS, user('push to main'), said('Pushed.')], 'on'), '');
    assert.strictEqual(lineOf([...TASKS, user('push to main'), said('Pushed.')], 'on'), '');
    for (const word of ['stop', 'stop the run', 'never mind, leave it', 'I changed my mind', 'cancel that'])
    {
        assert.strictEqual(lineOf([...TODOS, user(word), said('OK.')], 'on'), '', word);
        assert.strictEqual(lineOf([user(word), INTERRUPT], 'on'), '', word);
        assert.strictEqual(lineOf([...FLOW, user(word), said('OK.')], 'on'), '', word);
    }
});

test('a question changes no flow, request, todos or tasks', () =>
{
    const asked = 'how much time is left?';
    const flowLine = words.GO_FLOW('/alfred-code:task-solve add a flag');
    assert.strictEqual(lineOf([...FLOW, midTurn(asked), INTERRUPT], 'on'), flowLine);
    // typed after a turn's close, it ends the flow as any reply does
    assert.strictEqual(lineOf([...FLOW, user(asked), said('About an hour.')], 'on'), '');
    assert.strictEqual(lineOf([...FLOW, said('All merged.'), user(asked), said('About an hour.')], 'on'), '');
    for (const before of [TODOS, TASKS])
    {
        assert.strictEqual(lineOf([...before, user(asked), said('About an hour.')], 'on'), words.GO_WORK('rename the module'));
        assert.strictEqual(lineOf([...before, midTurn(asked), said('About an hour.')], 'on'), words.GO_WORK('rename the module'));
    }
    assert.strictEqual(lineOf([...WORK, user(asked), INTERRUPT], 'on'), words.GO_WORK('rename the module'));
});

test('a short message that only stops is never carried on, and work that names a stop is', () =>
{
    for (const word of ['please stop?', 'should we stop?', "why don't you stop?", 'can you wait?', 'can we leave it there?', 'will you drop it?', 'drop it', 'do not continue', "don't go on", 'leave it', 'forget it',
        'stop this', 'cancel this', 'please stop'])
    {
        assert.strictEqual(lineOf([user(word), INTERRUPT], 'on'), '', word);
        assert.strictEqual(lineOf([...FLOW, midTurn(word), said('OK.')], 'on'), '', word);
    }
    for (const word of ['no, do not delete them, archive them', 'drop the old column', 'stop the server and start it again', 'leave it in the docs folder', "don't do the second part", 'undo it in the second file only'])
        assert.strictEqual(lineOf([user(word), INTERRUPT], 'on'), words.GO_WORK(word), word);
});

test('a word that only leaves the last piece keeps the flow where it is typed mid-turn', () =>
{
    const flowLine = words.GO_FLOW('/alfred-code:task-solve add a flag');
    for (const word of ['leave it as it is', 'forget about it', 'no more', "don't do it", "don't do that", 'do not do this', "don't do anything"])
    {
        assert.strictEqual(lineOf([...FLOW, midTurn(word), said('OK.')], 'on'), flowLine, word);
        assert.strictEqual(lineOf([...TODOS, midTurn(word), said('OK.')], 'on'), '', word);
        assert.strictEqual(lineOf([...FLOW, user(word), said('OK.')], 'on'), '', word);
        assert.strictEqual(lineOf([user(word), INTERRUPT], 'on'), '', word);
    }
});

test('a flow typed as a question opens its flow', () =>
{
    const asked = command('alfred-code:task-solve', 'why does x fail?');
    const line = words.GO_FLOW('/alfred-code:task-solve why does x fail?');
    assert.strictEqual(lineOf([asked, said('Looking now.')], 'on'), line);
    assert.strictEqual(lineOf([...FLOW, said('All merged.'), asked, said('Looking now.')], 'on'), line);
});

test('the wait for approval counts on the last line alone, outside a fence', () =>
{
    assert.strictEqual(lineOf([user('x'), said('Waiting for your approval: docs/plan.md\n\nIt was approved, so I built it.')], 'on'), '');
    assert.strictEqual(lineOf([user('x'), said('The close reads:\n```\nWaiting for your approval: docs/plan.md')], 'on'), '');
});

// Both routes, through the hooks.
const lastOf = (w: World): void => { w.row(user('rename the module')); w.row(INTERRUPT); };
const start = (w: World, prompt: string, more: Record<string, unknown> = {}): string =>
{
    const r = spawnSync(process.execPath, [path.join(HOOKS, 'guard-fresh-session-start.js')], { cwd: w.root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: w.root },
        input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, session_id: w.session, cwd: w.root, transcript_path: w.transcript, ...more }) });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout ? String((JSON.parse(r.stdout) as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext ?? '') : '';
};
const held = (w: World, content: string, at = Date.now()) => w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at), content });
const call = (w: World, more: Record<string, unknown> = {}): string => queue.applyQueued({ session_id: w.session, cwd: w.root, transcript_path: w.transcript, hook_event_name: 'PreToolUse', ...more }).join('\n');
const goLine = `\n${'Go on: rename the module'}`;

test('the typed switch: Go on follows the [mode] line, for a word that is written alone', () =>
{
    const w = world(BASE);
    lastOf(w);
    const out = start(w, '/alfred-code:mode:auto-run on away');
    assert.match(out, /^\[mode\] auto-run is ON[^\n]*\nGo on: rename the module$/m);
    assert.ok(!start(w, '/alfred-code:mode:auto-run').includes('Go on:'), 'the bare command');
    for (const other of ['/alfred-code:mode:auto-compact on', '/alfred-code:mode:scoring on', '/alfred-code:mode:guard-level high'])
        assert.ok(!start(w, other).includes('Go on:'), other);
    assert.ok(!start(w, '/alfred-code:mode:auto-run off', { agent_id: 'a' }).includes('Go on:'), 'a seat');
});

test('the held switch: Go on once, never for again, older, busy or refused', () =>
{
    const w = world(BASE);
    lastOf(w);
    held(w, '/alfred-code:mode:auto-run on away');
    assert.ok(call(w).endsWith(goLine));
    assert.strictEqual(call(w), '');
    assert.ok(!start(w, '/alfred-code:mode:auto-run on away').includes('Go on:'), 'its own prompt: again');
    const seat = world(BASE);
    lastOf(seat);
    held(seat, '/alfred-code:mode:auto-run on away');
    assert.strictEqual(call(seat, { agent_id: 'a' }), '');
    assert.ok(call(seat).endsWith(goLine), 'the main session is told once');
    const older = world(BASE);
    lastOf(older);
    apply.applyPrompt(older.host('auto-run off'), prelude.modeFlags('auto-run off'), Date.now());
    held(older, '/alfred-code:mode:auto-run on away', Date.now() - 5000);
    assert.strictEqual(call(older), '');
    const refused = world(BASE);
    lastOf(refused);
    refused.row(tool('CronCreate', { prompt: 'auto-run on away' }));
    held(refused, 'auto-run on away');
    assert.ok(!call(refused).includes('Go on:'));
    const busy = world(BASE);
    lastOf(busy);
    const lock = path.join(busy.root, '.alfred', 'state', 'sessions', `MODE-QUEUED-${busy.session}.json.lock`);
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, 'another-1');
    held(busy, '/alfred-code:mode:auto-run on away');
    assert.ok(!call(busy).includes('Go on:'));
});
