// stack/hooks/plan-status-time.mts - the pure builder of the `## Time` section of a plan document.
import test from 'node:test';
import assert from 'node:assert';
import { emptyStatus } from '../stack/hooks/plan-status-command.mts';
import { newTask } from '../stack/hooks/plan-status-plan.mts';
import type { Status, Task } from '../stack/hooks/plan-status-model.mts';
import {
    changeLines, estimateTotal, formatMinutes, notWritten, ratioText, sectionChanges, sectionStamp, spliceSection, timeSection,
} from '../stack/hooks/plan-status-time.mts';

const AT = '2026-12-12T14:22Z';

// The spec's table: two done tasks, one in progress, one pending and one dropped.
function example(change?: (status: Status) => void): Status
{
    const status = emptyStatus('plan-a', '2026-12-12T13:00Z');
    const rows: Array<[string, string, number, Task['status'], string | null, string | null]> = [
        ['1', 'Add refresh endpoint', 15, 'done', '2026-12-12T13:00Z', '2026-12-12T13:20Z'],
        ['2', 'Rotate tokens', 20, 'done', '2026-12-12T13:20Z', '2026-12-12T13:45Z'],
        ['3', 'Update interceptor', 15, 'in_progress', '2026-12-12T14:13Z', null],
        ['4', 'E2E tests', 10, 'todo', null, null],
    ];
    status.tasks = rows.map(([id, title, est, state, startedAt, doneAt]) => ({ ...newTask(id, title, est), status: state, startedAt, doneAt }));
    status.dropped = [{ id: '5', title: 'Old export', at: '2026-12-12T14:05Z', why: null }];
    status.retiredIds = ['5'];
    change?.(status);
    return status;
}
const task = (status: Status, id: string): Task =>
{
    const found = status.tasks.find((t) => t.id === id);
    assert.ok(found, `task ${id} exists`);
    return found;
};
const CHANGE_5 = '- 2026-12-12 14:05 task 5 dropped: total 1h 15m → 1h';
const SPEC = ['## Time', '',
    '| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |', '|---|---|---|---|---|',
    '| 1 Add refresh endpoint | 15m | 20m | - | done |', '| 2 Rotate tokens | 20m | 25m | - | done |',
    '| 3 Update interceptor | 15m | 9m | ≈10m | in progress |', '| 4 E2E tests | 10m | - | ≈13m | pending |',
    '| 5 Old export | - | - | - | skipped |', '| Total | 1h | 54m | ≈23m | 2/4 done |', '',
    'Ratio ×1.3 from 2 done steps. Spent and Left are wall clock; the alfred-mods Plan tab shows working time. Updated 2026-12-12 14:22.', '',
    CHANGE_5, '', '---'];
const row = (lines: string[], id: string): string | undefined => lines.find((l) => l.startsWith(`| ${id} `));
const NO_ESTIMATES = 'Ratio uncalibrated - the plan carries no estimates. Spent and Left are wall clock; the alfred-mods Plan tab shows working time. Updated 2026-12-12 14:22.';
const UNCALIBRATED = 'Ratio uncalibrated - estimates as written. Spent and Left are wall clock; the alfred-mods Plan tab shows working time. Updated 2026-12-12 14:22.';

test('timeSection: the spec example, line for line', () =>
    assert.deepStrictEqual(timeSection(example(), AT, [CHANGE_5]), SPEC));

test('timeSection: a waited done task leaves the ratio - one counted task is uncalibrated', () =>
{
    const lines = timeSection(example((s) => { task(s, '2').waited = true; }), AT, []);
    assert.strictEqual(row(lines, '2'), '| 2 Rotate tokens | 20m | 25m (waited) | - | done |');
    assert.strictEqual(row(lines, '3'), '| 3 Update interceptor | 15m | 9m | ≈6m | in progress |');
    assert.strictEqual(row(lines, '4'), '| 4 E2E tests | 10m | - | ≈10m | pending |');
    assert.ok(lines.includes('| Total | 1h | 54m | ≈16m | 2/4 done |'));
    assert.ok(lines.includes(UNCALIBRATED));
});

test('timeSection: the ratio at 1 done task is uncalibrated, at 2 it is live', () =>
{
    const one = timeSection(example((s) => { task(s, '2').status = 'in_progress'; task(s, '2').doneAt = null; }), AT, []);
    assert.ok(one.includes(UNCALIBRATED));
    assert.ok(timeSection(example(), AT, []).some((l) => l.startsWith('Ratio ×1.3 from 2 done steps. ')));
});

test('timeSection: an estimate sum of 0 over the done tasks keeps the ratio at 1', () =>
{
    const lines = timeSection(example((s) => { task(s, '1').estimateMin = 0; task(s, '2').estimateMin = 0; }), AT, []);
    assert.ok(lines.includes(UNCALIBRATED));
    assert.strictEqual(row(lines, '1'), '| 1 Add refresh endpoint | <1m | 20m | - | done |');
    assert.strictEqual(row(lines, '4'), '| 4 E2E tests | 10m | - | ≈10m | pending |');
});

test('timeSection: a blocked task with a start shows Spent and Left -; with no start it counts as pending', () =>
{
    const started = timeSection(example((s) => { task(s, '3').status = 'blocked'; }), AT, []);
    assert.strictEqual(row(started, '3'), '| 3 Update interceptor | 15m | 9m | - | blocked |');
    const unstarted = timeSection(example((s) => { task(s, '4').status = 'blocked'; }), AT, []);
    assert.strictEqual(row(unstarted, '4'), '| 4 E2E tests | 10m | - | ≈13m | blocked |');
});

test('timeSection: past the forecast Left is over by, with no ≈, and adds 0 to the Total', () =>
{
    const lines = timeSection(example((s) => { task(s, '3').startedAt = '2026-12-12T13:45Z'; }), AT, []);
    assert.strictEqual(row(lines, '3'), '| 3 Update interceptor | 15m | 37m | over by 18m | in progress |');
    assert.ok(lines.includes('| Total | 1h | 1h 22m | ≈13m | 2/4 done |'));
});

test('timeSection: a failed task shows Spent and Left -, and its estimate stays in the Total', () =>
{
    const lines = timeSection(example((s) => { task(s, '3').status = 'failed'; }), AT, []);
    assert.strictEqual(row(lines, '3'), '| 3 Update interceptor | 15m | - | - | failed |');
    assert.ok(lines.includes('| Total | 1h | 45m | ≈13m | 2/4 done |'));
});

test('timeSection: a plan with no estimates shows - for every Estimate and Left, and still shows Spent', () =>
{
    const lines = timeSection(example((s) => { for (const t of s.tasks) t.estimateMin = null; }), AT, []);
    assert.strictEqual(row(lines, '3'), '| 3 Update interceptor | - | 9m | - | in progress |');
    assert.strictEqual(row(lines, '4'), '| 4 E2E tests | - | - | - | pending |');
    assert.ok(lines.includes('| Total | - | 54m | - | 2/4 done |'));
    assert.ok(lines.includes(NO_ESTIMATES));
});

test('timeSection: a | in a title is written as \\|', () =>
{
    const lines = timeSection(example((s) => { task(s, '1').title = 'A|B'; }), AT, []);
    assert.strictEqual(row(lines, '1'), '| 1 A\\|B | 15m | 20m | - | done |');
});

test('timeSection: a title with a line break or a control character stays one table row', () =>
{
    const lines = timeSection(example((s) => { task(s, '1').title = 'A\nB\u0007C'; }), AT, []);
    assert.strictEqual(row(lines, '1'), '| 1 A BC | 15m | 20m | - | done |');
});

test('timeSection: a write time before startedAt gives <1m, never a negative figure', () =>
{
    const lines = timeSection(example((s) => { task(s, '3').startedAt = '2026-12-12T14:30Z'; }), AT, []);
    assert.strictEqual(row(lines, '3'), '| 3 Update interceptor | 15m | <1m | ≈19m | in progress |');
});

test('timeSection: no change lines leaves no change block', () =>
{
    const lines = timeSection(example(), AT, []);
    assert.deepStrictEqual(lines.slice(-3), [SPEC[11], '', '---']);
});

test('formatMinutes and ratioText: the spec forms', () =>
{
    assert.deepStrictEqual([0.4, 45, 65, 60, 59.6, 119.5].map(formatMinutes), ['<1m', '45m', '1h 5m', '1h', '1h', '2h']);
    assert.deepStrictEqual([45 / 35, 0.123, 0.04].map(ratioText), ['1.3', '0.1', '0.04']);
});

test('sectionStamp and estimateTotal: the stamp drops T and Z; a total is null with no estimate', () =>
{
    assert.strictEqual(sectionStamp(AT), '2026-12-12 14:22');
    assert.strictEqual(estimateTotal(example().tasks), 60);
    assert.strictEqual(estimateTotal(example((s) => { task(s, '1').estimateMin = null; }).tasks), 45);
    assert.strictEqual(estimateTotal(example((s) => { for (const t of s.tasks) t.estimateMin = null; }).tasks), null);
});

test('changeLines: a drop, an add and a pending re-estimate, each with the call totals; a started task and no change add none', () =>
{
    const five = (): Status => example((s) => { s.dropped = []; s.retiredIds = []; s.tasks.push(newTask('5', 'Old export', 15)); });
    assert.deepStrictEqual(changeLines(null, example(), AT), []);
    assert.deepStrictEqual(changeLines(five(), example(), '2026-12-12T14:05Z'), [CHANGE_5]);
    assert.deepStrictEqual(changeLines(example(), example((s) => { s.tasks.push(newTask('6', 'Docs', 10)); }), AT),
        ['- 2026-12-12 14:22 task 6 added: total 1h → 1h 10m']);
    assert.deepStrictEqual(changeLines(example(), example((s) => { task(s, '4').estimateMin = 20; }), AT),
        ['- 2026-12-12 14:22 task 4 re-estimated from 10m to 20m: total 1h → 1h 10m']);
    assert.deepStrictEqual(changeLines(example(), example((s) => { task(s, '3').estimateMin = 25; }), AT), []);
    assert.deepStrictEqual(changeLines(example(), example(), AT), []);
});

test('changeLines: one call with several changes writes drops first, then additions and re-estimates in tasks order', () =>
{
    const before = example((s) => { s.dropped = []; s.tasks.push(newTask('5', 'Old export', 15)); });
    const after = example((s) => { task(s, '4').estimateMin = 20; s.tasks.push(newTask('6', 'Docs', 10)); });
    assert.deepStrictEqual(changeLines(before, after, AT), [
        '- 2026-12-12 14:22 task 5 dropped: total 1h 15m → 1h 20m',
        '- 2026-12-12 14:22 task 4 re-estimated from 10m to 20m: total 1h 15m → 1h 20m',
        '- 2026-12-12 14:22 task 6 added: total 1h 15m → 1h 20m',
    ]);
});

const TASKS_DOC = ['# Plan A', '', 'Intro text.', '', '## Tasks', '', '### Task 1 - First', '', 'Body.', ''];
const joinLines = (lines: string[], eol = '\n'): string => lines.join(eol);

test('spliceSection: inserts before ## Tasks with a blank line on each side; else before the first card; else at the end', () =>
{
    const toTasks = spliceSection(joinLines(TASKS_DOC), SPEC);
    assert.deepStrictEqual(toTasks, { ok: true, text: joinLines(['# Plan A', '', 'Intro text.', '', ...SPEC, '', '## Tasks', '', '### Task 1 - First', '', 'Body.', '']) });
    const noBlank = spliceSection(joinLines(['# Plan A', 'Intro.', '## Tasks', 'x']), SPEC);
    assert.deepStrictEqual(noBlank, { ok: true, text: joinLines(['# Plan A', 'Intro.', '', ...SPEC, '', '## Tasks', 'x']) });
    const toCard = spliceSection(joinLines(['# Plan A', '', 'Intro.', '', '### Task 1 - First', 'Body.']), SPEC);
    assert.deepStrictEqual(toCard, { ok: true, text: joinLines(['# Plan A', '', 'Intro.', '', ...SPEC, '', '### Task 1 - First', 'Body.']) });
    const atEnd = spliceSection(joinLines(['# Plan A', '', 'Intro.', '']), SPEC);
    assert.deepStrictEqual(atEnd, { ok: true, text: joinLines(['# Plan A', '', 'Intro.', '', ...SPEC, '']) });
    const atEndNoNewline = spliceSection(joinLines(['# Plan A', 'Intro.']), SPEC);
    assert.deepStrictEqual(atEndNoNewline, { ok: true, text: joinLines(['# Plan A', 'Intro.', '', ...SPEC]) });
});

test('spliceSection: a first write goes before the first line firstBefore matches outside fences, ahead of ## Tasks; none matching keeps the old place', () =>
{
    const card = /^### Task ([1-9]\d*): (.+)$/;
    const doc = joinLines(['# Plan A', '', '**Goal:** x.', '', '---', '', '```md', '### Task 7: in a fence', '```', '', '### Task 1: First', '', 'Body.', '', '### Task 2: Second', '']);
    assert.deepStrictEqual(spliceSection(doc, SPEC, card),
        { ok: true, text: joinLines(['# Plan A', '', '**Goal:** x.', '', '---', '', '```md', '### Task 7: in a fence', '```', '', ...SPEC, '', '### Task 1: First', '', 'Body.', '', '### Task 2: Second', '']) });
    const before = joinLines(['# Plan A', '', '## Tasks', '', '### Task 1 - First', '']);
    assert.deepStrictEqual(spliceSection(before, SPEC, card), spliceSection(before, SPEC));
    const both = joinLines(['# Plan A', '', 'Intro.', '', '### Task 1: First', '', '## Tasks', '']);
    assert.deepStrictEqual(spliceSection(both, SPEC, card), { ok: true, text: joinLines(['# Plan A', '', 'Intro.', '', ...SPEC, '', '### Task 1: First', '', '## Tasks', '']) });
    assert.deepStrictEqual(spliceSection(doc, SPEC), spliceSection(doc, SPEC, undefined));
});

test('spliceSection: a refresh replaces only the span from ## Time to its own ---', () =>
{
    const old = ['## Time', '', '| old |', '', '---'];
    const doc = joinLines(['# Plan A', '', ...old, '', '## Tasks', '', '### Task 1 - First', '']);
    assert.deepStrictEqual(spliceSection(doc, SPEC),
        { ok: true, text: joinLines(['# Plan A', '', ...SPEC, '', '## Tasks', '', '### Task 1 - First', '']) });
    const again = spliceSection(doc, SPEC);
    assert.ok(again.ok);
    assert.deepStrictEqual(spliceSection(again.text, SPEC), again);
});

test("spliceSection: the user's lines around the section are kept byte for byte", () =>
{
    const before = ['# Plan A', '', 'Prose before tasks.  ', '', '---', '', '## Tasks', ''];
    const after = ['### Task 1 - First', 'Body.', '', '---', '', 'Note   with  spaces.', '### Task 2 - Second', 'More.', '', 'Text after the last card.  ', ''];
    const old = ['## Time', '', 'stale', '', '---'];
    const doc = joinLines([...before.slice(0, 6), ...old, '', ...before.slice(6), ...after]);
    const result = spliceSection(doc, SPEC);
    assert.ok(result.ok);
    const head = doc.slice(0, doc.indexOf('## Time'));
    const tail = doc.slice(doc.indexOf('---', doc.indexOf('## Time')) + 3);
    assert.ok(result.text.startsWith(head));
    assert.ok(result.text.endsWith(tail));
    assert.strictEqual(result.text, head + joinLines(SPEC) + tail);
    // the same holds for a first write: the text around the new section is the original's
    const first = spliceSection(joinLines([...before, ...after]), SPEC);
    assert.ok(first.ok);
    assert.strictEqual(first.text.replace(joinLines(SPEC) + '\n\n', ''), joinLines([...before, ...after]));
});

test('spliceSection: CRLF stays CRLF', () =>
{
    const result = spliceSection(joinLines(TASKS_DOC, '\r\n'), SPEC);
    assert.ok(result.ok);
    assert.ok(!/(?<!\r)\n/.test(result.text), 'every line end is CRLF');
    assert.ok(result.text.includes('## Time\r\n\r\n| Step'));
});

test('spliceSection: a ## Time inside a fence is no section - a new one goes before ## Tasks, the fence unchanged', () =>
{
    const fence = ['```md', '## Time', 'no rule here', '---', '```'];
    const doc = joinLines(['# Plan A', '', ...fence, '', '## Tasks', '']);
    assert.deepStrictEqual(spliceSection(doc, SPEC), { ok: true, text: joinLines(['# Plan A', '', ...fence, '', ...SPEC, '', '## Tasks', '']) });
});

const TWO = joinLines(['# Plan A', '', '## Time', '', 'x', '', '---', '', '## Time', '', 'y', '', '---', '']);
const NO_RULE_THEN_LATER_RULE = joinLines(['# Plan A', '', '## Time', '', 'x', '', '## Tasks', '', '### Task 1 - First', '', '---', '']);

test('spliceSection: two sections are refused', () => assert.deepStrictEqual(spliceSection(TWO, SPEC), { ok: false, why: 'two Time sections' }));

test('spliceSection: a section with no --- before the next heading is refused, though a --- comes later', () =>
{
    assert.deepStrictEqual(spliceSection(NO_RULE_THEN_LATER_RULE, SPEC), { ok: false, why: 'the Time section has no closing ---' });
    assert.deepStrictEqual(spliceSection(joinLines(['# Plan A', '', '## Time', '', 'x']), SPEC), { ok: false, why: 'the Time section has no closing ---' });
});

test('spliceSection: a BOM and a missing final newline stay as they were', () =>
{
    const bom = '\uFEFF' + joinLines(['# Plan A', '', '## Tasks', '', 'end']);
    const result = spliceSection(bom, SPEC);
    assert.ok(result.ok);
    assert.ok(result.text.startsWith('\uFEFF# Plan A\n'));
    assert.ok(result.text.endsWith('## Tasks\n\nend'));
    const bomFirst = spliceSection('\uFEFF## Tasks\nx', SPEC);
    assert.ok(bomFirst.ok);
    assert.ok(bomFirst.text.startsWith('\uFEFF## Time\n'));
    const open = spliceSection(joinLines(['# Plan A', '', '## Time', '', 'old', '', '---']), SPEC);
    assert.deepStrictEqual(open, { ok: true, text: joinLines(['# Plan A', '', ...SPEC]) });
});

test('sectionChanges: reads the change lines of the one section; none, a fenced one or a refused one give []', () =>
{
    const doc = spliceSection(joinLines(TASKS_DOC), [...SPEC.slice(0, 14), '- a bullet that is no change line', '- 2026-12-12 14:20 task 6 added: total 1h → 1h 10m', '', '---']);
    assert.ok(doc.ok);
    assert.deepStrictEqual(sectionChanges(doc.text), [CHANGE_5, '- 2026-12-12 14:20 task 6 added: total 1h → 1h 10m']);
    assert.deepStrictEqual(sectionChanges(joinLines(TASKS_DOC)), []);
    assert.deepStrictEqual(sectionChanges(joinLines(['```', ...SPEC, '```'])), []);
    assert.deepStrictEqual(sectionChanges(TWO + CHANGE_5), []);
    assert.deepStrictEqual(sectionChanges(NO_RULE_THEN_LATER_RULE), []);
    assert.deepStrictEqual(sectionChanges(joinLines(SPEC, '\r\n')), [CHANGE_5]);
});

test('notWritten: the !! line names the plan document and the reason', () =>
    assert.strictEqual(notWritten('plan-a', 'read-only'), '!! plan-a.md: read-only - Time section not written'));
