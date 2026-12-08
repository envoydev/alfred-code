// THE PROCESS EDGE - everything the layers need from the machine, in one place.
//
// This module is the one that spawns. An external command goes through spawnCommand, execCommand or spawnCommandAsync,
// whose plan (commandPlan) decides how it starts on Windows; `locate` (a posix `sh -c command -v`) and `runNode` (this
// Node binary) spawn directly. A layer that must run in a test without a machine takes these calls as injected functions.
//
// Two rules every caller keeps:
//
//   - A MISSING TOOL IS FAIL-SOFT, never an abort. `claude` absent means the plugin and MCP layers
//     are skipped and reported; the file layers still land.
//   - A COMMAND'S EXIT CODE IS THE ANSWER, never its output. The verify passes read files.
import { spawn as spawnAsync, spawnSync } from 'node:child_process';
import type { ChildProcess, ChildProcessByStdio, SpawnOptions, SpawnSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';

type Env = NodeJS.ProcessEnv;
export type CommandOptions = SpawnSyncOptions & SpawnOptions;
type StringCommandOptions = CommandOptions & { encoding: BufferEncoding };
export interface CommandResult<Out extends string | Buffer = string | Buffer>
{
    status: number | null; signal?: NodeJS.Signals | null | undefined; stdout: Out; stderr: Out; error?: Error | undefined;
}
type Resolve = (cmd: string, env?: Env) => string;
type SpawnSeam = (cmd: string, args: readonly string[], opts: CommandOptions) => CommandResult;
type SpawnAsyncSeam = (cmd: string, args: readonly string[], opts: CommandOptions) => ChildProcess;
interface PlanSeams { platform?: string | undefined; resolve?: Resolve | undefined }
interface SpawnSeams extends PlanSeams { spawn?: SpawnSeam | undefined }
interface SpawnAsyncSeams extends PlanSeams { spawn?: SpawnAsyncSeam | undefined }
interface ToolOptions extends SpawnSeams { cwd?: string | undefined; env?: Env | undefined }
interface LocateSeams extends PlanSeams { env?: Env | undefined }
interface SourceOptions { repoUrl: string; tmpdir?: string }
export type CommandPlan =
    | { cmd: string; args: readonly string[]; opts: CommandOptions; why?: undefined }
    | { why: string; cmd?: undefined; args?: undefined; opts?: undefined };

export const lines = (text: unknown): string[] => String(text).split('\n').map((l) => l.trim()).filter(Boolean);

// WINDOWS (R104, R105): an npm-installed `claude`, `npx` or `npm` is a BATCH FILE, and npm puts an
// extensionless sh shim beside it. Node starts a .exe/.com directly, but a .cmd/.bat only through
// cmd.exe: a batch file spawned directly fails EINVAL since the CVE-2024-27980 fix (ENOENT before it),
// in spawnSync and spawn alike - measured on a Windows 11 VM, where the seed read `claude` as present
// and then every plugin and MCP call failed. So the name is resolved to the file a shell would run.
//
// The lookup is NODE's own (I1, R132), never `where`: `where` printed its paths in the console code
// page, so a folder with a non-ASCII name came back mangled and the spawn named a file that is not
// there - and it searched the current directory first, where a repo's own `git.cmd` would have run
// (M5). Here each PATH entry is tried in order, through each PATHEXT extension Node can start, and the
// first file wins; the path stays the string Node built. An empty or relative entry is skipped: the
// current directory is never searched. `env` is the caller's - a PATH it changed (init installs a
// tool, then looks again) is the one searched.
const STARTABLE = ['.com', '.exe', '.bat', '.cmd'];
const isFileOnDisk = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const envKey = (env: Env | undefined, name: string): string | undefined => Object.keys(env || {}).find((k) => k.toUpperCase() === name);
export function resolveWin(cmd: string, env: Env = process.env, isFile: (file: string) => boolean = isFileOnDisk): string
{
    const read = (name: string) => { const k = envKey(env, name); return k ? String(env[k] || '') : ''; };
    const dirs = read('PATH').split(';').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => path.win32.isAbsolute(d) && /^([A-Za-z]:\\|\\\\)/.test(d));
    const listed = (read('PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim().toLowerCase()).filter((e) => STARTABLE.includes(e));
    const own = path.win32.extname(cmd).toLowerCase();
    const names = STARTABLE.includes(own) ? [cmd] : listed.map((e) => cmd + e);
    // A full path (process.execPath, a --claude path) is that file, never a name to look up on PATH.
    if (/^([A-Za-z]:\\|\\\\)/.test(cmd)) return names.find((name) => isFile(name)) || '';
    for (const dir of dirs)
        for (const name of names)
        {
            const full = path.win32.join(dir, name);
            if (isFile(full)) return full;
        }
    return '';
}

// One lookup per name and PATH for the whole run - the seed makes dozens of `claude` calls. Only a
// FOUND path is kept, so a tool installed mid-run is still found on the next look.
const resolvedWin = new Map<string, string>();
export function resolveOnce(cmd: string, env: Env = process.env, isFile: (file: string) => boolean = isFileOnDisk): string
{
    const pathKey = envKey(env, 'PATH');
    const key = `${cmd}\0${(pathKey && env[pathKey]) || ''}`;
    const known = resolvedWin.get(key);
    if (known !== undefined) return known;
    const full = resolveWin(cmd, env, isFile);
    if (full) resolvedWin.set(key, full);
    return full;
}

// cmd.exe's metacharacters; a caret before one makes it literal.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

// ONE argument for a batch file. Quoted first for the C runtime the batch hands it on to (a quote
// escaped, the backslashes before it and at the end doubled), then every metacharacter - the quotes
// included - caret-escaped TWICE: once for the `cmd /c` line and once for the batch's own re-parse of
// `%*`, which is how an npm shim passes its arguments on. Neither parse then sees a quote it would
// toggle on or an `&` / `|` it would act on.
export function cmdArg(arg: unknown): string
{
    const quoted = `"${String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
    return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

// WHAT to start for one external command: unchanged off Windows. On Windows the name is resolved to
// its full path first; a .exe/.com is started directly, a .cmd/.bat through cmd.exe with every
// argument escaped by `cmdArg`. No `shell: true`: that concatenates rather than escapes, which Node
// deprecated (DEP0190) for exactly the reason it sounds like. A line break has no escape in a cmd.exe
// command line - it ends the command - so an argument carrying one is refused, never run.
export function commandPlan(bin: string, argv: readonly string[], opts?: CommandOptions, { platform = process.platform, resolve = resolveOnce }: PlanSeams = {}): CommandPlan
{
    // windowsHide: a console window flashes on Windows without it
    const hidden = { ...opts, windowsHide: true };
    if (platform !== 'win32') return { cmd: bin, args: argv, opts: hidden };
    const env = (opts && opts.env) || process.env;
    const full = resolve(bin, env);
    if (!full) return { why: `${bin}: not found on PATH as a .exe, .com, .cmd or .bat` };
    if (!/\.(cmd|bat)$/i.test(full)) return { cmd: full, args: argv, opts: hidden };
    if (argv.some((a) => /[\r\n]/.test(String(a)))) return { why: `${bin}: an argument holds a line break, which cmd.exe cannot pass` };
    const comspec = env.ComSpec || env.COMSPEC || 'cmd.exe';
    const line = [full.replace(CMD_META, '^$1'), ...argv.map(cmdArg)].join(' ');
    return { cmd: comspec, args: ['/d', '/s', '/c', `"${line}"`], opts: { ...hidden, windowsVerbatimArguments: true } };
}

// THE ONE SPAWN behind every external command the scripts run (R105) - `node` itself excepted, which
// is `process.execPath` and never a batch file. `platform`, `resolve` and `spawn` are the seams the
// tests hand in. A command that cannot be planned comes back as a spawn error, never a start.
export function spawnCommand(bin: string, argv: readonly string[], opts: StringCommandOptions, seams?: SpawnSeams): CommandResult<string>;
export function spawnCommand(bin: string, argv?: readonly string[], opts?: CommandOptions, seams?: SpawnSeams): CommandResult;
export function spawnCommand(bin: string, argv: readonly string[] = [], opts: CommandOptions = {}, { platform, resolve, spawn = spawnSync }: SpawnSeams = {}): CommandResult
{
    const plan = commandPlan(bin, argv, opts, { platform, resolve });
    if (plan.why !== undefined) return { status: null, stdout: '', stderr: plan.why, error: new Error(plan.why) };
    return spawn(plan.cmd, plan.args, plan.opts);
}

// The async twin, a ChildProcess. A name that does not resolve is started plainly, so its failure
// arrives as the 'error' event every caller of `spawn` already handles.
export function spawnCommandAsync(bin: string, argv: readonly string[], opts: CommandOptions & { stdio: ['ignore', 'pipe', 'pipe'] }, seams?: SpawnAsyncSeams): ChildProcessByStdio<null, Readable, Readable>;
export function spawnCommandAsync(bin: string, argv?: readonly string[], opts?: CommandOptions, seams?: SpawnAsyncSeams): ChildProcess;
export function spawnCommandAsync(bin: string, argv: readonly string[] = [], opts: CommandOptions = {}, { platform, resolve, spawn = spawnAsync }: SpawnAsyncSeams = {}): ChildProcess
{
    const plan = commandPlan(bin, argv, opts, { platform, resolve });
    return plan.why !== undefined ? spawn(bin, argv, { ...opts, windowsHide: true }) : spawn(plan.cmd, plan.args, plan.opts);
}

// execFileSync's contract over the same route: stdout back, a throw carrying `status`, `stdout` and
// `stderr` on a failed start or a non-zero exit, and stderr passed through when no `stdio` was asked for.
export function execCommand(bin: string, argv: readonly string[], opts: StringCommandOptions, seams?: SpawnSeams): string;
export function execCommand(bin: string, argv?: readonly string[], opts?: CommandOptions, seams?: SpawnSeams): string | Buffer;
export function execCommand(bin: string, argv: readonly string[] = [], opts: CommandOptions = {}, seams: SpawnSeams = {}): string | Buffer
{
    const r = spawnCommand(bin, argv, opts, seams);
    if (!opts.stdio && r.stderr && !r.error) process.stderr.write(r.stderr);
    if (r.error) throw Object.assign(r.error, { status: null, stdout: r.stdout, stderr: r.stderr });
    if (r.status !== 0)
        throw Object.assign(new Error(`Command failed: ${[bin, ...argv].join(' ')}${r.stderr ? `\n${String(r.stderr).trim()}` : ''}`),
            { status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr });
    return r.stdout;
}

// Where a tool resolves - '' when it does not. `command -v` is a shell builtin, so posix gets an
// explicit `sh -c` with the name quoted into it. On Windows a tool counts only when it resolves to a
// file Node can start.
export function locate(cmd: string, { platform = process.platform, resolve = resolveOnce, env = process.env }: LocateSeams = {}): string
{
    if (platform === 'win32') return resolve(cmd, env) || '';
    const r = spawnSync('/bin/sh', ['-c', `command -v '${String(cmd).replace(/'/g, "'\\''")}'`], { encoding: 'utf8', env, windowsHide: true });
    return r.status === 0 ? String(r.stdout || '').trim() : '';
}
export const which = (cmd: string, seams: LocateSeams = {}): boolean => Boolean(locate(cmd, seams));

// FOUND BUT NOT RUNNABLE (R105): a tool on PATH that cannot be started - a batch file spawned
// directly, a missing interpreter, a broken ComSpec. One `--version` start answers it; only a failed
// START counts, never a non-zero exit. '' when it runs, else the one line the run prints.
export function unrunnable(bin: string, { cwd, env, platform, resolve, spawn }: ToolOptions = {}): string
{
    const r = spawnCommand(bin, ['--version'], { cwd, env, encoding: 'utf8' }, { platform, resolve, spawn });
    if (!r.error) return '';
    const at = locate(bin, { platform, resolve, env: env || process.env }) || bin;
    return `${bin} found at ${at} but could not be run: ${r.error.message}`;
}

// What a failed call says: its words up to the first option - never a value handed after one (a
// header, an env pair) - and the last line it printed, stderr first.
const callLabel = (argv: readonly unknown[]): string => { const at = argv.findIndex((a) => String(a).startsWith('-')); return (at < 0 ? argv : argv.slice(0, at)).join(' '); };
const lastSaid = (r: CommandResult): string => (lines(r.stderr || '').pop() || lines(r.stdout || '').pop() || '').slice(0, 300);

// One runner for every `claude ...` call: true on exit 0. A FAILED call prints one line through
// `fail` (R105 - the VM run failed its marketplace and `mcp remove` calls with no line at all) unless
// the caller says what it expects: `expect: 'reported'` (the caller notes the failure itself),
// `'answer'` (the exit code IS the answer, as for `mcp get`) or a RegExp over the output (a benign
// failure, such as removing a server that is not there). A CLI that cannot START is said once, and
// no later call of the run starts it again.
export function cliRunner(bin: string, { cwd, env, out = () => {}, fail = () => {}, platform, resolve, spawn }: ToolOptions & { out?: (line: string) => void; fail?: (line: string) => void } = {}): (argv: readonly string[], options?: { quiet?: boolean; expect?: 'reported' | 'answer' | RegExp }) => boolean
{
    let broken = false;
    return (argv, { quiet = false, expect } = {}) =>
    {
        if (broken) return false;
        const r = spawnCommand(bin, argv, { cwd, env, encoding: 'utf8' }, { platform, resolve, spawn });
        if (!quiet && r.stdout) out(r.stdout.trimEnd().split('\n').slice(-1)[0] ?? '');
        if (r.status === 0) return true;
        if (r.error)
        {
            broken = true;
            fail(`${bin} could not be run: ${r.error.message} - no later ${bin} call of this run is tried`);
            return false;
        }
        const benign = expect === 'reported' || expect === 'answer'
            || (expect instanceof RegExp && expect.test(`${r.stderr || ''}\n${r.stdout || ''}`));
        if (!benign) fail(`${bin} ${callLabel(argv)} failed (${r.signal ? `signal ${r.signal}` : `exit ${r.status}`})${lastSaid(r) ? `: ${lastSaid(r)}` : ''}`);
        return false;
    };
}

// The captured stdout of one call, '' when it could not run - the shape every read-back wants.
export function capture(bin: string, argv: readonly string[], { cwd, env, platform, resolve, spawn }: ToolOptions = {}): string
{
    const r = spawnCommand(bin, argv, { cwd, env, encoding: 'utf8' }, { platform, resolve, spawn });
    return r.status === 0 ? (r.stdout || '') : '';
}

// The revision a PROVIDED source is at. Without this the stamp is skipped for a plain checkout -
// and the stamp is what `/alfred-code:configure` diffs to say what an update would bring.
export function gitRevision(dir: string): { sha: string; ref: string; remote: string } | null
{
    const ask = (args: string[]): string =>
    {
        const r = spawnCommand('git', args, { cwd: dir, encoding: 'utf8' });
        return r.status === 0 ? (r.stdout || '').trim() : '';
    };
    const sha = ask(['rev-parse', 'HEAD']);
    if (!sha) return null;
    return { sha, ref: ask(['rev-parse', '--abbrev-ref', 'HEAD']), remote: ask(['config', '--get', 'remote.origin.url']) };
}

// The git top level of `cwd`, or '' - and '' when it is the HOME directory (`home`): a repo kept at $HOME is no project's
// top, and the hooks' own reader (layout.mts `gitTopOf`) skips it the same way, so a project below it without a `.git` is
// its launch directory for the installer as much as for them (2.1.6 seam review m3).
export function gitRoot(cwd: string, home?: string): string
{
    const r = spawnCommand('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
    const top = r.status === 0 ? r.stdout.trim() : '';
    if (!top || !home) return top;
    // The native realpath expands a Windows 8.3 name (git answers the long one) and Windows names fold case.
    const real = (p: string): string =>
    {
        let r: string;
        try { r = fs.realpathSync.native(p); } catch { try { r = fs.realpathSync(p); } catch { r = path.resolve(p); } }
        return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    return real(top) === real(home) ? '' : top;
}

// A node script from the source snapshot, run with its own argv: selection-plugins.js, which ships in the snapshot
// rather than beside this file.
export function runNode(script: string, argv: readonly string[], { cwd, env, timeout }: { cwd?: string | undefined; env?: Env | undefined; timeout?: number | undefined } = {}): { ok: boolean; stdout: string; stderr: string }
{
    const r = spawnSync(process.execPath, [script, ...argv], { cwd, env, encoding: 'utf8', ...(timeout ? { timeout } : {}), windowsHide: true });
    return { ok: r.status === 0, stdout: r.stdout || '', stderr: r.stderr || '' };
}

// THE TWO OUTWARD ROUTES, used only when no --source and no plugin cache answered.
//
// curl + tar rather than Node's own fetch: reimplementing tar and gzip extraction here would be a second behaviour
// to keep in step. A machine without either tool gets null, and source.mts falls back to the clone route. The
// tarball is downloaded into its own scratch dir and that dir is
// removed as soon as it is extracted, because `source.mts` cleans up the ONE directory it is handed.
export function fetchArchive({ repoUrl, tmpdir = os.tmpdir() }: SourceOptions): string | null
{
    if (!which('curl') || !which('tar')) return null;
    const dl = fs.mkdtempSync(path.join(tmpdir, 'alfred-code-dl-'));
    const repo = fs.mkdtempSync(path.join(tmpdir, 'alfred-code-src-'));
    const tgz = path.join(dl, 'alfred-code.tar.gz');
    const ok = spawnCommand('curl', ['-fsSL', `${repoUrl}/releases/latest/download/alfred-code.tar.gz`, '-o', tgz], { stdio: 'ignore' }).status === 0
        && spawnCommand('tar', ['-xzf', tgz, '-C', repo], { stdio: 'ignore' }).status === 0;
    fs.rmSync(dl, { recursive: true, force: true });
    if (!ok) { fs.rmSync(repo, { recursive: true, force: true }); return null; }
    return repo;
}

// Pinned to `main`, never the default branch: the release branch is what installs deliver, and
// development lands on `develop`. The caller validates the tree before it is used.
export function cloneMain({ repoUrl, tmpdir = os.tmpdir() }: SourceOptions): { dir: string; sha: string; ref: string } | null
{
    if (!which('git')) return null;
    const dir = fs.mkdtempSync(path.join(tmpdir, 'alfred-code-clone-'));
    if (spawnCommand('git', ['clone', '--depth', '1', '-b', 'main', repoUrl, dir], { stdio: 'ignore' }).status !== 0)
    {
        fs.rmSync(dir, { recursive: true, force: true });
        return null;
    }
    const rev = gitRevision(dir) || { sha: '', ref: '' };
    return { dir, sha: rev.sha, ref: rev.ref };
}

export const join = path.join;
