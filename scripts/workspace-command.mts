#!/usr/bin/env node
// workspace.js - the workspace layering verbs init, update, configure, status and uninstall call, one per job:
//
//   parent      the stamped folder above, and whether this project may join it
//   register    the join itself: the parent's `child` line first, then this project's `parent` line
//   unregister  both lines out again
//   join        rescan's answer - `join` joins as the role ask's Child does, `none` writes `role standalone`
//   role        the project's role and its ask (`--when init|update|configure`), or one `--answer` applied
//   ignore      one `ignore <category> <name>` line in or out
//   children    the direct children, `ok` or `gone`, for uninstall
//   status      the role, the parent, the own, ignored and inherited lines, the ancestor docs and memory read, the last load check, the variables'
//               notes and the secrets chain's keys by source
//   account-instructions  D5's account key: check, apply, decline or remove
//   plan        update's cascade, before it runs: each project's row, projected add and drop, and its own asks
//   answer      one project's answers to those asks, merged into the answers file the cascade reads
//   cascade     the update itself, every child top-down from its parent's read-back - a failed parent skips its subtree;
//               with --hold (the user's 'only this project') nothing runs and every project below is named held
//   check-loads the exclude check: one logged-out `claude -p` here, naming every ancestor file that loaded twice
//   include     which joined children this root includes and which it sets aside, and what it keeps for the set-aside ones
//   ignore-child  a path below this root marked ignored: its joined children keep their values and sent rules, then run their own update
//   remove-nested  --path <rel>: the stack's own files out of an install in a plain subfolder of this git repository - only what
//                 that folder's own stamp records; never the root's install, the account, the plugins or git's exclude file
//
// Exit 0 on success, 2 with a `!!` line on bad input, 3 when the parent's file is locked, 1 when a write failed.

//
// The parts live in workspace/ (one file per larger verb) and workspace-include/: this file is the entry and its verb table.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareVersions } from './install/source.mts';
import * as ws from './install/workspace.mts';
import { accountInstructions } from './workspace/account-instructions.mts';
import { answer } from './workspace/answer.mts';
import { Exit, bad } from './workspace/arguments.mts';
import { cascade } from './workspace/cascade.mts';
import { SNAPSHOT_ROOT, env, loadInstaller } from './workspace/effects.mts';
import { ignoreChild } from './workspace/ignore-child.mts';
import { planVerb } from './workspace/plan.mts';
import { status } from './workspace/status.mts';
import type { Out, Verb } from './workspace/types.mts';
import { checkLoads, children, ignore, include, join, parentVerb, register, removeNested, roleVerb, unregister } from './workspace/verbs.mts';

const ENTRY_FILE = fileURLToPath(new URL('./workspace.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const VERBS: Record<string, Verb> = {
    parent: parentVerb, register, unregister, join, role: roleVerb, ignore, children, status, 'account-instructions': accountInstructions,
    plan: planVerb, answer, cascade, 'check-loads': checkLoads, 'ignore-child': ignoreChild, include, 'remove-nested': removeNested,
};

// Each line is written as it is made: a cascade that outruns its caller's budget leaves the rows it finished.
export async function main(): Promise<number>
{
    const out: Out = (line) => process.stdout.write(`${line}\n`);
    let code = 0;
    try
    {
        const name = process.argv[2] ?? '';
        const verb = Object.hasOwn(VERBS, name) ? VERBS[name] : undefined;
        if (!verb) throw bad(`unknown verb '${name}' - one of ${Object.keys(VERBS).join(', ')}`);
        await verb(out);
    }
    catch (e)
    {
        if (!(e instanceof Exit)) throw e;
        if (e.message) out(e.message);
        code = e.code;
    }
    // workspace.json: each project an older release would now misread, the records this verb converted - against the
    // snapshot the CLI runs from.
    const { releaseVersion } = await loadInstaller();
    for (const line of ws.olderProjectLines({ conversions: ws.takeConversions(), release: releaseVersion(SNAPSHOT_ROOT), compare: compareVersions, env })) out(line);
    return code;
}

// A failure other than an Exit rejects, and Node prints it and exits 1, as the uncaught throw did.
if (IS_MAIN) void main().then((code) => { process.exitCode = code; });
