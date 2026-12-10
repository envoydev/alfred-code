// The Parallels VM calls: wake, restore and the reason a run went down.
import path from 'node:path';
import { BOOT_SECOND_LENGTH } from './constants.mts';
import { failureLine } from './failure-line.mts';
import { nodeProbeScript, pickNode } from './win-node.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { VmInfo, RestoreSeams, LegRun, DownProbes } from './run-types.mts';
import { readFile } from './util.mts';
import { VM_READY_MS } from './run-constants.mts';

export function prl(args: string[], opts: { timeout?: number } = {}): string
{
    return rt.execCommand('prlctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

// The VM's node.exe of CI's major, or null. Encoded, because prlctl exec drops quotes inside an argument.
export async function findWinNode(vm: string, major: number | null): Promise<string | null>
{
    try { return pickNode(await prlAsync(['exec', vm, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(nodeProbeScript(), 'utf16le').toString('base64')], 120000), major ?? undefined); }
    catch { return null; }
}

// The calls made while the other legs run are async, so their output keeps draining while the VM boots.
export function prlAsync(args: string[], timeout: number): Promise<string>
{
    return new Promise((resolve, reject) => {
        const child = rt.spawnCommandAsync('prlctl', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
        child.stdout.on('data', d => { stdout += d; });
        child.stderr.on('data', d => { stderr += d; });
        child.on('error', err => { clearTimeout(timer); reject(Object.assign(err, { stderr })); });
        child.on('close', code => {
            clearTimeout(timer);
            if (code === 0) resolve(stdout);
            else reject(Object.assign(new Error(`prlctl ${args[0]} exited ${code}`), { stderr }));
        });
    });
}

export function vmInfo(vm: string): VmInfo
{
    return JSON.parse(prl(['list', '-i', '-j', vm]))[0];
}

// 'Isolate Windows from Mac' turns off every host channel prlctl exec needs; the JSON listing does not
// show it, the VM's config.pvs does.
export function isolated(info: VmInfo | null | undefined): boolean
{
    return /<IsolatedVm>1<\/IsolatedVm>/.test(readFile(path.join(String(info?.Home || ''), 'config.pvs')));
}

// The guest's last boot time - '' when it cannot be read. Encoded: prlctl exec drops quotes.
export async function guestBoot(vm: string): Promise<string>
{
    const ps = "(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('o')";
    try { return (await prlAsync(['exec', vm, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], 60000)).trim().split(/\r?\n/).pop() ?? ''; }
    catch { return ''; }
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const SETTLED = ['running', 'stopped', 'suspended', 'paused'];
const TARGET: Readonly<Record<string, string>> = { stop: 'stopped', suspend: 'suspended', pause: 'paused' };
const VM_POLL_MS = 3000;
// How long one in-guest shutdown is given before it is sent again.
const VM_STOP_WAIT_MS = 90 * 1000;

// Puts the VM back; '' when it got there, else what is wrong. Synchronous, since it also runs from
// the Ctrl-C handler. A stop is a shutdown started INSIDE Windows: `prlctl stop` logged an unexpected
// shutdown, and `--acpi` was cancelled after 30s on a VM fresh from an update restart (both measured).
// A VM mid-restart is let settle first. One failed shutdown exec left the VM running on 2026-11-24 (no shutdown
// reached Windows), so the shutdown is sent again until the VM stops or the time runs out.
export function restoreVm(vm: string, action: string, { timeoutMs = 5 * 60 * 1000, run = prl, info = vmInfo, sleep = sleepSync, now = Date.now }: RestoreSeams = {}): string
{
    const until = now() + timeoutMs;
    const state = () => { try { return String(info(vm).State || '').toLowerCase(); } catch { return ''; } };
    const waitFor = (target: string | undefined, ms: number) => { const end = Math.min(until, now() + ms); while (state() !== target && now() < end) sleep(VM_POLL_MS); };
    while (!SETTLED.includes(state()) && now() < until) sleep(VM_POLL_MS);
    if (state() === TARGET[action]) return '';
    let lastError = '';
    if (action === 'stop')
    {
        const ready = () => { try { return /ready/.test(run(['exec', vm, 'cmd', '/c', 'echo ready'], { timeout: 30000 })); } catch { return false; } };
        while (state() !== TARGET.stop && now() < until)
        {
            while (!ready() && now() < until) sleep(VM_POLL_MS);
            try { run(['exec', vm, 'shutdown', '/s', '/t', '0'], { timeout: 60000 }); lastError = ''; }
            catch (err) { lastError = failureLine(err); }
            waitFor(TARGET.stop, VM_STOP_WAIT_MS);
        }
    }
    else
    {
        try { run([action, vm], { timeout: 300000 }); }
        catch (err) { return `could not ${action} '${vm}': ${failureLine(err)}`; }
        waitFor(TARGET[action], timeoutMs);
    }
    const reached = state();
    if (reached === TARGET[action]) return '';
    return `'${vm}' is ${reached || 'unreadable'}, not ${TARGET[action]}, after ${Math.round(timeoutMs / 60000)} min${lastError ? ` (last shutdown: ${lastError})` : ''} - put it back by hand`;
}

export async function waitForExec(vm: string): Promise<boolean>
{
    const until = Date.now() + VM_READY_MS;
    while (Date.now() < until)
    {
        try { if (/ready/.test(await prlAsync(['exec', vm, 'cmd', '/c', 'echo ready'], 30000))) return true; }
        catch { /* still booting */ }
        await new Promise(r => setTimeout(r, 3000));
    }
    return false;
}

// A run cut off with no result and a guest that rebooted: the VM went down under it - Windows Update restarts a VM
// that sat off (MoNotificationUx.exe 'Service pack', TrustedInstaller 'Upgrade'), or someone shut it down from its
// window (StartMenuExperienceHost.exe) - all measured. Returns that reason, or '' for any other run. A run the gate's
// own timer killed is a timeout, never a reboot. The boot time is compared to the second: Windows derives it from the
// uptime, so two reads can differ in the fraction.
export async function downReason(vm: string, r: LegRun, bootBefore: string, probes: DownProbes = {}): Promise<string>
{
    if (r.result || r.timedOut || !bootBefore) return '';
    const { state = () => String(vmInfo(vm).State || '').toLowerCase(), ready = waitForExec, boot = guestBoot } = probes;
    const down = `'${vm}' went down during the run - Windows Update restarting it, or a shutdown from its window; run the gate again`;
    let now = '';
    try { now = state(vm); } catch { /* unreadable counts as down */ }
    if (now !== 'running') return down;
    if (!(await ready(vm)) || (await boot(vm)).slice(0, BOOT_SECOND_LENGTH) !== bootBefore.slice(0, BOOT_SECOND_LENGTH)) return down;
    return '';
}
