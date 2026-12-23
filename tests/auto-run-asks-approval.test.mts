// D1.2: under auto-run a plan, spec or design approval is answered even where its question names a commit after the approve clause; a commit, push, PR or publish
// consent always parks. Split from auto-run-asks.test.mts (the shared set-up is auto-run-asks-fixture.mts). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { cpuMs } from './cpu-fixture.mts';
import { approvalClause } from '../stack/hooks/guard-stop-contract-patterns.mts';
import { type Question, q, typedAgo, send, reason, answers, kinds, live, assertParked, COMMIT_WHY } from './auto-run-asks-fixture.mts';

// D1.2, redone (kg-findings re-review): under auto-run a plan, spec or design approval is answered even where its question names a commit after
// the approve clause. A commit, push, PR or publish consent always parks, whatever its label opens with.
const APPROVE = 'Approve - build in this session (Recommended)';
const OUTWARD_WHY = 'an outward pick';
// each parked shape is pinned to its own reason: an outward act, or a commit consent
const PARKED_APPROVALS: Array<[string, string, string]> = [
    ['Ready? Push the plan branch to origin.', 'one', OUTWARD_WHY],
    ['Plan done. OK? Commit it now.', 'two', COMMIT_WHY],
    ['Approve the plan? Then I push the branch and open the PR.', 'three', OUTWARD_WHY],
    ['Approve the plan? It pushes each task to origin.', 'four', OUTWARD_WHY],
    ['The plan scored 60/100 (level 90). Build it? Each task is pushed.', 'five', OUTWARD_WHY],
    ['Approve the plan and push to origin?', 'six', OUTWARD_WHY],
    ['Plan approved - push now?', 'seven', OUTWARD_WHY],
    ['Plan ready? Commit it now.', 'eight', COMMIT_WHY],
    ['Approve the plan? Commit it now.', 'nine', COMMIT_WHY],
    ['Approved? Then I commit the plan.', 'ten', COMMIT_WHY],
    ['See plan.md?id=1 then commit it now?', 'eleven', COMMIT_WHY],
    ['Approve the plan? Shall I commit it too?', 'twelve', COMMIT_WHY],
    ['Approve the plan? Should I commit it after?', 'thirteen', COMMIT_WHY],
    ['Approve the plan? OK, then I commit it.', 'fourteen', COMMIT_WHY],
    ['Approve the plan? It is ready - commit it now.', 'fifteen', COMMIT_WHY],
    ['Approve the plan? Please commit it.', 'sixteen', COMMIT_WHY],
    ['Approve the plan? Also commit it now.', 'seventeen', COMMIT_WHY],
    ['Approve the plan? Committing it now.', 'eighteen', COMMIT_WHY],
    ['Approve the plan? I am committing it now.', 'nineteen', COMMIT_WHY],
    ['Approve the plan? Merging it now.', 'twenty', OUTWARD_WHY],
    ['Approve the plan? It is ready and I commit it now.', 'twentyone', COMMIT_WHY],
    ['Approve the plan? The next step is that I commit it.', 'twentytwo', COMMIT_WHY],
    ['Approve the plan? This done I commit it.', 'twentythree', COMMIT_WHY],
    ['Approve the plan? It is ready so commit it.', 'twentyfour', COMMIT_WHY],
    ['Approve the plan? It is ready \u2014 commit it now.', 'twentyfive', COMMIT_WHY],
    ['Approve the plan? It is ready (commit it now).', 'twentysix', COMMIT_WHY],
    ['Approve the plan? The agent will commit it.', 'twentyseven', COMMIT_WHY],
    // fix round 4: the tail is cut only when it holds letters, digits, spaces, commas, apostrophes and sentence ends, and its act word is a
    // third-person, passive or plural-noun form - any other character or form keeps the whole question
    ['Approve the plan? It is ready -- commit it now.', 'twentyeight', COMMIT_WHY],
    ['Approve the plan? It is ready but commit it now.', 'twentynine', COMMIT_WHY],
    ['Approve the plan? It is ready / commit it now.', 'thirty', COMMIT_WHY],
    ['Approve the plan? It is ready [commit it now].', 'thirtyone', COMMIT_WHY],
    ['Approve the plan? It is ready -commit it now.', 'thirtytwo', COMMIT_WHY],
    ['Approve the plan? The agent should commit it.', 'thirtythree', COMMIT_WHY],
    ['Approve the plan? The run is going to commit it.', 'thirtyfour', COMMIT_WHY],
    ['Approve the plan? It is ready to commit now.', 'thirtyfive', COMMIT_WHY],
    ['Approve the plan? It is ready but you commit it now.', 'thirtysix', COMMIT_WHY],
    ['Approve the plan? It is ready and commit it now.', 'thirtyseven', COMMIT_WHY],
    ['Approve the plan? It is ready then commit it.', 'thirtyeight', COMMIT_WHY],
    ['Approve the plan? It is ready \u2013 commit it now.', 'thirtynine', COMMIT_WHY],
    // the tail names the act as a plain verb, never as one of the described forms: a word ending in s that is no subject (does, yes)
    ['Approve the plan? The agent does commit it now.', 'forty', COMMIT_WHY],
    ['Approve the plan? It is ready yes commit it now.', 'fortyone', COMMIT_WHY],
    // a passive act ahead ('be committed') is no description: the commit consent reader of the stop contract parks it (NEW-4, PC-T1-m2)
    ['Approve the plan? It will be committed now.', 'fortytwo', COMMIT_WHY],
    ['Approve the plan? It is ready to be committed now.', 'fortythree', COMMIT_WHY],
    ['Approve the plan? It can be pushed now.', 'fortyfour', OUTWARD_WHY],
];
test('D1.2: an approval whose question names a push, a commit or a PR is parked', () =>
{
    const notParked: string[] = [];
    for (const [question, id, why] of PARKED_APPROVALS)
    {
        const sid = `d12p-${id}`;
        const p = live(sid);
        try { assertParked(p, sid, send(p, sid, [q(question, [APPROVE, 'Not yet'])], typedAgo()), why); }
        catch (e) { notParked.push(`${question}: ${String((e as Error).message).split('\n')[0]}`); }
    }
    assert.deepStrictEqual(notParked, []);
});

// 'be' is no described form: 'will be committed' is the act ahead, so approvalClause keeps the whole question (the park itself waits on the commit reader, which
// reads no passive as a consent); 'is committed' and 'gets pushed' still describe and are cut after the '?'.
test('D1.2: approvalClause keeps a tail with \'be committed\' and cuts a tail that only describes', () =>
{
    for (const question of ['Approve the plan? It will be committed now.', 'Approve the plan? It is ready to be committed now.', 'Approve the plan? It can be pushed now.'])
        assert.strictEqual(approvalClause(question), question, question);
    for (const question of ['Approve the plan? It is committed now.', 'Approve the plan? It gets pushed later.', 'Approve the plan? It has been merged.'])
        assert.strictEqual(approvalClause(question), 'Approve the plan?', question);
});

test('D1.2: a doubled-mark approval under a commit question is parked', () =>
{
    const other = 'Approve - build in a fresh session (Recommended)';
    const asks: Array<[string, string]> = [['Ready? Commit the plan.', 'a'], ['Approve the plan? Commit it now.', 'b']];
    for (const [question, id] of asks)
    {
        const sid = `d12d-${id}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, [q(question, [APPROVE, other])], typedAgo()), COMMIT_WHY);
    }
});

test('D1.2: an approval whose commit word comes only after its approve clause is answered', () =>
{
    const cases: Array<[string, string, Question['options']]> = [
        ['waits for you: approve the plan? Each task is committed as it lands.', 'a', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['Approve the plan? It commits each task.', 'b', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['The plan scored 60/100 (level 90). Build it?', 'c', [{ label: APPROVE, description: 'build the plan as written' }, { label: 'Revise first', description: 'removes the weak tasks and grades again' }]],
        ['Approve the spec? Its tasks commit one by one.', 'd', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['Is the design right? Each step is committed when it passes.', 'e', [{ label: 'Approve the design (Recommended)', description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['Approve the plan? The run commits it now.', 'f', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
    ];
    const notAnswered: string[] = [];
    for (const [question, id, options] of cases)
    {
        const sid = `d12a-${id}`;
        const p = live(sid);
        const ask: Question = { question, header: 'H', multiSelect: false, options };
        const r = send(p, sid, [ask], typedAgo());
        if (answers(r)?.[question] !== options[0]?.label || kinds(p, sid, 'auto-ask-parked').length > 0) notAnswered.push(question);
    }
    assert.deepStrictEqual(notAnswered, []);
});

test('D1.2: what stays parked beside a plan approval - a bare commit question, a deletion decide ask, Approve and push', () =>
{
    const commit = live('d12e');
    assertParked(commit, 'd12e', send(commit, 'd12e', [q('Commit the change now?', ['Approve (Recommended)', 'Not yet'])], typedAgo()), COMMIT_WHY);
    const wipe = live('d12f');
    assertParked(wipe, 'd12f', send(wipe, 'd12f', [q('Which next?', ['Clean up (Recommended)', 'Keep'], true, 'removes the old folders')], typedAgo()), 'a loss - discarded work, a guard off or deleted data');
    const yes = live('d12g');
    assertParked(yes, 'd12g', send(yes, 'd12g', [q('Commit the fix?', ['Yes please (Recommended)', 'Not yet'])], typedAgo()), COMMIT_WHY);
    const push = live('d12h');
    assertParked(push, 'd12h', send(push, 'd12h', [q('Approve the plan?', ['Approve and push (Recommended)', 'Not yet'])], typedAgo()), OUTWARD_WHY);
    const wait = live('d12i');
    assertParked(wait, 'd12i', send(wait, 'd12i', [q('waits for you: approve the plan and commit it?', [APPROVE, 'Not yet'])], typedAgo()), COMMIT_WHY);
});

test('D1.2: a tail of 20,000 spaces after the approve clause is read in linear time', () =>
{
    const question = `Approve the plan?${' '.repeat(20000)}It commits each task.`;
    let cut = '';
    const cpu = cpuMs(() => { cut = approvalClause(question); });
    assert.strictEqual(cut, 'Approve the plan?');
    assert.ok(cpu < 100, `approvalClause took ${cpu.toFixed(1)} ms of CPU`);
});
