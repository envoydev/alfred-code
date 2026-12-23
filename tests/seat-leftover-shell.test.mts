// A seat that hands back while a shell it started still runs is told once to stop it or name it. Synthetic data only;
// a credential shape is built at run time. The result rows keep the shapes Claude Code writes (ids and paths made up).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'leftover-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
const PROJECT = process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));

type Row = Record<string, unknown>;
let n = 0;
const call = (id: string, name: string, input: Row): Row => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, content: string, toolUseResult?: Row): Row =>
    ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, toolUseResult });
const moved = (command = 'npm run serve', id = 'b1'): Row[] => [call('u1', 'Bash', { command }),
    result('u1', `Command did not complete within its 120s timeout and was moved to the background (ID: ${id}). Output is being written to: /tmp/x/${id}.output.`,
        { stdout: '', stderr: '', backgroundTaskId: id, timedOutAfterMs: 120000 })];
const notice = (id: string): Row => ({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification',
    prompt: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>u1</tool-use-id>\n<output-file>/tmp/x/${id}.output</output-file>\n<status>completed</status>\n</task-notification>` } });

function seat(rows: Row[] | string | null)
{
    const sid = `left-${++n}`;
    const agent = `a${n}`;
    const logs = fs.mkdtempSync(path.join(TMP, 'log-'));
    const main = path.join(TMP, `${sid}.jsonl`);
    fs.writeFileSync(main, '');
    if (rows !== null)
    {
        fs.mkdirSync(path.join(TMP, sid, 'subagents'), { recursive: true });
        fs.writeFileSync(path.join(TMP, sid, 'subagents', `agent-${agent}.jsonl`), typeof rows === 'string' ? rows : rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    }
    return (message = 'Done.', extra: Row = {}) => spawnSync(process.execPath, [HOOK], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: logs },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', session_id: sid, agent_id: agent, agent_type: 'implementer',
            cwd: PROJECT, transcript_path: main, tool_input: { message }, ...extra }) });
}
const passes = (r: ReturnType<ReturnType<typeof seat>>) => assert.strictEqual(r.status, 0, r.stderr);

test('a moved shell with no end is denied once, naming the id, the command and TaskStop', () =>
{
    const stop = seat(moved());
    const first = stop();
    assert.strictEqual(first.status, 2, first.stderr);
    assert.match(first.stderr, /b1 - npm run serve/);
    assert.match(first.stderr, /TaskStop/);
    passes(stop());
});

test('a background launch with no notice is denied too', () =>
{
    const rows = [call('u1', 'Bash', { command: 'npm run watch', run_in_background: true }),
        result('u1', 'Command running in background with ID: b2. Output is being written to: /tmp/x/b2.output.', { backgroundTaskId: 'b2' })];
    assert.strictEqual(seat(rows)().status, 2);
});

test('the id is read from the text where the result holds none', () =>
{
    const rows = [call('u1', 'Bash', { command: 'npm run serve' }), result('u1', 'Command was moved to the background (ID: b3) after running for 180s.')];
    assert.match(seat(rows)().stderr, /b3 - npm run serve/);
});

test('a report that names the id passes at once', () => passes(seat(moved())('Done. b1 stays up for the next step.')));
test('a report that names another id does not pass', () => assert.strictEqual(seat(moved())('Done. b10 stays up.').status, 2));
test('a launch with its completion notice passes', () => passes(seat([...moved(), notice('b1')])()));
test('a notice of another shell does not end this one', () => assert.strictEqual(seat([...moved(), notice('b9')])().status, 2));
test('a moved shell then TaskStop passes', () => passes(seat([...moved(), call('u2', 'TaskStop', { task_id: 'b1' }), result('u2', 'Successfully stopped task: b1')])()));
const failed = (id: string, content: string): Row => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: true }] } });
const held = (rows: Row[]) => assert.strictEqual(seat(rows)().status, 2);
test('a TaskStop that failed, or has no result, stops nothing', () =>
{
    held([...moved(), call('u2', 'TaskStop', { task_id: 'b1' }), failed('u2', 'Error: no permission')]);
    held([...moved(), call('u2', 'TaskStop', { task_id: 'b1' })]);
});
test('a kill that worked ends it, under either name', () =>
{
    for (const name of ['KillBash', 'KillShell']) passes(seat([...moved(), call('u2', name, { shell_id: 'b1' }), result('u2', 'killed')])());
});

const output = (status: string): Row[] => [call('u3', 'TaskOutput', { task_id: 'b1' }),
    result('u3', `<retrieval_status>success</retrieval_status>\n<task_id>b1</task_id>\n<status>${status}</status>`, { task: { task_id: 'b1', status } })];
test('a TaskOutput that says the task ended ends it, and one that says running does not', () =>
{
    for (const status of ['completed', 'failed', 'killed']) passes(seat([...moved(), ...output(status)])());
    held([...moved(), ...output('running')]);
});

const noticeText = (status: string) => `<task-notification>\n<task-id>b1</task-id>\n<status>${status}</status>\n</task-notification>`;
const userText = (content: string): Row => ({ type: 'user', message: { role: 'user', content } });
test('a wrapped or indented notice ends it', () =>
{
    passes(seat([...moved(), userText(`<system-reminder>\n${noticeText('completed')}\n</system-reminder>`)])());
    passes(seat([...moved(), userText(`\n    ${noticeText('failed')}`)])());
});
test('a running notice ends nothing, nor does one in the seat\'s own text', () =>
{
    held([...moved(), userText(noticeText('running'))]);
    held([...moved(), { type: 'assistant', message: { id: 'm9', content: [{ type: 'text', text: noticeText('completed') }] } }]);
});

test('a Monitor whose result carries a task id counts, and its end is seen', () =>
{
    const rows = [call('u1', 'Monitor', { command: 'tail -f app.log' }), result('u1', 'Monitor started (task m1, timeout 1000ms).', { taskId: 'm1' })];
    assert.match(seat(rows)().stderr, /m1 - tail -f app\.log/);
    passes(seat([...rows, notice('m1')])());
    passes(seat([call('u1', 'Monitor', { command: 'tail -f app.log' }), failed('u1', 'Error: not started')])());
});

test('a second shell is told too, and each is told once', () =>
{
    const stop = seat(moved());
    assert.strictEqual(stop().status, 2);
    const later = [...moved('npm run api', 'b7')].map((r) => JSON.stringify(r).replaceAll('"u1"', '"u7"'));
    fs.appendFileSync(path.join(TMP, `left-${n}`, 'subagents', `agent-a${n}.jsonl`), `${later.join('\n')}\n`);
    const second = stop();
    assert.strictEqual(second.status, 2, second.stderr);
    assert.match(second.stderr, /b7 - npm run api/);
    assert.doesNotMatch(second.stderr, /b1 - /);
    passes(stop());
});

test('the text offers to end the process', () => assert.match(seat(moved())().stderr, /Stop it \(TaskStop, or end its process\), or name it in your report if it must stay up\./));

test('a scoring seat held once seals its second report', () =>
{
    const stop = seat(moved());
    const file = path.join(PROJECT, '.alfred', 'state', 'sessions', 'scoring', `left-${n}`, 'card.score.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const scoring = (text: string) => stop(`score-file: ${file}\n\n${text}\n`, { agent_type: 'output-scoring' });
    assert.strictEqual(scoring('Scored: 90/100').status, 2);
    passes(scoring('Scored: 80/100'));
    assert.match(fs.readFileSync(file, 'utf8'), /Scored: 80\/100/);
});
test('a result that only quotes the words starts no shell', () =>
    passes(seat([call('u1', 'Bash', { command: 'cat notes' }), result('u1', 'The log says: moved to the background (ID: b1)')])()));

test('the command is masked', () =>
{
    const shape = ['ghp_', 'a1B2c3D4e5F6g7H8i9J0', 'k1L2m3N4o5P6q7R8'].join('');
    const r = seat(moved(`curl -H 'x: ${shape}' http://localhost`))();
    assert.strictEqual(r.status, 2);
    assert.ok(!r.stderr.includes(shape), r.stderr);
});

test('no transcript, an empty one and a torn last row pass', () =>
{
    passes(seat(null)());
    passes(seat('')());
    passes(seat(`${JSON.stringify(moved()[0])}\n${JSON.stringify(moved()[1]).slice(0, 60)}`)());
});

test('the scorecard seal still runs beside the check', () =>
{
    // the seat's session id is the next one `seat` makes
    const stop = seat(null);
    const file = path.join(PROJECT, '.alfred', 'state', 'sessions', 'scoring', `left-${n}`, 'card.score.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    passes(stop(`score-file: ${file}\n\nScored: 90/100\n`, { agent_type: 'output-scoring' }));
    assert.match(fs.readFileSync(file, 'utf8'), /^seal: sha256 /);
});
