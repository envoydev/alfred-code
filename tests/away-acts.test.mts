// The one judge of a harmless act while the user is away (away-acts.mts): every way it can fail ends in a stop, its log and its ledger row,
// and the close that lists what it let pass (guard-stop-contract: doneActs, parkedHoldText, the Stop hook as a process). Made-up shapes only.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isolateHookSuite, verdictResult } from '../scripts/hook-test-env.mts';
import { HOOKS, saved, typedRow, world } from './away-acts-fixture.mts';
import type { AwayCall, AwayTools, AwayVerdict, DoneRow } from '../stack/hooks/away-acts-types.mts';
import type { StopContractContext } from '../stack/hooks/guard-stop-contract-context.mts';

// Registered first: the case folder is this process's cwd, and the suite's own cleanup removes it.
test.after(() => { process.chdir(os.homedir()); });
isolateHookSuite({ ownTmp: true });
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_')) delete process.env[key];
const require = createRequire(import.meta.url);
const W = world('away-acts-');

const P = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
const { judgeAway, settleAway } = require('../stack/hooks/away-acts.mts') as typeof import('../stack/hooks/away-acts.mts');
const log = require('../stack/hooks/away-acts-log.mts') as typeof import('../stack/hooks/away-acts-log.mts');
const close = require('../stack/hooks/guard-stop-contract-steps-3.mts') as typeof import('../stack/hooks/guard-stop-contract-steps-3.mts');
const words = require('../stack/hooks/guard-stop-contract-pending-constants.mts') as typeof import('../stack/hooks/guard-stop-contract-pending-constants.mts');
const parkedWords = require('../stack/hooks/guard-stop-contract-credentials-constants.mts') as typeof import('../stack/hooks/guard-stop-contract-credentials-constants.mts');
const away = require('../stack/hooks/away-acts-constants.mts') as typeof import('../stack/hooks/away-acts-constants.mts');
const layout = require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts');

const GUARD = 'alfred-code guard-cross-project-write';
const PASS = (): AwayVerdict => ({ answer: 'pass' });
const WHOLE = words.WHOLE_ANSWER;
let seq = 0;
type Input = Record<string, unknown>;

const callInput = (root: string, file: string, more: Input = {}): Input => ({
    session_id: `s${++seq}`, cwd: root, transcript_path: file, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `ls ../other-app/${seq}` }, tool_use_id: `u${seq}`, ...more,
});
const callOf = (input: Input, judge: (tools: AwayTools) => AwayVerdict = PASS, more: Partial<AwayCall> = {}): AwayCall =>
    ({ payload: input, guard: GUARD, kind: 'read', act: P.actOf(input), judge, ...more });
const judged = (call: AwayCall): AwayVerdict => { P.forgetPresence(); return judgeAway(call); };
const sessionFile = (input: Input, prefix: string): string => layout.statePath(String(input.cwd), 'sessions', `${prefix}${String(input.session_id)}.jsonl`);
const doneFile = (input: Input): string => sessionFile(input, 'AWAY-DONE-');
const lines = (file: string): Record<string, unknown>[] => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : []);
const ledger = (input: Input): Record<string, unknown>[] => lines(path.join(layout.statsPath(String(input.cwd), ['hook-blocks']), `${String(input.session_id)}.jsonl`));
const away_ = (): string => W.project(saved('away'));

// The variables of one row, set in this process as the hook would read them, then put back.
function under<T>(vars: Record<string, string>, read: () => T): T
{
    const before = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
    Object.assign(process.env, vars);
    try { return read(); }
    finally { for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}

// ---- who has a say ----------------------------------------------------------------------------------------------------------------
const walkRow = typedRow(1, '<command-message>alfred-code:init</command-message>\n<command-name>/alfred-code:init</command-name>');
interface Who { name: string; env?: Record<string, string>; root: () => string; file: () => string; want: 'pass' | 'stop' }
const WHO_ROWS: Who[] = [
    { name: 'away, a new prompt', root: away_, file: W.NEW, want: 'pass' },
    { name: 'away, level low', root: away_, file: W.NEW, env: { ALFRED_CODE_GUARD_LEVEL: 'low' }, want: 'pass' },
    { name: 'the clock, an old prompt', root: () => W.project(saved()), file: W.OLD, want: 'pass' },
    { name: 'the clock, a new prompt', root: () => W.project(saved()), file: W.NEW, want: 'stop' },
    { name: 'present, an old prompt', root: () => W.project(saved('present')), file: W.OLD, want: 'stop' },
    { name: 'level high', root: away_, file: W.NEW, env: { ALFRED_CODE_GUARD_LEVEL: 'high' }, want: 'stop' },
    { name: 'auto-run off', root: () => W.project(saved('away', '0')), file: W.OLD, want: 'stop' },
    { name: 'no saved mode', root: () => W.project(null), file: W.OLD, want: 'stop' },
    { name: 'a plugin walk', root: away_, file: () => W.transcript([walkRow]), want: 'stop' },
    { name: 'present, launched unattended', root: () => W.project(saved('present')), file: W.NEW, env: { ALFRED_CODE_UNATTENDED: '1' }, want: 'pass' },
    { name: 'the part switched off', root: away_, file: W.NEW, env: { ALFRED_CODE_HOOKS_OFF: 'permission-park:away-acts' }, want: 'stop' },
];
for (const row of WHO_ROWS)
{
    test(`judgeAway: ${row.name} -> ${row.want}`, () =>
    {
        const input = callInput(row.root(), row.file());
        let asked = 0;
        const said = under(row.env ?? {}, () => judged(callOf(input, () => { asked += 1; return { answer: 'pass' }; })));
        assert.strictEqual(said.answer, row.want);
        assert.strictEqual(lines(doneFile(input)).length, row.want === 'pass' ? 1 : 0, 'a line for a pass alone');
        assert.strictEqual(asked, row.want === 'pass' ? 1 : 0, 'the judge is asked only where it has a say');
    });
}

// A pass needs a transcript that shows the user gone: no reading is no pass, under a typed away as under the clock.
const written = (body: string): string => { const file = W.NEW(); fs.writeFileSync(file, body); return file; };
const assistantRow = { type: 'assistant', entrypoint: 'cli', timestamp: new Date(Date.now() - 60 * 60000).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } };
const torn = (): string => written(`${JSON.stringify(typedRow(11))}\n${JSON.stringify(typedRow(1)).slice(0, -3)}\n`);
const UNSEEN: [string, () => unknown, string[]?][] = [
    ['no transcript_path', () => undefined],
    ['a missing file', () => path.join(W.tmp, 'no-transcript.jsonl')],
    ['an empty file', () => written('')],
    ['a folder', () => W.tmp],
    ...(process.platform === 'win32' || process.getuid?.() === 0 ? [] : [['mode 0000', () => { const file = W.OLD(); fs.chmodSync(file, 0o000); return file; }] as [string, () => string]]),
    ['a torn row that holds a one-minute-old prompt', torn],
    ['assistant rows only', () => written(`${JSON.stringify(assistantRow)}\n`), ['the clock']],
    ['a plugin walk in a transcript that cannot be read', () => { const file = W.transcript([walkRow]); fs.rmSync(file); fs.mkdirSync(file); return file; }],
];
for (const [name, file, under_] of UNSEEN)
{
    for (const [mode, root] of [['a typed away', away_], ['the clock', () => W.project(saved())]] as [string, () => string][])
    {
        if (under_ && !under_.includes(mode)) continue;
        test(`no reading is no pass under ${mode}: ${name}`, () =>
        {
            const input = callInput(root(), W.NEW(), { transcript_path: file() });
            assert.strictEqual(judged(callOf(input)).answer, 'stop');
            assert.strictEqual(lines(doneFile(input)).length, 0);
        });
    }
}

test('the clock: a window with no typed row passes only where it starts the idle time ago', () =>
{
    // Longer than the widest window, so the prompt may lie further back.
    const big = (minutes: number): string =>
    {
        const one = JSON.stringify({ ...assistantRow, timestamp: new Date(Date.now() - minutes * 60000).toISOString(), pad: 'x'.repeat(100_000) });
        return written(`${Array.from({ length: 90 }, () => one).join('\n')}\n`);
    };
    assert.strictEqual(judged(callOf(callInput(W.project(saved()), big(20)))).answer, 'pass');
    assert.strictEqual(judged(callOf(callInput(W.project(saved()), big(1)))).answer, 'stop');
});

test('the clock: a message queued a minute ago says the user is there', () =>
{
    const queued = { type: 'attachment', entrypoint: 'cli', timestamp: new Date(Date.now() - 60000).toISOString(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: 'wait' } };
    const input = callInput(W.project(saved()), W.transcript([typedRow(11), queued]));
    assert.strictEqual(judged(callOf(input)).answer, 'stop');
});

const later = (row: object): object => ({ ...row, timestamp: new Date(Date.now() + 60 * 60000).toISOString() });
const queuedRow = { type: 'attachment', entrypoint: 'cli', attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: 'wait' } };
for (const [mode, root] of [['a typed away', away_], ['the clock', () => W.project(saved())]] as [string, () => string][])
{
    for (const [name, rows] of [['a message queued mid-turn', [typedRow(11), later(queuedRow)]], ['an assistant row', [typedRow(11), later(assistantRow)]], ['a typed row', [later(typedRow(1)), typedRow(11)]]] as [string, object[]][])
    {
        test(`a clock set back stops under ${mode}: ${name} later than now`, () =>
        {
            assert.strictEqual(judged(callOf(callInput(root(), W.transcript(rows)))).answer, 'stop');
        });
    }
}

test('under a typed away a setup walk whose own row is torn far back stops', () =>
{
    const filler = Array.from({ length: 50 }, () => JSON.stringify({ ...assistantRow, pad: 'x'.repeat(10_000) }));
    const body = [JSON.stringify(walkRow).slice(0, -3), ...filler].join('\n');
    assert.ok(body.length > 500_000);
    assert.strictEqual(judged(callOf(callInput(away_(), written(`${body}\n`)))).answer, 'stop');
    assert.strictEqual(judged(callOf(callInput(away_(), written(`${filler.join('\n')}\n`)))).answer, 'pass', 'the control');
});

test('the preset names that stop an act', () =>
{
    for (const name of ['GIT_DIR', 'GIT_CONFIG_GLOBAL', 'DOCKER_HOST', 'COMPOSE_FILE', 'TAR_OPTIONS', 'CURL_HOME', 'WGETRC', 'https_proxy', 'ALL_PROXY'])
        assert.ok(away.PRESET_STOPS.test(name), name);
    for (const name of ['GIT_EDITOR', 'GIT_PAGER', 'GIT_TERMINAL_PROMPT', 'GIT_AUTHOR_NAME', 'GIT_COMMITTER_EMAIL', 'PATH', 'HOME'])
        assert.ok(!away.PRESET_STOPS.test(name), name);
});

test('the ledger row of a pass holds the class of its kind', () =>
{
    const want = { read: 'routine', program: 'critical', 'data-file': 'critical', query: 'critical', discard: 'critical', prompt: 'routine' };
    for (const [kind, cls] of Object.entries(want))
    {
        const input = callInput(away_(), W.NEW());
        assert.strictEqual(judged(callOf(input, PASS, { kind: kind as AwayCall['kind'] })).answer, 'pass');
        assert.strictEqual(ledger(input)[0]?.cls, cls, kind);
    }
});

test('a row cut short before a pass is closed, so the new row stays whole', () =>
{
    const input = callInput(away_(), W.NEW());
    fs.mkdirSync(path.dirname(doneFile(input)), { recursive: true });
    fs.writeFileSync(doneFile(input), '{"act":"half');
    assert.strictEqual(judged(callOf(input)).answer, 'pass');
    const last = fs.readFileSync(doneFile(input), 'utf8').split('\n').filter(Boolean).pop() as string;
    assert.strictEqual((JSON.parse(last) as DoneRow).act, P.actOf(input));
});

test('one git call gets 2 s of the budget and is killed with a signal it cannot ignore', { skip: process.platform === 'win32' ? 'a shell shim is no git on Windows' : false }, () =>
{
    const bin = fs.mkdtempSync(path.join(W.tmp, 'shim-'));
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\ntrap \'\' TERM\nsleep 5\n', { mode: 0o755 });
    const root = away_();
    const from = performance.now();
    under({ PATH: `${bin}${path.delimiter}${process.env.PATH}` }, () => judged(callOf(callInput(root, W.NEW()), (tools) => { tools.git(root, ['status']); return { answer: 'pass' }; })));
    const took = performance.now() - from;
    assert.ok(took < 2700, `${took} ms`);
});

test('a pass writes one AWAY-DONE line and one ledger row with no command text', () =>
{
    const input = callInput(away_(), W.NEW(), { agent_id: undefined });
    assert.deepStrictEqual(judged(callOf(input)), { answer: 'pass' });
    const [row] = lines(doneFile(input));
    assert.deepStrictEqual({ ...row, ts: '' }, { ts: '', guard: GUARD, kind: 'read', agent: '', act: P.actOf(input), tool_use_id: input.tool_use_id });
    const [said, ...rest] = ledger(input);
    assert.deepStrictEqual(rest, []);
    assert.deepStrictEqual([said?.mode, said?.kind, said?.decision, said?.cls, said?.tool_use_id, said?.detail], ['probe', 'away-pass', 'pass', 'routine', input.tool_use_id, { act: 'read' }]);
    assert.ok(!JSON.stringify(said).includes('other-app'), 'the command is not in the ledger');
});

test('a seat passes, its line in the session\'s own file', () =>
{
    const main = callInput(away_(), W.NEW());
    judged(callOf(main));
    const seat = { ...main, agent_id: 'a1', tool_use_id: undefined };
    assert.strictEqual(judged(callOf(seat)).answer, 'pass');
    const rows = lines(doneFile(main));
    assert.deepStrictEqual(rows.map((row) => [row.agent, row.tool_use_id]), [['', main.tool_use_id], ['a1', '']]);
});

test('the AWAY-DONE line: a token shape is masked and the act is cut at 300', () =>
{
    const token = `ghp_${'A1'.repeat(18)}`;
    const input = callInput(away_(), W.NEW(), { tool_input: { command: `echo ${token} ${'x'.repeat(600)}` } });
    assert.strictEqual(judged(callOf(input)).answer, 'pass');
    const act = String(lines(doneFile(input))[0]?.act);
    assert.ok(act.includes('<redacted>') && !act.includes(token), act);
    assert.strictEqual(act.length, 300);
});

// ---- every failure is a stop ----------------------------------------------------------------------------------------------------
const BAD: [string, (tools: AwayTools) => unknown][] = [
    ['the judge throws', () => { throw new Error('boom'); }],
    ['it throws what is no error', () => { throw null; }],
    ['undefined', () => undefined],
    ['null', () => null],
    ['an empty object', () => ({})],
    ['a word', () => 'pass'],
    ['an unknown answer', () => ({ answer: 'allow' })],
    ['a promise of a pass', () => Promise.resolve({ answer: 'pass' })],
    ['a way with no text', () => ({ answer: 'way', way: ' ' })],
    ['a way that is no text', () => ({ answer: 'way', way: 7 })],
    ['an answer that throws when read', () => Object.defineProperty({}, 'answer', { get: () => { throw new Error('getter'); } })],
];
for (const [name, judge] of BAD)
{
    test(`judgeAway stops where ${name}`, () =>
    {
        const input = callInput(away_(), W.NEW());
        assert.strictEqual(judged(callOf(input, judge as (tools: AwayTools) => AwayVerdict)).answer, 'stop');
        assert.strictEqual(lines(doneFile(input)).length, 0);
    });
}

test('judgeAway never throws, on a payload of no use', () =>
{
    for (const payload of [null, undefined, 7, 'x', {}, { session_id: {}, cwd: 4 }])
        assert.strictEqual(judgeAway({ payload: payload as never, guard: GUARD, kind: 'read', act: '', judge: PASS }).answer, 'stop', JSON.stringify(payload));
});

test('tools.git answers for a repository and throws for a folder that is none, so the act stops', () =>
{
    const root = away_();
    const repo = fs.mkdtempSync(path.join(W.tmp, 'repo-'));
    spawnSync('git', ['init', '-q'], { cwd: repo });
    let top = '';
    const inRepo = judged(callOf(callInput(root, W.NEW()), (tools) => { top = tools.git(repo, ['rev-parse', '--show-toplevel']).trim(); return { answer: 'pass' }; }));
    assert.strictEqual(inRepo.answer, 'pass');
    assert.strictEqual(fs.realpathSync.native(top), repo);
    const none = fs.mkdtempSync(path.join(W.tmp, 'plain-'));
    for (const at of [none, path.join(none, 'not-there')])
        assert.strictEqual(judged(callOf(callInput(root, W.NEW()), (tools) => { tools.git(at, ['rev-parse', '--show-toplevel']); return { answer: 'pass' }; })).answer, 'stop', at);
});

test('a git that sleeps 5 s stops the act within 3.5 s', { skip: process.platform === 'win32' ? 'a shell shim is no git on Windows' : false }, () =>
{
    const bin = fs.mkdtempSync(path.join(W.tmp, 'shim-'));
    // No exec: the sleep is a child of the shim that holds its output open, as a git helper would.
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nsleep 5\necho late\n', { mode: 0o755 });
    const root = away_();
    const input = callInput(root, W.NEW());
    const from = performance.now();
    const said = under({ PATH: `${bin}${path.delimiter}${process.env.PATH}` }, () => judged(callOf(input, (tools) => { tools.git(root, ['status']); return { answer: 'pass' }; })));
    assert.strictEqual(said.answer, 'stop');
    assert.ok(performance.now() - from < 3500, `${performance.now() - from} ms`);
});

// A clock the case moves by hand: the judge's budget is read from it.
function fakeClock(t: TestContext): (ms: number) => void
{
    const real = performance.now.bind(performance);
    let ahead = 0;
    t.mock.method(performance, 'now', () => real() + ahead);
    return (ms) => { ahead += ms; };
}

test('a pass given after the budget is a stop, and no git starts past it', (t) =>
{
    const later = fakeClock(t);
    const input = callInput(away_(), W.NEW());
    assert.strictEqual(judged(callOf(input, () => { later(away.AWAY_BUDGET_MS); return { answer: 'pass' }; })).answer, 'stop');
    assert.strictEqual(lines(doneFile(input)).length, 0);
    const way = judged(callOf(callInput(away_(), W.NEW()), () => { later(away.AWAY_BUDGET_MS); return { answer: 'way', way: 'do it so' }; }));
    assert.strictEqual(way.answer, 'stop', 'a way too');
    let threw = false;
    judged(callOf(callInput(away_(), W.NEW()), (tools) => { later(away.AWAY_BUDGET_MS); try { tools.git(W.tmp, ['--version']); } catch { threw = true; } return { answer: 'stop', why: 'x' }; }));
    assert.ok(threw);
});

const BROKEN_STORE: [string, (input: Input) => void][] = [
    ['state/sessions is a file', (input) => { const dir = path.dirname(doneFile(input)); fs.mkdirSync(path.dirname(dir), { recursive: true }); fs.writeFileSync(dir, ''); }],
    ['the done file is a folder', (input) => { fs.mkdirSync(doneFile(input), { recursive: true }); }],
    ...(process.platform === 'win32' ? [] : [
        ['the done file is a link to nowhere that keeps a line', (input: Input) => { fs.mkdirSync(path.dirname(doneFile(input)), { recursive: true }); fs.symlinkSync('/dev/null', doneFile(input)); }] as [string, (input: Input) => void],
    ]),
    ...(process.getuid && process.getuid() !== 0 ? [
        ['state/sessions is read-only', (input: Input) => { const dir = path.dirname(doneFile(input)); fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o500); }] as [string, (input: Input) => void],
    ] : []),
];
for (const [name, breakIt] of BROKEN_STORE)
{
    test(`a pass that cannot be logged is a stop: ${name}`, () =>
    {
        const input = callInput(away_(), W.NEW());
        breakIt(input);
        assert.strictEqual(judged(callOf(input)).answer, 'stop');
        assert.strictEqual(ledger(input).length, 0, 'no ledger row for an act that did not pass');
    });
}

test('a call with no session or no act is not logged, so it stops', () =>
{
    for (const more of [{ session_id: undefined }, { session_id: '' }, { tool_name: undefined, tool_input: null }])
    {
        const input = callInput(away_(), W.NEW(), more);
        assert.strictEqual(judged(callOf(input)).answer, 'stop', JSON.stringify(more));
    }
});

test('a lost ledger row does not stop a logged act', () =>
{
    const input = callInput(away_(), W.NEW());
    const dir = layout.statsPath(String(input.cwd), ['hook-blocks']);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.writeFileSync(dir, '');
    assert.strictEqual(judged(callOf(input)).answer, 'pass');
    assert.strictEqual(lines(doneFile(input)).length, 1);
});

test('parallel calls keep whole lines', async () =>
{
    const input = callInput(away_(), W.NEW());
    const script = path.join(W.tmp, 'one-pass.mts');
    fs.writeFileSync(script, `const [module, raw] = process.argv.slice(2);
const { noteDone } = await import(module);
const input = JSON.parse(raw);
for (let i = 0; i < 40; i += 1) if (!noteDone({ payload: input, guard: 'g', kind: 'read', act: '', judge: () => ({ answer: 'pass' }) }, process.env)) process.exit(1);
`);
    const module = pathToFileURL(path.join(HOOKS, 'away-acts-log.mts')).href;
    const raw = JSON.stringify({ ...input, tool_input: { command: 'y'.repeat(5000) } });
    const codes = await Promise.all([0, 1].map(() => new Promise<number | null>((done) => { spawn(process.execPath, [script, module, raw], { stdio: 'ignore' }).on('close', done); })));
    assert.deepStrictEqual(codes, [0, 0]);
    assert.strictEqual(lines(doneFile(input)).length, 80, 'every line parses');
});

// ---- ways and keys ----------------------------------------------------------------------------------------------------------------
const WAY: AwayVerdict = { answer: 'way', way: 'copy it into the scratchpad first', unless: 'k1', note: 'k1' };

test('one act gets one way: the same call again stops', () =>
{
    const input = callInput(away_(), W.NEW());
    assert.deepStrictEqual(judged(callOf(input, () => WAY)), WAY);
    assert.strictEqual(judged(callOf(input, () => WAY)).answer, 'stop');
    assert.strictEqual(judged(callOf({ ...input, session_id: 'other' }, () => WAY)).answer, 'way', 'a key is the session\'s');
    assert.strictEqual(lines(doneFile(input)).length, 0, 'a way is no pass');
    const [row] = lines(sessionFile(input, 'AWAY-WAYS-'));
    assert.match(String(row?.key), /^[0-9a-f]{64}$/);
});

test('a stop keeps its note, so a later way for that key is refused', () =>
{
    const input = callInput(away_(), W.NEW());
    assert.strictEqual(judged(callOf(input, () => ({ answer: 'stop', why: 'x', note: 'k1' }))).answer, 'stop');
    assert.strictEqual(judged(callOf(input, () => WAY)).answer, 'stop');
});

test('a way whose note cannot be written, or whose keys cannot be read, is a stop', () =>
{
    const input = callInput(away_(), W.NEW());
    fs.mkdirSync(sessionFile(input, 'AWAY-WAYS-'), { recursive: true });
    assert.strictEqual(judged(callOf(input, () => WAY)).answer, 'stop');
    assert.strictEqual(judged(callOf(input, () => ({ answer: 'way', way: 'w', unless: 'k2' }))).answer, 'stop', 'nothing can say the way was not given');
    assert.strictEqual(judged(callOf(input, () => ({ answer: 'way', way: 'w', note: 'k2' }))).answer, 'stop');
});

test('clearDone removes the rows up to a time and keeps a later one', () =>
{
    const input = callInput(away_(), W.NEW());
    const file = doneFile(input);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(row('a', { ts: '2026-01-01T00:00:00.000Z' }))}\n${JSON.stringify(row('b', { ts: '2026-01-01T00:00:02.000Z' }))}\n{"torn`);
    assert.deepStrictEqual(log.doneRows(input, process.env).map((r) => r.act), ['a', 'b']);
    log.clearDone(input, process.env, Date.parse('2026-01-01T00:00:01.000Z'));
    assert.deepStrictEqual(log.doneRows(input, process.env).map((r) => r.act), ['b']);
    log.clearDone(input, process.env);
    assert.ok(!fs.existsSync(file));
});

// ---- settleAway, as a guard's process calls it ----------------------------------------------------------------------------------
function settled(input: Input, said: AwayVerdict): { status: number | null; stdout: string }
{
    const script = path.join(W.tmp, `settle-${++seq}.mts`);
    fs.writeFileSync(script, `const { settleAway } = await import(${JSON.stringify(pathToFileURL(path.join(HOOKS, 'away-acts.mts')).href)});
const input = ${JSON.stringify(input)};
const passed = settleAway({ payload: input, guard: ${JSON.stringify(GUARD)}, kind: 'read', act: 'x', judge: () => (${JSON.stringify(said)}) });
process.stdout.write(passed ? '' : 'BLOCKS AS TODAY');
`);
    const run = spawnSync(process.execPath, [script], { encoding: 'utf8', cwd: W.tmp, env: { ...process.env } });
    return { status: run.status, stdout: run.stdout };
}

test('settleAway: a pass is silent, a stop is the guard\'s own block, a way is a deny that names it', () =>
{
    const root = away_();
    assert.deepStrictEqual(settled(callInput(root, W.NEW()), { answer: 'pass' }), { status: 0, stdout: '' });
    assert.deepStrictEqual(settled(callInput(root, W.NEW()), { answer: 'stop', why: 'x' }), { status: 0, stdout: 'BLOCKS AS TODAY' });
    const way = settled(callInput(root, W.NEW()), { answer: 'way', way: 'copy it into the scratchpad first' });
    assert.strictEqual(way.status, 0);
    const out = (JSON.parse(way.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }).hookSpecificOutput;
    assert.strictEqual(out.permissionDecision, 'deny');
    assert.ok(out.permissionDecisionReason.includes(`${GUARD}: not done this way while the user is away. copy it into the scratchpad first`), out.permissionDecisionReason);
    P.forgetPresence();
    assert.strictEqual(settleAway(callOf(callInput(root, W.NEW()), () => { throw new Error('x'); })), false);
});

// ---- the close --------------------------------------------------------------------------------------------------------------------
const PLAIN = 'Result: done.\nProgress: 3/3';
const at = (minutes: number): string => new Date(Date.now() - minutes * 60000).toISOString();
function row(act: string, more: Partial<DoneRow> = {}): DoneRow
{
    return { ts: at(5), guard: GUARD, kind: 'read', agent: '', act, tool_use_id: '', ...more };
}
interface Run { input: Input; ctx: StopContractContext; hold: (text?: string) => string; named: () => string[] }
function runOf(word: string | undefined, done: DoneRow[] = [], parked: Record<string, unknown>[] = [], rows: object[] = [typedRow(1)]): Run
{
    const root = W.project(saved(word));
    const input: Input = { session_id: `c${++seq}`, cwd: root, transcript_path: W.transcript(rows), hook_event_name: 'Stop' };
    const write = (file: string, list: object[]): void =>
    {
        if (!list.length) return;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${list.map((r) => JSON.stringify(r)).join('\n')}\n`);
    };
    write(doneFile(input), done);
    write(P.parkedFile(input, process.env) as string, parked);
    const ctx = { payload: input, runMarkerOf: () => null, stampOf: () => null } as unknown as StopContractContext;
    return {
        input, ctx,
        hold: (text = PLAIN) => { P.forgetPresence(); return close.parkedHoldText(ctx, input as never, text); },
        named: () => { P.forgetPresence(); return close.doneActs(ctx, input as never).map((r) => r.act); },
    };
}
const parkedRow = (act: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ ts: at(4), run: 'session:x', guard: GUARD, cls: 'routine', tool: 'Bash', act, reason: 'x', tool_use_id: '', agent: '', ...more });
const count = (text: string, part: string): number => text.split(part).length - 1;

test('a close with done rows and no list is held with them', () =>
{
    const run = runOf('away', [row('cat ../other-app/a.txt')]);
    const text = run.hold();
    assert.ok(text.includes(`${away.DONE_LEAD}\n- cat ../other-app/a.txt (${GUARD})`), text);
    assert.ok(text.startsWith(WHOLE), text);
    assert.ok(!text.includes(parkedWords.PARKED_LEAD), text);
});

test('45 done rows -> one hold of 40 lines and a count', () =>
{
    const run = runOf('away', Array.from({ length: 45 }, (_v, i) => row(`ls ../other-app/${i}`, { tool_use_id: `t${i}` })));
    const text = run.hold();
    assert.strictEqual(text.split('\n').filter((line) => line.startsWith('- ls ')).length, 40, text);
    assert.ok(text.includes('\n- and 5 more'), text);
});

// Two acts whose first 80 characters are the same: a line names the one it holds whole.
const DEEP = `cat ../other-app/${'d'.repeat(86)}`;
const listOf = (...acts: string[]): string => `${PLAIN}\n\n${away.DONE_LEAD}\n${acts.map((act) => `- ${act} (${GUARD})`).join('\n')}`;
for (const [name, first, second] of [['the longer second', `${DEEP}/a.ts`, `${DEEP}/second-file.ts`], ['the shorter second', `${DEEP}/second-file.ts`, `${DEEP}/a.ts`]] as const)
{
    test(`two long acts, ${name}: the first list word for word leaves the second listed`, () =>
    {
        const run = runOf('away', [row(first, { tool_use_id: 'a' })]);
        assert.ok(run.hold().includes(first));
        fs.appendFileSync(doneFile(run.input), `${JSON.stringify(row(second, { tool_use_id: 'b' }))}\n`);
        const text = run.hold(listOf(first));
        assert.ok(text.includes(`- ${second} (${GUARD})`) && !text.includes(`- ${first} (`), text);
        assert.deepStrictEqual(run.named(), [second]);
    });
}

test('a long act cut short in the close is named only where one act fits the cut', () =>
{
    const one = runOf('away', [row(`${DEEP}/a.ts`)]);
    assert.strictEqual(one.hold(listOf(`${DEEP}...`)), '');
    const two = runOf('away', [row(`${DEEP}/a.ts`, { tool_use_id: 'a' }), row(`${DEEP}/b.ts`, { tool_use_id: 'b' })]);
    assert.ok(two.hold(listOf(`${DEEP}...`)).includes(`${DEEP}/a.ts`));
    assert.deepStrictEqual(two.named(), [`${DEEP}/a.ts`, `${DEEP}/b.ts`]);
});

test('the line of an act already cleared names no other act that opens alike', () =>
{
    const run = runOf('away', [row(`${DEEP}/a.ts`, { tool_use_id: 'a' })]);
    assert.strictEqual(run.hold(listOf(`${DEEP}/a.ts`)), '');
    fs.writeFileSync(doneFile(run.input), `${JSON.stringify(row(`${DEEP}/second-file.ts`, { tool_use_id: 'b' }))}\n`);
    assert.ok(run.hold(listOf(`${DEEP}/a.ts`)).includes(`- ${DEEP}/second-file.ts (${GUARD})`));
    assert.deepStrictEqual(run.named(), [`${DEEP}/second-file.ts`]);
});

for (const mark of ['...', '\u2026', ' [...]'])
{
    test(`a line cut with '${mark}' after 90 characters names its one act`, () =>
    {
        const run = runOf('away', [row(`${DEEP}/a.ts`)]);
        assert.strictEqual(run.hold(`${PLAIN}\n${away.DONE_LEAD}\n- ${DEEP.slice(0, 90)}${mark} (${GUARD})`), '');
    });
}

test('a line that stops short of 80 characters, or goes on differently, names no long act', () =>
{
    for (const said of [`${DEEP.slice(0, 79)}...`, `${DEEP}/b.ts (${GUARD})`, `${DEEP.slice(0, 90)} and more`])
    {
        const run = runOf('away', [row(`${DEEP}/a.ts`)]);
        assert.ok(run.hold(listOf(said).replace(` (${GUARD})`, '')).includes(`${DEEP}/a.ts`), said);
    }
});

// 30 lines of 299 characters join to 8999.
for (const [name, longer, shown] of [['one under', 0, 30], ['one over', 2, 29]] as const)
{
    test(`a list of 9,000 characters, ${name}: ${shown} lines`, () =>
    {
        const size = 299 - GUARD.length - 5;
        const rows = Array.from({ length: 30 }, (_v, i) => row(`ls ../${String(i).padStart(2, '0')}`.padEnd(size + (i === 29 ? longer : 0), 'x'), { tool_use_id: `t${i}` }));
        const text = runOf('away', rows).hold();
        const list = text.split('\n').filter((line) => line.startsWith('- ls '));
        assert.strictEqual(list.length, shown, text);
        assert.strictEqual(list.join('\n').length, shown === 30 ? 8999 : 29 * 300 - 1);
        assert.strictEqual(text.includes('\n- and 1 more'), shown === 29, text);
    });
}

test('a second guard\'s line of one long act names no other act', () =>
{
    const run = runOf('away', [row(`${DEEP}/long-name.ts`, { tool_use_id: 'a' }), row(`${DEEP}/b.ts`, { tool_use_id: 'b' })]);
    run.hold(listOf(`${DEEP}/long-name.ts`, `${DEEP}/long-name.ts`));
    assert.deepStrictEqual(run.named(), [`${DEEP}/b.ts`]);
});

test('two long acts with one listed text are one line, and that line clears both', () =>
{
    const run = runOf('away', [row(`${DEEP}/a.ts`, { tool_use_id: 'a' }), row(`${DEEP}/a.ts`, { tool_use_id: 'b' })]);
    assert.strictEqual(run.hold(listOf(`${DEEP}/a.ts`) + ' - 2 times'), '');
    assert.ok(!fs.existsSync(doneFile(run.input)));
});

test('a close that names every done act is not asked, and clears its rows', () =>
{
    const run = runOf('away', [row('cat ../other-app/a.txt'), row('ls ../other-app', { tool_use_id: 'b' })]);
    assert.strictEqual(run.hold(`${PLAIN}\n\n**Done alone while you were away:**\n- cat ../other-app/a.txt\n- ls ../other-app`), '');
    assert.ok(!fs.existsSync(doneFile(run.input)));
});

test('a done act the list does not name is asked for again', () =>
{
    const run = runOf('away', [row('ls ../one', { tool_use_id: 'a' })]);
    const first = `${PLAIN}\n\n${away.DONE_LEAD}\n- ls ../one (${GUARD})`;
    fs.appendFileSync(doneFile(run.input), `${JSON.stringify(row('ls ../two', { tool_use_id: 'b' }))}\n`);
    const text = run.hold(first);
    assert.ok(text.includes(`${away.DONE_LEAD}\n- ls ../two (${GUARD})`) && !text.includes('- ls ../one'), text);
    assert.deepStrictEqual(run.named(), ['ls ../two']);
    const both = runOf('away', [row('ls ../one', { tool_use_id: 'a' }), row('ls ../two', { tool_use_id: 'b' })]);
    assert.strictEqual(both.hold(`${first}\n- ls ../two (${GUARD})`), '');
    assert.ok(!fs.existsSync(doneFile(both.input)));
});

test('a list that says nothing clears nothing while rows are open', () =>
{
    const run = runOf('away', [row('ls ../one')]);
    assert.ok(run.hold(`${PLAIN}\n${away.DONE_LEAD} nothing`).includes('- ls ../one'));
    assert.ok(fs.existsSync(doneFile(run.input)));
});

test('an act that opens another\'s text is named by its own line alone', () =>
{
    const run = runOf('away', [row('ls ../a', { tool_use_id: 'a' }), row('ls ../a/b', { tool_use_id: 'b' })]);
    const text = run.hold(`${PLAIN}\n${away.DONE_LEAD}\n- ls ../a/b (${GUARD})`);
    assert.ok(text.includes(`- ls ../a (${GUARD})`), text);
});

test('the done list ends at a label: a parked act right under it is parked, and a label-shaped act stays in it', () =>
{
    const act = 'rm -rf ../other-app/build';
    const listed = `${away.DONE_LEAD}\n- Grep TODO: x (${GUARD})\n- Left for you: ${act}`;
    const run = runOf('away', [row('Grep TODO: x')], [parkedRow(act)]);
    assert.strictEqual(run.hold(`${PLAIN}\n${listed}`), '');
});

test('control characters are taken out of a listed line', () =>
{
    const bad = '\u001b\u000b\u0085\u2028\u2029\u0007\u009b';
    const run = runOf('away', [row(`ls${bad}../x`)], [parkedRow(`rm${bad}../y`)]);
    const text = run.hold();
    assert.ok(text.includes('- ls') && text.includes('- rm'), text);
    assert.ok(!/[^\P{Cc}\n]|[\p{Zl}\p{Zp}]/u.test(text), JSON.stringify(text));
});

test('two acts that give one line are one line with their count', () =>
{
    const run = runOf('away', [row('ls ../one', { tool_use_id: 'a' }), row('ls ../one', { tool_use_id: 'b' }), row('ls\u001b../two', { tool_use_id: 'c' }), row('ls ../two', { tool_use_id: 'd' })]);
    const text = run.hold();
    assert.ok(text.includes(`- ls ../one (${GUARD}) - 2 times`) && text.includes(`- ls ../two (${GUARD}) - 2 times`), text);
    assert.strictEqual(count(text, '- ls ../'), 2, text);
});

test('a row passed after the hold stays, though the close names its act', () =>
{
    const run = runOf('away', [row('ls ../one', { tool_use_id: 'a' })]);
    fs.writeFileSync(P.parkedHeldFile(run.input, process.env) as string, at(4));
    fs.appendFileSync(doneFile(run.input), `${JSON.stringify(row('ls ../one', { ts: at(2), tool_use_id: 'b' }))}\n`);
    close.parkedOnHeldPass(run.ctx, run.input as never, `${away.DONE_LEAD}\n- ls ../one (${GUARD})`);
    assert.deepStrictEqual(lines(doneFile(run.input)).map((r) => r.tool_use_id), ['b']);
});

for (const word of ['present', 'away', undefined])
{
    test(`${word ?? 'a bare on'}: WHOLE_ANSWER stands once, with parked rows, done rows or both`, () =>
    {
        const done = [row('cat ../other-app/a.txt')];
        const parked = [parkedRow('rm -rf ../other-app/build')];
        for (const [d, p] of [[done, []], [[], parked], [done, parked]] as [DoneRow[], Record<string, unknown>[]][])
        {
            const text = runOf(word, d, p).hold();
            assert.strictEqual(count(text, WHOLE), 1, text);
            assert.strictEqual(text.includes(away.DONE_LEAD), d.length > 0, text);
            assert.strictEqual(text.includes(parkedWords.PARKED_LEAD), p.length > 0, text);
        }
    });
}

test('with the mode off, or on without a word, the text for parked rows is today\'s, letter for letter (pin)', () =>
{
    const act = 'rm -rf ../other-app/build';
    const today = `${parkedWords.PARKED_LEAD}\n- ${act} (${GUARD})\n${WHOLE} ${parkedWords.PARKED_TAIL}`;
    assert.strictEqual(runOf(undefined, [], [parkedRow(act)]).hold(), today, 'on without a word');
    const off = runOf(undefined, [], [parkedRow(act)]);
    fs.writeFileSync(path.join(String(off.input.cwd), '.claude', 'settings.local.json'), JSON.stringify({ env: saved('away', '0') }));
    assert.strictEqual(off.hold(), today, 'off');
});

test('parked rows close in the present tail under present, else in today\'s tail', () =>
{
    const parked = [parkedRow('rm -rf ../other-app/build')];
    assert.ok(runOf('present', [], parked).hold().endsWith(words.PARKED_TAIL_PRESENT));
    assert.ok(runOf(undefined, [], parked).hold().endsWith(parkedWords.PARKED_TAIL), 'a bare on (pin)');
    assert.ok(runOf('away', [], parked).hold().includes(`${parkedWords.PARKED_TAIL}\nAdd this line to the close: ${away.WAY_OUT}`), 'away: the tail, then the way out');
    const unattended = under({ ALFRED_CODE_UNATTENDED: '1' }, () => runOf('present', [], parked).hold());
    assert.ok(unattended.endsWith(parkedWords.PARKED_TAIL), 'present that nobody can answer');
});

test('the way out stands under a typed away alone, and only beside a list', () =>
{
    const done = [row('cat ../other-app/a.txt')];
    assert.ok(runOf('away', done).hold().endsWith(away.WAY_OUT));
    assert.ok(!runOf(undefined, done, [], [typedRow(11)]).hold().includes(away.WAY_OUT), 'the clock');
    assert.ok(!runOf('away', done).hold(`${PLAIN}\nTo be asked instead: type auto-run on present.`).includes(away.WAY_OUT));
    assert.strictEqual(runOf('away').hold(), '');
});

test('no rows -> nothing (pin)', () =>
{
    assert.strictEqual(runOf('away').hold(), '');
    assert.strictEqual(runOf(undefined).hold(), '');
});

test('a Left for you above the done list keeps its reading, and a parked act in the done list alone is still asked for', () =>
{
    const act = 'rm -rf ../other-app/build';
    const run = runOf('away', [row('cat ../other-app/a.txt')], [parkedRow(act)]);
    assert.strictEqual(run.hold(`${PLAIN}\nLeft for you:\n- ${act}\n\n${away.DONE_LEAD}\n- cat ../other-app/a.txt (${GUARD})`), '');
    const twice = runOf('away', [row(act, { tool_use_id: 'first', ts: at(6) })], [parkedRow(act, { tool_use_id: 'second' })]);
    assert.ok(twice.hold(`${PLAIN}\nLeft for you: none\n\n${away.DONE_LEAD}\n- ${act} (${GUARD})`).includes(parkedWords.PARKED_LEAD));
});

// ---- what the done list may name ------------------------------------------------------------------------------------------------
const ACT = 'cat ../other-app/a.txt';
const hookBlocks = (run: Run, list: Record<string, unknown>[]): void =>
{
    const file = path.join(layout.statsPath(String(run.input.cwd), ['hook-blocks']), `${String(run.input.session_id)}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${list.map((r) => JSON.stringify(r)).join('\n')}\n`);
};
const resultRow = (id: string, content: string, more: Record<string, unknown> = {}): object =>
    ({ type: 'user', timestamp: at(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] }, ...more });
const CLASSIFIER = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: x';
const USER_NO = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit).';
const a = [row(ACT, { tool_use_id: 'a' })];
const own = (ts: string, more: Record<string, unknown> = {}) => [parkedRow(ACT, { guard: 'permission-park', ts, ...more })];
interface Named { name: string; done: DoneRow[]; parked?: Record<string, unknown>[]; blocks?: Record<string, unknown>[]; rows?: object[]; want: string[] }
const NAMED: Named[] = [
    { name: 'a parked row with its id', done: a, parked: [parkedRow('other', { tool_use_id: 'a' })], want: [] },
    ...['deny', 'park', 'ask'].map((decision) => ({ name: `a ${decision} block of its call`, done: a, blocks: [{ tool_use_id: 'a', decision }], want: [] })),
    { name: 'an old ask row of its call', done: a, blocks: [{ tool_use_id: 'a', mode: 'ask' }], want: [] },
    { name: 'a block row with no decision', done: a, blocks: [{ tool_use_id: 'a', reason: 'x' }], want: [] },
    { name: 'measurements of its call', done: a, blocks: [{ tool_use_id: 'a', mode: 'probe', kind: 'away-pass', decision: 'pass' }, { tool_use_id: 'a', mode: 'probe' }], want: [ACT] },
    { name: 'a permission park of the same act at its time or later', done: a, parked: own(at(4)), want: [] },
    { name: 'the same park before it', done: a, parked: own(at(6)), want: [ACT] },
    { name: 'the classifier denied it', done: a, rows: [resultRow('a', CLASSIFIER)], want: [] },
    { name: 'the classifier denial by its kind', done: a, rows: [resultRow('a', 'denied', { toolDenialKind: 'automode-blocked' })], want: [] },
    { name: 'the user said No', done: a, rows: [resultRow('a', USER_NO)], want: [] },
    { name: 'it ran and failed', done: a, rows: [resultRow('a', 'exit 1')], want: [ACT] },
    { name: 'another call\'s denial', done: a, rows: [resultRow('b', CLASSIFIER)], want: [ACT] },
    { name: 'two guards, one call', done: [...a, row('Read x', { tool_use_id: 'a', guard: 'alfred-code guard-data-class' })], want: [ACT] },
    { name: 'a guard\'s row and permission-park\'s of one act', done: [...a, row(ACT, { guard: 'permission-park' })], want: [ACT] },
    { name: 'a permission-park row', done: [row(ACT, { guard: 'permission-park' })], parked: own(at(4)), want: [ACT] },
    { name: 'another guard\'s row with no id, parked later', done: [row(ACT)], parked: [parkedRow(ACT)], want: [] },
    { name: 'another guard\'s row with no id, parked nowhere', done: [row(ACT)], want: [ACT] },
];
for (const c of NAMED)
{
    test(`the done list: ${c.name} -> ${c.want.length ? 'listed' : 'left out'}`, () =>
    {
        const run = runOf('away', c.done, c.parked ?? [], [typedRow(10), ...(c.rows ?? [])]);
        if (c.blocks) hookBlocks(run, c.blocks);
        assert.deepStrictEqual(run.named(), c.want);
    });
}

test('the done list: a ledger and a transcript that cannot be read leave the act listed', () =>
{
    const run = runOf('away', a);
    const file = path.join(layout.statsPath(String(run.input.cwd), ['hook-blocks']), `${String(run.input.session_id)}.jsonl`);
    fs.mkdirSync(file, { recursive: true });
    fs.rmSync(String(run.input.transcript_path));
    assert.deepStrictEqual(run.named(), [ACT]);
});

test('a seat\'s close names nothing', () =>
{
    const run = runOf('away', a);
    assert.deepStrictEqual(close.doneActs(run.ctx, { ...run.input, agent_id: 'a1' } as never), []);
});

// ---- the Stop hook as a process -------------------------------------------------------------------------------------------------
const stop = (run: Run, text: string, extra: Input = {}) => verdictResult(spawnSync(process.execPath, [path.join(HOOKS, 'guard-stop-contract.js')], {
    input: JSON.stringify({ ...run.input, last_assistant_message: text, background_tasks: [], ...extra }),
    encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: String(run.input.cwd) },
}));
const CLOSE = 'The two failing cases are fixed.';

test('Stop: done rows and no list in the close -> held once with the list, the held pass that prints it clears them', () =>
{
    const run = runOf('away', [row(ACT, { tool_use_id: 'a' })]);
    const held = stop(run, CLOSE);
    assert.strictEqual(held.status, 2, held.stderr);
    assert.strictEqual(count(held.stderr, WHOLE), 1, held.stderr);
    assert.ok(held.stderr.includes(`- ${ACT} (${GUARD})`), held.stderr);
    assert.ok(fs.existsSync(doneFile(run.input)), 'the rows stay until the held pass');
    const pass = stop(run, `${CLOSE}\n\n${away.DONE_LEAD}\n- ${ACT} (${GUARD})`, { stop_hook_active: true });
    assert.strictEqual(pass.status, 0, pass.stderr);
    assert.ok(!fs.existsSync(doneFile(run.input)), 'cleared');
});

test('Stop: a close with the label passes and clears the done rows', () =>
{
    const run = runOf('away', [row(ACT, { tool_use_id: 'a' })]);
    const r = stop(run, `${CLOSE}\n\n${away.DONE_LEAD}\n- ${ACT} (${GUARD})`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(doneFile(run.input)));
});

test('a held pass with no mark keeps the done rows its text lacks, and clears them once it names them', () =>
{
    const run = runOf('away', [row(ACT, { tool_use_id: 'a' })]);
    close.parkedOnHeldPass(run.ctx, run.input as never, CLOSE);
    assert.ok(fs.existsSync(doneFile(run.input)));
    close.parkedOnHeldPass(run.ctx, run.input as never, `${CLOSE}\n${away.DONE_LEAD} none left`);
    assert.ok(fs.existsSync(doneFile(run.input)), 'a label alone names nothing');
    close.parkedOnHeldPass(run.ctx, run.input as never, `${CLOSE}\n${away.DONE_LEAD}\n- ${ACT} (${GUARD})`);
    assert.ok(!fs.existsSync(doneFile(run.input)));
});

test('Stop: no row of either kind -> passes and writes no list (pin)', () =>
{
    const run = runOf('away');
    const r = stop(run, CLOSE);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(doneFile(run.input)) && !fs.existsSync(String(P.parkedHeldFile(run.input, process.env))));
});

test('Stop: with every away module absent or broken the parked list is asked as before', () =>
{
    for (const how of ['absent', 'throwing'])
    {
        const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(W.tmp, 'copy-')));
        const hooks = path.join(tree, 'stack', 'hooks');
        fs.cpSync(HOOKS, hooks, { recursive: true });
        fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
        for (const name of fs.readdirSync(hooks).filter((n) => n.startsWith('away-acts')))
        {
            if (how === 'absent') fs.rmSync(path.join(hooks, name));
            else fs.writeFileSync(path.join(hooks, name), 'throw new Error("x");\n');
        }
        const run = runOf('away', [row(ACT, { tool_use_id: 'a' })], [parkedRow('rm -rf ../other-app/build')]);
        const r = spawnSync(process.execPath, [path.join(hooks, 'guard-stop-contract.js')], {
            input: JSON.stringify({ ...run.input, last_assistant_message: CLOSE, background_tasks: [] }),
            encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: String(run.input.cwd) },
        });
        assert.strictEqual(r.status, 2, `${how}: ${r.stderr}`);
        assert.ok(r.stderr.includes('rm -rf ../other-app/build'), `${how}: ${r.stderr}`);
    }
});
