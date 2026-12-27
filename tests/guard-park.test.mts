// Delivery of a guard block's decision (guard prompt classes, 2026-12-03): a route's lead line, a park's text, the parked list,
// the run's one push line, the seat's report line, and the fields a block row reads back (verdictFields).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { answerRows, appendRows } from './presence-rows-fixture.mts';
isolateHookSuite();
// The prelude applies the stack's variables at load: it stays a call after the env lines below.
const require = createRequire(import.meta.url);

for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_')) delete process.env[key];
delete process.env.CLAUDE_PLUGIN_ROOT;
delete process.env.CLAUDE_CODE_ENTRYPOINT;
delete process.env.CLAUDE_PROJECT_DIR;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-park-'));
// Out of TMP first: Windows refuses to remove the folder a process stands in (EBUSY).
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
process.chdir(TMP);
type Payload = Record<string, unknown>;
interface BlockOptions { guard: string; cls?: string; route?: string; env: NodeJS.ProcessEnv }
interface Verdict
{
    decision: string;
    hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
}
interface ParkRow { ts?: string; run: string; guard: string; cls: string; tool: string; act: string; reason: string; agent?: string }
interface BlockState { decision: string; cls: string; route: string; run: string; reason: string }
interface Prelude
{
    blockVerdict: (input: Payload, reason: string, options: BlockOptions) => Verdict;
    askOrBlock: (input: Payload, reason: string, options: BlockOptions) => string;
    blockExitCode: (input: Payload, decision: string) => number;
    parkedFile: (input: Payload, env: NodeJS.ProcessEnv) => string;
    parkedRows: (input: Payload, env: NodeJS.ProcessEnv) => ParkRow[];
    parkAct: (input: Payload, act: { guard: string; cls: string; reason: string }, env: NodeJS.ProcessEnv) => { first: boolean; act: string };
    clearParked: (input: Payload, env: NodeJS.ProcessEnv) => void;
    runIdOf: (input: Payload, env: NodeJS.ProcessEnv) => string;
    verdictFields: () => Record<string, string>;
    actOf: (input: Payload | null) => string;
    runMarkerFile: (root: string, sessionId: string, env: NodeJS.ProcessEnv) => string;
}
const { blockVerdict, askOrBlock, blockExitCode, parkedFile, parkedRows, parkAct, clearParked, runIdOf, verdictFields, actOf, runMarkerFile } = require('../stack/hooks/hook-prelude.mts') as Prelude;
// The prelude keeps the last block's verdict on the global object.
const blockState = globalThis as unknown as { BLOCK_VERDICT?: BlockState };
const lastVerdict = (): BlockState | undefined => blockState.BLOCK_VERDICT;

const GUARD_FILE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const MINUTE_MS = 60 * 1000;
const GUARD = 'guard-cross-project-write';
const REASON = 'Blocked: x.\nmore text.';
const GO_ON = "Auto-run goes on: do the work that does not need this act, and list it under 'Left for you' in the close. Do not reach this act by another command. First look for another honest way to finish the task; a way never reaches this effect by another route. When the user's next message comes, run an act that is still needed again yourself: the guard then asks them with a prompt. Never hand them a '! ' command.";
let counter = 0;
const typedRow = (content: unknown, at: number) => ({ type: 'user', entrypoint: 'cli', timestamp: new Date(at).toISOString(), message: { role: 'user', content } });
function transcript(ageMs: number)
{
    const file = path.join(TMP, `t-${++counter}.jsonl`);
    const at = Date.now() - ageMs;
    const rows = [
        typedRow('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>', at),
        typedRow([{ type: 'text', text: 'take every recommendation' }], at),
    ];
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return file;
}
// A payload in a project with a live auto-run stamp, the user's newest typed row a minute old.
function autoRun(extra: Payload = {})
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    const sessionId = `s${++counter}`;
    fs.writeFileSync(path.join(approvals, 'APPROVAL'), `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sessionId}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
    const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cp a ~/x' }, session_id: sessionId, cwd: root, transcript_path: transcript(MINUTE_MS), ...extra };
    return { input, env: { CLAUDE_PROJECT_DIR: root }, root };
}
const plain = (extra: Payload = {}): Payload => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', ...extra });
const lines = (verdict: Verdict) => verdict.hookSpecificOutput.permissionDecisionReason.split('\n');

function captured<T>(run: () => T)
{
    const realOut = process.stdout.write;
    const realErr = process.stderr.write;
    const out: string[] = [];
    const err: string[] = [];
    process.stdout.write = (chunk: unknown) => { out.push(String(chunk)); return true; };
    process.stderr.write = (chunk: unknown) => { err.push(String(chunk)); return true; };
    try { return { result: run(), out, err }; }
    finally { process.stdout.write = realOut; process.stderr.write = realErr; }
}

// The write guard as Claude Code runs it, under auto-run with the newest typed row half an hour old. `drive` is a folder
// outside the project, the home folder and the temp folder: the three are made folders beside it.
const WRITE_GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-cross-project-write.js');
function guardRun(tool: string, toolInput: (drive: string, home: string) => Record<string, unknown>, rows: object[])
{
    const base = fs.mkdtempSync(path.join(TMP, 'away-'));
    const [home, temp, drive] = ['home', 'temp', 'drive'].map((name) => path.join(base, name)) as [string, string, string];
    for (const dir of [home, temp, path.join(drive, 'rates'), path.join(home, 'work')]) fs.mkdirSync(dir, { recursive: true });
    const run = autoRun({ transcript_path: transcript(30 * MINUTE_MS) });
    appendRows(run.input.transcript_path, rows);
    const input = { ...run.input, tool_name: tool, tool_input: toolInput(drive, home) };
    const env = { ...process.env, ...run.env, HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '' };
    const spawned = spawnSync(process.execPath, [WRITE_GUARD], { input: JSON.stringify(input), encoding: 'utf8', env, cwd: run.root });
    const out = spawned.stdout.trim() ? (JSON.parse(spawned.stdout) as Verdict).hookSpecificOutput : null;
    return { decision: out?.permissionDecision, reason: out?.permissionDecisionReason ?? spawned.stderr };
}
const outsideWrite = (drive: string) => ({ file_path: path.join(drive, 'rates', 'a.txt'), content: 'x' });
const outsidePython = (drive: string) => ({ command: `python3 convert.py '${path.join(drive, 'rates')}'` });
const parkedLead = /^alfred-code guard-cross-project-write: parked for the user - /;

test('the write guard asks a user who just answered: an outside write and an interpreter call on an outside folder', () =>
{
    for (const [tool, input] of [['Write', outsideWrite], ['Bash', outsidePython]] as const)
    {
        const here = guardRun(tool, input, answerRows(4000));
        assert.strictEqual(here.decision, 'ask', `${tool}: ${here.reason}`);
        const byHook = guardRun(tool, input, answerRows(4000, { source: 'hook' }));
        assert.strictEqual(byHook.decision, 'deny', `${tool}, a hook answered: ${byHook.reason}`);
        assert.match(byHook.reason, parkedLead);
    }
});

test('the write guard parks an outside read, a routine act, though the user just answered', () =>
{
    const read = guardRun('Read', (_drive, home) => ({ file_path: path.join(home, 'work', 'a.txt') }), answerRows(4000));
    assert.strictEqual(read.decision, 'deny', read.reason);
    assert.match(read.reason, parkedLead);
});

test('the write guard says that /add-dir does not open it', () =>
{
    // a park carries the whole text; an ask's prompt shows its first sentence only
    const write = guardRun('Write', outsideWrite, []);
    assert.ok(write.reason.includes('`/add-dir` does not open this guard'), write.reason);
});

test('blockVerdict: a route site denies with the route lead first and today\'s text after it', () =>
{
    const v = blockVerdict(plain(), REASON, { guard: 'guard-secret-value', cls: 'route', route: 'node g --redacted f', env: {} });
    assert.strictEqual(v.decision, 'deny');
    assert.strictEqual(v.hookSpecificOutput.permissionDecision, 'deny');
    assert.deepStrictEqual(lines(v), ['Not asked - take this route instead: node g --redacted f', 'Blocked: x.', 'more text.']);
});

test('blockVerdict: a call that names no class keeps today\'s ask and today\'s deny text', () =>
{
    assert.strictEqual(blockVerdict(plain(), REASON, { guard: GUARD, env: {} }).decision, 'ask');
    const run = autoRun();
    const denied = blockVerdict(run.input, REASON, { guard: GUARD, env: { ...run.env, ALFRED_CODE_GUARD_ASK: '0' } });
    assert.strictEqual(denied.decision, 'deny');
    assert.strictEqual(denied.hookSpecificOutput.permissionDecisionReason, REASON);
});

test('blockVerdict: a park in the main session carries the park lead, the go-on line and the push line, and writes one row', () =>
{
    const run = autoRun();
    const v = blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    assert.strictEqual(v.decision, 'park');
    assert.strictEqual(v.hookSpecificOutput.permissionDecision, 'deny');
    const got = lines(v);
    assert.strictEqual(got[0], `alfred-code ${GUARD}: parked for the user - x.`);
    assert.strictEqual(got[1], GO_ON);
    assert.ok(got[1].endsWith("Never hand them a '! ' command."));
    assert.strictEqual(got[2], "First parked act of this run: send one push notification now (PushNotification, where this session has it): 'Auto-run parked: cp a ~/x'.");
    assert.deepStrictEqual(got.slice(3), ['Blocked: x.', 'more text.']);
    const rows = parkedRows(run.input, run.env);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0]?.guard, GUARD);
    assert.strictEqual(rows[0]?.cls, 'routine');
    assert.strictEqual(rows[0]?.tool, 'Bash');
    assert.strictEqual(rows[0]?.act, 'cp a ~/x');
    assert.strictEqual(rows[0]?.reason, 'Blocked: x.');
    assert.strictEqual(rows[0]?.run, `session:${run.input.session_id}`);
    assert.ok(rows[0]?.ts && Number.isFinite(Date.parse(rows[0].ts)));
});

test('blockVerdict: a second park in the session adds a row and no push line', () =>
{
    const run = autoRun();
    blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    const second = blockVerdict({ ...run.input, tool_input: { command: 'cp b ~/y' } }, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    assert.strictEqual(second.decision, 'park');
    assert.ok(!lines(second).some((line) => line.startsWith('First parked act of this run')));
    assert.strictEqual(lines(second).length, 4);
    assert.deepStrictEqual(parkedRows(run.input, run.env).map((row) => row.act), ['cp a ~/x', 'cp b ~/y']);
});

test('blockVerdict: a seat park writes the row and carries the report line, never the push line or the marker', () =>
{
    const run = autoRun({ agent_id: 'seat-1' });
    const v = blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    assert.strictEqual(v.decision, 'park');
    const got = lines(v);
    assert.strictEqual(got[2], "Say in your report: 'Parked for the user: cp a ~/x'. The main session runs it again after the user's next message, never you.");
    assert.ok(!got.some((line) => line.startsWith('First parked act of this run')));
    const rows = parkedRows(run.input, run.env);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0]?.agent, 'seat-1');
    assert.strictEqual(fs.existsSync(`${parkedFile(run.input, run.env)}.push`), false);
});

test('blockVerdict: a park that cannot write its row is today\'s deny', () =>
{
    const run = autoRun();
    const file = parkedFile(run.input, run.env);
    fs.mkdirSync(file, { recursive: true });   // a folder where the list belongs: the append throws
    const v = blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    assert.strictEqual(v.decision, 'deny');
    assert.strictEqual(v.hookSpecificOutput.permissionDecisionReason, REASON);
});

test('actOf: the command of a shell tool, else the tool and its path, cut to 300 characters', () =>
{
    assert.strictEqual(actOf({ tool_name: 'Bash', tool_input: { command: 'ls ~/x' } }), 'ls ~/x');
    assert.strictEqual(actOf({ tool_name: 'Read', tool_input: { file_path: '/a/b.txt' } }), 'Read /a/b.txt');
    assert.strictEqual(actOf({ tool_name: 'Grep', tool_input: { path: '/a' } }), 'Grep /a');
    assert.strictEqual(actOf({ tool_name: 'NotebookEdit', tool_input: { notebook_path: '/a/n.ipynb', new_source: 'x' } }), 'NotebookEdit /a/n.ipynb');
    assert.strictEqual(actOf({ tool_name: 'Glob', tool_input: { pattern: '/a/**' } }), 'Glob /a/**');
    assert.strictEqual(actOf({ tool_name: 'Bash', tool_input: { command: 'x'.repeat(400) } }).length, 300);
    assert.strictEqual(actOf({ tool_name: 'Edit', tool_input: { file_path: `/${'y'.repeat(400)}` } }).length, 300);
    assert.strictEqual(actOf(null), '');
});

test('parkedRows: a torn line is skipped, a missing list and a folder in its place are empty', () =>
{
    const run = autoRun();
    assert.deepStrictEqual(parkedRows(run.input, run.env), []);
    blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    const file = parkedFile(run.input, run.env);
    fs.appendFileSync(file, '{"ts":"2026-12-03T10:00:00Z","act":"cut off by a parallel wri');
    fs.appendFileSync(file, '\n');
    blockVerdict({ ...run.input, tool_input: { command: 'cp b ~/y' } }, REASON, { guard: GUARD, cls: 'routine', env: run.env });
    assert.deepStrictEqual(parkedRows(run.input, run.env).map((row) => row.act), ['cp a ~/x', 'cp b ~/y']);
    fs.writeFileSync(`${file}.held`, '');
    clearParked(run.input, run.env);
    assert.deepStrictEqual(parkedRows(run.input, run.env), []);
    assert.strictEqual(fs.existsSync(file), false);
    assert.strictEqual(fs.existsSync(`${file}.push`), false);
    assert.strictEqual(fs.existsSync(`${file}.held`), false, 'the Stop hold mark goes with the list');
    fs.mkdirSync(file, { recursive: true });
    assert.deepStrictEqual(parkedRows(run.input, run.env), []);
    assert.doesNotThrow(() => clearParked(run.input, run.env));
});

test('parkAct: two parks write two rows and only the first wins the push marker', () =>
{
    const run = autoRun();
    const first = parkAct(run.input, { guard: GUARD, cls: 'routine', reason: 'r' }, run.env);
    const second = parkAct(run.input, { guard: GUARD, cls: 'critical', reason: 'r' }, run.env);
    assert.deepStrictEqual([first.first, second.first], [true, false]);
    assert.deepStrictEqual(parkedRows(run.input, run.env).map((row) => row.cls), ['routine', 'critical']);
});

test('runIdOf: the run marker\'s at: value, else session:<id>', () =>
{
    const run = autoRun();
    assert.strictEqual(runIdOf(run.input, run.env), `session:${run.input.session_id}`);
    const marker = runMarkerFile(run.root, String(run.input.session_id), run.env);
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, 'skill: solve-task\nprompt: abc\nat: 2026-12-03T10:00:00Z\n');
    assert.strictEqual(runIdOf(run.input, run.env), '2026-12-03T10:00:00Z');
});

test('askOrBlock: sets the verdict with the class and the run, and verdictFields reads them back', () =>
{
    delete blockState.BLOCK_VERDICT;
    assert.deepStrictEqual(verdictFields(), {});
    const run = autoRun();
    const { result } = captured(() => askOrBlock(run.input, REASON, { guard: GUARD, cls: 'routine', route: '', env: run.env }));
    assert.strictEqual(result, 'park');
    assert.strictEqual(lastVerdict()?.decision, 'park');
    assert.strictEqual(lastVerdict()?.cls, 'routine');
    assert.strictEqual(lastVerdict()?.run, `session:${run.input.session_id}`);
    assert.strictEqual(lastVerdict()?.reason.split('\n')[0], `alfred-code ${GUARD}: parked for the user - x.`);
    assert.deepStrictEqual(verdictFields(), { decision: 'park', cls: 'routine', run: `session:${run.input.session_id}` });
    delete blockState.BLOCK_VERDICT;
});

test('blockVerdict alone leaves the verdict fields a guard\'s row reads', () =>
{
    delete blockState.BLOCK_VERDICT;
    blockVerdict(plain(), REASON, { guard: GUARD, cls: 'critical', env: {} });
    assert.strictEqual(lastVerdict()?.decision, 'ask');
    assert.strictEqual(lastVerdict()?.cls, 'critical');
    assert.strictEqual(lastVerdict()?.route, '');
    assert.strictEqual(lastVerdict()?.run, 'session:nosession');
    assert.strictEqual(lastVerdict()?.reason, REASON);
    assert.deepStrictEqual(Object.keys(verdictFields()).sort(), ['cls', 'decision', 'run']);
    delete blockState.BLOCK_VERDICT;
});

test('blockExitCode: a park exits as a deny does', () =>
{
    for (const input of [plain(), plain({ cursor_version: '1' })])
        assert.strictEqual(blockExitCode(input, 'park'), blockExitCode(input, 'deny'));
    assert.strictEqual(blockExitCode(plain({ cursor_version: '1' }), 'park'), 2);
    assert.strictEqual(blockExitCode(plain(), 'park'), 0);
    assert.strictEqual(blockExitCode(plain({ cursor_version: '1' }), 'ask'), 0);
});

test('askOrBlock: a Cursor payload under auto-run at a routine site writes the park text to stderr and exits 2', () =>
{
    const run = autoRun({ cursor_version: '1' });
    const { result, out, err } = captured(() => askOrBlock(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env }));
    assert.strictEqual(result, 'park');
    assert.ok(err.join('').startsWith(`alfred-code ${GUARD}: parked for the user - x.`), err.join(''));
    assert.strictEqual(out.length, 1);
    assert.strictEqual(JSON.parse(String(out[0])).hookSpecificOutput.permissionDecision, 'deny');
    assert.strictEqual(blockExitCode(run.input, result), 2);
    delete blockState.BLOCK_VERDICT;
});

test('blockVerdict: ALFRED_CODE_GUARD_ASK=0 under auto-run keeps the route lead on a route and parks a routine act', () =>
{
    const run = autoRun();
    const env = { ...run.env, ALFRED_CODE_GUARD_ASK: '0' };
    const route = blockVerdict(run.input, REASON, { guard: GUARD, cls: 'route', route: 'run the safe form', env });
    assert.strictEqual(route.decision, 'deny');
    assert.strictEqual(lines(route)[0], 'Not asked - take this route instead: run the safe form');
    assert.deepStrictEqual(parkedRows(run.input, run.env), []);
    assert.strictEqual(blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env }).decision, 'park');
    assert.strictEqual(parkedRows(run.input, run.env).length, 1);
});

const fakeToken = () => 'ghp_' + 'A'.repeat(36); // fake by construction - the SHAPE is what the mask reads

test('a parked act with a credential shape never carries the value: not in the list, the deny text, the push line or the seat line', () =>
{
    const token = fakeToken();
    const command = `curl -H 'x: 1' https://example.test/x?token=abc123&k=1 && git push https://user:${token}@example.test/r.git main --force`;
    for (const extra of [{}, { agent_id: 'seat-9' }])
    {
        const run = autoRun({ tool_input: { command }, ...extra });
        const v = blockVerdict(run.input, REASON, { guard: GUARD, cls: 'routine', env: run.env });
        assert.strictEqual(v.decision, 'park');
        assert.ok(!v.hookSpecificOutput.permissionDecisionReason.includes(token), 'the deny text');
        assert.ok(!fs.readFileSync(parkedFile(run.input, run.env), 'utf8').includes(token), 'the list file');
        assert.ok(parkedRows(run.input, run.env)[0]?.act.includes('<redacted>'));
        assert.ok(!parkedRows(run.input, run.env)[0]?.act.includes('abc123'), 'a query token');
        assert.ok(!parkedRows(run.input, run.env)[0]?.act.includes(`user:${token}`), 'userinfo password');
    }
});

test('actOf: masks credential shapes before the cut, so a token over the cut leaves no half of it', () =>
{
    const token = fakeToken();
    const act = actOf({ tool_name: 'Bash', tool_input: { command: `${'x'.repeat(290)} ${token}` } });
    assert.ok(!/ghp_/.test(act), act);
    assert.strictEqual(actOf({ tool_name: 'Bash', tool_input: { command: 'echo a\nb\r\nc' } }), 'echo a b c', 'newlines flattened');
});

test('parkAct: a list that ends in a torn fragment gets the next row on a line of its own', () =>
{
    const run = autoRun();
    const file = parkedFile(run.input, run.env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"ts":"2026-12-03T10:00:00Z","act":"cut off by a parallel wri');
    parkAct(run.input, { guard: GUARD, cls: 'routine', reason: 'r' }, run.env);
    assert.deepStrictEqual(parkedRows(run.input, run.env).map((row) => row.act), ['cp a ~/x'], 'the new row parses, the fragment is skipped');
    assert.strictEqual(fs.readFileSync(file, 'utf8').split('\n').length, 3, 'fragment, row, trailing break');
});

test('a parked MCP call with a credential in its input never carries the value: not in the park lead, the appended reason, stderr or the block row', () =>
{
    const token = fakeToken();
    const run = autoRun({ tool_name: 'mcp__github__frobnicate_pull_request', tool_input: { auth: token, number: 7 } });
    const env = { ...process.env, ...run.env, ALFRED_CODE_GUARD_LEVEL: 'low' };
    const spawned = spawnSync(process.execPath, [GUARD_FILE], { cwd: run.root, encoding: 'utf8', env, input: JSON.stringify(run.input) });
    const reason = JSON.parse(spawned.stdout).hookSpecificOutput.permissionDecisionReason;
    assert.ok(reason.split('\n')[0].includes('parked for the user - github__frobnicate_pull_request'), reason);
    assert.ok(!spawned.stdout.includes(token), 'stdout');
    assert.ok(!spawned.stderr.includes(token), 'stderr');
    assert.ok(!fs.readFileSync(parkedFile(run.input, run.env), 'utf8').includes(token), 'the list file');
    const ledger = path.join(run.root, '.alfred', 'statistics', 'hook-blocks', `${run.input.session_id}.jsonl`);
    const rows = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((row) => JSON.parse(row));
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0]?.decision, 'park');
    assert.ok(!JSON.stringify(rows).includes(token), 'the block row');
});
