// total-time-types.mts - the shapes the parts of total-time-command.mts share: one line's time and a day's report.

// One time read off a line: { mins } for a read token (null when it holds no time), { unreadable } for a token with a digit left over.
export type MinutesRead = { mins: number | null; unreadable?: never } | { unreadable: string; mins?: never };

// What a run prints: the lines for stdout, the one for stderr (null when there is none) and the exit code.
export interface DayReport
{
    out: string[];
    error: string | null;
    exitCode: number;
}
