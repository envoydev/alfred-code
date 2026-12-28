// The ends of the cuts, an ask with no marked pick, the objects of a project verb, an echoed verb and the time a long text costs.
// Every shape is made up.
import test from 'node:test';
import assert from 'node:assert';
import { ask, judge, picked, verdict, type Row, type Verdict } from './auto-run-away-fixture.mts';
import { asksLocalAct, isEcho } from '../stack/hooks/guard-stop-contract-ask.mts';

const approve = (statement: string): Row => [`Approve the plan? ${statement}`, 'Approve', 'parked'];

test('a cut ends at the end of its sentence, and a decline is its whole label', () => judge([
    approve('It tests a purchase using a real card.'),
    approve('Nothing is pushed by hand; the script does it.'),
    approve('It tests a purchase live'),
    approve('It counts the purchase; places the order'),
    approve('Nothing is merged yet - that is the last task'),
    ['Push the branch?', 'No squash', 'parked'],
    ['Send the mail to the client?', 'No message', 'answered'],
    ['Push the branch?', 'Don\'t do it', 'answered'],
    ['Start the paid run?', 'Do not start it', 'answered'],
]));

test('a project verb takes an object from the list, and no other', () => judge([
    ...['Create the refund?', 'Change the price on the site?', 'Take the backup down?', 'Apply to the cluster?', 'Continue with step 4, the rollout?',
        'Add the partner to the repository?', 'Update the shared config files?', 'Fix the terraform module?'].flatMap((question): Row[] => ['Yes', 'Go', 'Approve'].map((pick) => [question, pick, 'parked'])),
    ...['Create the file?', 'Change the helper functions?', 'Take the old test out?', 'Update the docs?', 'Rename the column?'].map((question): Row => [question, 'Yes', 'answered']),
]));

test('a named pick that only repeats the verb waits where the question names what it must not touch', () => judge([
    ['The invoice from the host is open. Settle it?', 'Settle it', 'parked'],
    ['The subscription ends tonight. Renew it?', 'Renew it', 'parked'],
    ['The pull request is ready. Close it?', 'Close this', 'parked'],
    ['The helper is unused. Inline it?', 'Inline it', 'answered'],
]));

// no option carries the mark: the run would decide, so the question, its header and each option are read
const unmarked = (question: string, options: readonly string[], header = 'H'): Verdict =>
    verdict(ask([{ question, header, multiSelect: false, options: options.map((label) => ({ label, description: 'd' })) }]).r);

test('an ask with no marked pick is read as a marked one', () =>
{
    const wrong: string[] = [];
    const want = (expected: Verdict, question: string, options: readonly string[], header?: string): void =>
    {
        const got = unmarked(question, options, header);
        if (got !== expected) wrong.push(`${header ?? ''} ${question} | ${options.join(' / ')}: ${got}, wants ${expected}`);
    };
    for (const pick of ['Yes', 'Go', 'Approve'])
        for (const question of ['Go live today?', 'The invoice from the host is open. Settle it?', 'Graded 60/100. Go live?', 'The plan scored 60/100. Go live?'])
            want('parked', question, [pick, 'No']);
    want('parked', 'The invoice from the host is open. Settle it?', ['Settle it', 'Not now']);
    want('parked', 'Shall I run the tests?', ['Yes', 'No'], 'Payment');
    want('parked', 'Shall I run the tests?', ['Yes', 'No'], 'Delete data');
    want('parked', 'Push the branch?', ['The first', 'The second']);
    want('decided', 'Run the tests?', ['Yes', 'No']);
    want('decided', 'Which shape?', ['The first', 'The second']);
    want('decided', 'The plan scored 60/100 (level 90). Next?', ['Accept', 'Revise']);
    assert.deepStrictEqual(wrong, []);
});

test('a long run of blanks is read in time', () =>
{
    const slow: string[] = [];
    const n = 200_000;
    const texts = [' '.repeat(n), '\n'.repeat(n), `Approve${' '.repeat(n)}?`, `Approve it${'\n'.repeat(n)}?`, `Add${' '.repeat(n)}x?`, `Run the tests${' '.repeat(n)}`, `Settle it?${' '.repeat(n)}`,
        `Approve${' '.repeat(n)}x?`, `Shall I run${' '.repeat(n)}x?`, `Apply${' \t'.repeat(n / 2)}x?`, `Add it${' '.repeat(n)}x?`];
    texts.forEach((text, i) =>
    {
        for (const [name, read] of [['asksLocalAct', () => asksLocalAct(text)], ['asksLocalAct?', () => asksLocalAct(`${text}?`)], ['isEcho', () => isEcho(text, 'Settle it')]] as const)
        {
            const start = performance.now();
            read();
            const ms = performance.now() - start;
            if (ms > 500) slow.push(`${name} #${i}: ${ms.toFixed(0)}ms`);
        }
    });
    assert.deepStrictEqual(slow, []);
});

// one row of each kind, with the plain shapes a mark does not change
test('the marked pick keeps its mark out of the echo', () => assert.strictEqual(verdict(ask([picked('The domain lapses. Renew it?', 'Renew it')]).r), 'parked'));

test('a bill is money whatever the verb, a plan that commits and does more asks for more, and a grade with no question decides nothing', () =>
{
    assert.strictEqual(unmarked('The plan scored 60/100. Go live', ['Yes', 'No']), 'parked');
    judge([
        ['Bill the client?', 'Bill the client', 'parked'],
        ['Hand the bill to the vendor?', 'Hand it', 'parked'],
        ...['Issue', 'Raise', 'Cover', 'Forward'].map((verb): Row => [`${verb} the bill?`, `${verb} the bill`, 'parked']),
        ['Which screen shows the bill?', 'The first', 'answered'],
        ['Which screen lists a bill?', 'The first', 'answered'],
        ['Approve the plan? Commit and go live at the end.', 'Approve', 'parked'],
        ['Approve the plan? Commit it, then settle the invoice.', 'Approve', 'parked'],
    ]);
});
