// Under a live auto-run stamp the prose-ask and done-close holds reach an away user too (the user's ruling, 2026-12-21): the hold asks no person, it tells
// the model to decide or park. A printed run close and a read-only answer to a typed question stay unheld. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOLD_TAIL, HOOK, TMP, live, project, rowsOf, toolResult, toolUse, typedAgo, typedRow, type Project, type Row } from './auto-run-asks-fixture.mts';
import { transcript as fixtureTranscript } from './auto-run-fixture.mts';
import { cpuMs } from './cpu-fixture.mts';
import { proseAskMatch } from '../stack/hooks/guard-stop-contract-prose-ask.mts';

const MAY_I = 'The report folder sits outside the project. May I read it? If yes, type go.';
const DONE_REPLY = 'Step 3 is done. The next step is the docs pass.';
const DONE_AUTO = 'Auto-run is on: where the user\'s request covers the next action, decide it and do it in this turn. Work they did not ask for or ruled out, and an act that waits for the user (a commit or push their rules reserve, an outward act, a deletion), is left undone and goes under \'Left for you\' in the close - never into an ask.' + HOLD_TAIL;
const PROSE_AUTO = 'Auto-run is on: this turn ends on a question. Where the user\'s request covers it, decide it and go on. Work they did not ask for or ruled out, a commit, push, merge, publish, post, spend or deletion their rules reserve, is not the run\'s to decide: leave it undone and list it under \'Left for you\' in the close - never put it as an ask.' + HOLD_TAIL;
const AWAY_OFF = { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:away-hold' };

// Every row reads as typed 20 minutes ago: the user is away.
function typedLongAgo(extra: Row[] = []): string
{
    const t = fixtureTranscript(TMP, extra);
    const at = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    const rows = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => ({ ...(JSON.parse(l) as Row), timestamp: at }));
    fs.writeFileSync(t, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return t;
}

function stop(p: Project, sid: string, t: string, reply: string, env: NodeJS.ProcessEnv = {}, extra: Row = {}): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply, ...extra }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root, ...env } });
}

// A tool call after the last block: the Stop chain reopens and the next close is judged again.
function toolCall(t: string, id: string): void
{
    const at = new Date(Date.now() + 2000).toISOString();
    fs.appendFileSync(t, [toolUse(id), toolResult(id)].map((r) => JSON.stringify({ ...r, timestamp: at })).join('\n') + '\n');
}
const AGAIN = { stop_hook_active: true };

const rows = (p: Project, sid: string): Row[] => rowsOf(p, sid) as unknown as Row[];
const unattendedRows = (p: Project, sid: string): Row[] => rows(p, sid).filter((x) => x.mode === 'unattended');

function assertLogged(p: Project, sid: string, r: { stderr: string; status: number | null }, kind: string): void
{
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(unattendedRows(p, sid).map((x) => x.kind), [kind]);
}

test('a may-I close under auto-run, user away, is held with the auto text', () =>
{
    const p = live('away-may');
    const r = stop(p, 'away-may', typedLongAgo(), MAY_I);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), PROSE_AUTO);
    assert.strictEqual(rows(p, 'away-may').filter((x) => x.verdict !== 'allow' && /prose-ask/.test(JSON.stringify(x))).length, 1, JSON.stringify(rows(p, 'away-may')));
    assert.strictEqual(unattendedRows(p, 'away-may').length, 0, 'held, so not logged as passed');
});

test('a done close under auto-run, user away, is held with the auto text', () =>
{
    const p = live('away-done');
    const r = stop(p, 'away-done', typedLongAgo(), DONE_REPLY);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), DONE_AUTO);
});

test('the away hold fires once per cycle', () =>
{
    for (const [sid, reply] of [['away-once-may', MAY_I], ['away-once-done', DONE_REPLY]] as const)
    {
        const p = live(sid);
        const t = typedLongAgo();
        assert.strictEqual(stop(p, sid, t, reply).status, 2, sid);
        const second = stop(p, sid, t, reply, {}, { stop_hook_active: true });
        assert.strictEqual(second.status, 0, second.stderr);
    }
});

// Where the once-per-cycle mark cannot be written, the continuation stands down: never a hold that loops.
test('an unwritable temp folder never loops the away hold', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const p = live('away-ro');
    const sealed = fs.mkdtempSync(path.join(TMP, 'ro-'));
    fs.chmodSync(sealed, 0o500);
    try
    {
        const t = typedLongAgo();
        // no count can be written: no away hold at all
        assertLogged(p, 'away-ro', stop(p, 'away-ro', t, MAY_I, { ALFRED_CODE_HOOK_LOG_DIR: sealed }), 'prose-ask');
        const second = stop(p, 'away-ro', t, MAY_I, { ALFRED_CODE_HOOK_LOG_DIR: sealed }, AGAIN);
        assert.strictEqual(second.status, 0, second.stderr);
    }
    finally { fs.chmodSync(sealed, 0o700); }
});

test('the away hold is capped at 3 per typed prompt, and a new prompt starts over', () =>
{
    const p = live('away-cap');
    const t = typedLongAgo();
    const statuses: (number | null)[] = [];
    for (let i = 0; i < 5; i += 1)
    {
        statuses.push(stop(p, 'away-cap', t, MAY_I, {}, i ? AGAIN : {}).status);
        // the harness writes a hold's text back as a user row, with and without its meta flag: neither is a typed prompt
        const at = new Date(Date.now() - (15 - i) * 60 * 1000).toISOString();
        fs.appendFileSync(t, JSON.stringify({ ...typedRow(`Stop hook feedback:\nheld ${i}`), timestamp: at, ...(i % 2 ? { isMeta: true } : {}) }) + '\n');
        toolCall(t, `toolu_cap${i}`);
    }
    assert.deepStrictEqual(statuses, [2, 2, 2, 0, 0]);
    assert.deepStrictEqual(unattendedRows(p, 'away-cap').map((x) => x.kind), ['away-hold-cap', 'away-hold-cap']);
    const at = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    fs.appendFileSync(t, JSON.stringify({ ...typedRow('now the tests'), timestamp: at }) + '\n');
    assert.strictEqual(stop(p, 'away-cap', t, MAY_I).status, 2, 'a new typed prompt starts over');
});

test('a garbage away count holds nothing', () =>
{
    const p = live('away-junk');
    const t = typedLongAgo();
    assert.strictEqual(stop(p, 'away-junk', t, MAY_I).status, 2);
    const counts = fs.readdirSync(p.logDir).filter((f) => f.endsWith('.away'));
    assert.strictEqual(counts.length, 1, 'one count file');
    fs.writeFileSync(path.join(p.logDir, counts[0]!), '{torn');
    toolCall(t, 'toolu_junk');
    assertLogged(p, 'away-junk', stop(p, 'away-junk', t, MAY_I, {}, AGAIN), 'prose-ask');
});

// The run can go on by itself only past a next step of its own, or a plan it approves.
test('an away done close is held only with a next step of the run\'s own or a plan that waits', () =>
{
    const held = [
        DONE_REPLY,
        'Step 3 is done. Next: the docs pass.',
        'The plan is finished. Waiting for your approval: docs/plan.md.',
        'Step 3 is done. Not pushed.\nLeft for you: push develop.\nThe next step is the docs pass.',
        'Progress: 2 of 5 steps\nDone: step 2.\nLeft for you: nothing. The next step is task 3.',
    ];
    held.forEach((reply, i) =>
    {
        const sid = `away-step-${i}`;
        const r = stop(live(sid), sid, typedLongAgo(), reply);
        assert.strictEqual(r.status, 2, reply);
        assert.strictEqual(r.stderr.trim(), DONE_AUTO, reply);
    });
    const passed = [
        'The change is committed and not pushed.',
        'Done. The branch is not pushed.\nLeft for you: push develop.',
        'Result: done, not pushed.\nLeft for you: push develop.',
        'All tests pass. Open items: none.',
        'The review is done. Two bugs were not fixed: both predate the change.',
        'The fix is done. The Windows leg was not run: it needs the VM.',
        'The audit is done. 3 findings are still open: they need your ruling.',
        'Step 3 is done. Not pushed.\nLeft for you: the next step is yours, push develop.',
        'Step 3 is done. Not pushed.\n**Left for you:**\n- push develop\n- next: the release',
        'The plan is done. Not pushed.\nLeft for you: waiting for your approval of the plan.',
        'Step 3 is done. Not pushed. **Next step:** yours.',
    ];
    passed.forEach((reply, i) =>
    {
        const sid = `away-pass-${i}`;
        const r = stop(live(sid), sid, typedLongAgo(), reply);
        assert.strictEqual(r.status, 0, `${reply}: ${r.stderr}`);
    });
});

// One away Stop in a fresh project: 2 held, 0 passed. `prior` is the transcript's rows before the reply.
let drive = 0;
function away(reply: string, prior: Row[] = []): { status: number | null; stderr: string; p: Project; sid: string }
{
    drive += 1;
    const sid = `away-drive-${drive}`;
    const p = live(sid);
    const r = stop(p, sid, typedLongAgo(prior), reply);
    return { status: r.status, stderr: r.stderr, p, sid };
}
function assertAway(status: 0 | 2, replies: string[], prior: Row[] = []): void
{
    const got = replies.map((reply) => [reply, away(reply, prior).status]);
    assert.deepStrictEqual(got, replies.map((reply) => [reply, status]));
}

test('a next step that opens with an act of the user\'s passes, and a hyphenated word is no such act', () =>
{
    assertAway(0, ['send it to the team', 'post the summary', 'paste the message', 'share the link', 'forward the report', 'send this to the channel', 'share them', 'post your update']
        .map((step) => `The draft is done. Next: ${step}.`));
    assertAway(2, ['post-processing of the output', 'share the parser between the two hooks', 'forward the errors to the logger', 'send the post-build hook its arguments']
        .map((step) => `Step 1 is done. Next: ${step}.`));
});

test('a counted \'Next steps (2)\' heading is read as the heading of its list', () =>
{
    assertAway(0, ['The parser is done.\n\n## Next steps (2)\n\n- sign in to npm yourself']);
    assertAway(2, ['The parser is done.\n\n## Next steps (2)\n\n- the docs pass', 'The parser is done.\n\n## **Next steps** (1)\n- the docs pass']);
});

test('the near forms of a next step of the run\'s own are held', () =>
{
    assertAway(2, [
        'Step 1 is done. Next steps: the docs pass.',
        'Step 1 is done.\n**Next steps:** the docs pass, then the changelog.',
        'The parser is done.\n\n## Next steps\n\n- the docs pass\n- the changelog',
        'The parser is done.\n\n### Next step\nThe docs pass.',
        'Step 1 is done. The next steps are the docs pass and the changelog.',
        'Step 1 is done. My next step is the docs pass.',
        'The parser is done, and the next step is the docs pass.',
        'Step 1 is done. Next step - the docs pass.',
        'Step 1 is done. Next step \u2014 the docs pass.',
        'The first half is done. Still to do: the docs you asked for.',
        'Step 1 is done. Next: the changelog you wanted.',
    ]);
});

test('a next step that is the user\'s passes', () =>
{
    assertAway(0, [
        'Step 3 is done. The next step is a review by you.',
        'Step 3 is done. Next step: push develop when you are back.',
        'Step 3 is done. Next: push develop.',
        'Step 3 is done. The next steps are for you: read it and pick a layout.',
        'Step 3 is done. Next: no work is left.',
        'Step 3 is done. My next step is to merge the branch.',
        'Step 3 is done. Next step: the user picks a layout.',
        'Step 3 is done.\n\n## Next steps\n\n- publish the package\n- your review',
    ]);
});

test('a Left for you list is read past blank lines, a heading and a count', () =>
{
    assertAway(0, [
        'Done. Not pushed.\nLeft for you:\n\n- Next: run the release.',
        'Done. Not pushed.\n\n## Left for you\n\n- Next: run the release.',
        'Done. Not pushed.\nLeft for you (2):\n- Next: run the release.\n- Next: the changelog.',
        'Done. Not pushed.\n\n### Left for you (1)\n\n- Next: run the release.',
        // the label stands before the last 1,500 characters of the reply
        `Done. Not pushed.\nLeft for you:\n- Next: run the release.\n${'- the release notes item\n'.repeat(80)}- Next: the changelog.`,
    ]);
});

// The done-close exemptions judge a step the away read alone took for pending, too.
test('a done-close exemption holds nothing for an away run', () =>
{
    assertAway(0, [
        'Phase 1 is done. Next: open a fresh session and paste this.\n\n```\n/task-solve docs/plan.md\n```',
        'The draft is done. Next: send it to the team.\n\nThe text is below:\n\nHi all, the parser is ready.',
    ]);
    const edited = [typedRow('Is the parser done?'), toolUse('toolu_edit', 'Edit'), toolResult('toolu_edit')];
    assertAway(0, ['The parser is done. Next: the docs pass.'], edited);
});

test('an approval wait is the user\'s approval of a draft', () =>
{
    assertAway(2, [
        'The plan is done. It waits for your approval.',
        'The draft is done. The spec needs approval.',
        'The plan is done, not pushed, and waits for your approval.',
    ]);
    assertAway(0, [
        'The design is committed and not pushed. The API token needs approval from the vendor.',
        'The plan no longer needs approval and is done. Not pushed.',
        'The design is done and not pushed. The spec does not need approval.',
    ]);
});

test('the log of an away done hold names the matched step or approval', () =>
{
    for (const [reply, named] of [[DONE_REPLY, 'next step is the docs pass'], ['The plan is finished. Waiting for your approval: docs/plan.md.', 'Waiting for your approval']] as const)
    {
        const r = away(reply);
        assert.strictEqual(r.status, 2, r.stderr);
        const log = JSON.stringify(rows(r.p, r.sid));
        assert.ok(log.includes(named), log);
        assert.ok(!log.includes('hand-back'), log);
    }
});

// A standing auto-run keeps no stamp file, and a transcript with no typed row names no prompt: the count still caps.
test('the cap holds where neither a typed prompt nor the stamp file can be read', () =>
{
    const p = project();
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    const t = path.join(p.root, 't.jsonl');
    const at = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    fs.writeFileSync(t, JSON.stringify({ type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }) + '\n');
    const statuses: (number | null)[] = [];
    for (let i = 0; i < 5; i += 1)
    {
        statuses.push(stop(p, 'away-standing', t, MAY_I, {}, i ? AGAIN : {}).status);
        toolCall(t, `toolu_standing${i}`);
    }
    assert.deepStrictEqual(statuses, [2, 2, 2, 0, 0]);
});

test('an away question or prose ask is held, a Left for you line or not', () =>
{
    ['Done. Not pushed.\nLeft for you: push develop.\nWhich layout do you prefer?', 'Left for you: push develop. Say the word and I push.'].forEach((reply, i) =>
    {
        const sid = `away-left-${i}`;
        const r = stop(live(sid), sid, typedLongAgo(), reply);
        assert.strictEqual(r.status, 2, reply);
        assert.strictEqual(r.stderr.trim(), PROSE_AUTO, reply);
    });
});

test('a live background task passes the away hold', () =>
{
    const p = live('away-bg');
    assertLogged(p, 'away-bg', stop(p, 'away-bg', typedLongAgo(), MAY_I, {}, { background_tasks: [{ id: 'a1', type: 'subagent', status: 'running' }] }), 'prose-ask');
    // an empty registry is nothing out: held
    assert.strictEqual(stop(live('away-nobg'), 'away-nobg', typedLongAgo(), MAY_I, {}, { background_tasks: [] }).status, 2);
});

test('background work that cannot be read holds', () =>
{
    // no transcript and no registry: liveBackgroundWork answers null, and the count is keyed by the stamp
    const p = live('away-unknown');
    const r = stop(p, 'away-unknown', '', MAY_I);
    assert.strictEqual(r.status, 2, r.stderr);
});

test('the away-hold part off logs and passes', () =>
{
    const p = live('away-off');
    assertLogged(p, 'away-off', stop(p, 'away-off', typedLongAgo(), MAY_I, AWAY_OFF), 'prose-ask');
});

test('without auto-run an away print-mode close is logged, not held', () =>
{
    const p = project();
    assertLogged(p, 'away-print', stop(p, 'away-print', typedLongAgo(), MAY_I, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), 'prose-ask');
});

// The auto-run skill's close lists what waits for the user: holding it again would only keep an away run going.
test('a printed run close is logged, not held', () =>
{
    const closes: [string, string, string][] = [
        ['away-close-done', 'Done: step 3 is finished. The branch is not pushed.\nLeft for you: push develop.', 'done-close'],
        ['away-close-result', 'Result: done, not pushed.\nLeftovers: may I push develop? If yes, type go.', 'prose-ask'],
    ];
    for (const [sid, reply, kind] of closes)
    {
        const p = live(sid);
        assertLogged(p, sid, stop(p, sid, typedLongAgo(), reply), kind);
    }
});

test('a run close short of its progress total is still held', () =>
{
    const p = live('away-short');
    const r = stop(p, 'away-short', typedLongAgo(), 'Progress: 2 of 5 steps\nDone: step 2.\nLeft for you: nothing. The next step is task 3.');
    assert.strictEqual(r.status, 2, r.stderr);
});

// A question gets an answer, not the work: 'decide it and go on' would start work nobody asked for.
test('a read-only answer to a typed question is logged, not held', () =>
{
    const p = live('away-q');
    const t = typedLongAgo([typedRow('why does the lint step fail?'), { type: 'assistant', entrypoint: 'cli', message: { id: 'mq', role: 'assistant', content: [{ type: 'text', text: 'It fails.' }] } }]);
    assertLogged(p, 'away-q', stop(p, 'away-q', t, 'The lint step reads tracked files only. Want me to stage the new file?'), 'prose-ask');
});

test('an attended may-I close is held with the ask text', () =>
{
    const p = project();
    const r = stop(p, 'away-att', typedAgo(), MAY_I);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes('Re-emit the pending decision as ONE AskUserQuestion call'), r.stderr);
});

test('if-yes-type-go alone is a prose ask', () =>
{
    assert.notStrictEqual(proseAskMatch('Ready. If yes, type go.'), null);
    assert.notStrictEqual(proseAskMatch('If so, reply \'ok\' and the rest follows.'), null);
    assert.strictEqual(proseAskMatch('The CLI asked me to type go and I did.'), null);
    assert.strictEqual(proseAskMatch('Mayan dates parse now.'), null);
});

test('a may-I question is a prose ask', () =>
{
    assert.notStrictEqual(proseAskMatch('May I read the v2.1 notes?'), null);
    assert.notStrictEqual(proseAskMatch('It\'s outside the project. May I read it?'), null);
    assert.notStrictEqual(proseAskMatch('The \'report\' folder is outside. May I read it?'), null);
});

test('a quoted or reported may-I is no prose ask', () =>
{
    for (const text of [
        'The installer prints \'May I overwrite the file?\' and stops.',
        'The log line read "Ready. May I continue?" before the crash.',
        'The reviewer asked: may I see the log? I sent it.',
    ]) assert.strictEqual(proseAskMatch(text), null, text);
});

test('a quote line or a shown prompt is no ask to an attended user', () =>
{
    [
        'The page shows this block.\n> May I push develop?\nNothing else changed.',
        'The table has one row.\n| If yes, type go. | prompt text |\nNothing else changed.',
        'The banner reads: may I push develop? It comes from the installer.',
        'The tool prompts: if yes, type go. That is its own line.',
        'The dialog shows: may I continue? I closed it.',
        'The installer prompt: if so, reply ok. It is printed on every run.',
        'The script checks the flag. If so, write ok to the log. Nothing else changed.',
    ].forEach((reply, i) =>
    {
        const r = stop(project(), `away-shown-${i}`, typedAgo(), reply);
        assert.strictEqual(r.status, 0, `${reply}: ${r.stderr}`);
    });
});

test('the plain asks stay asks', () =>
{
    for (const text of ['May I push develop?', 'If yes, type go.', '**May I push develop?**', 'If so, send \'ok\'.']) assert.notStrictEqual(proseAskMatch(text), null, text);
});

test('a 100,000-character line is read in under a second', () =>
{
    for (const text of ['may i '.repeat(17000), `> ${'if yes, type '.repeat(8000)}`, `${' '.repeat(100000)}may i`])
    {
        const cpu = cpuMs(() => proseAskMatch(text));
        assert.ok(cpu < 1000, `${Math.round(cpu)} ms of CPU for ${text.slice(0, 20)}`);
    }
});

test('a quoted or reported if-yes-type-go is no prose ask', () =>
{
    for (const text of [
        'The installer printed \'Ready. If yes, type go.\' and stopped.',
        'The prompt says: if yes, type go. I typed it.',
    ]) assert.strictEqual(proseAskMatch(text), null, text);
});
