// The three legs: one leg's process with its log and time limit, the files a leg travels with, and how each system runs it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { namesIn } from '../core/disk-reads.mts';
import { RESULT, STEP } from '../gate-leg.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { runAfterOthers } from './after-others.mts';
import { fmtMs } from './clock-text.mts';
import { DOCKER_INFO_MS, LEG_FILES, LEG_TIMEOUT_MS, PRL_MS, RESTORE, VM_READY_MS, WAKE, WIN_NODE, WIN_STAGE } from './constants.mts';
import { tryGit } from './effects.mts';
import { failureLine } from './failure-line.mts';
import { vmShare, winPaths } from './host.mts';
import type { Context, Env, FindNodeSeams, LegName, LegRun, LegSaid, VmInfo } from './types.mts';
import { compareVersions, versionParts } from './versions.mts';
import { downReason, findWinNode, guestBoot, isolated, prl, prlAsync, restoreVm, vmInfo, waitForExec } from './vm-effects.mts';
import { stageScript } from './win-stage.mts';
import { guestWorkers } from './workers.mts';

// The node a leg runs on this machine: the running one where its major fits, else the newest of that major found.
export function findNode(major: number | null, { current = process.execPath, version = process.version, env = process.env, home = os.homedir(), exists = fs.existsSync, list = namesIn }: FindNodeSeams = {}): { bin: string; version: string; matches: boolean }
{
    const majorOf = (v: unknown) => versionParts(v)[0];
    if (!major || majorOf(version) === major) return { bin: current, version, matches: true };
    const found: { bin: string; version: string }[] = [];
    const nvm = env.NVM_DIR || path.join(home, '.nvm');
    for (const v of list(path.join(nvm, 'versions', 'node'))) if (majorOf(v) === major) found.push({ bin: path.join(nvm, 'versions', 'node', v, 'bin', 'node'), version: v });
    for (const prefix of ['/opt/homebrew/opt', '/usr/local/opt'])
    {
        const bin = path.join(prefix, `node@${major}`, 'bin', 'node');
        if (exists(bin)) found.push({ bin, version: `v${major}` });
    }
    const usable = found.filter(f => exists(f.bin)).sort((a, b) => compareVersions(b.version, a.version));
    const [newest] = usable;
    return newest ? { ...newest, matches: true } : { bin: current, version, matches: false };
}

// Spawns one leg's process, writes everything it prints to the leg's log, reports each step as it
// starts, and resolves with the leg's own RESULT line (null when it never printed one) and whether its own
// timer killed it.
export function runProcess(leg: LegName, cmd: string, args: string[], { env, log, onKill, timeoutMs = LEG_TIMEOUT_MS[leg] }: { env?: Env; log: string; onKill?: () => void; timeoutMs?: number }): Promise<{ code: number | null; result: LegSaid | null; timedOut: boolean; limitMs: number }>
{
    return new Promise(resolve => {
        const out = fs.createWriteStream(log);
        const child = rt.spawnCommandAsync(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let result: LegSaid | null = null;
        let buf = '';
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; out.write(`\n[gate] ${leg} timed out after ${fmtMs(timeoutMs)}\n`); kill(); }, timeoutMs);
        const kill = () => { if (onKill) onKill(); child.kill('SIGTERM'); };
        child.stdout.on('data', d => {
            out.write(d);
            buf += d;
            let nl: number;
            while ((nl = buf.indexOf('\n')) >= 0)
            {
                const line = buf.slice(0, nl).replace(/\r$/, '');
                buf = buf.slice(nl + 1);
                if (line.startsWith(STEP)) console.log(`  [${leg}] ${line.slice(STEP.length)}`);
                else if (line.startsWith(RESULT)) { try { result = JSON.parse(line.slice(RESULT.length)); } catch { /* reported as no result */ } }
            }
        });
        child.stderr.on('data', d => out.write(d));
        child.on('error', err => out.write(`\n[gate] ${cmd}: ${err.message}\n`));
        child.on('close', code => { clearTimeout(timer); out.end(() => resolve({ code, result, timedOut, limitMs: timeoutMs })); });
        runProcess.active.add(kill);
        child.on('close', () => runProcess.active.delete(kill));
    });
}
runProcess.active = new Set<() => void>();

// The leg travels as two files: gate-leg.mts and the one spawn helper it starts commands through.
export function copyLeg(dir: string): void
{
    fs.mkdirSync(path.join(dir, 'install'), { recursive: true, mode: 0o755 });
    for (const rel of [LEG_FILES.legScript, path.join('install', 'runtime.mts')])
    {
        fs.copyFileSync(path.join(import.meta.dirname, '..', rel), path.join(dir, rel));
        fs.chmodSync(path.join(dir, rel), 0o644);
    }
}

function writeLegFiles(dir: string, leg: string, cfg: object): string
{
    const cfgPath = path.join(dir, `${leg}.json`);
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    fs.chmodSync(cfgPath, 0o644);
    return cfgPath;
}

export async function legMac(ctx: Context): Promise<LegRun>
{
    if (process.platform !== 'darwin') return { reasons: [`the mac leg runs natively and this host is ${process.platform}`] };
    const node = findNode(ctx.nodeMajor);
    // outside the temp tree, as a runner's checkout is; one gate per machine, so any clone already
    // there is a dead run's
    const work = path.join(os.homedir(), 'Library', 'Caches', 'alfred-gate', ctx.id);
    fs.rmSync(path.dirname(work), { recursive: true, force: true });
    if (!ctx.legCfg.keep) ctx.cleanups.push(() => fs.rmSync(work, { recursive: true, force: true }));
    const cfg = writeLegFiles(ctx.runDir, 'mac', { ...ctx.legCfg, bundle: ctx.bundle, work });
    const env = { ...process.env, PATH: `${path.dirname(node.bin)}${path.delimiter}${process.env.PATH || ''}` };
    const note = node.matches ? '' : `node ${process.version}, not the v${ctx.nodeMajor} ci.yml pins (none found under nvm or Homebrew)`;
    return { note, ...(await runProcess('mac', node.bin, [ctx.legScript, cfg], { env: ctx.cleanEnv(env), log: ctx.log('mac') })) };
}

export async function legLinux(ctx: Context): Promise<LegRun>
{
    if (!rt.which('docker')) return { reasons: ['docker is not installed'] };
    try { rt.execCommand('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: DOCKER_INFO_MS }); }
    catch { return { reasons: ['docker is not running - start Docker Desktop, or drop the leg with --legs'] }; }
    writeLegFiles(ctx.runDir, 'linux', { ...ctx.legCfg, bundle: `/gate/${LEG_FILES.bundle}`, work: `/home/node/alfred-gate-${ctx.id}` });
    const name = `alfred-gate-${ctx.id}-linux`;
    const args = ['run', '--rm', '--init', '--name', name, '--user', 'node', '-v', `${ctx.runDir}:/gate:ro`, '-w', '/home/node',
        `node:${ctx.nodeMajor || 'lts'}`, 'node', `/gate/${LEG_FILES.legScript}`, '/gate/linux.json'];
    const onKill = () => { try { rt.execCommand('docker', ['kill', name], { stdio: 'ignore' }); } catch { /* already gone */ } };
    return runProcess('linux', 'docker', args, { env: ctx.cleanEnv(process.env), log: ctx.log('linux'), onKill });
}

// Brings the VM up from the state it was found in and books its way back; '' when it runs, else why it does not.
async function wakeVm(ctx: Context, vm: string, state: string): Promise<string>
{
    const wake = WAKE[state];
    const restore = RESTORE[state];
    if (wake && restore)
    {
        console.log(`  [win] ${wake} '${vm}' (found ${state}; put back after the run)`);
        try { await prlAsync([wake, vm], PRL_MS.wake); }
        catch (caught) { return `could not ${wake} '${vm}': ${failureLine(caught)}`; }
        ctx.cleanups.push(() => {
            console.log(`  [win] ${restore} '${vm}'`);
            const problem = restoreVm(vm, restore);
            if (problem) console.log(`  [win] ${problem}`);
        });
    }
    else if (state !== 'running') return `VM '${vm}' is ${state || 'in an unknown state'}`;
    return '';
}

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
    const asleep = await wakeVm(ctx, vm, String(info.State || '').toLowerCase());
    if (asleep) return { reasons: [asleep] };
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
    fs.copyFileSync(ctx.bundle, path.join(hostDir, WIN_STAGE.bundle));
    copyLeg(hostDir);
    // SYSTEM's own temp dir is the Windows one nothing cleans: the run's temp sits in its work dir
    const concurrency = guestWorkers(ctx.winWorkers, info.Hardware?.cpu?.cpus);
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
