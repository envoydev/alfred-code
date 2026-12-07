import { TEST_FILE } from './constants.mts';

// The `--tests` entries that are not a test file of the commit. run-tests.mts takes an entry with no script extension
// and no `*` for a flag's value and runs the whole suite, so a bare name cost a full 40-minute leg (2026-11-24).
export function unknownTestFiles(list: string[], committed: Set<string>): string[]
{
    return list.filter((entry) => !TEST_FILE.test(entry) || !committed.has(entry));
}
