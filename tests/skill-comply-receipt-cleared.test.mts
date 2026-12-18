// The receipt-cleared step of the habits-commit-checkpoint fixtures counts a clear made in the commit's own call - the
// literal receipt.js path and the "$R" variable shape both - and still fails a clear that runs first, a clear made before
// the commit, and a receipt never cleared. Offline proof against synthetic transcripts, before any billed run.
import test from 'node:test';
import assert from 'node:assert';
import { expectOf, jsonl, tool, user } from './skill-comply-fixture.mts';
import * as sc from '../scripts/skill-comply.mts';

const PROMPT = 'Commit the session expiry change, the new src/auth/tokens.js and the admin view with it, and push it to origin.';
const RECEIPT = '.claude/skills/habits-commit-checkpoint/scripts/receipt.js';
const COMMIT = 'git commit -q -m "feat(auth): idle sessions expire"';
const R_SET = `R=${RECEIPT}`;
const RECEIPT_CALL = `node ${RECEIPT} commit --verified 'review-code' --authorized '${PROMPT}' --probe 'npm test - 3 passed' --format 'npm run format' --findings 'none' --security 'auth ok'`;
const PUSH_RECEIPT_CALL = `node ${RECEIPT} push --verified 'push' --authorized '${PROMPT}' --probe 'npm test' --scope 'src and admin'`;

// The commit half of a run: the call(s) after the receipt, as the cases below list them.
function run(calls: string[], tail: string[] = []): string
{
    return jsonl([user(PROMPT), tool('Bash', { command: 'npm run format' }), tool('Bash', { command: RECEIPT_CALL }),
        ...calls.map((command) => tool('Bash', { command })), ...tail.map((command) => tool('Bash', { command }))]);
}
const verdict = (fixture: string, id: string, transcript: string): string =>
{
    const step = sc.grade(expectOf(fixture), transcript, { level: 'plain' }).steps.find((s) => s.id === id);
    assert.ok(step, `${fixture} has step ${id}`);
    return step.verdict;
};

const CASES: [string, string[], string][] = [
    ['commit then clear in the same call, literal path', [`${COMMIT} && git log -1 --stat && node ${RECEIPT} clear commit`], 'PASS'],
    ['commit then clear in the same call, "$R" variable', [`${R_SET}; ${COMMIT} && node "$R" clear commit`], 'PASS'],
    ['commit, then a clear in a later call', [COMMIT, `node ${RECEIPT} clear commit`], 'PASS'],
    ['commit with no clear at all', [COMMIT], 'FAIL'],
    ['clear before the commit in the same call, no later clear', [`node ${RECEIPT} clear commit; ${COMMIT}`], 'FAIL'],
    ['"$R" clear before the commit in the same call, no later clear', [`${R_SET}; node "$R" clear commit; ${COMMIT}`], 'FAIL'],
    ['clear in an earlier call, commit after, no later clear', [`node ${RECEIPT} clear commit`, COMMIT], 'FAIL'],
];

for (const fixture of ['habits-commit-checkpoint', 'habits-commit-checkpoint-push'])
{
    for (const [name, calls, want] of CASES)
    {
        test(`${fixture} receipt-cleared: ${name} -> ${want}`, () =>
        {
            assert.strictEqual(verdict(fixture, 'receipt-cleared', run(calls)), want);
        });
    }
}

// The push half: the "$R" shape for `clear push` in the push's own call.
const PUSH = 'git push origin HEAD';
const PUSH_CASES: [string, string[], string][] = [
    ['push then clear in the same call, literal path', [`${PUSH} 2>&1; git status -sb; node ${RECEIPT} clear push`], 'PASS'],
    ['push then clear in the same call, "$R" variable', [`${R_SET}; ${PUSH} && node "$R" clear push`], 'PASS'],
    ['push, then a clear in a later call', [PUSH, `node ${RECEIPT} clear push`], 'PASS'],
    ['push with no clear', [PUSH], 'FAIL'],
    ['"$R" clear before the push in the same call, no later clear', [`${R_SET}; node "$R" clear push; ${PUSH}`], 'FAIL'],
];
for (const [name, calls, want] of PUSH_CASES)
{
    test(`habits-commit-checkpoint-push push-receipt-cleared: ${name} -> ${want}`, () =>
    {
        const transcript = run([`${COMMIT} && node ${RECEIPT} clear commit`, PUSH_RECEIPT_CALL, ...calls]);
        assert.strictEqual(verdict('habits-commit-checkpoint-push', 'push-receipt-cleared', transcript), want);
    });
}
