// A plan approval auto-run answered opens the seats of that plan: by the ask hook's record, the live session stamp and
// the transcript's own call and hook-sourced answer. Anything else is refused. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { autoStamp, openRun } from './auto-run-fixture.mts';
import { decision, project, q, reason, typedAgo } from './auto-run-asks-fixture.mts';
isolateHookSuite({ ownTmp: true });

const ASK_HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
const GATE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-unapproved-dispatch.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-approval-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

type Row = Record<string, unknown>;
const SEATS = 'Approve - dispatch the agent seats (Recommended)';
const planPath = (id: string) => `docs/work/plans/${id}/${id}.md`;
const planLine = (id: string) => `Plan: \`${planPath(id)}\``;
const SOLVE = (tail: string) => `The plan is gated. Build it through the seats: the tasks are independent. ${tail}`;
const CROSS = (tail: string) => `The plan passed the audit. Approve it to build. ${tail}`;

let n = 0;
type Asked = ReturnType<typeof answered>;

// The ask through the hook with its tool_use_id; `dispatch` writes the transcript the harness would hold.
function answered(question: string, label = SEATS)
{
    const p = project();
    const sid = `approval-${++n}`;
    autoStamp(p, sid);
    const id = `toolu_${n}`;
    const out = spawnSync(process.execPath, [ASK_HOOK], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: id, session_id: sid, cwd: p.root, transcript_path: typedAgo(),
            tool_input: { questions: [q(question, [label, 'Not yet - changes needed'])] } }) });
    assert.strictEqual(out.status, 0, out.stderr);
    return { p, sid, out, id, question, label };
}
const callRow = (a: Asked, question = a.question): Row => ({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: a.id, name: 'AskUserQuestion', input: { questions: [q(question, [a.label, 'No'])] } }] } });
const answerRow = (a: Asked, source: string | null = 'hook', isError = false): Row => ({ type: 'user', ...(source ? { permissionDecision: { decision: 'accept', source } } : {}),
    toolUseResult: { answers: { [a.question]: a.label } }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: a.id, content: 'answered', ...(isError ? { is_error: true } : {}) }] } });

function dispatch(a: Asked, plan: string, rows: Row[] | null = [callRow(a), answerRow(a)])
{
    // the session's own transcript, its typed auto-run command first: what proves the AUTO stamp
    const file = rows ? typedAgo(rows) : path.join(TMP, 'none.jsonl');
    return spawnSync(process.execPath, [GATE], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: a.p.root, ALFRED_CODE_HOOK_LOG_DIR: a.p.root },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: a.sid, cwd: a.p.root, transcript_path: file,
            tool_input: { subagent_type: 'dotnet-implementer', description: 'Build task 1', prompt: `plan: ${plan}\nBuild task 1.` } }) });
}
// the gate exits 0 either way: a refusal is its deny verdict
const opens = (r: ReturnType<typeof dispatch>) =>
{
    assert.strictEqual(r.status, 0, r.stderr);
    assert.notStrictEqual(decision(r), 'deny', reason(r));
};
const refused = (r: ReturnType<typeof dispatch>) =>
{
    assert.strictEqual(decision(r), 'deny', r.stdout + r.stderr);
    assert.match(reason(r), /approval gate|approval of/i);
};
const recordOf = (a: Asked) => path.join(a.p.root, '.alfred', 'state', 'sessions', `AUTO-APPROVED-${a.sid}.jsonl`);
const good = () => answered(SOLVE(planLine('csv-export')));

test('the hook answered the ask: the seat of that plan passes', () =>
{
    const a = good();
    assert.strictEqual(decision(a.out), 'allow', reason(a.out));
    opens(dispatch(a, 'csv-export'));
});

test('the cross flow\'s ask opens its seats too', () =>
{
    const a = answered(CROSS(planLine('csv-export')), 'Approve and build (Recommended)');
    assert.strictEqual(decision(a.out), 'allow', reason(a.out));
    opens(dispatch(a, 'csv-export'));
});

test('a plan id with an outward word is answered and opens its seats, in both flows', () =>
{
    for (const [question, label] of [[SOLVE(planLine('release-notes')), SEATS], [CROSS(planLine('release-notes')), 'Approve and build (Recommended)']] as const)
    {
        const a = answered(question, label);
        assert.strictEqual(decision(a.out), 'allow', reason(a.out));
        opens(dispatch(a, 'release-notes'));
    }
});

test('another plan is refused', () => refused(dispatch(good(), 'other-plan')));

test('a hand-written record with no call in the transcript is refused', () =>
{
    const a = good();
    fs.writeFileSync(recordOf(a), `${JSON.stringify({ planId: 'other-plan', toolUseId: 'toolu_none', at: new Date().toISOString() })}\n`);
    refused(dispatch(a, 'other-plan'));
});

test('a record whose call names another plan is refused', () =>
{
    const a = good();
    refused(dispatch(a, 'csv-export', [callRow(a, SOLVE(planLine('other-plan'))), answerRow(a)]));
});

test('a missing, unsourced, user-sourced or failed answer row is refused, and so is an unread transcript', () =>
{
    const a = good();
    refused(dispatch(a, 'csv-export', [callRow(a)]));
    refused(dispatch(a, 'csv-export', [callRow(a), answerRow(a, null)]));
    refused(dispatch(a, 'csv-export', [callRow(a), answerRow(a, 'user_permanent')]));
    refused(dispatch(a, 'csv-export', [callRow(a), answerRow(a, 'hook', true)]));
    refused(dispatch(a, 'csv-export', null));
});

test('an ask that names no plan, or two, writes no record', () =>
{
    for (const tail of ['', `${planLine('csv-export')} ${planLine('other-plan')}`])
    {
        const a = answered(SOLVE(tail));
        assert.ok(!fs.existsSync(recordOf(a)));
        refused(dispatch(a, 'csv-export'));
    }
});

test('auto-run switched off after the approval is refused', () =>
{
    const a = good();
    fs.rmSync(a.p.gate);
    refused(dispatch(a, 'csv-export'));
});

test('an approval to build in this session writes no record', () =>
{
    const a = answered(SOLVE(planLine('csv-export')), 'Approve - build in this session (Recommended)');
    assert.strictEqual(decision(a.out), 'allow', reason(a.out));
    assert.ok(!fs.existsSync(recordOf(a)));
    refused(dispatch(a, 'csv-export'));
});

test('another session\'s record, a garbage row and a torn row are refused', () =>
{
    const a = good();
    const row = fs.readFileSync(recordOf(a), 'utf8');
    fs.writeFileSync(recordOf({ ...a, sid: 'someone-else' }), row);
    for (const text of ['', 'not json\n', row.slice(0, 20), 'null\n'])
    {
        fs.writeFileSync(recordOf(a), text);
        refused(dispatch(a, 'csv-export'));
    }
});

test('with a run marker open the verdict is today\'s', () =>
{
    const a = good();
    fs.rmSync(recordOf(a));
    openRun(a.p, a.sid);
    opens(dispatch(a, 'csv-export', []));
});

// --- the ask alone
const verdict = (question: string, label = SEATS) => decision(answered(question, label).out);

test('a plan id that holds an outward or a billed word is answered', () =>
{
    for (const id of ['deploy-script', 'merge-tables', 'billed-runs', 'push-to-origin']) assert.strictEqual(verdict(SOLVE(planLine(id))), 'allow', id);
});

test('an act outside the closing Plan line still parks', () =>
{
    for (const tail of [`Then push it to origin. ${planLine('release-notes')}`, `${planLine('release-notes')} Then push it to origin.`, 'Plan: `push it to origin`',
        'Plan: `push-to-origin`', `${planLine('push-all')} ${planLine('release-notes')}`]) assert.strictEqual(verdict(SOLVE(tail)), 'deny', tail);
    assert.strictEqual(verdict(SOLVE(planLine('release-notes')), 'Approve and push (Recommended)'), 'deny');
    assert.strictEqual(verdict(`Push now? ${planLine('release-notes')}`, 'Yes (Recommended)'), 'deny');
});
