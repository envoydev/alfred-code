#!/usr/bin/env node
// THE SEATS' TOOL LINES ARE GENERATED (2026-10-14, the user's ruling after the seat-listing probe). The dispatcher lists
// every enabled seat as `- <plugin>:<seat>: <description> (Tools: <tools>)` in every session's first call, the `tools:`
// value verbatim - and 92% of the 44 seats' 21.5K characters there were MCP tool names, each repeating a 41-55
// character `mcp__plugin_<n>_<n>__` prefix. A whole-server grant (`mcp__<server>`, which
// code.claude.com/docs/en/sub-agents writes `mcp__<server>__*`) is listed as written, never expanded, and
// `disallowedTools` is not listed at all (measured live on a plugin seat and a plugin server, 2026-10-14) - so each seat now grants one `mcp__plugin_<n>_<n>` per server and removes the tools of
// that server it must not hold, which leaves every seat's effective tool set exactly what it was.
//
// meta/seat-tools.json is the one home of what each seat holds, in short form, in the order it is listed:
//   `Read`              a built-in tool
//   `<server>:<tool>`   one tool of a stack MCP server (`alfred-memory:memory_store`)
//   `<server>:*`        every tool of that server, today's and a later pin's
//   `<server>:!<tool>`  ... except this one (only beside `<server>:*`)
// A server named tool by tool is granted whole and every other tool its pinned list holds (meta/mcp-tools.json) is
// removed - so a tool a pin bump adds reaches no such seat until the file names it. The seat file's `tools:` and
// `disallowedTools:` lines are this script's output: `--write` rewrites them, lint check 63 fails on a drift.
//   node scripts/seat-tools.mts            report drift (exit 1 on any)
//   node scripts/seat-tools.mts --write    rewrite the seats' two lines from meta/seat-tools.json
import { existsSync, realpathSync } from 'node:fs';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { run } from './seat-tools/command.mts';

export { REGISTERED_SERVER } from './seat-tools/constants.mts';
export { INTENT_FILE, drift, effectiveTools, generate, navigationGrants, navigationTools, writeAll } from './seat-tools/effects.mts';
export { linesOf, rewrite, roleOf } from './seat-tools/grants.mts';

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    process.exit(run(process.argv.slice(2)));
}
