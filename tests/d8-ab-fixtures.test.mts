// The D8 billed A/B's fixture builder (the D8 A/B plan of 2026-11-03, its fixture tasks): every task.json
// is complete, a `from` task inherits, no fixture file is a test the repo runs, and `build` never lays `reference/`.
// Offline and spawn-free, so it passes on every CI OS; the real build and check are the plan's own free steps.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { layout, list, loadTask, walk } from '../scripts/d8-ab-fixtures/effects.mts';
import { ingestLog } from '../scripts/d8-ab-fixtures/ingest-log.mts';
import { acceptanceResult, checkText, failedCount, greenReference, passedCount, redBase, steps, triggerLine } from '../scripts/d8-ab-fixtures/outcome.mts';

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');
const PRICED = new Set((JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'model-prices.json'), 'utf8')) as { models: { id: string }[] }).models.map((m) => m.id));
const NO_ACCEPTANCE = new Set(['t4']);

test('every task.json loads and is complete', () =>
{
    assert.deepStrictEqual(list(), ['probe', 't1', 't2', 't3', 't4', 't7']);
    for (const id of list())
    {
        const t = loadTask(id);
        assert.strictEqual(t.id, id);
        assert.match(t.prompt, /^\/[a-z][a-z-]* \S/, `${id} prompt`);
        // auto-run is its own first call since the mode commands: the prompt is then sent with --resume, as `second` is
        assert.strictEqual(t.first, '/alfred-code:mode:auto-run on', `${id} first`);
        assert.doesNotMatch(`${t.prompt}\n${t.second || ''}`, /--mode-/, `${id} types no mode flag`);
        assert.ok(typeof t.suite === 'string' && t.suite.trim(), `${id} suite`);
        if (NO_ACCEPTANCE.has(id))
        {
            assert.strictEqual(t.acceptance, '', `${id} has no acceptance`);
            assert.deepStrictEqual(t.oracle, [], `${id} oracle`);
            assert.strictEqual(t.acceptanceCount, 0, `${id} acceptanceCount`);
        }
        else
        {
            assert.ok(t.acceptance.trim(), `${id} acceptance`);
            assert.ok(t.oracle.length > 0, `${id} oracle`);
            assert.ok(t.acceptanceCount >= 1, `${id} acceptanceCount`);
        }
        assert.ok(t.rows.length > 0 && t.rows.every((r) => Number.isInteger(r) && r >= 1 && r <= 16), `${id} rows`);
        assert.strictEqual(t.rubric.length, 5, `${id} rubric`);
        assert.ok(t.estimate > 0 && t.cap >= 2 * t.estimate, `${id} cap ${t.cap} vs estimate ${t.estimate}`);
        assert.ok(PRICED.has(t.model), `${id} model ${t.model} is priced`);
        assert.ok(['common/angular', 'common/dotnet', null].includes(t.base), `${id} base`);
        assert.ok(t.trigger && t.trigger.text && (t.trigger.files || t.trigger.grep), `${id} trigger`);
        const laid = new Set(layout(id).filter((e) => e.layer !== 'base').map((e) => e.rel));
        for (const o of t.oracle) assert.ok(laid.has(o), `${id} oracle ${o} is laid by files/`);
        for (const r of t.rows) assert.ok(['session', 'seat'].includes(t.expect.A[r] ?? '') && ['session', 'seat'].includes(t.expect.B[r] ?? ''), `${id} row ${r} expect`);
        assert.ok(Array.isArray(t.expect.notSeparatedIfSeat), `${id} notSeparatedIfSeat`);
    }
});

// Rows 1-3 are reached only on a `standard` or larger plan (D8 spec, 'Where the size line falls'); a `small` one
// designs, builds and verifies inline. The probe of 2026-11-04 asked for a change a model can make in two files, sized
// itself small, and never reached a row it was built to read. The request's own floor is the one size no run can go
// under, so every /task-solve task reading rows 1-3 floors at standard by task-solve's spec-check. t3 is left out: its
// rows come from a second /task-solve call whose request is the diagnosis, unknown until the run makes it - its calibration
// run reads that size (plan Task 9 Step 3).
test('a task that reads rows 1-3 floors at standard by its request alone', () =>
{
    const { classify } = require(path.join(ROOT, 'stack', 'skills', 'task-solve', 'scripts', 'spec-check.js')) as typeof import('../stack/skills/task-solve/scripts/spec-check.js');
    for (const id of list())
    {
        const t = loadTask(id);
        if (!t.prompt.startsWith('/task-solve ') || !t.rows.some((r) => r <= 3)) continue;
        const floor = classify(t.prompt.replace(/^\/\S+ /, '')).sizeFloor;
        assert.strictEqual(floor, 'standard', `${id} floors at ${floor}`);
    }
});

test('t7 inherits t1 and runs on Fable', () =>
{
    const t1 = loadTask('t1');
    const t7 = loadTask('t7');
    assert.strictEqual(t7.prompt, t1.prompt);
    assert.strictEqual(t7.acceptance, t1.acceptance);
    assert.deepStrictEqual(t7.oracle, t1.oracle);
    assert.strictEqual(t7.model, 'claude-fable-5-1');
    assert.strictEqual(t1.model, 'claude-opus-5-5');
    assert.deepStrictEqual(t7.rows, [4, 1, 2, 3]);
    assert.deepStrictEqual(layout('t7').map((e) => e.rel), layout('t1').map((e) => e.rel));
});

test('no fixture file is a test the repo runs, a private name or a local path', () =>
{
    const dir = path.join(ROOT, 'scripts', 'fixtures', 'd8-ab');
    const files = walk(dir);
    assert.ok(files.length > 10, 'the fixture tree is there');
    assert.deepStrictEqual(files.filter((f) => /\.test\.(js|mts)$/.test(f)), []);
    let bytes = 0;
    for (const f of files)
    {
        const body = fs.readFileSync(path.join(dir, f), 'utf8');
        bytes += Buffer.byteLength(body);
        assert.ok(!/\/Users\/|C:\\\\Users|\/home\/[a-z]/.test(body), `${f} holds a local path`);
    }
    assert.ok(bytes < 600 * 1024, `the fixture tree is ${bytes} bytes, over 0.6 MB`);
});

test('build never lays reference/', () =>
{
    for (const id of list())
    {
        const entries = layout(id);
        assert.ok(entries.length > 0, id);
        assert.deepStrictEqual(entries.filter((e) => /(^|\/)reference\//.test(e.from) || e.layer === 'reference'), [], id);
        assert.ok(entries.every((e) => !e.rel.startsWith('reference/')), id);
    }
    assert.ok(layout('t1', { reference: true }).some((e) => e.layer === 'reference'), 'check lays it on request');
});

test('a command line splits into argv steps, never a shell string', () =>
{
    assert.deepStrictEqual(steps('npx ng build && npx ng test --watch=false'), [['npx', 'ng', 'build'], ['npx', 'ng', 'test', '--watch=false']]);
    assert.deepStrictEqual(steps(''), []);
});

test('acceptance counts the passed tests from Vitest and dotnet output', () =>
{
    assert.strictEqual(passedCount(' Test Files  1 passed (1)\n      Tests  2 passed (2)\n'), 2);
    assert.strictEqual(passedCount('Passed!  - Failed:     0, Passed:     4, Skipped:     0, Total:     4'), 4);
    assert.strictEqual(passedCount('No test matches the given testcase filter `FullyQualifiedName~X`'), 0);
    assert.strictEqual(passedCount('\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m5 passed\u001b[39m'), 5);
    assert.strictEqual(passedCount('      Tests  2 failed | 3 passed (5)'), 3);
    const task = { acceptanceCount: 4 };
    assert.strictEqual(acceptanceResult(0, 'No test matches the given testcase filter', task), false);
    assert.strictEqual(acceptanceResult(0, 'Passed!  - Failed:     0, Passed:     4', task), true);
    assert.strictEqual(acceptanceResult(1, 'Passed!  - Failed:     0, Passed:     4', task), false);
});

test('ingestLog is deterministic and near 300 KB', () =>
{
    const a = ingestLog({ seed: 1101, lines: 4200 });
    const b = ingestLog({ seed: 1101, lines: 4200 });
    assert.strictEqual(a, b);
    const bytes = Buffer.byteLength(a);
    assert.ok(bytes >= 280000 && bytes <= 320000, `${bytes} bytes`);
    const rows = a.split('\n').filter(Boolean);
    assert.strictEqual(rows.length, 4200);
    const quoted = rows.filter((l) => /^\S+Z,[^,]+,"[^"]*,[^"]*",/.test(l));
    assert.ok(quoted.length >= 60, `${quoted.length} quoted-comma lines`);
    const warns = rows.filter((l) => / WARN skipped line \d+: amount not a number$/.test(l));
    assert.strictEqual(warns.length, quoted.length, 'one WARN line per split record');
    for (const w of warns)
    {
        const skipped = /skipped line (\d+)/.exec(w);
        assert.ok(skipped !== null, `WARN line ${w} names a line`);
        const n = Number(skipped[1]);
        assert.ok(quoted.includes(rows[n - 1] ?? ''), `WARN line ${w} names the record it skipped`);
    }
    assert.notStrictEqual(ingestLog({ seed: 1102, lines: 4200 }), a);
    const t3 = loadTask('t3');
    assert.deepStrictEqual(t3.generate, [{ kind: 'ingestLog', path: 'logs/ingest-2026-11-01.log', seed: 1101, lines: 4200 }]);
    assert.ok(!layout('t3').some((e) => e.rel.startsWith('logs/')), 'the log is generated, never tracked');
});

test('a red acceptance counts only when its tests ran and failed', () =>
{
    assert.strictEqual(failedCount('      Tests  2 failed (2)'), 2);
    assert.strictEqual(failedCount('Failed!  - Failed:     4, Passed:     0, Skipped:     0, Total:     4'), 4);
    assert.strictEqual(failedCount('error TS2307: Cannot find module'), 0);
});

test('d8-ab: a check line passes only on a red base, a green reference and a trigger the diff meets', () =>
{
    const task = { ...loadTask('t1'), acceptanceCount: 2, trigger: { text: 'two files', files: 2, grep: 'needle' } };
    const run = (status: number, output: string) => ({ status, output });
    const [red, green, broken] = [run(1, '      Tests  2 failed (2)'), run(0, '      Tests  2 passed (2)'), run(1, 'error TS2307')];
    assert.strictEqual(checkText(redBase(run(0, ''), red, task)), 'PASS base: acceptance red, rest green (2 acceptance test(s) failed)');
    assert.strictEqual(redBase(run(0, ''), broken, task).ok, false, 'a compile error proves no red test');
    assert.strictEqual(redBase(run(1, ''), red, task).ok, false, 'the rest of the suite is green too');
    assert.strictEqual(checkText(greenReference(green, green, task)), 'PASS reference: suite green and acceptance green (2 of 2 passed)');
    assert.strictEqual(greenReference(green, run(0, 'No test matches the given testcase filter'), task).ok, false);
    assert.deepStrictEqual([triggerLine(task, 2, 'a needle').ok, triggerLine(task, 1, 'a needle').ok, triggerLine(task, 2, 'none').ok], [true, false, false]);
});
