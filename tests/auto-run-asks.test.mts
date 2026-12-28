// Under auto-run an ask is answered, parked or left to the run, whoever is at the terminal (the user's field ruling, 2026-12-19, D1).
// Each case spawns the stop-contract hook with one PreToolUse AskUserQuestion payload under a live auto-run stamp and a user who typed a
// minute ago, then reads its stdout and the ledger. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { foreignWords } from '../scripts/hook-test-env.mts';
import { OWN_FILES_WORDS } from '../stack/hooks/quality-run-constants.mts';
import { DEV_TIME_ASKS } from '../stack/hooks/guard-stop-contract-auto-ask-constants.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { transcript as fixtureTranscript } from './auto-run-fixture.mts';
import { HOOK, TMP, type Question, type Project, PARK_LEAD, DECIDE, REPEAT, COVERED, project, q, typedRow, toolUse, toolResult, classifierDenial, MINUTE, typedAgo, append, send, decision, reason, answers, rowsOf, kinds, live, parkText, assertParked, COMMIT_WHY, HOLD_TAIL } from './auto-run-asks-fixture.mts';

test('a plain ask is answered while the user typed a minute ago', () =>
{
    const p = live('r1');
    const one = q('Which way?', ['The short way (Recommended)', 'Stop']);
    const r = send(p, 'r1', [one], typedAgo());
    assert.strictEqual(decision(r), 'allow', r.stdout);
    assert.deepStrictEqual(answers(r), { 'Which way?': 'The short way (Recommended)' });
    assert.strictEqual(kinds(p, 'r1', 'auto-answer').length, 1);
    assert.strictEqual(kinds(p, 'r1', 'auto-ask-waits').length, 0);
});

test('a waits-for-you plan approval whose mark opens Approve is answered', () =>
{
    for (const label of ['Approve - build in this session (Recommended)', 'Build as planned - in this session (Recommended)'])
    {
        const p = live('r2');
        const r = send(p, 'r2', [q('waits for you: a plan approval. Build it?', [label, 'Not yet - changes needed'])], typedAgo());
        assert.deepStrictEqual(answers(r), { 'waits for you: a plan approval. Build it?': label }, r.stdout);
    }
});

test('Approve and push under waits for you is parked', () =>
{
    const p = live('r3');
    const r = send(p, 'r3', [q('waits for you: a plan approval. Build it?', ['Approve and push (Recommended)', 'Not yet'])], typedAgo());
    assertParked(p, 'r3', r, /^Not asked - auto-run is on and this act waits for the user \(/);
    assert.strictEqual(answers(r), null);
});

test('a waits-for-you multi-select is parked, not decided', () =>
{
    const p = live('r4');
    const r = send(p, 'r4', [q('waits for you: delete these folders?', ['old-a (Recommended)', 'old-b'], true)], typedAgo());
    assertParked(p, 'r4', r, 'waits for you: delete these folders?');
});

test('an unmarked waits-for-you ask is parked, not decided', () =>
{
    const p = live('r5');
    assertParked(p, 'r5', send(p, 'r5', [q('waits for you: delete these folders?', ['Delete them', 'Keep them'])], typedAgo()), 'waits for you: delete these folders?');
    const two = live('r5b');
    assertParked(two, 'r5b', send(two, 'r5b', [q('waits for you: delete these folders?', ['Delete them (Recommended)', 'Keep them (Recommended)'])], typedAgo()), 'waits for you: delete these folders?');
});

test('an Approve label that names no spec, design or plan is parked', () =>
{
    const p = live('r6');
    assertParked(p, 'r6', send(p, 'r6', [q('waits for you: delete the old folders?', ['Approve - delete X (Recommended)', 'Not yet'])], typedAgo()), 'waits for you: delete the old folders?');
    const pair = live('r6b');
    const r = send(pair, 'r6b', [q('waits for you: approve the design?', ['Approve (Recommended)', 'Not yet'])], typedAgo());
    assert.deepStrictEqual(answers(r), { 'waits for you: approve the design?': 'Approve (Recommended)' }, r.stdout);
});

test('an unmarked commit consent is parked', () =>
{
    const p = live('r7');
    const r = send(p, 'r7', [q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])], typedAgo());
    assertParked(p, 'r7', r, /a commit or push consent - it needs the user's own OK/);
});

test('the same commit ask after a typed \'commit it\' is covered', () =>
{
    const p = live('r8');
    const r = send(p, 'r8', [q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])], typedAgo([typedRow('commit it')]));
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.strictEqual(reason(r), COVERED);
    assert.strictEqual(kinds(p, 'r8', 'auto-ask-covered').length, 1);
    assert.strictEqual(kinds(p, 'r8', 'auto-ask-parked').length, 0);
});

test('an Approve label is no commit consent', () =>
{
    const p = live('r9');
    const r = send(p, 'r9', [q('Plan ready. Build it?', ['Approve - build in this session (Recommended)', 'Not yet'])], typedAgo([typedRow('go')]));
    assert.deepStrictEqual(answers(r), { 'Plan ready. Build it?': 'Approve - build in this session (Recommended)' }, r.stdout);
});

test('each park reason is denied with the park text', () =>
{
    const foreign = `${foreignWords(3, 11)}?`;
    const cases: Array<[string, Question[], string]> = [
        ['unreadable shape', [{ question: 'Which way?', header: 'H', multiSelect: false } as unknown as Question], 'a question the hook cannot read'],
        ['waits for you', [q('waits for you: money. Pay?', ['Pay it (Recommended)', 'Not now'])], 'waits for you: money. Pay?'],
        ['outward pick', [q('Done. Next?', ['Push to origin (Recommended)', 'Not now'])], 'an outward pick'],
        ['billed pick', [q('Gate ready. Run it?', ['Run it, cap $5 (Recommended)', 'Not now'])], 'a billed run'],
        ['non-English', [q(foreign, [`${foreignWords(2, 12)} (Recommended)`, foreignWords(2, 13)])], 'an ask the English list cannot read'],
    ];
    cases.forEach(([name, questions, why], i) =>
    {
        const sid = `rp${i}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, questions, typedAgo()), why);
        assert.ok(name);
    });
});

test('a classifier denial writes an auto-ask-parked row', () =>
{
    const p = live('r10');
    const t = typedAgo([toolUse('tool-denied'), classifierDenial('tool-denied')]);
    const r = send(p, 'r10', [q('Which way?', ['Go on (Recommended)', 'Stop'])], t);
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.ok(reason(r).includes('an ask after the auto-mode classifier denied a call'), reason(r));
    assert.strictEqual(kinds(p, 'r10', 'auto-ask-parked').length, 1);
    assert.strictEqual(kinds(p, 'r10', 'auto-answer').length + kinds(p, 'r10', 'auto-ask-waits').length, 0);
});

test('each decide reason is denied with the decide text', () =>
{
    const cases: Array<[string, Question[]]> = [
        ['multi-select', [q('Which sections?', ['Intro (Recommended)', 'Body'], true)]],
        ['two marks', [q('Which file?', ['Fix a.mts (Recommended)', 'Fix b.mts (Recommended)'])]],
        ['no mark', [q('Which file?', ['Fix a.mts', 'Fix b.mts'])]],
        ['grade under pass', [q('The plan scored 60/100 (level 90). Next?', ['Build it (Recommended)', 'Revise'])]],
    ];
    cases.forEach(([name, questions], i) =>
    {
        const sid = `rd${i}`;
        const p = live(sid);
        const r = send(p, sid, questions, typedAgo());
        assert.strictEqual(decision(r), 'deny', `${name}: ${r.stdout}`);
        assert.strictEqual(reason(r), DECIDE, name);
        const decided = kinds(p, sid, 'auto-ask-decided');
        assert.strictEqual(decided.length, 1, name);
        assert.strictEqual(decided[0]?.detail?.questions?.length, 1, name);
        assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 0, name);
    });
});

test('an unmarked billed ask parks, not decides', () =>
{
    const p = live('r11');
    const billed = { question: 'Gate ready. Run it?', header: 'H', multiSelect: false,
        options: [{ label: 'Run it', description: 'five billed Sonnet runs, cap 5 dollars' }, { label: 'Not now', description: 'd' }] };
    assertParked(p, 'r11', send(p, 'r11', [billed], typedAgo()), 'a billed run');
});

test('an outward multi-select parks, not decides', () =>
{
    const p = live('r12');
    assertParked(p, 'r12', send(p, 'r12', [q('Which of these next?', ['Push to origin', 'Fix the lint (Recommended)'], true)], typedAgo()), 'an outward pick');
});

test('an unmarked non-English ask parks, not decides', () =>
{
    const p = live('r13');
    assertParked(p, 'r13', send(p, 'r13', [q(`${foreignWords(3, 21)}?`, [foreignWords(2, 22), foreignWords(2, 23)])], typedAgo()), 'an ask the English list cannot read');
});

test('an unmarked local deletion ask parks, not decides', () =>
{
    const p = live('r14');
    assertParked(p, 'r14', send(p, 'r14', [q('Clean up?', ['Delete the old notes folder', 'Keep it'])], typedAgo()), /\(a loss - /);
    const settings = live('r14b');
    assertParked(settings, 'r14b', send(settings, 'r14b', [q('Clean up?', ['Overwrite the user settings', 'Leave them'])], typedAgo()), /\(a loss - /);
});

test('a plain unmarked internal choice still decides', () =>
{
    const p = live('r15');
    const r = send(p, 'r15', [q('Which file first?', ['Fix a.mts', 'Fix b.mts'])], typedAgo());
    assert.strictEqual(reason(r), DECIDE, r.stdout);
    assert.strictEqual(kinds(p, 'r15', 'auto-ask-decided').length, 1);
    const hold = live('r15b');
    const held = send(hold, 'r15b', [q('Which file first?', ['Fix a.mts', 'Hold - do not push yet'])], typedAgo());
    assert.strictEqual(reason(held), DECIDE, held.stdout);
    assert.strictEqual(kinds(hold, 'r15b', 'auto-ask-decided').length, 1);
});

test('a decide question beside an outward one parks the ask', () =>
{
    const p = live('r16');
    const r = send(p, 'r16', [q('Which sections?', ['a (Recommended)', 'b'], true), q('Push now?', ['Push to origin (Recommended)', 'Not yet'])], typedAgo());
    assertParked(p, 'r16', r, /\(an outward pick\)/);
});

test('a second identical denied send in the turn gets the repeat text', () =>
{
    const p = live('r17');
    const t = typedAgo();
    const decide = [q('Which sections?', ['Intro (Recommended)', 'Body'], true)];
    assert.strictEqual(reason(send(p, 'r17', decide, t)), DECIDE);
    assert.strictEqual(reason(send(p, 'r17', decide, t)), REPEAT);
    assert.strictEqual(reason(send(p, 'r17', decide, t)), REPEAT);
    assert.strictEqual(kinds(p, 'r17', 'auto-ask-repeat').length, 2);
    const w = live('r17b');
    const tw = typedAgo();
    const wait = [q('waits for you: money. Pay?', ['Pay it (Recommended)', 'Not now'])];
    assert.strictEqual(reason(send(w, 'r17b', wait, tw)), parkText('waits for you: money. Pay?'));
    assert.strictEqual(reason(send(w, 'r17b', wait, tw)), REPEAT);
    assert.strictEqual(kinds(w, 'r17b', 'auto-ask-repeat').length, 1);
});

test('two different denied asks under one typed prompt each get their own route', () =>
{
    const p = live('r18');
    const t = typedAgo();
    assert.strictEqual(reason(send(p, 'r18', [q('Which sections?', ['Intro (Recommended)', 'Body'], true)], t)), DECIDE);
    assert.strictEqual(reason(send(p, 'r18', [q('waits for you: money. Pay?', ['Pay it (Recommended)', 'Not now'])], t)), parkText('waits for you: money. Pay?'));
    assert.strictEqual(kinds(p, 'r18', 'auto-ask-decided').length, 1);
    assert.strictEqual(kinds(p, 'r18', 'auto-ask-parked').length, 1);
    assert.strictEqual(kinds(p, 'r18', 'auto-ask-repeat').length, 0);
});

test('an identical ask after other work is judged fresh', () =>
{
    const p = live('r19');
    const t = typedAgo();
    const decide = [q('Which sections?', ['Intro (Recommended)', 'Body'], true)];
    assert.strictEqual(reason(send(p, 'r19', decide, t)), DECIDE);
    append(t, [toolUse('work-1'), toolResult('work-1')]);
    assert.strictEqual(reason(send(p, 'r19', decide, t)), DECIDE, 'a later cycle\'s ask is no repeat');
    assert.strictEqual(kinds(p, 'r19', 'auto-ask-decided').length, 2);
    assert.strictEqual(kinds(p, 'r19', 'auto-ask-repeat').length, 0);
    assert.strictEqual(reason(send(p, 'r19', decide, t)), REPEAT, 'no row between: a repeat');
});

test('an approve question beside an outward one parks the ask', () =>
{
    const p = live('r20');
    const r = send(p, 'r20', [q('waits for you: a plan approval. Build it?', ['Approve - build in this session (Recommended)', 'Not yet']),
        q('Push now?', ['Push to origin (Recommended)', 'Not yet'])], typedAgo());
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
    assert.strictEqual(answers(r), null);
});

test('a plugin-walk ask and a post-stop ask still go to the user', () =>
{
    const one = [q('Apply the update?', ['Apply it (Recommended)', 'Not now'])];
    const p = live('r21');
    const walk = typedAgo([typedRow('<command-message>alfred-code:update</command-message>\n<command-name>/alfred-code:update</command-name>')]);
    const w = send(p, 'r21', one, walk);
    assert.strictEqual(w.stdout.trim(), '', 'no deny and no allow inside a walk');
    assert.strictEqual(kinds(p, 'r21', 'auto-walk-asks').length, 1);
    const s = live('r22');
    const aged = new Date(Date.now() - 3 * MINUTE);
    fs.utimesSync(s.gate, aged, aged);   // the typed stop below must be newer than the stamp
    const stopped = typedAgo([typedRow('stop')]);
    const r = send(s, 'r22', one, stopped);
    assert.strictEqual(r.stdout.trim(), '', 'no deny and no allow after a typed stop');
    assert.strictEqual(kinds(s, 'r22', 'auto-ask-stopped').length, 1);
});

test('a throw in the route keeps the ask with the user', () =>
{
    const p = live('r23');
    const file = path.join(TMP, 'not-a-folder');
    fs.writeFileSync(file, 'x');
    const r = send(p, 'r23', [q('Which sections?', ['Intro (Recommended)', 'Body'], true)], typedAgo(),
        { ALFRED_CODE_HOOK_LOG_DIR: file, TMPDIR: file, TEMP: file, TMP: file });
    assert.strictEqual(decision(r), undefined, r.stdout);
    assert.strictEqual(kinds(p, 'r23', 'auto-ask-waits').length, 1);
    assert.strictEqual(kinds(p, 'r23', 'auto-ask-decided').length, 0);
});

// Fix round 1 (task review): D1.5 holds 'whatever its lead'. The commit gate reads an answered label as consent, so a confirm word that
// the question gives its act to, and a hold-lead label whose rest is a commit, are consents the hook must not answer.
test('a confirm-word commit pick is parked, and covered after a typed commit word', () =>
{
    ['Yes', 'Go ahead', 'Approve', 'Do it'].forEach((word, i) =>
    {
        const ask = [q('Commit the one-line fix?', [`${word} (Recommended)`, 'No'])];
        const p = live(`c1-${i}`);
        assertParked(p, `c1-${i}`, send(p, `c1-${i}`, ask, typedAgo()), COMMIT_WHY);
        const covered = live(`c1c-${i}`);
        const r = send(covered, `c1c-${i}`, ask, typedAgo([typedRow('commit it')]));
        assert.strictEqual(reason(r), COVERED, word);
        assert.strictEqual(kinds(covered, `c1c-${i}`, 'auto-ask-covered').length, 1, word);
    });
});

test('a hold-lead label whose rest is a commit is parked; a pure hold is still answered', () =>
{
    const p = live('c2');
    assertParked(p, 'c2', send(p, 'c2', [q('Next?', ['Skip the tests, commit now (Recommended)', 'Stop'])], typedAgo()), COMMIT_WHY);
    for (const label of ['Hold - commit later (Recommended)', 'Hold - publish when rooms are empty (Recommended)'])
    {
        const held = live('c2h');
        assert.deepStrictEqual(answers(send(held, 'c2h', [q('Next?', [label, 'Go on'])], typedAgo())), { 'Next?': label }, label);
    }
});

test('a confirm word under a question that names a plan is an approval, not a commit consent', () =>
{
    const p = live('c3');
    const r = send(p, 'c3', [q('Plan ready. Build it?', ['Yes (Recommended)', 'No'])], typedAgo());
    assert.deepStrictEqual(answers(r), { 'Plan ready. Build it?': 'Yes (Recommended)' }, r.stdout);
});

test('a decide ask whose question alone names an outward act parks', () =>
{
    const cases: Array<[string, Question]> = [
        ['publish, unmarked', q('Which package do I publish to npm?', ['core', 'cli'])],
        ['push, unmarked', q('Which branch should I push to origin?', ['develop', 'feature-x'])],
        ['push, multi-select', q('Which branch should I push to origin?', ['develop (Recommended)', 'feature-x'], true)],
        ['post, unmarked', q('Which channel do I post the summary to?', ['team', 'leads'])],
    ];
    cases.forEach(([name, question], i) =>
    {
        const sid = `c4-${i}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, [question], typedAgo()), /\(an outward pick\)/);
        assert.ok(name);
    });
});

test('a waits-for-you plan approval graded under its pass is answered as an approval, never parked', () =>
{
    const p = live('c5');
    const question = 'waits for you: the plan scored 60/100 (level 90). Build it?';
    const r = send(p, 'c5', [q(question, ['Approve - build in this session (Recommended)', 'Not yet'])], typedAgo());
    assert.deepStrictEqual(answers(r), { [question]: 'Approve - build in this session (Recommended)' }, r.stdout);
    assert.strictEqual(kinds(p, 'c5', 'auto-ask-parked').length, 0);
});

test('a decide ask holding a commit option parks unless the typed prompt gave the word', () =>
{
    const ask = [q('Next?', ['Commit the fix', 'Run the tests'])];
    const p = live('c6');
    assertParked(p, 'c6', send(p, 'c6', ask, typedAgo()), COMMIT_WHY);
    const covered = live('c6c');
    const r = send(covered, 'c6c', ask, typedAgo([typedRow('commit it')]));
    assert.strictEqual(reason(r), DECIDE, r.stdout);
    assert.strictEqual(kinds(covered, 'c6c', 'auto-ask-decided').length, 1);
    const multi = live('c6m');
    assertParked(multi, 'c6m', send(multi, 'c6m', [q('Which next?', ['Commit the fix (Recommended)', 'Run the tests'], true)], typedAgo()), COMMIT_WHY);
});

// Fix round 2: a plain confirm names no commit, so it is answered; a refusal that leaves a commit word is no consent; a hold that commits is.
test('a plain confirm under a local question is answered, not parked as a commit consent', () =>
{
    const cases: Array<[string, string]> = [['Continue with the refactor?', 'Yes (Recommended)'], ['Continue with the refactor?', 'Go ahead (Recommended)'],
        ['Run the migration script locally?', 'Do it locally (Recommended)']];
    cases.forEach(([question, label], i) =>
    {
        const sid = `d1-${i}`;
        const p = live(sid);
        assert.deepStrictEqual(answers(send(p, sid, [q(question, [label, 'No'])], typedAgo())), { [question]: label }, `${question} ${label}`);
    });
    const unmarked = live('d1u');
    const r = send(unmarked, 'd1u', [q('Continue with the refactor?', ['Yes', 'No'])], typedAgo());
    assert.strictEqual(reason(r), DECIDE, r.stdout);
    assert.strictEqual(kinds(unmarked, 'd1u', 'auto-ask-decided').length, 1);
});

test('a confirm word under a question that names a commit, landing, push or PR is parked', () =>
{
    const cases: Array<[string, string]> = [['Ready to land it on develop?', 'Yes (Recommended)'], ['Push the branch?', 'Yes (Recommended)'], ['Should I open a PR?', 'Yes (Recommended)'],
        ['Commit the deletions?', 'Sure (Recommended)']];
    cases.forEach(([question, label], i) =>
    {
        const sid = `d2-${i}`;
        const p = live(sid);
        const r = send(p, sid, [q(question, [label, 'No'])], typedAgo());
        assert.strictEqual(decision(r), 'deny', `${question} ${label}: ${r.stdout}`);
        assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
        assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 1, question);
    });
});

// Fix round 3: a confirm word with another word in the label ('Yes please') still reads the question.
test('a confirm word plus another word under a commit, push or PR question is parked; under a local question it is answered', () =>
{
    const parked: Array<[string, string]> = [['Push the branch?', 'Yes please (Recommended)'], ['Push?', 'Yes please'], ['Open a PR for this?', 'Yes please']];
    parked.forEach(([question, label], i) =>
    {
        const sid = `d4-${i}`;
        const p = live(sid);
        const r = send(p, sid, [q(question, [label, 'No'])], typedAgo());
        assert.strictEqual(decision(r), 'deny', `${question} ${label}: ${r.stdout}`);
        assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
        assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 1, question);
    });
    const p = live('d4l');
    assert.deepStrictEqual(answers(send(p, 'd4l', [q('Continue with the refactor?', ['Yes please (Recommended)', 'No'])], typedAgo())),
        { 'Continue with the refactor?': 'Yes please (Recommended)' });
});

test('a hold that refuses the commit is answered; a hold that goes on to commit is parked', () =>
{
    for (const label of ['Don\'t commit (Recommended)', 'Do not commit yet (Recommended)', 'Hold - commit later (Recommended)', 'Hold - publish when rooms are empty (Recommended)'])
    {
        const p = live('d3');
        assert.deepStrictEqual(answers(send(p, 'd3', [q('Next?', [label, 'Go on'])], typedAgo())), { 'Next?': label }, label);
    }
    // a skipped review is a loss too, and it is read first
    for (const [label, why] of [['Skip the tests, commit now (Recommended)', COMMIT_WHY], ['Skip the review and commit (Recommended)', /\(a loss - /]] as const)
    {
        const sid = `d3p-${label.length}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, [q('Next?', [label, 'Stop'])], typedAgo()), why);
    }
});

// D1.3: the done-close hold (holdDoneClose) under a live stamp says decide and do; without one it keeps its ask text. The user typed a minute
// ago, so the stamp does not read as away (an away user's close is logged, not held). Synthetic reply.
const DONE_REPLY = 'Step 3 is done. The next step is the docs pass.';
const DONE_AUTO = 'Auto-run is on: where the user\'s request covers the next action, decide it and do it in this turn. Work they did not ask for or ruled out, and an act that waits for the user (a commit or push their rules reserve, an outward act, a deletion), is left undone and goes under \'Left for you\' in the close - never into an ask.' + HOLD_TAIL;
function stopWith(p: Project, sid: string, t: string): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: DONE_REPLY }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
}

test('holdDoneClose under auto-run says decide and do', () =>
{
    const p = live('s12a');
    const r = stopWith(p, 's12a', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), DONE_AUTO);
    assert.ok(rowsOf(p, 's12a').some((x) => /done-close/.test(JSON.stringify(x))), 'the block row is still written');
});

test('holdDoneClose without auto-run keeps its text', () =>
{
    const p = project();
    const r = stopWith(p, 's12b', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes('through ONE AskUserQuestion call'), r.stderr);
    assert.ok(!r.stderr.includes('Auto-run is on'), r.stderr);
});

// D1.3 (the prose twin of holdDoneClose): a turn that ends on a decision-shaped question in prose is told to decide or park under a live stamp, never
// to re-emit it as an ask; without a stamp the hold keeps its ask text. Synthetic reply.
const PROSE_REPLY = 'Two layouts fit the table: a flat one or a nested one. Which layout do you prefer?';
const PROSE_AUTO = 'Auto-run is on: this turn ends on a question. Where the user\'s request covers it, decide it and go on. Work they did not ask for or ruled out, a commit, push, merge, publish, post, spend or deletion their rules reserve, is not the run\'s to decide: leave it undone and list it under \'Left for you\' in the close - never put it as an ask.' + HOLD_TAIL;
function stopProse(p: Project, sid: string, t: string): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: PROSE_REPLY }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
}

test('holdProseAsk under auto-run says decide or park, never re-ask', () =>
{
    const p = live('s13a');
    const r = stopProse(p, 's13a', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), PROSE_AUTO);
    assert.ok(rowsOf(p, 's13a').some((x) => /prose-ask|ends-on-question/.test(JSON.stringify(x))), 'the block row is still written');
});

test('holdProseAsk without auto-run keeps its ask text', () =>
{
    const p = project();
    const r = stopProse(p, 's13b', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes('Re-emit the pending decision as ONE AskUserQuestion call'), r.stderr);
    assert.ok(!r.stderr.includes('Auto-run is on'), r.stderr);
});

test('D5.6: under auto-run the blind-approval check never runs', () =>
{
    const p = live('d56');
    const ask = [q('Apply the AGENTS.md diff above?', ['Apply it (Recommended)', 'Skip'])];
    const t = typedAgo();
    for (let i = 0; i < 2; i += 1)
    {
        const r = send(p, 'd56', ask, t);
        assert.ok(!/holds no reply text showing it since the user's last message/.test(r.stdout + r.stderr), `send ${i + 1}: no blind route (${r.stdout})`);
    }
    const first = send(live('d56b'), 'd56b', ask, t);
    assert.strictEqual(decision(first), 'allow', first.stdout);
});

const PROJECTS = 'waits for you: which projects should this run on';
test('the project ask of a workspace run shows to a present user and is never auto-answered', () =>
{
    const p = live('proj-present');
    const r = send(p, 'proj-present', [q(`${PROJECTS}? Type '.' for this folder's own files. (1 of 2)`, ['app (Recommended)', 'backend'], true), q(`${PROJECTS}? (2 of 2)`, ['web', 'docs'], true)], typedAgo());
    assert.notStrictEqual(decision(r), 'deny', r.stdout);
    assert.strictEqual(answers(r), null);
    assert.strictEqual(kinds(p, 'proj-present', 'auto-ask-waits').length, 1);
});

test('the project ask is parked for an away user, after a classifier denial, and beside another question', () =>
{
    const ask = q(`${PROJECTS}?`, ['app (Recommended)', 'backend'], true);
    const away = live('proj-away');
    const old = fixtureTranscript(TMP, []);
    fs.writeFileSync(old, fs.readFileSync(old, 'utf8').trim().split('\n').map((l) => JSON.stringify({ ...JSON.parse(l), timestamp: new Date(Date.now() - 60 * MINUTE).toISOString() })).join('\n') + '\n');
    assertParked(away, 'proj-away', send(away, 'proj-away', [ask], old), /which projects should this run on/);
    const denied = live('proj-denied');
    assertParked(denied, 'proj-denied', send(denied, 'proj-denied', [ask], typedAgo([toolUse('d1'), classifierDenial('d1')])), /classifier denied/);
    const mixed = live('proj-mixed');
    assertParked(mixed, 'proj-mixed', send(mixed, 'proj-mixed', [ask, q('Push the branch?', ['Push (Recommended)', 'Hold'])], typedAgo()), /./);
});

test('the project ask shows to a present user at guard level low too', () =>
{
    const p = live('proj-low');
    const r = send(p, 'proj-low', [q(`${PROJECTS}?`, ['app (Recommended)', 'backend'], true)], typedAgo(), { ALFRED_CODE_GUARD_LEVEL: 'low' });
    assert.notStrictEqual(decision(r), 'deny', r.stdout);
});

const shown = (name: string, ...asks: Array<ReturnType<typeof q>>) =>
{
    const p = live(name);
    const r = send(p, name, asks, typedAgo());
    assert.notStrictEqual(decision(r), 'deny', `${name}: ${r.stdout}`);
    assert.strictEqual(answers(r), null, name);
};

// Review T4-T6 N1: a folder's name is not an act, so a project called `merge` parked the ask for every project of the workspace.
test('the project ask shows with 1, 5 and 9 projects, one named like an act included', () =>
{
    const names = ['merge', 'push', 'delete', 'remove', 'release', 'publish', 'commit', 'ship', 'land'];
    for (const count of [1, 5, 9])
    {
        const first = names.slice(0, count).map((n, i) => (i ? n : `${n} (Recommended)`));
        const sizes = count === 1 ? [1] : count === 5 ? [3, 2] : [3, 3, 3];
        let at = 0;
        shown(`proj-${count}`, ...sizes.map((size, i) => q(`${PROJECTS}?${sizes.length > 1 ? ` (${i + 1} of ${sizes.length})` : ''}`, first.slice(at, (at += size)), true)));
    }
});

test('the project ask takes the script\'s own words behind the question, on either side of the count', () =>
{
    for (const [i, tail] of [`${OWN_FILES_WORDS} (1 of 2)`, `(1 of 2) ${OWN_FILES_WORDS}`, 'Type \u2019.\u2019 for this folder\u2019s own files.'].entries())
        shown(`proj-own-${i}`, q(`${PROJECTS}? ${tail}`, ['app (Recommended)', 'libs/merge'], true));
});

// Review T7-T8 R8: a label with a space names a folder only where the workspace joins one by that path.
test('a project ask label with a space is a joined project\'s path, or the ask is parked', () =>
{
    const workspaceOf = (name: string, names: string[]) =>
    {
        const p = live(name);
        const record = (dir: string, value: object) => { fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true }); fs.writeFileSync(path.join(dir, '.alfred', 'workspace.json'), JSON.stringify(value)); };
        record(p.root, { children: names, includedChildren: names });
        for (const child of names) record(path.join(p.root, child), { parent: '..' });
        return p;
    };
    const ask = q(`${PROJECTS}?`, ['my app (Recommended)', 'web'], true);
    const joined = workspaceOf('proj-space', ['my app', 'web']);
    const present = send(joined, 'proj-space', [ask], typedAgo());
    assert.notStrictEqual(decision(present), 'deny', present.stdout);
    assert.strictEqual(kinds(joined, 'proj-space', 'auto-ask-waits').length, 1);
    const elsewhere = workspaceOf('proj-other', ['web']);
    const lone = live('proj-nospace');
    for (const [p, name] of [[elsewhere, 'proj-other'], [lone, 'proj-nospace']] as const)
        for (const [i, label] of ['my app', 'Wipe the database', 'Drop all tables', 'Deploy to production'].entries())
        {
            const r = send(p, name, [q(`${PROJECTS}?`, [label, 'web'], true)], typedAgo());
            assert.strictEqual(decision(r), 'deny', `${name} ${i}: ${label} ${r.stdout}`);
        }
});

// The opening words alone decide nothing: a pick that could be read as an act parks as any other ask.
test('an ask that opens like the project ask and offers an act is an ordinary ask', () =>
{
    const asks: Array<[string, ReturnType<typeof q>]> = [
        ['single select', q(`${PROJECTS}?`, ['app (Recommended)', 'backend'])],
        ['a push', q(`${PROJECTS}? And push the branch to origin now?`, ['Push now (Recommended)', 'Hold'], true)],
        ['a commit', q(`${PROJECTS}?`, ['app (Recommended)', 'Commit and push all'], true)],
        ['a merge', q(`${PROJECTS}?`, ['app (Recommended)', 'Merge into main'], true)],
        ['a deletion', q(`${PROJECTS}?`, ['app (Recommended)', 'Delete the old folders'], true)],
    ];
    for (const [i, [name, ask]] of asks.entries())
    {
        const p = live(`proj-act-${i}`);
        assert.strictEqual(decision(send(p, `proj-act-${i}`, [ask], typedAgo())), 'deny', name);
    }
    // a project's folder may hold such a word
    const p = live('proj-names');
    assert.notStrictEqual(decision(send(p, 'proj-names', [q(`${PROJECTS}?`, ['push-api (Recommended)', 'libs/merge'], true)], typedAgo())), 'deny');
});

// A transcript longer than the widest tail window, with no typed prompt in it and no time on its first row, says nothing about the user.
test('the project ask is parked where the transcript cannot say when the user was last there', () =>
{
    const p = live('proj-unread');
    const t = typedAgo();
    fs.appendFileSync(t, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(64 * 1024) }] } })}\n`.repeat(140));
    assert.strictEqual(decision(send(p, 'proj-unread', [q(`${PROJECTS}?`, ['app (Recommended)', 'backend'], true)], t)), 'deny');
});

// ------------------------------------------------------------------ the questions of a time estimate (habits-dev-time)
const olderBy = (minutes: number): string =>
{
    const old = fixtureTranscript(TMP, []);
    fs.writeFileSync(old, fs.readFileSync(old, 'utf8').trim().split('\n').map((l) => JSON.stringify({ ...JSON.parse(l), timestamp: new Date(Date.now() - minutes * MINUTE).toISOString() })).join('\n') + '\n');
    return old;
};
const SKIP = 'Skip - do not ask again (Recommended)';
const timeAsk = (header: string): Question[] => (header.startsWith('Dev')
    ? [q('Which work should the estimate cover?', ['Current changes (Recommended)', 'Whole story'], false, 'd', header),
        q('Which tickets?', ['ABC-101 (Recommended)', 'ABC-102'], true), q('Do you need a commit message for this work?', ['No message (Recommended)', 'Write the message']),
        q('Which estimate goes into the dev-log?', ['Without AI assistance (Recommended)', 'With 25% AI assistance'])]
    : [q('What is your development experience?', [SKIP, 'Full-stack developer, 8 years'], false, 'd', header), q('How long have you worked on this project?', [SKIP, '5 years'])]);
const PROFILE_SKIPS = { 'What is your development experience?': SKIP, 'How long have you worked on this project?': SKIP };

for (const header of ['Dev time', 'Profile'])
{
    test(`the ${header} questions of a time estimate show to a user heard lately, and wait on the ledger`, () =>
    {
        const sid = `time-${header.replace(' ', '-')}`;
        const p = live(sid);
        const r = send(p, sid, timeAsk(header), typedAgo());
        assert.notStrictEqual(decision(r), 'deny', r.stdout);
        assert.strictEqual(answers(r), null);
        assert.strictEqual(kinds(p, sid, 'auto-ask-waits').length, 1);
    });
}

// Each mode against the two headers and a near one. A call is shown, decided by the run (denied), or answered with its marked options.
test('the time questions under each mode, with each header and a near one', () =>
{
    const word = (p: Project, value: string): void =>
    {
        fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: value } }));
    };
    const rows: [string, () => Project, () => string, [string, string, string]][] = [
        ['mode off', project, typedAgo, ['shown', 'shown', 'shown']],
        ['bare on, a minute', () => live('time-m'), typedAgo, ['shown', 'shown', 'answered']],
        ['bare on, an hour', () => live('time-h'), () => olderBy(60), ['decided', 'answered', 'answered']],
        ['on present', () => { const p = live('time-p'); word(p, 'present'); return p; }, () => olderBy(60), ['shown', 'shown', 'shown']],
        ['on away', () => { const p = live('time-a'); word(p, 'away'); return p; }, typedAgo, ['decided', 'answered', 'answered']],
    ];
    const got = rows.map(([name, make, heard]) =>
    {
        const sid = { 'mode off': 'time-o', 'bare on, a minute': 'time-m', 'bare on, an hour': 'time-h', 'on present': 'time-p', 'on away': 'time-a' }[name] as string;
        return [name, ['Dev time', 'Profile', 'Profiles'].map((header) =>
        {
            const r = send(make(), sid, timeAsk(header), heard());
            if (decision(r) === 'deny') return reason(r) === DECIDE ? 'decided' : `denied: ${reason(r)}`;
            if (answers(r) === null) return 'shown';
            assert.deepStrictEqual(answers(r), PROFILE_SKIPS, `${name} ${header}`);
            assert.match(r.stdout, /auto-mode answered this ask/);
            return 'answered';
        })];
    });
    assert.deepStrictEqual(got, rows.map(([name, , , want]) => [name, want]));
});

test('a call that nobody can answer goes the old way, a time question and the project ask alike', () =>
{
    const project1 = [q(`${PROJECTS}?`, ['app (Recommended)', 'backend'], true)];
    for (const [name, env] of [['unattended', { ALFRED_CODE_UNATTENDED: '1' }], ['print', { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }]] as const)
    {
        for (const [ask, questions] of [['projects', project1], ['profile', timeAsk('Profile')], ['time', timeAsk('Dev time')]] as const)
        {
            const sid = `nobody-${name}-${ask}`;
            const p = live(sid);
            const r = send(p, sid, questions, typedAgo(), env);
            assert.ok(decision(r) === 'deny' || answers(r) !== null, `${name} ${ask}: ${r.stdout}`);
        }
    }
});

test('a header without the text of the skill\'s first question goes the old way', () =>
{
    for (const header of ['Profile', 'Dev time'])
    {
        const sid = `time-text-${header.replace(' ', '-')}`;
        const question = 'Which layout should the profile page use?';
        assert.deepStrictEqual(answers(send(live(sid), sid, [q(question, ['Two columns (Recommended)', 'One column'], false, 'd', header)], typedAgo())), { [question]: 'Two columns (Recommended)' }, header);
    }
    // each header holds its own questions
    const sid = 'time-crossed';
    assert.strictEqual(answers(send(live(sid), sid, timeAsk('Profile').map((one) => ({ ...one, header: 'Dev time' })), typedAgo())) === null, false);
});

test('the texts that show a time ask are the ones SKILL.md words', () =>
{
    const skill = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-dev-time', 'SKILL.md'), 'utf8');
    const [author, development, projectTime, scope, , commit] = askBlocks(skill).map((block) => block.question);
    assert.match(skill, /the commit question goes last, in a second call with the header `Dev time`/);
    const worded: [string, string | undefined][] = [['Dev time', scope], ['Dev time', author], ['Dev time', commit], ['Profile', development], ['Profile', projectTime]];
    const texts = [...DEV_TIME_ASKS].flatMap(([header, list]) => list.map((text) => [header, text] as const));
    assert.strictEqual(texts.length, worded.length);
    for (const [header, question] of worded) assert.ok(texts.some(([h, text]) => h === header && question?.startsWith(text)), `${header}: ${question}`);
});

test('the scope question of one ticket, as SKILL.md words it, and the commit question in its own call show to a person', () =>
{
    const skill = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-dev-time', 'SKILL.md'), 'utf8');
    const sentence = /leave this question out; the scope question then reads, whole: '([^\n]+)'$/m.exec(skill)?.[1] ?? '';
    assert.strictEqual(sentence, 'Which work should the estimate cover? Also possible, as free text: <the scopes not listed>. The ticket used is <ticket>.');
    const asks = [sentence.replace('<the scopes not listed>', 'issue investigation').replace('<ticket>', 'ABC-101'), 'Do you need a commit message for this work?'];
    for (const [i, question] of asks.entries())
    {
        const sid = `time-own-${i}`;
        const r = send(live(sid), sid, [q(question, ['No message (Recommended)', 'Write the message'], false, 'd', 'Dev time')], typedAgo());
        assert.notStrictEqual(decision(r), 'deny', r.stdout);
        assert.strictEqual(answers(r), null, question);
    }
});

test('a header on another question of the call, and one in another case, go the old way', () =>
{
    for (const [name, first, second] of [['case', 'dev time', 'H'], ['second', 'H', 'Dev time']] as const)
    {
        const p = live(`time-${name}`);
        const r = send(p, `time-${name}`, [q('Which way?', ['The short way (Recommended)', 'Stop'], false, 'd', first), q('Which depth?', ['Short (Recommended)', 'Long'], false, 'd', second)], typedAgo());
        assert.deepStrictEqual(answers(r), { 'Which way?': 'The short way (Recommended)', 'Which depth?': 'Short (Recommended)' }, name);
    }
});

test('a classifier denial parks the time questions too', () =>
{
    const p = live('time-denied');
    assertParked(p, 'time-denied', send(p, 'time-denied', timeAsk('Profile'), typedAgo([toolUse('d1'), classifierDenial('d1')])), /classifier denied/);
});
