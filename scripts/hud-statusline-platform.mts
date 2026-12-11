// The platform probes: the node on PATH, Git Bash, the project's git, and the shape matchers.
import fs from 'node:fs';
import path from 'node:path';
import { CMD } from './hud-statusline-constants.mts';
import type { Env, Exists, Platform } from './hud-statusline-types.mts';

export const fill = (template: string, vars: Record<string, string>): string => template.replace(/\{(RUNTIME_PATH|SOURCE|CMD_PATH|WRAPPER_PATH)\}/g, (m: string, k: string) => (k in vars ? vars[k] as string : m));
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A shape as a matcher: the placeholders become captures, everything else literal.
export function shapeRe(template: string, source: string | undefined): RegExp
{
    const holes: Record<string, string> = { RUNTIME_PATH: '([^"]+)', SOURCE: escapeRe(source || ''), CMD_PATH: '([^"]*cmd\\.exe)', WRAPPER_PATH: '([^"]+)' };
    // Windows paths compare without case; the bash shapes byte for byte.
    return new RegExp(`^${escapeRe(template).replace(/\\\{(RUNTIME_PATH|SOURCE|CMD_PATH|WRAPPER_PATH)\\\}/g, (m: string, k: string) => holes[k] as string)}$`, template === CMD ? 'i' : '');
}

// setup.md:478-485 - the label a statusLine that is not claude-hud's is reported under.
export function sourceLabel(command: string): string
{
    if (command.includes('claude-pace')) return 'claude-pace';
    if (command.includes('cc-statusline') || command.includes('ccstatusline')) return 'cc-statusline';
    if (/statusline\.(sh|js|py)/.test(command)) return 'statusline script';
    return 'custom';
}

// The absolute cmd.exe (setup.md:375-376): SystemRoot's System32, else the bare name.
export function cmdPath(env: Env, exists: Exists): string
{
    const root = env.SystemRoot || env.SYSTEMROOT || env.windir || 'C:\\Windows';
    const abs = path.win32.join(root, 'System32', 'cmd.exe');
    return exists(abs) ? abs : 'cmd.exe';
}

// PATH's absolute entries, whatever the key's case (Windows spells it Path).
function pathDirs(env: Env, platform: Platform): string[]
{
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    return String((key && env[key]) || '').split(platform === 'win32' ? ';' : ':').filter((d) => d && pathApi.isAbsolute(d));
}

const isExecutable = (platform: Platform) => (file: string): boolean =>
{
    try
    {
        if (!fs.statSync(file).isFile()) return false;
        if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
        return true;
    }
    catch { return false; }
};

// The runtime setup writes: `command -v node` (setup.md:126, :130), `(Get-Command node).Source` on
// PowerShell (:217) - the first executable node on PATH AS FOUND. Never process.execPath's resolved
// binary: a Homebrew Cellar path or a version manager's target is gone after the next upgrade.
export function nodeOnPath(env: Env = process.env, platform: Platform = process.platform, runnable: Exists = isExecutable(platform)): string
{
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    const name = platform === 'win32' ? 'node.exe' : 'node';
    return pathDirs(env, platform).map((d) => pathApi.join(d, name)).find(runnable) || process.execPath;
}

// Windows: is there a Git Bash for Claude Code to run the status line through? claude-hud decides by
// the session shell (setup.md:98-111): a node child sees MSYSTEM, which Git for Windows exports (bash
// does not export OSTYPE). Else Claude Code's own lookup (code.claude.com troubleshoot-install and env-vars):
// CLAUDE_CODE_GIT_BASH_PATH when it names an existing bash / sh, the two Program Files installs,
// then bin\bash.exe of the git on PATH - skipping, as it does, a git in the launch folder (`cwd`), or
// below it in a path holding node_modules or a virtual-environment folder (.venv, env).
export function gitBash(env: Env, exists: Exists, cwd: string = process.cwd()): boolean
{
    if (env.MSYSTEM || /^(msys|cygwin)/.test(env.OSTYPE || '')) return true;
    const pinned = env.CLAUDE_CODE_GIT_BASH_PATH;
    if (pinned && /^(bash|sh)(\.exe)?$/i.test(path.win32.basename(pinned)) && exists(pinned)) return true;
    if (['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'].some((b) => exists(b))) return true;
    const git = pathDirs(env, 'win32').map((d) => path.win32.join(d, 'git.exe')).find((g) => exists(g) && !projectGit(g, cwd));
    if (!git) return false;
    // cmd\git.exe or bin\git.exe sits one level under the install, mingw64\bin\git.exe two.
    const up = path.win32.dirname(path.win32.dirname(git));
    return [up, path.win32.dirname(up)].some((root) => exists(path.win32.join(root, 'bin', 'bash.exe')));
}

// A project's own git, which Claude Code will not run (troubleshoot-install): its folder IS the launch
// folder, or lies below it with node_modules / .venv / env among the path's folders.
function projectGit(git: string, cwd: string): boolean
{
    const norm = (p: string): string => path.win32.normalize(p).replace(/\\+$/, '').toLowerCase();
    const dir = norm(path.win32.dirname(git));
    const launch = norm(cwd);
    if (dir === launch) return true;
    return dir.startsWith(`${launch}\\`) && dir.split('\\').some((seg) => ['node_modules', '.venv', 'env'].includes(seg));
}
