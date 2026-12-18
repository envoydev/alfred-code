// THE SESSION SURFACE - what a fresh Claude Code session in ONE installed project is sent, row by row, and when.
// Lint check 33 measures the catalog in this repo; nothing measured an INSTALL: the rules and memory files the
// project holds, the skill and agent listings of every enabled plugin beside the stack's, what the hooks inject at
// session start, per turn, at a seat's dispatch and after compaction. The system audit (repo-audit-system) judges
// this map; the script only states it, so two runs over one install print the same rows.
//
//   node scripts/session-surface.js <projectRoot> [--json] [--config-dir <dir>] [--window <n>]
//        [--listing-fraction <f>] [--run-hooks] [--with-user] [--model <id>]
//
// Read-only unless --run-hooks: then each command hook on session start, per turn, seat dispatch and compaction
// runs once on a synthetic payload, inside the project, with the inherited stack env cleared and a temp dir of its
// own - meant for a throwaway fixture, since the hooks write their ledgers into the project as a session would.
// A write under the account dir or a stray docs root fails the run (exit 1). The listing budget's fraction is
// passed in (--listing-fraction, read from the skills docs at use); the script pins no figure of the harness.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDir } from './session-surface/inventory.mts';
import { LOAD_POINTS, surface } from './session-surface/surface.mts';
import type { Surface } from './session-surface/surface.mts';

export { matches } from './session-surface/hooks.mts';
export type { Inventory, SurfaceOptions } from './session-surface/inventory.mts';
export { surface } from './session-surface/surface.mts';
export type { Flag, Row, Surface } from './session-surface/surface.mts';

const ENTRY_FILE = fileURLToPath(new URL('./session-surface.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

export function render(s: Surface): string
{
    const out = [`session surface - ${s.project} (window ${s.totals.window})`];
    for (const point of LOAD_POINTS)
    {
        const rows = s.rows.filter((r) => r.loadPoint === point);
        if (!rows.length) continue;
        const per = ({ 'per-turn': ' a turn', 'seat-dispatch': ' the biggest dispatch', 'path-scoped': ' if every glob matches' } as Record<string, string>)[point] || '';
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
    if (s.writes.project.length) out.push('', `PROBE WRITES IN THE PROJECT - ${s.writes.project.length}`, ...s.writes.project.slice(0, 20).map((w) => `  ${w}`));
    if (s.notMeasured.length) out.push('', 'NOT MEASURED', ...s.notMeasured.map((n) => `  ${n}`));
    if ((s.members || []).length) out.push('', 'MEMBERS ENTERED');
    for (const m of s.members || []) out.push(`  ${m.member}  ${m.actor}  ${m.parts} part(s), ${m.chars} chars`,
        ...m.unsent.length ? [`  ${m.member}  ${m.actor}  not sent - past part 5: ${m.unsent.join(', ')}`] : []);
    return out.join('\n');
}

export function main(argv: string[]): number
{
    const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
    const valued = new Set<string | undefined>(['--config-dir', '--window', '--listing-fraction', '--model']);
    const positional = argv.filter((a, i) => !a.startsWith('--') && !valued.has(argv[i - 1]));
    if (positional.length !== 1)
    {
        console.error('usage: session-surface.js <projectRoot> [--json] [--config-dir <dir>] [--window <n>] [--listing-fraction <f>] [--run-hooks] [--with-user] [--model <id>]');
        return 2;
    }
    const projectRoot = positional[0] as string;
    if (!isDir(projectRoot)) { console.error(`session-surface: ${projectRoot} is not a directory`); return 1; }
    const s = surface(projectRoot, {
        configDir: arg('--config-dir'), window: arg('--window'), listingFraction: arg('--listing-fraction'),
        runHooks: argv.includes('--run-hooks'), withUser: argv.includes('--with-user'), model: arg('--model') || 'claude-sonnet-5-5',
    });
    process.stdout.write(`${argv.includes('--json') ? JSON.stringify(s, null, 2) : render(s)}\n`);
    return s.writes.stray.length ? 1 : 0;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
