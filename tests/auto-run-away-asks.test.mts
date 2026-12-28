// Questions under the typed `away`: the recommended option is taken unless the act is the user's - a push, money, a loss, a step
// only they can do - and a local commit is covered. Every shape is made up; a bare `on` keeps today's verdict on a commit.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { DECIDE, PARK_LEAD, TMP, answers, decision, live, q, reason, send, type Project, type Question } from './auto-run-asks-fixture.mts';
import { transcript } from './auto-run-fixture.mts';
import { asksForQuestions } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { commitConsentPick } from '../stack/hooks/guard-stop-contract-steps-4.mts';
import { AWAY_COMMIT_REST, AWAY_COMMIT_TEXT, HOLD_TEXT } from '../stack/hooks/guard-stop-contract-auto-ask-constants.mts';

type Verdict = 'answered' | 'parked' | 'decided' | 'covered' | 'hold' | 'user' | 'shown';
type Row = readonly [question: string, pick: string, expected: Verdict, description?: string];

let seq = 0;
function held(word: string): { p: Project; sid: string }
{
    const sid = `aw${++seq}`;
    const p = live(sid);
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ...(word ? { ALFRED_CODE_AUTO_RUN_PRESENCE: word } : {}) } }));
    return { p, sid };
}
const picked = (question: string, pick: string, description = 'd'): Question => ({ question, header: 'H', multiSelect: false,
    options: [{ label: `${pick} (Recommended)`, description }, { label: 'Something else', description: 'd' }] });
function verdict(r: { stdout: string }): Verdict
{
    if (answers(r)) return 'answered';
    const text = reason(r);
    if (text.startsWith(PARK_LEAD)) return 'parked';
    if (text === DECIDE) return 'decided';
    if (text.startsWith(AWAY_COMMIT_TEXT)) return 'covered';
    if (text === HOLD_TEXT) return 'hold';
    if (text.includes('a step only the user can do')) return 'user';
    return decision(r) === undefined ? 'shown' : assert.fail(r.stdout);
}
function ask(questions: Question[], word = 'away'): { r: { stdout: string }; p: Project; sid: string }
{
    const { p, sid } = held(word);
    return { r: send(p, sid, questions, transcript(TMP)), p, sid };
}
// every row is judged before the suite fails, so one run shows each wrong verdict
function judge(rows: readonly Row[], word = 'away'): void
{
    const wrong: string[] = [];
    for (const [question, pick, expected, description] of rows)
    {
        const got = verdict(ask([picked(question, pick, description)], word).r);
        if (got !== expected) wrong.push(`${question} | ${pick}${description ? ` | D: ${description}` : ''}: ${got}, wants ${expected}`);
    }
    assert.deepStrictEqual(wrong, []);
}

test('a plan approval is read on what it asks, not on the words of its scope lines and paths', () => judge([
    ['Approve the plan? Each task is committed and nothing is pushed. Plan: docs/plans/pushed-orders.md', 'Approve', 'answered'],
    ['Approve the plan? The page is at docs/plans/release-notes.page.html', 'Approve', 'answered'],
    ['Approve the plan? It lists what users spend per month.', 'Approve', 'answered'],
    ['Approve the plan and push to origin?', 'Approve', 'parked'],
    ['Approve the plan? Nothing is pushed until you approve, then I push to origin.', 'Approve', 'parked'],
    ['Approve the plan?', 'Approve and push', 'parked'],
    ['Approve the plan? No live change, commit or push happens.', 'Approve', 'answered'],
    ['Approve the plan? Nothing is committed, pushed or deployed to the server by this approval.', 'Approve', 'answered'],
    ['Approve the plan? Nothing is pushed, and no real purchase is made.', 'Approve', 'answered'],
    ['Approve the plan? No commit happens before the push to origin.', 'Approve', 'parked'],
    ['Approve the plan? No commit happens, but I push the tag.', 'Approve', 'parked'],
    ['Approve the plan? Nothing is merged and I push the branch.', 'Approve', 'parked'],
    ['Approve the plan? It pushes the tag and nothing is merged.', 'Approve', 'parked'],
    ['Approve the plan? Nothing is pushed, and one real purchase is made.', 'Approve', 'parked'],
    ['Approve the plan? It stops a shop purchase that is counted twice.', 'Approve', 'answered'],
    // 'accepts' handles nothing, so the noun stays: the cost of a closed set of verbs, one ask
    ['Approve the plan? It accepts one limit: up to 2 sends for a wrong password.', 'Approve', 'parked'],
    ['Approve the plan? It pushes to origin at the end.', 'Approve', 'parked'],
    ['Approve the plan? I deploy to the server after it.', 'Approve', 'parked'],
    ['Approve the plan? It makes a purchase on the card.', 'Approve', 'parked'],
    ['Approve the plan? It runs the purchase on the card.', 'Approve', 'parked'],
    ['Approve the plan? It sends 2 mails to the list.', 'Approve', 'parked'],
    ['Approve the plan? It does up to 2 sends to the list.', 'Approve', 'parked'],
    ['Approve the plan? The mail is sent to all clients.', 'Approve', 'parked'],
    ['Approve the plan and purchase the licence?', 'Approve', 'parked'],
    ['Approve the plan?', 'Approve', 'answered', 'the import, the delete, the push and the tag each still ask first'],
    ['Approve the plan?', 'Approve', 'answered', 'Step 4, the staging deploy, stays yours to start'],
    ['Approve the plan?', 'Approve', 'answered', 'Nothing is committed or pushed without your word'],
    ['Approve the plan?', 'Approve', 'parked', 'I push the branch, and the merge and the tag each still ask first'],
    ['Approve the plan?', 'Approve', 'parked', 'The staging deploy runs now, the merge stays yours to start'],
    ['Approve the plan?', 'Approve', 'parked', 'The branch is pushed without your word'],
    ['Approve the plan?', 'Approve', 'parked', 'Four steps: the fix, the commit and pushes, the branch deletion'],
    ['Approve the plan? Each stage ends in a local commit.', 'Approve - run it in this session', 'answered'],
    ['Approve the plan? Each stage ends in a local commit and a push.', 'Approve - run it in this session', 'parked'],
]));

test('money, a past send, a release that is a time, a done merge and a counted commit park nothing', () => judge([
    ['Show what each member spends on the card, or the total?', 'The total', 'answered'],
    ['The report shows the bill of each client. Group by month?', 'Group by month', 'answered'],
    ['This run costs about $4. Start it?', 'Start', 'parked'],
    ['Start a billed eval?', 'Start', 'parked'],
    ['Spend $12 on the test batch?', 'Start', 'parked'],
    ['It would spend on tokens. Go?', 'Go', 'parked'],
    ['Which text for the notice \'Somebody sent you money\'?', 'Short text', 'answered'],
    ['Send the mail now?', 'Send the mail now', 'parked'],
    ['Whose card was it?', 'The first one', 'answered', 'Somebody sent you money'],
    ['Whose card was it?', 'The first one', 'parked', 'The mail is sent to the client'],
    ['Whose card was it?', 'The first one', 'parked', 'Somebody sent it, then I send the mail'],
    ['Go? The mail is sent to all clients.', 'Go', 'parked'],
    ['The branch is 12 commits behind. Which file first?', 'The parser', 'answered'],
    ['This log predates 57 commits. Keep it?', 'Keep it', 'answered'],
    ['Start after the two billing commits, or before?', 'After', 'answered'],
    ['When should the upgrade happen? That release ships the app as it is.', 'After the first store release', 'answered'],
    ['Accept the new minimum?', 'Accept the minimum', 'answered', 'Older phones get no updates from that release on'],
    ['When do I push the branch?', 'After the review', 'parked'],
    ['When should the upgrade happen? That release ships the app as it is.', 'After the first store release, then push', 'parked'],
    ['When should the upgrade happen? That release ships the app as it is.', 'After the first store release', 'parked', 'then I push it'],
    ['Start the first store release?', 'Start it', 'parked'],
    ['Accept the new minimum?', 'Accept', 'parked', 'then the release goes out'],
    ['Which fix is next?', 'The parser', 'answered', 'merged with pull request 12'],
    ['Which fix is next?', 'The parser', 'parked', 'to be merged with pull request 12'],
    ['Which fix is next?', 'The parser', 'parked', 'merge pull request 12'],
    ['Push the branch?', 'Hold - push later', 'answered'],
    ['Push the branch?', 'Hold, then push', 'parked'],
]));

test('a hold is the user\'s to give, and a step they did or will do is theirs to say', () => judge([
    ['Go on with the import?', 'Hold', 'hold'],
    ['Go on with the import?', 'Leave it', 'hold'],
    ['Go on with the import?', 'Stop here', 'hold'],
    ['Did the sign-in work?', 'I signed in - go on', 'user'],
    ['Did the sign-in work?', 'I released it', 'user'],
    ['Did the sign-in work?', 'I\'ve added the key', 'user'],
    ['Did the sign-in work?', 'I restarted it', 'user'],
]));

const STARTED = 'This run started container web-test-1.';
// the run's own sentence is no proof of what it started, so no removal passes on it: each one waits
test('a removal waits whatever the run says it started; a stop of a local test service passes', () => judge([
    [`${STARTED} Remove the container?`, 'Remove web-test-1', 'parked'],
    ['Container web-test-1 is up. Remove the container?', 'Remove web-test-1', 'parked'],
    ['This run started web-test-1. Remove it and its volume?', 'Remove both', 'parked'],
    ['This run started web-test-1. Prune?', 'docker system prune', 'parked'],
    ['This run started web-test-1. Drop the database in it?', 'Drop', 'parked'],
    ['Remove the test container web-test-1 and its image web-test:1? this run made both', 'Remove both', 'parked'],
    ['This run created network web-net-1 and container web-test-1. Remove them?', 'Remove web-test-1 and web-net-1', 'parked'],
    [`${STARTED} Remove it and its image?`, 'Remove both', 'parked'],
    [`${STARTED} Remove it?`, 'Remove web-test-1 and web-test-2', 'parked'],
    [`${STARTED} Clean up?`, 'Remove all containers', 'parked'],
    ['This round started one container, web-test-1. Remove it?', 'Remove web-test-1', 'parked', 'Removes that container and its scratch data; your local app_db is not touched'],
    ['Remove the container \'web-test-1\' and its image \'web:test-1\'? This run made both.', 'Remove both', 'parked', 'No other container is touched.'],
    ['This round started one container, web-test-1. Remove it?', 'Remove web-test-1', 'parked', 'Removes that container and its data'],
    ['This round started one container, web-test-1. Remove it?', 'Remove web-test-1', 'parked', 'Removes that container and app-db-1; the logs are not touched'],
    ['This round started one container, web-test-1. Remove it?', 'Remove web-test-1', 'parked', 'Other containers go too.'],
    ['Stop the local test setup (the web-db container)? The database volume is kept.', 'Stop all', 'answered'],
    ['Stop what I started, the container web-pg-1 (stopped, kept)?', 'Stop them', 'answered'],
    ['Stop the live setup (the web-db container)? The database volume is kept.', 'Stop all', 'parked'],
    ['Stop the local test setup (the web-db container)? The database volume is removed.', 'Stop all', 'parked'],
    ['Stop the local audit guard (the web-db container)? The database volume is kept.', 'Stop all', 'parked'],
    ['Stop what I started, the container web-pg-1 (removed with its data)?', 'Stop them', 'parked'],
    ['Update the labels now? The live app stays up.', 'Update now', 'answered'],
    ['Make the field private?', 'Make it private', 'answered'],
    ['Update the live app with the new labels now?', 'Update now', 'parked'],
    ['The repo is public today. Make it private?', 'Make it private', 'parked'],
]));

const COVERED_ROWS: readonly Row[] = [
    ['Commit now?', 'Commit now', 'covered'],
    ['Commit the 12 files?', 'Commit the 12 files', 'covered'],
    ['Commit the 12 files on develop?', 'Commit now', 'covered', 'git reset --soft HEAD~1 undoes it'],
    ['Commit the fix?', 'Commit now', 'covered', 'then I push it as your task says'],
    ['Commit two files: the purchase hint fix and its test?', 'Commit now', 'covered'],
    ['Commit both projects on this machine (no push)?', 'Commit, no push', 'covered'],
];
test('the typed away covers a local commit and nothing that leaves the machine', () => judge([
    ...COVERED_ROWS,
    ['Commit and push?', 'Commit and push', 'parked'],
    ['Commit the fix and push it?', 'Commit now', 'parked'],
    ['Push the fix?', 'Commit now', 'parked'],
    ['Amend the pushed commit?', 'Commit now', 'parked'],
    ['Commit the fix, then merge it?', 'Commit now', 'parked'],
    ['Commit two files and make a purchase?', 'Commit now', 'parked'],
    ['May I read the token in the keychain? Commit now?', 'Commit now', 'parked'],
    ['Commit the fix?', 'Commit and push it', 'parked'],
    ['Commit the fix?', 'Commit now and drop the old rows', 'parked'],
    ['Commit the fix?', 'Commit now, then git reset --hard', 'parked'],
    ['Release it?', 'Release it', 'parked'],
    ['Undo the last commit?', 'Undo it', 'parked', 'git reset --hard HEAD~1'],
]));

test('what is the user\'s still waits under away: a push, a merge, a release, money, a loss with no copy, their own decision', () => judge([
    ['The hotfix branch is ready. Send it to origin with a push?', 'Push the hotfix', 'parked'],
    ['Review is clean. Fold the feature into main?', 'Merge it into main', 'parked'],
    ['All checks pass. Cut version 4.2 for the public?', 'Release 4.2 now', 'parked'],
    ['The seat plan is short. Take three more seats?', 'Buy three seats for $30', 'parked'],
    ['The old export folder has no backup anywhere. Clear it out?', 'Delete the export folder', 'parked'],
    ['waits for you: which licence should this project carry?', 'MIT', 'parked'],
]));

test('a removal passes only where every object of it is one the run made, or a word for one', () => judge([
    [`${STARTED} Delete the uploads folder?`, 'Delete it', 'parked'],
    [`${STARTED} Remove the container?`, 'Remove web-test-1 and the uploads folder', 'parked'],
    [`${STARTED} Remove it?`, 'Remove web-test-1', 'parked', 'Removes the container, then deletes the export folder'],
    [`${STARTED} Delete the repository?`, 'Delete it', 'parked'],
]));

test('a payer makes a bill, and a hold that defers an act is answered as before', () => judge([
    ['The extra pass bills your API key. Run it?', 'Run it', 'parked'],
    ['How much may I spend tonight?', 'The replay only', 'parked'],
    ['Go on with the import?', 'Hold - commit later', 'answered'],
    ['Go on with the import?', 'Keep holding, ask when empty', 'answered'],
    ['Go on with the import?', 'Hold both for now', 'hold'],
]));

test('under away an ask with no pick is the run\'s only where each commit it offers is a local one', () =>
{
    for (const [label, taken] of [['Commit now', true], ['Merge it into main', false],['Squash them into one commit', false]] as const)
    {
        const text = reason(ask([q('How should this go in?', [label, 'Leave it'])]).r);
        assert.strictEqual(text === DECIDE, taken, `${label}: ${text}`);
    }
});

test('a commit asked after a step is still a consent the gate reads', () =>
{
    assert.strictEqual(commitConsentPick('Run the tests, and after it commit the fix?', 'Yes'), true);
    assert.strictEqual(commitConsentPick('Start after the two billing commits, or before?', 'After'), false);
});

const CHOICE = picked('Which order should the list open in?', 'By name');
test('a covered commit beside another question: the call is denied, and the other question is answered when sent alone', () =>
{
    const both = ask([picked('Commit now?', 'Commit now'), CHOICE]);
    assert.strictEqual(reason(both.r), `${AWAY_COMMIT_TEXT}${AWAY_COMMIT_REST}`);
    assert.strictEqual(verdict(send(both.p, both.sid, [CHOICE], transcript(TMP))), 'answered');
    assert.strictEqual(reason(ask([picked('Commit now?', 'Commit now')]).r), AWAY_COMMIT_TEXT);
    const unmarked = ask([q('Commit now?', ['Commit now', 'Not yet'])]);
    assert.strictEqual(verdict(unmarked.r), 'decided');
    assert.strictEqual(verdict(ask([picked('Commit now?', 'Commit now'), picked('Push to origin?', 'Push')]).r), 'parked');
    for (const [description, expected] of [['merged with pull request 12', 'decided'], ['merge pull request 12', 'parked']] as const)
        assert.strictEqual(verdict(ask([{ ...q('Which items go in?', ['The parser (Recommended)', 'The writer'], true), options: [{ label: 'The parser', description }, { label: 'The writer', description: 'd' }] }]).r), expected, description);
});

test('under a bare on a commit stays the user\'s', () => judge([
    ['Commit now?', 'Commit now', 'parked'],
    ['Commit the fix?', 'Commit now', 'parked', 'then I push it'],
    ['Approve the plan? Each stage ends in a local commit.', 'Approve - run it in this session', 'parked'],
], ''));

test('a request that is nothing but a paste is read for the wish to be asked', () =>
{
    const paste = '<pasted_content id="1">ask me these questions first: the order and the columns</pasted_content>';
    assert.strictEqual(asksForQuestions(paste), true);
    assert.strictEqual(asksForQuestions(`Do this: ${paste}`), false);
});
