#!/usr/bin/env node
// THE PERMISSION MODE of /alfred-code:configure (steps 9 and 11): the read of the two scope files and the one-key write.
//
//   node scripts/permission-mode.js show --root .
//   node scripts/permission-mode.js set --root . <default|plan|acceptEdits|dontAsk>
//
// `show` prints `account: <mode|unset> · project: <mode|unset>` - the account's `permissions.defaultMode` from
// `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json` and the project's from `.claude/settings.local.json` - and no other value of either
// file. `set` merges only `permissions.defaultMode` into `.claude/settings.local.json`; it never writes the account file or `settings.json`.
// A mode outside the set exits 2; `auto` or `bypassPermissions` (account only) and a project file that is no JSON object exit 1,
// nothing written.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { USAGE } from './constants.mts';
import { setMode, showModes } from './effects.mts';
import { parseCommand } from './mode.mts';

const ENTRY_FILE = fileURLToPath(new URL('../permission-mode.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

export function run(argv: readonly string[], env: Record<string, string | undefined> = process.env): number
{
    const command = parseCommand(argv);
    if (command === null)
    {
        console.error(USAGE);
        return 2;
    }
    try { console.log(command.kind === 'show' ? showModes(command.root, env) : setMode(command.root, command.mode)); }
    catch (err)
    {
        console.error(`permission-mode: ${(err as Error).message}`);
        return 1;
    }
    return 0;
}

if (IS_MAIN) process.exitCode = run(process.argv.slice(2));
