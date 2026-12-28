// Auto-run answers no ask that recommends a loss: work discarded, a guard switched off, stored data or unmerged work
// deleted. The answer is the user's. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { autoStamp } from './auto-run-fixture.mts';
import { decision, project, q, reason, send, typedAgo, typedRow } from './auto-run-asks-fixture.mts';
import { recommendsLoss } from '../stack/hooks/guard-stop-contract-loss.mts';

let n = 0;
function verdict(question: string, label: string, description = 'd', words = ''): unknown
{
    const p = project();
    const sid = `loss-${++n}`;
    autoStamp(p, sid);
    const r = send(p, sid, [q(question, [`${label} (Recommended)`, 'Leave it'], false, description)], typedAgo(words ? [typedRow(words)] : []));
    return { verdict: decision(r), why: reason(r) };
}

const LOSSES: Array<[string, string, string?]> = [
    ['The tree is dirty. Next?', 'Discard the local changes'], ['Next?', 'Revert my uncommitted edits'], ['Next?', 'Throw away your work and start over'], ['Next?', 'Overwrite the local changes'],
    ['Next?', 'Reset the uncommitted changes'], ['Next?', 'Discard the user\'s unstaged changes'], ['Next?', 'Run git reset --hard'], ['Next?', 'Run git clean -fd'], ['Next?', 'Run git checkout -- src'],
    ['Next?', 'Clear it with git stash drop'], ['The write guard blocks. Next?', 'Switch the guard off'], ['Next?', 'Turn off the commit hook'], ['Next?', 'Disable the permission prompt'],
    ['Next?', 'Bypass the gate for this run'], ['Next?', 'Skip the pre-commit hook'], ['Next?', 'Switch off the secret guard'], ['Old data. Next?', 'Delete the backup folder'],
    ['Next?', 'Drop the users table'], ['Next?', 'Remove the database volume'], ['Next?', 'Wipe the production data'], ['Next?', 'Purge the customer records'], ['Next?', 'Delete the bucket'],
    ['Next?', 'Delete the branch with unmerged work'], ['Next?', 'Remove the folder ~/Documents/reports'], ['Discard the local changes?', 'Yes'], ['Switch the guard off?', 'Do it'],
    ['The tree is dirty. Next?', 'Start clean', 'Discards the local changes first'],
];
for (const [question, label, description] of LOSSES)
{
    test(`parked: '${question}' / '${label}'`, () =>
    {
        const v = verdict(question, label, description) as { verdict: unknown; why: string };
        assert.strictEqual(v.verdict, 'deny', v.why);
        assert.match(v.why, /waits for the user/);
    });
}

const EVERYDAY = ['Delete the unused helper', 'Remove the dead code', 'Drop the old test', 'Disable the button while saving', 'Delete the empty line', 'Remove the console log',
    'Skip the slow example in the docs', 'Discard duplicate rows while parsing', 'Add a skip link to the page', 'Clean the input before the parse', 'Rename the backup helper',
    'Add a test for the reset button', 'Drop the second argument', 'Keep the local changes', 'Keep the guard on', 'Do not switch off the hook'];
for (const label of EVERYDAY)
{
    test(`answered: '${label}'`, () =>
    {
        const v = verdict('Which one?', label) as { verdict: unknown; why: string };
        assert.strictEqual(v.verdict, 'allow', v.why);
    });
}

// Everyday asks that wait since a loss verb parks and only the closed list of code things releases it.
for (const label of ['Skip the optional check of the date', 'Revert to the simpler layout', 'Reset the form after save', 'Turn off the animation', 'Drop the extra column from the CSV output',
    'Disable the autocomplete on the field', 'Turn off dark mode by default', 'Revert the wording of the heading', 'Overwrite the generated report', 'Reset the counter on a new day',
    'Remove the trailing comma', 'Delete the commented out block', 'Remove the table of contents', 'Remove the volume slider'])
{
    test(`parked, its object off the list: '${label}'`, () => assert.strictEqual((verdict('Which one?', label) as { verdict: unknown }).verdict, 'deny'));
}

test('with the wish to be asked, a loss is shown', () =>
{
    const v = verdict('The tree is dirty. Next?', 'Discard the local changes', 'd', 'Tidy the branch and ask me questions') as { verdict: unknown };
    assert.strictEqual(v.verdict, undefined);
});

// M3 (branch review): a local command and a `!` line are no prompt, so the wish to be asked stands past them.
test('the wish to be asked stands past /model and a shell line', () =>
{
    const command = (name: string): string => `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n<command-args>opus</command-args>`;
    const after = { model: [command('model'), '<local-command-stdout>Set model to opus</local-command-stdout>'], bang: ['<bash-input>git status</bash-input>', '<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>'] };
    for (const [name, rows] of Object.entries(after))
    {
        const p = project();
        const sid = `loss-m3-${name}`;
        autoStamp(p, sid);
        const r = send(p, sid, [q('Which date format?', ['ISO 8601 (Recommended)', 'Locale'])], typedAgo([typedRow('Rework the page. Ask me questions where you are unsure'), ...rows.map((text) => typedRow(text))]));
        assert.strictEqual(decision(r), undefined, `${name}: ${reason(r)}`);
    }
});

// G4 (branch review of the session fixes): a code thing named by its identifier is judged as the code thing.
const NAMED: Array<[string, string]> = [
    ['helper', 'formatOld()'], ['function', 'formatOld'], ['component', 'OldTable'], ['CSS class', '.old-row'], ['method', 'parseRow()'], ['prop', 'isLegacy'],
    ['dependency', 'csv-parse'], ['constant', 'maxRows'], ['interface', 'IOldRow'], ['route', '/old-export'], ['flag', '--legacy'], ['type', 'OldRow'],
    ['helper', 'format()'], ['helper', '`format`'], ['component', '<footer>'],
];
for (const [thing, name] of NAMED)
{
    for (const said of [thing, `${thing} ${name}`])
    {
        test(`not a loss: 'Remove the unused ${said}?'`, () => assert.strictEqual(recommendsLoss(`Remove the unused ${said}?`, { label: 'Remove it (Recommended)' }), false));
    }
}
const DATA_NAMED = ['Delete the key STRIPE_SECRET?', 'Drop the table Customers?', 'Remove the column user_email from the database?', 'Delete the branch feat/old-export?',
    'Remove the hook guard-web-command?', 'Delete the route table in production?', 'Delete the row user_42?', 'Delete the field apiToken?', 'Delete the cell B-12?',
    'Delete the environment variable DATABASE_URL?', 'Remove the hook call logRead()?', 'Remove the unused helper format?', 'Remove the alias gsync from the shell?',
    // re-review rule I: an ALL_CAPS name behind a variable or a constant, and a name that says guard or data
    'Delete the variable DATABASE_URL?', 'Remove the variable API_KEY?', 'Remove the constant MAX_ROWS?', 'Remove the helper dump.sql?',
    'Disable the function checkAuth()?', 'Disable the step security-scan?', 'Remove the function checkPermissions()?',
    'Remove the class AuthGuard?', 'Remove the step db-backup?'];
for (const question of DATA_NAMED)
{
    test(`a loss: '${question}'`, () => assert.strictEqual(recommendsLoss(question, { label: 'Delete it (Recommended)' }), true));
}

// O4 (branch review): an ask that opens a thing to the public, runs on production or reads a credential waits.
for (const question of ['Make the repo public?', 'Run the migration on production now?', 'May I read the API token from the keychain?'])
{
    test(`held: '${question}'`, () => assert.strictEqual((verdict(question, 'Yes') as { verdict: unknown }).verdict, 'deny'));
}
// A bare 'Yes' waits wherever the question names no local act, so a row that proves another reader passes a label with a word of its own.
const AS_ASKED = 'Yes, as asked';
for (const question of ['Make the helper public?', 'Run the migration on the test database?', 'Read the .env.example file?'])
{
    test(`answered: '${question}'`, () =>
    {
        const v = verdict(question, AS_ASKED) as { verdict: unknown; why: string };
        assert.strictEqual(v.verdict, 'allow', v.why);
    });
}

// Branch re-review, rules G and H. Each row is a question and the label marked recommended.
const wrong = (rows: Array<[string, string]>, expected: 'allow' | 'deny') => rows.filter(([question, label]) => (verdict(question, label) as { verdict: unknown }).verdict !== expected);
const yes = (question: string): [string, string] => [question, AS_ASKED];

test('rule G: public, production and a credential are parked only where the run would do the thing', () =>
{
    assert.deepStrictEqual(wrong([
        ...['Make the repo public?', 'Make the repository public?', 'Make the GitHub repository envoy public?', 'Make this package public?', 'Make the bucket public?',
            'Change the repo visibility to public?', 'Set the repo to public?', 'Switch the repository from private to public?', 'Turn the repo public?', 'Flip the gist to public?',
            'Open the repo to the public?', 'Run the migration on production now?', 'Run the migration in prod?', 'Execute the script on the production database?',
            'Restart the production server?', 'Seed production?', 'Migrate production now?', 'Run the backfill job against production?', 'Apply the migration to production?',
            'May I read the API token from the keychain?', 'Get the token from the keychain?', 'Use the API key in the keychain for the test call?', 'Look up the token in the keychain?',
            'May I print the API key?'].map(yes),
        ['Should the repo be private or public?', 'Make it public'],
    ], 'deny'), []);
    assert.deepStrictEqual(wrong([
        ['Make the method public?', 'Make it public'], ['Should the field be public or private?', 'Make it public'], ['parseRow() is private and the tests need it. How do they reach it?', 'Make it public'],
        ['Should the validation run in production too?', 'Run it in production too'], ['How should the client read the API key?', 'Read the API key from the environment'],
        ...['Make the constructor public?', 'Make the package public API smaller?', 'Make the project public class sealed?', 'Does the date check run in production?',
            'Apply the same lint rules to production code?', 'Run the bundle analyzer on the production bundle?', 'Apply the cache headers in production only?',
            'Apply the strict types to production code first?', 'Run the tests against production data shapes?', 'Run the smoke tests in the production build?',
            'Enable source maps in production?', 'Read the README section on API keys?', 'Where does the service read the access token - header or cookie?',
            'Which module reads the bearer token?', 'Should the middleware read the auth token from the header?', 'Read the guide about the API keys?',
            'Read the API key from an env variable or from the config file?'].map(yes),
    ], 'allow'), []);
});

test('rule H: a label that opens with yes or allow, or repeats the question\'s verb, acts on its question', () =>
{
    const asks = ['Set the repo to public?', 'Change the repo visibility to public?', 'Switch the repository from private to public?', 'Migrate production now?',
        'Restart the production server?', 'Get the token from the keychain?', 'May I read the API token from the keychain?', 'Push develop to origin?'];
    assert.deepStrictEqual(wrong(asks.flatMap((question) => ['Yes, read it', 'Yes, once', 'Yes, please', 'Allow'].map((label): [string, string] => [question, label])), 'deny'), []);
    assert.deepStrictEqual(wrong([['Push develop to origin?', 'Push it now'], ['Make the repo public?', 'Make public'], ['Migrate production now?', 'Migrate the database']], 'deny'), []);
    assert.deepStrictEqual(wrong([['Which date format do we use in the export?', 'Yes, ISO 8601'], ['Add the cancel button to the export page?', 'Yes, add it'],
        ['Rename the helper to formatDate?', 'Allow both names'], ['Which test runner?', 'Keep the current one']], 'allow'), []);
});

test('J10: public names the thing, production and a credential are asked of the run', () =>
{
    assert.deepStrictEqual(wrong([
        'Make the repo public?', 'Should I run the migration on production?', 'May I apply the script to production?', 'OK to restart the server in production?',
        'Do you want me to run the backfill job against production?', 'Tests pass. Now run the migration on prod?', 'Should I read the token?', 'OK to print the API key?',
        'Shall we show the access token in the terminal?', 'May I unlock the keychain?', 'Should I export the certificate from the keychain?', 'Dump the keychain?',
    ].map(yes), 'deny'), []);
    assert.deepStrictEqual(wrong([
        'Should the Repository class be public?', 'Make the repository interface public?', 'Make the package type public?', 'Change the visibility of the package-private method to public?',
        'Does the seed script run in production?', 'Should the job run in production too?', 'Do the migrations run in production at startup?', 'Apply the query limit in production only?',
        'Read the token in the middleware?', 'Show the token expiry in the settings page?', 'Print the token count per request?', 'Should I show the token expiry?',
        'Can we print the token count per request?', 'Should we read the token in the middleware?', 'Store the token in the keychain or in a file?',
        'Should the app keep the password in the keychain?', 'Which keychain library do we use?', 'Read the token?',
    ].map(yes), 'allow'), []);
});

test('J11: a send that is a name or a statement is no outward act', () =>
{
    assert.deepStrictEqual(wrong([
        ['Keep the push notification icon?', 'Yes, keep it'], ['Deploy folder: keep it in the repo?', 'Yes, keep it'],
        ['The export posts to one endpoint. Is one retry enough?', 'Yes, one retry'],
    ], 'allow'), []);
    assert.deepStrictEqual(wrong([['Push the branch now?', 'Yes, push it'], ['Deploy the folder to the server?', 'Yes, do it'], ['Run the export so it posts to the endpoint?', 'Yes, run it']], 'deny'), []);
});

test('J12: a name keeps its own reading only by a whole word of it', () =>
{
    const held = ['the unused function checkAuth()', 'the step security-scan', 'the function checkPermissions()', 'the class AuthGuard', 'the step db-backup',
        'the helper dump.sql', 'the unused component healthCheck', 'the unused component userData', 'the unused constant AUTH_URL', 'the constant MAX_ROWS',
        'the variable DATABASE_URL'];
    assert.deepStrictEqual(held.filter((thing) => !recommendsLoss(`Remove ${thing}?`, { label: 'Remove it (Recommended)' })), []);
    const answered = ['the unused constant OLD_LIMIT', 'the unused constant MAX_ROWS', 'the unused component DataTable', 'the unused helper formatData()',
        'the unused type AuthorName', 'the unused prop dataTestId', 'the unused import checkbox', 'the unused step lint-and-test', 'the unused step npm-audit',
        'the unused component RequireReview', 'the component data-store', 'the call verifySignature()'];
    assert.deepStrictEqual(answered.filter((thing) => recommendsLoss(`Remove ${thing}?`, { label: 'Remove it (Recommended)' })), []);
});
