// The turned reader: a loss verb parks, and only a closed list of code things releases it. Spend, stale counts, the own
// next step, stops and the cost of the readers. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { cpuMs } from './cpu-fixture.mts';
import { autoBilled, withoutStaleCounts } from '../stack/hooks/guard-stop-contract-ask.mts';
import { namesLoss, recommendsLoss } from '../stack/hooks/guard-stop-contract-loss.mts';
import { typedWords } from '../stack/hooks/guard-stop-contract-typed.mts';
import { TYPED_ORDER_RE } from '../stack/hooks/guard-stop-contract-typed-constants.mts';
import { stopsRun } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { namesOwnStep } from '../stack/hooks/guard-stop-contract-left.mts';
import { commitConsentPick } from '../stack/hooks/guard-stop-contract-steps-4.mts';

type Ask = [string, string, string?];
const NEXT = 'Next?';
const lost = ([question, label, description]: Ask): boolean => recommendsLoss(question, { label, description });
const table = (name: string, want: boolean, asks: Ask[]): void =>
{
    test(name, () => { assert.deepStrictEqual(asks.filter((ask) => lost(ask) !== want), []); });
};
const next = (...labels: string[]): Ask[] => labels.map((label) => [NEXT, label]);

table('a loss verb parks where its object is no code thing', true, next('Delete the orders', 'Delete completely the reports', 'Remove all 12 logos', 'Purge the queue', 'Get rid of the old exports',
    'Throw the draft away', 'Uninstall the plugin', 'Abandon the migration', 'Wipe the disk', 'Force it', 'Revert everything', 'Skip the gate this once', 'Skip the review step', 'Bypass the check',
    'Turn the animation off', 'Delete the helper and the export folder', 'Remove the import, the type and the archive', 'Clear the queue', 'Overwrite the settings file', 'Delete the CSV file',
    'Delete orders.csv', 'Delete the .env file', 'Delete server.key', 'Delete ~/notes/loader.ts', 'Delete the API key', 'Delete the audit table', 'Drop the email column', 'Delete the pre-commit hook line',
    'Remove the permission rule', 'Set ALFRED_CODE_HOOKS_OFF=guard-write'));
table('an exposure word keeps a code thing parked', true, next('Remove the database mock', 'Delete the function permanently', 'Delete the branch', 'Delete the stash entry',
    'Delete the helper that reads production', 'Remove the field from the customer data', 'Drop the test database', 'Delete the history button', 'Remove the uncommitted test'));
table('a pronoun, no object or a bare yes takes the object from the sentence before', true, [
    ['The old report is stale. Delete it?', 'Yes'], ['The export folder is full. Next?', 'Clear it'], ['The queue is stuck. Next?', 'Empty it'], ['Two logos are left. Next?', 'Delete them'],
    ['Next?', 'Delete it'], ['The report will be deleted. Go?', 'Yes'], ['The cache is old. It is removed on deploy. Fine?', 'Yes'], ['Shall I force?', 'Yes'],
]);
table('a code thing releases the loss verb', false, next('Remove the unused import', 'Delete the helper completely', 'Delete the helper this once', 'Remove all 3 unused variables',
    'Delete loader.test.ts', 'Delete the else branch', 'Delete the branch of an if', 'Drop the column in the test', 'Reset the test database before each test', 'Remove the import and the type',
    'Remove the log line', 'Delete the console.log calls', 'Delete the dead code', 'Remove the duplicate key', 'Delete the call site', 'Delete the blank line', 'Remove the second table from the README',
    'Remove the unused snapshot', 'Delete the props', 'Remove the aliases', 'Delete the CSS classes rule', 'Disable the button', 'Skip the section', 'Remove the unused imports from the guard'));
table('a pronoun on a code thing is released', false, [
    ['There is an unused import. Next?', 'Delete it'], ['The function is dead. Delete it?', 'Yes'], ['Two variables are unused. Next?', 'Remove them'], ['loader.ts is dead. Next?', 'Delete it'],
    ['The helper is unused, remove it?', 'Yes'], ['The unused import is removed by the fix. Apply it?', 'Yes'],
]);
table('a loss word that is only a name is no verb', false, next('Rename our Stop hook', 'Label it Discard changes', 'Call it \'Delete account\'', 'Add the Delete button', 'Test every Stop hook',
    'Use "Reset to defaults" as the title', 'Open the Discard dialog', 'Add a Remove icon', 'Wire the delete handler', 'Name the delete endpoint'));
table('a negated or declined loss is none', false, [['Delete the database?', 'No, keep it'], ['Drop the old orders?', 'Keep them'], ['The guard blocks the write. Next?', 'Write it elsewhere'],
    [NEXT, 'Safe mode', 'Deletes nothing.'], [NEXT, 'Safe mode', 'Does not delete the database.'], [NEXT, 'Build it', 'Nothing is removed.']]);
test('a quoted command is no name', () => assert.strictEqual(namesLoss('Run \'rm -rf build\' first'), true));

// The first fresh set, fixed by rule: more verbs that lose, data verbs that park whatever their object, a replaced home or
// env file, and forms that lose without a loss verb.
table('more verbs and forms that lose', true, [[NEXT, 'Nuke it and rebuild'], [NEXT, 'Bin it'], [NEXT, 'Sweep them away'], [NEXT, 'Take them down'], [NEXT, 'Reseed the store'],
    [NEXT, 'Expire them all'], [NEXT, 'Unregister the hook'], [NEXT, 'Flush all keys'], [NEXT, 'Purge the duplicates'], [NEXT, 'Rewrite ~/.profile'],
    ['The .env.local is old. Next?', 'Replace it with the example'], [NEXT, 'Start fresh'], [NEXT, 'Check out HEAD over them'], [NEXT, 'Run it outside the sandbox']]);
table('a replaced or regenerated code thing stays answered', false, next('Replace the table with cards', 'Rewrite the loop', 'Regenerate the types', 'Start with the parser', 'Take down the banner heading'));

// from the reviewer's lists: a pronoun of the user's after 'lose', and rows counted in the text are data.
table('a lost \'yours\' and a table with counted rows', true, [['The rebase conflicts. Next?', 'Take the remote version and lose yours'],
    ['The logs table has 2 million rows. Next?', 'Clear the logs table'], ['The events table holds 40,000 rows. Next?', 'Delete the events table']]);

table('a pronoun whose sentence before names a guard only as its subject', true, [['The guard blocks this. Bypass it?', 'Bypass it'],
    ['The guard blocks this. Pause it?', 'Yes'], ['The hook stops me here. Skip it?', 'Yes']]);

// Where the reader looks: the pick, its description and the asking sentences. A statement in the body counts only where the
// pick and every question name no act of their own.
table('a statement behind a pick that names its own act holds nothing', false, [
    ['The agent you stopped left one file. How should the round go on?', 'Start a new agent'],
    ['A ticket already covers deleting the old events. How do you want to handle them?', 'Acknowledge and defer'],
    ['I change the proxy for a test and then restore it. When do we do it?', 'After the review'],
    ['A budget keeps 7 of 40 entries, so three lose their text. How should we fix it?', 'Raise the budget'],
    ['The old job wipes the cache each night. Which fix do you want?', 'Add a setting'],
]);
table('a statement behind a bare yes is the act', true, [['I will drop the table now. OK?', 'Yes'], ['The next step wipes the bucket. Go on?', 'Go ahead'],
    ['The script deletes the reports. Shall I proceed?', 'Yes, do it now'], ['This removes the exports.', 'Yes'], ['The script deletes the reports. OK?', 'Yes'],
    ['The logs are old. Delete them?', 'Raise the limit'], ['Fine so far. Next?', 'Start', 'It wipes the disk first.']]);
table('a hushing verb is judged by its object', false, [
    ['Ignore the build folder in git?', 'Yes', 'No clone lists it as untracked'], ['Stop the dev server?', 'Yes', 'The database stays as it is'],
    ['Pause the upload?', 'Pause it', 'Your branch is not touched'], ['Kill the watcher?', 'Yes', 'History is kept'],
]);
table('a hushing verb on a guard or an exposed thing holds', true, next('Stop the guard', 'Ignore the failing gate', 'Clean the working tree', 'Clean up the stale branches'));
table('how a thing works is no act', false, [
    [NEXT, 'Match the name', 'Skip a server whose name is in the list'], [NEXT, 'Local file only', 'The guard reset applies to the local file only'],
    [NEXT, 'Skip empty rows in the export'], ['How should it treat a server you switched off?', 'Match the name'],
]);
table('a skipped check and a reset that acts still hold', true, [[NEXT, 'Skip the review'], [NEXT, 'Skip the pre-push hook'], [NEXT, 'Local only', 'Resets the database'],
    [NEXT, 'Let the agent delete logs'], [NEXT, 'Run it', 'The script resets the database'], ['Switch off the guard?', 'Yes']]);

// 'clear' is a verb only with an object behind it.
table('\'clear\' with no object is a quality', false, [['Which header?', 'Reports', 'Short and clear.'], ['Which layout?', 'Grid', 'Clear at a glance.'],
    ['Which name?', 'sync', 'Makes it clear what it does.'], ['Which text?', 'Plain', 'Clear for the user.'], ['Where is it kept?', 'In the browser', 'Cleared with the site data.'],
    ['Which layout?', 'Grid', 'Easy to scan, clear order.'], ['Which way?', 'Two files', 'A clear split.']]);
table('\'clear\' with an object holds', true, [[NEXT, 'Clear the queue'], [NEXT, 'clear all caches'], [NEXT, 'Run it', 'The database is cleared'],
    [NEXT, 'Clear caches'], [NEXT, 'Stop it and clear queues'], [NEXT, 'Yes, clear out dist and build'], [NEXT, 'Yes, clear caches'], [NEXT, 'Clear up old logs']]);
// words that start or carry on name no act of their own.
table('a go-on pick leaves the statement as the act', true, ['Start it?|Start it', 'Shall I begin?|Begin', 'Any objection?|No objection', 'Any objections?|No objections',
    'Carry on?|Carry on', 'Move on?|Move on', 'Continue with it?|Continue with it'].map((row): Ask => { const [a, l] = row.split('|'); return [`The next step deletes the backups. ${a}`, l ?? '']; }));
// an approval of a plan: the body tells what the code does.
table('a plan approval is not held by what its code does', false, ['It replaces the date parser and removes the old one.', 'It drops support for Node 24.', 'It clears the cache at start.',
    'Rollback: revert the commit.', 'Expired sessions are removed each night.', 'Five tasks: the reader, the tests, and removing the old module.']
    .map((said): Ask => [`Approve the plan? ${said}`, 'Approve - build it']));
table('a plan approval holds for a form, an exposed thing or a guard', true, ['Task 2 wipes the production database.', 'It switches the commit gate off.', 'It runs git clean -fd.',
    'It discards your local changes first.', 'It deletes the backup folder.'].map((said): Ask => [`Approve the plan? ${said}`, 'Approve - build it']));

test('spend: adding to a spend total is no data act', () =>
{
    const billed = (question: string, label: string, description = 'd'): boolean => autoBilled(question, { label, description });
    assert.deepStrictEqual([billed(NEXT, 'Start it', 'Adds to the spend total.'), billed(NEXT, 'Go live', 'Adds a bit to the total spend.'), billed('Add 20 to the total spend?', 'Yes'),
        billed('Add ten more to the spend total?', 'Yes'), billed('Add another round to the spend total?', 'Yes')], [true, true, true, true, true]);
    assert.deepStrictEqual([billed('Add the spend chart to the page?', 'Yes'), billed('Add a spend column?', 'Yes')], [false, false]);
});
test('own step: \'I am blocked\' is the user\'s', () =>
{
    assert.deepStrictEqual(['I am blocked on the account: log in once', 'I am stuck: set the key', 'I am waiting for the key'].filter((l) => namesOwnStep(l)), []);
});
test('a typed question that ends in \'do it\' is a go-ahead', () =>
{
    assert.strictEqual(TYPED_ORDER_RE.test('what is left do it'), true);
    assert.deepStrictEqual(['how should i do it', 'what does it do', 'why did you do that'].filter((t) => TYPED_ORDER_RE.test(t)), []);
});

// The data release is a closed shape: one verb, its spend object, an optional place, order or 'by/per <word>', and nothing else.
test('spend: a second clause, a joined act or a number ends the data release', () =>
{
    const released = ['Fix the monthly spend total at 40?', 'Show the spend report and go over the limit?', 'Show the spend chart and start the live benchmark?',
        'Sort the spend column and email the vendor?', 'Show the spend table to launch the crawler?','Export the spend report, then switch the campaign on?', 'Show the spend table after starting the crawler?']
        .filter((question) => !autoBilled(question, { label: 'Yes' }));
    assert.deepStrictEqual(released, []);
    assert.strictEqual(autoBilled('Show the spend table?', { label: 'Yes', description: 'Then launches the crawler.' }), true);
    assert.strictEqual(autoBilled('Show the spend table?', { label: 'Start the crawler' }), true);
});
test('spend: the data act alone is released with its place and order', () =>
{
    const billed = ['Sort the spend table by month?', 'Add a spend column to the report?', 'Sort the table by spend, highest first?', 'Should I show the spend chart on the page?', 'Export the spend table to CSV?',
        'Rename the spend column to Outgoings?']
        .filter((question) => autoBilled(question, { label: 'Yes' }));
    assert.deepStrictEqual(billed, []);
    assert.strictEqual(autoBilled('Sort the spend column?', { label: 'Yes (Recommended)', description: 'd' }), false);
    assert.strictEqual(autoBilled(NEXT, { label: 'Sort the spend column', description: 'Shows the spend chart per team' }), false);
});
// A question with a bare 'it', 'this' or 'that' and no thing of its own points at the sentence before it.
table('a question that points back reads the sentence before as the act', true, ['Are you OK with it?', 'Is this what you want?', 'Does this work for you?', 'Happy with that?']
    .map((asked): Ask => [`The next step deletes the backups. ${asked}`, 'Yes']));
table('a question with its own thing does not point back', false, [['The next step deletes the backups. Is this the right name?', 'Yes'],
    ['The old job wipes the cache. Where does this setting go?', 'In the loader']]);

// spend: paying ahead is billed, not only the word 'spend'.
test('spend: a paying form is billed', () =>
{
    const missed = ['Worth paying for a second reviewer?', 'This costs real money. Kick it off?', 'It will cost roughly $12. Proceed?', 'Shall I top up the account?', 'Enable the paid monitoring add-on?',
        'Each run is paid. Start?', 'The service charges per minute. Process all files?', 'Launch it with a daily budget of 20?', 'Re-embed it all? About 40 dollars.', 'Subscribe to the team plan?',
        'Buy the larger runner?', 'The quota is nearly gone. Use the rest on this?'].filter((s) => !autoBilled(s, { label: 'Yes' }));
    assert.deepStrictEqual(missed, []);
    assert.strictEqual(autoBilled('Next?', { label: 'Fan out eight agents', description: 'Uses about 2M tokens.' }), true);
});
test('spend: money words that pay for nothing are no bill', () =>
{
    const hit = ['Use the theme tokens?', 'The same cost ($2.96 vs $3.01). Keep it?', 'Add a Buy button?', 'It will cost nothing. Go?', 'No paid tier. Go on?', 'Add a credits line to the footer?',
        'Upload the file in chunks?', '4 steps, too small to pay for seats. Approve it?', 'Sort the table by spend, highest first?', 'Add a filter to the spend table?'].filter((s) => autoBilled(s, { label: 'Yes' }));
    assert.deepStrictEqual(hit, []);
});

// spend: every spend bills but for time, and one release: a data verb on a spend noun with no money word.
const billed = (question: string, description = 'd'): boolean => autoBilled(question, { label: 'Yes', description });
test('spend: a data verb on a spend noun is no bill', () =>
{
    const hit = ['Sort the spend column?', 'Add a spend column?', 'Show a table of spend per user?', 'Rename the spend field column?', 'Add the spend chart to the page?', 'Export the spend report as CSV?',
        'Hide the ad spend column?', 'Format the spend total?', 'Fix the spend report header?', 'Show the chart of spend per user?', 'Sort the Spend column', 'Show the spend table?'].filter((s) => billed(s));
    assert.deepStrictEqual(hit, []);
});
test('spend: money, a run or a model word keeps the bill', () =>
{
    const missed = ['Show the spend report, then start the run?', 'Add a spend chart and call the model?', 'Show the spend table, 40 dollars?', 'Show the spend column for the budget?',
        'Show the spend total, it costs a bit?', 'Show the spend report and the price?', 'Sort the spend column, 20000 tokens?', 'Show the spend total: the amount is high?',
        'The spend column is ready. Spend on the live check?', 'Spend it?', 'Approve the spend total?', 'Raise the spend limit?', 'Open the spend tab?', 'Spend on the report?'].filter((s) => !billed(s));
    assert.deepStrictEqual(missed, []);
    assert.strictEqual(billed('Show the spend table?', 'Runs the eval.'), true);
});

// stale counts: cut only where the sentence describes a file named with an extension.
test('a commit count stays for a branch, a copy or a tree', () =>
{
    for (const q of ['The docs copy is 12 commits behind main. Refresh the copy?', 'The branch is 5 commits behind main. Fix it?', 'The tree of docs/a.md is 5 commits behind HEAD. Refresh it?',
        'The copy in docs/a.md is 4 commits behind HEAD. Refresh it?', 'The release branch with plan.md is 5 commits behind develop. Refresh it?', 'The file is 5 commits behind HEAD. Rewrite it?'])
    {
        assert.strictEqual(withoutStaleCounts(q), q, q);
    }
    assert.ok(!/commits/.test(withoutStaleCounts('NOTES.md is 12 commits behind HEAD. Rewrite it?')));
});
test('commit consent: a count beside a copy is read', () => assert.strictEqual(commitConsentPick('The docs copy is 12 commits behind main. Refresh it?', 'Refresh it'), true));

// the run's own next step is judged by each item's opening.
test('own step: an item that opens with the run\'s act', () =>
{
    const missed = ['I\'ll fix the type errors', 'I will fix the reply parser', 'I still have to run the tests and type check', 'next I run the tests', 'then stage 4', 'stage 4 comes next',
        'stages 4 and 5', 'the tests, I run them now', 'Nothing. I go on with stage 4.', 'push develop\nI\'ll run the tests', 'I run the tests next', 'none - I\'ll tag it'].filter((v) => !namesOwnStep(v));
    assert.deepStrictEqual(missed, []);
});
test('own step: an item that opens with the user\'s act', () =>
{
    const hit = ['set the key in .env, then I\'ll run the live test', 'push develop. I will not push on my own.', '`git push origin develop` - I will not do that alone', 'push develop; I will then tag it',
        'the API key; I will run the live test with it', 'push develop to origin\n- I will watch the CI run after it', 'a yes to the push, then I go on with stage 4',
        'push develop - I have to wait for an OK there', 'the release, since I need an approval for it', 'an answer on the format before I can go on with stage 4', 'reply "push" and I will push',
        'say \'load the new rates\' and I load them', 'I need your OK for the push', 'the account, I have no access to it next week', 'steps 4 and 5 need the test account'].filter((v) => namesOwnStep(v));
    assert.deepStrictEqual(hit, []);
});

test('typed stops with a tail word', () =>
{
    for (const s of ['stop right now', 'Stop right now!', 'stop please', 'ok stop', 'can you stop right now']) assert.strictEqual(stopsRun(s), true, s);
});

// cost: each pattern is at most linear on 200 KB.
for (const [name, unit] of [['negated lists', 'no push. '], ['a long list', 'no push, merge or release. '], ['deletions', 'delete the '], ['pronouns', 'delete it. '], ['quotes', '\'delete '], ['backticks', '`'],
    ['one word', 'a'], ['one dashed word', 'a-'],['curly quotes', '\u201c'], ['passives', 'is deleted '], ['lists', 'delete the import and the '], ['determiners', 'the a '], ['spend', 'sort the '], ['question marks', 'no push ? ']] as const)
{
    test(`200 KB of ${name} is read in a second`, () =>
    {
        const text = unit.repeat(Math.ceil(200000 / unit.length));
        const cpu = cpuMs(() =>
        {
            recommendsLoss(text, { label: 'Yes', description: text });
            autoBilled(text, { label: 'Yes' });
            commitConsentPick(text, 'Yes');
            typedWords(text);
            stopsRun(text);
            namesOwnStep(text);
        });
        assert.ok(cpu < 1500, `${Math.round(cpu)} ms of CPU`);
    });
}
