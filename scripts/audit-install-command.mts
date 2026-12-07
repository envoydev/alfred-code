#!/usr/bin/env node
// THE INSTALL AUDIT - a read-only pass over an install's OWN agent config: what the stack or the user
// wired into this project (.mcp.json, the project settings files, AGENTS.md / CLAUDE.md), never the project's
// code. Advisory: it prints rows, fixes nothing and always exits 0 - /alfred-code:validate pastes
// the table and asks at most once.
//
//   node scripts/audit-install.js [<projectRoot>] [--json]
//
// A plugin-route install writes no .mcp.json and no hook wiring of its own: the stack ships no MCP server, and the
// core's hooks are generated into the plugin's own manifest with their timeouts, which the lint holds. What is left to
// audit is what a person, or the copy route, put into the project. The audit itself is the folder audit-install/.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit, printLines } from './audit-install/effects.mts';
import { parseArgs, reportLines } from './audit-install/rows.mts';

const ENTRY_FILE = fileURLToPath(new URL('./audit-install.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

if (IS_MAIN)
{
    const { root, asJson } = parseArgs(process.argv.slice(2));
    printLines(reportLines(audit(path.resolve(root)), asJson));
}
