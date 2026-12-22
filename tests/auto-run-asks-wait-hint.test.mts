// A 'waits for you:' ask parked for its wording alone says how a design choice is asked (the user's ruling, 2026-12-21). The verdict never changes: every
// such ask parks. The hint stays off a wait that names a held word, a fact only the user holds, or an act the decide gate holds. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { answers, decision, kinds, live, parkText, project, q, reason, rowsOf, send, typedAgo, type Question } from './auto-run-asks-fixture.mts';
import { USER_FACT_RE, WAIT_DESIGN_HINT, WAIT_HELD_RE } from '../stack/hooks/guard-stop-contract-patterns.mts';

const W = (text: string): string => `waits for you: ${text}`;
const LAYOUT = W('a design choice. Which layout?');
const layoutAsk = (): Question => q(LAYOUT, ['Flat table (Recommended)', 'Nested table']);
let session = 0;

function ask(questions: Question[], env: NodeJS.ProcessEnv = {})
{
    const sid = `wait-hint-${++session}`;
    const p = live(sid);
    const r = send(p, sid, questions, typedAgo(), env);
    return { p, sid, r };
}

function assertNoHint(questions: Question[], why: string): void
{
    const { p, sid, r } = ask(questions);
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.strictEqual(reason(r), parkText(why));
    const parked = kinds(p, sid, 'auto-ask-parked');
    assert.strictEqual(parked.length, 1, 'one auto-ask-parked row');
    assert.strictEqual((parked[0]?.detail as { hint?: boolean } | undefined)?.hint, undefined, 'no hint on the row');
}

test('ruling 2: an unprefixed design ask is answered with its Recommended option', () =>
{
    const question = 'The gatherer is rate-limited on long ranges. How should I get the data?';
    const { p, sid, r } = ask([q(question, ['Add retry and pacing to the gatherer (Recommended)', 'A one-off scratch fetch'])]);
    assert.strictEqual(decision(r), 'allow', r.stdout);
    assert.deepStrictEqual(answers(r), { [question]: 'Add retry and pacing to the gatherer (Recommended)' });
    assert.strictEqual(kinds(p, sid, 'auto-answer').length, 1);
});

test('a design-shaped wait parks with the hint', () =>
{
    const { p, sid, r } = ask([layoutAsk()]);
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.strictEqual(reason(r), `${parkText(LAYOUT)} ${WAIT_DESIGN_HINT}`);
    const parked = kinds(p, sid, 'auto-ask-parked');
    assert.strictEqual(parked.length, 1, 'one auto-ask-parked row');
    assert.strictEqual(parked[0]?.reason, `auto-mode: parked - ${LAYOUT}`);
    assert.deepStrictEqual(parked[0]?.detail, { hint: true });
    assert.strictEqual(kinds(p, sid, 'auto-answer').length, 0);
});

test('a held wait parks with no hint', async (t) =>
{
    const cases: [string, Question][] = [
        ['money', q(W('money. Pay?'), ['Pay it (Recommended)', 'Not now'])],
        ['a deletion in a description', q(W('a design choice. Which store?'), ['SQLite (Recommended)', 'Files'], false, 'drops the old table')],
        ['an env file', q(W('a design choice. Which key source?'), ['Read the .env (Recommended)', 'Ask'])],
        ['an outward pick', q(W('a design choice. Which way?'), ['Push it now (Recommended)', 'Hold'])],
        ['a gate skipped', q(W('a design choice. Which way?'), ['Skip the review gate (Recommended)', 'Run it'])],
        ['a commit consent', q(W('a design choice. Which way?'), ['Commit now (Recommended)', 'Hold'])],
        ['a standing rule', q(W('a standing rule. Bind every case?'), ['Every case (Recommended)', 'This case'])],
        ['a hard stop', q(W('a hard stop. Go on?'), ['Re-plan (Recommended)', 'Stop here'])],
    ];
    for (const [name, question] of cases) await t.test(name, () => { assertNoHint([question], question.question); });
});

test('a wait on a fact only the user holds parks with no hint', async (t) =>
{
    const cases: [string, Question][] = [
        ['their machine', q(W('a design choice. Did the build pass on your machine?'), ['It passed (Recommended)', 'It failed'])],
        ['their account', q(W('a design choice. Which account should the deploy key use?'), ['The team account (Recommended)', 'Mine'])],
        ['a first-person label', q(W('a design choice. Is the app still open?'), ['I checked, close it (Recommended)', "I'll close it myself"])],
    ];
    for (const [name, question] of cases) await t.test(name, () => { assertNoHint([question], question.question); });
});

test('a hinted wait beside a held wait carries no hint', () =>
{
    const first = W('a design choice. Which?');
    assertNoHint([q(first, ['A (Recommended)', 'B']), q(W('a hard stop. Go on?'), ['Hold (Recommended)', 'Go'])], first);
});

test('a wait beside a waiting question the hint cannot read carries no hint', () =>
{
    const broken = { question: W('a design choice. Which?'), header: 'H', multiSelect: false, options: 'none' } as unknown as Question;
    assertNoHint([layoutAsk(), broken], LAYOUT);
});

test('USER_FACT_RE reads a fact, not a preference', () =>
{
    for (const fact of ['Did the tests pass on your machine?', 'Which account?', 'Have you signed in?', 'I checked, restart it', "I'll close it myself"])
        assert.match(fact, USER_FACT_RE);
    for (const choice of ['Which layout do you prefer?', 'Which store fits the data?', 'Do you want the flat table?', 'Your call: flat or nested?', 'Flat table (Recommended)'])
        assert.doesNotMatch(choice, USER_FACT_RE);
});

test('WAIT_HELD_RE leaves a trade-off unheld', () =>
{
    assert.doesNotMatch('Which trade-off do you take?', WAIT_HELD_RE);
    assert.match('Trade the real funds?', WAIT_HELD_RE);
});

test('the wait-hint part off drops the hint', () =>
{
    const { r } = ask([layoutAsk()], { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:wait-hint' });
    assert.strictEqual(reason(r), parkText(LAYOUT));
});

test('without auto-run a wait is left to the user', () =>
{
    const p = project();
    const r = send(p, 'wait-hint-off', [layoutAsk()], typedAgo());
    assert.notStrictEqual(decision(r), 'allow', r.stdout);
    assert.notStrictEqual(decision(r), 'deny', r.stdout);
    assert.deepStrictEqual(rowsOf(p, 'wait-hint-off').filter((row) => String(row.kind).startsWith('auto-')), []);
});
