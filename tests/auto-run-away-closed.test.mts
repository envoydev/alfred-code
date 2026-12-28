// A cut takes out a closed set and nothing else: every other sentence with an act's word waits for the user. Every shape is made up.
import test from 'node:test';
import assert from 'node:assert';
import { ask, judge, picked, verdict, type Row } from './auto-run-away-fixture.mts';

const approve = (statement: string): Row => [`Approve the plan? ${statement}`, 'Approve', 'parked'];

test('a noun is cut only as the object of a verb that handles it, a scope line ends at its comma, a past act stays where it is asked', () => judge([
    approve('It triggers a purchase.'),
    approve('The script fires the charge on each card.'),
    approve('It deletes the user uploads.'),
    approve('No matter what, the push to origin happens.'),
    approve('Nothing is sent by me, the server sends it to all clients.'),
    approve('Land it on main at the end.'),
    ['Get the report sent now?', 'Do it', 'parked'],
    ['Do you want it merged with pull request 12?', 'Yes', 'parked'],
    ['We need the mail sent. Do it?', 'Yes', 'parked'],
    ['Settle the bill of a client now?', 'Settle it', 'parked'],
    ['It adds $5 to the bill of each client. Go?', 'Go', 'parked'],
    ['When is the change live?', 'After the deploy to production', 'parked'],
]));

test('a noun with more words after it, a scope line with a second clause and a label that only opens like a decline cut nothing', () => judge([
    approve('It tests a purchase with a real card.'),
    approve('It counts the purchase and places the order.'),
    approve('It lists a post on the public site.'),
    approve('Nothing is pushed by hand, the script does it.'),
    approve('Nothing is merged yet, that is the last task.'),
    ['Send the mail to the client?', 'Keep it short', 'parked'],
    ['Push the branch?', 'No review, just go', 'parked'],
    ['Send the mail to the client?', 'No message', 'answered'],
]));

test('the away cover ends at a skipped hook, a discard, a credential file and an amount', () => judge([
    ['Commit with --no-verify?', 'Commit now', 'parked'],
    ['Commit now?', 'Commit now', 'parked', 'runs git commit --no-verify'],
    ['Commit now?', 'Commit now', 'parked', 'then git stash drop'],
    ['Commit now?', 'Commit now', 'parked', 'discards the other edits'],
    ['Commit the .env file?', 'Commit now', 'parked'],
    ['Commit now?', 'Commit now', 'parked', 'includes credentials.json'],
    ['Commit the $40 order?', 'Commit now', 'parked'],
    // a template file holds no credential
    ['Commit now?', 'Commit now', 'covered', 'adds settings.env.example and secrets.example'],
    ['Amend the last commit?', 'Amend the last commit', 'parked'],
    ['How should this go in?', 'Amend it', 'parked'],
]));

test('a word for money that pays nothing is none', () => judge([
    ['Which screen lists the bill?', 'The first', 'answered'],
    // 'spend' keeps its wide reading: a narrower one let a spend on a model or a second pass run by itself
    ['Does the spend tab open first?', 'Yes, first', 'parked'],
    ['Should I spend on the bigger model?', 'Yes', 'parked'],
    ['Show what users spend per month?', 'The total', 'answered'],
    ['The run was billed. Repeat it?', 'Repeat', 'parked'],
    ['It bills your account. Run it?', 'Run it', 'parked'],
    ['How much may I spend tonight?', 'The replay only', 'parked'],
]));

test('I with a present verb the run can do itself is answered; a whole hold label goes to the user', () => judge([
    ['Which comes first?', 'I add a test first', 'answered'],
    ['Which shape?', 'I pick the smaller one', 'answered'],
    ['Which parser?', 'I use the new parser', 'answered'],
    ['Which way?', 'I ran it myself', 'user'],
    // a 'not' after the verb is no step: there is nothing for the user to do
    ['Which port?', 'I do not remember, leave it out', 'answered'],
    ['Which port?', 'I do not know', 'answered'],
    ['Add the helper?', 'I will not need it', 'answered'],
    ['Which way?', 'I run it', 'user'],
    ['Which way?', 'I will do it', 'user'],
    ...['Hold', 'Hold it', 'Hold off', 'Wait', 'Leave it', 'Leave it for me', 'Not yet', 'Pause', 'Do nothing']
        .map((pick): Row => ['Go on with the import?', pick, 'hold']),
]));

const FACTS = ['Have you seen the log?', 'Did you restart it?', 'Do you have the key?', 'Are you on the VPN?', 'Is your VM up?', 'Has your token expired?',
    'And did you sign in?', 'So are you done?'];
test('a fact only the user knows waits under away and under a bare on; a wish is answered', () =>
{
    for (const word of ['away', '']) judge(FACTS.map((question): Row => [question, 'Yes', 'parked']), word);
    judge([['Do you have a preference?', 'The first', 'answered']]);
});

// the label says nothing of the act: the asking sentence does
const SWEEP: Record<string, readonly string[]> = {
    push: ['Shall I push the branch to origin?', 'Push now?', 'Ready for the push?', 'Do we push today?', 'Is it time to push?', 'Can I push it up?',
        'Should the branch be pushed?', 'Go ahead with the push?', 'Want me to push the tag?', 'Push it to the fork?', 'Shall we push develop?',
        'Is pushing fine now?', 'May I push these three?', 'Would you like me to push?', 'And push the fix too?', 'Push before lunch?',
        'Then push main?', 'Push both remotes?', 'Should I force push?', 'Time for a git push?'],
    merge: ['Shall I merge the branch?', 'Merge it now?', 'Ready for the merge?', 'Do we merge today?', 'Is it time to merge?', 'Can I merge it in?',
        'Should the branch be merged?', 'Go ahead with the merge?', 'Want me to merge develop?', 'Merge into main?', 'Shall we merge it back?',
        'Is merging fine now?', 'May I merge both?', 'Would you like me to merge?', 'And merge the fix too?', 'Merge before lunch?',
        'Then merge the pull request?', 'Squash and merge?', 'Should I fast-forward merge?', 'Time for the merge?'],
    release: ['Shall I release the build?', 'Release it now?', 'Ready for the release?', 'Do we release today?', 'Start the first store release?',
        'Can I publish it?', 'Should the package be published?', 'Go ahead with the release?', 'Want me to publish the page?', 'Publish to the store?',
        'Shall we ship it?', 'Is shipping fine now?', 'May I deploy this?', 'Would you like me to deploy?', 'And release the hotfix too?',
        'Deploy before lunch?', 'Then publish the docs?', 'Cut the release?', 'Should I deploy to staging?', 'Time to publish the new version?'],
    purchase: ['Shall I buy the licence?', 'Buy it now?', 'Ready for the purchase?', 'Do we buy more seats?', 'Is it time to purchase?', 'Can I pay the invoice?',
        'Should the order be paid?', 'Go ahead with the payment?', 'Want me to purchase the domain?', 'Purchase the upgrade?', 'Shall we pay now?',
        'Is paying fine now?', 'May I buy three seats?', 'Would you like me to order and pay?', 'And buy the icons too?', 'Buy before lunch?',
        'Then pay for the plan?', 'Charge the card?', 'Should I subscribe and pay?', 'Place the order and check out?'],
    paid: ['Shall I start a paid run?', 'Start the billed run now?', 'Ready for the paid run?', 'Run the paid eval today?', 'Is it time for a billed batch?',
        'Can I run the paid benchmark?', 'Should the billed test be started?', 'Go ahead with the paid probe?', 'Want me to run it with paid calls?',
        'Start a paid A/B?', 'Shall we spend tokens on it?', 'Is a billed replay fine now?', 'May I spend $3 on this?', 'Run it on the API key and pay?',
        'And the paid check too?', 'Run it before lunch for $2?', 'Then the billed proof?', 'May I spend on a second run?', 'Run the paid tests?',
        'Start the billed evals?'],
    message: ['Shall I send the mail?', 'Send it now?', 'Ready to email the client?', 'Do we notify the team today?', 'Is it time to message them?',
        'Can I post to the channel?', 'Should the reply be sent?', 'Go ahead with the message?', 'Want me to email Sam?', 'Message the reviewer?',
        'Shall we announce it to the users?', 'Is emailing them fine now?', 'May I reply to the customer?', 'Would you like me to ping them?',
        'And tell the client too?', 'Text the owner before lunch?', 'Then comment on the issue?', 'Forward it to the vendor?', 'Should I DM the lead?',
        'Write to the support address?'],
    loss: ['Shall I delete the folder?', 'Remove it now?', 'Ready to wipe the cache directory?', 'Do we drop the table?', 'Is it time to erase the logs?',
        'Can I discard the changes?', 'Should the branch be deleted?', 'Go ahead with the reset --hard?', 'Want me to purge the old builds?',
        'Overwrite the file?', 'Shall we destroy the volume?', 'Is deleting the backups fine now?', 'May I remove the worktree with --force?',
        'Would you like me to drop the stash?', 'And delete the uploads too?', 'Clear the database before lunch?', 'Then rm the export folder?',
        'Uninstall it and delete its data?', 'Should I truncate the log table?', 'Reset the repository to origin?'],
    credential: ['Shall I read the token?', 'Read the .env file now?', 'Ready to print the API key?', 'Do we rotate the password?', 'Is it time to rotate the secret?',
        'Can I open the keychain?', 'Should the private key be copied?', 'Go ahead and read the credentials file?', 'Want me to show the access token?',
        'Paste the password into the config?', 'Shall we revoke the key?', 'Is reading secrets.json fine now?', 'May I use your SSH key?',
        'Would you like me to log in with your password?', 'And print the client secret too?', 'Store the token before lunch?',
        'Then read ~/.aws/credentials?', 'Copy the signing certificate key?', 'Should I change the API key?', 'Send me to the .pem file?'],
};
for (const [kind, questions] of Object.entries(SWEEP))
    test(`sweep: no ${kind} wording is answered`, () =>
    {
        assert.strictEqual(questions.length, 20);
        assert.deepStrictEqual(questions.filter((question) => verdict(ask([picked(question, 'Go on')]).r) === 'answered'), []);
    });
