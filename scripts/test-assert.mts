// TEST HELPER (not shipped): the two narrowing asserts the test files share. noUncheckedIndexedAccess reads every index,
// every `find` and every `match` as possibly empty, and each helper here fails the case at once where the value is missing.
import assert from 'node:assert';

// A capture group or a list entry the pattern always fills: its text, a failure where the match or the part is missing.
export function groupAt(parts: readonly (string | undefined)[] | null | undefined, index = 1): string
{
    const part = parts?.[index];
    assert.ok(part !== undefined, `part ${index} of the match is there`);
    return part;
}

// A value that must be there: it is returned narrowed, or the case fails naming it.
export function must<T>(value: T | null | undefined, what = 'the value'): T
{
    assert.ok(value !== undefined && value !== null, `${what} is there`);
    return value;
}
