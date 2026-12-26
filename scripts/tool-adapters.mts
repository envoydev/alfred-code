#!/usr/bin/env node
// THE ADAPTER TABLE IS BUILT (tool preferences, phase 1). meta/tool-adapters.json is the one hand-edited home of each
// known MCP server type: how a registration is recognised (the server name an earlier release shipped it under, a launch
// package, a git source path, a URL host), which of its tools serve each job, and which edit files or act outward. meta/ is never installed,
// so the capture skill and the hooks read a built copy beside the skill's scripts, with each type's pinned version and
// full tool list folded in from meta/mcp-tools.json - a known type at its pin is then read from the table and never
// started. The stack ships no server since 2.10.1, so a type serves what the record's add-back launch serves: its whole
// pin, less a row's `off` list - the tools its upstream context turns off (serena's `claude-code`, whose sha256 the row's
// `upstream` field records for refresh-mcp-pins.mts's gate). Lint check 66 fails a stale copy, and a job or edit tool the
// server lacks.
//   node scripts/tool-adapters.mts            report drift (exit 1 on any)
//   node scripts/tool-adapters.mts --write    rewrite the built copy
import { existsSync, realpathSync } from 'node:fs';
import { SHIPPED_REL } from './tool-adapters/constants.mts';
import { drift, writeShipped } from './tool-adapters/effects.mts';
import { errorText } from './core/values.mts';

export { META, SHIPPED } from './tool-adapters/constants.mts';
export { build, drift } from './tool-adapters/effects.mts';

// Loading hook-prelude sets the project's variables on process.env and makes stdout block: a step for the CLI alone, never
// for lint-skills or the tests, which import this file.
async function main(): Promise<number>
{
    const { blockingStdio } = await import('../stack/hooks/hook-prelude.mts');
    blockingStdio();
    if (process.argv.includes('--write'))
    {
        try { writeShipped(); }
        catch (err) { console.error(`tool-adapters: ${errorText(err)}`); return 1; }
        console.log(`tool-adapters: ${SHIPPED_REL} written`);
        return 0;
    }
    const found = drift();
    for (const finding of found) console.log(finding);
    console.log(found.length ? `tool-adapters: ${found.length} finding(s)` : 'tool-adapters: the built copy matches meta/tool-adapters.json');
    return found.length ? 1 : 0;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
    void main().then((code) => process.exit(code));
