// The map as text. Pure.
import { LOAD_POINTS, SHOWN_WRITES, UNIT_OF } from './constants.mts';
import type { Surface } from './types.mts';

/** Prints the map: the rows by load point, the flags, the totals, then what the probe wrote and what is not measured. */
export function render(s: Surface): string
{
    const out = [`session surface - ${s.project} (window ${s.totals.window})`];
    for (const point of LOAD_POINTS)
    {
        const rows = s.rows.filter((r) => r.loadPoint === point);
        if (!rows.length) continue;
        const per = UNIT_OF[point] ?? '';
        out.push('', `${point.toUpperCase()} - ${s.totals.perLoadPoint[point]} chars${per}`);
        for (const r of rows) out.push(`  ${r.owner.padEnd(18)} ${String(r.chars).padStart(6)}  ${r.source}${r.note ? ` - ${r.note}` : ''}`);
    }
    out.push('', 'FLAGS');
    if (!s.flags.length) out.push('  none');
    for (const f of s.flags) out.push(`  ${f.kind.padEnd(18)} ${f.detail}`);
    const t = s.totals;
    out.push('', 'TOTALS',
        `  session start ${t.perLoadPoint['session-start']} chars - ${Object.entries(t.sessionStartByOwner).map(([o, n]) => `${o} ${n}`).join(', ') || 'none'}`,
        `  a turn ${t.perLoadPoint['per-turn']}, the biggest dispatch ${t.perLoadPoint['seat-dispatch']}, after compaction ${t.perLoadPoint.compaction}`,
        `  skill listing ${t.skillListing.chars} chars in ${t.skillListing.entries} entries (${t.skillListing.manualOnly} manual-only left out) - budget ${t.skillListing.budget === null ? 'not computed (pass --listing-fraction from the skills docs)' : `${t.skillListing.budget}, ${t.skillListing.status} (bundled skills not counted)`}`,
        `  agent listing ${t.agentListing.chars} chars in ${t.agentListing.entries} entries (${t.agentListing.denied} denied)`,
        `  lint 33 cap ${t.alwaysOnCap === null ? 'unread' : `${t.alwaysOnCap} - it holds the catalog; this install's session start is ${Math.round(((t.perLoadPoint['session-start'] ?? 0) / t.alwaysOnCap) * 100)}% of it`}`);
    if (s.writes.project.length) out.push('', `PROBE WRITES IN THE PROJECT - ${s.writes.project.length}`, ...s.writes.project.slice(0, SHOWN_WRITES).map((w) => `  ${w}`));
    if (s.notMeasured.length) out.push('', 'NOT MEASURED', ...s.notMeasured.map((n) => `  ${n}`));
    if (s.members.length) out.push('', 'MEMBERS ENTERED');
    for (const m of s.members) out.push(`  ${m.member}  ${m.actor}  ${m.parts} part(s), ${m.chars} chars`,
        ...m.unsent.length ? [`  ${m.member}  ${m.actor}  not sent - past part 5: ${m.unsent.join(', ')}`] : []);
    return out.join('\n');
}
