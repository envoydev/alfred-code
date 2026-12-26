#!/usr/bin/env node
// What /alfred-code:init does in this project, stated by a script so that the command never infers it.
//
//   node scripts/init-plan.js --installed <plan-out.json> --root <project> [--plugin-root <dir>]
//   node scripts/init-plan.js --mode
//
// `--installed` is the read-back of `update --installed-only --print-plan --plan-out`. The lines:
//
//   machine: <what> - present | missing: <command> | refresh: <command> | blocked: <why> | skip: <why>
//     What the kept plugins need before they can start, in install order, and claude-hud's status line last. The command is the exact
//     one to run; init puts every missing one through one ask. `refresh` replaces claude-hud's own line of a stale shape.
//   capture: <skill> <topic> - run: read <SKILL.md> | done: <output> exists | skip: <why>
//     The awareness parts in their order. init reads the SKILL.md and follows it inline with the topic as its argument, never a
//     Skill call. An output that exists is done: to capture again is the user's call.
//   auto-update: ask <key> | on|off for <key> (<where>) | not asked - <why>
//     Claude Code's auto-update for the stack's marketplace: `ask` while nothing on this account has answered it.
//   unattended: <question> -> <choice>
//     Only with ALFRED_CODE_UNATTENDED=1: the answer to each ask init itself owns.
//
// `--mode` prints two lines for init's first call: `unattended: on|off`, and `leftovers: none | <folder> (<names>)`.
// Exit 0 with the plan, 2 on an --installed file it cannot read or a plan it cannot make.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isUnattended } from './core/unattended.mts';
import { EXIT, FLAG } from './init-plan/constants.mts';
import { leftovers, modesOf, plan, readInventory } from './init-plan/effects.mts';
import { render, unattended } from './init-plan/lines.mts';
import type { Inventory } from './init-plan/types.mts';
import { errorText } from './core/values.mts';

export { shownPath } from './init-plan/captures.mts';
export { CAPTURES, DESTRUCTIVE_MACHINE } from './init-plan/constants.mts';
export { plan } from './init-plan/effects.mts';
export { render, unattended } from './init-plan/lines.mts';

const ENTRY_FILE = fileURLToPath(new URL('./init-plan.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);

function flagIn(argv: readonly string[], name: string): string | undefined
{
    const at = argv.indexOf(name);
    return at < 0 ? undefined : argv[at + 1];
}

function planLines(inv: Inventory, root: string, pluginRoot: string): string[]
{
    const planned = plan({ inv, root, pluginRoot });
    return [...render(planned), ...(isUnattended() ? unattended({ ...planned, ...modesOf(root) }) : [])];
}

function main(argv: readonly string[]): number
{
    if (argv.includes(FLAG.mode))
    {
        console.log(`unattended: ${isUnattended() ? 'on' : 'off'}`);
        console.log(`leftovers: ${leftovers()}`);
        return EXIT.ok;
    }
    const file = flagIn(argv, FLAG.installed);
    let inv: Inventory;
    try { inv = readInventory(file); }
    catch (error)
    {
        console.error(`init-plan: cannot read --installed ${file || '(missing)'} (${errorText(error)}) - it is update --installed-only --print-plan --plan-out's file`);
        return EXIT.usage;
    }
    try { for (const line of planLines(inv, path.resolve(flagIn(argv, FLAG.root) || process.cwd()), flagIn(argv, FLAG.pluginRoot) || '')) console.log(line); }
    catch (error)
    {
        console.error(`init-plan: ${errorText(error)}`);
        return EXIT.usage;
    }
    return EXIT.ok;
}

if (IS_MAIN)
{
    // Required here, not imported: the prelude applies the project's variables and blocks stdio as it loads, which only the CLI wants.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exitCode = main(process.argv.slice(2));
}
