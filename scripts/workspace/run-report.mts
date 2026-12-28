// What a finished installer run says of itself: whether it failed, and why. Pure.
import { FAILED_LINE_RE, REASONS_SHOWN } from './constants.mts';
import type { UpdateRun } from './types.mts';

/** A run that exits 0 can still have failed: its own summary line says so. */
export const hasFailed = (run: UpdateRun): boolean => Boolean(run.error) || run.status !== 0 || FAILED_LINE_RE.test(run.said);

/** The update's own !! reasons, then why the run itself stopped, as the cascade prints them - the first few. */
export function failureLines(run: UpdateRun): string[]
{
    const why = run.said.split('\n').filter((line) => /^==>\s+!! /.test(line)).map((line) => `  ${line.replace(/^==>\s+/, '')}`);
    if (run.error) why.push(`  !! ${run.error.message}`);
    else if (run.status !== 0) why.push(`  !! the run exited ${run.status}`);
    return why.slice(0, REASONS_SHOWN);
}
