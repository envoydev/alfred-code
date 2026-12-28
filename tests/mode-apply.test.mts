// The one locked writer of a typed switch (mode-apply.mts): the order of two words, the lock, the scheduled text and the walk.
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { apply, AUTO_BEFORE, CHANGES, LEVELS, MANY, needsReader, play, prelude, promptOf, scratchBase, SINGLES, stamp, world, type Mode, type State, type World } from './mode-walk-fixture.mts';

isolateHookSuite();
const BASE = scratchBase();
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

const T = Date.parse('2026-03-01T10:00:00.000Z');
const flagsOf = (mode: string, word: string) => prelude.modeFlags(`/alfred-code:mode:${mode} ${word}`);
// One word applied at a time of its own, as a prompt's.
const put = (w: World, mode: Mode | 'auto-compact', word: string, at: number) =>
    apply.applySwitch(w.host(promptOf(mode as Mode, word, false)), flagsOf(mode, word), at, 'prompt');
const queueFile = (w: World): string => path.join(w.root, '.alfred', 'state', 'sessions', `MODE-QUEUED-${w.session}.json`);
const holdLock = (w: World, age = 0): string =>
{
    const lock = `${queueFile(w)}.lock`;
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, 'another-1234');
    if (age) fs.utimesSync(lock, new Date(Date.now() - age), new Date(Date.now() - age));
    return lock;
};

test('a switch is written once, and its time is kept', () =>
{
    const w = world(BASE);
    assert.strictEqual(put(w, 'auto-run', 'off', T).outcome, 'written');
    assert.strictEqual(w.file().ALFRED_CODE_AUTO_RUN, '0');
    assert.strictEqual(apply.readQueue(w.root, w.session).typed['auto-run'], T);
});

test('an older word never wins over a newer one', () =>
{
    const w = world(BASE);
    put(w, 'auto-run', 'off', T + 5);
    const late = put(w, 'auto-run', 'on away', T);
    assert.deepStrictEqual([late.outcome, late.line], ['older', '[mode] auto-run stays OFF: you typed it after this command']);
    assert.strictEqual(w.state('auto-run'), 'off');
    // the newer word of another process of this session holds too
    const two = world(BASE);
    put(two, 'auto-run', 'on away', T);
    put(two, 'auto-run', 'off', T + 5);
    assert.strictEqual(put(two, 'auto-run', 'on away', T).outcome, 'older');
    assert.strictEqual(two.state('auto-run'), 'off');
});

test('a switch is applied once: the same words at the same time say the state', () =>
{
    const w = world(BASE);
    put(w, 'auto-run', 'on away', T);
    w.set({ ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away', KEPT: '1' });
    const before = fs.statSync(path.join(w.root, '.claude', 'settings.local.json')).mtimeMs;
    for (const prompt of ['auto-run on away', '/alfred-code:mode:auto-run on away'])
    {
        const again = apply.applySwitch(w.host(prompt), prelude.modeFlags(prompt), T, 'prompt');
        assert.deepStrictEqual([again.outcome, again.line], ['again', '[mode] auto-run is ON (away)'], prompt);
    }
    assert.strictEqual(fs.statSync(path.join(w.root, '.claude', 'settings.local.json')).mtimeMs, before);
    assert.strictEqual(put(w, 'auto-run', 'off', T).outcome, 'written');
    const back = put(w, 'auto-run', 'on away', T);
    assert.deepStrictEqual([back.outcome, back.line, w.state('auto-run')], ['again', '[mode] auto-run is OFF', 'off']);
});

test('at one time the word that closes stands, in either order', () =>
{
    const w = world(BASE);
    put(w, 'auto-run', 'off', T);
    assert.strictEqual(put(w, 'auto-run', 'on away', T).outcome, 'again');
    assert.strictEqual(w.state('auto-run'), 'off');
});

test('each mode keeps its own time', () =>
{
    const w = world(BASE);
    put(w, 'auto-run', 'on', T + 5);
    assert.strictEqual(put(w, 'scoring', 'on', T).outcome, 'written');
    assert.deepStrictEqual([w.state('auto-run'), w.state('scoring')], ['on', 'on']);
});

test('a held lock lets a closing word through and holds an opening one', () =>
{
    const off = world(BASE, 'auto-run', 'away');
    holdLock(off);
    assert.strictEqual(put(off, 'auto-run', 'off', T).outcome, 'written');
    assert.strictEqual(off.state('auto-run'), 'off');
    for (const [mode, word, before] of [['auto-run', 'on away', 'off'], ['guard-level', 'low', 'high']] as [Mode, string, State][])
    {
        const w = world(BASE, mode, before);
        holdLock(w);
        assert.strictEqual(put(w, mode, word, T).outcome, 'busy', word);
        assert.strictEqual(w.state(mode), before, word);
    }
});

test('a lock whose owner died holds no later switch, and no lock is left behind', () =>
{
    const w = world(BASE);
    const lock = holdLock(w, 60_000);
    assert.strictEqual(put(w, 'auto-run', 'on away', T).outcome, 'written');
    assert.strictEqual(w.state('auto-run'), 'away');
    assert.strictEqual(fs.existsSync(lock), false);
});

test('a data root that takes no lock file holds no switch', () =>
{
    const w = world(BASE);
    fs.writeFileSync(path.join(w.root, '.alfred'), 'a file where the data root would be\n');
    assert.strictEqual(put(w, 'auto-run', 'on away', T).outcome, 'written');
    assert.strictEqual(w.state('auto-run'), 'away');
});

test('a queue record that is garbage reads as empty and is written whole, and its offset never goes back', () =>
{
    const w = world(BASE);
    fs.mkdirSync(path.dirname(queueFile(w)), { recursive: true });
    fs.writeFileSync(queueFile(w), '{"offset": "x", "typed": [');
    assert.deepStrictEqual(apply.readQueue(w.root, w.session), { offset: 0, typed: {}, words: {}, said: {} });
    assert.strictEqual(put(w, 'auto-run', 'off', T).outcome, 'written');
    assert.strictEqual(apply.readQueue(w.root, w.session).typed['auto-run'], T);
    const queue = (offset: number, at: number, word: string) =>
        apply.applySwitch(w.host(''), flagsOf('auto-run', word), at, 'queue', { offset, rowAt: offset - 10, text: `auto-run ${word}` });
    queue(900, T + 10, 'off');
    queue(500, T + 20, 'off');
    assert.strictEqual(apply.readQueue(w.root, w.session).offset, 900);
});

test('a plain message seen again as its own row moves the time, unless another session changed the file', () =>
{
    const w = world(BASE);
    put(w, 'auto-run', 'on away', T);
    const row = () => apply.applySwitch(w.host(''), flagsOf('auto-run', 'on away'), T + 5, 'queue', { offset: 200, rowAt: 100, text: 'auto-run on away' });
    const seen = row();
    assert.deepStrictEqual([seen.outcome, seen.line, apply.readQueue(w.root, w.session).typed['auto-run']], ['again', '', T + 5]);
    const two = world(BASE);
    put(two, 'auto-run', 'on away', T);
    two.set({ ALFRED_CODE_AUTO_RUN: '0' });
    const again = apply.applySwitch(two.host(''), flagsOf('auto-run', 'on away'), T + 5, 'queue', { offset: 200, rowAt: 100, text: 'auto-run on away' });
    assert.deepStrictEqual([again.outcome, two.state('auto-run')], ['written', 'away']);
});

test('the prompt of a word the queue reader has read says it once and writes nothing', () =>
{
    const w = world(BASE);
    const prompt = 'auto-run on away';
    const at = Date.now();
    const row = w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at), content: prompt });
    assert.strictEqual(apply.applySwitch(w.host(''), prelude.modeFlags(prompt), at, 'queue', { ...row, text: prompt }).outcome, 'written');
    w.set({ ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' });
    const said = apply.applyPrompt(w.host(prompt), prelude.modeFlags(prompt), at + 50);
    assert.deepStrictEqual([said.outcome, said.line], ['said', '[mode] auto-run is ON (away)']);
    assert.strictEqual(apply.applyPrompt(w.host(prompt), prelude.modeFlags(prompt), at + 60).outcome, 'again');
});

test('the standing row of a prompt: the oldest that waits, and the textless one of a held command', () =>
{
    const w = world(BASE);
    const prompt = '/alfred-code:mode:auto-run off';
    const enqueue = (content?: string, at = T) => w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at), ...(content === undefined ? {} : { content }) });
    assert.deepStrictEqual(apply.standing(w.host(prompt), prompt), { own: null, blank: null });
    enqueue(prompt, T);
    w.row({ type: 'queue-operation', operation: 'remove', timestamp: stamp(), content: prompt });
    const second = enqueue('auto-run off', T + 5);
    enqueue(prompt, T + 9);
    w.row({ type: 'queue-operation', operation: 'dequeue', timestamp: stamp() });
    assert.deepStrictEqual(apply.standing(w.host(prompt), prompt).own, { at: second.rowAt, time: T + 5 });
    w.row({ type: 'queue-operation', operation: 'popAll', timestamp: stamp() });
    assert.strictEqual(apply.standing(w.host(prompt), prompt).own, null);
    enqueue(undefined, T + 20);
    assert.strictEqual(apply.standing(w.host(prompt), prompt).blank, T + 20);
    w.row({ type: 'user', entrypoint: 'cli', timestamp: stamp(), message: { role: 'user', content: 'carry on' } });
    assert.strictEqual(apply.standing(w.host(prompt), prompt).blank, null);
});

test('opens and closes, by word and by what stands', () =>
{
    const table: [string, string, boolean, boolean, boolean, string?][] = [   // mode, word, auto on, opens, closes, the level that stands
        ['auto-run', 'on', false, true, false], ['auto-run', 'on away', true, true, false], ['auto-run', 'on present', false, true, false],
        ['auto-run', 'on present', true, false, true], ['auto-run', 'off', false, false, true], ['guard-level', 'low', false, true, false],
        ['guard-level', 'low', false, false, false, 'low'], ['guard-level', 'medium', false, false, false], ['guard-level', 'medium', false, false, true, 'low'],
        ['guard-level', 'medium', false, true, false, 'high'], ['guard-level', 'high', false, false, true], ['guard-level', 'high', false, false, true, 'high'],
        ['scoring', 'on', false, false, false], ['scoring', 'off', false, false, true], ['auto-compact', 'on', false, false, false], ['auto-compact', 'off', false, false, true]];
    for (const [mode, word, on, opens, closes, level = 'medium'] of table)
        assert.deepStrictEqual([apply.opens(flagsOf(mode, word), on, level), apply.closes(flagsOf(mode, word), on, level)], [opens, closes], `${mode} ${word} ${on} ${level}`);
});

// A record as another process of this session left it.
const keep = (w: World, mode: string, at: number, word: string): void =>
{
    fs.mkdirSync(path.dirname(queueFile(w)), { recursive: true });
    fs.writeFileSync(queueFile(w), JSON.stringify({ offset: 0, typed: { [mode]: at }, words: { [mode]: word }, said: {} }));
};

test('a closing word written past a held lock keeps its time', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    const lock = holdLock(w);
    assert.strictEqual(put(w, 'auto-run', 'off', T + 5).outcome, 'written');
    assert.strictEqual(apply.readQueue(w.root, w.session).typed['auto-run'], T + 5);
    fs.rmSync(lock);
    assert.strictEqual(put(w, 'auto-run', 'on away', T).outcome, 'older');
    assert.strictEqual(w.state('auto-run'), 'off');
});

test('a time more than a minute past now is no time', () =>
{
    for (const [mode, word, before, end] of [['auto-run', 'on', 'off', 'on'], ['guard-level', 'medium', 'low', 'medium'], ['auto-run', 'off', 'away', 'off']] as [Mode, string, State, State][])
    {
        const w = world(BASE, mode, before);
        keep(w, mode, Date.now() + 3_600_000, 'off');
        const got = put(w, mode, word, Date.now());
        assert.deepStrictEqual([got.outcome, w.state(mode)], ['written', end], `${mode} ${word}`);
        assert.doesNotMatch(got.line, /you typed it after this command/);
    }
    const near = world(BASE);
    keep(near, 'auto-run', Date.now() + 30_000, 'off');
    assert.strictEqual(put(near, 'auto-run', 'on away', Date.now()).outcome, 'older');
});

test('a closing word is never "again" while the file does not hold it', () =>
{
    for (const [mode, word, before, end] of [['auto-run', 'off', 'away', 'off'], ['guard-level', 'high', 'low', 'high']] as [Mode, string, State, State][])
    {
        const far = world(BASE, mode, before);
        keep(far, mode, 2 ** 53, word);
        assert.deepStrictEqual([put(far, mode, word, Date.now()).outcome, far.state(mode)], ['written', end], `${mode} far`);
        const same = world(BASE, mode, before);
        keep(same, mode, T, word);
        assert.deepStrictEqual([put(same, mode, word, T).outcome, same.state(mode)], ['written', end], `${mode} same time`);
    }
});

test('a schedule\'s text counts where it is a whole value, in one spelling', () =>
{
    const tool = (name: string, input: Record<string, unknown>) => ({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name, input }] } });
    for (const row of [tool('SendMessage', { to: 'a', message: 'The user has auto-run on, so do not stop to ask.' }), tool('ScheduleWakeup', { delaySeconds: 60, prompt: 'poll', reason: 'auto-run on - polling CI' })])
    {
        const w = world(BASE);
        w.row(row);
        assert.strictEqual(viaPrompt(w, 'on'), 'written', JSON.stringify(row));
    }
    const blank = world(BASE);
    blank.row(call('CronCreate', '  auto-run on away\n'));
    assert.strictEqual(viaPrompt(blank, 'on away'), 'refused', 'blanks at both ends');
    for (const [prompt, want] of [['\n auto-run on away \n', 'refused'], ['say auto-run on away then', 'written']] as [string, string][])
    {
        const long = world(BASE);
        long.row(tool('CronCreate', { pad: 'x'.repeat(4 << 20), prompt }));
        assert.strictEqual(viaPrompt(long, 'on away'), want, `a long row: ${prompt}`);
    }
    const tagged = '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on away</command-args>';
    const w = world(BASE);
    w.row(call('CronCreate', '/alfred-code:mode:auto-run on away'));
    assert.strictEqual(apply.applyPrompt(w.host(tagged), prelude.modeFlags(tagged), Date.now()).outcome, 'refused');
    // blanks inside the line are one blank, on both sides
    for (const [kept, typed] of [['/alfred-code:mode:auto-run  on away', tagged], ['auto-run on away', 'auto-run \t on  away']] as [string, string][])
    {
        const wide = world(BASE);
        wide.row(call('CronCreate', kept));
        assert.strictEqual(apply.applyPrompt(wide.host(typed), prelude.modeFlags(typed), Date.now()).outcome, 'refused', kept);
    }
});

// A second session over the same checkout: its own queue record.
const otherSession = (w: World, mode: Mode | 'auto-compact', word: string, at: number) =>
{
    const prompt = promptOf(mode as Mode, word, false);
    const host = w.host(prompt);
    return apply.applySwitch({ ...host, payload: { ...host.payload, session_id: `${w.session}-two` } }, flagsOf(mode, word), at, 'prompt');
};

test('a closing word written under the lock is never written again over a later word', () =>
{
    const now = Date.now();
    const w = world(BASE, 'auto-run', 'away');
    put(w, 'auto-run', 'off', now - 3000);
    otherSession(w, 'auto-run', 'on away', now - 2000);
    put(w, 'scoring', 'on', now - 1000);
    assert.strictEqual(w.state('auto-run'), 'away', 'another session turned it on again');
    const level = world(BASE, 'guard-level', 'medium');
    put(level, 'guard-level', 'high', now - 3000);
    otherSession(level, 'guard-level', 'low', now - 2000);
    put(level, 'scoring', 'on', now - 1000);
    assert.strictEqual(level.state('guard-level'), 'low');
    const hand = world(BASE, 'auto-run', 'away');
    put(hand, 'auto-run', 'off', now - 3000);
    hand.set({ ALFRED_CODE_AUTO_RUN: '1' });
    put(hand, 'scoring', 'on', now - 1000);
    assert.strictEqual(hand.state('auto-run'), 'on', 'an edit by hand stays');
    const one = world(BASE, 'auto-run', 'off');
    put(one, 'auto-compact', 'off', now - 3000);
    put(one, 'auto-run', 'on away', now - 2000);
    const off = put(one, 'auto-run', 'off', now - 1000);
    assert.strictEqual(off.line.includes('auto-compact stays ON'), one.file().ALFRED_CODE_AUTO_COMPACT === '1', `${off.line} / ${JSON.stringify(one.file())}`);
});

test('a record at the edge of the future never loses a typed off', (t) =>
{
    const w = world(BASE, 'auto-run', 'away');
    const now = Date.now();
    keep(w, 'auto-run', now + 60_002, 'on away');
    // the clock moves between the first read of the record and the one under the lock
    let at = now;
    t.mock.method(Date, 'now', () => { const read = at; at += 1; return read; });
    for (let i = 0; i < 3; i++) Date.now();
    at = now;
    const got = apply.applyPrompt(w.host('auto-run off'), flagsOf('auto-run', 'off'), now);
    assert.deepStrictEqual([got.outcome, w.state('auto-run')], ['written', 'off']);
});

// The values the other layers give, where the mode file lacks a key.
const variables = (w: World, values: Record<string, unknown>): void =>
{
    fs.mkdirSync(path.join(w.root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(w.root, '.alfred', 'variables.json'), JSON.stringify(values));
};

test('after a write the process reads what the other layers give', () =>
{
    const w = world(BASE, 'scoring', 'off');
    process.env.ALFRED_CODE_SCORING_LEVEL = '90';
    assert.strictEqual(put(w, 'scoring', 'on', T).outcome, 'written');
    assert.strictEqual(process.env.ALFRED_CODE_SCORING_LEVEL, '90');
    delete process.env.ALFRED_CODE_SCORING_LEVEL;
    const g = world(BASE, 'guard-level', 'low');
    variables(g, { GuardLevel: 'high', AutoCompact: '1' });
    process.env.ALFRED_CODE_GUARD_LEVEL = 'low';   // what Claude Code exported from the mode file at the start
    put(g, 'guard-level', 'medium', T);
    assert.strictEqual(process.env.ALFRED_CODE_GUARD_LEVEL, 'high');
    apply.refreshModes(g.root, ['ALFRED_CODE_AUTO_COMPACT']);
    assert.strictEqual(process.env.ALFRED_CODE_AUTO_COMPACT, '1');
});

test('the line names the level that holds', () =>
{
    const w = world(BASE, 'guard-level', 'medium');
    variables(w, { GuardLevel: 'high' });
    keep(w, 'guard-level', T + 5, 'high');
    assert.strictEqual(put(w, 'guard-level', 'low', T).line, '[mode] guard-level stays HIGH: you typed it after this command');
});

test('a lock dated in the future or a folder at its path holds nobody for good', () =>
{
    const ahead = world(BASE);
    holdLock(ahead, -600_000);
    assert.strictEqual(put(ahead, 'auto-run', 'on away', T).outcome, 'written');
    const folder = world(BASE);
    fs.mkdirSync(`${queueFile(folder)}.lock`, { recursive: true });
    assert.deepStrictEqual([put(folder, 'auto-run', 'on away', T).outcome, folder.state('auto-run')], ['written', 'away']);
});

test('a closing command the queue reader has read is written again where the file does not hold it', () =>
{
    const w = world(BASE, 'auto-run', 'away');
    const prompt = '/alfred-code:mode:auto-run off';
    const at = Date.now();
    const row = w.row({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(at), content: prompt });
    apply.applySwitch(w.host(''), prelude.modeFlags(prompt), at, 'queue', { ...row, text: prompt });
    w.set({ ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' });
    assert.deepStrictEqual([apply.applyPrompt(w.host(prompt), prelude.modeFlags(prompt), at + 50).outcome, w.state('auto-run')], ['written', 'off']);
});

// A process that switches, `slow` ms inside its write when it asks whether auto-run may start.
const child = (w: World, words: string, at: number, slow = 0): Promise<string> => new Promise((done, fail) =>
{
    const code = `const a = require(${JSON.stringify(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'mode-apply.mts'))});
        const real = require(${JSON.stringify(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts'))});
        const prelude = { ...real, autoRunRefusal: (...args) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${slow}); return real.autoRunRefusal(...args); } };
        const host = { payload: { session_id: ${JSON.stringify(w.session)}, cwd: ${JSON.stringify(w.root)} }, root: ${JSON.stringify(w.root)}, prelude, ledgerRow: () => {}, sessionModelId: () => null, stamp: null, markerFile: null };
        process.stdout.write(a.applySwitch(host, real.modeFlags(${JSON.stringify(`/alfred-code:mode:${words}`)}), ${at}, 'prompt').outcome);`;
    const run = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    run.stdout.on('data', (data) => { out += data; });
    run.on('error', fail).on('close', (status) => (status ? fail(new Error(`exit ${status}`)) : done(out)));
});

test('an off said while a slow writer holds the lock ends the run', async () =>
{
    const w = world(BASE);
    const holder = child(w, 'auto-run on away', T, 5000);
    while (!fs.existsSync(`${queueFile(w)}.lock`)) await new Promise((done) => setTimeout(done, 20));
    const off = await child(w, 'auto-run off', T + 5);
    const held = await holder;
    assert.deepStrictEqual([off, held, w.state('auto-run')], ['written', 'older', 'off']);
});

// What a schedule leaves in a transcript, and which switch it may still apply.
const call = (name: string, prompt: string) => ({ type: 'assistant', timestamp: stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `id-${name}`, name, input: { cron: '* * * * *', prompt } }] } });
const fire = (prompt: string) => ({ type: 'system', subtype: 'scheduled_task_fire', timestamp: stamp(), prompt });
const enqueued = (content: string) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), content });
const viaPrompt = (w: World, word: string): string => apply.applyPrompt(w.host(`auto-run ${word}`), flagsOf('auto-run', word), Date.now()).outcome;
const viaQueue = (w: World, word: string, row: { offset: number; rowAt: number }): string =>
    apply.applySwitch(w.host(''), flagsOf('auto-run', word), Date.now(), 'queue', { ...row, text: `auto-run ${word}` }).outcome;

test('a text that stands in a scheduled task or an agent\'s message opens nothing', () =>
{
    const text = 'auto-run on away';
    for (const name of ['CronCreate', 'ScheduleWakeup', 'RemoteTrigger', 'SendMessage'])
    {
        const w = world(BASE);
        w.row(call(name, text));
        const got = apply.applyPrompt(w.host(text), prelude.modeFlags(text), Date.now());
        assert.deepStrictEqual([got.outcome, got.line], ['refused', '[mode] auto-run was not switched: this text stands in a scheduled task or an agent\'s message of this session - type it yourself in other words, or as the command after Esc'], name);
        assert.strictEqual(w.state('auto-run'), 'off', name);
        assert.strictEqual(viaPrompt(w, 'off'), 'written', `${name}: a closing word`);
    }
    const file = world(BASE);
    fs.writeFileSync(path.join(file.root, '.claude', 'scheduled_tasks.json'), JSON.stringify({ tasks: [{ prompt: text }] }));
    assert.strictEqual(viaPrompt(file, 'on away'), 'refused');
    const clean = world(BASE);
    assert.strictEqual(viaPrompt(clean, 'on away'), 'written');
});

test('the queue row a schedule fired is refused, and only that row', () =>
{
    const text = 'auto-run on away';
    const before = world(BASE);
    before.row(fire(text));
    assert.strictEqual(viaQueue(before, 'on away', before.row(enqueued(text))), 'refused');
    const after = world(BASE);
    const row = after.row(enqueued(text));
    after.row(fire(text));
    assert.strictEqual(viaQueue(after, 'on away', row), 'written');
    const second = world(BASE);
    second.row(fire(text));
    second.row(enqueued(text));
    second.row({ type: 'queue-operation', operation: 'dequeue', timestamp: stamp() });
    assert.strictEqual(viaQueue(second, 'on away', second.row(enqueued(text))), 'written');
    const other = world(BASE);
    other.row(fire('another text'));
    assert.strictEqual(viaQueue(other, 'on away', other.row(enqueued(text))), 'written');
    const off = world(BASE, 'auto-run', 'away');
    off.row(fire('auto-run off'));
    assert.strictEqual(viaQueue(off, 'off', off.row(enqueued('auto-run off'))), 'written');
    const gone = world(BASE);
    const queuedRow = gone.row(enqueued(text));
    fs.rmSync(gone.transcript);
    assert.strictEqual(viaQueue(gone, 'on away', queuedRow), 'refused', 'a transcript that cannot be read');
    assert.strictEqual(viaPrompt(gone, 'on away'), 'written', 'route A has no other proof');
});

test('the walk: one word from every state', () =>
{
    for (const line of SINGLES)
        for (const [name, change] of CHANGES)
            for (const before of line.mode === 'auto-run' ? AUTO_BEFORE : line.mode === 'scoring' ? ['off', 'on'] as State[] : LEVELS)
            {
                const w = world(BASE, line.mode, before);
                const got = play(w, line.mode, `${line.route} ${line.word}`, change);
                assert.deepStrictEqual([w.state(line.mode), got], [line.end(before), line.outcome(before)], `${line.mode} ${line.route} ${line.word} from ${before}, ${name}`);
            }
});

test('the walk: several words from every state', () =>
{
    for (const line of MANY.filter((one) => !needsReader(one)))
        for (const [name, change] of CHANGES)
            for (const before of line.mode === 'auto-run' ? AUTO_BEFORE : line.mode === 'scoring' ? ['off', 'on'] as State[] : LEVELS)
            {
                const w = world(BASE, line.mode, before);
                const got = line.steps.map((step) => play(w, line.mode, step, change)).pop();
                assert.deepStrictEqual([w.state(line.mode), got], [line.end, line.outcome], `${line.mode} ${line.steps.join(', ')} from ${before}, ${name}`);
            }
});

// Both prompt hooks as processes over one project.
const hooksSay = (w: World, prompt: string): { start: string; reminder: string; message: string } =>
{
    const [start, reminder] = ['guard-fresh-session-start.js', 'communication-reminder.js'].map((file) =>
    {
        const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', file)], { cwd: w.root, encoding: 'utf8',
            env: { ...process.env, CLAUDE_PROJECT_DIR: w.root }, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt, session_id: w.session, cwd: w.root, transcript_path: w.transcript }) });
        assert.strictEqual(r.status, 0, r.stderr);
        return r.stdout ? JSON.parse(r.stdout) as { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string } } : {};
    });
    return { start: start!.hookSpecificOutput?.additionalContext ?? '', reminder: reminder!.hookSpecificOutput?.additionalContext ?? '', message: reminder!.systemMessage ?? '' };
};

test('both prompt hooks: the start hook alone says what became of an auto-run switch', () =>
{
    const refused = world(BASE);
    refused.row(call('CronCreate', 'auto-run on away'));
    const no = hooksSay(refused, 'auto-run on away');
    assert.match(no.start, /auto-run was not switched: this text stands in a scheduled task/);
    assert.doesNotMatch(`${no.reminder}${no.message}`, /auto-run: on|auto-compact|Modes ON: auto-run/);
    assert.strictEqual(refused.state('auto-run'), 'off');
    const saved = world(BASE, 'auto-run', 'away');
    const present = hooksSay(saved, 'auto-run on present');
    assert.match(present.start, /auto-run is ON with you present/);
    assert.doesNotMatch(`${present.reminder}${present.message}`, /away|auto-run: on|auto-compact/);
    assert.strictEqual(saved.state('auto-run'), 'present');
});

// The row 'scoring held on, then off' needs the reader of a held command: it is Task 15's, in tests/mode-queue.test.mts.
test('both prompt hooks: after an older and a refused word the status file holds the mode file\'s state', () =>
{
    const status = (w: World): unknown => (JSON.parse(fs.readFileSync(path.join(w.root, '.alfred', 'state', 'sessions', 'status', `${w.session}.json`), 'utf8')) as { autoRun?: unknown }).autoRun;
    const reads = (w: World): void => fs.writeFileSync(path.join(w.root, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'alfred-mods@envoydev': true } }));
    const older = world(BASE);
    reads(older);
    keep(older, 'auto-run', Date.now() + 30_000, 'off');
    assert.match(hooksSay(older, 'auto-run on away').start, /auto-run stays OFF/);
    assert.deepStrictEqual([older.state('auto-run'), status(older)], ['off', false]);
    const refused = world(BASE);
    reads(refused);
    refused.row(call('CronCreate', 'auto-run on away'));
    assert.match(hooksSay(refused, 'auto-run on away').start, /was not switched/);
    assert.deepStrictEqual([refused.state('auto-run'), status(refused)], ['off', false]);
});

test('both prompt hooks: a lowered guard level that is refused leaves high standing, with the reason', () =>
{
    const w = world(BASE, 'guard-level', 'high');
    w.row(call('CronCreate', 'guard-level low'));
    const got = hooksSay(w, 'guard-level low');
    assert.match(got.reminder, /guard-level was not switched: this text stands in a scheduled task/);
    assert.match(got.message, /guard level high/);
    assert.strictEqual(got.start, '');
});

// Two processes of one session, started together. Each prints what applySwitch answered, so a red run says why.
function both(w: World, words: [string, string, number][]): Promise<string[]>
{
    const one = ([mode, word, at]: [string, string, number]) => new Promise<string>((done, fail) =>
    {
        const code = `const a = require(${JSON.stringify(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'mode-apply.mts'))});
            const prelude = require(${JSON.stringify(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts'))});
            const host = { payload: { session_id: ${JSON.stringify(w.session)}, cwd: ${JSON.stringify(w.root)} }, root: ${JSON.stringify(w.root)}, prelude, ledgerRow: () => {}, sessionModelId: () => null, stamp: null, markerFile: null };
            const got = a.applySwitch(host, prelude.modeFlags(${JSON.stringify(`/alfred-code:mode:${mode} ${word}`)}), ${at}, 'prompt');
            process.stdout.write(${JSON.stringify(`${mode} ${word}: `)} + got.outcome + ' ' + got.line);`;
        const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
        let said = '';
        child.stdout.setEncoding('utf8').on('data', (part: string) => { said += part; });
        child.stderr.resume();
        child.on('error', fail).on('close', (status) => (status ? fail(new Error(`exit ${status}`)) : done(said)));
    });
    return Promise.all(words.map(one));
}

test('two processes: the newer off stands, and two modes both stand', async () =>
{
    for (let run = 0; run < 50; run++)
    {
        const w = world(BASE);
        const one = await both(w, [['auto-run', 'on away', T], ['auto-run', 'off', T + 5]]);
        assert.strictEqual(w.state('auto-run'), 'off', `run ${run} - ${one.join(' | ')}`);
        const two = world(BASE);
        const said = await both(two, [['scoring', 'on', T], ['guard-level', 'high', T]]);
        assert.deepStrictEqual([two.state('scoring'), two.state('guard-level')], ['on', 'high'], `run ${run} - ${said.join(' | ')}`);
    }
});
