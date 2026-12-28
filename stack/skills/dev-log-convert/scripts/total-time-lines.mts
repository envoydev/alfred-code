// total-time-lines.mts - the bracketed time of a task line in minutes, and the rows and the total a day's lines print.
import type { DayReport, MinutesRead } from './total-time-types.mts';
import { EXIT_CODE, FIRST_BRACKET, MINUTES_PER_HOUR, ROW_NUMBER_WIDTH, SEPARATOR, TIME_WIDTH, UNIT } from './total-time-constants.mts';

// The first bracket on the line, and only when no separator precedes it: past the separator a bracket belongs to the
// summary, not the task's time.
function timeToken(line: string): string | null
{
    const m = FIRST_BRACKET.exec(line);
    return !m || line.slice(0, m.index).includes(SEPARATOR) ? null : m[1] ?? null;
}

function minutesOf(line: string): MinutesRead
{
    const token = timeToken(line);
    if (token === null) return { mins: null };
    if (/\d/u.test(token.replace(UNIT, ' '))) return { unreadable: token };
    const parts = [...token.matchAll(UNIT)].map((m) =>
    {
        const value = parseFloat((m[1] ?? '').replace(',', '.'));
        return (m[2] ?? '').toLowerCase() === 'h' ? value * MINUTES_PER_HOUR : value;
    });
    return { mins: parts.length ? Math.round(parts.reduce((sum, minutes) => sum + minutes, 0)) : null };
}

function formatMinutes(mins: number | null): string
{
    if (mins === null) return '(time not specified)';
    const hours = Math.floor(mins / MINUTES_PER_HOUR);
    const minutes = mins % MINUTES_PER_HOUR;
    if (hours && minutes) return `${hours}h ${minutes}m`;
    return hours ? `${hours}h` : `${minutes}m`;
}

export function dayReport(input: string): DayReport
{
    const lines = input.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return { out: [], error: 'total-time: no input. Pipe the drafted task lines in, one per line.', exitCode: EXIT_CODE.noInput };
    const reads = lines.map(minutesOf);
    const out = reads.map((read, i) => `${String(i + 1).padStart(ROW_NUMBER_WIDTH)}. ${(read.unreadable === undefined ? formatMinutes(read.mins) : 'UNREADABLE').padEnd(TIME_WIDTH)} ${lines[i]}`);
    const unreadable = reads.flatMap((read, i) => (read.unreadable === undefined ? [] : [i + 1]));
    if (unreadable.length)
    {
        return {
            out: [...out, `No total: ${unreadable.length} time token(s) UNREADABLE - respell as <n>h <n>m and re-run.`],
            error: `total-time: unreadable time on line ${unreadable.join(', line ')} - no total is valid until every bracketed time reads as h / m.`,
            exitCode: EXIT_CODE.unreadable,
        };
    }
    const timed = reads.flatMap((read) => (typeof read.mins === 'number' ? [read.mins] : []));
    const sum = timed.reduce((total, mins) => total + mins, 0);
    return { out: [...out, `Total time: ${formatMinutes(sum)}  (${sum}m over ${timed.length} timed line(s), ${lines.length - timed.length} without time)`], error: null, exitCode: EXIT_CODE.ok };
}
