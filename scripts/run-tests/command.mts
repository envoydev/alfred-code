// The command run-tests.mts runs: the suite, held to three rules - it has tests, node ran, and no ledger of the checkout grew.
import path from 'node:path';
import { ledgerGrowth, ledgerSnapshot } from '../hook-test-env.mts';
import { checkoutLedgers } from '../hook-env-scrub.mts';
import { PATTERNS, TEST_ROOTS } from './constants.mts';
import { hasTestFile, runNode } from './effects.mts';
import { namesTarget, nodeArguments } from './targets.mts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function fail(reason: string): number
{
    process.stderr.write(`run-tests: ${reason}\n`);
    return 1;
}

/** Runs the tests the words name, or every one, and returns the exit code. */
export function main(words: readonly string[]): number
{
    if (!namesTarget(words) && !TEST_ROOTS.some((name) => hasTestFile(path.join(ROOT, name))))
        return fail(`no test file matches ${PATTERNS.join(' ')} under ${ROOT} - a run of zero tests is not a pass`);

    // A run that writes into the checkout's own hook-blocks ledger fails whatever its tests did (bug 2 of the complexity
    // audit, 2026-11-10): a hook spawned with the checkout as its project left 213 rows there that read as sessions.
    const ledgersBefore = ledgerSnapshot(checkoutLedgers(ROOT));
    const result = runNode(ROOT, nodeArguments(words));
    if (result.error) return fail(result.error.message);
    const grown = ledgerGrowth(ledgersBefore, ledgerSnapshot(checkoutLedgers(ROOT)));
    if (grown.length) return fail(`the run wrote into this checkout's own hook-blocks ledger - a suite or a probe ran a hook with the checkout as its project: ${grown.join(', ')}`);
    return result.status ?? 1;
}
