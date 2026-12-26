// The installer-log lines a walk's report shows. Pure: the lines of the log and of the raw delta in, the kept lines out.
import { DROPPING_PLUGIN, DROP_NOT_APPLIED, KEEP_PARKED_PLUGIN, REFRESHED, REPORT_PATTERNS } from './constants.mts';
import type { ReportKind } from './types.mts';

export function keptLogLines(log: readonly string[], delta: readonly string[], kind: ReportKind): string[]
{
    const parked = new Set(delta.flatMap((line) => KEEP_PARKED_PLUGIN.exec(line)?.[1] ?? []));
    const kept = kind === 'configure' ? log.filter((line) => REFRESHED.test(line)) : [];
    for (const line of log)
    {
        if (!REPORT_PATTERNS[kind].some((pattern) => pattern.test(line))) continue;
        // A `dropping plugin <name>` for a `keep-parked` name is no removal.
        const dropped = DROPPING_PLUGIN.exec(line)?.[1];
        if (dropped !== undefined && parked.has(dropped)) continue;
        kept.push(line);
        // A drop the installer did not apply is followed by its `required:` lines. A locked drop has none: nothing kept holds the item.
        const unapplied = DROP_NOT_APPLIED.exec(line)?.[1];
        if (unapplied !== undefined) kept.push(...log.filter((other) => other.includes(`installed-only: required: ${unapplied} `)));
    }
    return kept;
}
