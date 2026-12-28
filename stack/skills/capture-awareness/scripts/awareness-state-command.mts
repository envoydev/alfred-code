#!/usr/bin/env node
// awareness-state-command.mts - the scripted half of /capture-awareness in ONE node pass: the precheck, the full
// inventory with a printed COUNT per layer (skills, seats, rules, MCP, plugins), the LIVE `claude mcp list`, the
// MCP routing rows, and with --write <docs-path>/awareness/AGENTS-AWARENESS.md composed from the agents reference's
// copy target, the compare, the write on differs, the post-write verify and the report lines; with --rule the
// generated .claude/rules/alfred-awareness.md, one @ import per awareness doc, and the removal of the rules it
// supersedes; with --state the chain ask's one line per part. Node built-ins only - no install, no network, and no
// per-skill fork (the shell loop it replaces measured 4m13s on Git Bash).
//
// Usage, from the project root:
//   node .claude/skills/capture-awareness/scripts/awareness-state.js --write [--refresh]
//   node .../awareness-state.js --rule                           the awareness rule, after the parts ran
//   node .../awareness-state.js --state                          one line per part, for the chain ask; always exits 0
//   node .../awareness-state.js                                  the inventory alone, nothing written
//   node .../awareness-state.js --body <composed-doc-file|->      the compare verdict for a hand-composed body
//   node .../awareness-state.js --verify <doc-file>              exits 1 on failure
//   --refresh         write over an empty precheck (the user asked, or the plugin state moved)
//   --project <dir>   the project root (default: the current directory)
//
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argOf, readText } from './awareness-io.mts';
import { report } from './awareness-inventory.mts';
import { compare, verify, writeRule } from './awareness-write.mts';
import { writeAwarenessRule } from './awareness-rule.mts';
import { printState } from './awareness-chain.mts';

// The exports other files read, kept here so no importer changes.
export { RUN_BOOK_NAMES } from './awareness-constants.mts';
export { runBookOf } from './awareness-io.mts';
export { projectKey, parsePluginList } from './awareness-probes.mts';
export { crossCheckPlugins, pluginEntries } from './awareness-listings.mts';
export { routingMap, dataRoot } from './awareness-routing.mts';
export { routingRow, pluginRoutingRow } from './awareness-routing-rows.mts';
export { docsRoot } from './awareness-project.mts';
export { MAP_LINE } from './awareness-rule-constants.mts';
export { awarenessImport } from './awareness-rule-text.mts';
export { composeAwarenessRule, writeAwarenessRule } from './awareness-rule.mts';

const ENTRY_FILE = fileURLToPath(new URL('./awareness-state.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

declare global
{
    // The stream handle blockingStdio reads, which Node has and its typings leave out.
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

// The comment block this file opens with, as the help text.
function helpText(): string
{
    const lines = (readText(import.meta.filename) || '').split(/\r?\n/);
    const head = lines.slice(lines.findIndex((l) => l.startsWith('//')));
    const end = head.findIndex((l) => !l.startsWith('//'));
    return head.slice(0, end === -1 ? head.length : end).map((l) => l.replace(/^\/\/ ?/, '')).join('\n').trimEnd();
}

function main(): number
{
    if (process.argv.includes('--help') || process.argv.includes('-h'))
    {
        console.log(helpText());
        return 0;
    }
    const projectRoot = path.resolve(argOf('--project') || process.cwd());
    const ruleArg = argOf('--verify');
    if (process.argv.includes('--verify') && !ruleArg) { console.log('--verify needs a doc file path'); return 2; }
    if (ruleArg) return verify(projectRoot, ruleArg);
    const bodyArg = argOf('--body');
    if (process.argv.includes('--body') && !bodyArg) { console.log('--body needs a file path (or `-` for stdin)'); return 2; }
    if (bodyArg) return compare(projectRoot, bodyArg);
    if (process.argv.includes('--state')) return printState(projectRoot);
    if (process.argv.includes('--rule')) return writeAwarenessRule(projectRoot).code;
    if (process.argv.includes('--write')) return writeRule(projectRoot, process.argv.includes('--refresh'));
    return report(projectRoot);
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

if (IS_MAIN)
{
    blockingStdio();
    process.exitCode = main();
}
