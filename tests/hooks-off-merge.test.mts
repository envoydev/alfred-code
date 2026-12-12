// mergeHooksOff: which ALFRED_CODE_HOOKS_OFF names are the user's, one case per row of the design's legacy table and per rule.
import assert from 'node:assert';
import crypto from 'node:crypto';
import test from 'node:test';
import { PROTECTIVE } from '../stack/hooks/hook-prelude.mts';
import { KEPT_NO_STAMP_LINE, guardBackLine, sharedOffLine } from '../scripts/install/hooks-off-constants.mts';
import { mergeHooksOff, typedEntries, withoutProtective } from '../scripts/install/hooks-off-merge.mts';
import type { FileState, MergeInput, MergeResult } from '../scripts/install/hooks-off-types.mts';

const hashOf = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');
const ABSENT: FileState = { stored: undefined, byStack: undefined, ledgerHash: null, storedHash: null };

// `row` is the ledger hash for the key in this file: a value's own hash, or null for no row.
const state = (stored: unknown, byStack?: unknown, row: string | null = null): FileState =>
    ({ stored, byStack, ledgerHash: row, storedHash: typeof stored === 'string' ? hashOf(stored) : null });

const input = (over: Partial<MergeInput>): MergeInput => ({ local: ABSENT, beneath: ABSENT, ledger: 'stamp', derived: [], wired: ['hook-a', 'hook-b', 'hook-c'], added: [],
    walkAnswer: false, renamedHooks: {}, protective: PROTECTIVE, ...over });
const merge = (over: Partial<MergeInput>): MergeResult => mergeHooksOff(input(over));
const written = (result: MergeResult): { value: string; byStack: string | null } => { assert.ok(result.write, 'a write'); return result.write; };

test('legacy: a stamp row at the stored value means the stack wrote all of it', () =>
{
    const result = merge({ local: state('hook-a', undefined, hashOf('hook-a')) });
    assert.deepStrictEqual(result.write, { value: '', byStack: null });
});

test('legacy: a stamp row with another hash keeps the value as the user\'s', () =>
{
    const result = written(merge({ local: state('hook-a', undefined, hashOf('x')) }));
    assert.strictEqual(result.value, 'hook-a');
    assert.strictEqual(result.byStack, '');
});

test('legacy: a stamp ledger with no row keeps the value', () =>
{
    const result = written(merge({ local: state('hook-a', undefined, null) }));
    assert.strictEqual(result.value, 'hook-a');
    assert.strictEqual(result.byStack, '');
});

test('legacy: no ledger keeps the value but every protective guard, and says so for each guard', () =>
{
    const result = merge({ ledger: 'missing', local: state('hook-a,guard-secret-value,guard-catastrophic-rm:part') });
    assert.strictEqual(written(result).value, 'hook-a');
    assert.deepStrictEqual(result.kept, [guardBackLine('guard-secret-value'), guardBackLine('guard-catastrophic-rm:part')]);
});

test('legacy: no ledger with no protective guard in the value keeps it all and logs nothing', () =>
{
    const result = merge({ ledger: 'missing', local: state('hook-a,hook-b:part') });
    assert.strictEqual(written(result).value, 'hook-a,hook-b:part');
    assert.deepStrictEqual(result.kept, []);
});

test('legacy: no stamp keeps the value but every protective guard, and says so', () =>
{
    const result = merge({ ledger: 'none', local: state('hook-a,guard-secret-value,guard-catastrophic-rm:part') });
    assert.strictEqual(written(result).value, 'hook-a');
    assert.deepStrictEqual(result.kept, [KEPT_NO_STAMP_LINE, guardBackLine('guard-secret-value'), guardBackLine('guard-catastrophic-rm:part')]);
});

test('legacy: no stamp with the guard typed in settings.json leaves it to apply as typed, run after run', () =>
{
    for (const ledger of ['none', 'stamp'] as const)
    {
        const result = merge({ ledger, beneath: state('guard-secret-value,hook-x') });
        assert.strictEqual(result.remove, true, `${ledger}: the local file is left to settings.json`);
        assert.strictEqual(result.write, null);
        assert.deepStrictEqual(result.kept, []);
    }
});

test('legacy: no ledger leaves a settings.json value to apply as typed', () =>
{
    const result = merge({ ledger: 'missing', beneath: state('guard-secret-value,hook-x') });
    assert.strictEqual(result.remove, true);
    assert.deepStrictEqual(result.kept, []);
});

test('a settings.json value with a row at its hash is the stack\'s and is not kept', () =>
{
    const result = written(merge({ beneath: state('hook-x', undefined, hashOf('hook-x')) }));
    assert.strictEqual(result.value, '');
});

test('a local empty value the user typed stays as their shadow over settings.json', () =>
{
    for (const row of [null, hashOf('x')])
    {
        const result = merge({ local: state('', undefined, row), beneath: state('hook-x') });
        assert.deepStrictEqual(result.write, { value: '', byStack: null });
        assert.strictEqual(result.remove, false);
    }
});

test('an added hook named in settings.json stays off and says where it lives', () =>
{
    const result = merge({ added: ['hook-a'], beneath: state('hook-a,hook-b') });
    assert.deepStrictEqual(result.kept, [sharedOffLine('hook-a')]);
});

test('with no install record a local empty value is reset like any local value, not kept as a shadow', () =>
{
    const result = merge({ ledger: 'missing', local: state('', undefined, null), beneath: state('hook-x') });
    assert.deepStrictEqual(result.write, { value: 'hook-x', byStack: 'hook-x' });
});

test('withoutProtective drops only the protective names, whole or with a part', () =>
{
    assert.strictEqual(withoutProtective('hook-a, guard-secret-value ,guard-web-command:part,hook-b:part', PROTECTIVE), 'hook-a,hook-b:part');
});

test('an added hook is un-typed from the local list on any run, a settings.json name stays', () =>
{
    const result = written(merge({ added: ['hook-a', 'hook-x'], local: state('hook-a,hook-b'), beneath: state('hook-x') }));
    assert.strictEqual(result.value, 'hook-b,hook-x');
});

test('a record splits the list: the stack\'s names go when wired, the typed stay', () =>
{
    const result = written(merge({ local: state('hook-a,hook-b', 'hook-a') }));
    assert.strictEqual(result.value, 'hook-b');
    assert.strictEqual(result.byStack, '');
});

test('derived names lead, typed follow, a name both typed and derived is the user\'s', () =>
{
    const result = written(merge({ local: state('hook-b'), derived: ['hook-c', 'hook-b'] }));
    assert.strictEqual(result.value, 'hook-c,hook-b');
    assert.strictEqual(result.byStack, 'hook-c');
});

test('a walk answer un-types only the hooks it wires, parts kept', () =>
{
    const result = written(merge({ walkAnswer: true, wired: ['hook-a'], local: state('hook-a,hook-b,hook-a:part'), derived: ['hook-b'] }));
    assert.strictEqual(result.value, 'hook-b,hook-a:part');
});

test('a walk answer keeps a settings.json name off and logs where it lives', () =>
{
    const result = merge({ walkAnswer: true, wired: ['hook-a', 'hook-b'], beneath: state('hook-a,hook-b'), local: state('hook-b') });
    assert.deepStrictEqual(result.write, { value: 'hook-a,hook-b', byStack: 'hook-a,hook-b' });
    assert.deepStrictEqual(result.kept, [sharedOffLine('hook-a'), sharedOffLine('hook-b')]);
});

test('the mixed list over three runs: the record holds, the output repeats', () =>
{
    const first = written(merge({ local: state('hook-b'), derived: ['hook-c'] }));
    assert.deepStrictEqual(first, { value: 'hook-c,hook-b', byStack: 'hook-c' });
    let again: { value: string; byStack: string | null } = first;
    for (let run = 2; run <= 3; run++)
    {
        again = written(merge({ local: state(again.value, again.byStack, hashOf(again.value)), derived: ['hook-c'] }));
        assert.deepStrictEqual(again, first, `run ${run} returns run 1's write`);
    }
});

test('a renamed hook is re-spelled in the list and the record, and stays the stack\'s', () =>
{
    const result = written(merge({ renamedHooks: { 'hook-old': 'hook-c' }, local: state('hook-old', 'hook-old'), derived: ['hook-c'] }));
    assert.strictEqual(result.value, 'hook-c');
    assert.strictEqual(result.byStack, 'hook-c');
});

test('a settings.json value with nothing derived leaves the local file to it', () =>
{
    const result = merge({ beneath: state('hook-b'), local: state('', undefined, hashOf('')) });
    assert.strictEqual(result.remove, true);
    assert.strictEqual(result.write, null);
});

test('settings.json names are copied into the local list beside derived ones', () =>
{
    const result = written(merge({ beneath: state('hook-b'), derived: ['hook-c'] }));
    assert.strictEqual(result.value, 'hook-c,hook-b');
    assert.strictEqual(result.byStack, 'hook-c,hook-b');
});

test('nothing typed anywhere writes the empty value and no record', () =>
{
    const result = merge({});
    assert.deepStrictEqual(result.write, { value: '', byStack: null });
    assert.strictEqual(result.remove, false);
});

test('a local value that is not a string is left as it is', () =>
{
    assert.deepStrictEqual(merge({ local: state(['hook-a']) }), { write: null, remove: false, kept: [] });
});

test('a record that is not a string reads as absent', () =>
{
    const result = written(merge({ local: state('hook-a', 5, hashOf('hook-a')) }));
    assert.strictEqual(result.value, '');
});

test('entries are compared by their csv key, across both files', () =>
{
    const result = written(merge({ local: state('Hook-D'), beneath: state('hook-d.js') }));
    assert.strictEqual(result.value, 'Hook-D');
    assert.strictEqual(result.byStack, '');
});

test('blank and padded entries are trimmed, and a re-run changes nothing', () =>
{
    const first = written(merge({ local: state(' hook-a , ,hook-b,') }));
    assert.strictEqual(first.value, 'hook-a,hook-b');
    const again = written(merge({ local: state(first.value, first.byStack, hashOf(first.value)) }));
    assert.deepStrictEqual(again, first);
});

test('an entry no hook ships stays as typed', () =>
{
    const result = written(merge({ local: state('not-a-hook'), walkAnswer: true }));
    assert.strictEqual(result.value, 'not-a-hook');
});

test('a record removed by hand falls back to the legacy rule', () =>
{
    const result = written(merge({ local: state('hook-a,hook-b', undefined, hashOf('hook-a,hook-b')) }));
    assert.strictEqual(result.value, '');
});

test('typedEntries: the stored entries the record does not hold', () =>
{
    assert.deepStrictEqual(typedEntries({ stored: 'hook-a,hook-b,hook-a:part', byStack: 'hook-a' }), ['hook-b', 'hook-a:part']);
    assert.strictEqual(typedEntries({ stored: 'hook-a', byStack: undefined }), null);
});
