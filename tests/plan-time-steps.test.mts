// stack/hooks/plan-time-steps.mts - the pure adapter between a superpowers plan, the kit's plan file and the Status the Time section reads.
import test from 'node:test';
import assert from 'node:assert';
import { applyFlags, checkPlanFile, createPlan, parseCall, slugOf, statusOf, stepsFromHeadings, titleOf, waitedIds } from '../stack/hooks/plan-time-steps.mts';
import type { PlanFile } from '../stack/hooks/plan-time-types.mts';

const AT = '2026-12-12T14:22:00Z';
const LATER = '2026-12-12T14:40:00Z';

const DOC = ['# Csv export Implementation Plan', '', '**Goal:** export rows.', '', '---', '', '### Task 1: Export projection', '', '- [ ] **Step 1: write**', '',
    '### Task 2: Streamed endpoint', '', '```md', '### Task 9: inside a fence', '```', '', '### Task 3 - dash form is no card', '', '### Task 03: leading zero', '',
    '### Task 3: Docs page', ''].join('\n');

function plan(change?: (p: PlanFile) => void): PlanFile
{
    const p: PlanFile = { version: 1, slug: 'csv', title: 'Csv export', updatedAt: AT, changes: [{ at: AT, kind: 'created', source: 'claude' }], steps: [
        { id: 'T1', title: 'Export projection', status: 'pending', estimateMin: 25 },
        { id: 'T2', title: 'Streamed endpoint', status: 'pending', estimateMin: 30 },
        { id: 'T3', title: 'Docs page', status: 'pending', estimateMin: 10 },
    ] };
    change?.(p);
    return p;
}
const applied = (p: PlanFile, flags: Parameters<typeof applyFlags>[1], at = AT): PlanFile =>
{
    const r = applyFlags(p, flags, at);
    assert.ok('plan' in r, 'refused' in r ? r.refused : '');
    return r.plan;
};
const refused = (p: PlanFile, flags: Parameters<typeof applyFlags>[1]): string =>
{
    const r = applyFlags(p, flags, AT);
    assert.ok('refused' in r, 'a refusal');
    return r.refused;
};

test('stepsFromHeadings: the ### Task <n>: headings outside fences, in order, ids T<n>', () =>
    assert.deepStrictEqual(stepsFromHeadings(DOC), [{ id: 'T1', title: 'Export projection' }, { id: 'T2', title: 'Streamed endpoint' }, { id: 'T3', title: 'Docs page' }]));

test('stepsFromHeadings: a plan with no such heading gives none', () => assert.deepStrictEqual(stepsFromHeadings('# Plan\n\n### Task 1 - x\n'), []));

test('titleOf and slugOf: the first # title outside a fence else the slug; the slug drops a leading date and the extension', () =>
{
    assert.strictEqual(titleOf(DOC, 'csv'), 'Csv export Implementation Plan');
    assert.strictEqual(titleOf('```\n# not a title\n```\n', 'csv'), 'csv');
    assert.strictEqual(slugOf('2026-12-12-token-refresh.md'), 'token-refresh');
    assert.strictEqual(slugOf('token-refresh.md'), 'token-refresh');
    assert.strictEqual(slugOf('2026-12-12.md'), '2026-12-12');
});

test('createPlan: the kit format, every step pending, the estimates as given, changes start with created', () =>
{
    const r = createPlan(DOC, 'csv', new Map([['T1', 25], ['T2', 30], ['T3', 0]]), AT);
    assert.ok('plan' in r);
    assert.deepStrictEqual(r.plan, { version: 1, slug: 'csv', title: 'Csv export Implementation Plan', updatedAt: AT, steps: [
        { id: 'T1', title: 'Export projection', status: 'pending', estimateMin: 25 },
        { id: 'T2', title: 'Streamed endpoint', status: 'pending', estimateMin: 30 },
        { id: 'T3', title: 'Docs page', status: 'pending', estimateMin: 0 },
    ], changes: [{ at: AT, kind: 'created', source: 'claude' }] });
});

test('createPlan: refuses a plan with no task heading, a task with no estimate (naming each) and an estimate for an unknown task', () =>
{
    assert.deepStrictEqual(createPlan('# Plan\n', 'p', new Map(), AT), { refused: 'no `### Task <n>:` heading in the plan' });
    const missing = createPlan(DOC, 'csv', new Map([['T2', 30]]), AT);
    assert.ok('refused' in missing);
    assert.match(missing.refused, /T1, T3/);
    assert.match(missing.refused, /--estimate T<n>=<min>/);
    const unknown = createPlan(DOC, 'csv', new Map([['T1', 1], ['T2', 1], ['T3', 1], ['T7', 1]]), AT);
    assert.ok('refused' in unknown);
    assert.match(unknown.refused, /T7/);
    const twice = createPlan('### Task 1: A\n### Task 1: B\n', 'p', new Map([['T1', 1]]), AT);
    assert.ok('refused' in twice);
    assert.match(twice.refused, /T1/);
});

test('parseCall: the plan path, every flag in the order given, --now apart', () =>
{
    const r = parseCall(['docs/superpowers/plans/a.md', '--estimate', 'T1=15', '--start', 'T1', '--done', 'T1', '--skip', 'T2', '--add', 'Docs=10', '--waited', 'T1', '--now', AT]);
    assert.deepStrictEqual(r, { call: { plan: 'docs/superpowers/plans/a.md', now: AT, flags: [
        { kind: 'estimate', id: 'T1', min: 15 }, { kind: 'start', id: 'T1' }, { kind: 'done', id: 'T1' }, { kind: 'skip', id: 'T2' },
        { kind: 'add', title: 'Docs', min: 10 }, { kind: 'waited', id: 'T1' },
    ] } });
    assert.deepStrictEqual(parseCall(['a.md']), { call: { plan: 'a.md', now: null, flags: [] } });
    const add = parseCall(['a.md', '--add', 'Fix a=b in x=10']);
    assert.deepStrictEqual(add, { call: { plan: 'a.md', now: null, flags: [{ kind: 'add', title: 'Fix a=b in x', min: 10 }] } });
});

test('parseCall: a value joined with = reads like the next word', () =>
{
    assert.deepStrictEqual(parseCall(['a.md', '--estimate=T1=15', '--start=T1', '--add=Fix a=b=10']), parseCall(['a.md', '--estimate', 'T1=15', '--start', 'T1', '--add', 'Fix a=b=10']));
    for (const [arg, word] of [['--start=', /--start needs a value/], ['--start=1', /T<n>/], ['--nope=1', /unknown flag --nope=1/]] as const)
    {
        const r = parseCall(['a.md', arg]);
        assert.ok('refused' in r, arg);
        assert.match(r.refused, word);
    }
});

test('parseCall: refuses no plan, two plans, an unknown flag, a missing value, a bad id, a bad estimate and a control character', () =>
{
    const bad = (argv: string[], word: RegExp): void =>
    {
        const r = parseCall(argv);
        assert.ok('refused' in r, argv.join(' '));
        assert.match(r.refused, word);
    };
    bad([], /plan/);
    bad(['a.md', 'b.md'], /one plan/);
    bad(['a.md', '--nope'], /unknown flag --nope/);
    bad(['a.md', '--start'], /--start needs a value/);
    bad(['a.md', '--start', '--done'], /--start needs a value/);
    bad(['a.md', '--start', '1'], /T<n>/);
    bad(['a.md', '--estimate', 'T1'], /T<n>=<minutes>/);
    bad(['a.md', '--estimate', 'T1=-1'], /0 to 100000/);
    bad(['a.md', '--estimate', 'T1=100001'], /0 to 100000/);
    bad(['a.md', '--estimate', 'T1=1.5'], /T<n>=<minutes>/);
    bad(['a.md', '--add', 'Docs'], /'<title>=<minutes>'/);
    bad(['a.md', '--add', '=10'], /'<title>=<minutes>'/);
    bad(['a.md', '--add', 'Do\u0007cs=10'], /control character/);
    bad(['a.md', '--now', 'not a time'], /--now/);
});

test('applyFlags: start, done and skip move a step by the clock; each is refused where it does not fit', () =>
{
    const started = applied(plan(), [{ kind: 'start', id: 'T1' }]);
    assert.deepStrictEqual(started.steps[0], { id: 'T1', title: 'Export projection', status: 'in_progress', estimateMin: 25, startedAt: AT });
    assert.strictEqual(started.updatedAt, AT);
    const done = applied(started, [{ kind: 'done', id: 'T1' }, { kind: 'start', id: 'T2' }], LATER);
    assert.deepStrictEqual(done.steps[0], { id: 'T1', title: 'Export projection', status: 'done', estimateMin: 25, startedAt: AT, doneAt: LATER });
    assert.deepStrictEqual(done.steps[1], { id: 'T2', title: 'Streamed endpoint', status: 'in_progress', estimateMin: 30, startedAt: LATER });
    const skipped = applied(done, [{ kind: 'skip', id: 'T3' }, { kind: 'skip', id: 'T2' }]);
    assert.strictEqual(skipped.steps[2]?.status, 'skipped');
    assert.strictEqual(skipped.steps[2]?.startedAt, undefined);
    assert.strictEqual(skipped.steps[1]?.status, 'skipped');
    assert.match(refused(plan(), [{ kind: 'done', id: 'T1' }]), /T1 is pending/);
    assert.match(refused(started, [{ kind: 'start', id: 'T1' }]), /T1 is in_progress/);
    assert.match(refused(done, [{ kind: 'skip', id: 'T1' }]), /T1 is done/);
    assert.match(refused(plan(), [{ kind: 'start', id: 'T9' }]), /unknown step T9/);
});

test('applyFlags: flags apply in the order given, so --start then --done of one step fits; the input is not changed', () =>
{
    const before = plan();
    const snapshot = structuredClone(before);
    const out = applied(before, [{ kind: 'start', id: 'T1' }, { kind: 'done', id: 'T1' }]);
    assert.strictEqual(out.steps[0]?.status, 'done');
    assert.deepStrictEqual(before, snapshot);
});

test('applyFlags: --estimate fits a pending step only; --add appends T<last + 1> pending, past a skipped one', () =>
{
    const re = applied(plan(), [{ kind: 'estimate', id: 'T3', min: 5 }]);
    assert.strictEqual(re.steps[2]?.estimateMin, 5);
    const started = applied(plan(), [{ kind: 'start', id: 'T1' }]);
    assert.match(refused(started, [{ kind: 'estimate', id: 'T1', min: 5 }]), /T1 is in_progress/);
    const added = applied(plan((p) => { const last = p.steps[2]; if (last) last.status = 'skipped'; }), [{ kind: 'add', title: 'Docs', min: 10 }, { kind: 'add', title: 'More', min: 0 }]);
    assert.deepStrictEqual(added.steps.slice(3), [{ id: 'T4', title: 'Docs', status: 'pending', estimateMin: 10 }, { id: 'T5', title: 'More', status: 'pending', estimateMin: 0 }]);
});

test('applyFlags: --waited fits a started or done step only and changes no step', () =>
{
    const started = applied(plan(), [{ kind: 'start', id: 'T1' }]);
    assert.deepStrictEqual(applied(started, [{ kind: 'waited', id: 'T1' }]), started);
    assert.match(refused(plan(), [{ kind: 'waited', id: 'T1' }]), /T1 is pending/);
});

test('statusOf: every status key, pending as todo, skipped as dropped, the waited ids marked', () =>
{
    const p = applied(plan(), [{ kind: 'start', id: 'T1' }, { kind: 'done', id: 'T1' }, { kind: 'start', id: 'T2' }, { kind: 'skip', id: 'T3' }], LATER);
    const status = statusOf(p, new Set(['T1']), LATER);
    assert.strictEqual(status.schema, 1);
    assert.strictEqual(status.title, 'Csv export');
    assert.deepStrictEqual(status.tasks.map((t) => [t.id, t.title, t.status, t.estimateMin, t.startedAt, t.doneAt, t.waited]), [
        ['T1', 'Export projection', 'done', 25, LATER, LATER, true],
        ['T2', 'Streamed endpoint', 'in_progress', 30, LATER, null, false],
    ]);
    assert.deepStrictEqual(status.dropped, [{ id: 'T3', title: 'Docs page', at: LATER, why: null }]);
    for (const key of ['result', 'needs', 'why', 'card', 'by']) assert.strictEqual(status.tasks[0]?.[key], null, key);
    const todo = statusOf(plan(), new Set(), AT);
    assert.deepStrictEqual(todo.tasks.map((t) => t.status), ['todo', 'todo', 'todo']);
});

test('waitedIds: the ids whose row in the section carries (waited); a row elsewhere or in a fence counts for none', () =>
{
    const section = ['## Time', '', '| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |', '|---|---|---|---|---|',
        '| T1 A \\| B | 25m | 20m (waited) | - | done |', '| T2 Streamed | 30m | 9m | ≈10m | in progress |', '| T3 Docs | 10m | - | - | skipped |',
        '| Total | 1h | 29m | ≈10m | 1/2 done |', '', 'Ratio uncalibrated.', '', '---'];
    const other = ['', '| T2 Streamed | 30m | 9m (waited) | - | done |'];
    assert.deepStrictEqual([...waitedIds(section.join('\n'))], ['T1']);
    assert.deepStrictEqual([...waitedIds([...section, ...other].join('\n'))], ['T1']);
    assert.deepStrictEqual([...waitedIds(['```', ...section, '```'].join('\n'))], []);
    assert.deepStrictEqual([...waitedIds('# no section\n')], []);
});

test('checkPlanFile: a plan file with a steps array passes; garbage, no steps, a bad status and a repeated id are named', () =>
{
    assert.deepStrictEqual(checkPlanFile(plan()), { plan: plan() });
    const why = (value: unknown): string => { const r = checkPlanFile(value); assert.ok('why' in r); return r.why; };
    assert.match(why(null), /not an object/);
    assert.match(why({ version: 1 }), /no steps array/);
    assert.match(why({ steps: [{ id: 'T1', title: 'a', status: 'odd', estimateMin: 1 }] }), /status/);
    assert.match(why({ steps: [{ id: 'T1', title: 'a', status: 'pending', estimateMin: 'x' }] }), /estimateMin/);
    assert.match(why({ steps: [{ id: 'T1', title: 'a', status: 'pending', estimateMin: 1 }, { id: 'T1', title: 'b', status: 'pending', estimateMin: 1 }] }), /T1 twice/);
});

test('the status hook rows leave the plan-time engine out, as they leave plan-status out: neither is wired to an event', async () =>
{
    const { HOOK_EXCLUDE } = await import('../scripts/install/selection-constants.mts');
    assert.ok(HOOK_EXCLUDE.test('plan-status'));
    assert.ok(HOOK_EXCLUDE.test('plan-time'), 'plan-time.js is an engine a skill runs, not a hook row');
});
