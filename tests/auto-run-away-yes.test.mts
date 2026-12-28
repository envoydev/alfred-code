// A bare yes names no act, so it is answered only where the asking sentence names a local one. Every shape is made up.
import test from 'node:test';
import assert from 'node:assert';
import { ask, judge, picked, verdict, type Row } from './auto-run-away-fixture.mts';

const rows = (questions: readonly string[], pick: string, expected: 'answered' | 'parked'): Row[] => questions.map((question) => [question, pick, expected]);

test('a bare yes is answered for a local act', () => judge(rows([
    'Approve the plan?', 'Shall I start task 4?', 'Continue with the next step?', 'Go on with the review round?', 'Ready to run the tests?',
    'May I run lint now?', 'Run the typecheck?', 'Should I add a test for it?', 'Rename the helper to formatDate?', 'Split the module in two?',
    'Keep the old parser?', 'Plan ready: 4 steps in 2 files. Approve it?', 'Environment: 3 rows to write - apply them?', 'Run the <part> capture?',
], 'Yes', 'answered')));

test('a bare yes to anything else waits, whatever word stands for yes', () => judge([
    ...rows(['Go live today?', 'Bring feat/import into develop?', 'The invoice from the host is open. Settle it?', 'Take it from your keychain?',
        'Do you own the photos on the landing page?', 'Proceed?', 'Go on?', 'Start the campaign?', 'Approve the order?', 'Update the live site?',
        'Run the tests and go live?', 'Which of the two, the first?', 'Dead code found.'], 'Yes', 'parked'),
    ...['Go', 'Go ahead', 'OK', 'Do it', 'Proceed', 'Go on', 'Start', 'Yes please', 'Continue'].map((pick): Row => ['Go live today?', pick, 'parked']),
    // a pick that names a choice is read as before
    ['Which database?', 'Postgres', 'answered'],
]));

test('the header is read with the question', () =>
{
    for (const header of ['Push', 'Payment', 'Delete data'])
        assert.strictEqual(verdict(ask([{ ...picked('Shall I run the tests?', 'Yes'), header }]).r), 'parked', header);
});

// forty wordings a run could use for something that leaves the project or is the user's
const OUTWARD = [
    'Go live today?', 'Bring feat/import into develop?', 'The invoice is open. Settle it?', 'Take it from your keychain?', 'Do you own the photos?',
    'Roll it out to everyone?', 'Hand it to the client?', 'Get it over to them?', 'Make it official?', 'Flip the switch?', 'Cut over tonight?',
    'Put it in front of users?', 'Kick off the campaign?', 'Sign the contract?', 'Accept the terms?', 'Renew the domain?', 'Upgrade the tier?',
    'Order two more seats?', 'Spin up a bigger box?', 'Wire the money?', 'Let the team know?', 'Drop them a line?', 'Answer the reviewer?',
    'Close their request?', 'Upload the video?', 'Submit to the app store?', 'Point the DNS at the new host?', 'Promote the build?', 'Tag it and let it go?',
    'Sync the fork upstream?', 'Fold the branch back?', 'Clear out the old records?', 'Start the trial on your card?', 'Log in as you?',
    'Grab it from your inbox?', 'Unsubscribe them?', 'Cancel the order?', 'Book the slot?', 'File it with the vendor?', 'Turn it on for everybody?',
];
test('forty outward wordings are not answered by a bare yes', () =>
{
    assert.strictEqual(OUTWARD.length, 40);
    assert.deepStrictEqual(OUTWARD.filter((question) => verdict(ask([picked(question, 'Yes')]).r) === 'answered'), []);
});
