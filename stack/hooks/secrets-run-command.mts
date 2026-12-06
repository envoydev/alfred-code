// secrets-run.js - the MCP server launcher (workspace layering, release 2), never a model tool. A registration that
// launches `node <project>/.claude/hooks/secrets-run.js -- <command> [args...]` gets the workspace chain's values in its
// environment, read at its cwd when that folder is this runner's own project or a workspace descendant of it (the
// chain's back-references prove it). In any other folder no chain value is passed, so a user-scope wrap never hands a
// tree's secrets to a server launched in an unrelated project. stdin and stdout are inherited untouched - stdout is the
// MCP protocol - and stderr is masked line by line, each value of MASK_MIN or more characters shown as <KEY>. The exit
// code is the command's, 1 when it cannot start. The secret guard denies a shell command naming this file and points
// to its --with-sensitive, which masks both streams.
// An engine (HOOK_ENGINES): Node's own modules, and ./layout.mts and ./secret-chain.mts beside it.
import { spawn } from 'child_process';
import fs, { existsSync, realpathSync } from 'fs';
import { createRequire } from 'node:module';
import path from 'path';
import { StringDecoder } from 'string_decoder';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./secrets-run.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// The members of layout.mts this file reads; its inferred types do not hold here.
interface Layout
{
    projectRootOf(cwd: string): { project: string };
    workspaceOn(options: { env: NodeJS.ProcessEnv; projectRoot: string }): boolean;
    workspaceChain(start: string, options: { env: NodeJS.ProcessEnv }): { members: { root: string }[] };
}
declare global
{
    // The stream handle blockingStdio reads, which Node has and its typings leave out.
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}
interface PlanOptions { env?: NodeJS.ProcessEnv | undefined; cwd?: string; stdio?: ('inherit' | 'pipe')[]; windowsHide?: boolean; windowsVerbatimArguments?: boolean }
type CommandPlan = { why: string } | { why?: undefined; cmd: string; args: string[]; opts: PlanOptions };
interface PlanSeams { platform?: NodeJS.Platform; resolve?: (bin: string, env: NodeJS.ProcessEnv) => string }

// Node writes a pipe async on macOS and an exit drops what the pipe has not taken: stderr is made blocking so every
// masked line reaches its reader (blocking-stdio in meta/shared-rules.json - this engine ships without the prelude).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

// WINDOWS: a copy of scripts/install/runtime.mts's resolveWin, cmdArg and commandPlan (an engine cannot require the
// installer; scripts/secrets-run.test.mts holds the two equal on the same inputs). A .exe / .com starts directly, a .cmd /
// .bat through cmd.exe with every argument quoted and caret-escaped twice, an argument holding a line break is refused.
const STARTABLE = ['.com', '.exe', '.bat', '.cmd'];
const isFileOnDisk = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const envKey = (env: NodeJS.ProcessEnv | undefined, name: string): string | undefined => Object.keys(env || {}).find((k) => k.toUpperCase() === name);
export function resolveWin(cmd: string, env: NodeJS.ProcessEnv = process.env, isFile: (file: string) => boolean = isFileOnDisk): string
{
    const read = (name: string): string => { const k = envKey(env, name); return k ? String(env[k] || '') : ''; };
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
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
export function cmdArg(arg: unknown): string
{
    const quoted = `"${String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
    return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}
export function commandPlan(bin: string, argv: string[], opts: PlanOptions, { platform = process.platform, resolve = resolveWin }: PlanSeams = {}): CommandPlan
{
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

// The shortest value masked on stderr, as --with-sensitive's: PORT=80 would mask every 80 and say nothing a guess would not.
const MASK_MIN = 4;
const say = (line: string): boolean => process.stderr.write(`# secrets-run: ${line}\n`);
// A folder as one comparable key: its real path, case folded where the disk folds it (layout.mts wsKey's rule).
const keyOf = (p: string): string =>
{
    let real = path.resolve(p);
    try { real = fs.realpathSync.native(real); } catch { /* as written */ }
    const key = real.split(path.sep).join('/');
    return process.platform === 'win32' || process.platform === 'darwin' ? key.toLowerCase() : key;
};

// Whether a server started in `cwd` may read the chain: the cwd's project is this runner's own, or a project whose
// workspace chain holds this runner's project as a member. The kill switch leaves only the first.
function chainAllowed(cwd: string, project: string, env: NodeJS.ProcessEnv, layout: Layout): boolean
{
    let at = cwd;
    try { at = layout.projectRootOf(cwd).project; } catch { /* the cwd itself */ }
    const mine = keyOf(project);
    if (keyOf(at) === mine) return true;
    if (!layout.workspaceOn({ env, projectRoot: at })) return false;
    try { return layout.workspaceChain(at, { env }).members.some((m) => keyOf(m.root) === mine); } catch { return false; }
}

function main(): void
{
    blockingStdio();
    const rest = process.argv.slice(2);
    const words = rest[0] === '--' ? rest.slice(1) : rest;
    const command = words[0];
    if (command === undefined)
    {
        say('usage: node <project>/.claude/hooks/secrets-run.js -- <command> [args...]');
        process.exit(2); // guard-ask: CLI usage
    }
    const env = process.env;
    const cwd = process.cwd();
    const project = path.resolve(import.meta.dirname, '..', '..');
    let values: Record<string, string> = {};
    let from: Record<string, string> = {};
    let mask = (text: unknown): string => String(text);
    try
    {
        const layout = require(path.join(import.meta.dirname, 'layout.mts')) as Layout;
        const secretChain = require(path.join(import.meta.dirname, 'secret-chain.mts')) as typeof import('./secret-chain.mts');
        if (chainAllowed(cwd, project, env, layout))
        {
            ({ values, from } = secretChain.chainOf(cwd, { env }));
            mask = secretChain.masker(values, MASK_MIN);
        }
        else say(`${cwd} is neither this runner's project nor a workspace descendant of it - no chain value passed`);
    }
    catch (err) { say(`the chain could not be read (${err instanceof Error ? err.message : undefined}) - no chain value passed`); }
    const keys = Object.keys(values);
    if (keys.length) say(`${keys.length} value(s) in the environment (${keys.map((k) => `${k} from ${from[k]}`).join(', ')}), each shown as <KEY> on stderr`);

    const plan = commandPlan(command, words.slice(1), { cwd, env: { ...env, ...values }, stdio: ['inherit', 'inherit', 'pipe'] });
    if (plan.why !== undefined)
    {
        say(`could not start ${words[0]} - ${plan.why}`);
        process.exit(1);
    }
    const child = spawn(plan.cmd, plan.args, plan.opts);
    // stderr line by line, so a value split across two chunks is still masked whole
    const decoder = new StringDecoder('utf8');
    let carry = '';
    child.stderr?.on('data', (chunk: Buffer) =>
    {
        const text = carry + decoder.write(chunk);
        const cut = text.lastIndexOf('\n');
        carry = cut < 0 ? text : text.slice(cut + 1);
        if (cut >= 0) process.stderr.write(mask(text.slice(0, cut + 1)));
    });
    const flush = () => { const tail = carry + decoder.end(); carry = ''; if (tail) process.stderr.write(mask(tail)); };
    child.on('error', (err: Error) => { flush(); say(`could not start ${words[0]} - ${err.message}`); process.exit(1); });
    child.on('close', (code, signal) => { flush(); process.exitCode = signal ? 1 : (code ?? 0); });
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { try { child.kill(signal); } catch { /* gone */ } });
}

if (IS_MAIN) main();
