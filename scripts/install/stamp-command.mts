// THE INSTALL STAMP - the revision every artifact of this install was copied from.
//
// `/alfred-code:configure` diffs it against `main` to say what an update would bring, and
// `--installed-only` reads two of its lines to tell a DROPPED item from one that did not exist yet.
// That second job is why the stamp records more than a SHA.
//
// The rule that matters most: NO SHA MEANS NO STAMP. When no source resolved this run - the archive
// download and the clone both failed, and every step fail-softly kept its existing copy - stamping
// would claim an install that did not happen. A wrong stamp is worse than none, because the next
// configure reads it as truth and reports the wrong diff, so a previous stamp is left untouched.
//
// `shipped-hooks` is the hook FILE names this RELEASE ships - the catalog, one entry per file and
// not per matcher, never this run's subset. On disk a hook the user dropped through configure and a
// hook that did not exist when this install was made look identical; only the second may be
// adopted, and this line is the only thing that can tell them apart.
//
// `hooks-route` is `copy` or `plugin`: how THIS run delivered the hooks. On the copy route no stack
// hook on disk means the user kept none only if the copy route made that disk - a plugin-route stint
// leaves the same empty folder - so the None is read back from this line alone. A stamp without it (1.x,
// or 2.0.0 before it) is an unknown route, never a None.
//
// `seats-route` is `library`, `copy` or `plugin`: how THIS run delivered the seats. `library` (the plugin
// routes since seats left the core) copies each picked seat into the store and links it, like a skill, with
// no deny row; `copy` is the full copy route's own copies; `plugin` is what a stamp from a release whose core
// carried every seat reads (each unpicked one denied). The next `--installed-only` reads the seats back by it -
// off the disk on `library` and `copy`, off the core minus the denied on `plugin` (a stamp this release never
// writes) - and a stamp WITHOUT the line is from before 2.1.0, when the core carried only the
// always closure and every other seat was a library copy (derive-state readInstalled's `core`).
//
// `picked-skills` / `picked-agents` are the skills and seats this run installed. The next
// `--installed-only` reads the plugin state back through THAT release's placement, so an item a
// release moved into an entry this project has not enabled would drop out; these two lines carry it
// across (derive-state's `stampCarried`, which honours a parked entry and a denied seat).
//
// The browser-engine lines (`control-engines` / `control-enabled`, and their `browser-` / `playwright-` spellings),
// `mcp-held` and `installed-always-mcps` are no longer written (2.10.1: the stack ships no MCP server); a stamp an
// earlier release wrote still carries them, and the next write drops them.
//
// `stood-down` is what the full copy route switched off in THIS project (M9, R132) - `<scope>:<spec>`
// each, the scope the disable was written at (a user-scope row is switched off at project scope, I2).
// The settings file cannot tell that off from the user's own /plugin disable, so this line is the only
// reason a switch back enables the core: it lists what is still owed and is gone once it is enabled.
//
// `tool-ignores` is each project tool ignore file the run keeps the data root's line in (tool-ignores.mts,
// `<file>=created|appended`): what tells a block the user took out from one never written, and a file the stack made.
//
// `mcp-denied` is each `deniedMcpServers` serverName entry the stack wrote (`<file scope>:<name>`, `local` for
// settings.local.json, `project` for settings.json): a configure drop of a server the stack registered at a BROADER
// scope switches it off for this scope alone (code.claude.com/docs/en/managed-mcp - the denylist merges from every
// settings scope). The file cannot tell that entry from the user's own, so this line is what a later run lifts when
// the server is picked again, and what uninstall lifts.
//
// The data root is always `.alfred`, so no run writes a data line. An older stamp's `data-root:` (a custom root that
// release left in effect) and `data-pending:` (`sensitive <from> -> <to>`, a secrets file it could not move) are still
// read - they name what the next update carries into `.alfred` (scripts/install/fixed-root.mts).
//
// `initialised` is the one line only /alfred-code:init writes (its bootstrap phase): a date. A fresh install writes `pending`, every
// later run carries the value forward, and nothing but init turns `pending` into a date - so an update
// between setup and init cannot flip the router past init (Task 18a I1). A stamp from before the line reads `pending`:
// Claude's own memory switch was its sign while the stack shipped a memory server, and says nothing since 2.10.1.
//
// The `managed-*` lines are THE LEDGER (R10): what the run MANAGES beyond the library copies, so an
// update removes exactly what the last run wrote and this release no longer writes, and uninstall
// removes exactly what the stack put here - never the user's own key, hook or server. `managed-env` is
// `<file>:<KEY>=<sha256 of the value written>` per settings file; `managed-deny` the permissions.deny
// entries, `<file>:<entry>`; `managed-hooks` the copy route's hook wirings, `<file>:<hook file>:<sha256
// of event, matcher and command>`; `managed-mcp` the .mcp.json entries, `<name>=<sha256 of the entry>`,
// and the copy route's local- and user-scope registrations as `<scope>:<name>=<sha256 of the entry the
// account file holds>` (`mcpAt` - uninstall removes the local ones and prints the user-scope ones);
// `managed-files` every copy outside the library (the hook engines, the copy route's hooks, skills and seats,
// and a seeded `.claude/AGENTS.md` until it is filled in), `<kind>/<name>=<sha256>`; `managed-settings`
// the other settings keys it seeded, `<file>:attribution.<key>=<sha256 of the JSON value>`. A value whose
// hash no longer matches was changed by hand since: it is the user's from then on, kept and logged. A
// stamp with none of the lines (an older release) is the one case the old heuristics still answer; a
// project with no stamp at all has managed nothing yet (emptyLedger), so nothing already there is adopted.
//
// `installed-always-rules` records what the locked baseline actually CARRIES as the run ends, never what
// shipped.
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampFile } from './brand.mts';
import { installScope, recordCheckout, markInitialised, readInitialised, installState, worktreeMain } from './stamp-install.mts';
export { validItemName, shippedHooks, installedAlways } from './stamp-items.mts';
export { ACCOUNT_KEYS } from './stamp-constants.mts';
export { valueHash, entryHash, validServerName, emptyLedger, settingsLine, renderLedger, readLedger } from './stamp-ledger.mts';
export { renderStamp, stampPath, stampFiles, writeStamp } from './stamp-write.mts';
export { readPicked, readOwnPicks, linksValue, readLinks, readMemberPicks, readKeptOnly, readOwnEnv, readInstructionsBoth, readJoinPrune, markLine, readStampScope, readLibrary, readInstalledAt, readVersion, readHooksRoute, readSeatsRoute, readStoodDown, readToolIgnores, readMcpDenied, readDataLines, readMemoryLift, readUntrackTold, readAnsweredEnv, readToldTracked, readCreatedDirs, readCursorRules, readInstructionsAnswer, readInstructionsFile } from './stamp-read.mts';
export { markHooksRoute, initialisedValue, accountDir, worktreeMain, legacySignature, legacyUnstamped, installState, installScope, markInitialised } from './stamp-install.mts';
export type { DenyRow, HookRow, Ledger, LedgerRead, LinkRow, StampSource, WriteStampOptions } from './stamp-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stamp.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
// The readers that need a heavier module (tool-ignores, data-root, hook-prelude, manifest) load it when called:
// library-stamp.js loads this file at every session start, and its plugin fixture holds the eager imports here to
// brand.mts and json-file.mts (tests/library-stamp-hook.test.mts).
const require = createRequire(import.meta.url);

// `node scripts/install/stamp.js state [projectRoot]` - the router's read: one word on stdout, and for
// `worktree-of-installed` the main checkout's path after it. `scope [projectRoot]` - the scope the last
// install used, one word. `mark [projectRoot]` - init's close: the `initialised:` line dated in the checkout that holds
// the record, said as one line; exit 1 with no stamp there.
function main()
{
    (require('../../stack/hooks/hook-prelude.mts') as typeof import('../../stack/hooks/hook-prelude.mts')).blockingStdio();
    const [cmd, root] = process.argv.slice(2);
    const at = path.resolve(root || '.');
    if (cmd === 'scope') { console.log(installScope(at)); process.exit(0); }
    if (cmd === 'mark')
    {
        const claudeDir = path.join(recordCheckout(at).at || at, '.claude');
        if (!markInitialised(claudeDir)) { console.log('initialised: not written - no stamp here; run /alfred-code:init where the project is installed'); process.exit(1); }
        console.log(`initialised: ${readInitialised(stampFile(claudeDir).read)}`);
        process.exit(0);
    }
    if (cmd !== 'state') { console.error('usage: stamp.js state|scope|mark [projectRoot]'); process.exit(2); }
    const state = installState(at);
    console.log(state === 'worktree-of-installed' ? `${state} ${worktreeMain(at)}` : state);
}
if (IS_MAIN) Promise.resolve().then(main).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
