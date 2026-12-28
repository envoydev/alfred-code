// guardMode (guard prompt classes, 2026-12-03): one decision from a block's class, the caller, auto-run and the guard
// level - ask, deny or park. Each test below is one row of the spec's decision table.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { answerRows, appendRows, queuedRow } from './presence-rows-fixture.mts';
isolateHookSuite();
// The prelude applies the stack's variables at load: it stays a call after the env lines below.
const require = createRequire(import.meta.url);

for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_')) delete process.env[key];
delete process.env.CLAUDE_PLUGIN_ROOT;
delete process.env.CLAUDE_CODE_ENTRYPOINT;
delete process.env.CLAUDE_PROJECT_DIR;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-mode-'));
// Out of TMP first: Windows refuses to remove the folder a process stands in (EBUSY).
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
process.chdir(TMP);
type Payload = Record<string, unknown>;
interface Prelude
{
    guardMode: (payload: Payload, env: NodeJS.ProcessEnv, guardClass?: string) => string;
    guardLevel: (env: NodeJS.ProcessEnv) => string;
    classOf: (guardClass?: string) => string;
    awayNow: (payload: Payload, env: NodeJS.ProcessEnv) => boolean;
    unattended: (payload: Payload, env: NodeJS.ProcessEnv) => boolean;
    GUARD_CLASSES: readonly string[];
    AWAY_AFTER_MS: number;
}
const { guardMode, guardLevel, classOf, awayNow, unattended, GUARD_CLASSES, AWAY_AFTER_MS } = require('../stack/hooks/hook-prelude.mts') as Prelude;

const MINUTE_MS = 60 * 1000;
let counter = 0;
function project()
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    return { root, gate: path.join(approvals, 'APPROVAL') };
}
const typedRow = (content: unknown, at: number) => ({ type: 'user', entrypoint: 'cli', timestamp: new Date(at).toISOString(), message: { role: 'user', content } });
// A transcript whose newest typed row is `ageMs` old; `extraRows` are typed rows after the base ones.
function transcript(ageMs: number, extraRows: string[] = [])
{
    const file = path.join(TMP, `t-${++counter}.jsonl`);
    const at = Date.now() - ageMs;
    const base = [
        typedRow('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>', at),
        typedRow([{ type: 'text', text: 'take every recommendation' }], at),
        typedRow([{ type: 'text', text: 'go' }], at),
    ];
    const rows = [...base, ...extraRows.map((content) => typedRow(content, at))];
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return file;
}
// A payload in a project with a live auto-run stamp, the user's newest typed row `ageMs` old.
function autoRun(ageMs: number, extra: Payload = {}, extraRows: string[] = [])
{
    const proj = project();
    const sessionId = `s${++counter}`;
    fs.writeFileSync(proj.gate, `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sessionId}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
    const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: sessionId, cwd: proj.root, transcript_path: transcript(ageMs, extraRows), ...extra };
    return { input, env: { CLAUDE_PROJECT_DIR: proj.root } };
}
const present = (extra?: Payload, extraRows?: string[]) => autoRun(MINUTE_MS, extra, extraRows);
const away = (extra?: Payload) => autoRun(11 * MINUTE_MS, extra);
const plain = (extra: Payload = {}): Payload => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', ...extra });

test('guardMode: a critical act is denied without auto-run and parked with it, for a seat', () =>
{
    const seat = { agent_id: 'a1' };
    assert.strictEqual(guardMode(plain(seat), {}, 'critical'), 'deny');
    const run = present(seat);
    assert.strictEqual(guardMode(run.input, run.env, 'critical'), 'park');
});

test('guardMode: a route is denied in every mode', () =>
{
    assert.strictEqual(guardMode(plain(), {}, 'route'), 'deny', 'default');
    const here = present();
    assert.strictEqual(guardMode(here.input, here.env, 'route'), 'deny', 'auto-run, user present');
    const gone = away();
    assert.strictEqual(guardMode(gone.input, gone.env, 'route'), 'deny', 'auto-run, user away');
    assert.strictEqual(guardMode(plain(), { ALFRED_CODE_GUARD_ASK: '0' }, 'route'), 'deny', 'ask switch off');
    assert.strictEqual(guardMode(plain({ permission_mode: 'dontAsk' }), {}, 'route'), 'deny', 'dontAsk');
});

test('guardMode: without auto-run the main session is asked for a critical and a routine act', () =>
{
    assert.strictEqual(guardMode(plain(), {}, 'critical'), 'ask');
    assert.strictEqual(guardMode(plain(), {}, 'routine'), 'ask');
});

test('guardMode: under auto-run with the user present a routine act parks and a critical act asks', () =>
{
    const run = present();
    assert.strictEqual(guardMode(run.input, run.env, 'routine'), 'park');
    assert.strictEqual(guardMode(run.input, run.env, 'critical'), 'ask');
});

test('guardMode: under auto-run with the user away a critical act parks, at the AWAY_AFTER_MS boundary', () =>
{
    const gone = away();
    assert.strictEqual(guardMode(gone.input, gone.env, 'critical'), 'park');
    assert.strictEqual(AWAY_AFTER_MS, 10 * MINUTE_MS);
    const cases: [number, string][] = [[AWAY_AFTER_MS - 5000, 'ask'], [AWAY_AFTER_MS, 'park'], [AWAY_AFTER_MS + 1000, 'park']];
    for (const [ageMs, want] of cases)
    {
        const run = autoRun(ageMs);
        assert.strictEqual(guardMode(run.input, run.env, 'critical'), want, `typed ${ageMs} ms ago`);
    }
});

test('guardMode: level low parks a critical act under auto-run at once, and asks without auto-run', () =>
{
    const run = present();
    assert.strictEqual(guardMode(run.input, { ...run.env, ALFRED_CODE_GUARD_LEVEL: 'low' }, 'critical'), 'park');
    assert.strictEqual(guardMode(plain(), { ALFRED_CODE_GUARD_LEVEL: 'low' }, 'critical'), 'ask');
});

test('guardLevel: high, low or medium; an unset, unknown or odd-cased value reads as its word or medium', () =>
{
    assert.strictEqual(guardLevel({}), 'medium');
    assert.strictEqual(guardLevel({ ALFRED_CODE_GUARD_LEVEL: 'x' }), 'medium');
    assert.strictEqual(guardLevel({ ALFRED_CODE_GUARD_LEVEL: 'MEDIUM' }), 'medium');
    assert.strictEqual(guardLevel({ ALFRED_CODE_GUARD_LEVEL: ' high ' }), 'high');
    assert.strictEqual(guardLevel({ ALFRED_CODE_GUARD_LEVEL: 'LOW' }), 'low');
    assert.strictEqual(guardLevel({ ALFRED_CODE_GUARD_LEVEL: '' }), 'medium');
});

test('guardMode: where nobody can answer, auto-run parks a routine act and no auto-run denies it', () =>
{
    const run = present();
    assert.strictEqual(guardMode(run.input, { ...run.env, ALFRED_CODE_UNATTENDED: '1' }, 'routine'), 'park');
    assert.strictEqual(guardMode(plain(), { ALFRED_CODE_UNATTENDED: '1' }, 'routine'), 'deny');
});

test('guardMode: level high gives today\'s result - ask where a person can answer, else deny - even for a route', () =>
{
    const high = { ALFRED_CODE_GUARD_LEVEL: 'high' };
    const run = present();
    assert.strictEqual(guardMode(run.input, { ...run.env, ...high }, 'route'), 'ask', 'auto-run, can ask');
    assert.strictEqual(guardMode(plain(), high, 'route'), 'ask', 'no auto-run, can ask');
    assert.strictEqual(guardMode(plain(), { ...high, ALFRED_CODE_GUARD_ASK: '0' }, 'route'), 'deny', 'cannot ask');
    assert.strictEqual(guardMode(plain({ permission_mode: 'dontAsk' }), high, 'route'), 'deny', 'dontAsk');
    assert.strictEqual(guardMode(run.input, { ...run.env, ...high }, 'routine'), 'ask', 'a routine act asks too');
});

test('classOf: an unknown class and a missing one read as routine', () =>
{
    assert.deepStrictEqual([...GUARD_CLASSES], ['route', 'critical', 'routine']);
    assert.ok(Object.isFrozen(GUARD_CLASSES));
    assert.strictEqual(classOf('x'), 'routine');
    assert.strictEqual(classOf(undefined), 'routine');
    for (const cls of GUARD_CLASSES) assert.strictEqual(classOf(cls), cls);
    const run = present();
    assert.strictEqual(guardMode(run.input, run.env, 'x'), 'park');
    assert.strictEqual(guardMode(run.input, run.env, undefined), 'park');
    assert.strictEqual(guardMode(plain(), {}, 'x'), 'ask');
});

test('awayNow: level low is away at once; else the user is away only past AWAY_AFTER_MS', () =>
{
    const here = present();
    assert.strictEqual(awayNow(here.input, here.env), false);
    assert.strictEqual(awayNow(here.input, { ...here.env, ALFRED_CODE_GUARD_LEVEL: 'low' }), true);
    const gone = away();
    assert.strictEqual(awayNow(gone.input, gone.env), true);
});

// An answered ask and a message typed mid-run are presence too: the newest typed row is half an hour old.
const stale = (rows: object[]) => { const run = autoRun(30 * MINUTE_MS); appendRows(String(run.input.transcript_path), rows); return run; };
const RESULT_TIMED_OUT = 'No response after 60s - the user may be away from keyboard';

test('awayNow: a recent answer of the user or a message typed mid-run is presence; nothing else is', () =>
{
    const table: ReadonlyArray<readonly [string, object[], boolean]> = [
        ['an answer 1 minute old, source user', answerRows(MINUTE_MS), false],
        ['source user_temporary', answerRows(MINUTE_MS, { source: 'user_temporary' }), false],
        ['source hook', answerRows(MINUTE_MS, { source: 'hook' }), true],
        ['no source', answerRows(MINUTE_MS, {}), true],
        ['11 minutes old', answerRows(11 * MINUTE_MS), true],
        ['an answer dated after now', answerRows(-5 * MINUTE_MS), true],
        ['closed by Claude Code, result text', answerRows(MINUTE_MS, { source: 'user', result: { answers: { 'Go on?': 'x' }, note: RESULT_TIMED_OUT } }), true],
        ['closed by Claude Code, afkTimeoutMs', answerRows(MINUTE_MS, { source: 'user', result: { answers: {}, afkTimeoutMs: 60000 } }), true],
        ['rejected: an error row with no answers', answerRows(MINUTE_MS, { source: 'user', error: true }), true],
        ['a result of a tool that is no ask', answerRows(MINUTE_MS, { source: 'user', tool: 'Bash' }), true],
        ['a result with no call in the transcript', answerRows(MINUTE_MS).slice(1), true],
        ['an answer on a meta row', answerRows(MINUTE_MS, { source: 'user', meta: true }), true],
        ['an answer on a sidechain row', answerRows(MINUTE_MS, { source: 'user', sidechain: true }), true],
        ['queued, a text part whose text is no string', [queuedRow(MINUTE_MS, { origin: 'human', prompt: [{ type: 'text', text: { a: 1 } }] })], true],
        ['an answer with no call, after a queued message', [queuedRow(2 * MINUTE_MS), ...answerRows(MINUTE_MS).slice(1)], false],
        ['a queued message 1 minute old, by the user', [queuedRow(MINUTE_MS)], false],
        ['a queued message with its prompt as blocks', [queuedRow(MINUTE_MS, { origin: 'human', prompt: [{ type: 'text', text: 'look' }] })], false],
        ['queued, 11 minutes old', [queuedRow(11 * MINUTE_MS)], true],
        ['queued, no origin', [queuedRow(MINUTE_MS, {})], true],
        ['queued, another agent', [queuedRow(MINUTE_MS, { origin: 'peer' })], true],
        ['queued, a task notice', [queuedRow(MINUTE_MS, { origin: 'task-notification', prompt: '<task-notification>done</task-notification>' })], true],
        ['queued, the harness text under a human origin', [queuedRow(MINUTE_MS, { origin: 'human', prompt: '<task-notification>done</task-notification>' })], true],
        ['queued, a local command output', [queuedRow(MINUTE_MS, { origin: 'human', prompt: '<bash-stdout>done</bash-stdout>' })], true],
        ['queued, blank text', [queuedRow(MINUTE_MS, { origin: 'human', prompt: '  ' })], true],
        ['queued, no prompt', [queuedRow(MINUTE_MS, { origin: 'human', prompt: undefined })], true],
        ['queued, a meta row', [queuedRow(MINUTE_MS, { origin: 'human', meta: true })], true],
        ['queued, a sidechain row', [queuedRow(MINUTE_MS, { origin: 'human', sidechain: true })], true],
    ];
    for (const [name, rows, gone] of table)
    {
        const run = stale(rows);
        assert.strictEqual(awayNow(run.input, run.env), gone, name);
        assert.strictEqual(guardMode(run.input, run.env, 'critical'), gone ? 'park' : 'ask', name);
        assert.strictEqual(guardMode(run.input, run.env, 'routine'), 'park', `${name}: a routine act parks`);
        assert.strictEqual(unattended(run.input, run.env), true, `${name}: unattended reads no answer`);
    }
});

test('awayNow: a torn row, a missing transcript and level low stay away', () =>
{
    const torn = stale([]);
    fs.appendFileSync(String(torn.input.transcript_path), '{"type":"user","toolUseResult":{"answers":\n{"type":"attachment","attachment":{"type":"queued_command"\n');
    assert.strictEqual(awayNow(torn.input, torn.env), true);
    assert.strictEqual(awayNow({ ...torn.input, transcript_path: path.join(TMP, 'none.jsonl') }, torn.env), true);
    const answered = stale(answerRows(MINUTE_MS));
    assert.strictEqual(awayNow(answered.input, { ...answered.env, ALFRED_CODE_GUARD_LEVEL: 'low' }), true);
});

test('awayNow: an answer far behind a long reply is still read', () =>
{
    const long = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(400 * 1024) }] } };
    const run = stale([...answerRows(MINUTE_MS), long]);
    assert.strictEqual(awayNow(run.input, run.env), false);
});

test('awayNow: an older queued message does not hide a newer answer whose call the narrow window does not hold', () =>
{
    const long = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(400 * 1024) }] } };
    const [call, answer] = answerRows(MINUTE_MS) as [object, object];
    const run = stale([call, long, queuedRow(11 * MINUTE_MS), answer]);
    assert.strictEqual(awayNow(run.input, run.env), false);
});

// A guard that runs past its timeout lets the call through, so the read stays linear. The control holds the same rows with a
// hook as their source, which are parsed and never looked up: the two differ by the lookup of each answer's call alone.
test('awayNow: thousands of answers with no call cost no more than the same rows a hook answered', () =>
{
    const orphans = (source: string) => Array.from({ length: 6000 }, () => ({ ...answerRows(MINUTE_MS, { source })[1], padding: 'x'.repeat(600) }));
    const timed = (source: string) =>
    {
        const run = stale(orphans(source));
        const at = performance.now();
        assert.strictEqual(awayNow(run.input, run.env), true, source);
        return performance.now() - at;
    };
    const control = timed('hook');
    const got = timed('user');
    assert.ok(got < 5 * control + 500, `${Math.round(got)} ms against ${Math.round(control)} ms`);
});

// ---- the typed present and away over the clock -----------------------------------------------------------------------------
const { parkAct, parkedFile } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
type Run = ReturnType<typeof autoRun>;
// A live run with the saved word; '' saves none, which is the clock.
function held(word: string, ageMs: number, extra: Payload = {}): Run
{
    const run = autoRun(ageMs, { tool_input: { command: 'git push' }, ...extra });
    const dir = path.join(run.env.CLAUDE_PROJECT_DIR, '.claude');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ...(word ? { ALFRED_CODE_AUTO_RUN_PRESENCE: word } : {}) } }));
    return run;
}
// The same call parked `ageMs` ago.
function parked(run: Run, ageMs = 5 * MINUTE_MS): Run
{
    parkAct(run.input, { guard: 'guard-x', cls: 'critical', reason: 'made up' }, run.env);
    const seen = `${parkedFile(run.input, run.env)}.seen`;
    const rows = fs.readFileSync(seen, 'utf8').split('\n').filter(Boolean).map((line) => JSON.stringify({ ...JSON.parse(line) as object, ts: new Date(Date.now() - ageMs).toISOString() }));
    fs.writeFileSync(seen, `${rows.join('\n')}\n`);
    return run;
}
const laterRow = (run: Run, content: string, ageMs = MINUTE_MS): Run => { appendRows(String(run.input.transcript_path), [typedRow(content, Date.now() - ageMs)]); return run; };
const later = (run: Run, rows: object[]): Run => { appendRows(String(run.input.transcript_path), rows); return run; };

test('guardMode: under the typed present the user is asked, what cannot be asked is denied, and nothing is parked', () =>
{
    const rows: ReadonlyArray<readonly [string, Payload, Record<string, string>, string, string]> = [
        ['critical', {}, {}, 'critical', 'ask'],
        ['routine', {}, {}, 'routine', 'ask'],
        ['critical, level low', {}, { ALFRED_CODE_GUARD_LEVEL: 'low' }, 'critical', 'ask'],
        ['routine, level low', {}, { ALFRED_CODE_GUARD_LEVEL: 'low' }, 'routine', 'ask'],
        ['critical, level high', {}, { ALFRED_CODE_GUARD_LEVEL: 'high' }, 'critical', 'ask'],
        ['route', {}, {}, 'route', 'deny'],
        ['dontAsk', { permission_mode: 'dontAsk' }, {}, 'critical', 'deny'],
        ['bypassPermissions', { permission_mode: 'bypassPermissions' }, {}, 'critical', 'deny'],
        ['a seat', { agent_id: 'a1' }, {}, 'routine', 'deny'],
        ['SubagentHandback', { tool_name: 'SubagentHandback' }, {}, 'critical', 'deny'],
        ['prompts switched off', {}, { ALFRED_CODE_GUARD_ASK: '0' }, 'routine', 'deny'],
        ['launched unattended: nobody is there', {}, { ALFRED_CODE_UNATTENDED: '1' }, 'critical', 'park'],
    ];
    for (const [name, extra, env, cls, want] of rows)
    {
        const run = held('present', 30 * MINUTE_MS, extra);
        assert.strictEqual(guardMode(run.input, { ...run.env, ...env }, cls), want, name);
    }
});

test('guardMode: under the typed away an act parked before the user\'s newest word is asked once they are back', () =>
{
    const NEW = MINUTE_MS;
    const rows: ReadonlyArray<readonly [string, () => Run, string, Record<string, string>, string]> = [
        ['away, a new prompt, never parked', () => held('away', NEW), 'critical', {}, 'park'],
        ['away, a new prompt, routine, never parked', () => held('away', NEW), 'routine', {}, 'park'],
        ['parked 5 minutes ago, a typed row 1 minute ago', () => parked(held('away', NEW)), 'critical', {}, 'ask'],
        ['the same, routine', () => parked(held('away', NEW)), 'routine', {}, 'ask'],
        ['after a queued human message', () => later(parked(held('away', 30 * MINUTE_MS)), [queuedRow(NEW)]), 'critical', {}, 'ask'],
        ['after an answered ask', () => later(parked(held('away', 30 * MINUTE_MS)), answerRows(NEW)), 'critical', {}, 'ask'],
        ['the newer word is auto-run on away alone', () => laterRow(parked(held('away', 30 * MINUTE_MS)), 'auto-run on away'), 'critical', {}, 'park'],
        ['the word is older than the park', () => parked(held('away', 9 * MINUTE_MS)), 'critical', {}, 'park'],
        ['level low', () => parked(held('away', NEW)), 'critical', { ALFRED_CODE_GUARD_LEVEL: 'low' }, 'park'],
        ['a seat', () => parked(held('away', NEW, { agent_id: 'a1' })), 'critical', {}, 'park'],
    ];
    for (const [name, make, cls, env, want] of rows)
    {
        const run = make();
        assert.strictEqual(guardMode(run.input, { ...run.env, ...env }, cls), want, name);
    }
});

test('guardMode: on without a word judges as before', () =>
{
    const rows: ReadonlyArray<readonly [string, () => Run, string, string]> = [
        ['an old prompt, critical', () => held('', 30 * MINUTE_MS), 'critical', 'park'],
        ['a new prompt, routine, parked before the word', () => parked(held('', MINUTE_MS)), 'routine', 'ask'],
        ['routine, never parked', () => held('', MINUTE_MS), 'routine', 'park'],
        ['routine, a switch typed alone after the park', () => laterRow(parked(held('', 30 * MINUTE_MS)), 'auto-run on'), 'routine', 'ask'],
        ['routine, an answer alone after the park', () => later(parked(held('', 30 * MINUTE_MS)), answerRows(MINUTE_MS)), 'routine', 'park'],
    ];
    for (const [name, make, cls, want] of rows)
    {
        const run = make();
        assert.strictEqual(guardMode(run.input, run.env, cls), want, name);
    }
});

test('guardMode: a plugin walk under auto-run asks the user, never parks', () =>
{
    const run = present({}, ['/alfred-code:update']);
    assert.strictEqual(guardMode(run.input, run.env, 'routine'), 'ask');
    assert.strictEqual(guardMode(run.input, run.env, 'critical'), 'ask');
});

test('guardMode: a SubagentHandback is denied under auto-run, never parked', () =>
{
    const run = present({ tool_name: 'SubagentHandback' });
    assert.strictEqual(guardMode(run.input, run.env, 'routine'), 'deny');
    assert.strictEqual(guardMode(run.input, run.env, 'critical'), 'deny');
});
