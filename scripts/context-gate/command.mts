#!/usr/bin/env node
// THE CONTEXT GATE of /alfred-code:configure and /alfred-code:validate: should the walk ask to move to a fresh session?
//
//   node scripts/context-gate.js --walk configure|validate
//
// It prints ONE line: `context: <n>k, trigger <trigger> - ask|skip` (this session's last reply against the trigger the
// fresh-session hook uses), `context: earlier guided walk - ask` (validate only), `context: unreadable - skip` or
// `context: off - skip`. The figure is read from the session's own transcript, found by `CLAUDE_CODE_SESSION_ID`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LINE_UNREADABLE, USAGE_HELP } from './constants.mts';
import { gather, printLine, printPlain } from './effects.mts';
import { gateLine, parseWalk } from './measure.mts';

const ENTRY_FILE = fileURLToPath(new URL('../context-gate.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

// A gate that cannot read its figure skips: an ask with no measurement behind it is the failure it replaced.
export function run(argv: readonly string[]): number
{
    const walk = parseWalk(argv);
    if (walk === null)
    {
        console.error(USAGE_HELP);
        return 2;
    }
    try { printLine(gateLine(gather(walk, process.env, process.cwd()))); }
    catch { printPlain(LINE_UNREADABLE); }
    return 0;
}

if (IS_MAIN) process.exitCode = run(process.argv.slice(2));
