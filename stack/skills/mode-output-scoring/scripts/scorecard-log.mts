// scorecard-log.mts - rounds.log read from its text: the header lines, the grade lines and the marks the loop leaves, and which draft and attempt they name.
import type { GradeLine, RoundsLog } from './scorecard-types.mts';
import { LOG_LINE } from './scorecard-constants.mts';

// One grade line per grade (`<attempt> <round> <id>[ regrade-of|retry-of <id>]`) and the loop's marks - `released`, `asked`,
// `bought`, `final`, `fixing` (with the count of grades before it, so the revision is the first grade after it). The
// first `output`, `target`, `released`, `final` and `fixing` line counts, a later one of the same kind is left out.
export function parseLog(text: string): RoundsLog
{
    const log: RoundsLog = { output: null, target: null, grades: [], released: null, accepted: false, final: null, bought: [], offered: [], fixing: null, newest: '' };
    for (const raw of text.split(/\r?\n/))
    {
        const line = raw.trim();
        if (!line) continue;
        log.newest = line;
        const grade = LOG_LINE.grade.exec(line);
        const released = LOG_LINE.released.exec(line);
        const named = (re: RegExp): string => re.exec(line)?.[1] ?? '';
        if (grade) log.grades.push({ attempt: Number(grade[1]), round: Number(grade[2]), id: grade[3] ?? '', kind: grade[4] ?? null, of: grade[5] ?? null });
        else if (released) { log.released ||= released[1] ?? ''; log.accepted ||= released[2] !== undefined; }
        else if (LOG_LINE.output.test(line)) log.output ||= named(LOG_LINE.output);
        else if (LOG_LINE.target.test(line)) log.target ||= named(LOG_LINE.target);
        else if (LOG_LINE.final.test(line)) log.final ||= named(LOG_LINE.final);
        else if (LOG_LINE.bought.test(line)) log.bought.push(named(LOG_LINE.bought));
        else if (LOG_LINE.offered.test(line)) log.offered.push(named(LOG_LINE.offered));
        else if (LOG_LINE.fixing.test(line)) log.fixing ||= { id: named(LOG_LINE.fixing), at: log.grades.length };
    }
    return log;
}

// A grade's draft: its own id, or for a regrade or a retry the draft of the grade it names.
export function draftOf(log: RoundsLog, id: string, seen: Set<string> = new Set()): string
{
    const line = log.grades.find((g) => g.id === id);
    if (!line || !line.of || seen.has(id)) return id;
    seen.add(id);
    return draftOf(log, line.of, seen);
}

export const newestAttempt = (log: RoundsLog): number => (log.grades.length ? Math.max(...log.grades.map((g) => g.attempt)) : 1);
export const attemptOf = (log: RoundsLog, id: string): number => log.grades.find((g) => g.id === id)?.attempt ?? newestAttempt(log);
export const gradesOf = (log: RoundsLog, attempt: number): GradeLine[] => log.grades.filter((g) => g.attempt === attempt);
// The ids of an attempt's grades, each one run, and the runs the user bought it past the cap.
export function runsOf(log: RoundsLog, attempt: number): { used: number; bought: number }
{
    const ids = new Set(gradesOf(log, attempt).map((g) => g.id));
    return { used: ids.size, bought: log.bought.filter((id) => ids.has(id)).length };
}
