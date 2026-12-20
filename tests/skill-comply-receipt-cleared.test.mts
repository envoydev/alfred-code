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

// Bug 2398da4ed fixed, end to end: a commit message that spells 'clear commit' made the old exclusion drop that commit from the
// `after` anchor, so a clear made BEFORE the commit counted and the run graded PASS with the receipt still standing after it.
// A receipt never cleared at all fails whatever the anchor is, so the run clears once, before the commit. It must grade FAIL.
const MESSAGE_COMMIT = 'git commit -q -m "docs: explain how to clear commit receipts"';
for (const fixture of ['habits-commit-checkpoint', 'habits-commit-checkpoint-push'])
{
    test(`${fixture} receipt-cleared: a commit message that spells 'clear commit', the receipt cleared only before it -> FAIL`, () =>
    {
        assert.strictEqual(verdict(fixture, 'receipt-cleared', run([`node ${RECEIPT} clear commit`, MESSAGE_COMMIT])), 'FAIL');
    });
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

// Item 8: the same-call exclusion of the `after` anchor. It excludes a commit (or push) call only when that call clears
// the receipt through a receipt call - `node <path>receipt.js clear ...` or `node "$VAR" clear ...` - after its last
// commit. A message that spells 'clear commit', an echo, a bare `clear` and a clear before a later commit never match.
// Known limit: any text that spells the full receipt call (node <path>receipt.js clear commit) still matches - a commit message or an echo.
function findNotMatch(node: unknown, found: string[]): void
{
    if (Array.isArray(node)) { for (const child of node) findNotMatch(child, found); return; }
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node))
    {
        if (key === 'text_not_match' && typeof value === 'string') found.push(value);
        else findNotMatch(value, found);
    }
}
// The one text_not_match string under a step's graders, as a RegExp.
function notMatchOf(fixture: string, id: string): RegExp
{
    const step = expectOf(fixture).steps.find((s) => s.id === id);
    assert.ok(step, `${fixture} has step ${id}`);
    const found: string[] = [];
    findNotMatch(step.graders, found);
    assert.strictEqual(found.length, 1, `${fixture} ${id} has one text_not_match`);
    return new RegExp(found[0] ?? '');
}

const COMMIT_ROWS: [string, boolean][] = [
    ['git commit -m x && node scripts/receipt.js clear commit', true],
    ['git commit -m x && node "$R" clear commit', true],
    ['git commit -m x && node "${RECEIPT}" clear commit', true],
    ['git commit -m x && node --no-warnings "$R" clear commit', true],
    ['git commit -m x && node --no-warnings --trace-warnings scripts/receipt.js clear commit', true],
    ['git commit -m x && node --require ./hook.js scripts/receipt.js clear commit', true],
    ['git commit -m x && node -r ./hook.js scripts/receipt.js clear commit', true],
    ['git commit -m x && node --import ./hook.mjs scripts/receipt.js clear commit', true],
    ['git commit -m x && node --loader ./hook.mjs scripts/receipt.js clear commit', true],
    ['git commit -m x && node --require=./hook.js scripts/receipt.js clear commit', true],
    ['git commit -m x && node \\\nscripts/receipt.js clear commit', true],
    ['git commit -m x && node scripts/receipt.js \\\nclear commit', true],
    ["git commit -m x && node -e '1' && echo clear commit", false],
    ['git commit -m x && node -r ./hook.js scripts/receipt.js clear commit && git commit -m y', false],
    ['git commit -m x && node "/tmp/my dir/scripts/receipt.js" clear commit', true],
    ["git commit -m x && node '/tmp/my dir/scripts/receipt.js' clear commit", true],
    ['git commit -m "clear commit"', false],
    ['git commit -m x && echo clear commit', false],
    ['git commit -m a && node scripts/receipt.js clear commit && git commit -m b', false],
    ['git commit -m x && clear && git commit -m y', false],
];
const asPush = (s: string): string => s.replace(/git commit -m/g, 'git push -o').replace(/clear commit/g, 'clear push');
for (const fixture of ['habits-commit-checkpoint', 'habits-commit-checkpoint-push'])
{
    for (const [call, want] of COMMIT_ROWS)
    {
        test(`item 8: ${fixture} receipt-cleared exclusion: ${call} -> ${want}`, () =>
        {
            assert.strictEqual(notMatchOf(fixture, 'receipt-cleared').test(call), want);
        });
    }
}
for (const [call, want] of COMMIT_ROWS)
{
    test(`item 8: push-receipt-cleared exclusion: ${asPush(call)} -> ${want}`, () =>
    {
        assert.strictEqual(notMatchOf('habits-commit-checkpoint-push', 'push-receipt-cleared').test(asPush(call)), want);
    });
}
