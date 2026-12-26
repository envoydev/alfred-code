#!/usr/bin/env node
// The local CI gate: the lint and test workflows run here, on all three operating systems, before a
// push spends a CI run on them.
//
// Why it exists: CI is the only place the Windows leg ran, so a Windows-only failure surfaced 10-30
// minutes after a push and cost a fix-push-wait cycle each time. Here the legs run on one machine against the
// COMMITTED tree, checked out the way ci.yml checks it out. The mac and linux legs run in parallel; the win leg
// wakes and stages the VM beside them, and its run waits for both, so it has the host's cores to itself:
//   mac    native, on the Node major ci.yml pins (found under nvm or Homebrew; else the current node, flagged)
//   linux  a `node:<major>` container, as its unprivileged `node` user (a runner is not root)
//   win    a Parallels VM through `prlctl exec` as SYSTEM - elevated like a runner, which may create
//          symlinks, and reachable before anyone logs on - the bundle passed over a host shared folder;
//          the VM is started or resumed for the run and put back the way it was found
// Each leg runs `scripts/gate-leg.mts` (checkout, npm install, lint, test) and passes only when tests
// actually ran and none failed - see that file for the verdict.
//
// A pass is stamped per commit (`<git dir>/alfred-gate/pass/<sha>.json`), so a push right after a
// manual gate does not run it twice. Logs: `<git dir>/alfred-gate/logs/`.
//
//   npm run gate [-- --legs mac,linux,win] [--ref <rev>] [--force] [--keep] [--tests <file,...>]
// --tests runs only those test files on each leg (a VM-only failure read in minutes, not a 40-minute run); such a
// partial run never skips on a commit's pass stamp and never writes one.
//   node scripts/gate.mts --pre-push <remote> <url>     (the pre-push hook; reads the ref lines on stdin)
//   node scripts/gate.mts --install-hook | --uninstall-hook
// Local config (never tracked): `git config gate.windowsVm '<Parallels VM name>'`, `git config gate.legs mac,linux`;
// GATE_LEGS and GATE_WINDOWS_VM override them for one run.
import { existsSync, realpathSync } from 'node:fs';
import { gateCommand } from './gate/command.mts';
import { EXIT } from './gate/constants.mts';
export { parseArgs, readPrePush } from './gate/args.mts';
export { configuredLegs } from './gate/command.mts';
export { LEGS, RESTORE, WAKE } from './gate/constants.mts';
export { installHook, uninstallHook } from './gate/hook.mts';
export { takeLock } from './gate/effects.mts';
export { ciNodeMajor, vmShare, winPaths } from './gate/host.mts';
export { findNode, runProcess } from './gate/leg-effects.mts';
export { cleanEnv, legVerdict, nodeSkew, skipsOnStamp, stampsPass } from './gate/verdict.mts';
export { downReason, isolated, restoreVm } from './gate/vm-effects.mts';

// The hook prelude puts a project's variables into process.env as it loads, so only the command's own process loads it.
async function start(): Promise<void>
{
    const { blockingStdio } = await import('../stack/hooks/hook-prelude.mts');
    blockingStdio();
    try { process.exit(await gateCommand(process.argv.slice(2))); }
    catch (err) { console.error(`alfred-gate: ${(err instanceof Error && err.message) || String(err)}`); process.exit(EXIT.error); }
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) void start();
