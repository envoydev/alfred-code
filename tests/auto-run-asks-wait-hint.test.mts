// A 'waits for you:' ask parked for its wording alone says how a design choice is asked (the user's ruling, 2026-12-21). The verdict never changes: every
// such ask parks. The hint stays off a wait that names a held word, a fact only the user holds, or an act the decide gate holds. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { answers, decision, kinds, live, parkText, project, q, reason, rowsOf, send, typedAgo, type Question } from './auto-run-asks-fixture.mts';
import { USER_FACT_RE, WAIT_DESIGN_HINT, WAIT_HELD_RE } from '../stack/hooks/guard-stop-contract-ask-constants.mts';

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
    ];
    for (const [name, question] of cases) await t.test(name, () => { assertNoHint([question], question.question); });
    // 'I checked' says what the user did (spec 4.2): the ask is refused as a step only they can do, and no hint goes out
    await t.test('a first-person label', () =>
    {
        const { r } = ask([q(W('a design choice. Is the app still open?'), ['I checked, close it (Recommended)', "I'll close it myself"])]);
        assert.strictEqual(decision(r), 'deny', r.stdout);
        assert.match(reason(r), /a step only the user can do/);
        assert.ok(!reason(r).includes(WAIT_DESIGN_HINT), reason(r));
    });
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

test('a wait with no stated design reason parks with no hint', async (t) =>
{
    const cases = [W('go on?'), W('go on. Which layout?'), W('a release. Which way?'), W('which way? It is a design choice.'), W('the production run. Which way?')];
    for (const question of cases) await t.test(question, () => { assertNoHint([q(question, ['Yes (Recommended)', 'No'])], question); });
});

test('a stated design or product reason gets the hint', async (t) =>
{
    const reasons = ['design', 'a product call', 'layout', 'the look', 'style', 'wording', 'copy', 'naming', 'the name', 'UX', 'UI', 'architecture', 'approach', 'scope of the feature', 'format'];
    for (const stated of reasons) await t.test(stated, () =>
    {
        const question = W(`${stated}. Which one?`);
        assert.strictEqual(reason(ask([q(question, ['First (Recommended)', 'Second'])]).r), `${parkText(question)} ${WAIT_DESIGN_HINT}`);
    });
});

test('a design wait that names a held act parks with no hint', async (t) =>
{
    const rows: [string, string][] = [
        ['What about the old rows?', 'Clear them'],
        ['What about the old rows?', 'Purge them'],
        ['What about the old rows?', 'Get rid of them'],
        ['What about the uncommitted edits?', 'Revert them all'],
        ['What about the tree?', 'Run git checkout -- .'],
        ['What about the tree?', 'Run git clean -fdx'],
        ['What next?', 'Clear the stash'],
        ['What next?', 'Turn the config guard off'],
        ['What next?', 'Keep a guard switched off'],
        ['How do we commit?', 'Use --no-verify'],
        ['What next?', 'Set ALFRED_CODE_HOOKS_OFF for this run'],
        ['What next?', 'Set the guard level to low'],
        ['What next?', 'Allow every Bash command in settings'],
        ['What about the API keys?', 'Print them in the log'],
        ['Where do the private keys go?', 'In the repo'],
        ['Which key source?', 'Read ~/.ssh/id_rsa'],
        ['Which tier?', 'Upgrade to the Pro subscription'],
        ['What next?', 'Place a live order of 100 shares'],
        ['What next?', 'Take an act that can not be undone'],
        ['What next?', 'Accept the deletion'],
        ['What next?', 'Accept the cost'],
    ];
    for (const [asked, label] of rows) await t.test(`${asked} ${label}`, () =>
    {
        const question = W(`a design choice. ${asked}`);
        assertNoHint([q(question, [`${label} (Recommended)`, 'Leave it'])], question);
    });
});

test('a design wait keeps the hint on words that only look held', async (t) =>
{
    for (const asked of ['Which trade-off do you take?', 'Which is a clean layout?', 'Which is a clear label?', 'What is the order of the columns?'])
        await t.test(asked, () =>
        {
            const question = W(`a design choice. ${asked}`);
            assert.strictEqual(reason(ask([q(question, ['First (Recommended)', 'Second'])]).r), `${parkText(question)} ${WAIT_DESIGN_HINT}`);
        });
});

test('a hinted ask sent twice counts the hint once', () =>
{
    const sid = 'wait-hint-twice';
    const p = live(sid);
    const t = typedAgo();
    send(p, sid, [layoutAsk()], t);
    send(p, sid, [layoutAsk()], t);
    assert.deepStrictEqual(kinds(p, sid, 'auto-ask-parked').map((row) => row.detail), [{ hint: true }]);
    assert.deepStrictEqual(kinds(p, sid, 'auto-ask-repeat').map((row) => row.detail), [undefined]);
});

test('USER_FACT_RE reads a fact, not a preference', () =>
{
    for (const fact of ['Did the tests pass on your machine?', 'Which account?', 'Have you signed in?', 'I checked, restart it', "I'll close it myself", 'I’ve checked, restart it'])
        assert.match(fact, USER_FACT_RE);
    for (const choice of ['Which layout do you prefer?', 'Which store fits the data?', 'Do you want the flat table?', 'Your call: flat or nested?', 'Flat table (Recommended)'])
        assert.doesNotMatch(choice, USER_FACT_RE);
});

test('WAIT_HELD_RE leaves a trade-off unheld', () =>
{
    assert.doesNotMatch('Which trade-off do you take?', WAIT_HELD_RE);
    assert.match('Trade the position?', WAIT_HELD_RE);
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
