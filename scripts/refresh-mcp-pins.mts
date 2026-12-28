// THE MCP VERSION PINS - resolved deliberately, never during an install.
//
// Until Phase 6 the installer asked npm and PyPI for `latest` on every run and wrote the answer
// into .mcp.json, so two installs a week apart silently ran different server code from the same
// stack release. A plugin entry is static JSON in the marketplace, so there is no install-time step
// to ask in - and that is the better contract anyway: a pin moves when someone commits a move.
//
//   node scripts/refresh-mcp-pins.mts            # report what would change, write nothing
//   node scripts/refresh-mcp-pins.mts --write    # resolve and write meta/mcp-pins.json and meta/mcp-tools.json
//   node scripts/refresh-mcp-pins.mts --write --only mobile-control   # resolve the named npm rows alone
//
// `--only <name>[,<name>]` resolves and lists the named servers and keeps every other pin, tool list and the
// `refreshed` day as committed - how a server joins the catalog without moving the others. A uvx (PyPI) row is
// refused there: its pin must not be newer than the shared cut-off, which only a whole refresh moves.
//
// AN NPM ROW'S OWN DAY (audit 2026-10-14, PL4). An npx package pins only its top version, and its dependencies' caret
// ranges float, so its launcher holds npm to `npm_config_before=<day>T23:59:59Z` - npx honours it for the whole tree
// (measured on npm 11.6.1). The shared `refreshed` day cannot serve there: an --only pin is newer than it, and npm
// refuses an exact version published after `before` (ETARGET). So every npm row the run checked carries its own
// `refreshed` (today), and a row it kept or could not reach keeps the day it had.
//
// Offline or a dead registry is NOT a failure: the row keeps the pin it had, and the report says
// which ones could not be checked. A row that never resolved carries `null`, which the generator
// reads as 'ship unpinned' - the same fallback the installer had.
//
// THE SERENA GATE (R7). The record's add-back line launches serena with its own upstream `claude-code` context, and
// meta/tool-adapters.json's serena row lists the tools that context turns off (`off`) and records the upstream file's
// sha256 (`upstream`), so the table lists what that server serves. A later serena could change the context, so a
// navigation bump goes through only when the new release's claude-code.yml hashes the same; otherwise the pin stays, the
// report says REFUSED and the run exits 1 - re-check the row's `off` list against the new context, record its hash,
// and refresh again.
//
// THE TOOL LISTS (M31). --write also records each pinned server's tool names in meta/mcp-tools.json, which the adapter
// table folds in - the known server types' tools. The stack ships no server since 2026-10-24, so no check holds a
// shipped spelling to a list any more. A server this machine cannot list keeps its committed list (NOT CHECKED).
// A navigation tool absent from the committed list prints '!! navigation: new tool <name>': the claude-code.yml
// hash proves the context file, not that serena added no editing tool.
//
// The code is in scripts/refresh-mcp-pins/; this module runs its command and hands on what the tests import.
import { existsSync, realpathSync } from 'node:fs';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { main } from './refresh-mcp-pins/command.mts';
export { admits, newestFor } from './refresh-mcp-pins/versions.mts';
export { main };

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { console.error(err); process.exit(1); });
}
