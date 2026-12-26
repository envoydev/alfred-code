#!/usr/bin/env node
// tools-command.mts - the scripted half of /capture-preferences tools: the tools doc (TOOLS-PREFERENCES.md - which tools each job
// uses first, what each is for, which servers stay with the main session), this machine's inventory of every tool it
// reaches, the order each session and seat is told at its start, and the inventory's refresh on update. The doc is the
// user's decisions and may be committed; the inventory is this machine's facts and never is. The hooks
// (preferences-session-push.mts) and the installer (scripts/install/docs-preferences.mts) load this file from the snapshot.
//
// Usage, from the project root:
//   node .claude/skills/capture-preferences/scripts/tools.js lint      the doc against the adapter table and the inventory
//   node .../tools.js next                                             the id a new entry takes
//   node .../tools.js inventory [--session-tools <file>] [--label <prefix>=own:<label>]...
//                     every MCP server this project reaches and its tools, written to <data root>/state/tools-inventory.json
//   node .../tools.js order [--seat <agent file>]                      the start line the main session, or that seat, is sent
//   node .../tools.js validate                                         the `!! tools:` rows validate prints
//   node .../tools.js refresh                                          the inventory re-read where its registrations changed (update)
//   node .../tools.js lsp [--changed-only]                             whether a language server covers this project, checked again (update)
//   node .../tools.js modes [--lsp] [--memory default|docs|custom]     the memory and tool-order lines of init, configure and status
//   --project <dir>   the project root (default: the current directory)
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopAll } from './mcp-client.mts';
import { coverageLine } from './lsp-coverage-report.mts';
import { TOOLS_DOC } from './tools-constants.mts';
import { readText, shown } from './preferences-io.mts';
import { nextToolsId } from './tools-doc-rules.mts';
import { findToolsDoc, lintToolsDoc, readToolsDoc } from './tools-prefs-doc.mts';
import { inventoryPath, readInventory, usableInventory, writeInventory } from './tools-registrations.mts';
import { takeInventory } from './tools-inventory.mts';
import { refreshInventory } from './tools-refresh.mts';
import { toolsLine } from './tools-order.mts';
import { validateRows } from './tools-validate.mts';
import { checkLsp } from './tools-lsp-check.mts';
import { modeLines } from './tools-mode-lines.mts';

// The exports other files read, kept here so no importer changes.
export { SUGGEST_LINE, TOOLS_CAP, TOOLS_FIELD, TOOLS_LINE_CAP } from './tools-constants.mts';
export { hookEngine, readAdapters } from './tools-base.mts';
export { readToolsDoc, parseToolsDoc, lintToolsDoc } from './tools-prefs-doc.mts';
export { nextToolsId } from './tools-doc-rules.mts';
export { inventoryPath, readInventory, writeInventory, accountFileOf, registrations, managedSettingsFile, enabledPlugins, disabledMcpjsonServers } from './tools-registrations.mts';
export { classify, registrationHash, prefixOf } from './tools-classify.mts';
export { takeInventory, secretsLines } from './tools-inventory.mts';
export { refreshInventory } from './tools-refresh.mts';
export { seatReach } from './tools-ranks.mts';
export { mainReach, startLine, orderFor, toolsLine, jobOrder } from './tools-order.mts';
export { memoryMode, memoryOffIn } from './tools-memory.mts';
export { memoryPlanLines, memoryStartLine } from './tools-docs-memory.mts';
export { wantsSuggest, markSuggested, suggestOnce } from './tools-suggest.mts';
export { pluginAgentFile } from './tools-agent-file.mts';
export { modeLines } from './tools-mode-lines.mts';
export { validateRows } from './tools-validate.mts';

const ENTRY_FILE = fileURLToPath(new URL('./tools.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// ---------------------------------------------------------------- the command line

function lintCommand(projectRoot: string): number
{
    const found = findToolsDoc(projectRoot);
    if (found && found.skipped) { console.log(`tools: ${found.rel} is ${found.why} - not read; the stack's defaults apply`); return 1; }
    if (!found) { console.log(`tools: no ${TOOLS_DOC} - the stack's defaults apply`); return 0; }
    const { problems, notes } = lintToolsDoc(found.text, { inventory: usableInventory(readInventory(projectRoot)) });
    for (const p of problems) console.log(`${found.rel}: ${p}`);
    for (const n of notes) console.log(`note: ${n}`);
    console.log(problems.length ? `tools: ${problems.length} problem(s)` : 'tools: ok');
    return problems.length ? 1 : 0;
}

async function inventoryCommand(projectRoot: string, sessionFile: string | undefined, labelArgs: string[]): Promise<number>
{
    const labels: Record<string, string> = {};
    for (const a of labelArgs)
    {
        const m = /^(mcp__[^=]+__)=(own:[a-z0-9][\w-]*)$/.exec(a);
        if (!m) { console.error(`tools: --label takes <prefix>=own:<label>, not '${a}'`); return 2; }
        labels[m[1] as string] = m[2] as string;
    }
    const sessionTools = sessionFile ? String(readText(sessionFile) || '').split(/[\s,]+/).filter(Boolean) : [];
    const { inventory, lines } = await takeInventory({ projectRoot, sessionTools, labels, previous: usableInventory(readInventory(projectRoot)) });
    for (const l of lines) console.log(l);
    writeInventory(projectRoot, inventory);
    console.log(`tools: inventory written - ${shown(projectRoot, inventoryPath(projectRoot))}`);
    return 0;
}

async function refreshCommand(projectRoot: string): Promise<number>
{
    const { lines } = await refreshInventory({ projectRoot });
    for (const l of lines) console.log(l);
    return 0;
}

function main(argv: string[]): number | Promise<number>
{
    const [cmd, ...rest] = argv;
    const value = (name: string): string | undefined => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
    const values = (name: string): string[] => rest.flatMap((a, i) => (a === name && rest[i + 1] !== undefined ? [rest[i + 1] as string] : []));
    const projectRoot = path.resolve(value('--project') || process.cwd());
    if (cmd === 'lint') return lintCommand(projectRoot);
    if (cmd === 'inventory') return inventoryCommand(projectRoot, value('--session-tools'), values('--label'));
    if (cmd === 'order')
    {
        const seatFile = value('--seat');
        const seat = seatFile ? { frontmatter: readText(path.resolve(seatFile)) || '' } : null;
        const text = toolsLine({ projectRoot, seat });
        if (text) console.log(text);
        return 0;
    }
    if (cmd === 'refresh') return refreshCommand(projectRoot);
    if (cmd === 'modes')
    {
        // --lsp: the check re-run first; status leaves it out, being read-only.
        if (rest.includes('--lsp')) checkLsp(projectRoot);
        for (const line of modeLines({ projectRoot, memory: value('--memory') || null })) console.log(line);
        return 0;
    }
    if (cmd === 'lsp')
    {
        // --changed-only: the installer's call, quiet on a re-run that found what the last one did.
        const { result, changed } = checkLsp(projectRoot);
        if (result && (changed || !rest.includes('--changed-only'))) console.log(coverageLine(result));
        return 0;
    }
    if (cmd === 'validate')
    {
        for (const row of validateRows(projectRoot)) console.log(row);
        return 0;
    }
    if (cmd === 'next')
    {
        const doc = readToolsDoc(projectRoot);
        console.log(`Next: ${nextToolsId(doc ? doc.text : '')}`);
        return 0;
    }
    console.error('usage: tools.js lint | next | inventory [--session-tools <file>] [--label <prefix>=own:<label>] | order [--seat <file>] | validate | refresh | lsp [--changed-only] | modes [--lsp] [--memory default|docs|custom]  [--project <dir>]');
    return 2;
}

if (IS_MAIN)
{
    // A refresh the update stops at its cap, or a capture the user interrupts, takes the servers it is listing with it -
    // each leads a process group of its own - then dies of the signal as it would have.
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { stopAll(); process.kill(process.pid, signal); });
    // A rejection here is a bug, not an outcome: Node's own report of it, with its stack, is the message and the exit 1.
    void Promise.resolve(main(process.argv.slice(2))).then((code) => { process.exitCode = code; });
}
