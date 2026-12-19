// What the walk-answers script decides, from the record and the input it was handed: pure - no file, no process, no
// environment, no clock.
import { COUNT_RE, LINE_LEFT_BEFORE, NOTE_RE, LINE_STACKS_ASK, LINE_STACKS_CONFIRMED, NONE_WORD, ROW_RE } from './constants.mts';
import type { WalkAnswers } from './types.mts';

const csv = (set: readonly string[]): string => (set.length ? set.join(', ') : NONE_WORD);

// Two stack sets are one set when they hold the same names, in any order.
export function sameSet(a: readonly string[], b: readonly string[]): boolean
{
    const left = new Set(a);
    const right = new Set(b);
    return left.size === right.size && [...left].every((name) => right.has(name));
}

// The `check --found` line: `confirmed <date>` when the scan's set equals the recorded one, else `ask`.
export function stacksLine(answers: WalkAnswers, found: readonly string[]): string
{
    const { stacks } = answers;
    if (stacks !== null && sameSet(stacks.set, found)) return `${LINE_STACKS_CONFIRMED} ${stacks.at} - ${csv(found)}`;
    return `${LINE_STACKS_ASK} - ${csv(found)}`;
}

// The `<file> <rest>` text of a check row, without its line number, or null for a line that is no row (a summary, a note).
export function rowText(line: string): string | null
{
    const match = ROW_RE.exec(line);
    return match === null ? null : `${match[1] ?? ''} ${match[2] ?? ''}`;
}

// The check output's rows as printed, in order.
export const rowsOf = (text: string): string[] => text.split(/\r?\n/).filter((line) => rowText(line) !== null);

// The `check --rows` output: the rows whose key is not in `left`, as printed; the other lines of the check's output as
// printed (a clean verdict, a note), except its own finding count, which no longer matches the rows listed, and its
// note on a path row when no row is listed; then how many rows were left before.
export function unseenRows(text: string, left: readonly string[], keyOf: (row: string) => string): string[]
{
    const lines = text.split(/\r?\n/).filter((line) => line !== '');
    const rows = lines.filter((line) => rowText(line) !== null);
    const fresh = rows.filter((row) => !left.includes(keyOf(row)));
    const others = lines.filter((line) => rowText(line) === null && !COUNT_RE.test(line) && (fresh.length > 0 || !NOTE_RE.test(line)));
    return [...fresh, ...others, `${LINE_LEFT_BEFORE}${rows.length - fresh.length}`];
}
