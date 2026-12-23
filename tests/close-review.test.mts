// The second review of the close readers: the run's own next step under 'Left for you', an empty value, a fence that is the
// close and a torn last transcript row. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { HOOK, decision, live, q, send, toolResult, typedAgo, typedRow, type Row } from './auto-run-asks-fixture.mts';
import { marker, openRun } from './auto-run-fixture.mts';

const EDIT: Row[] = [{ type: 'assistant', entrypoint: 'cli', message: { id: 'm-edit', role: 'assistant', content: [{ type: 'tool_use', id: 't-edit', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } }] } }, toolResult('t-edit')];
const transcriptOf = (torn = ''): string =>
{
    const t = typedAgo([typedRow('Run the import'), ...EDIT]);
    if (torn) fs.appendFileSync(t, torn);
    return t;
};

let n = 0;
function stop(reply: string, torn = ''): { status: number | null; stderr: string; stands: boolean }
{
    const sid = `cr-${++n}`;
    const p = live(sid);
    openRun(p, sid);
    const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', timeout: 10000, input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: transcriptOf(torn), last_assistant_message: reply }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
    return { status: r.status, stderr: r.stderr, stands: fs.existsSync(marker(p, sid)) };
}
const held = (name: string, reply: string): void =>
{
    test(name, () => { const x = stop(reply); assert.strictEqual(x.status, 2, x.stderr); assert.ok(x.stands, 'the marker stands'); });
};
const closed = (name: string, reply: string): void =>
{
    test(name, () => { const x = stop(reply); assert.strictEqual(x.status, 0, x.stderr); assert.ok(!x.stands, 'the run is closed'); });
};
const close = (left: string, progress = ''): string => `${progress}Done: the loader.\nLeft for you: ${left}`;

// The run's own next step is held at any progress, and with none.
for (const left of ['I still have to run the tests', 'next step: run the tests', "I'll do stage 4 and 5", 'I will run the tests', 'I go on with stage 4', 'Nothing. I go on with stage 4.', 'no open items', 'no open points'])
{
    held(`3 of 5 with '${left}' is held`, close(left, 'Progress: 3 of 5\n'));
}
for (const left of ['I still have to run the tests', 'next step: run the tests', "I'll do stage 4 and 5", 'I will fix the parser', 'I go on with the parser'])
{
    held(`5 of 5 with '${left}' is held`, close(left, 'Progress: 5 of 5\n'));
    held(`no progress line, '${left}' is held`, close(left));
}

// A value is empty only where nothing but filler follows.
for (const left of ['All done but `git push origin develop`', 'Nothing but the push: push develop', 'steps 4 and 5 need the test account'])
{
    closed(`3 of 5 with '${left}' closes the run`, close(left, 'Progress: 3 of 5\n'));
}
closed('3 of 5 with \'none. The login page waits on the test account.\' counts as non-empty', close('none. The login page waits on the test account.', 'Progress: 3 of 5\n'));
for (const left of ['(none)', 'nothing yet', 'all done', 'set the API key', "say 'load the new rates' and I load them", 'the push, I need your OK'])
{
    closed(`5 of 5 with '${left}' closes the run`, close(left, 'Progress: 5 of 5\n'));
}

// A value that opens with a none word is empty unless an act for the user follows: an unfinished run stays open.
for (const left of ['none - stage 4 starts next', 'none, all good', 'no steps', 'nothing right now', 'stage 4 comes next', 'nada', 'n/a for this stage', 'none; all five files are in',
    'nothing - no decision is open', 'none (the script is fixed)', 'nothing for you to do', 'no decision needed', 'nothing waiting', 'no action needed from you', 'nothing to push or merge'])
{
    held(`3 of 5 with '${left}' keeps the run open`, close(left, 'Progress: 3 of 5\n'));
}
for (const left of ['none, but the key is still needed', 'nothing except the push', 'none apart from the tag', 'none (push develop yourself)', 'none - set the API key', 'nothing: you pick the name', 'none (but the push is still to do)', 'nothing: log in once'])
{
    closed(`3 of 5 with '${left}' closes the run`, close(left, 'Progress: 3 of 5\n'));
}
for (const left of ['push develop. I will not push on my own.', 'set the key in .env, then I\'ll run the live test'])
{
    closed(`5 of 5 with '${left}' closes the run`, close(left, 'Progress: 5 of 5\n'));
}

// A fence is the close after a line that only tells what was done.
const FENCE = '```\nDone: the loader.\nLeft for you: none\n```';
closed('a fence after \'I read the parser and fixed it.\' closes the run', `I read the parser and fixed it.\n${FENCE}`);
held('a fence after \'I read the old log:\' closes no run', `I read the old log:\n${FENCE}`);

// A torn last row of the transcript lets nothing through.
const TORN = '{"type":"assistant","message":{"role":"assist';
test('a torn last row: the Stop of an open run is still held', () => assert.strictEqual(stop('I read the file.', TORN).status, 2));
test('a torn last row: a recommended loss still waits', () =>
{
    const sid = `cr-${++n}`;
    const r = send(live(sid), sid, [q('Next?', ['Discard the local changes (Recommended)', 'Keep them'])], transcriptOf(TORN));
    assert.strictEqual(decision(r), 'deny', r.stdout);
});
