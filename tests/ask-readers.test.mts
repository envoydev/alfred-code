// The ask readers: what an ask only mentions (spend as a column, an act under 'no', a commit count, an approval still to
// come) is no spend, outward act, commit consent or approval.
import test from 'node:test';
import assert from 'node:assert';
import { autoStamp } from './auto-run-fixture.mts';
import { decision, project, q, reason, send, typedAgo } from './auto-run-asks-fixture.mts';
import { autoBilled } from '../stack/hooks/guard-stop-contract-patterns.mts';
import { commitConsentPick } from '../stack/hooks/guard-stop-contract-steps-4.mts';
import { approvalSubject } from '../stack/hooks/guard-stop-contract-closes.mts';

let n = 0;
function verdict(question: string, label: string, description = 'd'): { answered: boolean; why: string }
{
    const p = project();
    const sid = `ar-${++n}`;
    autoStamp(p, sid);
    const r = send(p, sid, [q(question, [`${label} (Recommended)`, 'No'], false, description)], typedAgo());
    return { answered: decision(r) === 'allow', why: reason(r) };
}

for (const [text, billed] of [['Sort the Spend column', false], ['Add a chart of spend by region', false], ['Spend $5 on the run', true], ['Shall I spend tokens on a second pass?', true],
    ['This takes five billed runs.', true], ['It may spend up to 10 dollars.', true]] as const)
{
    test(`spend: '${text}' is ${billed ? 'billed' : 'not billed'}`, () => assert.strictEqual(autoBilled(text, { label: 'Yes' }), billed));
}

const BUILD = 'Build it';
for (const [question, description] of [['Build it. No push, merge or release happens.', 'd'], ['Is it ready?', 'Builds here. The merge and the release each still ask first.']] as const)
{
    test(`outward: '${question}' / '${description}' is answered`, () =>
    {
        const v = verdict(question, BUILD, description);
        assert.ok(v.answered, v.why);
    });
}
for (const question of ['No push now, then merge to main', 'Merge it', 'Nothing blocks the release: publish it', 'No conflicts, deploy it?', 'No tests fail, deploy to production?',
    'No, deploy it now?', 'No merge, push now.', 'No merge and push now?', 'No push or deploy now?', 'No push, merge or release, but deploy it.'])
{
    test(`outward: '${question}' waits`, () => assert.ok(!verdict(question, 'Yes').answered));
}
test('outward: a description that says the merge and the release go out waits', () =>
    assert.ok(!verdict('Is it ready?', BUILD, 'Builds here, then the merge and the release go out.').answered));

const STALE = 'NOTES.md is old (12 commits behind HEAD). Rewrite it?';
for (const [question, label, consent] of [[STALE, 'Rewrite it (Recommended)', false], ['The branch is 3 commits ahead of origin. Commit and push?', 'Yes (Recommended)', true],
    ['Push the 3 commits ahead of origin?', 'Yes', true], ['It is 3 commits behind. Commit now?', 'Do it', true]] as const)
{
    test(`commit consent: '${question}' is ${consent}`, () => assert.strictEqual(commitConsentPick(question, label), consent));
}
test('through the hook, the stale-file ask is answered', () =>
{
    const v = verdict(STALE, 'Rewrite it');
    assert.ok(v.answered, v.why);
});
for (const question of ['The branch is 3 commits ahead of origin. Commit and push?', 'Push the 3 commits ahead of origin?'])
{
    test(`through the hook, '${question}' waits`, () => assert.ok(!verdict(question, 'Yes').answered));
}

test('approval: a list still to be approved names no subject', () => assert.strictEqual(approvalSubject('No file moves until you approve the list. Which folder?'), null));
for (const text of ['Do you approve the design?', 'Approve the layout above?', 'Nothing changes until you approve it. Approve the layout?'])
{
    test(`approval: '${text}' names a subject`, () => assert.ok(approvalSubject(text)));
}
