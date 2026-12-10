// The Windows leg.
import fs from 'node:fs';
import path from 'node:path';
import { runAfterOthers } from './after-others.mts';
import { WIN_NODE, WIN_STAGE } from './constants.mts';
import { failureLine } from './failure-line.mts';
import { versionParts } from './versions.mts';
import { stageScript } from './win-stage.mts';
import { guestWorkers } from './workers.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { Context, LegRun, VmInfo } from './run-types.mts';
import { tryGit, fmtMs } from './util.mts';
import { vmInfo, isolated, prlAsync, restoreVm, waitForExec, findWinNode, prl, guestBoot, downReason } from './vm.mts';
import { vmShare, winPaths } from './host.mts';
import { WAKE, RESTORE, VM_READY_MS } from './run-constants.mts';
import { copyLeg, writeLegFiles } from './legs.mts';
import { runProcess } from './leg-process.mts';

export async function legWin(ctx: Context): Promise<LegRun>
{
    const vm = process.env.GATE_WINDOWS_VM || tryGit(ctx.root, ['config', '--get', 'gate.windowsVm']);
    if (!vm) return { reasons: [`no Windows VM set - git config gate.windowsVm '<Parallels VM name>', or drop the leg with --legs`] };
    if (!rt.which('prlctl')) return { reasons: ['prlctl (Parallels Desktop) is not installed'] };
    let info: VmInfo;
    try { info = vmInfo(vm); }
    catch (caught) { return { reasons: [`no Parallels VM '${vm}' (${failureLine(caught)})`] }; }
    if (isolated(info)) return { reasons: [`VM '${vm}' is isolated from the Mac, so prlctl exec cannot reach it - pick another VM with git config gate.windowsVm`] };
    const share = vmShare(info);
    if (!share) return { reasons: [`VM '${vm}' has no read-write host shared folder to pass the bundle through`] };
    const state = String(info.State || '').toLowerCase();
    const wake = WAKE[state];
    const restore = RESTORE[state];
    if (wake && restore)
    {
        console.log(`  [win] ${wake} '${vm}' (found ${state}; put back after the run)`);
        try { await prlAsync([wake, vm], 180000); }
        catch (caught) { return { reasons: [`could not ${wake} '${vm}': ${failureLine(caught)}`] }; }
        ctx.cleanups.push(() => {
            console.log(`  [win] ${restore} '${vm}'`);
            const problem = restoreVm(vm, restore);
            if (problem) console.log(`  [win] ${problem}`);
        });
    }
    else if (state !== 'running') return { reasons: [`VM '${vm}' is ${state || 'in an unknown state'}`] };
    if (!(await waitForExec(vm)))
        return { reasons: [`'${vm}' accepted no command within ${fmtMs(VM_READY_MS)} - it needs Parallels Tools running, and isolation from the Mac turned off`] };
    const winNode = process.env[WIN_NODE.env] || tryGit(ctx.root, ['config', '--get', WIN_NODE.config]) || (await findWinNode(vm, ctx.nodeMajor));
    if (!winNode) return { reasons: [`no Node ${ctx.nodeMajor || ''} found in '${vm}' (SYSTEM's PATH, Program Files, each user's nvm) - install it, or git config ${WIN_NODE.config} '<path to node.exe>'`] };
    const { winId, work, leg, sweep: sweepGlob, hostDir, guestDir } = winPaths(ctx.id, share);
    // Killing prlctl on the Mac leaves the run going in the VM: a timeout or Ctrl-C ends the guest
    // tree too and removes its work dir. Encoded, because prlctl exec drops quotes inside an argument.
    const guestKill = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${winId}*' } | ForEach-Object { taskkill /F /T /PID $_.ProcessId | Out-Null }; `
        + `Remove-Item -Recurse -Force -ErrorAction SilentlyContinue '${work}'`;
    const onKill = () => {
        try { prl(['exec', vm, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(guestKill, 'utf16le').toString('base64')], { timeout: 60000 }); }
        catch { /* the VM is going down anyway */ }
    };
    fs.mkdirSync(hostDir, { recursive: true });
    ctx.cleanups.push(() => fs.rmSync(hostDir, { recursive: true, force: true }));
    fs.copyFileSync(ctx.bundle, path.join(hostDir, 'repo.bundle'));
    copyLeg(hostDir);
    // SYSTEM's own temp dir is the Windows one nothing cleans: the run's temp sits in its work dir
    const concurrency = guestWorkers(ctx.winWorkers, info.Hardware?.cpu?.cpus as number);
    writeLegFiles(hostDir, 'win', { ...ctx.legCfg, concurrency, bundle: `${leg}\\${WIN_STAGE.bundle}`, work, tempDir: true });
    // one gate per machine, so a run dir already there is a dead run's (the VM went down under it) - only inside gate\
    const stage = stageScript({ sweep: sweepGlob, guestDir, leg });
    try { await prlAsync(['exec', vm, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(stage, 'utf16le').toString('base64')], 300000); }
    catch (caught) { return { reasons: [`could not copy the leg's files from the share into ${leg}: ${failureLine(caught)}`] }; }
    // The VM was woken and staged above while the other legs ran; only the run waits for them, and its timer starts with it.
    let bootBefore = '';
    const r = await runAfterOthers({
        leg: 'win', others: ctx.legs.filter(l => l !== 'win'), finished: () => ctx.othersDone('win'), say: console.log,
        start: async () => {
            bootBefore = await guestBoot(vm);
            return runProcess('win', 'prlctl', ['exec', vm, winNode, `${leg}\\${WIN_STAGE.legScript}`, `${leg}\\${WIN_STAGE.config}`],
                { env: ctx.cleanEnv(process.env), log: ctx.log('win'), onKill });
        },
    });
    const down = await downReason(vm, r, bootBefore);
    if (down) return { ...r, reasons: [down] };
    const major = versionParts(r.result?.node || '')[0];
    return { ...r, note: r.result && ctx.nodeMajor && major !== ctx.nodeMajor ? `node ${r.result.node} in the VM, not the v${ctx.nodeMajor} ci.yml pins` : '' };
}
