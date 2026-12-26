// The grades as text. Pure.
import type { Comparison, GradeResult } from './types.mts';

export function formatCompare(c: Comparison): string
{
    const out = c.rows.map((r) => `  ${r.skill} ${r.level} ${r.step}: before ${r.before}, after ${r.after} -> ${r.outcome}`);
    out.push(`ship rule: ${c.verdict} - ${c.worse} worse, ${c.inconclusive} inconclusive, ${c.notRun} not run, ${c.notGraded} not graded`);
    return out.join('\n');
}

export function formatGrade(r: GradeResult): string
{
    const out = [`skill-comply: ${r.skill}${r.level ? ` (level ${r.level})` : ''} - ${r.passed} of ${r.graded} graded steps followed${r.skipped ? `, ${r.skipped} skipped offline` : ''}`];
    const width = Math.max(...r.steps.map((s) => s.id.length));
    for (const s of r.steps)
    {
        const why = s.results.filter((x) => (s.verdict === 'PASS' ? x.passed : s.verdict === 'SKIP' ? x.skipped : !x.passed && !x.skipped));
        out.push(`  ${s.verdict.padEnd(4)}  ${s.id.padEnd(width)}  ${why.map((x) => x.explanation).join('; ')}`);
    }
    out.push(`trace: ${r.events} event(s), ${r.unreadable} unreadable line(s)`);
    return out.join('\n');
}
