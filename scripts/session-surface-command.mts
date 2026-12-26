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
import { DEFAULT_MODEL, FLAG, USAGE, VALUED_FLAGS } from './session-surface/constants.mts';
import { render } from './session-surface/render.mts';
import { surface } from './session-surface/surface.mts';
import { isDirectory } from './core/disk-reads.mts';

export { matches } from './session-surface/hooks.mts';
export { render } from './session-surface/render.mts';
export { surface } from './session-surface/surface.mts';
export type { Flag, Inventory, Row, Surface, SurfaceOptions } from './session-surface/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./session-surface.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

export function main(argv: string[]): number
{
    const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
    const [projectRoot, ...more] = argv.filter((a, i) => !a.startsWith('--') && !VALUED_FLAGS.has(argv[i - 1]));
    if (projectRoot === undefined || more.length)
    {
        console.error(USAGE);
        return 2;
    }
    if (!isDirectory(projectRoot)) { console.error(`session-surface: ${projectRoot} is not a directory`); return 1; }
    const s = surface(projectRoot, {
        configDir: arg(FLAG.configDir), window: arg(FLAG.window), listingFraction: arg(FLAG.listingFraction),
        runHooks: argv.includes(FLAG.runHooks), withUser: argv.includes(FLAG.withUser), model: arg(FLAG.model) || DEFAULT_MODEL,
    });
    process.stdout.write(`${argv.includes(FLAG.json) ? JSON.stringify(s, null, 2) : render(s)}\n`);
    return s.writes.stray.length ? 1 : 0;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
