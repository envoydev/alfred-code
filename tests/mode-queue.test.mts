// The held command (route B): a mode command typed during a turn is read from the transcript's queue rows and applied at
// the next tool call (mode-queue.mts), through the same locked writer as a typed switch.
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { isolateHookSuite, statusAccount } from '../scripts/hook-test-env.mts';
import { apply, AUTO_BEFORE, CHANGES, LEVELS, MANY, needsReader, play, prelude, promptOf, scratchBase, stamp, world, type Change, type Mode, type State, type World } from './mode-walk-fixture.mts';
import { OUTSIDE, envOf, fixture, gitDid, holds, passes, session, verdict, write, type Session } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });
const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const queue = require(path.join(HOOKS, 'mode-queue.mts')) as typeof import('../stack/hooks/mode-queue.mts');
const BASE = scratchBase();
const ALL: ('auto-run' | 'auto-compact' | 'scoring' | 'guard-level')[] = ['auto-run', 'auto-compact', 'scoring', 'guard-level'];
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

const CMD = (mode: string, word: string): string => `/alfred-code:mode:${mode} ${word}`;
const TAGGED = (mode: string, word: string): string => `<command-message>alfred-code:mode:${mode}</command-message>\n<command-name>/alfred-code:mode:${mode}</command-name>\n<command-args>${word}</command-args>`;
const enqueue = (w: World, content?: string, at = Date.now()) => w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at), sessionId: w.session, ...(content === undefined ? {} : { content }) });
const dequeue = (w: World) => w.row({ type: 'queue-operation', operation: 'dequeue', timestamp: stamp(), sessionId: w.session });
const remove = (w: World, content: string, reason?: string) => w.row({ type: 'queue-operation', operation: 'remove', timestamp: stamp(), sessionId: w.session, content, ...(reason ? { reason } : {}) });
const popAll = (w: World) => w.row({ type: 'queue-operation', operation: 'popAll', timestamp: stamp(), sessionId: w.session });
const userRow = (w: World, content: string) => w.row({ type: 'user', timestamp: stamp(), message: { role: 'user', content } });
const filler = (w: World, size: number) => w.row({ type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'f', content: 'x'.repeat(size) }] } });
// The scoring can be switched only where its skill is installed.
function ready(base: string, mode: Mode = 'auto-run', before?: State): World
{
    const w = world(base, mode, before);
    fs.mkdirSync(path.join(w.root, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
    fs.writeFileSync(path.join(w.root, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
    return w;
}
// A session under way: enough has been read that the reader has stored its place.
const underWay = (w: World): void => { filler(w, 100 * 1024); assert.deepStrictEqual(call(w), []); };
const payloadOf = (w: World, more: Record<string, unknown> = {}) => ({ session_id: w.session, cwd: w.root, transcript_path: w.transcript, hook_event_name: 'PreToolUse', tool_name: 'Bash', ...more });
const call = (w: World, more: Record<string, unknown> = {}, only?: ('auto-run' | 'scoring' | 'guard-level' | 'auto-compact')[]): string[] => queue.applyQueued(payloadOf(w, more), process.env, only);
const queueFile = (w: World): string => path.join(w.root, '.alfred', 'state', 'sessions', `MODE-QUEUED-${w.session}.json`);
const mtime = (file: string): number => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const settings = (w: World): string => path.join(w.root, '.claude', 'settings.local.json');
const ledgerKinds = (w: World): string[] =>
{
    try
    {
        const dir = path.join(w.root, '.alfred', 'statistics', 'hook-blocks');
        return fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => String((JSON.parse(l) as { kind?: string }).kind)));
    }
    catch { return []; }
};

test('a held command is applied at the next call, its line said once', () =>
{
    for (const [text, state] of [[CMD('auto-run', 'off'), 'off'], [TAGGED('auto-run', 'off'), 'off'], ['auto-run on away', 'away']] as [string, State][])
    {
        const w = world(BASE, 'auto-run', state === 'off' ? 'away' : 'off');
        enqueue(w, text);
        const lines = call(w);
        assert.strictEqual(lines.length, 1, text);
        assert.match(lines[0]!, /^\[mode\] auto-run is (?:ON while you are away|OFF)/, text);
        assert.strictEqual(w.state('auto-run'), state, text);
        const [file, record] = [mtime(settings(w)), mtime(queueFile(w))];
        assert.deepStrictEqual(call(w), [], text);
        assert.deepStrictEqual([mtime(settings(w)), mtime(queueFile(w))], [file, record], `a second call writes nothing: ${text}`);
    }
});

test('the row is found behind a 300 KB result; on a first read a row older than 256 KB is not', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    underWay(w);
    enqueue(w, CMD('auto-run', 'off'));
    filler(w, 300 * 1024);
    assert.strictEqual(call(w).length, 1);
    assert.strictEqual(w.state('auto-run'), 'off');
    const first = world(BASE, 'auto-run', 'away');
    enqueue(first, CMD('auto-run', 'off'));
    filler(first, 300 * 1024);
    assert.deepStrictEqual(call(first), []);
    assert.strictEqual(first.state('auto-run'), 'away');
});

test('past 8 MB of new bytes the read is cut, ledgered, and finished at the next call', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    underWay(w);
    for (let i = 0; i < 8; i++) filler(w, 1024 * 1024);
    filler(w, 512 * 1024);
    enqueue(w, CMD('auto-run', 'off'));
    filler(w, 100 * 1024);
    assert.deepStrictEqual(call(w), []);
    assert.ok(ledgerKinds(w).includes('mode-queue-behind'));
    assert.strictEqual(call(w).length, 1);
    assert.strictEqual(w.state('auto-run'), 'off');
});

test('a word taken back is not applied', () =>
{
    const off = CMD('auto-run', 'off');
    for (const [name, rows, applied] of [
        ['removed with no delivery reason', (w: World) => { enqueue(w, off); remove(w, off); }, false],
        ['popAll', (w: World) => { enqueue(w, off); popAll(w); }, false],
        ['another text removed', (w: World) => { enqueue(w, off); remove(w, 'hello'); }, true],
        ['a notice queued before it, then a dequeue', (w: World) => { enqueue(w, '<task-notification>x</task-notification>'); enqueue(w, off); dequeue(w); }, true],
        ['the notice queued after it', (w: World) => { enqueue(w, off); enqueue(w, '<task-notification>x</task-notification>'); dequeue(w); }, true],
        ['a textless row in place of the notice', (w: World) => { enqueue(w); enqueue(w, off); dequeue(w); }, true],
        ['delivered: a typed row after it', (w: World) => { enqueue(w, off); userRow(w, off); }, false],
        ['delivered: the tagged spelling after it', (w: World) => { enqueue(w, off); userRow(w, TAGGED('auto-run', 'off')); }, false],
        ['content empty', (w: World) => { enqueue(w, ''); }, false],
        ['a harness message', (w: World) => { enqueue(w, `<task-notification>${off}</task-notification>`); }, false],
        ['longer text with the command in it', (w: World) => { enqueue(w, `please run ${off} when you can`); }, false],
        ['words after the command', (w: World) => { enqueue(w, `${off} after the build`); }, false],
        ['operation other than enqueue', (w: World) => { w.row({ type: 'queue-operation', operation: 'cancel', timestamp: stamp(), content: off }); }, false],
        ['the text in a tool result', (w: World) => { w.row({ type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: off }] } }); }, false],
        ['the text in a user row', (w: World) => { userRow(w, off); }, false],
    ] as [string, (w: World) => void, boolean][])
    {
        const w = world(BASE, 'auto-run', 'away');
        rows(w);
        assert.strictEqual(call(w).length, applied ? 1 : 0, name);
        assert.strictEqual(w.state('auto-run'), applied ? 'off' : 'away', name);
    }
});

test('a delivered remove: dropped on the first read with no record, read as any row where one stands', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, 'auto-run off', Date.now() - 1000);
    remove(w, 'auto-run off', 'absorbed_mid_turn');
    const before = mtime(settings(w));
    assert.deepStrictEqual(call(w), []);
    assert.deepStrictEqual([mtime(settings(w)), w.state('auto-run')], [before, 'away']);
    const two = world(BASE, 'auto-run', 'away');
    underWay(two);
    apply.applyPrompt(two.host('auto-run off'), prelude.modeFlags('auto-run off'), Date.now());
    enqueue(two, 'auto-run off');
    remove(two, 'auto-run off', 'absorbed_mid_turn');
    assert.deepStrictEqual(call(two), []);
    assert.strictEqual(two.state('auto-run'), 'off');
});

test('a half-written last line is read at the next call', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    const row = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), content: CMD('auto-run', 'off') });
    fs.appendFileSync(w.transcript, row.slice(0, 40));
    assert.deepStrictEqual(call(w), []);
    fs.appendFileSync(w.transcript, `${row.slice(40)}\n`);
    assert.strictEqual(call(w).length, 1);
});

test('an empty content is ledgered once', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, '');
    call(w);
    call(w);
    assert.strictEqual(ledgerKinds(w).filter((k) => k === 'mode-queue-no-text').length, 1);
});

const scheduledLine = /\[mode\] auto-run .*(?:schedul|typed)/i;
test('an opener that a schedule holds is refused with its line, said once; a closer is applied', () =>
{
    const cron = (w: World, prompt: string) => w.row({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'c', name: 'CronCreate', input: { cron: '* * * * *', prompt } }] } });
    const fire = (w: World, prompt: string) => w.row({ type: 'system', subtype: 'scheduled_task_fire', timestamp: stamp(), prompt, taskId: 't', cron: '* * * * *' });
    for (const [name, seed] of [['CronCreate input', cron], ['its fire row', fire]] as [string, typeof cron][])
    {
        const w = world(BASE);
        seed(w, 'auto-run on away');
        enqueue(w, 'auto-run on away');
        const lines = call(w);
        assert.strictEqual(lines.length, 1, name);
        assert.match(lines[0]!, scheduledLine, name);
        assert.strictEqual(w.state('auto-run'), 'off', name);
        assert.deepStrictEqual(call(w), [], name);
        const off = world(BASE, 'auto-run', 'away');
        seed(off, 'auto-run off');
        enqueue(off, 'auto-run off');
        assert.strictEqual(call(off).length, 1, name);
        assert.strictEqual(off.state('auto-run'), 'off', name);
    }
});

test('a seat applies with no line, and the main session is told at its next call; its own transcript is never read', () =>
{
    const w = world(BASE);
    enqueue(w, CMD('auto-run', 'on away'));
    assert.deepStrictEqual(call(w, { agent_id: 'a1', agent_type: 'general-purpose' }), []);
    assert.strictEqual(w.state('auto-run'), 'away');
    assert.deepStrictEqual(call(w), ['[mode] auto-run is ON (away)']);
    assert.deepStrictEqual(call(w), []);
    const other = world(BASE);
    const seat = path.join(other.root, 'seat.jsonl');
    fs.writeFileSync(seat, `${JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), content: CMD('auto-run', 'on away') })}\n`);
    assert.deepStrictEqual(call(other, { agent_id: 'a1' }), []);
    assert.strictEqual(other.state('auto-run'), 'off');
});

test('the held command\'s own prompt says the state, never that it was typed before', () =>
{
    const w = world(BASE);
    enqueue(w, CMD('auto-run', 'on away'));
    assert.strictEqual(call(w).length, 1);
    const before = mtime(settings(w));
    dequeue(w);
    const got = apply.applyPrompt(w.host(CMD('auto-run', 'on away')), prelude.modeFlags(CMD('auto-run', 'on away')), Date.now());
    assert.deepStrictEqual([got.line, mtime(settings(w))], ['[mode] auto-run is ON (away)', before]);
});

test('each prompt hook says its own modes alone, once each', () =>
{
    const w = ready(BASE, 'auto-run', 'away');
    w.set({ ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away', ALFRED_CODE_SCORING: '1' });
    enqueue(w, CMD('auto-run', 'off'));
    enqueue(w, CMD('scoring', 'off'));
    const start = call(w, { hook_event_name: 'UserPromptSubmit' }, ['auto-run', 'auto-compact']);
    const reminder = call(w, { hook_event_name: 'UserPromptSubmit' }, ['scoring', 'guard-level']);
    assert.strictEqual(start.length, 1);
    assert.match(start[0]!, /auto-run is OFF/);
    assert.strictEqual(reminder.length, 1);
    assert.match(reminder[0]!, /scoring is OFF/);
    assert.deepStrictEqual(call(w), []);
});

test('a switched part, a missing transcript or session, and a Cursor payload read nothing', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, CMD('auto-run', 'off'));
    assert.deepStrictEqual(queue.applyQueued(payloadOf(w), { ...process.env, ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:mode-queue' }), []);
    for (const more of [{ transcript_path: undefined }, { transcript_path: path.join(w.root, 'none') }, { session_id: undefined }, { cursor_version: '2.0' }, { hook_event_name: 'preToolUse' }])
        assert.deepStrictEqual(call(w, more), [], JSON.stringify(more));
    assert.deepStrictEqual([w.state('auto-run'), fs.existsSync(queueFile(w))], ['away', false]);
    assert.deepStrictEqual(queue.applyQueued(null as unknown as Record<string, unknown>), []);
});

test('a kill between the two writes leaves the next call in the same state', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, CMD('auto-run', 'off'));
    call(w);
    fs.rmSync(queueFile(w));
    assert.strictEqual(call(w).length, 1);
    assert.strictEqual(w.state('auto-run'), 'off');
});

test('a word that turns off, typed last, never loses to an earlier held word', () =>
{
    for (const [mode, before, open, shut, end] of [['auto-run', 'off', 'on away', 'off', 'off'], ['scoring', 'off', 'on', 'off', 'off'], ['guard-level', 'medium', 'low', 'high', 'high']] as [Mode, State, string, string, State][])
    {
        const w = ready(BASE, mode, before);
        enqueue(w, CMD(mode, open), Date.now() - 500);
        enqueue(w, CMD(mode, shut));
        call(w);
        assert.strictEqual(w.state(mode), end, `${mode}: held ${open} then held ${shut}`);
    }
});

// A line with a held word or another session's write: `held` leaves its row, `run` is the turn's end running what waits
// (the dequeue, the prompt hook with the reader first, the typed row), `other` writes the mode file.
function playLine(w: World, mode: Mode, steps: string[], change: Change): string
{
    const waiting: string[] = [];
    let got = '';
    const submit = (text: string): string =>
    {
        queue.applyQueued(payloadOf(w, { hook_event_name: 'UserPromptSubmit' }), process.env, ALL);
        return apply.applyPrompt(w.host(text), prelude.modeFlags(text), Date.now()).outcome;
    };
    for (const step of steps)
    {
        const [route] = step.split(' ');
        const word = step.slice((route ?? '').length + 1);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
        if (route === 'held')
        {
            const text = promptOf(mode, word, Boolean(change.plain));
            enqueue(w, text);
            waiting.push(text);
        }
        else if (route === 'run')
        {
            for (const text of waiting.splice(0)) { dequeue(w); got = submit(text); userRow(w, text); }
        }
        else if (route === 'other')
        {
            w.set(mode === 'auto-run' ? { ALFRED_CODE_AUTO_RUN: word === 'off' ? '0' : '1', ...(word === 'away' || word === 'present' ? { ALFRED_CODE_AUTO_RUN_PRESENCE: word } : {}) }
                : mode === 'scoring' ? { ALFRED_CODE_SCORING: word === 'on' ? '1' : '0' } : word === 'medium' ? {} : { ALFRED_CODE_GUARD_LEVEL: word });
            apply.refreshModes(w.root, ['ALFRED_CODE_SCORING', 'ALFRED_CODE_GUARD_LEVEL', 'ALFRED_CODE_AUTO_COMPACT']);
        }
        else
        {
            queue.applyQueued(payloadOf(w, { hook_event_name: 'UserPromptSubmit' }), process.env, ALL);
            got = play(w, mode, step, change);
        }
        if (change.toolCall) call(w);
    }
    return got;
}

test('the walk: held words and another session, from every state', () =>
{
    for (const line of MANY.filter(needsReader))
        // a plain message is never held: it is delivered during the turn, and a command alone waits for the turn's end
        for (const [name, change] of CHANGES.filter(([, c]) => c.rowFirst === undefined && !(c.plain && line.steps.some((step) => step.startsWith('held ')))))
            for (const before of line.mode === 'auto-run' ? AUTO_BEFORE : line.mode === 'scoring' ? ['off', 'on'] as State[] : LEVELS)
            {
                const w = ready(BASE, line.mode, before);
                call(w);
                const got = playLine(w, line.mode, line.steps, change);
                assert.deepStrictEqual([w.state(line.mode), got], [line.end, line.outcome], `${line.mode} ${line.steps.join(', ')} from ${before}, ${name}`);
            }
});

test('a held off, then a typed on away at the turn\'s end, ends on away', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, CMD('auto-run', 'off'), Date.now() - 2000);
    queue.applyQueued(payloadOf(w, { hook_event_name: 'UserPromptSubmit' }), process.env, ALL);
    apply.applyPrompt(w.host(CMD('auto-run', 'on away')), prelude.modeFlags(CMD('auto-run', 'on away')), Date.now());
    assert.strictEqual(w.state('auto-run'), 'away');
});

test('64 KB of new bytes cost under 5 ms a call on average', () =>
{
    const w = world(BASE);
    call(w);
    const row = `${JSON.stringify({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'text', text: 'y'.repeat(900) }] } })}\n`;
    const chunk = row.repeat(Math.ceil(65536 / row.length));
    let spent = 0;
    for (let i = 0; i < 100; i++)
    {
        fs.appendFileSync(w.transcript, chunk);
        const at = performance.now();
        call(w);
        spent += performance.now() - at;
    }
    assert.ok(spent / 100 < 5, `${(spent / 100).toFixed(2)} ms a call`);
});

// Through the dispatchers, as processes.
test('a held guard-level or presence is in force for the very call that reads it', () =>
{
    const fx = fixture();
    const beside = fx.at('wt-queue');
    const rows = gitDid(fx.other, ['worktree', 'add', '-b', 'queued', beside]);
    const fresh = write(path.join(beside, 'fresh.txt'));
    const held = (s: Session, text: string): void => fs.appendFileSync(s.file, `${JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), content: text })}\n`);
    for (const word of [CMD('guard-level', 'high'), CMD('auto-run', 'on present')])
    {
        const s = session(fx, rows);
        fs.mkdirSync(path.join(fx.proj, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(fx.proj, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' } }));
        fs.mkdirSync(path.join(fx.proj, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
        fs.writeFileSync(path.join(fx.proj, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
        passes(verdict(fx, OUTSIDE, s, fresh), `before ${word}`);
        held(s, word);
        holds(verdict(fx, OUTSIDE, s, fresh), `${word} is read by that same call`);
    }
    // the shell dispatcher carries the line beside its verdict
    const s = session(fx, rows);
    held(s, CMD('scoring', 'on'));
    const r = spawnSync(process.execPath, [path.join(HOOKS, 'shell-guards.js')], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx),
        input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: s.sid, transcript_path: s.file, cwd: fx.proj, tool_name: 'Bash', tool_input: { command: 'ls' } }) });
    assert.match(r.stdout, /"additionalContext":"\[mode\] scoring is ON/, r.stderr);
});

test('the file dispatcher and the stop contract carry the line', () =>
{
    for (const [hook, tool, input] of [['file-guards.js', 'Read', { file_path: 'x' }], ['guard-stop-contract.js', 'AskUserQuestion', { questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'A (Recommended)', description: 'a' }, { label: 'B', description: 'b' }] }] }]] as [string, string, Record<string, unknown>][])
    {
        const w = ready(BASE);
        enqueue(w, CMD('scoring', 'on'));
        const r = spawnSync(process.execPath, [path.join(HOOKS, hook)], { cwd: w.root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: w.root },
            input: JSON.stringify(payloadOf(w, { tool_name: tool, tool_input: input })) });
        assert.match(r.stdout, /\[mode\] scoring is ON/, `${hook}: ${r.stdout} ${r.stderr}`);
        assert.strictEqual(w.state('scoring'), 'on', hook);
    }
});

test('a scoring word out of range is never written by this route', () =>
{
    const w = ready(BASE, 'scoring', 'off');
    enqueue(w, CMD('scoring', 'on 999'));
    call(w);
    assert.strictEqual(w.file().ALFRED_CODE_SCORING_LEVEL, undefined);
    assert.strictEqual(w.state('scoring'), 'off');
});

// What the two prompt hooks of one typed prompt say, as processes.
const submit = (w: World, prompt: string): string => ['guard-fresh-session-start.js', 'communication-reminder.js'].map((hook) =>
{
    const r = spawnSync(process.execPath, [path.join(HOOKS, hook)], { cwd: w.root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: w.root },
        input: JSON.stringify(payloadOf(w, { hook_event_name: 'UserPromptSubmit', tool_name: undefined, prompt })) });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout;
}).join('');
const shell = (w: World, env: NodeJS.ProcessEnv = {}): string => spawnSync(process.execPath, [path.join(HOOKS, 'shell-guards.js')], { cwd: w.root, encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: w.root, ...env }, input: JSON.stringify(payloadOf(w, { tool_input: { command: 'ls' } })) }).stdout;
const interrupt = (w: World): void => { userRow(w, '[Request interrupted by user]'); };
const absorbed = (w: World, content: string): void => { enqueue(w, content); remove(w, content, 'absorbed_mid_turn'); w.row({ type: 'attachment', timestamp: stamp(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: content } }); };

test('an opening word left by an abandoned turn is never applied', () =>
{
    for (const [name, left] of [['the session ends', () => {}], ['an interrupt with no popAll', interrupt]] as [string, (w: World) => void][])
    {
        const w = world(BASE);
        enqueue(w, CMD('auto-run', 'on away'), Date.now() - 20 * 3600 * 1000);
        left(w);
        assert.ok(!submit(w, 'hello').includes('auto-run is ON'), name);
        userRow(w, 'hello');
        assert.ok(!shell(w).includes('auto-run is ON'), name);
        assert.strictEqual(w.state('auto-run'), 'off', name);
    }
});

test('a command that waits in the running turn still ends on its word', () =>
{
    const cmd = CMD('auto-run', 'on away');
    for (const [name, rows] of [
        ['a message queued before it', (w: World) => { enqueue(w, 'also fix the tests'); enqueue(w, cmd); dequeue(w); submit(w, 'also fix the tests'); userRow(w, 'also fix the tests'); shell(w); dequeue(w); }],
        ['a message typed mid-turn after it', (w: World) => { enqueue(w, cmd); absorbed(w, 'and add a note'); shell(w); dequeue(w); }],
        ['Esc: its own prompt follows', (w: World) => { enqueue(w, cmd); interrupt(w); dequeue(w); }],
    ] as [string, (w: World) => void][])
    {
        const w = world(BASE);
        rows(w);
        submit(w, TAGGED('auto-run', 'on away'));
        assert.strictEqual(w.state('auto-run'), 'away', name);
    }
});

test('a row the reader passed by is still applied by its own prompt', () =>
{
    const w = world(BASE);
    underWay(w);
    enqueue(w, CMD('auto-run', 'on away'));
    userRow(w, 'hello');
    filler(w, 100 * 1024);
    assert.deepStrictEqual(call(w), []);
    assert.match(submit(w, CMD('auto-run', 'on away')), /auto-run is ON/);
    assert.strictEqual(w.state('auto-run'), 'away');
});

test('a row of another session is nobody\'s command', () =>
{
    const foreign = (w: World, at: number) => w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at), sessionId: 'another', content: CMD('auto-run', 'on away') });
    const w = world(BASE);
    foreign(w, Date.now());
    assert.deepStrictEqual(call(w), []);
    assert.strictEqual(w.state('auto-run'), 'off');
    const typed = world(BASE);
    foreign(typed, Date.now() - 60000);
    apply.applyPrompt(typed.host(CMD('auto-run', 'off')), prelude.modeFlags(CMD('auto-run', 'off')), Date.now());
    assert.strictEqual(apply.applyPrompt(typed.host(CMD('auto-run', 'on away')), prelude.modeFlags(CMD('auto-run', 'on away')), Date.now()).outcome, 'written');
});

test('a delivered removal is dropped while no place is stored, whatever else made the record', () =>
{
    const w = ready(BASE, 'auto-run', 'away');
    absorbed(w, 'auto-run on away');
    w.set({});
    apply.applyPrompt(w.host(CMD('scoring', 'on')), prelude.modeFlags(CMD('scoring', 'on')), Date.now());
    assert.ok(fs.existsSync(queueFile(w)));
    call(w);
    assert.strictEqual(w.state('auto-run'), 'off');
});

test('a queue row with no readable time is no held command', () =>
{
    for (const timestamp of [undefined, 'soon'])
    {
        const w = world(BASE);
        w.row({ type: 'queue-operation', operation: 'enqueue', ...(timestamp ? { timestamp } : {}), content: CMD('auto-run', 'on away') });
        assert.deepStrictEqual(call(w), [], String(timestamp));
        assert.strictEqual(w.state('auto-run'), 'off', String(timestamp));
    }
});

test('a held switch at a tool call refreshes the status file', () =>
{
    const w = world(BASE);
    enqueue(w, CMD('auto-run', 'on away'));
    assert.match(shell(w, { CLAUDE_CONFIG_DIR: statusAccount() }), /auto-run is ON/);
    const file = path.join(w.root, '.alfred', 'state', 'sessions', 'status', `${w.session}.json`);
    assert.strictEqual((JSON.parse(fs.readFileSync(file, 'utf8')) as { autoRun?: boolean }).autoRun, true);
});

test('calls side by side say the line once', async () =>
{
    for (let round = 0; round < 3; round++)
    {
        const w = world(BASE);
        enqueue(w, CMD('auto-run', 'on away'));
        call(w, { agent_id: 'a' });
        const outs = await Promise.all(Array.from({ length: 6 }, () => new Promise<string>((done) =>
        {
            const child = spawn(process.execPath, [path.join(HOOKS, 'shell-guards.js')], { cwd: w.root, env: { ...process.env, CLAUDE_PROJECT_DIR: w.root } });
            let out = '';
            child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); });
            child.on('close', () => done(out));
            child.stdin.end(JSON.stringify(payloadOf(w, { tool_input: { command: 'ls' } })));
        })));
        assert.strictEqual(outs.filter((out) => out.includes('auto-run is ON')).length, 1, `round ${round}`);
    }
});

test('under a live lock the walk waits once, not once a word', () =>
{
    const w = world(BASE);
    for (const word of ['on away', 'on present', 'on']) enqueue(w, CMD('auto-run', word));
    fs.mkdirSync(path.dirname(queueFile(w)), { recursive: true });
    fs.writeFileSync(`${queueFile(w)}.lock`, 'another-1');
    const at = performance.now();
    call(w);
    assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms`);
});

test('behind a live lock a held closing word is still applied by this call, after one wait at most', () =>
{
    for (const first of ['off', 'on'])
    {
        const w = world(BASE, 'auto-run', 'away');
        if (first === 'on') enqueue(w, CMD('scoring', 'on'), Date.now() - 1000);
        enqueue(w, CMD('guard-level', 'low'), Date.now() - 500);
        enqueue(w, CMD('auto-run', 'off'));
        fs.mkdirSync(path.dirname(queueFile(w)), { recursive: true });
        fs.writeFileSync(`${queueFile(w)}.lock`, 'another-1');
        const at = performance.now();
        call(w);
        assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms`);
        assert.strictEqual(w.state('auto-run'), 'off', first);
        assert.strictEqual(w.state('guard-level'), 'medium', first);
        fs.rmSync(`${queueFile(w)}.lock`);
        call(w);
        assert.deepStrictEqual([w.state('auto-run'), w.state('guard-level')], ['off', 'low'], 'the word left behind is read at the next call');
    }
    // a closing word first: it waits, and nothing behind it waits again
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, CMD('auto-run', 'off'), Date.now() - 500);
    enqueue(w, CMD('guard-level', 'low'));
    fs.mkdirSync(path.dirname(queueFile(w)), { recursive: true });
    fs.writeFileSync(`${queueFile(w)}.lock`, 'another-1');
    const at = performance.now();
    call(w);
    assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms`);
    assert.strictEqual(w.state('auto-run'), 'off');
});

const notTyped = (w: World, content: string, more: object = {}) => w.row({ type: 'user', timestamp: stamp(), message: { role: 'user', content }, ...more });
const NOTICE = '<task-notification>\n<task-id>x</task-id>\n</task-notification>';

test('a turn that no typed row opened applies no left-over opening word; a closing one acts', () =>
{
    for (const [name, row] of [
        ['a task notice', (w: World) => notTyped(w, NOTICE)],
        ['a hook\'s feedback', (w: World) => notTyped(w, 'Stop hook feedback:\nrun the tests', { isMeta: true })],
        ['an interrupt row', (w: World) => notTyped(w, '[Request interrupted by user]')],
        ['a teammate\'s text', (w: World) => notTyped(w, '<teammate-message teammate_id="a">go on</teammate-message>')],
    ] as [string, (w: World) => void][])
    {
        const w = world(BASE);
        enqueue(w, CMD('auto-run', 'on away'), Date.now() - 20 * 3600 * 1000);
        row(w);
        assert.ok(!shell(w).includes('auto-run is ON'), name);
        assert.strictEqual(w.state('auto-run'), 'off', name);
        dequeue(w);
        assert.match(submit(w, TAGGED('auto-run', 'on away')), /auto-run is ON/, `${name}: its own prompt`);
        const off = world(BASE, 'auto-run', 'away');
        enqueue(off, CMD('auto-run', 'off'));
        row(off);
        assert.match(shell(off), /auto-run is OFF/, name);
        assert.strictEqual(off.state('auto-run'), 'off', name);
    }
    const running = world(BASE);
    enqueue(running, CMD('auto-run', 'on away'));
    filler(running, 100);
    assert.match(shell(running), /auto-run is ON/, 'tool results alone between');
});

const shellAsync = (w: World): Promise<string> => new Promise((done) =>
{
    const child = spawn(process.execPath, [path.join(HOOKS, 'shell-guards.js')], { cwd: w.root, env: { ...process.env, CLAUDE_PROJECT_DIR: w.root } });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); });
    child.on('close', () => done(out));
    child.stdin.end(JSON.stringify(payloadOf(w, { tool_input: { command: 'ls' } })));
});

test('of two calls side by side, the one that says the line says the state that was written', async () =>
{
    for (const [word, before, said, never] of [['on away', 'off', 'auto-run is ON', 'auto-run is OFF'], ['off', 'away', 'auto-run is OFF', 'auto-run is ON']] as [string, State, string, string][])
        for (let round = 0; round < 25; round++)
        {
            const w = world(BASE, 'auto-run', before);
            enqueue(w, CMD('auto-run', word));
            const out = (await Promise.all([shellAsync(w), shellAsync(w)])).join('');
            assert.ok(out.includes(said) && !out.includes(never), `${word}, round ${round}: ${out}`);
        }
});

test('a command-name row clears no held closing word', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    enqueue(w, CMD('auto-run', 'off'));
    userRow(w, '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>');
    assert.match(shell(w), /auto-run is OFF/);
    assert.strictEqual(w.state('auto-run'), 'off');
});

test('a held on away a seat applied names the closed plan rows to the main session, once', () =>
{
    const w = world(BASE);
    const dir = path.join(w.root, '.alfred', 'docs', 'work', 'plans');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-01-01-one.md'), 'Act: docker run --rm img - added\n');
    enqueue(w, CMD('auto-run', 'on away'));
    call(w, { agent_id: 'a' });
    const [line = ''] = call(w);
    assert.match(line, /auto-run is ON[^\n]*\n[\s\S]*Closed in this session:\nAct: docker run --rm img - added\n/);
    assert.deepStrictEqual(call(w), []);
    const own = world(BASE);
    fs.mkdirSync(path.join(own.root, '.alfred', 'docs', 'work', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(own.root, '.alfred', 'docs', 'work', 'plans', '2026-01-01-one.md'), 'Act: docker run --rm img - added\n');
    enqueue(own, CMD('auto-run', 'on away'));
    assert.strictEqual(call(own).join('\n').split('Closed in this session:').length, 2);
});
