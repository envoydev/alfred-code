// The text plugin-settings.js prints. Pure.
import { STATUS } from './constants.mts';
import type { ApplyResult, PlanRow, ReportTarget } from './types.mts';

function rowLine(row: PlanRow): string
{
    const line = `    ${row.status.padEnd(8)} ${row.key} -> ${JSON.stringify(row.want)}`;
    if (row.status === STATUS.match) return line;
    const now = row.status === STATUS.missing ? 'not set' : `${row.via ? `${row.via} ` : ''}${JSON.stringify(row.have)}`;
    return `${line} (now: ${now})`;
}

function targetLines(target: ReportTarget): string[]
{
    if (target.skipped) return [`  ${target.file}: skipped - ${target.skipped}`];
    return [`  ${target.file}${target.exists ? '' : ' (will be created)'}`, ...target.rows.map(rowLine)];
}

/**
 * The report over the named plugins and the count of rows per status.
 * @param plan - each plugin's targets, by its name.
 * @param opts - `applied`: what this run wrote, where it wrote.
 */
export function report(plugins: string[], plan: Record<string, ReportTarget[]>, opts: { applied?: ApplyResult | null | undefined }): { text: string; missing: number; differs: number; match: number }
{
    const rows = plugins.flatMap((name) => plan[name] ?? []).flatMap((target) => (target.skipped ? [] : target.rows));
    const count = (status: PlanRow['status']): number => rows.filter((row) => row.status === status).length;
    const [missing, differs, match] = [count(STATUS.missing), count(STATUS.differs), count(STATUS.match)];
    const lines = [
        ...plugins.flatMap((name) => [`# ${name}`, ...(plan[name] ?? []).flatMap(targetLines)]),
        '',
        // Every row already matching is no offer: the walk and the gate read 'nothing to offer' as skip.
        missing || differs
            ? `plugin-settings: ${missing} to add, ${differs} already set differently (kept unless you choose replace), ${match} already match`
            : `plugin-settings: nothing to offer - ${match} already match`,
    ];
    if (opts.applied) lines.push(`applied: ${opts.applied.changed} key(s) across ${opts.applied.written} file(s)`);
    if (opts.applied?.backup) lines.push(`backup: ${opts.applied.backup}`);
    return { text: lines.join('\n'), missing, differs, match };
}
