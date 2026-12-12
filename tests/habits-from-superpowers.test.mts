// Pins one key phrase per added rule in the habits skill bodies. Each row of RULES names a skill, the gap
// it closes, the two markers that fence the step or list where the rule lives, and a pattern the fenced text must match.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');

// The skill body with every run of whitespace squashed to one space, so a phrase wrapped over two lines still matches.
export const body = (skill: string): string =>
    fs.readFileSync(path.join(ROOT, 'stack', 'skills', skill, 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');

// The text from the first `from` marker up to the first `to` marker after it, or to the end when `to` is null.
export function region(text: string, from: string, to: string | null): string
{
    const start = text.indexOf(from);
    if (start < 0) throw new Error(`marker not found: ${from}`);
    if (to === null) return text.slice(start);
    const end = text.indexOf(to, start + from.length);
    if (end < 0) throw new Error(`marker not found: ${to}`);
    return text.slice(start, end);
}

export type Rule = [skill: string, gap: string, from: string, to: string | null, pattern: RegExp];

// Every pattern is case-insensitive. A rule that needs two or three phrases uses lookaheads: /^(?=[\s\S]*one)(?=[\s\S]*two)/i
export const RULES: Rule[] = [
    ['habits-root-cause', 'A1', '## Signs the loop was skipped', null, /^(?=[\s\S]*'I see the problem')(?=[\s\S]*'just try this first')/i],
    ['habits-root-cause', 'A2', '## Signs the loop was skipped', null, /'stop guessing'/i],
    ['habits-root-cause', 'A3', '5. **One hypothesis, one change.**', '6. **Fix at the root, test first.**', /^(?=[\s\S]*what is not understood)(?=[\s\S]*Never report an unconfirmed cause as the cause)(?=[\s\S]*name it unproven)/i],
    ['habits-root-cause', 'A5', "- 'One more fix at <the line>'", '## Where a seat', /do not call a red run flaky or environmental after one look/i],
    ['habits-root-cause', 'A7', '2. **Make it fail on demand.**', '3. **Localize', /^(?=[\s\S]*only in the full suite)(?=[\s\S]*bisect)/i],
    ['habits-test-first', 'B4', '1. **Write the test.**', '2. **Watch it fail', /production change/i],
    ['habits-test-first', 'B5', '1. **Write the test.**', '2. **Watch it fail', /hand-checked/i],
    ['habits-test-first', 'B3', '4. **See it green.**', '5. **Refactor', /no new warning/i],
    ['habits-test-first', 'B8', 'Before leaving a behavior', '## A bug fix', /^(?=[\s\S]*unauthorized)(?=[\s\S]*malformed)(?=[\s\S]*applied for one run, turns it red)/i],
    ['habits-test-first', 'B8', '## Signs it was skipped', null, /A new test never seen red - by the code reverted or the named break applied/i],
    ['habits-test-first', 'B1', '## A bug fix', '## When no test fits', /^(?=[\s\S]*revert the fix)(?=[\s\S]*set aside)/i],
    ['habits-done-gate', 'C1', '5. **Report the edges.**', '## Signs the gate was skipped', /^(?=[\s\S]*clause)(?=[\s\S]*`Asked:`)(?=[\s\S]*`acceptance:`)(?=[\s\S]*brief)(?=[\s\S]*ask was met)/i],
    ['habits-done-gate', 'C2', '5. **Report the edges.**', '## Signs the gate was skipped', /did not cause/i],
    ['habits-done-gate', 'C3', '## Signs the gate was skipped', null, /^(?=[\s\S]*'probably')(?=[\s\S]*'seems to')(?=[\s\S]*'looks correct')/i],
    ['habits-clarify', 'D1', '1. **List the readings.**', '2. **Ask one question at a time.**', /is not a reading/i],
    ['habits-clarify', 'D4', '1. **List the readings.**', '2. **Ask one question at a time.**', /cheaper path/i],
    ['habits-clarify', 'D3', '4. **Record the answers verbatim.**', '## What is never asked', /as a proposal/i],
    ['habits-plan-writing', 'E2', '## The task card', 'A documentation plan', /^(?=[\s\S]*up to five)(?=[\s\S]*non-ASCII)/i],
    ['habits-plan-writing', 'E5', '## The task card', 'A documentation plan', /the ask pins/i],
    ['habits-plan-writing', 'E6', '## The task card', 'A documentation plan', /^(?=[\s\S]*setup)(?=[\s\S]*folds? into the card)(?=[\s\S]*no harness)(?=[\s\S]*a spike)(?=[\s\S]*never a card of their own)/i],
    ['habits-plan-writing', 'E1', '## The task card', 'A documentation plan', /^(?=[\s\S]*producing card)(?=[\s\S]*consuming card)(?=[\s\S]*marked from task)/i],
    ['habits-plan-writing', 'E3', '## The task card', 'A documentation plan', /^(?=[\s\S]*self-check)(?=[\s\S]*TBD)(?=[\s\S]*every line decides something)(?=[\s\S]*no code body pasted in)/i],
    ['habits-execution-strategy', 'F1', '2. **Brief each seat completely**', '3. **Integrate one track', /^(?=[\s\S]*never pastes in a report from earlier seats)(?=[\s\S]*as a file path)/i],
    ['habits-execution-strategy', 'F5', '2. **Brief each seat completely**', '3. **Integrate one track', /^(?=[\s\S]*what not to flag inside its own scope)(?=[\s\S]*is scope, not a waiver)/i],
    ['habits-execution-strategy', 'F4', '## How it runs - decide before the mode', '## Model - what each part runs on', /share a cause[^.]*root-cause habit/i],
    ['habits-execution-strategy', 'F3', '## Model - what each part runs on', '## The verdict', /^(?=[\s\S]*same brief)(?=[\s\S]*contract change goes to the user)/i],
    ['habits-evaluate-proposal', 'G1', '## The review', '- Lead with the strongest objection', /this codebase/i],
    ['habits-evaluate-proposal', 'G2', '## The review', null, /^(?=[\s\S]*callers)(?=[\s\S]*removal)/i],
    ['habits-commit-checkpoint', 'H1', 'never the pre-merge tip', '1. Name what is going out', /^(?=[\s\S]*merged tree)(?=[\s\S]*detached scratch worktree)(?=[\s\S]*merge --no-ff --no-commit)(?=[\s\S]*removed after)(?=[\s\S]*target branch is not touched)/i],
];

test('region: slices between markers and throws on a missing marker', () =>
{
    assert.strictEqual(region('a X b Y c', 'X', 'Y'), 'X b ');
    assert.strictEqual(region('a X b', 'X', null), 'X b');
    assert.throws(() => region('a', 'X', null), /marker not found: X/);
});

for (const [skill, gap, from, to, pattern] of RULES)
    test(`${skill} ${gap}: ${pattern.source.slice(0, 60)}`, () => assert.match(region(body(skill), from, to), pattern));

test('habits-plan-writing E6 keeps the config-only card', () =>
{
    const text = body('habits-plan-writing');
    assert.ok(text.includes('`test: none - config only`'));
    assert.ok(text.includes('`test: covered by task 2`'));
});
