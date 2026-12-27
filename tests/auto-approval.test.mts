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
import { SEAT_LABELS } from '../stack/hooks/auto-approval-constants.mts';
import { namesSeats, takenBack } from '../stack/hooks/auto-approval-words.mts';
import { emptyStatus } from '../stack/hooks/plan-status-shape.mts';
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

const written = (file: string, text: string) =>
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
};

// The ask through the hook with its tool_use_id, beside the plan files it names; `dispatch` writes the harness's rows into
// the same transcript, which was there before the record, as a session's own is.
function answered(question: string, label = SEATS)
{
    const p = project();
    const sid = `approval-${++n}`;
    autoStamp(p, sid);
    const id = `toolu_${n}`;
    for (const [, span] of question.matchAll(/Plan: `(docs[^`]+)`/g)) written(path.join(p.root, span!), '# Plan\n\n- [ ] 1. Build it\n');
    const file = typedAgo();
    const base = fs.readFileSync(file, 'utf8');
    const out = spawnSync(process.execPath, [ASK_HOOK], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: id, session_id: sid, cwd: p.root, transcript_path: file,
            tool_input: { questions: [q(question, [label, 'Not yet - changes needed'])] } }) });
    assert.strictEqual(out.status, 0, out.stderr);
    return { p, sid, out, id, question, label, file, base };
}
const callRow = (a: Asked, question = a.question): Row => ({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: a.id, name: 'AskUserQuestion', input: { questions: [q(question, [a.label, 'No'])] } }] } });
const answerRow = (a: Asked, source: string | null = 'hook', isError = false): Row => ({ type: 'user', ...(source ? { permissionDecision: { decision: 'accept', source } } : {}),
    toolUseResult: { answers: { [a.question]: a.label } }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: a.id, content: 'answered', ...(isError ? { is_error: true } : {}) }] } });

const asked = (a: Asked): Row[] => [callRow(a), answerRow(a)];
// `later` rows stand after the approval, stamped now; `tail` is appended as it is.
function dispatch(a: Asked, plan: string, rows: Row[] | null = asked(a), later: Row[] = [], tail = '')
{
    // the session's own transcript, its typed auto-run command first: what proves the AUTO stamp
    const file = rows ? a.file : path.join(TMP, 'none.jsonl');
    const stamped = (list: Row[], at: number) => list.map((r) => `${JSON.stringify({ ...r, timestamp: new Date(at).toISOString() })}\n`).join('');
    if (rows) fs.writeFileSync(file, a.base + stamped(rows, Date.now() - 60000) + stamped(later, Date.now()) + tail);
    // the seat cap off: one session here dispatches many times
    return spawnSync(process.execPath, [GATE], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: a.p.root, ALFRED_CODE_HOOK_LOG_DIR: a.p.root, ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch:cap' },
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

// A row that writes its own record: the good one opens first, so a gate that reads no record fails by its verdict.
const recordRow = (a: Asked, over: Row = {}) => `${JSON.stringify({ planId: 'csv-export', toolUseId: a.id, at: new Date().toISOString(), ...over })}\n`;
const recorded = () =>
{
    const a = good();
    written(recordOf(a), recordRow(a));
    opens(dispatch(a, 'csv-export'));
    return a;
};

test('a hand-written record with no call in the transcript is refused', () =>
{
    const a = recorded();
    written(recordOf(a), recordRow(a, { planId: 'other-plan', toolUseId: 'toolu_none' }));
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
    const a = recorded();
    const row = recordRow(a);
    written(recordOf({ ...a, sid: 'someone-else' }), row);
    for (const text of ['', 'not json\n', row.slice(0, 20), 'null\n'])
    {
        fs.writeFileSync(recordOf(a), text);
        refused(dispatch(a, 'csv-export'));
    }
});

test('with a run marker open the verdict is today\'s', () =>
{
    const a = recorded();
    fs.rmSync(recordOf(a));
    openRun(a.p, a.sid);
    opens(dispatch(a, 'csv-export', []));
});

// --- what takes an approval back
const said = (text: string): Row => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: text } });
const queued = (text: string, kind = 'human'): Row => ({ type: 'attachment', attachment: { type: 'queued_command', origin: { kind }, prompt: text } });

test('a later ask that names the plan takes the approval back', () =>
{
    const a = recorded();
    for (const question of [SOLVE(planLine('csv-export')), 'Rebuild csv-export from the start?'])
    {
        const later: Row = { type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'toolu_later', name: 'AskUserQuestion', input: { questions: [q(question, ['Yes', 'No'])] } }] } };
        refused(dispatch(a, 'csv-export', asked(a), [later]));
    }
});

test('a recorded call whose answer is no build label is refused', () =>
{
    const a = recorded();
    refused(dispatch(a, 'csv-export', [callRow(a), answerRow({ ...a, label: 'Not yet - changes needed' })]));
});

test('a plan stamp that holds no consent refuses, and a consent stamp passes', () =>
{
    const a = recorded();
    const stamp = path.join(a.p.root, '.alfred', 'state', 'approvals', 'csv-export', 'APPROVAL');
    for (const text of ['DECLINED csv-export - "not this one"\n', 'REVOKED\n', 'on hold\n', ''])
    {
        written(stamp, text);
        refused(dispatch(a, 'csv-export'));
    }
    written(stamp, 'APPROVED csv-export - "go"\n');
    opens(dispatch(a, 'csv-export'));
});

test('a completed plan is refused, by its own line or its status file, and so is a plan that is gone', () =>
{
    const a = recorded();
    const md = path.join(a.p.root, planPath('csv-export'));
    const plan = fs.readFileSync(md, 'utf8');
    written(md, `${plan}- [x] 1. Build it\n`);
    opens(dispatch(a, 'csv-export'));
    written(md, `${plan}\nCompleted: 2026-12-01\n`);
    refused(dispatch(a, 'csv-export'));
    written(md, plan);
    const status = path.join(path.dirname(md), 'status.json');
    for (const text of ['garbage', JSON.stringify({ ...emptyStatus('csv-export', '2026-12-01T10:00:00Z'), completedAt: '2026-12-01T10:00:00Z' })])
    {
        written(status, text);
        refused(dispatch(a, 'csv-export'));
    }
    fs.rmSync(status);
    fs.rmSync(md);
    refused(dispatch(a, 'csv-export'));
});

test('a record with a stale, missing, unreadable or future time is refused', () =>
{
    const a = recorded();
    for (const at of [new Date(Date.now() - 9 * 3600000).toISOString(), undefined, 'yesterday', new Date(Date.now() + 3600000).toISOString()])
    {
        written(recordOf(a), recordRow(a, { at }));
        refused(dispatch(a, 'csv-export'));
    }
});

const WITHDRAWS = [
    'no', 'not yet', 'later', 'stop', 'wait', 'hold on', 'ok, stop there', 'actually hold off', 'cancel it', 'never mind', 'don\'t build yet', 'do not start the seats',
    'change the plan first', 'not this plan', 'not that one', 'the plan is wrong', 'I have doubts about csv-export',
    'do not go ahead', 'don\'t run it', 'no, don\'t', 'not yet, let me read it first',
    '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>off</command-args>',
];
const LEAVES = [
    'continue', 'ok', 'go on', 'do not forget the tests', 'the button is not blue', 'no need to ask again', 'add a stop button to the toolbar', 'don\'t stop until the tests pass',
    'never commit the env file', 'use the other file instead', 'the last run was not green', 'there is no changelog yet', 'yes, build the plan', 'go ahead with the csv-export plan', 'what does the plan say about quotes?',
];
for (const [name, rows, verdictOf] of [['takes the approval back', WITHDRAWS, refused], ['leaves the approval standing', LEAVES, opens]] as const)
{
    test(`a later message that ${name}, typed or queued`, () =>
    {
        const a = recorded();
        const wrong = rows.flatMap((text) => [said(text), queued(text)].flatMap((row) =>
        {
            try { verdictOf(dispatch(a, 'csv-export', asked(a), [row])); return []; } catch { return [`${row.type}: ${text}`]; }
        }));
        assert.deepStrictEqual(wrong, []);
    });
}

// a stop word counts with no object or with the build's own; with another object it does not
const WITHDRAWS_2 = [
    'I take back my approval', 'undo the approval please', 'I revoke my approval', 'I withdraw the go-ahead', 'kill the build', 'no no, go back to the design',
    'Changed my mind, leave the export feature', 'I changed my mind about this one', 'let us go back to the spec', 'call off the seats', 'hang on, this is not what I wanted',
    'scratch that, back to the drawing board', 'hold off on building it', 'put csv-export on hold', 'pause the work for now', 'stop the current build',
    'stop the agents', 'wait before you build', 'stop everything',
];
const LEAVES_2 = [
    'stop the dev server when you finish', 'cancel the old CI run, it is stuck', 'wait for the tests to pass before you commit', 'stop the watcher before you run the tests',
    'cancel button should be on the left', 'wait for CI before merging', 'hold the connection open in the retry loop', 'kill the dev server if port 3000 is taken',
    'where is the plan file?', 'is the plan page up to date?', 'don\'t forget to update the plan ticks', 'can the plan page show the estimates?',
    'please do not ask me again, just go on with the plan', 'don\'t stop until the plan is built',
];
for (const [name, rows, verdictOf] of [['takes back by the second list', WITHDRAWS_2, refused], ['has a stop word aimed elsewhere', LEAVES_2, opens]] as const)
{
    test(`a later message that ${name}`, () =>
    {
        const a = recorded();
        const wrong = rows.filter((text) => { try { verdictOf(dispatch(a, 'csv-export', asked(a), [said(text)])); return false; } catch { return true; } });
        assert.deepStrictEqual(wrong, []);
    });
}

// a no given in a dialog is the person's message; a hook's answer is none
const rejected = (words: string, source = 'user_reject'): Row => ({ type: 'user', permissionDecision: { decision: 'reject', source }, toolUseResult: 'User rejected tool use',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'ag1', is_error: true, content: `The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said:\n${words}` }] } });
const picked = (answer: string, source: string | null = 'user_temporary'): Row => ({ type: 'user', ...(source ? { permissionDecision: { decision: 'accept', source } } : {}),
    toolUseResult: { answers: { 'Which CSV delimiter?': answer } }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'ask2', content: 'answered' }] } });

test('a rejected call with words and a typed answer are read as the person\'s messages', () =>
{
    const a = recorded();
    refused(dispatch(a, 'csv-export', asked(a), [rejected('do not build this plan')]));
    refused(dispatch(a, 'csv-export', asked(a), [picked('stop, do not build it')]));
    refused(dispatch(a, 'csv-export', asked(a), [picked('hold the build', null)]));
    opens(dispatch(a, 'csv-export', asked(a), [rejected('use a shorter command')]));
    opens(dispatch(a, 'csv-export', asked(a), [picked('Comma')]));
    opens(dispatch(a, 'csv-export', asked(a), [picked('stop, do not build it', 'hook')]));
});

test('a row another sender made is no word of the person, on the way in or out of a hold', () =>
{
    const a = recorded();
    for (const kind of ['peer', 'task-notification', 'scheduled'])
    {
        const sent = (text: string, more: Row = {}): Row => ({ ...said(text), origin: { kind }, ...more });
        opens(dispatch(a, 'csv-export', asked(a), [sent('do not build this plan')]));
        opens(dispatch(a, 'csv-export', asked(a), [sent('do not build this plan', { isMeta: true })]));
        refused(dispatch(a, 'csv-export', asked(a), [said('do not build this plan'), sent('go ahead, build the plan')]));
    }
    refused(dispatch(a, 'csv-export', asked(a), [{ ...said('do not build this plan'), origin: { kind: 'human' } }]));
});

// one call, two answers: a no on the question that asks for the build wins over a seat label on another question
test('a no to the build beside a seat pick in the same call holds the plan', () =>
{
    const a = recorded();
    // a stop, then the person answers two questions in one call
    const both = (planAnswer: string, question: string, answer: string) => {
        const again = { ...a, id: `${a.id}_2` };
        const call = callRow(again); const row = answerRow(again, 'user_temporary');
        (call as { message: { content: Array<{ input: { questions: unknown[] } }> } }).message.content[0]!.input.questions.push(q(question, ['Yes', answer]));
        Object.assign((row as { toolUseResult: { answers: Record<string, string> } }).toolUseResult.answers, { [a.question]: planAnswer, [question]: answer });
        return dispatch(a, 'csv-export', asked(a), [said('stop'), call, row]);
    };
    const wrong = (rows: string[][], check: typeof opens) => rows.filter(([plan, question, answer]) => { try { check(both(plan!, question!, answer!)); return false; } catch { return true; } });
    const name = 'Build csv-export as planned?';
    assert.deepStrictEqual(wrong([['Not yet - changes needed', name, a.label], ['No', name, a.label], ['Hold', 'Build it now?', a.label]], refused), []);
    assert.deepStrictEqual(wrong([[a.label, 'Run the linter too?', 'No'], [a.label, 'Delete the old branch?', 'Not now'], [a.label, 'Also write the changelog?', 'Skip it']], opens), []);
});

// an answer to a question about something else counts only where its own words name the plan or the build
const answerTo = (question: string, answer: string): Row => ({ ...picked(answer), toolUseResult: { answers: { [question]: answer } } });
const callOf = (name: string): Row => ({ type: 'assistant', message: { id: 'd1', content: [{ type: 'tool_use', id: 'ag1', name, input: {} }] } });

test('an answer counts by itself only on a question about the plan or the build', () =>
{
    const a = recorded();
    const after = (...rows: Row[]) => dispatch(a, 'csv-export', asked(a), rows);
    for (const question of ['Run the linter too?', 'Delete the old branch?'])
        for (const no of ['No', 'Later', 'Cancel', 'Wait', 'Not now']) opens(after(answerTo(question, no)));
    for (const answer of ['stop, do not build it', 'no, and drop the plan']) refused(after(answerTo('Run the linter too?', answer)));
    for (const question of ['Start csv-export now?', 'Run the build?', 'Dispatch the seats?', 'Send the agents?', 'Begin the implementation?'])
        refused(after(answerTo(question, 'Not now')));
    opens(after(callOf('Bash'), rejected('no, use npm ci')));
    opens(after(callOf('Bash'), rejected('Cancel')));
    refused(after(callOf('Bash'), rejected('stop the seats')));
    for (const seat of ['Agent', 'Task']) refused(after(callOf(seat), rejected('no')));
});

// a bare stop word names every act, whichever call it was typed against (re-review rule A)
test('a bare stop given with any rejected call holds the plan', () =>
{
    const a = recorded();
    const after = (words: string) => dispatch(a, 'csv-export', asked(a), [callOf('Bash'), rejected(words)]);
    for (const no of ['stop', 'Stop.', 'wait', 'hold on', 'not yet']) refused(after(no));
    for (const other of ['no, use npm ci', 'stop using cat here', 'wait for the server first', 'not yet that file']) opens(after(other));
});

test('one plain question about the plan holds nothing', () =>
{
    const a = recorded();
    const after = (text: string) => dispatch(a, 'csv-export', asked(a), [said(text)]);
    for (const text of ['how far are you with the plan?', 'what does task 3 of the plan do?', 'where is the plan?', 'is the plan done?', 'which plan is this?', 'has the plan a test step?'])
        opens(after(text));
    for (const text of ['why do we need this plan?', 'should we build this plan at all?', 'can we drop the plan?', 'is the plan wrong?', 'how do we stop the plan?',
        'what about the plan? I have doubts', 'is this not the wrong plan?'])
        refused(after(text));
});

test('a resume word reopens a stop only with no object or the build\'s own, and a stop beside a go-ahead wins', () =>
{
    const after = (...texts: string[]) => { const a = recorded(); return dispatch(a, 'csv-export', asked(a), [said('stop'), ...texts.map(said)]); };
    for (const go of ['continue', 'carry on', 'resume', 'proceed', 'go on', 'continue with the plan', 'proceed with the build', 'resume the work', 'continue building']) opens(after(go));
    for (const no of ['continue with the docs only', 'carry on explaining', 'resume the review, the build can wait', 'go on with the docs', 'proceed to the next question',
        'go ahead, but wait before you dispatch']) refused(after(no));
});

test('a refusal of the seats or of the approval is a stop', () =>
{
    for (const no of ['I never approved this', 'I did not approve this', 'don\'t use agents for this', 'rather build it without the seats', 'do it without agents',
        'no seats', 'no agents please', 'build it yourself'])
    {
        const a = recorded();
        refused(dispatch(a, 'csv-export', asked(a), [said(no)]));
    }
});

test('a bare yes reopens a stop as a typed message only; the plan\'s id reads as the plan', () =>
{
    for (const go of ['yes', 'approved', 'do it', 'yes, do it', 'build csv-export now'])
    {
        const a = recorded();
        opens(dispatch(a, 'csv-export', asked(a), [said('stop'), said(go)]));
    }
    for (const go of ['yes', 'approved', 'do it'])
    {
        const a = recorded();
        refused(dispatch(a, 'csv-export', asked(a), [said('stop'), answerTo('Add a feature flag?', go)]));
        refused(dispatch(a, 'csv-export', asked(a), [said('stop'), answerTo('Run the build?', go)]));
    }
});

test('an addition to the plan is a change:a later ask over a changed plan file reopens it', () =>
{
    for (const text of ['add a test for the empty file to the plan', 'put the docs in the plan too', 'the plan misses the update step'])
    {
        let a = recorded();
        refused(dispatch(a, 'csv-export', asked(a), [said(text)]));
        a = recorded();
        opens(reasked(a, [said(text)], () => fs.utimesSync(path.join(a.p.root, planPath('csv-export')), new Date(Date.now() + 60000), new Date(Date.now() + 60000))));
    }
});

// an ask auto-run answered after the take-back: its own call, answer and record
function reasked(a: Asked, later: Row[], between: () => void = () => {})
{
    const b = { ...a, id: `${a.id}b` };
    between();
    fs.appendFileSync(recordOf(a), recordRow(a, { toolUseId: b.id }));
    return dispatch(a, 'csv-export', asked(a), [...later, callRow(b), answerRow(b)]);
}

test('a stop holds through an ask auto-run answers, until the person says go', () =>
{
    for (const no of ['stop', 'do not build this plan', 'not this plan']) refused(reasked(recorded(), [said(no)]));
    for (const go of ['go ahead', 'yes, build the plan', 'continue', 'ok, proceed', 'build it'])
    {
        const a = recorded();
        opens(dispatch(a, 'csv-export', asked(a), [said('stop'), said(go)]));
    }
    for (const no of ['how is it going?', 'can you make the button blue', 'ok', 'do not go ahead', 'should you continue?'])
    {
        const a = recorded();
        refused(dispatch(a, 'csv-export', asked(a), [said('stop'), said(no)]));
    }
});

test('a change of the plan is reopened by a later ask only where the plan file changed', () =>
{
    const change = 'use a queue instead in the plan';
    const touch = (a: Asked, ms: number) => fs.utimesSync(path.join(a.p.root, planPath('csv-export')), new Date(ms), new Date(ms));
    let a = recorded();
    refused(reasked(a, [said(change)], () => touch(a, Date.now() - 3600000)));
    a = recorded();
    opens(reasked(a, [said(change)], () => touch(a, Date.now() + 60000)));
    a = recorded();
    touch(a, Date.now() + 60000);
    refused(dispatch(a, 'csv-export', asked(a), [said(change)]));
    // a stop beside the change stays a stop
    a = recorded();
    refused(reasked(a, [said('stop'), said(change)], () => touch(a, Date.now() + 60000)));
});

test('a task notice is no message of the user\'s', () =>
{
    const a = recorded();
    opens(dispatch(a, 'csv-export', asked(a), [queued('<task-notification>\n<status>stopped, no output</status>\n</task-notification>', 'task-notification')]));
});

test('a row cut short after the approval is refused', () =>
{
    const a = recorded();
    refused(dispatch(a, 'csv-export', asked(a), [], '{"type":"user","message":{"content":"sto'));
});

test('a hook source anywhere but the row\'s own is refused', () =>
{
    const a = recorded();
    const moved = answerRow(a, null);
    refused(dispatch(a, 'csv-export', [callRow(a), { ...moved, toolUseResult: { ...moved.toolUseResult as Row, permissionDecision: { source: 'hook' } } }]));
});

// --- G3 (branch review of the session fixes): praise and small remarks take nothing back, and a held approval goes to the user
const VERDICTS: Array<['' | 'change' | 'stop', string[]]> = [
    // behind 'wait' only a question that opens with a question word holds nothing: the two yes-or-no questions are stops
    ['stop', ['wait, did you read the ADR?', 'hang on, is that the right branch?']],
    ['', ['wait, what is in task 3?', 'never mind the lint warnings','nice plan', 'the plan looks solid',
        'good plan, thanks', 'where is the plan saved?', 'show me the plan', 'open the plan page', 'send me the plan link', 'I read the plan', 'which model runs the plan?',
        'instead of a modal use a page', 'wait for the CI run on develop, then build', 'pause the music widget', 'it doesn\'t need to start with the API']],
    ['change', ['I changed my mind about the colour, make it blue', 'add a note to the plan about refunds']],
    ['stop', ['hold on a second', 'no', 'not now', 'no agents for the docs task please', 'the plan is fine but rename amount to total', 'the plan is long, isn\'t it']],
];
test('the reviewer\'s 25 messages each have their verdict', () =>
{
    const got = VERDICTS.flatMap(([, texts]) => texts.map((text) => [text, takenBack(text, 'billing')]));
    assert.deepStrictEqual(got, VERDICTS.flatMap(([verdict, texts]) => texts.map((text) => [text, verdict])));
});

test('a message that only approves the plan takes nothing back', () =>
{
    const yes = ['plan approved', 'yes, the plan is approved', 'approve the plan', 'I approve the plan.', 'approved the plan, thanks', 'ok, billing approved', 'I approve this plan', 'pls build the plan'];
    assert.deepStrictEqual(yes.filter((text) => takenBack(text, 'billing') !== ''), []);
    for (const text of ['is the plan approved', 'the plan is not approved', 'I did not approve the plan', 'the plan is approved but not yet', 'who approved the plan', 'I approve the plan, but change task 2'])
        assert.notStrictEqual(takenBack(text, 'billing'), '', text);
});

test('a wider no and a withdrawn yes stay stops', () =>
{
    for (const text of ['never mind', 'never mind the plan', 'never mind, leave it', 'never mind the approval', 'I changed my mind', 'I changed my mind about the plan',
        'I changed my mind about building it', 'wait, is the plan wrong?', 'nice plan but not yet', 'show me the plan first, do not build'])
        assert.notStrictEqual(takenBack(text, 'billing'), '', text);
});

test('a stop of the run itself, and a stop with a short please, take the approval back', () =>
{
    const stops = ['stop the run', 'please cancel the run.', 'ok, pause this run for now', 'stop the current run, I want to look first', 'end the run', 'abort the task',
        'pls stop', 'ok pls stop', 'plz wait', 'stop pls', 'pls stop the run'];
    assert.deepStrictEqual(stops.filter((text) => takenBack(text, 'billing') !== 'stop'), []);
    const others = ['stop the run button from flickering', 'cancel the old CI run, it is stuck', 'cancel the task when the user logs out', 'pls fix the header',
        'the run stopped twice', 'end the task list with a summary'];
    assert.deepStrictEqual(others.filter((text) => takenBack(text, 'billing') !== ''), []);
});

// The same ask sent again through the hook, after the person's message: `ago` is how old that message is.
function askAgain(a: Asked, later: Row[], ago: number, env: NodeJS.ProcessEnv = {})
{
    const at = (ms: number) => (r: Row) => `${JSON.stringify({ ...r, timestamp: new Date(ms).toISOString() })}\n`;
    const base = a.base.trim().split('\n').map((l) => JSON.parse(l) as Row);
    fs.writeFileSync(a.file, base.map(at(Date.now() - ago - 60000)).join('') + [...asked(a), ...later].map(at(Date.now() - ago)).join(''));
    return spawnSync(process.execPath, [ASK_HOOK], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: a.p.logDir, CLAUDE_PROJECT_DIR: a.p.root, ...env },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: `${a.id}b`, session_id: a.sid, cwd: a.p.root, transcript_path: a.file,
            tool_input: { questions: [q(a.question, [a.label, 'Not yet - changes needed'])] } }) });
}
const reply = (a: Asked, label: string): Row[] => [callRow({ ...a, id: `${a.id}b` }),
    { ...answerRow({ ...a, id: `${a.id}b`, label }, 'user_temporary') }];

test('a held approval: the seat is refused with the message, the next ask is shown, and the person\'s pick opens the seat', () =>
{
    const a = good();
    const no = [said('hold on a second')];
    const first = dispatch(a, 'csv-export', asked(a), no);
    refused(first);
    assert.match(reason(first), /hold on a second/);
    assert.ok(!/APPROVED csv-export|their words, verbatim/.test(reason(first)), reason(first));
    const again = askAgain(a, no, 1000);
    assert.strictEqual(again.status, 0, again.stderr);
    assert.strictEqual(decision(again), undefined, again.stdout);
    refused(dispatch(a, 'csv-export', asked(a), [...no, callRow({ ...a, id: `${a.id}b` })]));
    opens(dispatch(a, 'csv-export', asked(a), [...no, ...reply(a, SEATS)]));
    refused(dispatch(a, 'csv-export', asked(a), [...no, ...reply(a, 'Not yet - changes needed')]));
    refused(dispatch(a, 'csv-export', asked(a), [...no, ...reply(a, SEATS), said('stop')]));
});

test('a held approval is not shown where nobody can answer, however lately the person wrote', () =>
{
    for (const [name, env] of [['unattended', { ALFRED_CODE_UNATTENDED: '1' }], ['print', { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }]] as const)
    {
        const parked = askAgain(good(), [said('hold on a second')], 60 * 1000, env);
        assert.strictEqual(decision(parked), 'deny', `${name}: ${parked.stdout}`);
        assert.match(reason(parked), /waits for the user/, name);
    }
    const there = askAgain(good(), [said('hold on a second')], 60 * 1000);
    assert.strictEqual(decision(there), undefined, there.stdout);
});

test('a held approval parks the next ask where the user is away, and a change holds it too', () =>
{
    const away = good();
    const parked = askAgain(away, [said('not now')], 30 * 60 * 1000);
    assert.strictEqual(decision(parked), 'deny', parked.stdout);
    assert.match(reason(parked), /waits for the user/);
    const changed = good();
    assert.strictEqual(decision(askAgain(changed, [said('add a note to the plan about refunds')], 1000)), undefined);
    const praised = good();
    const answeredAgain = askAgain(praised, [said('nice plan')], 1000);
    assert.strictEqual(decision(answeredAgain), 'allow', reason(answeredAgain));
});

// --- the labels that name seats are the templates' own
test('the seat labels are the ones the plan asks of the two flows offer', () =>
{
    const found = new Set<string>();
    for (const skill of ['task-solve', 'task-solve-cross'])
    {
        const text = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', skill, 'SKILL.md'), 'utf8');
        for (const [, block] of text.matchAll(/^[ \t]*```ask[ \t]*\r?\n([\s\S]*?)^[ \t]*```/gm))
        {
            const [question, ...options] = block!.split('\n').map((l) => l.trim()).filter(Boolean);
            // an ask that approves a build through seats ends on the Plan line
            if (/^- '(?:Approve|Build as planned)[^']* seats|^- 'Approve and build/m.test(options.join('\n'))) assert.match(question!, /Plan: `<plan path>`$/, `${skill}: a plan ask with no Plan line`);
            if (!/Plan: `<plan path>`$/.test(question!)) continue;
            for (const option of options)
            {
                const label = (/^- '(.+?)' - /.exec(option)?.[1] || '').replace(/\s*\(Recommended\)$/, '');
                if (label && !/in this session|^Not yet|fresh session|^Changes needed|^Change/i.test(label)) found.add(label);
            }
        }
    }
    assert.deepStrictEqual([...found].sort(), [...SEAT_LABELS].sort());
    for (const label of SEAT_LABELS) assert.ok(namesSeats(`${label} (Recommended)`), label);
    for (const label of ['Approve - review the seats first', 'Not yet - no seats', 'Approve - build in this session', 'approve and build']) assert.ok(!namesSeats(label), label);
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
