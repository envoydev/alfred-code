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
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { RESULT, STEP, runnerEnv } from './gate-leg.mts';
import { runAfterOthers } from './gate/after-others.mts';
import { BOOT_SECOND_LENGTH, LEG_TIMEOUT_MS, WIN_NODE, WIN_STAGE } from './gate/constants.mts';
import { unknownTestFiles } from './gate/tests-arg.mts';
import { nodeProbeScript, pickNode } from './gate/win-node.mts';
import { stageScript } from './gate/win-stage.mts';
import { guestWorkers, hostShares } from './gate/workers.mts';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn

const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
type LegName = keyof typeof LEG_TIMEOUT_MS;
interface Options
{
    legs: string[] | null;
    ref: string;
    force: boolean;
    keep: boolean;
    prePush: boolean;
    installHook: boolean;
    uninstallHook: boolean;
    tests: string[] | null;
    rest: string[];
}
interface SharedFolder { enabled?: boolean; mode?: string; path?: string }
// One record of `prlctl list -i -j`: the members this file reads.
interface VmInfo
{
    State?: string;
    Home?: string;
    Hardware?: { cpu?: { cpus?: number } };
    'Host Shared Folders'?: { enabled?: boolean; [name: string]: SharedFolder | boolean | undefined };
}
interface FindNodeSeams
{
    current?: string;
    version?: string;
    env?: Env;
    home?: string;
    exists?: (file: string) => boolean;
    list?: (dir: string) => string[];
}
interface RestoreSeams
{
    timeoutMs?: number;
    run?: (args: string[], opts?: { timeout?: number }) => string;
    info?: (vm: string) => VmInfo;
    sleep?: (ms: number) => unknown;
    now?: () => number;
}
interface DownProbes
{
    state?: (vm: string) => string;
    ready?: (vm: string) => Promise<boolean>;
    boot?: (vm: string) => Promise<string>;
}
interface Share { name: string; hostPath: string; guestPath: string }
// What a failed spawn or `prlctl` call carries.
interface ExecFailure { stderr?: unknown; message: string }
// The leg's own RESULT line (gate-leg.mts verdict).
interface LegResult
{
    ok?: boolean;
    reasons?: string[];
    node?: string;
    ms?: number;
    tests?: { tests: number; fail: number; skipped: number };
    missing?: string[];
    failed?: string[];
}
interface LegRun
{
    reasons?: string[];
    note?: string;
    code?: number | null;
    result?: LegResult | null;
    timedOut?: boolean;
    limitMs?: number;
}
interface Verdict { leg: string; ok: boolean; reasons: string[]; note: string; result?: LegResult | undefined }
interface LegConfig { gateRef: string; mainRef: string | null | undefined; branch: string; name: string; keep: boolean; tests: string[] | null; concurrency: number }
interface Context
{
    id: string;
    root: string;
    runDir: string;
    cleanups: (() => void)[];
    cleanEnv: (env: Env) => Env;
    legs: string[];
    othersDone: (leg: string) => Promise<unknown>;
    winWorkers: number;
    nodeMajor: number | null;
    legScript: string;
    bundle: string;
    log: (leg: string) => string;
    legCfg: LegConfig;
}
type LegRunner = (ctx: Context) => Promise<LegRun>;

export const LEGS = ['mac', 'linux', 'win'];
const HOOKS_PATH = 'scripts/git-hooks';
const ZERO_SHA = /^0+$/;
const VM_READY_MS = 5 * 60 * 1000;
const KEEP_LOG_RUNS = 10;
const KEEP_PASS_STAMPS = 50;
// The Windows VM rule (.claude/rules/windows-vm.md): a run's files live under C:\Claude-MacOs\<repo>\<run>\ on the
// guest's own disk, and what crosses the host share under <share>\Claude-MacOs\<repo>\. The gate's runs share one
// parent, so its sweep of dead runs never reaches another run's folder or the repo's shared\ one.
const VM_ROOT = 'Claude-MacOs';
const VM_REPO = 'alfred-code';
export const VM_GATE_DIR = `C:\\${VM_ROOT}\\${VM_REPO}\\gate`;
const VM_ID_CHARS = 8; // Windows paths stop at 260 characters, and node_modules nests deep under the work dir

export function parseArgs(argv: string[]): Options
{
    const opts: Options = { legs: null, ref: 'HEAD', force: false, keep: false, prePush: false, installHook: false, uninstallHook: false, tests: null, rest: [] };
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i] as string;
        if (a === '--legs') opts.legs = parseLegs(argv[++i]);
        else if (a.startsWith('--legs=')) opts.legs = parseLegs(a.slice(7));
        else if (a === '--ref') opts.ref = argv[++i] as string;
        else if (a === '--force') opts.force = true;
        else if (a === '--keep') opts.keep = true;
        else if (a === '--tests')
        {
            const list = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
            if (!list.length) throw new Error('--tests takes a comma-separated list of test files');
            opts.tests = list;
        }
        else if (a === '--pre-push') opts.prePush = true;
        else if (a === '--install-hook') opts.installHook = true;
        else if (a === '--uninstall-hook') opts.uninstallHook = true;
        else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
        else opts.rest.push(a);
    }
    return opts;
}

export function parseLegs(text: string | undefined): string[]
{
    const legs = String(text || '').split(/[\s,]+/).filter(Boolean);
    const bad = legs.filter(l => !LEGS.includes(l));
    if (bad.length || !legs.length) throw new Error(`--legs takes a list of ${LEGS.join(', ')} (got '${text}')`);
    return [...new Set(legs)];
}

// git's pre-push stdin: `<local ref> <local sha> <remote ref> <remote sha>` per ref. A deletion (local
// sha all zeros) and a ref the remote already has at that sha push no new code - nothing to gate.
export function readPrePush(text: unknown): { sha: string; branch: string; label: string }[]
{
    const out = new Map<string, { branch: string; label: string }>();
    for (const line of String(text).split(/\r?\n/))
    {
        const [localRef, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
        if (!localSha || !/^[0-9a-f]{40,64}$/i.test(localSha) || ZERO_SHA.test(localSha) || localSha === remoteSha) continue;
        const branch = /^refs\/heads\/(.+)$/.exec(remoteRef || '')?.[1] || /^refs\/heads\/(.+)$/.exec(localRef || '')?.[1] || 'alfred-gate';
        const label = branch !== 'alfred-gate' ? branch : String(remoteRef || localRef || '').replace(/^refs\/(tags|heads)\//, '') || branch;
        if (!out.has(localSha)) out.set(localSha, { branch, label });
    }
    return [...out].map(([sha, t]) => ({ sha, ...t }));
}

// The Node major the test workflow pins - the gate follows CI rather than repeating the number.
export function ciNodeMajor(ciYml: unknown): number | null
{
    const m = /node-version:\s*['"]?(\d+)/.exec(String(ciYml || ''));
    return m ? Number(m[1]) : null;
}

export function findNode(major: number | null, { current = process.execPath, version = process.version, env = process.env, home = os.homedir(), exists = fs.existsSync, list = safeList }: FindNodeSeams = {}): { bin: string; version: string; matches: boolean }
{
    const majorOf = (v: unknown) => Number(String(v).replace(/^v/, '').split('.')[0]);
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

function compareVersions(a: unknown, b: unknown): number
{
    const pa = String(a).replace(/^v/, '').split('.').map(Number);
    const pb = String(b).replace(/^v/, '').split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
}

function safeList(dir: string): string[]
{
    try { return fs.readdirSync(dir); }
    catch { return []; }
}

// The first enabled read-write host shared folder of a `prlctl list -i -j` record. Parallels mounts
// host share <name> in the guest at \\Mac\<name>.
export function vmShare(info: VmInfo | null | undefined, home = os.homedir()): Share | null
{
    const hsf = info && info['Host Shared Folders'];
    if (!hsf || hsf.enabled === false) return null;
    for (const [name, f] of Object.entries(hsf))
    {
        if (!f || typeof f !== 'object' || f.enabled === false || f.mode !== 'rw' || !f.path) continue;
        const hostPath = f.path.replace(/^~(?=$|\/)/, home);
        return { name, hostPath, guestPath: `\\\\Mac\\${name}` };
    }
    return null;
}

// How to bring a VM up for the run, and how to put it back the way it was found.
// Where the Windows leg works and what it passes through the share - pure, so a test pins every path.
// `winId` is the run's id cut to VM_ID_CHARS: a hash of it, so two runs of one commit stay apart.
export function winPaths(id: unknown, share: Share)
{
    const winId = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, VM_ID_CHARS);
    const shareParts = [VM_ROOT, VM_REPO, `gate-${winId}`];
    return {
        winId,
        work: `${VM_GATE_DIR}\\${winId}`,
        leg: `${VM_GATE_DIR}\\${winId}\\${WIN_STAGE.folder}`,
        sweep: `${VM_GATE_DIR}\\*`,
        hostDir: path.join(share.hostPath, ...shareParts),
        guestDir: `${share.guestPath}\\${shareParts.join('\\')}`,
    };
}

export const WAKE: Readonly<Record<string, string>> = { stopped: 'start', suspended: 'resume', paused: 'resume' };
export const RESTORE: Readonly<Record<string, string>> = { stopped: 'stop', suspended: 'suspend', paused: 'pause' };

function git(cwd: string, args: string[]): string
{
    return rt.execCommand('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function tryGit(cwd: string, args: string[]): string
{
    try { return git(cwd, args); }
    catch { return ''; }
}

function fmtMs(ms: number): string
{
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

function stamp(d = new Date())
{
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function prune(dir: string, keep: number): void
{
    const entries = safeList(dir).sort();
    for (const e of entries.slice(0, Math.max(0, entries.length - keep))) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
}

function passedLegs(gateDir: string, sha: string): Set<string>
{
    try { return new Set(JSON.parse(fs.readFileSync(path.join(gateDir, 'pass', `${sha}.json`), 'utf8')).legs || []); }
    catch { return new Set(); }
}

// One gate at a time on this MACHINE, not per repo: two clones or worktrees share the one VM, and the
// second run's restore would stop it under the first. A lock left by a dead process is taken over.
// GATE_LOCK_DIR moves it - the gate's own test runs a gate inside a gate.
export function takeLock(root: string, env: Env = process.env): () => void
{
    const lock = env.GATE_LOCK_DIR || path.join(os.tmpdir(), 'alfred-gate.lock');
    for (let attempt = 0; attempt < 2; attempt++)
    {
        try
        {
            fs.mkdirSync(lock);
            fs.writeFileSync(path.join(lock, 'pid'), `${process.pid}\n${root}\n`);
            return () => fs.rmSync(lock, { recursive: true, force: true });
        }
        catch (caught)
        {
            const err = caught as NodeJS.ErrnoException;
            if (err.code !== 'EEXIST') throw err;
            const [pid, owner] = readFile(path.join(lock, 'pid')).split('\n');
            if (Number(pid) && alive(Number(pid)))
                throw new Error(`another gate is running (pid ${pid}${owner ? `, ${owner}` : ''}); wait for it, or remove ${lock} if it is gone`);
            fs.rmSync(lock, { recursive: true, force: true });
        }
    }
    throw new Error(`could not take ${lock}`);
}

function alive(pid: number): boolean
{
    try { process.kill(pid, 0); return true; }
    catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

// Spawns one leg's process, writes everything it prints to the leg's log, reports each step as it
// starts, and resolves with the leg's own RESULT line (null when it never printed one) and whether its own
// timer killed it.
export function runProcess(leg: LegName, cmd: string, args: string[], { env, log, onKill, timeoutMs = LEG_TIMEOUT_MS[leg] }: { env?: Env; log?: string; onKill?: () => void; timeoutMs?: number } = {}): Promise<{ code: number | null; result: LegResult | null; timedOut: boolean; limitMs: number }>
{
    return new Promise(resolve => {
        const out = fs.createWriteStream(log as string);
        const child = rt.spawnCommandAsync(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let result: LegResult | null = null;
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
function copyLeg(dir: string): void
{
    fs.mkdirSync(path.join(dir, 'install'), { recursive: true, mode: 0o755 });
    for (const rel of ['gate-leg.mts', path.join('install', 'runtime.mts')])
    {
        fs.copyFileSync(path.join(import.meta.dirname, rel), path.join(dir, rel));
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

async function legMac(ctx: Context): Promise<LegRun>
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

async function legLinux(ctx: Context): Promise<LegRun>
{
    if (!rt.which('docker')) return { reasons: ['docker is not installed'] };
    try { rt.execCommand('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }); }
    catch { return { reasons: ['docker is not running - start Docker Desktop, or drop the leg with --legs'] }; }
    writeLegFiles(ctx.runDir, 'linux', { ...ctx.legCfg, bundle: '/gate/repo.bundle', work: `/home/node/alfred-gate-${ctx.id}` });
    const name = `alfred-gate-${ctx.id}-linux`;
    const args = ['run', '--rm', '--init', '--name', name, '--user', 'node', '-v', `${ctx.runDir}:/gate:ro`, '-w', '/home/node',
        `node:${ctx.nodeMajor || 'lts'}`, 'node', '/gate/gate-leg.mts', '/gate/linux.json'];
    const onKill = () => { try { rt.execCommand('docker', ['kill', name], { stdio: 'ignore' }); } catch { /* already gone */ } };
    return runProcess('linux', 'docker', args, { env: ctx.cleanEnv(process.env), log: ctx.log('linux'), onKill });
}

function prl(args: string[], opts: { timeout?: number } = {}): string
{
    return rt.execCommand('prlctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

// The VM's node.exe of CI's major, or null. Encoded, because prlctl exec drops quotes inside an argument.
async function findWinNode(vm: string, major: number | null): Promise<string | null>
{
    try { return pickNode(await prlAsync(['exec', vm, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(nodeProbeScript(), 'utf16le').toString('base64')], 120000), major ?? undefined); }
    catch { return null; }
}

// The calls made while the other legs run are async, so their output keeps draining while the VM boots.
function prlAsync(args: string[], timeout: number): Promise<string>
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

function vmInfo(vm: string): VmInfo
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
async function guestBoot(vm: string): Promise<string>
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
    const firstLine = (err: unknown) => String((err as ExecFailure).stderr || (err as ExecFailure).message).trim().split('\n')[0] ?? '';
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
            catch (err) { lastError = firstLine(err); }
            waitFor(TARGET.stop, VM_STOP_WAIT_MS);
        }
    }
    else
    {
        try { run([action, vm], { timeout: 300000 }); }
        catch (err) { return `could not ${action} '${vm}': ${firstLine(err)}`; }
        waitFor(TARGET[action], timeoutMs);
    }
    const reached = state();
    if (reached === TARGET[action]) return '';
    return `'${vm}' is ${reached || 'unreadable'}, not ${TARGET[action]}, after ${Math.round(timeoutMs / 60000)} min${lastError ? ` (last shutdown: ${lastError})` : ''} - put it back by hand`;
}

async function waitForExec(vm: string): Promise<boolean>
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

async function legWin(ctx: Context): Promise<LegRun>
{
    const vm = process.env.GATE_WINDOWS_VM || tryGit(ctx.root, ['config', '--get', 'gate.windowsVm']);
    if (!vm) return { reasons: [`no Windows VM set - git config gate.windowsVm '<Parallels VM name>', or drop the leg with --legs`] };
    if (!rt.which('prlctl')) return { reasons: ['prlctl (Parallels Desktop) is not installed'] };
    let info: VmInfo;
    try { info = vmInfo(vm); }
    catch (caught) { const err = caught as ExecFailure; return { reasons: [`no Parallels VM '${vm}' (${String(err.stderr || err.message).trim().split('\n')[0]})`] }; }
    if (isolated(info)) return { reasons: [`VM '${vm}' is isolated from the Mac, so prlctl exec cannot reach it - pick another VM with git config gate.windowsVm`] };
    const share = vmShare(info);
    if (!share) return { reasons: [`VM '${vm}' has no read-write host shared folder to pass the bundle through`] };
    const state = String(info.State || '').toLowerCase();
    if (WAKE[state])
    {
        console.log(`  [win] ${WAKE[state]} '${vm}' (found ${state}; put back after the run)`);
        try { await prlAsync([WAKE[state], vm], 180000); }
        catch (caught) { const err = caught as ExecFailure; return { reasons: [`could not ${WAKE[state]} '${vm}': ${String(err.stderr || err.message).trim().split('\n')[0]}`] }; }
        ctx.cleanups.push(() => {
            console.log(`  [win] ${RESTORE[state]} '${vm}'`);
            const problem = restoreVm(vm, RESTORE[state] as string);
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
    catch (caught) { const err = caught as ExecFailure; return { reasons: [`could not copy the leg's files from the share into ${leg}: ${String(err.stderr || err.message).trim().split('\n')[0]}`] }; }
    // The VM was woken and staged above while the other legs ran; only the run waits for them, and its timer starts with it.
    let bootBefore = '';
    const r = (await runAfterOthers({
        leg: 'win', others: ctx.legs.filter(l => l !== 'win'), finished: () => ctx.othersDone('win'),
        start: async () => {
            bootBefore = await guestBoot(vm);
            return runProcess('win', 'prlctl', ['exec', vm, winNode, `${leg}\\${WIN_STAGE.legScript}`, `${leg}\\${WIN_STAGE.config}`],
                { env: ctx.cleanEnv(process.env), log: ctx.log('win'), onKill });
        },
    })) as LegRun;
    const down = await downReason(vm, r, bootBefore);
    if (down) return { ...r, reasons: [down] };
    const major = Number(String(r.result?.node || '').replace(/^v/, '').split('.')[0]);
    return { ...r, note: r.result && ctx.nodeMajor && major !== ctx.nodeMajor ? `node ${r.result.node} in the VM, not the v${ctx.nodeMajor} ci.yml pins` : '' };
}

const LEG_RUNNERS: Record<string, LegRunner> = { mac: legMac, linux: legLinux, win: legWin };

// The env a leg's PROCESS starts with: none of the caller's git plumbing (a hook runs with GIT_DIR set),
// npm's run-script variables or a Claude Code session's. gate-leg.mts scrubs again inside the leg.
export const cleanEnv = (env: Env) => runnerEnv(env);

export function legVerdict(leg: string, r: LegRun): Verdict
{
    if (r.reasons) return { leg, ok: false, reasons: r.reasons, note: r.note || '' };
    if (r.timedOut) return { leg, ok: false, reasons: [`the leg timed out after ${fmtMs(r.limitMs as number)} - the log ends where it was killed`], note: r.note || '' };
    if (!r.result) return { leg, ok: false, reasons: [`the leg printed no result (exit ${r.code})`], note: r.note || '' };
    const reasons = [...(r.result.reasons || [])];
    if (r.result.ok && r.code !== 0) reasons.push(`the leg exited ${r.code}`);
    return { leg, ok: reasons.length === 0 && Boolean(r.result.ok), reasons, result: r.result, note: r.note || '' };
}

// setup-node resolves the LATEST release of the pinned major, and so does the node:<major> image; a
// leg on an older release of that major can disagree with CI (22.16.0 truncates a piped write that
// 22.23 and 22.14 deliver whole - measured), so the summary names it.
export function nodeSkew(verdicts: Pick<Verdict, 'leg' | 'note' | 'result'>[], major: number | null): void
{
    const ref = verdicts.find(v => v.leg === 'linux')?.result?.node;
    if (!ref) return;
    for (const v of verdicts)
    {
        const mine = v.result?.node;
        if (v.leg === 'linux' || !mine || mine.split('.')[0] !== ref.split('.')[0] || compareVersions(mine, ref) >= 0) continue;
        v.note = [v.note, `node ${mine} here, older than the ${ref} in node:${major} - CI runs the latest ${ref.split('.')[0]}.x; update it here`].filter(Boolean).join('; ');
    }
}

function summaryLine(v: Verdict): string
{
    const t = v.result?.tests;
    const counts = t ? `${t.tests} tests, ${t.fail} failed, ${t.skipped} skipped` : 'no test counts';
    const tail = v.result ? `  node ${v.result.node}  ${fmtMs(v.result.ms || 0)}` : '';
    return `  ${v.leg.padEnd(6)} ${v.ok ? 'PASS' : 'FAIL'}  ${v.result ? counts : v.reasons.join('; ')}${tail}`;
}

function tail(file: string, n = 25): string
{
    try
    {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => !l.startsWith(RESULT));
        return lines.slice(-n - 1).join('\n');
    }
    catch { return ''; }
}

// A pass stamp says the whole suite passed on the commit: a partial run neither reads nor writes one.
export const stampsPass = ({ ok, tests }: { ok?: unknown; tests?: unknown[] | null }) => !!ok && !(tests && tests.length);
export const skipsOnStamp = ({ force, tests }: { force?: unknown; tests?: unknown[] | null }) => !force && !(tests && tests.length);

// `branch` is what the clone checks out (a tag push gets a placeholder); `label` is what the run prints.
async function runGate({ root, sha, branch, label = branch, legs, force, keep, tests = null }: { root: string; sha: string; branch: string; label?: string; legs: string[]; force: boolean; keep: boolean; tests?: string[] | null }): Promise<boolean>
{
    const commonDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
    const gateDir = path.join(commonDir, 'alfred-gate');
    const short = sha.slice(0, 10);
    if (skipsOnStamp({ force, tests }))
    {
        const passed = passedLegs(gateDir, sha);
        if (legs.every(l => passed.has(l)))
        {
            console.log(`alfred-gate: ${label} @ ${short} already passed on ${legs.join(', ')} - skipped (--force reruns it)`);
            return true;
        }
    }
    const mainRef = branch === 'main' ? null
        : ['refs/remotes/origin/main', 'refs/heads/main'].find(r => tryGit(root, ['rev-parse', '--verify', '--quiet', r]));
    if (branch !== 'main' && !mainRef) throw new Error('no main branch here (refs/remotes/origin/main or refs/heads/main) - ci.yml needs one');

    const release = takeLock(root);
    const id = `${stamp()}-${short.slice(0, 8)}`;
    const logDir = path.join(gateDir, 'logs', id);
    fs.mkdirSync(logDir, { recursive: true });
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-gate-'));
    fs.chmodSync(runDir, 0o755);
    const gateRef = `refs/alfred-gate/${id}`;
    const shares = hostShares(os.availableParallelism(), legs);
    // the legs' verdicts, so the win leg can wait for the others; read only after a leg's first await, so `runs` is set
    let runs: Promise<Verdict>[] = [];
    const othersDone = (leg: string) => Promise.all(runs.filter((_, i) => legs[i] !== leg));
    const ctx: Context = {
        id, root, runDir, cleanups: [], cleanEnv, legs, othersDone, winWorkers: shares.win,
        nodeMajor: ciNodeMajor(readFile(path.join(root, '.github', 'workflows', 'ci.yml'))),
        legScript: path.join(runDir, 'gate-leg.mts'),
        bundle: path.join(runDir, 'repo.bundle'),
        log: (leg: string) => path.join(logDir, `${leg}.log`),
        // the mac and linux legs run together and split this machine's cores; the win leg's run waits for them and takes
        // the host's whole share (scripts/gate/workers.mts)
        legCfg: { gateRef, mainRef, branch, name: path.basename(root), keep, tests, concurrency: shares.others },
    };
    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        for (const kill of runProcess.active) kill();
        for (const fn of ctx.cleanups.reverse()) { try { fn(); } catch { /* best effort */ } }
        tryGit(root, ['update-ref', '-d', gateRef]);
        fs.rmSync(runDir, { recursive: true, force: true });
        release();
    };
    const onSignal = (sig: string) => { console.log(`\nalfred-gate: ${sig} - stopping the legs and putting things back`); cleanup(); process.exit(130); };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try
    {
        git(root, ['update-ref', gateRef, sha]);
        git(root, ['bundle', 'create', '-q', ctx.bundle, gateRef, ...(mainRef ? [mainRef] : [])]);
        copyLeg(runDir);
        fs.chmodSync(ctx.bundle, 0o644);
        const started = Date.now();
        console.log(`alfred-gate: ${label} @ ${short} on ${legs.join(', ')} (Node ${ctx.nodeMajor || '?'} as ci.yml pins)${tests ? ` - PARTIAL: ${tests.join(', ')} only, no pass stamp` : ''}`);
        runs = legs.map(async (leg): Promise<Verdict> => {
            let r: LegRun;
            try { r = await (LEG_RUNNERS[leg] as LegRunner)(ctx); }
            catch (err) { r = { reasons: [String((err as ExecFailure).message || err)] }; }
            const v = legVerdict(leg, r);
            console.log(`  [${leg}] ${v.ok ? 'PASS' : 'FAIL'}`);
            return v;
        });
        const verdicts = await Promise.all(runs);
        nodeSkew(verdicts, ctx.nodeMajor);
        console.log(`\nalfred-gate: ${label} @ ${short} - ${fmtMs(Date.now() - started)}`);
        for (const v of verdicts)
        {
            console.log(summaryLine(v));
            if (v.note) console.log(`         note: ${v.note}`);
            if (v.result?.missing?.length) console.log(`         note: no ${v.result.missing.join(', ')} here - the tests that need it skip or fail where CI runs them`);
            if (v.ok) continue;
            if (v.result) for (const r of v.reasons) console.log(`         ${r}`);
            for (const name of v.result?.failed || []) console.log(`         not ok - ${name}`);
            const testFailed = v.result?.failed?.length;
            if (fs.existsSync(ctx.log(v.leg)))
            {
                if (!testFailed) console.log(tail(ctx.log(v.leg)).replace(/^/gm, '         | '));
                console.log(`         log: ${ctx.log(v.leg)}`);
            }
        }
        const ok = verdicts.every(v => v.ok);
        if (stampsPass({ ok, tests }))
        {
            const passDir = path.join(gateDir, 'pass');
            fs.mkdirSync(passDir, { recursive: true });
            const legsPassed = [...new Set([...passedLegs(gateDir, sha), ...legs])];
            fs.writeFileSync(path.join(passDir, `${sha}.json`), JSON.stringify({ legs: legsPassed, branch, at: new Date().toISOString() }) + '\n');
            pruneByTime(passDir, KEEP_PASS_STAMPS);
        }
        return ok;
    }
    finally
    {
        cleanup();
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        prune(path.join(gateDir, 'logs'), KEEP_LOG_RUNS);
    }
}

function pruneByTime(dir: string, keep: number): void
{
    const entries = safeList(dir).map(e => ({ e, t: fs.statSync(path.join(dir, e)).mtimeMs })).sort((a, b) => a.t - b.t);
    for (const { e } of entries.slice(0, Math.max(0, entries.length - keep))) fs.rmSync(path.join(dir, e), { force: true });
}

function readFile(file: string): string
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return ''; }
}

export function configuredLegs(root: string, opts: Pick<Options, 'legs'>, env: Env = process.env): string[]
{
    if (opts.legs) return opts.legs;
    if (env.GATE_LEGS) return parseLegs(env.GATE_LEGS);
    const cfg = tryGit(root, ['config', '--get', 'gate.legs']);
    return cfg ? parseLegs(cfg) : LEGS;
}

// core.hooksPath may name the hooks folder relatively (what --install-hook writes) or by its absolute path (a hand-set
// or older spelling); both are the gate's own hook, so install keeps it and uninstall unsets it.
function ownsHooksPath(root: string, current: string): boolean
{
    return !!current && path.resolve(root, current) === path.resolve(root, HOOKS_PATH);
}

export function installHook(root: string): void
{
    const commonDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
    const current = tryGit(root, ['config', '--get', 'core.hooksPath']);
    if (current && !ownsHooksPath(root, current)) throw new Error(`core.hooksPath is already '${current}' - not replacing it; call scripts/git-hooks/pre-push from there instead`);
    const own = safeList(path.join(commonDir, 'hooks')).filter(f => !f.endsWith('.sample'));
    git(root, ['config', 'core.hooksPath', HOOKS_PATH]);
    console.log(`alfred-gate: pre-push hook on (core.hooksPath = ${HOOKS_PATH}) - every push runs the gate first; skip one with git push --no-verify`);
    if (own.length) console.log(`  note: ${own.join(', ')} in .git/hooks no longer run`);
    if (!tryGit(root, ['config', '--get', 'gate.windowsVm'])) console.log(`  the win leg needs: git config gate.windowsVm '<Parallels VM name>'`);
}

export function uninstallHook(root: string): void
{
    if (!ownsHooksPath(root, tryGit(root, ['config', '--get', 'core.hooksPath']))) { console.log('alfred-gate: the pre-push hook is not on'); return; }
    git(root, ['config', '--unset', 'core.hooksPath']);
    console.log('alfred-gate: pre-push hook off');
}

async function main(argv: string[]): Promise<number>
{
    const opts = parseArgs(argv);
    const root = git(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (opts.installHook) { installHook(root); return 0; }
    if (opts.uninstallHook) { uninstallHook(root); return 0; }
    const legs = configuredLegs(root, opts);
    if (opts.prePush)
    {
        // A tag push names the tag object; the gate runs the commit under it, once per commit.
        const targets = new Map();
        for (const t of readPrePush(fs.readFileSync(0, 'utf8')))
        {
            const sha = tryGit(root, ['rev-parse', '--verify', '--quiet', `${t.sha}^{commit}`]);
            if (sha && !targets.has(sha)) targets.set(sha, { ...t, sha });
        }
        for (const t of targets.values())
        {
            if (await runGate({ root, sha: t.sha, branch: t.branch, label: t.label, legs, force: opts.force, keep: opts.keep })) continue;
            console.log('\nalfred-gate: push stopped - fix the failure, or push once without the gate: git push --no-verify');
            return 1;
        }
        return 0;
    }
    const sha = git(root, ['rev-parse', '--verify', `${opts.ref}^{commit}`]);
    if (opts.tests)
    {
        const unknown = unknownTestFiles(opts.tests, new Set(git(root, ['ls-tree', '-r', '--name-only', sha]).split('\n')));
        if (unknown.length) throw new Error(`--tests takes test files of the commit, as repo paths (scripts/<name>.test.js); not one: ${unknown.join(', ')}`);
    }
    const branch =/^refs\/heads\/(.+)$/.exec(tryGit(root, ['rev-parse', '--symbolic-full-name', opts.ref]))?.[1] || 'alfred-gate';
    if (opts.ref === 'HEAD')
    {
        const dirty = tryGit(root, ['status', '--porcelain']).split('\n').filter(Boolean).length;
        if (dirty) console.log(`alfred-gate: ${dirty} uncommitted change(s), new files included, are NOT in the run - the gate tests the commit, as CI does`);
    }
    return (await runGate({ root, sha, branch, legs, force: opts.force, keep: opts.keep, tests: opts.tests })) ? 0 : 1;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    main(process.argv.slice(2)).then(code => process.exit(code), err => { console.error(`alfred-gate: ${err.message || err}`); process.exit(2); });
}
