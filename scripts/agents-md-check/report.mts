// The lines the check prints (scripts/agents-md-check/). Pure.
import { KEEP_HINT, REPORT } from './constants.mts';
import { normalize } from './markdown.mts';
import { unfilledSeed } from './template.mts';
import type { ReportedFinding } from './types.mts';

// The findings, their count, and the keep marker once where a path row is raised - the one row a user may have written on
// purpose. That line starts like the summary, so no `<file>:<line> <kind>:` reader counts it.
export function findingLines(findings: readonly ReportedFinding[], fileCount: number): string[]
{
    if (!findings.length) return [`${REPORT}: clean (${fileCount} file(s))`];
    const lines = findings.map(({ file, line, kind, what, why }) => `${file}:${line} ${kind}: ${what} - ${why}`);
    lines.push(`${REPORT}: ${findings.length} finding(s) in ${new Set(findings.map(({ file }) => file)).size} file(s)`);
    if (findings.some(({ kind }) => kind === 'path')) lines.push(KEEP_HINT);
    return lines;
}

export function sizeLine(file: string, text: string, template: string | null): string
{
    const whole = normalize(text);
    return `${file}: ${whole.replace(/\n$/, '').split('\n').length} lines${unfilledSeed(whole, template) ? ', the seeded template (unfilled)' : ''}`;
}
