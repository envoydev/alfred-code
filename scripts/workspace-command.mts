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

import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ws from './install/workspace.mts';
import * as stamp from './install/stamp-command.mts';
import { FLAG } from './workspace-include/constants.mts';
import * as includeFx from './workspace-include/effects.mts';
import * as rt from './install/runtime.mts';
import { compareVersions } from './install/source.mts';
import { FAILED_LINE, answer, failureLines } from './workspace/children.mts';
import { UPDATE_TIMEOUT_MS, cascade, installer, planVerb, sourceArg } from './workspace/cascade.mts';
import { EXIT_CODE, Exit, accountInstructions, arg, bad, children, env, exec, exitFor, ignore, join, parentVerb, register, roleVerb, rootArg, status, unregister, has } from './workspace/verbs.mts';
import type { Out, TreeRow } from './workspace/verbs.mts';

export { renderPlanTable } from './workspace/cascade.mts';

const ENTRY_FILE = fileURLToPath(new URL('./workspace.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
type Carry = ReturnType<typeof ws.keepOnLeave>['carry'];
// Loaded only where a verb needs them, never at the top: install/nested.mts and install/alfred-code-command.mts reach
// stack/hooks/hook-prelude.mts, whose load applies the cwd project's variables to `process.env`, which `role --answer
// leave` then reads (AC15, AC24 of install-workspace.test.mts).
const nestedModule = () => import('./install/nested.mts');
const installerModule = () => import('./install/alfred-code-command.mts');

// ignore-child's three closing lines (W3 Task 7).
const IGNORED_RELEASED = (rel: string) => `workspace: ${rel} ignored - nothing of this workspace reaches it`;
const IGNORED_STAMPED = (rel: string) => `workspace: ${rel} ignored - its exclude rows are written at this root's next update, its disabled-server rows at its own`;
const IGNORED_SWITCH_OFF = (rel: string) => `workspace: ${rel} ignored - its ALFRED_CODE_WORKSPACE is 0, so its update released nothing: it keeps its parent line, and Claude Code still loads this workspace's instruction files there until the switch is on and an update runs there`;
const IGNORED_BELOW_FAILED = (rel: string) => `!! workspace: ${rel} ignored and its own update finished, but a project below it did not (the cascade lines above) - run /alfred-code:update in that project`;
// A cascade's summary line: a failed or skipped project below is a cascade that did not finish (the cascade exits 0); a nested one is not.
const CASCADE_SHORT = /^cascade: done \d+ updated, (\d+) failed, (\d+) skipped/m;
const IGNORED_NO_INSTALL = (rel: string) => `workspace: ${rel} ignored - no install there: the stack sends it nothing; Claude Code still loads this workspace's instruction files, .claude/rules and .mcp.json servers into it until an install there writes the exclude and disabled-server rows`;

// W3 Task 7: a path below this root marked ignored. Each joined child at or below it keeps the values and rules it reads
// from the workspace first [F12], then the mark is written, then each child runs its own update - which releases it - and
// the cascade below it. A refusal or a missing --source writes nothing.
function ignoreChild(out: Out)
{
    const root = rootArg();
    const rel = arg('--add');
    if (rel === undefined) throw bad('ignore-child takes --add <rel>');
    const refused = ws.markRefusal(root, rel, { env, exec });
    if (refused) throw bad(refused);
    const joinedRows = ws.subtree(root, { env, log: out }).filter((r) => r.depth === 1 && r.state === 'ok' && (r.rel === rel || r.rel.startsWith(`${rel}/`)))
        .filter((r) => { const first = ws.chain(r.root, { env, maxDepth: 1 }).members[0]; return first && ws.realKey(first.root) === ws.realKey(root); });
    const source = joinedRows.length ? sourceArg() : '';
    const childEnv = { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR };
    const carries: [TreeRow, Carry, Out][] = [];
    for (const r of joinedRows)
    {
        const say = (l: string) => out(l.replace(/^workspace: /, `workspace: ${r.rel}: `));
        const kept = ws.keepOnLeave(r.root, { env: childEnv, log: say });
        if (kept.why) throw new Exit(EXIT_CODE.failed, `!! workspace: ${r.rel} could not keep its values (${kept.why}) - nothing marked`);
        carries.push([r, kept.carry, say]);
        ws.keepRules(r.root, { env: childEnv, log: say });
    }
    const w = ws.writeWorkspace(root, (m) => ws.addIgnoredChild(m, rel, ws.diskFolds(root)), { log: out });
    if (!w.ok) throw new Exit(exitFor(w.why), `!! workspace: this project's workspace file could not be written (${w.why})`);
    // The mark holds: the loader reads no member for these children now, so what they inherited from a member's mode file is carried into their own.
    for (const [r, carry, say] of carries) ws.carryModes(r.root, carry, { log: say });
    let failed = false;
    for (const r of joinedRows)
    {
        const run = rt.spawnCommand(process.execPath, [installer(source), 'update', '--source', source, '--scope', stamp.installScope(r.root), '--installed-only', '--keep-pins'],
            { cwd: r.root, encoding: 'utf8', stdio: 'pipe', timeout: UPDATE_TIMEOUT_MS });
        const said = String(run.stdout || '');
        if (run.error || run.status !== 0 || FAILED_LINE.test(said))
        {
            for (const l of failureLines(run, said).slice(0, 5)) out(l);
            failed = true;
            out(`!! workspace: ${r.rel} is ignored but its own update did not finish - run /alfred-code:update there`);
            continue;
        }
        // A switch at 0 freezes the workspace part of that update: nothing was released, and nothing below runs.
        if (!ws.workspaceOn({ env, projectRoot: r.root })) { out(IGNORED_SWITCH_OFF(r.rel)); continue; }
        const below = rt.spawnCommand(process.execPath, [ENTRY_FILE, 'cascade', '--root', r.root, '--source', source], { encoding: 'utf8', stdio: 'pipe', timeout: UPDATE_TIMEOUT_MS, env });
        const cascadeSaid = String(below.stdout || '');
        for (const l of cascadeSaid.split('\n').filter(Boolean)) out(l);
        const short = CASCADE_SHORT.exec(cascadeSaid);
        if (below.error || below.status !== 0 || (short && (Number(short[1]) || Number(short[2])))) { failed = true; out(IGNORED_BELOW_FAILED(r.rel)); continue; }
        out(IGNORED_RELEASED(r.rel));
    }
    if (!joinedRows.length)
    {
        // A plain folder holding installed projects that never joined: each of them is named, as a project there would be.
        const folder = path.join(root, ...rel.split('/'));
        const stamped = fs.existsSync(folder) ? ws.stampedUnder(root, folder) : [];
        if (stamped.length) for (const s of stamped) out(IGNORED_STAMPED(s));
        else out(IGNORED_NO_INSTALL(rel));
    }
    if (failed) throw new Exit(EXIT_CODE.failed, '');
}

// --claude and --managed-file are the tests' seams; a real run takes `claude` from PATH and the OS's managed file.
function checkLoadsVerb(out: Out)
{
    const root = rootArg();
    const r = ws.checkLoads({ projectRoot: root, env, claudeBin: arg('--claude', 'claude'), managedFile: arg('--managed-file', ws.managedSettingsFile()) });
    if (r.state === 'skipped') { out(`check-loads: skipped - ${r.why}`); return; }
    out("check-loads: probe run - this project's own hooks ran, as in any session here");
    if (r.state === 'clean') out('check-loads: clean');
    else if (r.state === 'authenticated') out('!! check-loads: the probe authenticated');
    else if (r.state === 'misses') for (const m of r.misses) out(`!! check-loads: ${m} loaded twice - run /alfred-code:update`);
    else out(`!! check-loads: the probe failed - ${r.why}`);
    if (r.left) out(`!! ${r.left}`);
}

// The stack's own files out of an install nested in the root's repository; the checks and the steps are install/nested.mts.
async function removeNestedVerb(out: Out)
{
    const root = rootArg();
    const rel = arg('--path');
    const nested = await nestedModule();
    const checked = nested.check({ root, rel, exec });
    if (checked.why !== undefined) throw bad(checked.why);
    const { SHIPPED_DENY } = await installerModule();
    const code = nested.removeNested({ ...checked, sourceDir: path.join(import.meta.dirname, '..'), shippedDeny: SHIPPED_DENY, out });
    if (code) throw new Exit(code, '');
}

// The feature's own folder holds the rules and the reads and writes (project-structure); this only hands it the command line.
async function includeVerb(out: Out)
{
    const given = Object.values(FLAG).filter(has);
    const result = await includeFx.runInclude({ root: rootArg(), values: Object.fromEntries(given.map((flag) => [flag, arg(flag)])) }, { env, out });
    if (result.code) throw new Exit(result.code, result.line);
}

const VERBS: Record<string, (out: Out) => void | Promise<void>> = { parent: parentVerb, register, unregister, join, role: roleVerb, ignore, children, status, 'account-instructions': accountInstructions, plan: planVerb, answer, cascade, 'check-loads': checkLoadsVerb, 'ignore-child': ignoreChild, include: includeVerb, 'remove-nested': removeNestedVerb };

// Each line is written as it is made: a cascade that outruns its caller's budget leaves the rows it finished.
export async function main(): Promise<number>
{
    const out: Out = (line) => process.stdout.write(`${line}\n`);
    let code = 0;
    try
    {
        const verb = VERBS[process.argv[2] ?? ''];
        if (!verb) throw bad(`unknown verb '${process.argv[2] ?? ''}' - one of ${Object.keys(VERBS).join(', ')}`);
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
    const { releaseVersion } = await installerModule();
    for (const line of ws.olderProjectLines({ conversions: ws.takeConversions(), release: releaseVersion(path.join(import.meta.dirname, '..')), compare: compareVersions, env })) out(line);
    return code;
}

// A failure other than an Exit rejects, and Node prints it and exits 1, as the uncaught throw did.
if (IS_MAIN) void main().then((code) => { process.exitCode = code; });
